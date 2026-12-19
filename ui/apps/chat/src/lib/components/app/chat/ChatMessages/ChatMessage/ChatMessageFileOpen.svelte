<script lang="ts">
	import { FolderOpen } from '@lucide/svelte';
	import type { DatabaseMessage } from '#lib/types/index.ts';
	import { parseFileOpenMessage } from '#lib/utils/index.ts';

	interface Props {
		class?: string;
		message: DatabaseMessage;
	}

	let { class: className = '', message }: Props = $props();

	// Parse the synthetic message content in the UI so the row reuses the
	// exact same text the model saw, including the abbreviated display path.
	let info = $derived(parseFileOpenMessage(message.content));
</script>

{#if info}
	<div class="text-muted-foreground flex items-center gap-2 py-1.5 {className}">
		<FolderOpen class="text-muted-foreground/60 h-3.5 w-3.5 shrink-0" />

		<span class="text-foreground/80 text-label">The user has&nbsp;</span>

		<span class="font-mono text-foreground/90 text-body-sm break-all" title={info.path}>
			{info.display}
		</span>

		<span class="text-foreground/80 text-label">
			open in the file panel; their edits are saved to disk.
		</span>
	</div>
{/if}
