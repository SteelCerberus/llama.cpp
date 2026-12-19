// FilePanelStore: open/autosave/review/width logic, the synthetic
// file-change message, and the path utils behind them.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/services/database.service.ts', () => ({
	DatabaseService: {
		updateMessage: vi.fn()
	}
}));

import { RESP_TYPE_BASE64 } from '#lib/constants/index.ts';
import { BuiltInTool, MessageRole, MessageType } from '#lib/enums/index.ts';
import { ChatService } from '#lib/services/chat.service.ts';
import { DatabaseService } from '#lib/services/database.service.ts';
import { ToolsService } from '#lib/services/tools.service.ts';
import { agentMode } from '#lib/stores/agent-mode.svelte.ts';
import { chatStore } from '#lib/stores/chat/index.svelte.ts';
import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
import { filePanelStore } from '#lib/stores/file-panel.svelte.ts';
import { toolsStore } from '#lib/stores/tools.svelte.ts';
import type { ApiChatMessageData, EditFileEdit } from '#lib/types/index.ts';
import {
	formatFileChangeMessage,
	parseFileChangeMessage,
	parseFileOpenMessage,
	sameFilePath
} from '#lib/utils/index.ts';

const EDITS: EditFileEdit[] = [
	{ newText: 'two', oldText: 'one' },
	{ newText: 'four', oldText: 'three' }
];

/** Let a fire-and-forget store call's promise chain settle. */
async function drainMicrotasks(): Promise<void> {
	await Promise.resolve();
	await Promise.resolve();
	await Promise.resolve();
}

beforeEach(() => {
	conversationsStore.activeConversation = null;
	conversationsStore.activeMessages = [];

	vi.spyOn(toolsStore, 'serverHome', 'get').mockReturnValue(null);
	vi.spyOn(toolsStore, 'resolveServerHome').mockResolvedValue(null);
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	filePanelStore.close();
});

describe('filePanelStore.openFile', () => {
	it('reads the file through read_file and decodes it', async () => {
		const read = vi
			.spyOn(ToolsService, 'executeToolRaw')
			.mockResolvedValue({ base64: btoa('hello world'), size_bytes: 11 });

		await filePanelStore.openFile('/tmp/a.txt');

		expect(read).toHaveBeenCalledWith(
			BuiltInTool.SERVER_READ_FILE,
			{ path: '/tmp/a.txt' },
			undefined,
			undefined,
			RESP_TYPE_BASE64
		);
		expect(filePanelStore.content).toBe('hello world');
		expect(filePanelStore.isDirty).toBe(false);
		expect(filePanelStore.isOpen).toBe(true);
	});

	it('surfaces the read error', async () => {
		vi.spyOn(ToolsService, 'executeToolRaw').mockResolvedValue({ error: 'no such file' });

		await filePanelStore.openFile('/tmp/x.txt');

		expect(filePanelStore.loadError).toBe('no such file');
		expect(filePanelStore.isOpen).toBe(true);
	});

	it('reads relative paths against the conversation cwd', async () => {
		conversationsStore.activeConversation = { cwd: '/proj' } as never;

		const read = vi
			.spyOn(ToolsService, 'executeToolRaw')
			.mockResolvedValue({ base64: '', size_bytes: 0 });

		await filePanelStore.openFile('a.txt');

		expect(read.mock.calls[0][3]).toBe('/proj');
	});
});

