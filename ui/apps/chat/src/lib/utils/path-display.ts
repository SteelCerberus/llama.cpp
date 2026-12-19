import {
	CWD_CHANGED_PREFIX,
	CWD_CLEARED_TEXT,
	CWD_LINK_REGEX,
	FILE_CHANGED_PREFIX,
	FILE_OPEN_PREFIX,
	FILE_URI_PREFIX,
	HOME_TILDE,
	HOME_TILDE_PREFIX,
	PATH_SEPARATOR,
	SYSTEM_NOTE_PREFIX,
	SYSTEM_NOTE_SUFFIX,
	TRAILING_SLASHES_REGEX
} from '#lib/constants/index.ts';

/** `~` or a path under it, as typed or as a search from `~` returns it. */
function isTildePath(path: string): boolean {
	return path === HOME_TILDE || path.startsWith(HOME_TILDE_PREFIX);
}

/** Strip the optional <system> wrapper; rows persisted before it existed have none. */
function stripSystemNote(content: string): string {
	const trimmed = content.trim();

	if (trimmed.startsWith(SYSTEM_NOTE_PREFIX) && trimmed.endsWith(SYSTEM_NOTE_SUFFIX)) {
		return trimmed
			.slice(SYSTEM_NOTE_PREFIX.length, trimmed.length - SYSTEM_NOTE_SUFFIX.length)
			.trim();
	}

	return trimmed;
}

export function lastPathSegment(p: string): string {
	const trimmed = p.replace(TRAILING_SLASHES_REGEX, '');
	const idx = trimmed.lastIndexOf(PATH_SEPARATOR);

	return idx === -1 ? trimmed : trimmed.slice(idx + 1);
}

// `~/...` under `home` (a path already written from `~` stays as it is); falls back to the
// basename when home is unknown or the path is outside it.
export function abbreviateWorkingDir(
	path: string | null | undefined,
	home: string | null | undefined
): string {
	if (!path) return '';

	if (isTildePath(path)) return path;

	if (!home) return lastPathSegment(path);

	if (path === home) return HOME_TILDE;

	if (path.startsWith(home + PATH_SEPARATOR))
		return HOME_TILDE_PREFIX + path.slice(home.length + 1);

	return lastPathSegment(path);
}

// Unlike abbreviateWorkingDir, paths outside `home` are returned
// unchanged - used where the full path matters.
export function abbreviateHome(path: string, home: string | null | undefined): string {
	if (isTildePath(path)) return path;

	if (!home) return path;

	if (path === home) return HOME_TILDE;

	if (path.startsWith(home + PATH_SEPARATOR))
		return HOME_TILDE_PREFIX + path.slice(home.length + 1);

	return path;
}

export { CWD_CHANGED_PREFIX, CWD_CLEARED_TEXT } from '#lib/constants/index.ts';

export interface CwdMessageInfo {
	// absolute server-side path, null when the cwd was cleared
	path: string | null;
	// display form shown in the UI (e.g. ~/Documents)
	display: string;
}

/**
 * Format a synthetic cwd-change message. The path travels as
 * `[file:///abs/path](display)` so both the absolute and short form are
 * visible to the model and parseable back by the UI. The note is wrapped
 * in a `<system>` tag: it comes from the app, not from the user.
 */
export function formatCwdMessage(cwd: string, home: string | null): string {
	const display = abbreviateWorkingDir(cwd, home);

	return `${SYSTEM_NOTE_PREFIX}${CWD_CHANGED_PREFIX}[${FILE_URI_PREFIX}${cwd}](${display}).${SYSTEM_NOTE_SUFFIX}`;
}

/** Format the synthetic "working directory cleared" message. */
export function formatCwdClearedMessage(): string {
	return `${SYSTEM_NOTE_PREFIX}${CWD_CLEARED_TEXT}${SYSTEM_NOTE_SUFFIX}`;
}

/**
 * Parse a synthetic cwd message back into its parts. The caller must
 * already know the message is synthetic (via the persisted `isSynthetic`
 * flag); this only extracts the path.
 */
export function parseCwdMessage(content: string): CwdMessageInfo | null {
	const trimmed = stripSystemNote(content);

	if (trimmed === CWD_CLEARED_TEXT) {
		return { display: '', path: null };
	}

	if (trimmed.startsWith(CWD_CHANGED_PREFIX)) {
		const rest = trimmed.slice(CWD_CHANGED_PREFIX.length);
		// not anchored to the end: guidance may follow the link
		const link = rest.match(CWD_LINK_REGEX);

		if (link) return { display: link[2], path: link[1] };

		return { display: rest, path: rest };
	}

	return null;
}

export interface FileChangeMessageInfo {
	path: string;
	display: string;
}

/**
 * Format a synthetic file-change message (the user modified a file in the
 * file panel). The path travels as `[file:///abs/path](display)`, the same
 * shape as a cwd message, so the model sees both forms and the UI parses
 * them back identically. The note is wrapped in a `<system>` tag and tells
 * the model to re-read: its cached copy of the file is stale.
 */
export function formatFileChangeMessage(path: string, home: string | null): string {
	const display = abbreviateHome(path, home);

	return `${SYSTEM_NOTE_PREFIX}${FILE_CHANGED_PREFIX}[${FILE_URI_PREFIX}${path}](${display}) in the file panel. The file on disk now holds their version - re-read it before making further edits.${SYSTEM_NOTE_SUFFIX}`;
}

/**
 * Format the trailing note that tells the model which file the user has open
 * in the file panel. Not persisted: it rides along with every request while
 * the panel is open, so the model always knows the current state instead of
 * waiting for a history row. Wrapped in a `<system>` tag: it comes from the
 * app, not from the user.
 */
export function formatFilePanelOpenMessage(path: string, home: string | null): string {
	const display = abbreviateHome(path, home);

	return `${SYSTEM_NOTE_PREFIX}${FILE_OPEN_PREFIX}[${FILE_URI_PREFIX}${path}](${display}) open in the file panel; their edits are saved to disk.${SYSTEM_NOTE_SUFFIX}`;
}

/**
 * Parse a synthetic file-change message back into its parts. The caller
 * must already know the message is synthetic (via the persisted
 * `isSynthetic` flag); this only extracts the path.
 */
export function parseFileChangeMessage(content: string): FileChangeMessageInfo | null {
	const trimmed = stripSystemNote(content);

	if (!trimmed.startsWith(FILE_CHANGED_PREFIX)) return null;

	const rest = trimmed.slice(FILE_CHANGED_PREFIX.length);
	const link = rest.match(CWD_LINK_REGEX);

	if (link) return { display: link[2], path: link[1] };

	return { display: rest, path: rest };
}

export interface FileOpenMessageInfo {
	path: string;
	display: string;
}

/**
 * Parse a synthetic file-open message (the user opened a file in the file
 * panel) back into its parts. Same `[file:///abs](display)` link shape as
 * the other synthetic messages.
 */
export function parseFileOpenMessage(content: string): FileOpenMessageInfo | null {
	const trimmed = stripSystemNote(content);

	if (!trimmed.startsWith(FILE_OPEN_PREFIX)) return null;

	const rest = trimmed.slice(FILE_OPEN_PREFIX.length);
	const link = rest.match(CWD_LINK_REGEX);

	if (link) return { display: link[2], path: link[1] };

	return { display: rest, path: rest };
}
