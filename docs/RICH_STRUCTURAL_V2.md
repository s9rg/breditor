# Structural rich language V2

The opt-in Rust core, Wasm boundary and explicitly selected local/shared SDK support
blockquotes, plain-text code, horizontal rules and tasks. Select native contracts
with `CompiledSchema::try_compile_rich_content_profile_v2`, or open the local SDK
with `richLanguage: 2`. Existing defaults stay V1. Shared model 11 still rejects V2
before seed parsing or engine import. An explicitly selected native shared V2
profile has its own model and replay contract, now exposed through separate
candidate Wasm/SDK factories and explicit relay room creation. Existing rooms and
factories do not upgrade automatically.

## Explicit local profile

```js
import {openLocalEditor, createStructuralLocalProfileV2} from '@breditor/editor';

const editor = await openLocalEditor({
  host: document.querySelector('#editor'), richLanguage: 2,
  initial: {kind: 'empty'}, onError: console.error
});
// Headless construction uses the same bounded native profile.
const profile = await createStructuralLocalProfileV2();
profile.dispose();
```

React accepts the same `richLanguage: 2` in `initialOptions`. Bootstrap V7 selects
the V2 language; a custom `profileBootstrapJson` must use that version. Low-level
factories are `compileStructuralRichProfileV2` and
`compileStandardStructuralRichProfileV2`. The latter composes standard inline V1.
`createStructuralRichToolbarV2` binds controls to that exact owner.

Document format 2, local checkpoint format 1 and rich ABI 1 retain their existing
meanings. The default V2 preset uses `breditor-editor/standard@2` and a distinct
fingerprint. V2 descriptors add `richLanguageVersion: 2` and runtime capability
`taskStructureVersion: 1`; V1 descriptors remain unchanged. The matching JavaScript
wrapper rejects older V2 runtimes lacking those task commands before creating an
owner or changing the host. The capability does not change schema identity or
checkpoint encoding. Old factories reject V7 and V2 checkpoints instead of migrating
or falling back. Keep the explicit language choice when reopening a saved session.

## Schema and identity

V2 has its own sealed capability marker and schema fingerprint. It does not widen
the V1 language, alter Document V2 envelopes, raise default resource limits or
migrate saved documents. `rich_content_revision()` returns the admitted language
revision; copying a marker into a different specification is not capability proof.
Stable block IDs and full candidate validation apply to every new subtree.

- `breditor/blockquote` has a nonempty rich flow body.
- `breditor/code-block` has only unformatted text and optional `breditor/language`.
- `breditor/horizontal-rule` is an empty atomic flow node.
- `breditor/task-list` contains one or more `breditor/task-item` children.
- Each task item requires Boolean `breditor/checked`, starts with a paragraph or
  heading, and may retain a rich flow tail, including nested tasks.

The new flow kinds can appear in the document, list-item tails, quotes, task
bodies and table cells. Nested tables remain forbidden even through intermediary
quotes or tasks. Image captions retain their original grammar.

## Code text and conversion

Code preserves Unicode, tabs and LF/CR exactly. It admits no inline formats;
nonempty pending typing formats reject while a caret is in code. `CodeLanguage`
accepts `[A-Za-z0-9][A-Za-z0-9+_.#-]{0,63}`, preserving case without trimming.
No language is `None`, not an empty token. A language is inert data, not HTML,
CSS, a URL or executable highlighter configuration.

`SetCodeBlock` converts a paragraph, heading or code block while retaining its
text identity. Callers choose `CodeFormatPolicy::RejectFormatted` or explicitly
request `RemoveFormats`. Removal is one undoable conversion; its inverse retains
the original styled node. `SetCodeLanguage` changes only the bounded language.
Existing prose split/join actions reject code rather than guess a language merge
or code-exit policy. The separate [code exit command](RICH_CODE_EXIT.md) inserts a
fresh plain paragraph after the whole code block in the same flow, retaining all
source and language. It supports a collapsed caret at any offset and one original
insertion history group. Ctrl+Enter / Command+Enter and the Exit code control
require its exact native capability; ordinary Enter remains inside code.
Partial cross-block replacements with a code endpoint also
reject; same-block code editing and deletion of wholly intervening code are
separate operations. Code carets and intervals crossing code report inline
formatting as unavailable, not unset or a silently filtered partial selection.