describe('filePanelStore.reloadAfterEdit', () => {
	it('picks up a change made outside the panel', async () => {
		const read = vi
			.spyOn(ToolsService, 'executeToolRaw')
			.mockResolvedValue({ base64: btoa('first'), size_bytes: 5 });

		await filePanelStore.openFile('/tmp/a.txt');
		expect(filePanelStore.content).toBe('first');

		read.mockResolvedValue({ base64: btoa('second'), size_bytes: 6 });

		await filePanelStore.reloadAfterEdit();

		expect(filePanelStore.content).toBe('second');
		expect(filePanelStore.isDirty).toBe(false);
	});

	it('discards a pending autosave so the disk version stands', async () => {
		vi.useFakeTimers();
		const read = vi
			.spyOn(ToolsService, 'executeToolRaw')
			.mockResolvedValue({ base64: btoa('first'), size_bytes: 5 });

		await filePanelStore.openFile('/tmp/a.txt');
		filePanelStore.setUserContent('draft');

		read.mockResolvedValue({ base64: btoa('second'), size_bytes: 6 });

		await filePanelStore.reloadAfterEdit();
		await vi.advanceTimersByTimeAsync(1000);

		expect(filePanelStore.content).toBe('second');
		expect(filePanelStore.isDirty).toBe(false);
	});
});

describe('filePanelStore autosave', () => {
	it('writes and records once the editor goes idle', async () => {
		vi.useFakeTimers();
		vi.spyOn(ToolsService, 'executeToolRaw').mockResolvedValue({
			base64: btoa('old'),
			size_bytes: 3
		});

		const write = vi
			.spyOn(ToolsService, 'executeTool')
			.mockResolvedValue({ content: 'ok', isError: false });
		const record = vi.spyOn(chatStore, 'recordFileChange').mockResolvedValue(undefined);

		await filePanelStore.openFile('/tmp/a.txt');
		filePanelStore.setUserContent('typed');

		expect(filePanelStore.isDirty).toBe(true);

		await vi.advanceTimersByTimeAsync(799);
		expect(write).not.toHaveBeenCalled();

		await vi.advanceTimersByTimeAsync(1);
		await drainMicrotasks();

		expect(write).toHaveBeenCalledWith(
			BuiltInTool.SERVER_WRITE_FILE,
			{ content: 'typed', path: '/tmp/a.txt' },
			undefined,
			undefined
		);
		expect(record).toHaveBeenCalledWith('/tmp/a.txt');
		expect(filePanelStore.isDirty).toBe(false);
	});

	it('reschedules while the user keeps typing', async () => {
		vi.useFakeTimers();
		vi.spyOn(ToolsService, 'executeToolRaw').mockResolvedValue({
			base64: btoa('old'),
			size_bytes: 3
		});

		const write = vi
			.spyOn(ToolsService, 'executeTool')
			.mockResolvedValue({ content: 'ok', isError: false });

		await filePanelStore.openFile('/tmp/a.txt');
		filePanelStore.setUserContent('a');
		await vi.advanceTimersByTimeAsync(400);
		filePanelStore.setUserContent('ab');
		await vi.advanceTimersByTimeAsync(400);
		filePanelStore.setUserContent('abc');

		await vi.advanceTimersByTimeAsync(800);
		await drainMicrotasks();

		expect(write).toHaveBeenCalledTimes(1);
		expect(write).toHaveBeenCalledWith(
			BuiltInTool.SERVER_WRITE_FILE,
			{ content: 'abc', path: '/tmp/a.txt' },
			undefined,
			undefined
		);
	});

	it('close() flushes pending changes', async () => {
		vi.spyOn(ToolsService, 'executeToolRaw').mockResolvedValue({
			base64: btoa('old'),
			size_bytes: 3
		});

		const write = vi
			.spyOn(ToolsService, 'executeTool')
			.mockResolvedValue({ content: 'ok', isError: false });
		const record = vi.spyOn(chatStore, 'recordFileChange').mockResolvedValue(undefined);

		await filePanelStore.openFile('/tmp/a.txt');
		filePanelStore.setUserContent('new');
		filePanelStore.close();
		await drainMicrotasks();

		expect(write).toHaveBeenCalledTimes(1);
		expect(record).toHaveBeenCalledWith('/tmp/a.txt');
		expect(filePanelStore.isOpen).toBe(false);
	});

	it('skips the write when the editor matches the saved content', async () => {
		vi.spyOn(ToolsService, 'executeToolRaw').mockResolvedValue({
			base64: btoa('old'),
			size_bytes: 3
		});

		const write = vi
			.spyOn(ToolsService, 'executeTool')
			.mockResolvedValue({ content: 'ok', isError: false });

		await filePanelStore.openFile('/tmp/a.txt');
		await filePanelStore.flushAutosave();

		expect(write).not.toHaveBeenCalled();
	});
});

