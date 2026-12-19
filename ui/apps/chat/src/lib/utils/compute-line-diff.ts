/**
 * Line-level unified diff for tool result rendering.
 *
 * Pure functions: no DOM, no Svelte, no highlight.js dependency. The
 * returned `DiffLine[]` carries enough information both to render a
 * custom diff block (per-entry kind/text) and to fold back into a
 * unified-diff-format string for off-the-shelf highlighter languages
 * (`renderUnifiedDiff`).
 *
 * Algorithm: LCS dynamic programming with a soft "remove before add"
 * tiebreak so the resulting diff reads `(old -> new)` left to right.
 * O(m*n) time/space which is fine for the handful of lines an
 * `edit_file` snippet typically carries.
 */

import { DiffLineKind } from '#lib/enums/index.ts';
import type { EditFileEdit } from '#lib/types/index.ts';

export interface DiffLine {
	kind: DiffLineKind;
	text: string;
	/** 1-indexed line number in the OLD content. Undefined for `add` lines. */
	oldLine?: number;
	/** 1-indexed line number in the NEW content. Undefined for `remove` lines. */
	newLine?: number;
}

export function computeLineDiff(oldText: string, newText: string): DiffLine[] {
	const oldLines = splitLines(oldText);
	const newLines = splitLines(newText);
	const m = oldLines.length;
	const n = newLines.length;

	if (m === 0 && n === 0) return [];

	if (m === 0) return newLines.map((t, k) => ({ kind: DiffLineKind.ADD, newLine: k + 1, text: t }));

	if (n === 0)
		return oldLines.map((t, k) => ({ kind: DiffLineKind.REMOVE, oldLine: k + 1, text: t }));

	const lcs: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));

	for (let i = 1; i <= m; i++) {
		for (let j = 1; j <= n; j++) {
			if (oldLines[i - 1] === newLines[j - 1]) {
				lcs[i][j] = lcs[i - 1][j - 1] + 1;
			} else {
				lcs[i][j] = Math.max(lcs[i - 1][j], lcs[i][j - 1]);
			}
		}
	}

	const result: DiffLine[] = [];

	let i = m;
	let j = n;

	while (i > 0 && j > 0) {
		if (oldLines[i - 1] === newLines[j - 1]) {
			result.push({
				kind: DiffLineKind.CONTEXT,
				newLine: j,
				oldLine: i,
				text: oldLines[i - 1]
			});
			i--;
			j--;
		} else if (lcs[i - 1][j] >= lcs[i][j - 1]) {
			result.push({ kind: DiffLineKind.REMOVE, oldLine: i, text: oldLines[i - 1] });
			i--;
		} else {
			result.push({ kind: DiffLineKind.ADD, newLine: j, text: newLines[j - 1] });
			j--;
		}
	}
	while (i > 0) {
		result.push({ kind: DiffLineKind.REMOVE, oldLine: i, text: oldLines[i - 1] });
		i--;
	}
	while (j > 0) {
		result.push({ kind: DiffLineKind.ADD, newLine: j, text: newLines[j - 1] });
		j--;
	}

	result.reverse();

	return result;
}

/** Folds `DiffLine[]` into a unified-diff-format text (`` ` ``/`+`/`-` prefixes).
 *  Pass to a diff-aware highlighter (e.g., SyntaxHighlightedCode with
 *  `language="diff"`) for colorization.
 */
export function renderUnifiedDiff(lines: DiffLine[]): string {
	if (lines.length === 0) return '';

	return lines.map((l) => prefixFor(l.kind) + l.text).join('\n');
}

/** Column-1 marker for a `DiffLine`: ` `, `+`, or `-`. */
export function prefixFor(kind: DiffLineKind): string {
	if (kind === DiffLineKind.ADD) return '+';

	if (kind === DiffLineKind.REMOVE) return '-';

	return ' ';
}

/** One stretch of the whole-file review: context lines, or one edit
 *  chunk's own lines at its position in the file. */
export interface FileDiffSegment {
	/** Index into the edits array; undefined for context segments. */
	editIndex?: number;
	/** The chunk was located by the server's normalization instead of by
	 *  exact text; the server applies it the same way. */
	fuzzy?: boolean;
	rows: DiffLine[];
}

