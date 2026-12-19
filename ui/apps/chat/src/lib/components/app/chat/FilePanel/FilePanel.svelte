<script lang="ts">
	import FilePanelEditor from './FilePanelEditor.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { FilePenLine, Loader2, RotateCcw, X, XCircle } from '@lucide/svelte';
	import type { FilePanelChunkDecision } from '#lib/stores/file-panel.svelte.ts';
	import { filePanelStore, toolsStore } from '#lib/stores/index.ts';
	import {
		abbreviateHome,
		buildFileDiff,
		type DiffLine,
		lastPathSegment,
		prefixFor
	} from '#lib/utils/index.ts';

	/**
	 * The file workspace shown beside the chat: the open file's header with
	 * its save state, the editor, or - while the model's `edit_file` waits -
	 * the whole-file review with per-chunk accept/reject. The review's
	 * buttons resolve the tool call's promise, so the flow continues the
	 * moment the user decides.
	 */
	const home = $derived(toolsStore.serverHome);
	const openPath = $derived(filePanelStore.openPath);
	const review = $derived(filePanelStore.pendingEdit);
	// The whole open file with the review's chunks laid over it; `unlocated`
	// lists the chunks whose text is not in the file.
	const fileDiff = $derived(
		review === null ? null : buildFileDiff(filePanelStore.content, review.edits)
	);
	const fileName = $derived(openPath === null ? '' : lastPathSegment(openPath));
	const displayPath = $derived(openPath === null ? '' : abbreviateHome(openPath, home));
</script>