describe('filePanelStore edit review', () => {
	it('resolves with the accepted chunks once every chunk is decided', async () => {
		vi.spyOn(ToolsService, 'executeToolRaw').mockResolvedValue({
			base64: btoa('one\nthree\n'),
			size_bytes: 12
		});

		await filePanelStore.openFile('/tmp/a.txt');

		const review = filePanelStore.requestEditReview({
			edits: EDITS,
			path: '/tmp/a.txt',
			toolCallId: 'call_1'
		});

		await Promise.resolve();

		expect(filePanelStore.pendingEdit).toEqual({
			decisions: ['pending', 'pending'],
			edits: EDITS,
			path: '/tmp/a.txt',
			toolCallId: 'call_1'
		});

		let settled: EditFileEdit[] | null | 'unset' = 'unset';

		void review.then((r) => {
			settled = r;
		});

		filePanelStore.decideChunk(0, 'accepted');
		await drainMicrotasks();

		expect(settled).toBe('unset');

		filePanelStore.decideChunk(1, 'rejected');
		await drainMicrotasks();

		expect(settled).toEqual([{ newText: 'two', oldText: 'one' }]);
		expect(filePanelStore.pendingEdit).toBeNull();
	});

	it('aborting the flow resolves the review null', async () => {
		vi.spyOn(ToolsService, 'executeToolRaw').mockResolvedValue({
			base64: btoa('one\nthree\n'),
			size_bytes: 12
		});

		await filePanelStore.openFile('/tmp/a.txt');

		const controller = new AbortController();
		const review = filePanelStore.requestEditReview({
			edits: EDITS,
			path: '/tmp/a.txt',
			signal: controller.signal,
			toolCallId: 'call_1'
		});

		await Promise.resolve();
		controller.abort();

		expect(await review).toBeNull();
	});

	it('an already-aborted signal resolves null without showing a review', async () => {
		const controller = new AbortController();

		controller.abort();

		const review = await filePanelStore.requestEditReview({
			edits: EDITS,
			path: '/tmp/a.txt',
			signal: controller.signal,
			toolCallId: 'call_1'
		});

		expect(review).toBeNull();
		expect(filePanelStore.pendingEdit).toBeNull();
	});

	it('accept-all and reject-all settle the whole review', async () => {
		vi.spyOn(ToolsService, 'executeToolRaw').mockResolvedValue({
			base64: btoa('one\nthree\n'),
			size_bytes: 12
		});

		await filePanelStore.openFile('/tmp/a.txt');

		const accepted = filePanelStore.requestEditReview({
			edits: EDITS,
			path: '/tmp/a.txt',
			toolCallId: 'call_1'
		});

		await Promise.resolve();
		filePanelStore.acceptAll();

		expect(await accepted).toEqual(EDITS);

		const rejected = filePanelStore.requestEditReview({
			edits: EDITS,
			path: '/tmp/a.txt',
			toolCallId: 'call_1'
		});

		await Promise.resolve();
		filePanelStore.rejectAll();

		expect(await rejected).toEqual([]);
	});

	it('keeps a review across close() and drops it when another file opens', async () => {
		vi.spyOn(ToolsService, 'executeToolRaw').mockResolvedValue({
			base64: btoa('one\nthree\n'),
			size_bytes: 12
		});

		await filePanelStore.openFile('/tmp/a.txt');

		const review = filePanelStore.requestEditReview({
			edits: EDITS,
			path: '/tmp/a.txt',
			toolCallId: 'call_1'
		});

		await Promise.resolve();

		filePanelStore.close();

		expect(filePanelStore.pendingEdit).not.toBeNull();

		await filePanelStore.openFile('/tmp/b.txt');

		expect(await review).toBeNull();
		expect(filePanelStore.pendingEdit).toBeNull();
	});

	it('pre-rejects chunks the file does not contain', async () => {
		vi.spyOn(ToolsService, 'executeToolRaw').mockResolvedValue({
			base64: btoa('one\n'),
			size_bytes: 4
		});

		await filePanelStore.openFile('/tmp/a.txt');

		const review = filePanelStore.requestEditReview({
			edits: EDITS,
			path: '/tmp/a.txt',
			toolCallId: 'call_1'
		});

		await Promise.resolve();

		// 'three' is not in the file: rejected up front, 'one' still decides
		expect(filePanelStore.pendingEdit?.decisions).toEqual(['pending', 'rejected']);

		filePanelStore.decideChunk(0, 'accepted');

		expect(await review).toEqual([EDITS[0]]);
	});

	it('settles an all-dead review immediately with nothing accepted', async () => {
		vi.spyOn(ToolsService, 'executeToolRaw').mockResolvedValue({
			base64: btoa('alpha\n'),
			size_bytes: 6
		});

		await filePanelStore.openFile('/tmp/a.txt');

		const review = filePanelStore.requestEditReview({
			edits: EDITS,
			path: '/tmp/a.txt',
			toolCallId: 'call_1'
		});

		expect(await review).toEqual([]);
		expect(filePanelStore.pendingEdit).toBeNull();
	});

	it('keeps a dead chunk out of the accepted set', async () => {
		vi.spyOn(ToolsService, 'executeToolRaw').mockResolvedValue({
			base64: btoa('one\n'),
			size_bytes: 4
		});

		await filePanelStore.openFile('/tmp/a.txt');

		const review = filePanelStore.requestEditReview({
			edits: EDITS,
			path: '/tmp/a.txt',
			toolCallId: 'call_1'
		});

		await Promise.resolve();

		// accepting a dead chunk must not stick, and accept-all must not
		// revive it
		filePanelStore.decideChunk(1, 'accepted');

		expect(filePanelStore.pendingEdit?.decisions).toEqual(['pending', 'rejected']);

		filePanelStore.acceptAll();

		expect(await review).toEqual([EDITS[0]]);
	});
});