Enter and Shift+Enter insert LF inside code. The Code block form requires an
explicit formatting-loss choice; Reject formatted text is its default. Paragraph
and Heading perform explicit whole-block conversion back to prose. Code language
appears as inert `data-language` metadata on semantic `pre`/`code` output.

### Syntax highlighting

Mount syntax colors on a local or shared editor after mounting its surface.

```js
import {mountCodeHighlighting} from '@breditor/editor';

const highlighting = mountCodeHighlighting(editor);
// When unmounting the editor:
highlighting.dispose();
```

The shared SDK also exports this helper from `@breditor/editor/collaboration`.
It recognizes explicit JavaScript (`js`, `javascript`, `mjs`, `cjs`),
TypeScript (`ts`, `typescript`, `mts`, `cts`), JSON, Python (`py`,
`python`) and Rust (`rs`, `rust`) labels, case-insensitively. Unlabeled code,
other languages and browsers without the CSS Custom Highlight API display
plain code. The mount's `supported` flag reports whether the browser can paint
ranges. Tokenization is lexical. JavaScript template literals are colored as
strings. JSX, regular expressions and embedded languages use the ordinary
lexical rules.

The decorator colors ranges in the existing text nodes. Editing DOM, selection
offsets, clipboard payloads, saved documents, static output and shared history
use the original code text. Each pass processes at most 128 known-language
blocks, up to 16,384 UTF-16 units per block, 65,536 units per surface and 4,096
ranges. Oversized blocks display as plain code. Near the surface limit, later
blocks may display as plain code. Changes coalesce to one paint per animation
frame.

Hosts can set `--breditor-code-comment`, `--breditor-code-keyword`,
`--breditor-code-literal`, `--breditor-code-number`, `--breditor-code-operator`
and `--breditor-code-string` on their editor surface or its ancestors. Pass
`{nonce}` if the palette stylesheet requires a CSP nonce.

Set `codeHighlighting: true` on `renderStaticDocument` to publish the same
syntax palette as inert HTML. The renderer emits escaped text and token spans
using the same language labels and bounds. Wrapped output includes the
palette stylesheet. Load the exported `staticCodeHighlightingStyles` when
using fragment output or the React static component, or style the
`data-breditor-code-token` attributes in the host stylesheet.

## Named actions and history

Every new action has its own documented file under
`crates/breditor-core/src/rich_content/actions`:

- `set_code_block.rs` and `set_code_language.rs` own code conversion and metadata.
- `wrap_blockquote.rs` and `unwrap_blockquote.rs` retain the exact enclosed flow.
- `wrap_task_list.rs`, `unwrap_task_list.rs` and `set_task_checked.rs` retain task
  bodies, explicit identities and checked values.
- `insert_horizontal_rule.rs` and `delete_horizontal_rule.rs` own rule insertion
  and deletion. Deleting a sole flow child requires an explicit replacement.
- `split_task_item.rs` and `join_task_items.rs` own task head boundaries. Split
  retains left completion, creates an unchecked right task and moves the rich
  tail right. Join retains left completion; Undo restores both original values.
- `indent_task_items.rs` and `outdent_task_items.rs` own task nesting and removal.
  `exit_task_item.rs` separately guards exit from a truly empty task.

Task wrapping takes one explicit item ID and checked value per leading prose
block. Following non-prose flow stays in that task's body. No action manufactures
missing IDs, silently flattens tails or derives checked state from DOM elements.
Guarded node/flow patches validate complete candidates before publication; stale
observations and late invalid batch actions leave content and history unchanged.
Inverse actions retain exact source nodes, and recovered checkpoints preserve
future Undo/Redo. Code joins, general cross-container edits and collaboration
conflict policies are not implicitly supplied by these patches.

