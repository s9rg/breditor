# Restricted editing

Restricted editing lets a host open a document in which only named regions can be
edited, like a form or template. Everything else can still be selected and
copied, but not changed. Rust decides what is allowed: the policy is a live
host input to the native owner. It is not a document property, a toolbar flag or
a set of nested `contenteditable` islands.

Compared with [CKEditor restricted editing][ck] and [Tiptap Content
Protection][tt]:

- **Shared with CKEditor:** restricted mode, Tab/Shift+Tab between editable
  regions, and authoring controls disabled outside them.
- **Shared with Tiptap:** the policy lives outside the schema, and requests are
  admitted or refused as a whole (a paste over editable and protected content
  changes nothing).
- **Beyond both:** besides the client policy, the reference relay can enforce
  a per-account policy as room authority, refusing any writer group that would
  change protected content before it is stored (see
  [Room authority](#room-authority-relay-enforcement)). Incoming peer changes
  are not filtered by a client's own policy.
- **Different:** regions are block subtrees, not inline marker ranges; see
  [Inline exceptions](#inline-exceptions-v5-delta).

[ck]: https://ckeditor.com/docs/ckeditor5/latest/features/restricted-editing.html
[tt]: https://tiptap.dev/docs/composable-docs/content-protection/getting-started/overview

## Model: a policy outside the frozen grammar

The [frozen V4 grammar](RICH_LANGUAGE_V4.md) stays unchanged. Every non-root
rich node (flow block, list item, table, row, cell, image, caption) already
carries a retained `block-id`. A policy names editable regions by those ids:

```json
{"format":"breditor/rich-restricted-policy","formatVersion":1,"editable":["field","cell-7","tail"]}
```

- A **region** is the complete subtree of a named node. Ids absent from the
  current document are kept but have no effect. A named node inside another
  region adds nothing, because the outermost region wins. A policy may name at
  most 4096 ids (`RICH_RESTRICTED_MAX_REGIONS`).
- **Admission compares effects.** The single rule is
  `RichRestrictedPolicy::admits(before, after)`. The candidate document must
  equal the current one everywhere outside the outermost regions, including
  order, kinds, properties and text. Each region root must keep its id and its
  position. Inside a region anything may change, including the root's own
  properties (heading level, layout, list kind).
- Because the rule judges the complete result, it covers every command family
  without a command allow-list. That includes typing, deletion, Enter, paste,
  drop, formatting, case change, search replace, input rules, slash composites,
  atom and table edits, block moves, document-scope commands, Undo and Redo.
  New commands are covered automatically.

This design is preferred over storing exceptions in the document for three
reasons. Inline-extension formats would change the schema fingerprint, which is
a V5 change. They would also make the permission travel with copied content.
And any author with an ordinary formatting command could add or remove them.

## Behaviour

| Situation | Behaviour |
| --- | --- |
| Caret or range inside one region | Every command is admitted by its effect. |
| Selection spanning protected content, or two regions | The selection is kept (reading and copying still work). Authoring is **refused whole, never clamped**: clamping would silently change what the user asked for. Action state reports `selectionEditable: false`. |
| Enter inside a leaf region (a paragraph) | Refused: splitting would create a sibling block outside the region. A leaf region therefore behaves like an inline field. Use a container (table cell, list, section, the table itself) to allow new blocks. |
| Enter inside a container region | Admitted: the new block stays inside the subtree. |
| Backspace at a region's start, or Delete at its end | Refused when it would merge with or remove protected content. Deleting inside the region is admitted. |
| Paste or drop | Admitted only when its complete effect stays inside one region, so a mixed paste is refused whole. Rich, plain and document-scope paste all follow the same rule. |
| Block drag or move | Moving a region root or any protected block is refused. Moving inside a container region is admitted. |
| Formatting | Admitted inside a region. A formatting request whose coverage touches protected text is refused whole. |
| Pending styles | An explicit pending-style change requires the caret or selection to lie inside one region. Mapped styles follow admitted edits. |
| Mixed requests | A dispatch whose actions touch both editable and protected content is refused atomically. No partial content, selection, history or revision is published. |
| Undo and Redo | Each history unit is authorized like a new edit, by its complete effect. A unit that would change protected content is refused. This covers changes made before the policy was installed, or while it was lifted. The history cursor does not move, and later regions remain usable. Clearing the policy restores ordinary history. |
| Read-only | Read-only takes precedence. A locked owner refuses everything, including edits inside regions. |
| Refusals | Local Wasm and SDK calls fail with `breditor_rich.restricted`. Shared calls fail with `Error::Restricted`. |

### Navigation and presentation

- `navigateRestrictedRegion(forward)` selects the next or previous outermost
  region in document order, with no wraparound. A text region root (paragraph,
  heading, code, summary) is selected whole, so typing replaces the field.
  Other regions get a caret at the start of their first text block, or a node
  selection when they contain no text.
- In local and shared restricted mode, Tab and Shift+Tab call navigation instead of the list,
  task or grid Tab behaviour. At either end the key is not consumed, so focus
  can leave the editor.
- Toolbar and borrowed authoring controls are disabled whenever the
  Rust-derived `restricted.selectionEditable` is false. Controls marked
  `readOnlySafe: true` stay enabled. This flag is advisory only and never
  exempts a native mutation.
- The surface gets `data-rich-restricted`, and region roots (and covered table
  cells) get `data-rich-editable-region`. The optional
  `richRestrictedEditingStyles` sheet draws a dashed outline. This is
  presentation only: the surface stays one `contenteditable` host.

## API

| Layer | Surface |
| --- | --- |
| Rust core | `RichRestrictedPolicy::{try_new, admits, regions, region_of, selection_is_editable, adjacent_region, region_selection}`. `RichLocalSession::{set_restricted_editing, restricted_policy, navigate_restricted_region}`. `RichLocalSnapshot::{restricted_policy, selection_is_editable}`. `RichLocalSessionError::Restricted`. |
| Local Wasm | `restrictedEditingVersion() === "1"`, `setRestrictedEditing(observation, policyJson \| "null")` (returns `"true"` or `"false"`), `navigateRestrictedRegion(observation, forward)`. The view has `restricted: {editable, selectionEditable}` only while a policy is set. |
| JS core | `supportsRestrictedEditing()`, `setRestrictedEditing({editable} \| null, expectedRevision?)`, `navigateRestrictedRegion(forward, expectedRevision?)`. |
| DOM editor | `RichDomEditor.setRestrictedEditing(policy \| null, revision?)` and `.navigateRestrictedRegion("next" \| "previous", revision?)`. A policy change cancels queued edits and composition, as a read-only change does. |
| SDK | `openLocalEditor({restrictedEditing: {policy: {editable: [...]}}})` validates the policy before any runtime work. It applies the policy after `readOnly` and before mount, and refuses runtimes without the capability. `LocalEditor` and `LocalDocumentEditor` add `setRestrictedEditing` and `navigateRestrictedRegion`. |
| Shared Rust | `RichReplica::{set_restricted_editing_guarded, set_restricted_editing_json_guarded, restricted_policy, restricted_selection_editable, navigate_restricted_region_guarded}` and `Error::Restricted`. The shared view has the same `restricted` field. |
| Shared Wasm | `SharedEditorOwner.restricted_editing_version()`, `set_restricted_editing(observation, policyJson)` and `navigate_restricted_region(observation, forward)`. |
| Shared JS core | `supportsRestrictedRegionNavigation()` and `navigateRestrictedRegion(forward, revision?)`. The move publishes only the local selection and returns `false` at a region boundary or while read-only. |
| Shared SDK | `openSharedEditor`, `openSharedDocumentEditor` and both shared search openers accept `restrictedEditing: {policy: {editable: [...]}}`. Shared sessions expose `setRestrictedEditing(policy \| null, revision?)`. The native writer facade exposes `restrictedEditingPolicy()` for the full accepted host input, including region IDs absent from the current document. |

A policy change works like a read-only change. It is an effective publication:
the revision and opaque observation advance and `readOnlyRevision` records the
transition, so prepared and asynchronous work is fenced. Repeating the same
policy is a true no-op. Content, selection, pending styles, history, writer
clocks and replicated operations are unchanged.

## Shared editors and authority

The shared owner evaluates the same `admits` rule on every local adoption. That
covers generic commands, typing, general ranges, search, review acceptance,
pending styles and selective Undo/Redo. A candidate is refused before it is
published, so nothing replicates.

Incoming peer frames and retained-branch unions go through `adopt_incoming` and
are **not** filtered by this host's policy:

- The policy is a host input of one client, not room state. Peers may have
  other roles, such as a template author.
- Filtering a causal merge locally would make replicas diverge.

The policy is never replicated, journaled or checkpointed. Each host applies
its own policy when it opens an owner, and again after any restore.

### Room authority (relay enforcement)

`restricted-region-relay-enforcement@1` makes a policy room authority on the
reference relay (`experiments/relay`). The owner assigns one policy per
granted account:

- `Room::restrict_editing(owner, principal, Some(policy_json) | None)` and, on
  the document server, `PUT /documents/v1/rooms/{room}/members/{principal}/restriction`
  with `{"policy": {...} | null}` (owner only; `GET` by the owner or that
  member). The owner itself and the service principal cannot be restricted.
- The assignment is a durable `RestrictEditingV1` log record in the room's
  serialization domain, so it is ordered with every accepted group, replays
  after a restart and is carried by relay checkpoints (stored canonically; an
  older checkpoint without restrictions still reads). Repeating the current
  policy appends nothing. Setting a policy is metered by tenant quotas like a
  role grant; lifting one never is. A relay older than this record refuses to
  open a log that contains it, so downgrade only rooms that never used it.
  A restriction belongs to the account, not to its grant: it survives a revoke
  and a later regrant until the owner lifts it.
- Groups the service writer authors on an account's behalf (document API
  injection, version restore) are judged against that account's policy too, so
  a restricted Editor cannot reach protected content through the server.
- Each writer group the restricted account submits is prepared as usual and
  then judged by `PreparedWriterGroup::admitted_by_restricted_policy`, the same
  pure `RichRestrictedPolicy::admits(before, after)` between the accepted room
  document and the complete candidate. A group that would change protected
  content, including an atomic mixed group and an Undo/Redo of protected
  history, is refused whole before anything is appended (socket reply
  `group_rejected` with `reason: "restricted"`). It never enters durable or
  replicated history. Accepting a suggestion is judged the same way for a
  restricted reviewer.
- Changing an account's policy fences its live writer leases, like a role
  change: a client with a stale local policy must resume before it can submit
  again, and its next group is judged by the current policy. Accepted history
  is never re-judged on replay.
- A refused group stays in the refusing client's local replica, because a
  causal merge cannot be undone. The client recovers by reopening from the room
  (a fresh catch-up under a new or recovered writer), which yields exactly the
  authority's state. The SDK reports the refusal as the distinct,
  non-transient error `restricted_edit_refused` (relay sync status `denied`,
  no automatic retry), so a host can tell it from other rejected groups and
  reopen the session from the room.

Clients should still apply the same policy locally (the SDK option above), so
users see protected regions and refusals before anything is sent.

Shared SDK openers apply the policy before the writer's initial save and
before mounting the editor. Region roots are marked, and authoring controls
are disabled outside an editable region while read-only-safe controls remain
available. Tab and Shift+Tab move through editable regions in document order.
The browser handles focus traversal at either end, while read-only, or with an
older shared runtime that lacks the navigation method.

## Persistence

Persistence is the host's job:

- The policy is not saved in documents, checkpoints, records or journals.
- Restored owners start unrestricted. The SDK reapplies the supplied option
  when opening a recovered owner. The shared watchdog carries live policy
  changes into its automatic restarts, including clearing the policy.
- A host that needs a durable policy stores it next to the document and treats
  it as host data.
- Older runtimes lack `restrictedEditingVersion`. The SDK refuses rather than
  opening such a runtime unrestricted.

A client-side policy alone is cooperative application behaviour, not a
security boundary against other writers. With the relay enforcement above, the
room refuses protected edits from restricted accounts whatever their client
does; the relay's own host remains trusted.

## Inline exceptions (V6 slice 9)

CKEditor's inline exceptions mark an editable span inside protected text.
Rich V6 stores that anchor as the native `breditor/editable-range` inline
format with a retained `breditor/range-id`
([RICH_LANGUAGE_V6.md](RICH_LANGUAGE_V6.md#9-inline-editable-exceptions)).
V1–V5 documents cannot carry it.

```json
{"format":"breditor/rich-restricted-policy","formatVersion":1,"editable":["cell-7"],"ranges":["name"]}
```

- `ranges` names spans by range id next to the block regions. It is optional,
  and written only when present, so block-only policies keep their exact bytes.
- Admission stays the single complete-effect rule. A text block holding a named
  span must be unchanged outside the span: protected runs before, between and
  after it stay identical, the span keeps its identity, and it never becomes
  empty. Inside the span anything may change.
- Typing or an inline paste at a span boundary extends the span inward whatever
  the caret affinity. Typing over the whole span replaces it; deleting it outright
  is refused.
- An id may mark several spans (Enter inside a span leaves one in each block);
  each is editable.
  A selection that crosses the boundary is not editable, and an edit that
  changes protected text is refused whole, as for block regions.
- Copies and exports omit the mark: it is a permission anchor, not content.
- The relay judges the same complete effect, so restricted accounts cannot
  touch protected text around a span whatever their client does. The owner
  assigns `ranges` through the same per-account policy (`RestrictEditingV1`),
  which is replayed after a restart with its ranges. A raw insert at a span's
  start offset lands outside the span and is refused; editors produce an
  inward-extending insert instead.

## Tests

- `experiments/relay/tests/restricted_room.rs`: two accounts with different
  region grants and clients carrying no local policy; protected, cross-grant
  and atomic mixed groups refused with nothing stored; a refused client
  reconciling through a fresh catch-up; lease fencing on a policy change;
  protected Undo refused; restrictions replayed after a restart; lifting a
  restriction. `src/server/documents/restriction_api_tests.rs`: owner-only
  assignment, member reads, owner and service-principal refusals and strict
  policy validation over HTTP.

- `experiments/relay/tests/restricted_room.rs`
  (`inline_editable_ranges_are_room_authority_for_clients_without_a_local_policy`):
  a V6 room with two spans checks the following:
  - an invalid range id is refused, and the canonical policy keeps `ranges`;
  - an edit inside the granted span is admitted and keeps its mark;
  - protected text, the ungranted span, emptying the granted span, and a mixed
    group are each refused whole, from a client without a local policy;
  - the policy replays after a restart;
  - granting the second span admits an edit inside it.
- `crates/breditor-core/tests/rich_restricted_editing.rs` (9 tests). Typing,
  hard breaks and deletion; cross-region selections; Enter, Backspace and move
  at boundaries, with container versus leaf regions and region-root properties;
  atomic mixed dispatch; pending styles; Undo/Redo authorization across policy
  changes; Tab order; publication and no-restore; the region bound.
- `crates/breditor-wasm/tests/rich_restricted_editing.rs`. Policy JSON
  admission, the view field, the `breditor_rich.restricted` code and navigation
  ends.
- `crates/breditor-collaboration/tests/restricted_editing_contracts.rs` (3
  tests, both shared models, with a research shim). Local, mixed, pending and
  history refusal; incoming peer changes not filtered; the additive JSON and
  view field.
- Vitest: `restricted_editing.test.ts` in `breditor-experimental-rich-content`
  (presentation) and in `breditor-editor` (SDK option order, validation and
  capability refusal).
- `experiments/rich-browser/restricted-editing.spec.mjs` runs in Chromium,
  Firefox and WebKit. It covers keyboard typing and refusal with toolbar state,
  Backspace at a boundary, Tab/Shift+Tab order and focus leaving at the end,
  field paste versus refused mixed paste, and Undo/Redo authorization.
- `docs/archive/qualification/2026-12-11-restricted-editing-final.json`: the
  final qualification after the slice 9 review fixes (#700). Local block-region
  and inline-range specs pass 18 of 18, and the shared spec on the installed
  production package passes 24 of 24, in Chromium, Firefox and WebKit.