/** The whole-file review: the file's segments, plus the indices of the
 *  chunks the server's `edit_file` could not apply. */
export interface FileDiff {
	segments: FileDiffSegment[];
	/** Indices into the edits whose `oldText` is empty, not unique after
	 *  normalization, or missing from the file even after it. */
	unlocated: number[];
}

/** A chunk `buildFileDiff` located in the file. */
interface LocatedChunk {
	edit: EditFileEdit;
	editIndex: number;
	/** 0-based line the chunk starts on. */
	startLine: number;
	/** Character offset of the exact match; undefined for a fuzzy chunk. */
	start?: number;
	/** 0-based last line a fuzzy match touches. */
	fuzzyEnd?: number;
}

/**
 * Lays an `edit_file`'s chunks over the whole file the way an inline diff
 * editor shows them: the file's context lines between chunks, each chunk's
 * -/+ lines numbered against the whole file. A chunk that starts or ends
 * mid-line widens to the whole lines it touches.
 *
 * Locating mirrors the server's `edit_file` matching, so the review offers
 * exactly the chunks the server would apply:
 * - an exact `oldText` hit lays over the file as-is;
 * - a hit only under the server's per-line normalization (trailing
 *   whitespace, smart quotes/dashes, special spaces) lays over the whole
 *   lines it touches and is flagged `fuzzy`;
 * - a chunk the server would reject - empty `oldText`, more than one
 *   normalized occurrence, or no match at all - is reported in `unlocated`.
 *   The segments still cover the whole file.
 */
export function buildFileDiff(fileText: string, edits: EditFileEdit[]): FileDiff {
	const fileLines = splitLines(fileText);
	// Normalized view of the file, mirroring the server's fuzzy matcher;
	// normalization keeps the line count, so normalized line i is original
	// line i.
	const normFileLines = fileText.split('\n').map(normalizeLine);
	const normFileText = normFileLines.join('\n');
	const located: LocatedChunk[] = [];
	const unlocated: number[] = [];

	for (let editIndex = 0; editIndex < edits.length; editIndex++) {
		const edit = edits[editIndex];
		const normOldText = normalizeText(edit.oldText);
		const occurrences = countOccurrences(normFileText, normOldText);

		if (edit.oldText === '' || occurrences > 1) {
			unlocated.push(editIndex);

			continue;
		}

		const start = fileText.indexOf(edit.oldText);

		if (start !== -1) {
			located.push({ edit, editIndex, start, startLine: lineIndexAt(fileText, start) });

			continue;
		}

		// One normalized occurrence: the scan below finds it.
		const span = locateNormalized(normFileLines, normOldText);

		if (span === null) {
			unlocated.push(editIndex);

			continue;
		}

		located.push({ edit, editIndex, fuzzyEnd: span.end, startLine: span.start });
	}

	located.sort((a, b) => a.startLine - b.startLine);

	const segments: FileDiffSegment[] = [];

	// 0-based index of the next old line to emit, and the shift of new-file
	// line numbers from the chunks already passed.
	let nextOldLine = 0;
	let newBase = 0;

	const pushContext = (toLine: number) => {
		if (toLine <= nextOldLine) return;

		const rows: DiffLine[] = [];

		for (let i = nextOldLine; i < toLine; i++) {
			rows.push({
				kind: DiffLineKind.CONTEXT,
				newLine: i + 1 + newBase,
				oldLine: i + 1,
				text: fileLines[i]
			});
		}

		segments.push({ rows });
	};

	for (const { edit, editIndex, fuzzyEnd, start, startLine } of located) {
		let endLine: number;
		let oldSide: string;
		let newSide: string;

		if (start !== undefined) {
			const end = start + edit.oldText.length;

			endLine = lineIndexAt(fileText, end - 1);
			// A chunk that starts or ends mid-line widens to the whole lines
			// it touches: the untouched prefix and tail splice onto the new
			// text, and the line-level diff shows those lines as changed.
			const prefix = fileText.slice(fileText.lastIndexOf('\n', start - 1) + 1, start);
			const endsWhole =
				end === fileText.length || edit.oldText.endsWith('\n') || fileText[end] === '\n';
			const lineBreak = fileText.indexOf('\n', end);
			const suffix = endsWhole
				? ''
				: fileText.slice(end, lineBreak === -1 ? fileText.length : lineBreak);
			const newParts = edit.newText.split('\n');

			if (prefix !== '') newParts[0] = prefix + newParts[0];

			if (suffix !== '') newParts[newParts.length - 1] += suffix;

			oldSide = fileLines.slice(startLine, endLine + 1).join('\n');
			newSide = newParts.join('\n');
		} else {
			// A fuzzy chunk has no exact offset: the whole lines the
			// normalized match touches are the replaced region.
			endLine = fuzzyEnd ?? startLine;
			oldSide = fileLines.slice(startLine, endLine + 1).join('\n');
			newSide = edit.newText;
		}

		pushContext(startLine);

		const rows: DiffLine[] = computeLineDiff(oldSide, newSide).map((line) => {
			const mapped: DiffLine = { kind: line.kind, text: line.text };

			if (line.oldLine !== undefined) mapped.oldLine = startLine + line.oldLine;

			if (line.newLine !== undefined) mapped.newLine = newBase + startLine + line.newLine;

			return mapped;
		});

		segments.push(start === undefined ? { editIndex, fuzzy: true, rows } : { editIndex, rows });

		newBase += splitLines(newSide).length - (endLine - startLine + 1);
		nextOldLine = endLine + 1;
	}

	pushContext(fileLines.length);

	return { segments, unlocated };
}