The Wasm command union exposes each named operation through a separate parsing
file. V2 flow drafts include `blockquote`, `codeBlock`, `horizontalRule` and
`taskList`; flow parents additionally include `blockquote` and `taskItem`.
Code drafts accept text and nullable language, not a formatted text payload.
Task item drafts require explicit checked state. Extra fields, missing nullable
fields, bad kinds and incompatible parent shapes reject before publication.

The local renderer uses semantic quote, code, rule and list elements. Task
checkbox pointer and Space activation submit an explicit checked value from the
current Rust view; the checkbox DOM is not document authority. Ordinary list
controls do not implicitly convert task completion into another list type.

## Task nesting and empty exit

Indent moves a contiguous task range into the preceding task's trailing task
list, preserving all completion values, descendant identities and rich bodies.
If that trailing task list exists, `nested` must be null; otherwise supply its
fresh identity. Earlier media, quotes, prose and ordinary lists keep their order.
The first task cannot indent without a preceding task.

Nested outdent promotes tasks into the outer task list. The last promoted task
receives the remaining nested suffix and then any flow that followed the nested
list in its former parent. This preserves depth-first reading order. Top-level
outdent removes the selected task wrappers and keeps every body block in its
actual document, quote, cell or ordinary-list-tail flow parent. A surviving prefix
keeps the original container identity. A surviving suffix uses that identity when
there is no prefix; provide a fresh `tail` identity exactly when both survive.
Undo restores all removed completion values and identities, not a guessed reverse
move. Ordinary list commands still reject task lists.

Browser Enter selects `exitTaskItem` only at a collapsed, empty leading prose
block with no rich tail. Nested exit promotes one level and retains completion;
top-level exit leaves the same paragraph or heading identity and kind outside
the task list. An empty head with media, quotes or nested content still splits
and moves that complete tail right. The explicit `insertParagraph` and
`splitTaskItem` commands remain split operations; headless callers request exit
separately. Rust rechecks the empty-exit precondition and full publication guard.
The explicit `splitTaskItem` point must match the current collapsed caret,
including affinity, so its typing-format context cannot come from another point.
Set the logical selection first when requesting a different split position.

The existing Indent and Outdent controls prepare either ordinary-list or task
commands for the selected owner. Tab and Shift+Tab prepare task indentation and
outdent from prose. Focused native widgets do not route navigation or deletion
into a still-selected grid or node. Backspace/Delete on checkboxes and buttons
are cancelled to prevent document deletion and accidental browser navigation;
text fields retain native value editing. Editor Undo/Redo stays available for
checkbox changes. Code has no implicit task-indentation meaning. Composition keys and modified Tab keys
are not task commands. Each accepted operation is one local history group and
retains exact future Undo/Redo after checkpoint recovery. These are local V2
contracts, not shared conflict rules or native input/accessibility qualification.

