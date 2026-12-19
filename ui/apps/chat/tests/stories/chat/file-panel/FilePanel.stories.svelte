<script lang="ts" module>
	import { EDITS, seedOpenFile } from './fixtures';
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import FilePanel from '#lib/components/app/chat/FilePanel/FilePanel.svelte';
	import { screen } from 'storybook/test';

	const { Story } = defineMeta({
		component: FilePanel,
		parameters: {
			layout: 'centered'
		},
		title: 'Llama Chat/FilePanel/FilePanel'
	});
</script>

<Story
	beforeEach={seedOpenFile()}
	name="Editor"
	play={async ({ canvas }) => {
		// the file content arrives after the read_file mock resolves
		await canvas.findByRole('textbox');
		await screen.findByText('third line');
	}}
/>

<Story
	beforeEach={seedOpenFile(EDITS)}
	name="Review"
	play={async ({ canvas, userEvent }) => {
		const [firstAccept] = canvas.getAllByRole('button', { name: 'Accept' });

		await userEvent.click(firstAccept);
		await screen.findByText('Accepted');

		await userEvent.click(canvas.getByRole('button', { name: 'Reject all' }));

		// the review resolved: the editor takes over the panel body
		await canvas.findByRole('textbox');
	}}
/>
