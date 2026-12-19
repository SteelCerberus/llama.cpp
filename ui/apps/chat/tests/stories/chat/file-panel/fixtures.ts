// Shared seeds for the FilePanel stories: open the panel on a known file,
// optionally with a pending edit review.

import { override } from '../form/fixtures';
import { ToolsService } from '#lib/services/tools.service.ts';
import { chatStore } from '#lib/stores/chat/index.svelte.ts';
import { filePanelStore } from '#lib/stores/file-panel.svelte.ts';
import { toolsStore } from '#lib/stores/tools.svelte.ts';
import type { EditFileEdit } from '#lib/types/index.ts';

export const FILE_PATH = '/home/user/notes.md';
export const FILE_CONTENT = '# Notes\n\nfirst line\nsecond line\nthird line\n';

export const EDITS: EditFileEdit[] = [
	{ newText: 'second line (edited)', oldText: 'second line' },
	{ newText: 'third line (edited)', oldText: 'third line' }
];

/** Seed the panel with the open file; optionally a pending edit review. */
export function seedOpenFile(edits?: EditFileEdit[]) {
	return () => {
		const restores = [
			override(toolsStore, 'serverHome', '/home/user'),
			override(ToolsService, 'executeToolRaw', async (_toolName, params) => {
				if (params.path === FILE_PATH) {
					return { base64: btoa(FILE_CONTENT), size_bytes: FILE_CONTENT.length };
				}

				return {};
			}),
			override(chatStore, 'recordFileChange', async () => undefined)
		];

		void filePanelStore.openFile(FILE_PATH);

		if (edits) {
			void filePanelStore.requestEditReview({ edits, path: FILE_PATH, toolCallId: 'call_1' });
		}

		return () => {
			for (const restore of restores) restore();
			filePanelStore.close();
		};
	};
}