describe('filePanelStore width', () => {
	it('clamps between the panel and chat-column minimums', () => {
		vi.stubGlobal('window', { innerWidth: 1440 });

		filePanelStore.setPanelWidth(100);
		expect(filePanelStore.panelWidth).toBe(320);

		filePanelStore.setPanelWidth(5000);
		expect(filePanelStore.panelWidth).toBe(1080);

		filePanelStore.setPanelWidth(500);
		expect(filePanelStore.panelWidth).toBe(500);
	});
});

describe('chatStore.recordFileChange', () => {
	it('records the change as a synthetic message', async () => {
		conversationsStore.activeConversation = { archived: false, cwd: null, id: 'c1' } as never;
		vi.spyOn(toolsStore, 'resolveServerHome').mockResolvedValue('/home/test');

		const add = vi.spyOn(chatStore, 'addMessage').mockResolvedValue(undefined as never);

		await chatStore.recordFileChange('/home/test/a.txt');

		expect(add).toHaveBeenCalledWith(
			MessageRole.USER,
			'<system>The user modified [file:///home/test/a.txt](~/a.txt) in the file panel. The file on disk now holds their version - re-read it before making further edits.</system>',
			MessageType.TEXT,
			'-1',
			undefined,
			true
		);
	});

	it('reuses the trailing file-change row for the same file', async () => {
		conversationsStore.activeConversation = { archived: false, cwd: null, id: 'c1' } as never;
		vi.spyOn(toolsStore, 'resolveServerHome').mockResolvedValue('/home/test');

		const content =
			'<system>The user modified [file:///home/test/a.txt](~/a.txt) in the file panel. The file on disk now holds their version - re-read it before making further edits.</system>';

		conversationsStore.activeMessages = [
			{ content, id: 'm1', isSynthetic: true, role: MessageRole.USER } as never
		];

		const update = vi.mocked(DatabaseService.updateMessage);

		update.mockClear();

		const updateIndex = vi
			.spyOn(conversationsStore, 'updateMessageAtIndex')
			.mockReturnValue(undefined);
		const add = vi.spyOn(chatStore, 'addMessage').mockResolvedValue(undefined as never);

		await chatStore.recordFileChange('/home/test/a.txt');

		expect(update).toHaveBeenCalledWith('m1', { content });
		expect(updateIndex).toHaveBeenCalledWith(0, { content });
		expect(add).not.toHaveBeenCalled();
	});

	it('skips recording when the chat has no conversation yet', async () => {
		vi.spyOn(toolsStore, 'resolveServerHome').mockResolvedValue('/home/test');

		const add = vi.spyOn(chatStore, 'addMessage').mockResolvedValue(undefined as never);

		await chatStore.recordFileChange('/home/test/a.txt');

		expect(add).not.toHaveBeenCalled();
	});
});

