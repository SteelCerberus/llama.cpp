# File Panel

A file workspace shown beside the chat (desktop) or as a full-screen sheet
(mobile), where the user and the LLM edit one file at a time. The user opens
a file from the + menu; the panel stays open until closed, and re-opening
swaps the file.

## What the user sees

- **Open a file**: the + menu's "Open a file" item opens `DialogFilePicker`
  (debounced glob search over the conversation's cwd). Picking a file reads it
  through the `read_file` tool (base64 response, decoded as UTF-8) and shows it
  in a CodeMirror editor styled as a writing surface: the app's sans, line
  wrapping, no line numbers.
- **User edits autosave**: typing schedules an autosave (800ms debounce) that
  writes through `write_file`; each save records a synthetic user message
  ("The user modified <path>") so the model sees the change on its next turn,
  the same way cwd changes are recorded. A repeated modification of the same
  file updates the trailing row instead of stacking another one.
- **Model edits are reviewed as diffs**: an `edit_file` the model calls for the
  open file does not go through the permission gate. The file waits in the
  panel as a whole-file inline diff, with per-chunk accept/reject plus
  accept-all/reject-all; the tool call stays pending until the user decides.
  Chunks are laid over the file by exact text, falling back to the server's
  own normalization (trailing whitespace, smart quotes, CRLF) when that
  misses. A chunk the server could not apply anyway - empty `old_text`,
  ambiguous after normalization, or gone from the file - is rejected up
  front, since `edit_file` is all-or-nothing and accepting it would fail
  the whole call. Nothing accepted (or an abort) takes the deny path
  ("Tool execution was denied by the user.").
- **The panel follows the disk**: after `edit_file` or `write_file` touches the
  open file, the panel re-reads it.
- **The model always knows**: while the panel is open, every request carries a
  trailing note describing the open file (`formatFilePanelOpenMessage`).
- **Layout**: the divider is draggable (the panel starts at 480px and cannot go
  below 320px; the chat column keeps at least 360px) and the width persists in
  localStorage. Mobile shows the panel as a `fixed inset-0` overlay.

## Implementation

### filePanelStore (`src/lib/stores/file-panel.svelte.ts`)

Owns the one open file:

- `openFile(path)` - reads through `read_file` (`resp_type: 'base64'`, cwd
  from the active conversation), decodes, sets content. Cancels a pending
  autosave first.
- `setUserContent(text)` + debounced autosave -> `flushAutosave()`:
  `write_file`, then `chatStore.recordFileChange(path)`.
- `requestEditReview({ toolCallId, path, edits, signal })` - flushes the
  autosave, stores the pending edit, returns a promise the panel's buttons
  resolve (`decideChunk`, `acceptAll`, `rejectAll`); abort resolves `null`.
  Chunks the server could not apply (`buildFileDiff`'s `unlocated`) start
  out rejected and can never join the accepted set; a review whose chunks
  are all dead settles itself. The review survives closing the panel;
  swapping the file drops it.
- `reloadAfterEdit()` - re-reads the open file.
- `setPanelWidth` / `commitPanelWidth` - drag width, persisted on release;
  `initialize()` (called from `stores/init.ts`) loads it.

Binary files open as text (base64 -> UTF-8); autosave only fires when the
user types, so an untouched binary file is never rewritten.

### Agentic integration (`src/lib/stores/agentic/index.svelte.ts`)

- `executeTool`: an `edit_file` whose path matches the open file
  (`sameFilePath`, which resolves relative paths against cwd and `~/` against
  the server home, like the server does) goes to `filePanelStore.requestEditReview`
  instead of the permission gate. Accepted chunks become `editsOverride`; none
  accepted or aborted -> DENY.
- `dispatchTool`: tools run through the source's provider. With an
  `editsOverride`, the tool's args are re-serialized with only the accepted
  chunks before the provider executes; after any `edit_file`/`write_file` that
  matches the open file, `reloadOpenFileIfWritten` reloads the panel.
- The store parses tool args with its own private `parseToolArguments` (the
  shared one in `extensions/built-in-tools/arguments.ts` is extension-internal).

### Synthetic messages and rendering

- `chatStore.recordFileChange(path)` builds "The user modified <path>"
  (`formatFileChangeMessage`), reusing a trailing file-change row for the same
  file (`parseFileChangeMessage`), like `recordCwdChange` does for cwd.
- `ChatMessageFileChange.svelte` renders it (icon + path link);
  `ChatMessageFileOpen.svelte` renders the open-file note.

### Components

| File                                                    | Role                                                                                                                                                                                         |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `components/app/chat/FilePanel/FilePanel.svelte`        | header (name/path/save state/close), loading/error states, review UI, editor                                                                                                                 |
| `.../FilePanel/FilePanelEditor.svelte`                  | CodeMirror 6: plain text on a raised sheet, the app's sans, line wrapping (no per-language highlighting; only `@codemirror/lang-markdown` is installed)                                      |
| `.../FilePanel/FilePanelDivider.svelte`                 | draggable separator (pointer capture, keyboard support)                                                                                                                                      |
| `components/app/dialogs/DialogFilePicker.svelte`        | picker dialog: debounced glob search + file list                                                                                                                                             |
| `ChatMessages/ChatMessage/ChatMessageFileChange.svelte` | synthetic file-change row                                                                                                                                                                    |
| `routes/(chat)/+layout.svelte`                          | the split: desktop row (`h-[calc(100dvh-var(--chat-tabs-offset,0px))]`) with the panel column at the stored width beside a `min-w-0 flex-1` chat column; mobile `fixed inset-0 z-40` overlay |

### Entry point

`ChatFormActions` exposes `onFilePanelClick` through its context; the + menu
dropdown and drawer items call it; `ChatForm.svelte` holds the
`isFilePanelPickerOpen` state and mounts `DialogFilePicker`.

## Tests

- `tests/unit/file-panel.test.ts` - open/decode, autosave (debounce,
  reschedule, close-flush, clean skip), review (per-chunk, abort,
  accept/reject-all, survives close, dropped on file swap), width clamping,
  `recordFileChange` (add + trailing-row reuse), message round-trip,
  `sameFilePath`.
- `tests/stories/chat/file-panel/` - editor and review stories + a11y stories.
