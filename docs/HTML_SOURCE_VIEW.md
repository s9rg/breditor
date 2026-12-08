# HTML source view

This document sets the compatibility scope for the V1 parity gap
`html-source-and-email` and describes the opt-in source view that implements
part of it.

## Compatibility scope

Breditor edits one canonical, schema-bound Rust document. HTML is a conversion
format, not the document. The source view is a different way to show and edit
that document. It never becomes a second source of truth.

### What the source view is

- A text view of the current document, produced by the explicit interchange
  adapter's sanitized semantic HTML export (`@breditor/interchange`,
  `bounded-semantic-html-v1`).
- A plain `<textarea>` where you can edit that text. The source is never put
  into a `contenteditable` element, and it is never parsed into the live page
  with `innerHTML`.
- An import path that runs the edited text through the same bounded HTML import
  and Rust clipboard admission as rich paste. It shows a loss report before
  anything changes, and it applies the result as one native whole-document
  change (a rich paste over the document selection, or a whole-document
  replacement for ordinary editors).

### What the source view is not

The source view does not round-trip arbitrary HTML or CSS. These are out of
scope, and the reasons are deliberate:

| Not supported | Why |
| --- | --- |
| Arbitrary HTML and CSS round trip | The document is a closed schema. Markup without a schema meaning cannot be stored without becoming an untyped side channel next to Rust history, collaboration and validation. The import keeps the allowlisted semantics and reports everything else as a loss. |
| Full-page `<html>`, `<head>`, `<title>`, `<meta>`, `<link>`, `<base>` | The editor owns a document body, not a page. Page metadata belongs to the host application. The import ignores it: `<title>`, `<meta>` and `<base>` leave no notice (producers emit them on every copy), while a stylesheet `<link>` reports `unsupported-style`. |
| Email layout markup (nested layout tables, `bgcolor`, `cellpadding`, `valign`, conditional comments, layout CSS such as padding) | Email layout is presentation for a specific client, not document structure. The import keeps only what has a schema meaning: a layout table becomes an ordinary content table, and `width`, `align` and font family map to column width, block alignment and font family. Everything else is dropped and reported. Hosts that send email should render it from the canonical document with their own template. |
| Scripts, event handler attributes (`onclick`, `onerror`, …), `javascript:` and other unsafe URLs, forms, `<iframe>`, `<object>`, `<embed>` | Executable or embedded content must never become trusted editor state. The import removes it and reports the removal. |
| Stylesheets kept as CSS | `<style>` rules and `style` attributes are not stored. Supported declarations are resolved into semantic formatting (for example a text color) and the rest are reported as `unsupported-style`. |
| Keeping an unsupported attribute, class or id | Attributes have no schema meaning. The import drops them and reports `unsupported-attribute`. |

These limits apply to every editor family. A host that needs full HTML or email
fidelity should store that HTML outside the editor and treat Breditor's export
as one input to its own renderer.

## Opt-in source view

The source view is available for every editor mounted with an explicit
`clipboardInterchange` adapter, local and shared:

- Explicit document-selection editors (`selectionEditing: "document-v1"`)
  apply with the native whole-document rich paste over a document selection.