{#if openPath}
	<div class="flex h-full flex-col bg-background">
		<div class="flex items-center gap-2 border-b border-divider px-3 py-2">
			<FilePenLine class="size-icon-sm shrink-0 text-muted-foreground" />

			<div class="min-w-0 flex-1">
				<div class="truncate text-body-sm font-medium">{fileName}</div>

				<div class="truncate text-caption text-muted-foreground" title={openPath}>
					{displayPath}
				</div>
			</div>

			{#if filePanelStore.saveError}
				<span
					class="flex shrink-0 items-center gap-1 text-caption text-fg-danger"
					title={filePanelStore.saveError}
				>
					<XCircle class="size-icon-xs shrink-0" /> Save failed
				</span>
			{:else if filePanelStore.isSaving}
				<span class="flex shrink-0 items-center gap-1 text-caption text-muted-foreground">
					<Loader2 class="size-icon-xs animate-spin" /> Saving…
				</span>
			{:else if filePanelStore.isDirty}
				<span class="shrink-0 text-caption text-muted-foreground">Unsaved</span>
			{/if}

			<Button
				aria-label="Reload file from disk"
				class="size-7 shrink-0 p-0"
				onclick={() => void filePanelStore.reloadAfterEdit()}
				variant="ghost"
			>
				<RotateCcw class="size-icon-sm" />
			</Button>

			<Button
				aria-label="Close file panel"
				class="size-7 shrink-0 p-0"
				onclick={() => filePanelStore.close()}
				variant="ghost"
			>
				<X class="size-icon-sm" />
			</Button>
		</div>

		<div class="min-h-0 flex-1">
			{#if filePanelStore.isLoading}
				<div class="flex h-full items-center justify-center">
					<Loader2 class="size-icon-md animate-spin text-muted-foreground" />
				</div>
			{:else if filePanelStore.loadError}
				<div class="flex h-full flex-col items-center justify-center gap-2 px-4 text-center">
					<XCircle class="size-icon-md text-fg-danger" />

					<p class="text-body-sm text-muted-foreground">{filePanelStore.loadError}</p>
				</div>
			{:else if review && fileDiff}
				<div class="flex h-full flex-col">
					<div class="flex items-center justify-between gap-2 border-b px-3 py-2">
						<span class="text-caption text-muted-foreground">
							Proposed edit - review each change
						</span>

						<div class="flex gap-1.5">
							<Button onclick={() => filePanelStore.rejectAll()} size="xs" variant="outline">
								Reject all
							</Button>

							<Button onclick={() => filePanelStore.acceptAll()} size="xs">Accept all</Button>
						</div>
					</div>

					<div class="min-h-0 flex-1 overflow-y-auto p-3">
						<div class="diff-block">
							{#each fileDiff.segments as segment, si (si)}
								{#if segment.editIndex !== undefined}
									{@render editHead(
										segment.editIndex,
										review.edits.length,
										review.decisions[segment.editIndex],
										'diff-edit-head',
										segment.fuzzy
									)}
								{/if}

								{@render diffLines(segment.rows)}
							{/each}
						</div>

						{#if fileDiff.unlocated.length > 0}
							<p class="mb-1.5 mt-3 text-caption text-muted-foreground">
								These changes cannot be applied to the current file contents:
							</p>

							<div class="flex flex-col gap-1.5">
								{#each fileDiff.unlocated as ei (ei)}
									{@render editHead(ei, review.edits.length, review.decisions[ei])}
								{/each}
							</div>
						{/if}
					</div>
				</div>
			{:else}
				<div class="h-full p-3">
					<div class="h-full overflow-hidden rounded-xl elevated-surface bg-(--surface-raised)">
						<FilePanelEditor
							content={filePanelStore.content}
							onChange={(text) => filePanelStore.setUserContent(text)}
						/>
					</div>
				</div>
			{/if}
		</div>
	</div>
{/if}

{#snippet editHead(
	ei: number,
	total: number,
	decision: FilePanelChunkDecision,
	wrapperClass: string = '',
	fuzzy: boolean = false
)}
	<div class="flex items-center justify-between gap-2 {wrapperClass}">
		<span
			class="text-caption text-muted-foreground/70 italic"
			title={fuzzy ? 'The server applies this with whitespace and quote normalization' : undefined}
		>
			Edit {ei + 1}&nbsp;of&nbsp;{total}
		</span>

		{#if decision === 'pending'}
			<span class="flex gap-1.5">
				<Button
					onclick={() => filePanelStore.decideChunk(ei, 'rejected')}
					size="xs"
					variant="outline"
				>
					Reject
				</Button>

				<Button onclick={() => filePanelStore.decideChunk(ei, 'accepted')} size="xs">Accept</Button>
			</span>
		{:else}
			<span
				class="text-caption {decision === 'accepted' ? 'text-fg-success' : 'text-muted-foreground'}"
			>
				{decision === 'accepted' ? 'Accepted' : 'Rejected'}
			</span>
		{/if}
	</div>
{/snippet}

{#snippet diffLines(rows: DiffLine[])}
	{#each rows as line, li (li)}
		<div class="diff-line diff-{line.kind}">
			<span class="diff-marker">{prefixFor(line.kind)}</span>

			<span class="diff-text">{line.text || ' '}</span>
		</div>
	{/each}
{/snippet}

<style>
	/* The proposed changes sit in a quiet, recessed well of the panel's muted
	   surface; the status washes mark added and removed lines. */
	.diff-block {
		border-radius: 0.875rem;
		background: var(--surface-muted);
		box-shadow: var(--elevation-inset);
		padding: 0.75rem 0;
	}

	/* Each row is a marker column plus the text, at the editor's reading
	 * metrics, so the review reads like the sheet it marks up. Prose wraps
	 * like the editor instead of scrolling sideways. */
	.diff-line {
		display: grid;
		grid-template-columns: 1.5rem 1fr;
		font-size: 1rem;
		line-height: 1.7;
		align-items: stretch;
	}

	.diff-marker {
		text-align: center;
		user-select: none;
	}

	.diff-line.diff-add {
		background-color: var(--surface-success);
		color: var(--fg-success);
	}

	.diff-line.diff-remove {
		background-color: var(--surface-danger);
		color: var(--fg-danger);
	}

	/* Chunk header inside the sheet: a soft hairline, not a hard rule. */
	.diff-edit-head {
		padding: 0.375rem 0.9rem 0.5rem;
		border-bottom: 1px solid color-mix(in oklch, var(--fg-muted) 20%, transparent);
	}

	.diff-text {
		padding-right: 0.9rem;
		white-space: pre-wrap;
		overflow-wrap: break-word;
		min-width: 0;
	}
</style>