Pasted checklists from GitHub, Notion and Google Docs arrive as task lists with
their checked state and nesting through the HTML interchange adapter, which also
writes `- [ ]`/`- [x]` Markdown and checkbox HTML back out; see
[Task items from GitHub, Notion and Google Docs](RICH_INTERCHANGE.md#task-items-from-github-notion-and-google-docs).

## Hard breaks in the existing language

Local `RichLocalSession::insert_hard_break` and shared
`RichReplica::insert_hard_break_guarded` replace a supported text selection with
exactly one U+000A in one history group. LF was already legal in V1; no new AST
node, block identity or wire operation is introduced. The logical start's typing
formats are retained and the caret advances by one UTF-16 unit. Structural Enter
remains a separate command.

The matching Wasm command is `{kind: 'insertHardBreak'}` with no payload; extra
fields reject. Browser Shift+Enter invokes this command before a browser can
translate the key into structural paragraph insertion. Composition keys and grid
Enter retain their separate handlers. A distinct `beforeinput` replacement range
is honored without first moving the visible logical caret. Installed regression
tests cover both paths; synthetic events and automation keys are not native IME
qualification or a repair claim for the historical intermittent WebKit fault.

**Trailing break caret anchor.** A text block rendered with `white-space:
pre-wrap` whose text *ends* in LF has no line box after that LF, so the position
after it is not a native caret position. Chromium and WebKit then report the
next `beforeinput` target range before the LF (and Firefox, like the others,
showed no new empty line): text typed after a line break at the very end of a
paragraph, heading, image caption or table caption landed before the break, and
Backspace there removed the preceding character. Rust selection and the DOM
selection were already correct; the faulty layer was the live projection. The
shared live renderer (`render.ts`, used by local and shared editors) therefore
appends one presentation-only `<br data-rich-trailing-break>` after the content
of any paragraph, heading, section summary or code block whose last text run
ends in LF. It carries no text, so `Range.toString`, `textContent` and the
text-node walkers in `selection.ts` ignore it: the DOM point before or after it
maps to the model offset after the LF, and model offsets, document content,
clipboard text, search and composition reconcile are unchanged. The static
renderer does not emit it (its output is unchanged). Regression:
`experiments/rich-browser/trailing-break.spec.mjs` (Chromium, Firefox, WebKit)
and `packages/breditor-experimental-rich-content/tests/trailing_break.test.ts`.
The default `@breditor/browser` editor has no hard breaks (LF input splits
paragraphs), so it is unaffected.

## Native shared structural foundation

The optional Rust collaboration crate has explicit
`SharedRichProfile::from_schema_v2`, `from_configuration_json_v2` and
`from_standard_configuration_json_v2` factories. Configuration format 2 compiles
the sealed V2 grammar with the same bounded declarations and tightened host
budgets. The standard factory composes standard inline V1. Use that profile's
`create`, `join_frame` and `restore`; the original direct `RichReplica`
constructors and V1 profile factories remain V1-only.

The native profile selects causal model 12 and journal 13. It does not relabel
model 11/journal 12, migrate old state or change Document format 2. V2 descriptors
add `richLanguageVersion: 2`; original descriptors are unchanged. Updates,
single-writer group lineage, presence and replay all derive their model from the
compiled profile. Wrong versions reject before opaque engine import. V2 genesis
adds a causal model marker checked against that profile before projection and
publication; remote removal or relabeling rejects atomically. V1 genesis writes
no additional marker operation.

Seed, insert, move and delete can retain quotes, code, rules and task subtrees.
Code uses causal text sources, not recursively interpreted element children.
Empty task lists stay hidden; a task without a leading prose block receives a
stable normalized head, and empty quotes receive normalized prose. Nested-table
and image-caption restrictions still apply through these containers.

Separate shared `set_code_block.rs`, `set_code_language.rs` and
`set_task_checked.rs` actions admit the original core result before lowering and
compare the final AST with it. Code kind and language use independent
writer-owned fields. Formatting removal authors reversible annotation disables
instead of deleting foreign contributions; projection also masks unseen
concurrent styles while code is visible. Explicit conversion back to prose
disables currently observed latent styles, preserving the visible plain-code
semantics. Selective Undo retains the other writer's language, text, styles and
task completion. Setting an already matching task value remains a complete no-op.
Code caret typing retains exact Unicode, tabs and line endings and rejects
nonempty pending styles.

Shared task wrapping/unwrapping, split/join, indent/outdent/empty exit, quote
wrapping/unwrapping and explicit rule insertion/deletion now have separate,
documented native action files under `rich_replica/actions`. Each admits the
core action's complete result before publishing owned births, placements, text
routes or deletion contributions, then compares the final AST with that result.
Same-block selected code replacement supports both selection directions and
preserves concurrent suffix edits. Styled insertion and cross-code endpoints
still reject; general container-crossing selection and code exit are not implied.

Task wrapping requires explicit initial completion for every fresh item. Split
keeps left completion and starts the right item unchecked. Join preserves both
rich bodies and left completion; a left rich tail keeps the right head as its
own body block rather than moving its text ahead of that tail. Selective Undo
retains foreign text and completion, including on a removed task that reappears.
Concurrent nesting keeps one visible body; undoing a winning placement can reveal
another writer's placement. Top-level removal uses the actual quote, cell or
ordinary-list-tail parent. Truly empty exit never discards rich tails.

New V2 infrastructure uses a separate `prepare_v2` path. Existing V1 and initial
V2 journal operations retain their original identities. Conditional task/quote
heads are retained before wrapper removal. Rule insertion/replacement resolves
its owned placement at application time so an earlier command in the same group
can move children safely. A sole rule still needs an explicit fresh replacement;
full-candidate limits apply to the final AST, not an unobservable intermediate
tree. The [native compatibility fixture](../scripts/fixtures/shared-structural-v2-compat/README.md)
captures the first V2 implementation and verifies its journal plus sixteen exact
future history/edit states in the new implementation.

The shared SDK and relay remain private candidates. One development run reported
`ReplayMismatch` in concurrent style/code history without a saved checkpoint.
The clock regression below establishes a separate reproducible cause, but does
not identify that unrecorded invocation; it remains open for V2 promotion. Native
debug builds can opt into
`BREDITOR_REPLAY_TRACE=1` to print differing engine effects; these may contain
document content, so use controlled fixtures. The trace is absent from Wasm and
native release builds.

## Explicit shared SDK and relay

`SharedRichProfile.from_configuration_json_v2` and
`from_standard_configuration_json_v2` expose the native factories in the optional
application Wasm. Browser helpers are `compileStructuralSharedProfileV2` and
`compileStandardStructuralSharedProfileV2`. Older modules without those distinct
methods reject before owner creation. Runtime validation accepts only exact
V1 ABI 1/model 11/journal 12 with no language field, or ABI 1/model 12/journal 13
with `richLanguageVersion: 2`; independent version ranges are not a contract.

```js
import {openSharedEditor} from '@breditor/editor/collaboration';

const editor = await openSharedEditor({
  host: document.querySelector('#shared'), richLanguage: 2,
  database: 'structural-documents', room: 'document-123', writer: '101',
  initial: {kind: 'empty'}, onError: console.error
});
await editor.flush();
await editor.close();
```

Shared React accepts the same option in `initialOptions`. The default V2 schema
is `breditor-editor/standard@2`; custom shared configuration uses format 2.
`createStructuralSharedProfileV2` supplies the headless SDK factory. Omitted or
`1` keeps the original configuration, model and history. Durable sessions and
relay sync check the selected language's journal revision; mismatched saved
state rejects without overwriting it. `initial: {kind: 'resume'}` requires an
existing exact durable journal, never a fresh seed under a previously allocated
writer. Writer leases, credentials and asset bytes remain independent services.

`createStructuralSharedToolbarV2` binds standard and new controls to the admitted
owner. Local/shared controls reuse read-only structural targeting. Pointer/Space
checkboxes, task Enter/split/empty exit, boundary joins, Tab/Shift+Tab and code LF
all publish original native commands. Native widget keys do not operate a still
selected grid. Image ingestion snapshots its bounded file list/target and holds
the bounded remote queue until insertion finishes. Local UI/history changes still
invalidate its original revision, failure retains separately stored bytes, and
every exit releases the hold. It does not silently retry against a different intent.

Reference relay `Room::create_structural_v2` and
`create_standard_structural_v2` create a separate `seedStructuralV2` log record
with the exact configuration and standard-preset choice. The CLI names are
`init-v2` and `init-standard-v2`. Open follows that recorded policy; original
`create`/`init` and original seed records stay V1-only. Clients verify the exact
protocol tuple before authenticated catchup; native admission rejects old-model
writer groups without appending. This is not public deployment qualification.

## Empty gap history repair

Deleting all text can leave a retained recipe naming original characters while
its current history basis has normalized to an empty, right-affine gap. Cursor
repair previously advanced every right-sided basis by one scalar, including
that gap with no character ID. Undoing a subsequent task exit or heading change
then requested offset 1 in an empty source and rejected with `Error::Anchor`.
Repair now advances only a character-bound basis. The minimal native task
reproduction and original V1 both-affinity regression retain exact future history
through recovery; the installed shared task-exit workflow exercises the same fix.
No dependency source, journal version or cursor encoding changes.

## Clock independent shared history

Shared history boundaries come from authored semantic groups, not elapsed wall
time. The pinned undo engine's zero merge interval still merges separate groups
when its clock delta is negative. This caused two dispatches to become one live
Undo step while recovery under a normal clock rebuilt two. Saving after that
merged Undo reliably reproduced `ReplayMismatch` during recovery.

Breditor now sets the private engine merge interval to the minimum signed value,
disabling its time-based branch while retaining explicit grouping inside one
multi-command edit. No dependency source or wire format changes. The real Wasm
regression replaces only `Date.now` in its own Node process; it never changes
system time or the user's browser. Normal, frozen and backward clocks must retain
two separate dispatches, one multi-command group, both Undo/Redo steps and exact
checkpoint recovery, including a checkpoint saved after Undo.

```sh
node scripts/probe-shared-history-clock.mjs --require-stable packages/breditor-collaboration/dist/runtime
```

`scripts/check-editor-package.mjs` runs this regression against the rebuilt
application runtime before packing. The older runtime fails the same assertion.
This deterministic repair is not a repair claim for the historical intermittent
WebKit fault or the earlier unrecorded native code/style observation.

## Tests and remaining integration

`crates/breditor-core/tests/rich_structural_v2.rs` covers V1 isolation, malformed
properties and task heads, active resource limits, nested-table rejection,
code format loss, stable selections, stale and late-batch rejection, rule
replacement, rekeyed clipboard, task boundaries and exact future history.
`crates/breditor-wasm/tests/rich_structural_v2.rs` checks explicit V7 factories,
closed commands/drafts and recovered history. Installed vanilla/React scenarios
live in `experiments/editor-browser/structural-v2.spec.mjs`. Shared profile tests
prove that original factories still reject V2. The separate
`crates/breditor-collaboration/tests/rich_structural_v2_contracts.rs` covers the
explicit native V2 profile, exact mixed AST projection, independent writer fields,
offline selection/history, wrong-model rejection and exact future replay.
`rich_structural_v2_structure_contracts.rs` covers named structural actions,
offline text and completion, concurrent placement ownership, actual cell/list
parents, normalized heads, multi-command rules and atomic final-state limits.
`scripts/compare-shared-v1-runtime.mjs` compares two actual V1 Wasm runtimes,
including byte-exact journals and semantic lineage plus cross-version recovery.
`crates/breditor-core/tests/rich_task_structure_v2.rs` checks nesting, actual flow
parents, empty exit, checked values, ordering, active limits, atomic rejection and
exact future history. Installed keyboard, toolbar and React regressions are in
`experiments/editor-browser/task-structure.spec.mjs`.
Shared installed vanilla/React workflows are in
`experiments/editor-browser/shared-structural-v2.spec.mjs`; the separate
`shared-structural-network.spec.mjs` uses actual loopback relay processes,
independent browser contexts, offline changes, server restart, presence and
image-byte transfer. Its controlled ingestion barrier reproduces the old remote
publication race without relying on timing. The bounded-hold unit tests retain
local-staleness rejection and release after ingestion failure.

[Block contracts](BLOCK_CONTRACTS.md) summarize the quote, code and rule
edge-key mapping, the code-language grammar and lifecycle, and the shared
conflict outcomes. That includes the known limitation for blocks a peer
creates inside a quote while it is being unwrapped. The pinning suites are
`rich_block_contracts.rs` (core) and `block_contracts.rs` (collaboration).

`node scripts/check-editor-browser.mjs` builds fresh installed archives and runs
every discovered SDK spec once per engine in separate editing/network processes,
with the same 60-second cases, 300-second process budget and zero retries.

Continue tracing the retained unrecorded replay observation before release promotion.
Code exit now has separate guarded local/shared entry points, exact recovered
history and installed keyboard/toolbar integration; its persisted action remains
the existing insertion family. [Logical flow navigation](RICH_FLOW_NAVIGATION.md)
now preserves atom stops, cell/caption domains, read-only access and Redo;
separate native commands insert plain paragraphs before/after selected atoms in
their actual flow parent. Complete physical/bidi atomic-block navigation, general
selections, typing responsiveness, bounded layout properties and sanitized
foreign interchange remain in the active first-two-workstream goal. Native
typing grouping and live read-only mode are implemented candidates; these
controls alone do not satisfy the goal or close release qualification.
