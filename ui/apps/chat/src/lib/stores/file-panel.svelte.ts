/**
 * FilePanelStore - the file workspace shown beside the chat
 *
 * Owns the one file the panel has open: its content (read through the
 * server `read_file` tool), the user's edits (autosaved through
 * `write_file`, each save recorded as a synthetic message so the model
 * sees it next turn), the panel width (persisted), and the accept/reject
 * review of an `edit_file` the model requested for the open file.
 *
 * The review mirrors the agentic permission gate: {@link requestEditReview}
 * returns a promise the panel's accept/reject buttons resolve, so the tool
 * call waits for the user's decision instead of asking permission up front.
 */

import {
	FILE_PANEL_WIDTH_LOCALSTORAGE_KEY,
	HOME_TILDE,
	HOME_TILDE_PREFIX,
	PATH_SEPARATOR,
	RESP_TYPE_BASE64
} from '#lib/constants/index.ts';
import { BuiltInTool } from '#lib/enums/index.ts';
import { ToolsService } from '#lib/services/tools.service.ts';
// direct imports between stores, not via the barrel, to avoid circular deps
import { chatStore } from '#lib/stores/chat/index.svelte.ts';
import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
import { toolsStore } from '#lib/stores/tools.svelte.ts';
import type { EditFileEdit } from '#lib/types/index.ts';
import { buildFileDiff } from '#lib/utils/compute-line-diff.ts';
import { joinPath } from '#lib/utils/working-directory.ts';
import { browser } from '$app/env';

/** Width the panel starts at, before the user has dragged the divider. */
const DEFAULT_PANEL_WIDTH_PX = 480;
/** The divider cannot be dragged narrower than this. */
const MIN_PANEL_WIDTH_PX = 320;
/** The divider cannot leave the chat column narrower than this. */
const MIN_CHAT_COLUMN_PX = 360;
/** Idle time after the last keystroke before an autosave fires. */
const AUTOSAVE_DEBOUNCE_MS = 800;

/** One chunk of a pending `edit_file` review. */
export type FilePanelChunkDecision = 'pending' | 'accepted' | 'rejected';

/** An `edit_file` the model requested for the open file, awaiting review. */
export interface FilePanelPendingEdit {
	toolCallId: string;
	path: string;
	edits: EditFileEdit[];
	decisions: FilePanelChunkDecision[];
}

class FilePanelStore {
	private _autosaveTimer: ReturnType<typeof setTimeout> | null = null;
	private _content = $state('');
	private _isLoading = $state(false);
	private _isSaving = $state(false);
	private _loadError = $state<string | null>(null);
	private _openPath = $state<string | null>(null);
	private _panelWidth = $state(DEFAULT_PANEL_WIDTH_PX);
	private _pendingEdit = $state<FilePanelPendingEdit | null>(null);
	private _reviewResolver: ((accepted: EditFileEdit[] | null) => void) | null = null;

	/** The last content the server saw: the editor is dirty while it differs. */
	private _savedContent = $state('');
	private _saveError = $state<string | null>(null);

	get content(): string {
		return this._content;
	}

	/** The editor differs from the last content the server saw. */
	get isDirty(): boolean {
		return this._content !== this._savedContent;
	}

	get isLoading(): boolean {
		return this._isLoading;
	}

	get isOpen(): boolean {
		return this._openPath !== null;
	}

	get isSaving(): boolean {
		return this._isSaving;
	}

	get loadError(): string | null {
		return this._loadError;
	}

	get openPath(): string | null {
		return this._openPath;
	}

	get panelWidth(): number {
		return this._panelWidth;
	}

	/**
	 * The edit awaiting review. The panel renders it in place of the editor
	 * while it is set; it survives closing the panel, so reopening the file
	 * re-shows it.
	 */
	get pendingEdit(): FilePanelPendingEdit | null {
		return this._pendingEdit;
	}

	get saveError(): string | null {
		return this._saveError;
	}

	acceptAll(): void {
		this.decideAll('accepted');
	}

	/** Close the panel, saving any pending editor changes first. */
	close(): void {
		void this.flushAutosave();
		this._openPath = null;
		this._content = '';
		this._savedContent = '';
		this._loadError = null;
	}

	/** Persist the current panel width. */
	commitPanelWidth(): void {
		if (!browser) return;

		try {
			localStorage.setItem(FILE_PANEL_WIDTH_LOCALSTORAGE_KEY, String(this._panelWidth));
		} catch {
			// storage denied or full: the width simply won't persist
		}
	}

