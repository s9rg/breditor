# Blockquote, code block and horizontal rule contracts

This page summarizes the editing contract for the three structural V2 flow
blocks: `breditor/blockquote`, `breditor/code-block` and
`breditor/horizontal-rule`. It covers the local Rust owner (`RichLocalSession`)
and the shared owner (`RichReplica` with a V2 `SharedRichProfile`). It records
what the code does today. These test files pin it:

- `crates/breditor-core/tests/rich_block_contracts.rs` (local)
- `crates/breditor-collaboration/tests/block_contracts.rs` (shared)
- `crates/breditor-collaboration/tests/concurrent_unwrap_contracts.rs` (shared
  concurrent unwrap of quotes, lists, task lists and sections, and pre-marker
  journal replay)

The schema, actions and SDK wiring are described in
[RICH_STRUCTURAL_V2.md](RICH_STRUCTURAL_V2.md). Code exit is in
[RICH_CODE_EXIT.md](RICH_CODE_EXIT.md), and whole-atom deletion is in
[RICH_ATOM_EDIT.md](RICH_ATOM_EDIT.md).

## Code block `language`

The optional `breditor/language` property on a code block is a `CodeLanguage`
token:

- Grammar: `[A-Za-z0-9][A-Za-z0-9+_.#-]{0,63}`, so 1 to 64 ASCII characters.
  The first character must be a letter or digit. Case is kept and nothing is
  trimmed. An empty string, leading or trailing whitespace, `/`, `:`, quotes,
  `<`, non-ASCII letters, zero-width characters and fullwidth forms are all
  rejected. No language is an absent property, never `""`. A saved document
  with an invalid value is rejected at admission, and so is `null`, a number
  or an array. Only code blocks may carry the property.
- Unknown languages: there is no registry. Any token that fits the grammar,
  such as `NotARealLanguage`, is admitted and kept byte for byte. It is inert
  data, emitted as `data-language`. Syntax highlighting recognizes a few labels
  and shows every other label as plain code.
- Set, change and clear: `SetCodeLanguage` (local) and the shared
  `SetCodeLanguage { block, language }` command change only this property.
  Each real change is one Undo step. A case-only change such as `rust` to
  `Rust` counts as a change. Setting the current value again, or clearing an
  absent language, returns `Unchanged` and publishes nothing. A paragraph
  target is rejected.
- Conversion: turning code back into prose with `SetHeading` and no level
  removes the property, and Undo restores it. `SetCodeBlock` always takes the
  language explicitly, even when the target is already code. It replaces the
  whole slot and does not remember an earlier value.
- Split and merge: code blocks have neither. Enter inserts LF (see below).
  `SplitTextBlock` on code is rejected. `JoinTextBlocks` with code on either
  side is rejected, so the editor never has to guess how to merge two
  languages. Code exit, wrapping or unwrapping a quote around the block, and
  LF typing all keep the block identity and its language.
- Copy and paste: copying a whole code node keeps its language, including
  unknown tokens, and paste gives the copy a fresh identity. Copying a text
  range inside code gives plain text with CR, LF and tabs intact. Pasting it
  into another code block keeps the target's language. Styled text cannot be
  pasted into code, and the failed attempt publishes nothing. Undo removes
  each paste exactly.

## Enter, Backspace and Delete at block edges

The browser controller (`actions.ts` `enter`/`boundaryDelete`/`deleteSelection`
and `controller.ts`) picks one native command for each key. Rust checks the
command and publishes it as one history group.

The **Native command** column is that TypeScript controller mapping, read from
the source. The Rust tests prove what each native command does once it is
called (the **Result** column). They do not prove that a key press reaches that
command; the browser specs cover the key wiring. The table describes the local
editor. The shared editor's differences are listed after it.

