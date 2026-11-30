# Blockquote, code block and horizontal rule contracts

This page summarizes the editing contract for the three structural V2 flow
blocks: `breditor/blockquote`, `breditor/code-block` and
`breditor/horizontal-rule`. It covers the local Rust owner (`RichLocalSession`)
and the shared owner (`RichReplica` with a V2 `SharedRichProfile`). It records
what the code does today. Two test files pin it:

- `crates/breditor-core/tests/rich_block_contracts.rs` (local)
- `crates/breditor-collaboration/tests/block_contracts.rs` (shared)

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
| Code, end, repeated | Enter, Enter, ... | `insert_hard_break` each time | Inserts LF every time. There is no implicit double-Enter exit. |
| Code, any offset | Ctrl+Enter / Cmd+Enter | `exit_code_block` | New empty paragraph after the code block, in the same parent. The code text, including trailing LFs, is unchanged. |
| Selected rule | Enter / Shift+Enter | `insert_paragraph_adjacent` After / Before | New empty paragraph beside the rule, in the rule's own parent (for example a quote). Caret at the new paragraph. |
| End of paragraph before a rule | Enter | `SplitTextBlock` | Ordinary prose split. A caret can never be placed in a rule. |
| Start of the first paragraph in a quote | Backspace | none | No-op. A join across the quote edge is rejected. Use the **Remove quote** control (`UnwrapBlockquote`) to lift the content out. |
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
`JoinTextBlocks`, `UnwrapBlockquote`, `delete_atom_guarded` and
`insert_paragraph_adjacent_guarded`. Rejected joins and code splits leave the
checkpoint byte for byte unchanged.

## Shared conflict policy

In each scenario below, the tests exchange full update frames among all
replicas and assert byte-identical projections, and a restored checkpoint
replays every Undo and Redo exactly. Only the competing-language case is also
run with the replica order reversed. Other delivery orders and partial
deliveries are not tested.

| Concurrent edits | Outcome |
| --- | --- |
| A changes the code language. B types inside the code, including LF. | Both apply, because language and text are independent fields. A's Undo restores the old language and keeps B's text. B's Undo removes only B's text. |
| Two or more writers set different languages, or clear it. | The language is a writer-owned register. The contribution with the highest `(Lamport, writer, counter)` stamp wins. Concurrent writers with the same causal depth are resolved by the higher writer id, so with writers 101, 202 and 303, 303 wins. That includes a clear (`null`), which wins like any other value. A writer that had already seen the other value, or that has more causal history (a higher Lamport clock), wins even with a lower writer id. |
| A unwraps a quote. B edits blocks that were inside it. | Every block A saw is lifted into the parent, and B's text edits in them survive. **Known limitation:** a block B creates inside the quote at the same time (a split-off paragraph, an inserted rule) keeps the deleted wrapper as its parent. It is hidden after convergence. It is retained, not erased: A's Undo restores the quote with B's blocks inside. |
| A deletes a rule. B inserts a paragraph next to it (Enter on the selected rule) and types, and C inserts another rule anchored before the rule's next sibling (`before: Some("q")`), the slot right after the rule. | The rule disappears. B's paragraph, with its text, and C's rule both stay between the rule's former neighbors. A's Undo restores the rule without touching B's or C's blocks. |
| A and B both delete the same rule, and B also deletes text next to it. | The rule stays deleted and the text deletion applies. A's Undo does not bring the rule back while B's deletion still stands. |

The unwrap limitation comes from how a shared unwrap is lowered. It becomes
owned placements for the children the writer saw, followed by a deletion of
the wrapper. Placement does not tell an unwrap apart from a deletion. Lifting
blocks born inside the quote at the same time would need a new recorded
wrapper-removal marker and a projection change. That is a protocol change, and
runtimes of different versions would then project the same journal
differently. No API currently tells a host that a peer's block was hidden
this way.

List, task-list and details unwrap use the same lowering
(`list_structure::publish`), so they are probably affected too. That is
untested. `block_contracts.rs` pins the current behavior in
`concurrent_unwrap_known_gap_peer_births_hidden_until_undo`. An ignored test,
`concurrent_unwrap_should_lift_peer_births_into_the_parent`, states the
desired outcome.

## Reproduce

```sh
export CARGO_INCREMENTAL=0
cargo test --offline -p breditor-core --features experimental-rich-content --test rich_block_contracts
cargo test --offline --manifest-path crates/breditor-collaboration/Cargo.toml --test block_contracts
```

The related suites are `rich_structural_v2.rs`, `rich_code_exit.rs` and
`rich_atom_edit.rs` (local), and `rich_structural_v2_contracts.rs`,
`rich_structural_v2_structure_contracts.rs`, `code_exit_contracts.rs` and
`atom_edit_contracts.rs` (shared).