	/** Accept or reject one chunk of the pending review. */
	decideChunk(index: number, decision: 'accepted' | 'rejected'): void {
		const review = this._pendingEdit;

		if (review === null) return;

		const decisions = [...review.decisions];

		// a dead chunk stays rejected: accepting it would fail the whole call
		decisions[index] = this.deadChunks(review.edits).includes(index) ? 'rejected' : decision;
		this._pendingEdit = { ...review, decisions };

		this.maybeResolveReview();
	}

	/**
	 * Write the editor's content to the server. No-op when the editor matches
	 * the last saved content. On success the synthetic file-change message
	 * tells the model the file changed on its next turn.
	 */
	async flushAutosave(): Promise<void> {
		if (this._openPath === null || this._content === this._savedContent) return;

		const path = this._openPath;
		const content = this._content;

		this._isSaving = true;
		this._saveError = null;

		try {
			const result = await ToolsService.executeTool(
				BuiltInTool.SERVER_WRITE_FILE,
				{ content, path },
				undefined,
				conversationsStore.activeConversation?.cwd
			);

			if (result.isError) {
				this._saveError = result.content;

				return;
			}

			this._savedContent = content;
			await chatStore.recordFileChange(path);
		} catch (error) {
			this._saveError = error instanceof Error ? error.message : String(error);
		} finally {
			this._isSaving = false;
		}
	}

	/** Load the persisted panel width (called at app start). */
	initialize(): void {
		if (!browser) return;

		try {
			const stored = localStorage.getItem(FILE_PANEL_WIDTH_LOCALSTORAGE_KEY);
			const width = stored === null ? Number.NaN : Number(stored);

			if (Number.isFinite(width) && width >= MIN_PANEL_WIDTH_PX) {
				this._panelWidth = width;
			}
		} catch {
			// storage denied or unreadable: the default width stands
		}
	}

	/**
	 * Open a file in the panel: read it through the server `read_file` tool
	 * (raw bytes, decoded here) and show it in the editor. A review left over
	 * from a different file is dropped - the user moved on.
	 */
	async openFile(path: string): Promise<void> {
		this.cancelAutosave();
		this.resolvePendingReviewIfDifferent(path);

		this._openPath = path;
		this._content = '';
		this._savedContent = '';
		this._loadError = null;
		this._saveError = null;
		this._isLoading = true;

		try {
			const result = await ToolsService.executeToolRaw(
				BuiltInTool.SERVER_READ_FILE,
				{ path },
				undefined,
				conversationsStore.activeConversation?.cwd,
				RESP_TYPE_BASE64
			);

			if (typeof result.error === 'string') {
				this._loadError = result.error;

				return;
			}

			const text = decodeBase64Utf8(typeof result.base64 === 'string' ? result.base64 : '');

			this._content = text;
			this._savedContent = text;

			// Show the open in the chat as a synthetic message; a no-op on a
			// new chat, which has no conversation to record into yet.
			await chatStore.recordFileOpen(path);
		} catch (error) {
			this._loadError = error instanceof Error ? error.message : String(error);
		} finally {
			this._isLoading = false;
		}
	}

	rejectAll(): void {
		this.decideAll('rejected');
	}

	/**
	 * Re-read the open file from the server: after a tool wrote it, and from
	 * the header's reload button, which picks up changes made outside the
	 * panel (another editor, a shell command).
	 */
	async reloadAfterEdit(): Promise<void> {
		if (this._openPath === null) return;

		await this.openFile(this._openPath);
	}