describe('chatStore.recordFileOpen', () => {
	it('records the open as a synthetic message', async () => {
		conversationsStore.activeConversation = { archived: false, cwd: null, id: 'c1' } as never;
		vi.spyOn(toolsStore, 'resolveServerHome').mockResolvedValue('/home/test');

		const add = vi.spyOn(chatStore, 'addMessage').mockResolvedValue(undefined as never);

		await chatStore.recordFileOpen('/home/test/a.txt');

		expect(add).toHaveBeenCalledWith(
			MessageRole.USER,
			'<system>The user has [file:///home/test/a.txt](~/a.txt) open in the file panel; their edits are saved to disk.</system>',
			MessageType.TEXT,
			'-1',
			undefined,
			true
		);
	});

	it('reuses the trailing open row for the same file', async () => {
		conversationsStore.activeConversation = { archived: false, cwd: null, id: 'c1' } as never;
		vi.spyOn(toolsStore, 'resolveServerHome').mockResolvedValue('/home/test');

		const content =
			'<system>The user has [file:///home/test/a.txt](~/a.txt) open in the file panel; their edits are saved to disk.</system>';

		conversationsStore.activeMessages = [
			{ content, id: 'm1', isSynthetic: true, role: MessageRole.USER } as never
		];

		const update = vi.mocked(DatabaseService.updateMessage);

		update.mockClear();

		const updateIndex = vi
			.spyOn(conversationsStore, 'updateMessageAtIndex')
			.mockReturnValue(undefined);
		const add = vi.spyOn(chatStore, 'addMessage').mockResolvedValue(undefined as never);

		await chatStore.recordFileOpen('/home/test/a.txt');

		expect(update).toHaveBeenCalledWith('m1', { content });
		expect(updateIndex).toHaveBeenCalledWith(0, { content });
		expect(add).not.toHaveBeenCalled();
	});

	it('skips recording when the chat has no conversation yet', async () => {
		vi.spyOn(toolsStore, 'resolveServerHome').mockResolvedValue('/home/test');

		const add = vi.spyOn(chatStore, 'addMessage').mockResolvedValue(undefined as never);

		await chatStore.recordFileOpen('/home/test/a.txt');

		expect(add).not.toHaveBeenCalled();
	});

	it('parses the formatted open message back', () => {
		const info = parseFileOpenMessage(
			'<system>The user has [file:///home/test/a.txt](~/a.txt) open in the file panel; their edits are saved to disk.</system>'
		);

		expect(info).toEqual({ display: '~/a.txt', path: '/home/test/a.txt' });
	});
});