| Position | Key | Native command | Result |
| --- | --- | --- | --- |
| Quote paragraph, start, middle or end | Enter | `SplitTextBlock` | New paragraph inside the same quote, right after the original. The original keeps the left text and its identity. Caret at the new block, offset 0. |
| Code, any offset | Enter / Shift+Enter | `insert_hard_break` | Inserts LF. The caret moves forward by one. The block, identity and language are unchanged. |
| Code, end, after a trailing LF | Enter | `exit_code_block` with `fromBlankLine` | Double-Enter exit: the first Enter inserts LF, the second removes that trailing LF and inserts a new empty paragraph after the code block, in the same parent. One Undo restores the LF and caret. A blank line in the middle of code, or an owner without the capability, still inserts LF. |
| Code, any offset | Ctrl+Enter / Cmd+Enter | `exit_code_block` | New empty paragraph after the code block, in the same parent. The code text, including trailing LFs, is unchanged. |
| Selected rule | Enter / Shift+Enter | `insert_paragraph_adjacent` After / Before | New empty paragraph beside the rule, in the rule's own parent (for example a quote). Caret at the new paragraph. |
| End of paragraph before a rule | Enter | `SplitTextBlock` | Ordinary prose split. A caret can never be placed in a rule. |
| Start of the first block in a quote | Backspace | `moveBlock`, or `UnwrapBlockquote` | Lifts that block out of the quote, directly before it in the quote's parent, keeping the caret and the rest of the quote. A quote holding only that block is unwrapped instead. One Undo step either way. |
| Start of a later paragraph in a quote | Backspace | `JoinTextBlocks` | Joins with the previous paragraph inside the quote. |
| Start of a paragraph after a quote | Backspace | `setSelection` node | Selects the quote as a whole. Its text is not merged. A second Backspace deletes the whole quote (`replaceBlocks`). |
| Start of code, or end of code | Backspace / Delete | `setSelection` node | Selects the previous block (Backspace) or the next block (Delete) as a whole. Joins with code are rejected. A second key press deletes that whole block (`replaceBlocks`; a rule uses `deleteAtom`). |
| Inside code, over an LF | Backspace | text deletion | Ordinary text edit. Deleting every character leaves an empty code block that keeps its language. |
| Start of a paragraph after a rule, or end of one before it | Backspace / Delete | `setSelection` node | Selects the rule. Prose never joins across a rule. |
| Selected rule | Backspace / Delete | `delete_atom` Before / After | Removes the rule. The caret goes to the previous text end (Backspace) or the next text start (Delete). A rule that is the only child of its parent is replaced by the supplied fresh empty floor paragraph. A non-node selection, a stale snapshot or a reused floor identity is rejected and publishes nothing. |

The shared editor (`packages/breditor-collaboration/src/actions.ts`
`boundaryDelete`) maps keys the same way with one exception. Backspace or
Delete at a code edge does nothing: it neither selects the neighboring block
nor joins, whether the caret is inside the code block or in the prose next to
it. Its other rows use the same native commands with the same results:
`SplitTextBlock`, `insert_hard_break_guarded`, `exit_code_block_guarded`,
`exit_code_block_from_blank_line_guarded`, `move_block`,
`JoinTextBlocks`, `UnwrapBlockquote`, `delete_atom_guarded` and
`insert_paragraph_adjacent_guarded`. Rejected joins and code splits leave the
checkpoint byte for byte unchanged.

## Shared conflict policy

In each scenario below, the tests exchange full update frames among all
replicas and assert byte-identical projections, and a restored checkpoint
replays every Undo and Redo exactly. The competing-language case is also run
with the replica order reversed, and the concurrent-unwrap cases deliver both
groups to an observer in each order. Other delivery orders and partial
deliveries are not tested.

