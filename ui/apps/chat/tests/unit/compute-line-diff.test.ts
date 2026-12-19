import { DiffLineKind } from '#lib/enums/index.ts';
import {
	buildFileDiff,
	computeLineDiff,
	type DiffLine,
	renderUnifiedDiff
} from '#lib/utils/index.ts';
import { describe, expect, it } from 'vitest';

describe('computeLineDiff', () => {
	it('returns empty for two empty inputs', () => {
		expect(computeLineDiff('', '')).toEqual([]);
	});

	it('marks every line as removed for an empty new text', () => {
		expect(computeLineDiff('a\nb\nc', '')).toEqual([
			{ kind: 'remove', oldLine: 1, text: 'a' },
			{ kind: 'remove', oldLine: 2, text: 'b' },
			{ kind: 'remove', oldLine: 3, text: 'c' }
		]);
	});

	it('marks every line as added for an empty old text', () => {
		expect(computeLineDiff('', 'a\nb')).toEqual([
			{ kind: 'add', newLine: 1, text: 'a' },
			{ kind: 'add', newLine: 2, text: 'b' }
		]);
	});

	it('detects a single-line replace', () => {
		expect(computeLineDiff('old', 'new')).toEqual([
			{ kind: 'add', newLine: 1, text: 'new' },
			{ kind: 'remove', oldLine: 1, text: 'old' }
		]);
	});

	it('preserves interleaved context around additions', () => {
		const oldText = ['a', 'b', 'c'].join('\n');
		const newText = ['a', 'b', 'B', 'c'].join('\n');

		expect(computeLineDiff(oldText, newText)).toEqual([
			{ kind: 'context', newLine: 1, oldLine: 1, text: 'a' },
			{ kind: 'context', newLine: 2, oldLine: 2, text: 'b' },
			{ kind: 'add', newLine: 3, text: 'B' },
			{ kind: 'context', newLine: 4, oldLine: 3, text: 'c' }
		]);
	});

	it('preserves interleaved context around an isolated replace', () => {
		// Multi-line context around a one-line change -> the diff should
		// show context flanking the changed line at its natural position.
		const oldText = ['a', 'b', 'c', 'd'].join('\n');
		const newText = ['a', 'b', 'X', 'd'].join('\n');

		expect(computeLineDiff(oldText, newText)).toEqual([
			{ kind: 'context', newLine: 1, oldLine: 1, text: 'a' },
			{ kind: 'context', newLine: 2, oldLine: 2, text: 'b' },
			{ kind: 'add', newLine: 3, text: 'X' },
			{ kind: 'remove', oldLine: 3, text: 'c' },
			{ kind: 'context', newLine: 4, oldLine: 4, text: 'd' }
		]);
	});

	it('preserves interleaved context around removals', () => {
		const oldText = ['a', 'b', 'c', 'd'].join('\n');
		const newText = ['a', 'c', 'd'].join('\n');

		expect(computeLineDiff(oldText, newText)).toEqual([
			{ kind: 'context', newLine: 1, oldLine: 1, text: 'a' },
			{ kind: 'remove', oldLine: 2, text: 'b' },
			{ kind: 'context', newLine: 2, oldLine: 3, text: 'c' },
			{ kind: 'context', newLine: 3, oldLine: 4, text: 'd' }
		]);
	});

	it('handles purely identical inputs', () => {
		const text = 'x\ny\nz';
		const result = computeLineDiff(text, text);

		expect(result).toEqual([
			{ kind: 'context', newLine: 1, oldLine: 1, text: 'x' },
			{ kind: 'context', newLine: 2, oldLine: 2, text: 'y' },
			{ kind: 'context', newLine: 3, oldLine: 3, text: 'z' }
		]);
	});

	it('strips a trailing newline on the old/new inputs', () => {
		expect(computeLineDiff('a\n', 'a\nb\n')).toEqual([
			{ kind: 'context', newLine: 1, oldLine: 1, text: 'a' },
			{ kind: 'add', newLine: 2, text: 'b' }
		]);
	});

	it('normalizes trailing CR on each line', () => {
		expect(computeLineDiff('a\r\nb\r\n', 'a\nb')).toEqual([
			{ kind: 'context', newLine: 1, oldLine: 1, text: 'a' },
			{ kind: 'context', newLine: 2, oldLine: 2, text: 'b' }
		]);
	});

	it('keeps line numbers monotonic across mixed add/remove/context', () => {
		const oldText = ['l1', 'l2', 'l3', 'l4', 'l5'].join('\n');
		const newText = ['l1', 'l2-EDIT', 'l3', 'l4-NEW', 'l5'].join('\n');
		const diff = computeLineDiff(oldText, newText);

		// Walk the diff: every oldLine must increase strictly, and every
		// newLine must increase strictly. Lines missing one side (add or
		// remove) carry no number on that side.
		let lastOld = 0;
		let lastNew = 0;

		for (const line of diff) {
			if (line.oldLine !== undefined) {
				expect(line.oldLine).toBeGreaterThan(lastOld);
				lastOld = line.oldLine;
			}

			if (line.newLine !== undefined) {
				expect(line.newLine).toBeGreaterThan(lastNew);
				lastNew = line.newLine;
			}
		}
	});
});

