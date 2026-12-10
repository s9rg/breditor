# Select All editing contract

This page defines what happens when a user selects everything and then deletes,
types, pastes or formats. It covers documents containing nested lists, tables
with captions, images with and without captions, footnote anchors, mentions,
horizontal rules, page breaks and code blocks. The same results hold for the
local owner and the shared replica.

"Select everything" can mean two different selections, and they produce
different results:

- **Select All** (Ctrl/Cmd+A, or `selectDocument`) is native whole-document
  scope (see [Native whole document selection](RICH_GENERAL_RANGES.md#native-whole-document-selection)).
  It has no direction and includes leading and trailing atoms, hidden tables and
  empty blocks.
- A **full keyboard range** is an ordinary text range. You get one with
  Ctrl+Home then Shift+Ctrl+End (forward), or with Ctrl+End then Shift+Ctrl+Home
  (backward). On macOS the keys are Cmd+Up/Down. It runs from the first text
  position to the last one and uses the
  [general range policy](RICH_GENERAL_RANGES.md). Text endpoints never turn into
  document scope.

## Expected results

| Edit | Select All | Full keyboard range (either direction) |
| --- | --- | --- |
| Delete (Backspace, Delete, Cut) | Exactly one empty plain paragraph with a fresh ID, with the caret in it. | The logical-beginning text block remains, empty, with its kind and structural owners. Wholly enclosed structures are removed: lists, tables, images, rules, page breaks and code. The last boundary block remains only when policy forbids a join, such as a different list body, a cell or a code/prose boundary. |
| Type a character | One plain paragraph containing that character, with the caret after it. Following caret input joins it. | The character is inserted at the logical beginning and the range is otherwise deleted as above. |
| Paste plain text | One plain paragraph with the pasted text, including line breaks. A rich paste keeps its structure and adds a trailing empty paragraph (see [whole-document rich paste](RICH_GENERAL_RANGES.md#whole-document-rich-paste)). | The text is inserted at the logical beginning. |
| Bold (or another inline format) | Every text run gets the format, including captions, cells, mention and footnote runs. Atoms and all structure stay unchanged, and the selection stays Select All. If the document contains a code block, the whole request is refused and nothing changes. Code is never silently skipped. | Identical to Select All, including the code refusal. The range keeps its direction. |
| Block layout (alignment, direction, indent, line height) | Every text block gets it: paragraphs, headings, list and cell bodies, captions and code. Images, tables, rules and page breaks do not. | Identical over the covered blocks. |
| Block type change (Heading, Paragraph, lists) | Unavailable. The Heading, Paragraph and list controls are disabled. | Heading and Paragraph change the same covered prose in either direction in general-range sessions. List conversion requires compatible siblings. |

With general-range editing enabled, Heading and Paragraph use the native range's
covered blocks. They preserve code, section summaries, captions and structural
containers, include enclosed empty prose, and exclude boundary blocks with no
selected text. The owner applies up to 64 changed blocks as one Undo unit.
Wider changes and ranges beyond the native coverage-read size leave the document
and history intact. The selection keeps its anchor and focus. The original range mode retains its focus-block behavior.

Bullet list and Numbered list wrap sibling blocks. When both endpoints belong
to one list, those controls can change the list's kind.

**Cross-parent ranges.** When the endpoints have different parents (for
example from a paragraph through a numbered list into a quote), every covered
prose block ends up in a list of the requested kind
(`crossParentListSteps`): each list the range touches changes kind (lists that
already have it are left alone), and each maximal run of adjacent covered prose
siblings outside a list is wrapped, one item per block. Separate lists stay
separate. The steps run as **one** native command group locally (`wrapList`
and `setListKind` are admitted group steps when `supportsCommandGroupLists()`
reports `commandGroupListVersion() === "1"`) and as one shared dispatch in
shared editors, so the conversion is one Undo step and refusing any step
publishes nothing. A covered block that is not prose (code, a caption, a cell,
a section summary, a title or a task head) makes the conversion unavailable;
nothing is partly converted.

For delete, replace, inline formats and block layout, forward and backward full
ranges produce byte-identical documents and the same caret. Formatting a full range produces exactly the Select All formatting result,
because the range covers every text run.

A full keyboard range cannot reach atoms before the first text position or after
the last one. A leading image or a trailing rule therefore survives a range
deletion. Select All removes it.

## Undo

Every edit above is **one** Undo step. Undo restores the exact source document,
including every atom, caption, entity and hidden structure. It also restores the
exact selection: Select All scope, or the original range with its anchor and
focus direction. Redo reproduces the exact result. In the shared replica this is
one selective Undo step, so peer edits keep their usual selective-history rules.
A refused edit (code under Bold, read-only or stale input) changes neither the
document, the selection nor either history stack.

## Verification

- `crates/breditor-core/tests/select_all_matrix_contracts.rs` covers the local
  matrix. It runs five documents (lists, table, atoms, atom edges, mixed with
  code) against delete, typing, multi-line paste, Bold, layout and full ranges in
  both directions. It checks exact Undo and Redo of the document and the
  selection direction.
- `crates/breditor-collaboration/tests/select_all_matrix_contracts.rs` covers the
  shared replica's own paths. These are `select_document_guarded`, document
  replacement, typing replacement, document formats and layout, general range
  replacement and range formatting. The test asserts that each result equals the
  native local result on the same rich V4 + footnote document, as one exact
  selective step.
- `experiments/rich-browser/select-all.spec.mjs` runs in Chromium, Firefox and
  WebKit with real keyboard input. It covers Ctrl/Cmd+A followed by Backspace,
  Delete, typing, paste, Bold and alignment, the code refusal, disabled
  block-type controls, and forward and backward keyboard ranges with Undo and
  Redo. One paste test dispatches a `paste` event with a `text/plain` transfer;
  two more use the OS clipboard (keyboard copy from a text field, then a
  keyboard paste) over Select All and over full forward and backward ranges.
- `experiments/rich-browser/cross-parent-lists.spec.mjs` (Chromium, Firefox,
  WebKit): a range from a paragraph through a numbered list into a quote becomes
  bullets everywhere as one Undo step; with code in the range the list controls
  are disabled. `crates/breditor-wasm/tests/rich_command_group.rs` and
  `crates/breditor-collaboration/tests/rich_replica_list_contracts.rs` cover the
  native group and the shared dispatch (one selective step that keeps a peer's
  edit).

Both Rust contracts share `crates/breditor-core/tests/support/select_all_matrix.rs`.