/** The 0-based line containing the character offset `at` in `text`. */
function lineIndexAt(text: string, at: number): number {
	return text.slice(0, at).split('\n').length - 1;
}

/** Normalizes one line the way the server's `edit_file` fuzzy matcher does:
 *  trailing whitespace and CR off, smart quotes, dashes and special spaces
 *  folded to their ASCII equivalents. */
function normalizeLine(line: string): string {
	let end = line.length;

	while (end > 0 && (line[end - 1] === ' ' || line[end - 1] === '\t' || line[end - 1] === '\r')) {
		end--;
	}

	return line
		.slice(0, end)
		.replace(/[\u2018\u2019\u201A\u201B]/g, "'")
		.replace(/[\u201C\u201D\u201E\u201F]/g, '"')
		.replace(/[\u2010-\u2015]/g, '-')
		.replace(/\u2212/g, '-')
		.replace(/[\u00A0\u2002-\u200A\u202F\u205F\u3000]/g, ' ');
}

/** Normalizes text line by line; keeps the line count, like the server's. */
function normalizeText(text: string): string {
	return text.split('\n').map(normalizeLine).join('\n');
}

/** Non-overlapping occurrences of `needle` in `content`, mirroring the
 *  server's uniqueness check. */
function countOccurrences(content: string, needle: string): number {
	if (needle === '') return 0;

	let count = 0;
	let pos = content.indexOf(needle);

	while (pos !== -1) {
		count++;
		pos = content.indexOf(needle, pos + needle.length);
	}

	return count;
}

/** The line span (inclusive) a normalized old text matches in the
 *  normalized file lines. Normalization keeps the line boundaries, so a
 *  match of `height` lines fills exactly one window of `height` consecutive
 *  lines, and the first window containing it is the leftmost match. Null
 *  when the normalized text is not in the file. */
function locateNormalized(
	normFileLines: string[],
	normOldText: string
): { start: number; end: number } | null {
	const height = normOldText.split('\n').length;

	if (height > normFileLines.length) return null;

	for (let start = 0; start + height <= normFileLines.length; start++) {
		if (
			normFileLines
				.slice(start, start + height)
				.join('\n')
				.includes(normOldText)
		) {
			return { end: start + height - 1, start };
		}
	}

	return null;
}

function splitLines(text: string): string[] {
	if (text === '') return [];

	const parts = text.split('\n');

	if (parts[parts.length - 1] === '') parts.pop();

	return parts.map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
}
