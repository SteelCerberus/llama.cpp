/**
 * File-panel path helpers: whether two paths name the same file.
 */

import { HOME_TILDE, HOME_TILDE_PREFIX, PATH_SEPARATOR } from '#lib/constants/index.ts';
import { joinPath } from '#lib/utils/working-directory.ts';

/**
 * Whether two paths name the same file. Each is resolved the way the
 * server resolves it - relative against `cwd`, `~/` against `home` -
 * before comparing, so `notes.md`, `~/notes.md` and an absolute path to
 * the same file all match.
 */
export function sameFilePath(
	a: string,
	b: string,
	cwd?: string | null,
	home?: string | null
): boolean {
	return normalizeFilePath(a, cwd, home) === normalizeFilePath(b, cwd, home);
}

function normalizeFilePath(p: string, cwd?: string | null, home?: string | null): string {
	let s = p.trim();

	if (home && s.startsWith(HOME_TILDE_PREFIX)) {
		s = joinPath(home, s.slice(HOME_TILDE.length + 1));
	}

	if (cwd && !s.startsWith(PATH_SEPARATOR)) {
		s = joinPath(cwd, s);
	}

	return s;
}