	/**
	 * Ask the panel to review an `edit_file` for the open file. Resolves with
	 * the chunks the user accepted once every chunk has a decision; `null`
	 * when the flow aborted while waiting. The user's own pending editor
	 * changes are saved first, so the edit applies to what the user last
	 * wrote.
	 *
	 * Chunks the server could not apply are rejected up front: `edit_file`
	 * is all-or-nothing, so offering one would fail the whole call even
	 * when the other chunks apply. A review whose chunks are all dead
	 * settles itself with nothing accepted.
	 */
	requestEditReview(params: {
		edits: EditFileEdit[];
		path: string;
		signal?: AbortSignal;
		toolCallId: string;
	}): Promise<EditFileEdit[] | null> {
		const { edits, path, signal, toolCallId } = params;

		return this.flushAutosave().then(
			() =>
				new Promise<EditFileEdit[] | null>((resolve) => {
					const dead = this.deadChunks(edits);

					this._pendingEdit = {
						decisions: edits.map((_, i) => (dead.includes(i) ? 'rejected' : 'pending')),
						edits,
						path: this.resolvePath(path),
						toolCallId
					};

					if (signal?.aborted) {
						this._pendingEdit = null;
						resolve(null);

						return;
					}

					this._reviewResolver = (accepted) => {
						this._reviewResolver = null;
						this._pendingEdit = null;
						resolve(accepted);
					};

					signal?.addEventListener(
						'abort',
						() => {
							const resolveReview = this._reviewResolver;

							this._reviewResolver = null;
							this._pendingEdit = null;
							resolveReview?.(null);
						},
						{ once: true }
					);

					// an all-dead review has nothing left to decide
					this.maybeResolveReview();
				})
		);
	}

	/** Move the divider. Call {@link commitPanelWidth} on pointerup to persist. */
	setPanelWidth(widthPx: number): void {
		const maxWidth = Math.max(MIN_PANEL_WIDTH_PX, window.innerWidth - MIN_CHAT_COLUMN_PX);

		this._panelWidth = Math.min(Math.max(widthPx, MIN_PANEL_WIDTH_PX), maxWidth);
	}

	/** The editor changed: mark it dirty and schedule an autosave. */
	setUserContent(text: string): void {
		this._content = text;
		this._saveError = null;
		this.scheduleAutosave();
	}

	private cancelAutosave(): void {
		if (this._autosaveTimer !== null) {
			clearTimeout(this._autosaveTimer);
			this._autosaveTimer = null;
		}
	}

	/** The indices of the chunks the server's `edit_file` could not apply
	 *  against the open file's current content. */
	private deadChunks(edits: EditFileEdit[]): number[] {
		return buildFileDiff(this._content, edits).unlocated;
	}

	private decideAll(decision: 'accepted' | 'rejected'): void {
		const review = this._pendingEdit;

		if (review === null) return;

		const dead = this.deadChunks(review.edits);

		this._pendingEdit = {
			...review,
			decisions: review.edits.map((_, i) =>
				decision === 'accepted' && dead.includes(i) ? 'rejected' : decision
			)
		};

		this.maybeResolveReview();
	}

	/** Resolve the review once every chunk has a decision. */
	private maybeResolveReview(): void {
		const review = this._pendingEdit;
		const resolve = this._reviewResolver;

		if (review === null || resolve === null) return;

		if (review.decisions.some((d) => d === 'pending')) return;

		// a dead chunk never joins the accepted set, even if it was decided
		// before the content changed under the review
		const dead = this.deadChunks(review.edits);
		const accepted = review.edits.filter(
			(_, i) => review.decisions[i] === 'accepted' && !dead.includes(i)
		);

		resolve(accepted);
	}

	/** Resolve a path the way the server does, so two spellings compare equal. */
	private resolvePath(p: string): string {
		const home = toolsStore.serverHome;

		if (home && p.startsWith(HOME_TILDE_PREFIX)) {
			return joinPath(home, p.slice(HOME_TILDE.length + 1));
		}

		const cwd = conversationsStore.activeConversation?.cwd;

		if (cwd && !p.startsWith(PATH_SEPARATOR)) {
			return joinPath(cwd, p);
		}

		return p;
	}

	/** Drop a review left over from a different file: the user moved on. */
	private resolvePendingReviewIfDifferent(path: string): void {
		const review = this._pendingEdit;

		if (review !== null && review.path !== this.resolvePath(path)) {
			const resolve = this._reviewResolver;

			this._reviewResolver = null;
			this._pendingEdit = null;
			resolve?.(null);
		}
	}

	private scheduleAutosave(): void {
		this.cancelAutosave();
		this._autosaveTimer = setTimeout(() => {
			this._autosaveTimer = null;
			void this.flushAutosave();
		}, AUTOSAVE_DEBOUNCE_MS);
	}
}

/** Decode the raw bytes read_file returned as UTF-8 text. */
function decodeBase64Utf8(base64: string): string {
	if (!base64) return '';

	const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));

	return new TextDecoder().decode(bytes);
}

export const filePanelStore = new FilePanelStore();
