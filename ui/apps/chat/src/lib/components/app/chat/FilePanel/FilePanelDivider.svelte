<script lang="ts">
	import { filePanelStore } from '#lib/stores/index.ts';

	/**
	 * The draggable divider between the chat column and the file panel: drag
	 * to resize the panel (the chat column keeps its minimum width), arrow
	 * keys resize it too. The width persists on release, not on every move.
	 */
	let isDragging = $state(false);
	let startX = 0;
	let startWidth = 0;

	function onPointerDown(event: PointerEvent) {
		const handle = event.currentTarget as HTMLElement;

		handle.setPointerCapture(event.pointerId);
		isDragging = true;
		startX = event.clientX;
		startWidth = filePanelStore.panelWidth;
	}

	function onPointerMove(event: PointerEvent) {
		if (!isDragging) return;

		// the panel sits right of the chat: dragging left widens it
		filePanelStore.setPanelWidth(startWidth + (startX - event.clientX));
	}

	function onPointerUp(event: PointerEvent) {
		if (!isDragging) return;

		(event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
		isDragging = false;
		filePanelStore.commitPanelWidth();
	}

	function onKeydown(event: KeyboardEvent) {
		const step = event.shiftKey ? 64 : 16;

		if (event.key === 'ArrowLeft') {
			event.preventDefault();
			filePanelStore.setPanelWidth(filePanelStore.panelWidth + step);
			filePanelStore.commitPanelWidth();
		} else if (event.key === 'ArrowRight') {
			event.preventDefault();
			filePanelStore.setPanelWidth(filePanelStore.panelWidth - step);
			filePanelStore.commitPanelWidth();
		}
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
	aria-label="Resize file panel"
	aria-orientation="vertical"
	class="group flex w-2 shrink-0 cursor-col-resize touch-none select-none self-start sticky top-[var(--chat-tabs-offset,0px)] h-[calc(100dvh-var(--chat-tabs-offset,0px))]"
	onkeydown={onKeydown}
	onpointerdown={onPointerDown}
	onpointermove={onPointerMove}
	onpointerup={onPointerUp}
	role="separator"
	tabindex={0}
>
	<div
		class="mx-auto h-full w-px transition-colors {isDragging
			? 'bg-accent'
			: 'bg-border group-hover:bg-accent/60'}"
	></div>
</div>