describe('file-change message utils', () => {
	it('formats a file change with both path forms', () => {
		expect(formatFileChangeMessage('/home/test/a.txt', '/home/test')).toBe(
			'<system>The user modified [file:///home/test/a.txt](~/a.txt) in the file panel. The file on disk now holds their version - re-read it before making further edits.</system>'
		);
	});

	it('parses the formatted message back', () => {
		const info = parseFileChangeMessage(
			'<system>The user modified [file:///home/test/a.txt](~/a.txt) in the file panel. The file on disk now holds their version - re-read it before making further edits.</system>'
		);

		expect(info).toEqual({ display: '~/a.txt', path: '/home/test/a.txt' });
	});

	it('parses a legacy message persisted before the system tag', () => {
		const info = parseFileChangeMessage('The user modified [file:///home/test/a.txt](~/a.txt).');

		expect(info).toEqual({ display: '~/a.txt', path: '/home/test/a.txt' });
	});

	it('parses nothing for other messages', () => {
		expect(parseFileChangeMessage('The user changed the cwd.')).toBeNull();
	});
});

describe('sameFilePath', () => {
	it('compares tilde and relative spellings against absolute ones', () => {
		expect(sameFilePath('~/a.txt', '/home/test/a.txt', undefined, '/home/test')).toBe(true);
		expect(sameFilePath('a.txt', '/proj/a.txt', '/proj', undefined)).toBe(true);
		expect(sameFilePath('a.txt', '/other/a.txt', '/proj', undefined)).toBe(false);
	});
});

describe('what the model receives', () => {
	/**
	 * Seed a running conversation whose last message is an assistant answer,
	 * with addMessage/createAssistantMessage standing in for the real ones:
	 * they push into activeMessages like the real pair does, so sendMessage
	 * reads the same lists it would in the app.
	 */
	function seedConversation(convId = 'conv-1'): void {
		conversationsStore.activeConversation = { archived: false, cwd: null, id: convId } as never;
		conversationsStore.activeMessages = [
			{ content: 'an answer', id: 'a1', role: MessageRole.ASSISTANT } as never
		];

		let seq = 0;

		vi.spyOn(chatStore, 'addMessage').mockImplementation(
			async (role, content, _type, _parent, _extras, isSynthetic) => {
				const message = { content, id: `m${seq++}`, isSynthetic, role } as never;

				conversationsStore.addMessageToActive(message);

				return message;
			}
		);
		vi.spyOn(chatStore, 'createAssistantMessage').mockImplementation(async () => {
			const message = { content: '', id: 'assistant-1', role: MessageRole.ASSISTANT } as never;

			conversationsStore.addMessageToActive(message);

			return message;
		});
	}

	it('sends the file-change row with the next prompt', async () => {
		seedConversation();
		vi.spyOn(toolsStore, 'resolveServerHome').mockResolvedValue('/home/test');
		vi.spyOn(agentMode, 'enabled', 'get').mockReturnValue(false);
		const sent = vi.spyOn(ChatService, 'sendMessage').mockResolvedValue(undefined);

		await chatStore.recordFileChange('/home/test/a.txt');
		await chatStore.sendMessage('next');

		const payload = sent.mock.calls[0][0] as ApiChatMessageData[];
		const contents = payload.map((message) => message.content);

		expect(contents).toContain(
			'<system>The user modified [file:///home/test/a.txt](~/a.txt) in the file panel. The file on disk now holds their version - re-read it before making further edits.</system>'
		);
		expect(contents).toContain('next');
	});

	it('carries the open file with every request while the panel is open', async () => {
		seedConversation('conv-2');
		vi.spyOn(toolsStore, 'resolveServerHome').mockResolvedValue('/home/test');
		vi.spyOn(agentMode, 'enabled', 'get').mockReturnValue(false);
		const sent = vi.spyOn(ChatService, 'sendMessage').mockResolvedValue(undefined);

		vi.spyOn(ToolsService, 'executeToolRaw').mockResolvedValue({
			base64: btoa('hello'),
			size_bytes: 5
		});

		await filePanelStore.openFile('/home/test/a.txt');
		await chatStore.sendMessage('next');

		const payload = sent.mock.calls[0][0] as ApiChatMessageData[];

		expect(payload[payload.length - 1]).toEqual({
			content:
				'<system>The user has [file:///home/test/a.txt](~/a.txt) open in the file panel; their edits are saved to disk.</system>',
			role: MessageRole.USER
		});
	});
});
