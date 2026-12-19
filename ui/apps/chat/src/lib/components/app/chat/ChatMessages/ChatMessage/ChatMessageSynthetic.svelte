<script lang="ts">
	import ChatMessageCwdChange from './ChatMessageCwdChange.svelte';
	import ChatMessageFileChange from './ChatMessageFileChange.svelte';
	import ChatMessageFileOpen from './ChatMessageFileOpen.svelte';
	import type { DatabaseMessage } from '#lib/types/index.ts';
	import {
		parseCwdMessage,
		parseFileChangeMessage,
		parseFileOpenMessage
	} from '#lib/utils/index.ts';

	interface Props {
		class?: string;
		message: DatabaseMessage;
	}

	let { class: className = '', message }: Props = $props();

	// Synthetic messages render a dedicated UI, never a user bubble. The
	// kinds today are the working-directory change, the user's file-panel
	// modification, and the file the user opened; parse the content so the
	// row reuses the exact synthetic text (and future kinds slot in here).
	let isCwdChange = $derived(parseCwdMessage(message.content) !== null);
	let isFileChange = $derived(parseFileChangeMessage(message.content) !== null);
	let isFileOpen = $derived(parseFileOpenMessage(message.content) !== null);
</script>

{#if isCwdChange}
	<ChatMessageCwdChange class={className} {message} />
{:else if isFileChange}
	<ChatMessageFileChange class={className} {message} />
{:else if isFileOpen}
	<ChatMessageFileOpen class={className} {message} />
{:else}
	<span class="text-muted-foreground block text-body-sm {className}">{message.content}</span>
{/if}
