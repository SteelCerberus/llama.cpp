<script lang="ts">
	import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
	import { Annotation, EditorState, type Extension, Transaction } from '@codemirror/state';
	import { drawSelection, EditorView, keymap } from '@codemirror/view';
	import { onDestroy, onMount } from 'svelte';

	/**
	 * The file panel's editor: a CodeMirror 6 view over the open file's text,
	 * styled as a writing surface rather than a code pane. Every edit reports
	 * through `onChange` (the store autosaves); content the store replaces
	 * from outside (a reload after the model's edit) syncs in through a single
	 * annotated change, out of the undo history and out of onChange.
	 */
	interface Props {
		class?: string;
		content: string;
		onChange?: (text: string) => void;
	}

	let { class: className = '', content, onChange }: Props = $props();

	// Marks the edits that bring the editor in line with `content`, which
	// onChange skips.
	const contentSync = Annotation.define<boolean>();

	let host = $state<HTMLDivElement>();
	// raw: the view carries Svelte-unaware state of its own
	let view = $state.raw<EditorView>();
	// The document's text as of the last edit or sync, so syncing an unchanged
	// `content` costs no serialization.
	let docText = '';

	const extensions: Extension[] = [
		history(),
		keymap.of([...defaultKeymap, ...historyKeymap]),
		drawSelection(),
		EditorView.lineWrapping,
		// Report every edit but the ones syncing from `content`
		EditorView.updateListener.of((update) => {
			const edited = update.transactions.some((tr) => tr.docChanged && !tr.annotation(contentSync));

			if (!edited) return;

			docText = update.state.doc.toString();
			onChange?.(docText);
		})
	];

	onMount(() => {
		if (!host) return;

		docText = content;
		view = new EditorView({
			parent: host,
			state: EditorState.create({ doc: content, extensions })
		});
	});

	onDestroy(() => view?.destroy());

	/** The single change that turns `current` into `next`: their differing middle. */
	function changeBetween(current: string, next: string) {
		let from = 0;

		while (from < current.length && from < next.length && current[from] === next[from]) from++;

		let currentTo = current.length;
		let nextTo = next.length;

		while (currentTo > from && nextTo > from && current[currentTo - 1] === next[nextTo - 1]) {
			currentTo--;
			nextTo--;
		}

		return { from, insert: next.slice(from, nextTo), to: currentTo };
	}

	$effect(() => {
		if (!view || content === docText) return;

		const current = docText;

		docText = content;
		view.dispatch({
			annotations: [Transaction.addToHistory.of(false), contentSync.of(true)],
			changes: changeBetween(current, content)
		});
	});
</script>

<div bind:this={host} class="file-panel-editor {className}"></div>

<style>
	.file-panel-editor {
		height: 100%;
		overflow: hidden;
	}

	/* A writing surface, not a code pane: the app's sans at reading size, on
	   the sheet the panel raises around it. */
	.file-panel-editor :global(.cm-editor) {
		height: 100%;
		background: transparent;
		color: inherit;
	}

	.file-panel-editor :global(.cm-editor.cm-focused) {
		outline: none;
	}

	/* CM6 paints the caret black and only lightens it inside its own dark
	   scope; tie it to the inherited text color so it shows in both themes. */
	.file-panel-editor :global(.cm-editor .cm-cursor),
	.file-panel-editor :global(.cm-editor .cm-dropCursor) {
		border-left-color: currentColor;
	}

	.file-panel-editor :global(.cm-scroller) {
		font-family: inherit;
		font-size: 1rem;
		line-height: 1.7;
	}

	.file-panel-editor :global(.cm-content) {
		padding: 1.5rem 2rem;
	}
</style>