describe('buildFileDiff', () => {
	it('lays a chunk over the whole file with context and whole-file line numbers', () => {
		const diff = buildFileDiff('alpha\nbeta\ngamma\ndelta\n', [
			{ newText: 'BETA\nbeta2', oldText: 'beta' }
		]);

		expect(diff.unlocated).toEqual([]);
		expect(diff.segments.map((s) => s.editIndex)).toEqual([undefined, 0, undefined]);
		expect(diff.segments[0].rows).toEqual([
			{ kind: DiffLineKind.CONTEXT, newLine: 1, oldLine: 1, text: 'alpha' }
		]);
		expect(diff.segments[1].rows).toEqual([
			{ kind: DiffLineKind.ADD, newLine: 2, text: 'BETA' },
			{ kind: DiffLineKind.ADD, newLine: 3, text: 'beta2' },
			{ kind: DiffLineKind.REMOVE, oldLine: 2, text: 'beta' }
		]);
		// The trailing context shifts by the chunk's line delta (+1).
		expect(diff.segments[2].rows).toEqual([
			{ kind: DiffLineKind.CONTEXT, newLine: 4, oldLine: 3, text: 'gamma' },
			{ kind: DiffLineKind.CONTEXT, newLine: 5, oldLine: 4, text: 'delta' }
		]);
	});

	it('sorts chunks into file order and keeps the numbering running', () => {
		const diff = buildFileDiff('one\ntwo\nthree\n', [
			{ newText: 'THREE', oldText: 'three' },
			{ newText: 'ONE\nuno', oldText: 'one' }
		]);

		// File order puts the `one` chunk (edits[1]) first; the indices keep
		// the per-chunk decisions wired to the right edit.
		expect(diff.segments.map((s) => s.editIndex)).toEqual([1, undefined, 0]);
		expect(diff.segments[0].rows).toEqual([
			{ kind: DiffLineKind.ADD, newLine: 1, text: 'ONE' },
			{ kind: DiffLineKind.ADD, newLine: 2, text: 'uno' },
			{ kind: DiffLineKind.REMOVE, oldLine: 1, text: 'one' }
		]);
		expect(diff.segments[1].rows).toEqual([
			{ kind: DiffLineKind.CONTEXT, newLine: 3, oldLine: 2, text: 'two' }
		]);
		expect(diff.segments[2].rows).toEqual([
			{ kind: DiffLineKind.ADD, newLine: 4, text: 'THREE' },
			{ kind: DiffLineKind.REMOVE, oldLine: 3, text: 'three' }
		]);
	});

	it('handles a chunk that carries its own trailing newline', () => {
		const diff = buildFileDiff('a\nb\nc\n', [{ newText: 'x\n', oldText: 'a\nb\n' }]);

		expect(diff.segments.map((s) => s.editIndex)).toEqual([0, undefined]);
		expect(diff.segments[0].rows).toEqual([
			{ kind: DiffLineKind.ADD, newLine: 1, text: 'x' },
			{ kind: DiffLineKind.REMOVE, oldLine: 1, text: 'a' },
			{ kind: DiffLineKind.REMOVE, oldLine: 2, text: 'b' }
		]);
		expect(diff.segments[1].rows).toEqual([
			{ kind: DiffLineKind.CONTEXT, newLine: 2, oldLine: 3, text: 'c' }
		]);
	});

	it('widens a chunk that starts or ends mid-line to its whole lines', () => {
		const diff = buildFileDiff('x = foo(1);\nreturn;\n', [
			{ newText: 'bar(2)', oldText: 'foo(1)' }
		]);

		// The untouched prefix and tail splice onto the new text, and the
		// touched line renders as a whole-line change.
		expect(diff.segments.map((s) => s.editIndex)).toEqual([0, undefined]);
		expect(diff.segments[0].rows).toEqual([
			{ kind: DiffLineKind.ADD, newLine: 1, text: 'x = bar(2);' },
			{ kind: DiffLineKind.REMOVE, oldLine: 1, text: 'x = foo(1);' }
		]);
		expect(diff.segments[1].rows).toEqual([
			{ kind: DiffLineKind.CONTEXT, newLine: 2, oldLine: 2, text: 'return;' }
		]);
	});

	it('reports a chunk missing from the file and still covers the whole file', () => {
		const diff = buildFileDiff('alpha\nbeta\n', [
			{ newText: 'x', oldText: 'missing' },
			{ newText: 'B', oldText: 'beta' }
		]);

		expect(diff.unlocated).toEqual([0]);
		expect(diff.segments.map((s) => s.editIndex)).toEqual([undefined, 1]);
		expect(diff.segments[0].rows).toEqual([
			{ kind: DiffLineKind.CONTEXT, newLine: 1, oldLine: 1, text: 'alpha' }
		]);
		expect(diff.segments[1].rows).toEqual([
			{ kind: DiffLineKind.ADD, newLine: 2, text: 'B' },
			{ kind: DiffLineKind.REMOVE, oldLine: 2, text: 'beta' }
		]);
	});

	it('locates a chunk the exact text misses but normalization matches', () => {
		const diff = buildFileDiff('alpha\nbeta\ngamma\n', [{ newText: 'BETA!', oldText: 'beta  ' }]);

		// Trailing whitespace: the server's fuzzy path applies this chunk,
		// so it stays offerable and is flagged fuzzy.
		expect(diff.unlocated).toEqual([]);
		expect(diff.segments.map((s) => s.editIndex)).toEqual([undefined, 0, undefined]);
		expect(diff.segments[1].fuzzy).toBe(true);
		expect(diff.segments[1].rows).toEqual([
			{ kind: DiffLineKind.ADD, newLine: 2, text: 'BETA!' },
			{ kind: DiffLineKind.REMOVE, oldLine: 2, text: 'beta' }
		]);
	});

	it('locates a chunk whose smart quotes normalize to ASCII', () => {
		const diff = buildFileDiff('let x = "hi";\nreturn x;\n', [
			{ newText: 'let x = 1;', oldText: 'let x = \u201Chi\u201D;' }
		]);

		expect(diff.unlocated).toEqual([]);
		expect(diff.segments.map((s) => s.editIndex)).toEqual([0, undefined]);
		expect(diff.segments[0].fuzzy).toBe(true);
		expect(diff.segments[0].rows).toEqual([
			{ kind: DiffLineKind.ADD, newLine: 1, text: 'let x = 1;' },
			{ kind: DiffLineKind.REMOVE, oldLine: 1, text: 'let x = "hi";' }
		]);
		expect(diff.segments[1].rows).toEqual([
			{ kind: DiffLineKind.CONTEXT, newLine: 2, oldLine: 2, text: 'return x;' }
		]);
	});

	it('locates a chunk in a CRLF file with LF old text', () => {
		const diff = buildFileDiff('a\r\nb\r\n', [{ newText: 'B', oldText: 'a\nb' }]);

		expect(diff.unlocated).toEqual([]);
		expect(diff.segments.map((s) => s.editIndex)).toEqual([0]);
		expect(diff.segments[0].fuzzy).toBe(true);
		expect(diff.segments[0].rows).toEqual([
			{ kind: DiffLineKind.ADD, newLine: 1, text: 'B' },
			{ kind: DiffLineKind.REMOVE, oldLine: 1, text: 'a' },
			{ kind: DiffLineKind.REMOVE, oldLine: 2, text: 'b' }
		]);
	});

	it('pre-rejects a chunk that normalization finds more than once', () => {
		// 'dup\n' matches once exactly; normalization folds the second
		// line's trailing space, and the server rejects it as non-unique.
		const diff = buildFileDiff('dup\ndup \n', [{ newText: 'X', oldText: 'dup\n' }]);

		expect(diff.unlocated).toEqual([0]);
		expect(diff.segments).toEqual([
			{
				rows: [
					{ kind: DiffLineKind.CONTEXT, newLine: 1, oldLine: 1, text: 'dup' },
					{ kind: DiffLineKind.CONTEXT, newLine: 2, oldLine: 2, text: 'dup ' }
				]
			}
		]);
	});

	it('pre-rejects a chunk with empty old text', () => {
		const diff = buildFileDiff('alpha\n', [{ newText: 'x', oldText: '' }]);

		expect(diff.unlocated).toEqual([0]);
	});
});

describe('renderUnifiedDiff', () => {
	it('returns empty string for empty diff', () => {
		expect(renderUnifiedDiff([])).toBe('');
	});

	it('prefixes each line with `+`, `-`, or a single space', () => {
		const lines: DiffLine[] = [
			{ kind: DiffLineKind.CONTEXT, text: 'ctx' },
			{ kind: DiffLineKind.ADD, text: 'plus' },
			{ kind: DiffLineKind.REMOVE, text: 'minus' }
		];

		expect(renderUnifiedDiff(lines)).toBe(' ctx\n+plus\n-minus');
	});

	it('ignores oldLine/newLine metadata when emitting prefixes', () => {
		const lines: DiffLine[] = [
			{ kind: DiffLineKind.CONTEXT, newLine: 1, oldLine: 1, text: 'a' },
			{ kind: DiffLineKind.ADD, newLine: 2, text: 'b' }
		];

		expect(renderUnifiedDiff(lines)).toBe(' a\n+b');
	});
});
