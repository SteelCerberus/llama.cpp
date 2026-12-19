<script lang="ts">
	import { ChatScreen, ChatTabs, FilePanel, FilePanelDivider } from '#lib/components/app/index.ts';
	import { NEW_CHAT_TAB_ID, URL_PARAMS } from '#lib/constants/index.ts';
	import { deviceStore, filePanelStore, settingsStore, tabsStore, uiStore } from '#lib/stores/index.ts';
	import { page } from '$app/state';
	import { onDestroy } from 'svelte';

	let { children } = $props();

	// set before ChatScreen starts, so a `?q=` link never draws the new-chat screen first
	uiStore.deepLinkPrompt = page.url.searchParams.get(URL_PARAMS.QUERY);

	// the new-chat screen is the bare `#/` route (no conversation id)
	let showCenteredEmpty = $derived(!page.params.id);

	let showTabs = $derived(
		Boolean(settingsStore.config.conversationTabs) &&
			(page.params.id || tabsStore.openTabs.some((id) => id !== NEW_CHAT_TAB_ID))
	);

	$effect(() => {
		const id = page.params.id ?? (page.route.id === '/(chat)' ? NEW_CHAT_TAB_ID : undefined);

		if (id && settingsStore.config.conversationTabs) {
			tabsStore.syncWithRoute(id);
		}
	});

	onDestroy(() => tabsStore.leaveTabs());
</script>

<!-- the tab bar's height with its padding, so the chat column still fits the viewport; in the
     title bar strip, only what of the bar the strip can't hold -->
<div
	class={[
		showTabs && 'md:[--chat-tabs-offset:var(--chat-tabs-height)]',
		showTabs &&
			(deviceStore.isWindowControlsOverlay
				? 'md:[--chat-tabs-height:max(0px,calc(var(--chat-tabs-bar-height)-var(--titlebar-area-height)))]'
				: 'md:[--chat-tabs-height:calc(var(--chat-tabs-padding-top)+var(--chat-tabs-bar-height))]')
	]}
>
	{#if showTabs}
		<ChatTabs />
	{/if}

	{#if filePanelStore.isOpen}
		<!-- The row grows with the chat column: the chat scrolls the page
		     while it overflows. The panel column and the divider pin
		     themselves beside it (sticky, viewport height) so they never
		     scroll away with the chat -->
		<div class="flex">
			<div class="min-w-0 flex-1">
				<ChatScreen {showCenteredEmpty} />
			</div>

			{#if deviceStore.isMobile}
				<!-- Full-screen overlay: the split does not fit a phone width -->
				<div class="fixed inset-0 z-40 bg-background">
					<FilePanel />
				</div>
			{:else}
				<FilePanelDivider />

				<div
					style:width="{filePanelStore.panelWidth}px"
					class="self-start sticky top-[var(--chat-tabs-offset,0px)] h-[calc(100dvh-var(--chat-tabs-offset,0px))]"
				>
					<FilePanel />
				</div>
			{/if}
		</div>
	{:else}
		<ChatScreen {showCenteredEmpty} />
	{/if}
</div>

{@render children?.()}
