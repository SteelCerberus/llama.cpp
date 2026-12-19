<script lang="ts">
	import { FilePenLine } from '@lucide/svelte';
	import type { DatabaseMessage } from '#lib/types/index.ts';
	import { parseFileChangeMessage } from '#lib/utils/index.ts';

	interface Props {
		class?: string;
		message: DatabaseMessage;
	}

	let { class: className = '', message }: Props = $props();

	// Parse the synthetic message content in the UI so the row reuses the
	// exact same text the model saw, including the abbreviated display path.
	let info = $derived(parseFileChangeMessage(message.content));
</script>

{#if info}
	<div class="text-muted-foreground flex items-center gap-2 py-1.5 {className}">
		<FilePenLine class="text-muted-foreground/60 h-3.5 w-3.5 shrink-0" />

		<span class="text-foreground/80 text-label">The user modified&nbsp;</span>

		<span class="font-mono text-foreground/90 text-body-sm break-all" title={info.path}>
			{info.display}
		</span>

		<span class="text-foreground/80 text-label">&nbsp;in the file panel.</span>
	</div>
{/if}