| Concurrent edits | Outcome |
| --- | --- |
| A changes the code language. B types inside the code, including LF. | Both apply, because language and text are independent fields. A's Undo restores the old language and keeps B's text. B's Undo removes only B's text. |
| Two or more writers set different languages, or clear it. | The language is a writer-owned register. The contribution with the highest `(Lamport, writer, counter)` stamp wins. Concurrent writers with the same causal depth are resolved by the higher writer id, so with writers 101, 202 and 303, 303 wins. That includes a clear (`null`), which wins like any other value. A writer that had already seen the other value, or that has more causal history (a higher Lamport clock), wins even with a lower writer id. |
| A unwraps a quote, list, task list or section. B edits blocks that were inside it and creates new ones there (a split-off paragraph, a list or task split, an inserted rule). | Every block A saw is lifted into the parent, and B's text edits in them survive. Each block B created inside is lifted too: it appears in the wrapper's former position, right after the sibling it followed inside the wrapper (or first, if it had none), so a split-off paragraph lands right after its source. An unwrapped list or task list also removes a concurrently created item's layer, so the item's body is lifted. A's Undo restores the wrapper with all its children, B's blocks included, and Redo lifts them again. B's Undo removes only B's blocks and text. If C deletes the wrapper outright at the same time, that plain deletion still hides the subtree (A's lifted blocks stay visible); undoing it lifts B's blocks. |
| A deletes a rule. B inserts a paragraph next to it (Enter on the selected rule) and types, and C inserts another rule anchored before the rule's next sibling (`before: Some("q")`), the slot right after the rule. | The rule disappears. B's paragraph, with its text, and C's rule both stay between the rule's former neighbors. A's Undo restores the rule without touching B's or C's blocks. |
| A and B both delete the same rule, and B also deletes text next to it. | The rule stays deleted and the text deletion applies. A's Undo does not bring the rule back while B's deletion still stands. |

### Concurrent unwrap

A shared unwrap lowers to owned placements for the children its writer saw, a
deletion of the wrapper and, since the unwrap marker, an **unwrap marker**: an
empty owned contribution in the wrapper's `unwrap` effect field, written under
the same stamp as the deletion. Undo retracts all three together.

The projection treats a wrapper as unwrapped when every live deletion of it has
a marker with the same stamp. It replaces such a wrapper among its parent's
children by the children still placed inside it (`placement/lift.rs`). Each one
follows the nearest earlier sibling in the wrapper's own order that now sits in
the parent, or takes the wrapper's position if there is none. Live list and
task items inside an unwrapped list are lifted through, and nested unwrapped
wrappers are flattened. When wrappers at two levels were unwrapped by different
writers, a lifted child can also follow a sibling that is itself lifted, or a
placed unwrapped wrapper's expansion, so a split-off block still lands right
after its source. The reading is pure and depends only on the replicated
state, so every replica produces the same order whatever the delivery order.

Lifted blocks are ordinary blocks for later edits. Text edits address them by
identity. When a later local command anchors a move on a lifted block (Enter in
it, a rule inserted before it, a wrap of its neighbor), the lowering first gives
every lifted child of that parent an owned placement at its projected position,
under that command's stamp. The document does not change, and Undo of that
command returns them to the lifted reading. A block created by preparation and
anchored on a lifted block (`InsertBlocks`, `PasteBlocks`, a rule or page break,
a rule's replacement floor, document paste, general-range floors) is defined
before the next placed sibling and records the requested anchor in an immutable
`lifted-before` metadata key, which older runtimes ignore. Publishing the birth
settles the lift and owns the requested slot under the publishing stamp.
After such a settling command, the unwrapper's Undo no longer pulls the settled
blocks back into the restored wrapper, like any later move by another writer.

### Concurrent unwrap compatibility

- **Old journals and checkpoints.** An ordinary command entry without a
  `lowering` field (every entry written before the marker) replays its unwraps
  without the marker, so its recorded effects stay byte-identical. Their unwraps keep
  their original meaning: a block born concurrently inside such a wrapper stays
  hidden until that unwrap is undone. `concurrent_unwrap_contracts.rs` restores
  a [pre-marker journal](../crates/breditor-collaboration/tests/fixtures/shared-unwrap-pre-marker/README.md)
  and checks every document of its history against the producer's output.
- **New journals.** An ordinary command entry or a general-range entry records
  `"lowering": 1` when it contains an unwrap or was planned while some wrapper
  was read as unwrapped. Other entries are unchanged. Apart from writing the
  unwrap marker, replay does not yet select any behavior by this field: lifting
  and settling are the same for every revision today. It is recorded so a
  future change to lifting can select the original reading per entry.
- **Downgrade is not supported once these features are used.** An older runtime
  cannot restore a journal that contains a marked unwrap or an edit planned
  against lifted blocks. It refuses the `lowering` field, and even without it,
  replay of a settling edit fails because the older projection does not show
  the anchored block (`visible or earlier-declared shared target`).
- **Mixed-version rooms.** No rich language, causal model, journal version or
  frozen V1–V4 grammar fingerprint changes. The marker is an empty patch, which
  an older runtime reads as a no-op, so it accepts and relays marked unwraps. It
  still hides concurrently born children of a marked wrapper, while upgraded
  peers lift them. The replicated state is identical, so the projections agree
  once every peer is upgraded, and a settling command from an upgraded peer
  makes the lift ordinary placements that older peers also show.
- **Mixed-version limits.** Suppose an older runtime received a marked unwrap
  that raced a concurrent birth, then authored edits whose planning depends on
  the hidden block's absence (for example a structural edit next to it). After
  upgrade, its saved journal replays those entries against the lifted reading.
  Restoring it fails with a replay mismatch: the journal is refused, nothing is
  partially adopted, and the room state is unaffected. The writer rejoins the
  room from a peer or relay. Only that writer's edits the room has not yet
  acknowledged (offline work never delivered) are at risk, together with its
  local Undo/Redo history. A suggestion effect accepted
  by an older runtime is verified against both lowerings; an older verifier
  refuses an unwrap suggestion accepted by an upgraded writer.
- No API reports to a host that a peer's block was lifted.

## Reproduce

```sh
export CARGO_INCREMENTAL=0
cargo test --offline -p breditor-core --features experimental-rich-content --test rich_block_contracts
cargo test --offline --manifest-path crates/breditor-collaboration/Cargo.toml --test block_contracts
cargo test --offline --manifest-path crates/breditor-collaboration/Cargo.toml --test concurrent_unwrap_contracts
```

The related suites are `rich_structural_v2.rs`, `rich_code_exit.rs` and
`rich_atom_edit.rs` (local), and `rich_structural_v2_contracts.rs`,
`rich_structural_v2_structure_contracts.rs`, `code_exit_contracts.rs` and
`atom_edit_contracts.rs` (shared).