- Ordinary editors (the original selection family) apply with the native
  whole-document replacement (`replaceDocumentClipboard`). It neither requires
  nor creates a document selection, so the original family's views and
  checkpoints represent every state before and after it. See
  [Ordinary editors](#ordinary-editors).

Nothing changes for editors that don't opt in. The demo pages don't mount it.

### Vanilla

```ts
import {mountDocumentRichEditor,mountRichSourceView} from "@breditor/experimental-rich-content";
import {createRichInterchange} from "@breditor/interchange";

const editor = mountDocumentRichEditor(host, {core, selectionEditing: "document-v1", clipboardInterchange: createRichInterchange(core)});
const source = mountRichSourceView(panelHost, editor.documentSource());
```

### SDK and React

```ts
import {openLocalDocumentEditor,mountSourceView} from "@breditor/editor";

const editor = await openLocalDocumentEditor({host, selectionEditing: "document-v1", clipboardInterchange: core => createRichInterchange(core)});
const source = mountSourceView(panelHost, editor.source());
```

```tsx
import {BreditorSourceView} from "@breditor/editor/react";

<BreditorSourceView editor={editor.source()} onApply={outcome => …} onError={error => …}/>
```

### Ordinary editors

`RichDomEditor.documentSource()` (from `mountRichEditor`), the SDK's
`LocalEditor.source()`, `SharedDomEditor.documentSource()` (from
`mountSharedEditor`) and `SharedEditorSession.source()` return the same host
contract for ordinary editors:

```ts
import {openLocalEditor,mountSourceView,createSourceViewControl} from "@breditor/editor";

const editor = await openLocalEditor({host, clipboardInterchange: core => createRichInterchange(core),
 toolbar: (_core, standard) => [...standard, createSourceViewControl<"original">(() => editor.source())]});
const source = mountSourceView(panelHost, editor.source());
```

The toolbar controls take the selection family as a type parameter
(`createSourceViewControl<"original">`, `createSharedSourceViewControl<"original">`);
it defaults to `"document-v1"`.

The behavior differs from document-selection editors in two places:

- **Export** never selects the document. `readDocumentSource()` reads the whole
  document with the native whole-document copy (`copyWholeDocument`) and leaves
  the selection and the revision unchanged.
- **Apply** is the native whole-document replacement: one Undo step, no
  intermediate publication, pending formats cleared, and a collapsed caret at
  the end of the inserted content. Undo restores the exact previous content and
  the previous text, node or grid selection (or none); Redo re-applies it with
  the same caret. A refusal keeps the content, the selection, pending formats
  and both history stacks.

Locally, the replacement is the same native plan as the document-selection
paste (`RichDocumentClipboardPlan`), so identities, the trailing paragraph and
the absence of a 64-block limit are the same. Shared, it is lowered to the
original flow paste and block deletion commands, so the original, typing and
general journals and checkpoints are not widened: fresh root blocks are pasted
before the first observed root, every observed root is deleted, and peers
converge on ordinary writer groups. A root a peer adds concurrently is not
observed and survives the replacement and its Undo. That lowering keeps the
existing 64-step group budget: the number of observed root blocks plus one step
per 64 pasted root blocks must not exceed 64, otherwise Apply is refused before
any change. Shared ordinary flow paste admits only active table geometry; HTML
import never produces anything else.

Native capability: local owners report `documentReplaceVersion() === "1"`
(`RichCoreEditor.supportsDocumentReplace()`); shared owners report
`document_replace_version() === "1"` (`SharedRichEditor.supportsDocumentReplace()`).
`documentSource()` on an ordinary editor throws when the native owner lacks it.

### Shared document editors

`SharedDomEditor<"document-v1">.documentSource()` and the SDK's
`SharedDocumentEditorSession.source()` return the same host contract:

```ts
import {mountSourceView} from "@breditor/editor";
import {openSharedDocumentEditor} from "@breditor/editor/collaboration";

const editor = await openSharedDocumentEditor({…, clipboardInterchange: core => createRichInterchange(core)});
const source = mountSourceView(panelHost, editor.source());
```

Apply is the shared editor's guarded `pasteDocumentClipboard`: one native
whole-document paste under a fresh host namespace, one writer-local Undo step,
published to peers as ordinary writer groups they converge on. A peer change
after the view opens makes it stale exactly like a local change (the guard is
the publication revision). A read-only shared editor opens a view-only source
and refuses preview and apply.

### Toolbar toggle

`createSourceViewControl(() => editor.source(), options?)` (local, from
`@breditor/editor`) and `createSharedSourceViewControl(() => editor.source(),
options?)` (shared, from `@breditor/collaboration` and
`@breditor/editor/collaboration`) add an "HTML source" toolbar panel control.
Opening the panel exports the current document into the same borrowed source
panel; Apply or Cancel closes it, and Escape closes it like any toolbar panel
(discarding the edits). The source is read lazily, so the control can be built
in the `toolbar` callback before the editor exists. An export refusal (busy,
composing, closed, no adapter) closes the panel and goes to `onError`. The
control authors nothing itself (`readOnlySafe`); the source host's guarded
paste is the only write. Editors mounted with `toolbar: none` (or an empty
toolbar) use `mountSourceView(panelHost, editor.source())` directly.

The panel host must be separate from the editing surface. Disposing the panel
releases only the panel. It never disposes the editor.

### Editor aids

`editorAids: true` (or `{tags, highlight, completion}`) on `mountSourceView`,
`createSourceViewControl` or `createSharedSourceViewControl` adds two
presentation-only aids to the source textarea:

- **Syntax highlighting.** A display tokenizer (`tokenizeRichSource`) colours
  tags, attribute names and values, entities and comments in an
  `aria-hidden` layer behind the transparent textarea. Every token is written
  as `textContent`, so no source markup becomes an element, image or handler in
  the page, and the tokenizer never decides what the import admits. Above
  256 Ki UTF-16 units (`RICH_SOURCE_HIGHLIGHT_MAX_UNITS`) the layer shows plain
  text.
- **Tag completion.** Typing `<` and a prefix opens a `listbox` of the elements
  the import maps to native structure (`sourceAdmittedTags`, or the host's
  `tags`). The textarea is an ARIA `combobox` with `aria-activedescendant`;
  ArrowUp and ArrowDown move, Enter or Tab inserts `<tag></tag>` (void tags
  `<tag>`) with the caret inside, and Escape closes only the list. A completion
  is ordinary text input: it invalidates any review, exactly like typing.

Nothing reaches the document before Apply.

### Source dialog

`openSourceDialog(editor.source(), options?)` (`openRichSourceDialog` in
`@breditor/experimental-rich-content`) opens the source view as a modal
`<dialog>` labelled "HTML source", with editor aids and one-step Apply on by
default. It suits editors without a toolbar, such as a host button next to a
`toolbar: none` editor. The source is exported at once and the textarea gets
focus. Cancel or Escape discards the draft. Apply, Cancel and Escape all close
the dialog, dispose the panel and return focus to `opener`, which defaults to
the element focused when the dialog opened. Pass `opener` yourself: Safari does
not focus a clicked button.

`oneStepApply` (default in the dialog, opt-in on the panel) makes the Apply
button review and apply in one action when the review reports no loss. When it
reports one, the report is shown and a second Apply confirms. A stale draft
still disables Apply, and nothing changes. The programmatic `apply()` still
needs `review()` first.

## How it works

### Open and export

On a document-selection editor, `readDocumentSource()` selects the whole
document if it isn't already selected. This is a selection-only publication, not
a content change and not an Undo step. It then reads `copyDocument()` and passes
the native clipboard JSON to the adapter's `exportHtml`. On an ordinary editor
it reads `copyWholeDocument()` instead and changes nothing. The result is a frozen read with:

- `revision`: the guard for everything that follows,
- `html`: the sanitized semantic HTML, which the panel puts into the textarea as
  its `value`,
- `losses`: what the export could not represent (for example an image without a
  host `exportImage` mapping).

Export losses are shown in the review report, because applying any edited source
drops that content from the document.

### Edit

You edit plain text. Every edit invalidates an earlier review, so **Apply** is
disabled until you review again. A size counter shows the UTF-8 byte count
against the 1 MiB limit.

### Review: the loss report

`previewDocumentSource(source, read)` makes no changes. It:

1. refuses when the editor is disposed, busy, composing, read-only or at a
   different revision from the read,
2. refuses a source over 1 MiB of UTF-8 without parsing it (the same
   `sourceBytes` limit the adapter and the clipboard string budget use); the
   adapter still enforces its own node, depth, table and style limits,
3. treats a source that is byte-identical to the export as unchanged, so that
   applying it is a no-op,
4. otherwise imports it with `importHtml(source, {kind: "flow"})`. This runs the
   bounded parser, allowlist and Rust `admitClipboardRoot` admission.

The preview reports `applicable`, an interchange `error` code when the import is
refused, and the aggregated `losses` (`removed-content`,
`unsupported-attribute`, `unsupported-element`, `unsupported-style`,
`unsafe-link`, `image-reference`, …). The panel shows each loss as text with
`textContent`. No source text, URL or CSS is echoed.

The admitted clipboard JSON stays private to the host that issued the preview.
The preview object carries no mutation authority.

### Apply: one command, one Undo step

`applyDocumentSource(preview)` accepts only a preview from the same host, once.
It checks again that the editor is idle, writable and still at the revision
captured when the view opened. If that check fails, it refuses with:

> The document changed after the source view opened (revision A, now B).
> Nothing was applied; reload the source to edit the current document.

The panel also notices the change through `subscribeSource`. It disables
**Apply**, shows the message and offers **Reload source**, which discards the
edits and exports the current document.

When the checks pass, a document-selection editor calls the coordinator's
existing `pasteDocumentClipboard(clipboardJson, revision)`. That is the same
guarded whole-document rich paste that a paste over a document selection uses.
An ordinary editor calls the native `replaceDocumentClipboard` with the same
clipboard JSON, revision guard and fresh reserved namespace. Either way Rust
validates the observation, re-keys every identity under the fresh namespace,
replaces the document, and records it as one Undo group.

Whole-document flow paste always appends one fresh empty paragraph, and the
export shows its canonical HTML. To keep export, edit and apply stable, the
source view omits one matching plain empty paragraph before import. Authored
attributes, preformatted spaces and hard breaks still go through the adapter
and native admission. This suffix check recognizes the literal empty
paragraph spellings. The adapter handles parsing and HTML repair.

When the paste is refused, the panel keeps the edited source and clears the
consumed review. Review the draft again before retrying.

**Cancel** discards the source and the review and closes the view.

### Read-only

A read-only editor opens a view-only source. The textarea is `readOnly`,
**Review** and **Apply** are hidden, and the host refuses preview and apply with
"This document is read-only; its source can be viewed but not applied". Rust
read-only enforcement still refuses the paste on its own.

## Known limits

- Any revision change after the view opens makes it stale. That includes a
  selection change in the editor and a read-only toggle. This is conservative on
  purpose: the native guard is the publication revision.
- Opening the view on a document-selection editor selects the whole document.
  On an ordinary editor it changes nothing.
- A shared ordinary editor refuses Apply when the observed root blocks plus one
  step per 64 pasted root blocks exceed the 64-step group budget.
- Images need the adapter's `resolveImage` and `exportImage` host hooks.
  Without them, exported images are reported as `image-reference` and come back
  as text.
- Applying a source that changed only in content the export cannot show still
  replaces those parts with their exported form. Review the export losses before
  applying.

## Evidence

- `packages/breditor-editor/tests/source_editor_aids.test.ts` (jsdom): the
  display tokenizer, inert highlighting of hostile markup, keyboard completion
  (arrows, Enter, Escape that does not reach the panel), review invalidation,
  one-step Apply for lossless and confirmation for lossy drafts, and the modal
  dialog's focus return and draft discard.
- `experiments/rich-browser/source-dialog.spec.mjs` (Chromium, Firefox, WebKit,
  real Wasm owner and adapter): the toolbar panel layout and the modal dialog
  layout with highlighting and completion, a denied external reference that is
  never requested, Escape handling, Apply as one Undo step with focus returned,
  a lossy draft held for confirmation and a stale draft refused.

- `packages/breditor-editor/tests/source_view.test.ts` (jsdom): runs the real
  `@breditor/interchange` sanitizer over a stubbed native owner. It covers
  export, edit and apply as one paste and one Undo step; script, style, handler,
  iframe and unsafe-link stripping reported before any mutation; full-page
  metadata and email layout attributes that are not kept; refusal on a
  stale revision; the read-only view; the size limit before parsing; no-op for
  unchanged source; Cancel; refusal of a foreign or reused preview; and adapter
  and host requirements.
- `packages/breditor-editor/tests/shared_source_view.test.ts` (jsdom): the
  shared document DOM facade and queue over a stubbed native owner with a fake
  adapter. It covers export, review and apply as exactly one native paste with
  the admitted clipboard JSON, a refused import that keeps the document and the
  draft, a native paste refusal, the read-only view, a stale preview after a
  peer frame, no adapter, and the toolbar toggle (open exports, Apply closes,
  Escape cancels). Release-Wasm peer convergence is covered by the
  shared-browser specs below.
- `packages/breditor-editor/tests/source_view_original.test.ts` (jsdom): an
  ordinary local editor with the real sanitizer over a stubbed native owner.
  It covers an export that keeps the caret and revision, one replacement and
  one Undo step that restores the caret, executable content stripped before any
  mutation, a stale refusal, the read-only view, a native refusal that keeps the
  document and draft, the adapter and native capability requirements, and the
  `createRichSourceViewControl<"original">` toggle.
  `shared_source_view.test.ts` covers the same for ordinary shared editors.
- `crates/breditor-core/tests/rich_document_replace.rs`,
  `crates/breditor-wasm/tests/rich_document_replace.rs` and
  `crates/breditor-collaboration/tests/document_replace_contracts.rs`: the
  native replacement for original-family local and shared owners. They cover
  exact Undo/Redo of content and the previous selection, original-family
  checkpoint restore and replay, isolated natural typing, cleared pending
  formats, stale, read-only, request and identity refusals that keep
  everything, shared convergence across a concurrent peer edit, and the shared
  64-step budget.
- `source_view.test.ts` also covers the local toolbar toggle (one paste, one
  Undo step, close) and the closed-and-reported export refusal.
- `packages/breditor-editor/tests/source_view_react.test.tsx`: the React wrapper
  borrows the panel and disposes only the panel.
- `experiments/rich-browser/source-view.spec.mjs` (Chromium, Firefox, WebKit):
  release Wasm document owner, real bounded adapter, real input. It covers
  executable content that never runs or persists, one Undo step, a stable
  re-apply, a stale refusal, the read-only view and the size limit. It also
  covers an ordinary editor: an export that keeps the caret, Apply as one Undo
  step, keyboard Undo that restores the previous text and caret, Redo, a stale
  refusal after typing, and the read-only view.
- `experiments/shared-browser/source-view.spec.mjs` and
  `source-view-original.spec.mjs` (Chromium, Firefox, WebKit): release Wasm
  shared document and ordinary writers with a joined peer. They cover the
  toolbar toggle, Apply as one writer-local Undo step the peer converges on
  (also across a concurrent peer edit), keyboard Undo that restores the
  previous text and caret, and the read-only view.
