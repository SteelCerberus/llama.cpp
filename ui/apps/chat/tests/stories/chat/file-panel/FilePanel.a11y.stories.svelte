<script lang="ts" module>
	import { EDITS, seedOpenFile } from './fixtures';
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import FilePanel from '#lib/components/app/chat/FilePanel/FilePanel.svelte';
	import { expect } from 'storybook/test';

	const { Story } = defineMeta({
		component: FilePanel,
		parameters: {
			layout: 'centered'
		},
		tags: ['!dev'],
		title: 'Llama Chat/FilePanel/FilePanel/Accessibility'
	});
</script>

<Story
	beforeEach={seedOpenFile()}
	name="EditorState"
	play={async ({ canvas }) => {
		await canvas.findByRole('textbox');

		expect(canvas.getByRole('button', { name: 'Close file panel' })).toBeTruthy();
	}}
/>

<Story
	beforeEach={seedOpenFile(EDITS)}
	name="ReviewState"
	play={async ({ canvas }) => {
		expect(canvas.getAllByRole('button', { name: 'Accept' })).toHaveLength(2);
		expect(canvas.getByRole('button', { name: 'Accept all' })).toBeTruthy();
		expect(canvas.getByRole('button', { name: 'Reject all' })).toBeTruthy();
	}}
/>
