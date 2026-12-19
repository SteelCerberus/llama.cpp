<script lang="ts">
	import * as Dialog from '@ggml-org/llama-ui/ui/dialog';
	import { File, Loader2 } from '@lucide/svelte';
	import { SearchInput } from '#lib/components/app/index.ts';
	import {
		FILE_GLOB_SEARCH_PICKERS,
		HOME_TILDE,
		SEARCH,
		UI_DATA_ATTRS
	} from '#lib/constants/index.ts';
	import { BuiltInTool, GlobSearchType, ToolSource } from '#lib/enums/index.ts';
	import { useDebouncedSearch } from '#lib/hooks/use-debounced-search.svelte.ts';
	import { usePickerNavigation } from '#lib/hooks/use-picker-navigation.svelte.ts';
	import { useScrollActiveRow } from '#lib/hooks/use-scroll-active-row.svelte.ts';
	import { conversationsStore, settingsStore, toolsStore } from '#lib/stores/index.ts';
	import type { GlobEntryResult } from '#lib/types/index.ts';
	import { abbreviateHome, runGlobSearchWithChildren } from '#lib/utils/index.ts';

	/**
	 * The file panel's entry picker: search the server's files and open the
	 * picked one beside the chat. The search is the same `file_glob_search`
	 * tool call the mention picker runs, scoped to the conversation's cwd.
	 */
	interface Props {
		/** Bindable: the host opens it from the + menu. */
		open: boolean;
		onSelect: (path: string) => void;
	}

	let { onSelect, open = $bindable(false) }: Props = $props();

	let query = $state('');
	let results = $state<GlobEntryResult[]>([]);
	let searchError = $state<string | null>(null);
	let listEl = $state<HTMLDivElement | null>(null);

	const home = $derived(toolsStore.serverHome);

	// Coerce the depth setting to a positive integer; an invalid value
	// would otherwise reach the server as max_depth 0 = unlimited.
	const searchDepth = $derived.by(() => {
		const n = Number(settingsStore.config.mentionSearchMaxDepth);

		return Number.isInteger(n) && n > 0 ? n : FILE_GLOB_SEARCH_PICKERS.DEFAULT_SEARCH_DEPTH;
	});

	// When the server does not expose file_glob_search (started without
	// --tools) or the user disabled it, the picker still opens but explains
	// why instead of firing searches that would only fail.
	const fileSearchKey = $derived(toolsStore.getPermissionKey(BuiltInTool.SERVER_FILE_GLOB_SEARCH));
	// effective policy: the active conversation's tool policy, or global defaults
	const fileSearchEnabled = $derived(
		fileSearchKey !== null &&
			conversationsStore.preferences.isToolEnabled(fileSearchKey) &&
			conversationsStore.preferences.isCategoryEnabled(ToolSource.SERVER)
	);

	const nav = usePickerNavigation({
		count: () => results.length,
		isOpen: () => open,
		onClose: () => (open = false),
		onSelect: (index) => {
			const entry = results[index];

			if (entry) select(entry);
		}
	});

	const search = useDebouncedSearch({
		canRun: () => open && fileSearchEnabled,
		debounceMs: SEARCH.DEBOUNCE_MS,
		getQuery: () => query.trim(),
		run: async (searchQuery, signal, isCurrent) => {
			try {
				const res = await runGlobSearchWithChildren(
					searchQuery,
					conversationsStore.activeConversation?.cwd ?? home ?? HOME_TILDE,
					searchDepth,
					50,
					signal,
					{ type: GlobSearchType.FILE }
				);

				if (!isCurrent()) return;

				if (res.error) {
					results = [];
					searchError = res.error;

					return;
				}

				results = res.entries;
				searchError = null;
			} catch (err) {
				if (!isCurrent() || signal.aborted) return;

				results = [];
				searchError = err instanceof Error ? err.message : String(err);
			}
		}
	});

	const emptyMessage = $derived.by(() => {
		if (fileSearchKey === null) {
			return 'File search is unavailable on this server (started without --tools)';
		}

		if (!fileSearchEnabled) {
			return 'File search is disabled - enable "Search files" in Settings > Tools';
		}

		return searchError ? `Search failed - ${searchError}` : 'No matching files';
	});

	// Keyboard navigation scrolls the highlighted row into view
	useScrollActiveRow({
		dataAttr: UI_DATA_ATTRS.PICKER_INDEX,
		getContainer: () => listEl,
		getCount: () => results.length,
		getIndex: () => nav.hoveredIndex,
		getTrigger: () => nav.scrollTrigger
	});

	function select(entry: GlobEntryResult) {
		onSelect(entry.path);
		open = false;
		query = '';
		results = [];
		searchError = null;
		nav.reset(-1);
	}

	/** The file's directory, abbreviated for display. */
	function parentDir(path: string): string {
		const idx = path.lastIndexOf('/');

		return idx > 0 ? abbreviateHome(path.slice(0, idx), home) : '';
	}

	$effect(() => {
		if (open) nav.reset(-1);
	});

	$effect(() => {
		const q = query.trim();

		if (!open || !q || !fileSearchEnabled) {
			search.cancel();
			results = [];
			searchError = null;

			return;
		}

		search.run(q);
	});
</script>

<Dialog.Root onOpenChange={(next) => (open = next)} {open}>
	<Dialog.Content
		class="flex flex-col gap-0 overflow-hidden p-0 md:max-w-md!"
		onkeydown={nav.handleKeydown}
	>
		<Dialog.Title class="sr-only">Open a file</Dialog.Title>

		<div class="p-2">
			<SearchInput bind:value={query} autofocus placeholder="Search files" size="sm" />
		</div>

		<div
			bind:this={listEl}
			class="flex max-h-80 min-h-0 flex-col gap-0.5 overflow-y-auto p-1 max-md:max-h-none max-md:flex-1"
		>
			{#if search.isSearching && results.length === 0}
				<p class="flex items-center gap-2 px-2 py-2 text-body-sm text-muted-foreground">
					<Loader2 class="size-icon-sm animate-spin" /> Searching…
				</p>
			{:else if results.length === 0}
				<p class="px-2 py-2 text-body-sm text-muted-foreground">{emptyMessage}</p>
			{:else}
				{#each results as entry, index (entry.path)}
					<button
						class="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-body-sm hover:bg-accent
							{nav.hoveredIndex === index ? 'bg-accent' : ''}"
						onclick={() => select(entry)}
						onmousemove={() => nav.setHover(index)}
						type="button"
						{...{ [UI_DATA_ATTRS.PICKER_INDEX]: index }}
					>
						<File class="h-4 w-4 shrink-0 text-muted-foreground" />

						<span class="min-w-0 flex-1 truncate">{entry.name}</span>

						{#if parentDir(entry.path)}
							<span class="min-w-0 shrink truncate text-body-sm text-muted-foreground">
								{parentDir(entry.path)}
							</span>
						{/if}
					</button>
				{/each}
			{/if}
		</div>
	</Dialog.Content>
</Dialog.Root>
