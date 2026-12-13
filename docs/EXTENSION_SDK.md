# Rich extension SDK

This page is the supported surface for extending a Breditor rich editor: typed extension declarations and their
resolved manifest, commands and keyboard bindings, presentation decorations and the developer inspector. It does
not adopt another editor's plugin protocol. Rust stays the authority over the document; every extension seam below
either declares data Rust admits or reads state without writing it. The architecture and its long-term plan are in
[EXTENSION_ARCHITECTURE.md](EXTENSION_ARCHITECTURE.md).

## Declarations, dependencies and the resolved manifest

An extension is a typed declaration in the profile bootstrap (`extensions[]`): an exact `{name, version}` identity,
exact `dependencies` and `conflicts`, and the inline formats it owns with their typed property contracts, toggles and
sets ([EXTENSION_ARCHITECTURE.md §3](EXTENSION_ARCHITECTURE.md)). The first-party ruby extension
([RUBY_ANNOTATIONS.md](RUBY_ANNOTATIONS.md)) is built on this seam end to end, including its own fingerprint,
generic commands and Undo, shared merging, interchange and toolbar controls.

Resolution is deterministic: dependencies first, then lexicographic identity order, regardless of declaration
order. Every invalid configuration fails while the profile is compiled, before any document, owner or command
exists.

`diagnoseRichProfileExtensions(wasm, bootstrapJson)` (`@breditor/experimental-rich-content`, Wasm
`diagnoseProfileBootstrapJson`, rich builds only) resolves the declarations without compiling a profile:

```ts
const diagnosis = diagnoseRichProfileExtensions(wasm, bootstrapJson);
if (diagnosis.ok) {
  // The public manifest, in resolution order:
  // [{id: "example/base@1", dependencies: [], conflicts: [], inlineFormats: ["example/base-mark"]}, …]
  // Each entry also has `options` and `authoringFormats` (see "Extension options").
  console.table(diagnosis.extensions);
} else {
  // {code, message, declaration}: the message names the rejected declaration and `declaration` is its
  // index in `extensions[]` (null when the whole request is malformed).
  report(diagnosis.message);
}
```

Refused configurations include a missing exact dependency, a duplicate identity, two versions of one name, a
dependency on a version that is not installed, an explicit conflict with an installed extension, a dependency
cycle, a malformed declaration and the count limits. The ordinary profile factories refuse exactly the same
inputs. A diagnosis never creates a profile, a document or a publication.

## Extension options

Bootstrap V11 (rich V6) lets an extension declare typed options with defaults and lets the profile override them.
Older bootstrap versions refuse every option field.

```jsonc
{"format": "breditor/profile-bootstrap", "formatVersion": 11, "schema": {…},
 "extensions": [{
   "id": {"name": "example/levels", "version": 1}, …,
   "inlineFormats": [{"kind": "example/level-mark", "revision": 1, "enabledBy": "example/editable"}],
   "options": [
     {"name": "example/editable", "valueType": {"kind": "boolean"}, "default": true},
     {"name": "example/depth", "valueType": {"kind": "integer", "minimum": 1, "maximum": 3}, "default": 2},
     {"name": "example/style", "valueType": {"kind": "enum", "values": ["plain", "badge"]}, "default": "plain"}]}],
 "extensionOptions": [{"extension": {"name": "example/levels", "version": 1},
                       "values": [{"name": "example/editable", "value": false}]}]}
```

- An option is `boolean`, `integer` (both bounds required, within the JavaScript safe range) or `enum` (1–16
  distinct values of 1–64 bytes without control characters). Names are qualified and unique per extension; the
  default must fit the type. An extension declares at most 16 options and a bootstrap has at most 64 override
  entries.
- `extensionOptions` overrides values per exact extension identity. Naming an extension that is not declared,
  overriding one twice, setting an undeclared option or a value outside its type refuses the whole bootstrap.
- `enabledBy` on an inline format names a boolean option of the same extension. When it resolves to `false` the
  format is not advertised for authoring. It stays in the grammar, so the schema fingerprint is the same for every
  configuration and stored marks keep validating, round-tripping and merging.

The manifest from `diagnoseRichProfileExtensions` carries the effective configuration of each extension:
`options` (defaults with overrides, by name) and `authoringFormats` (its inline formats advertised under them). An
invalid configuration is a diagnosis naming the extension declaration (`declaration`, or `null` for an override of
an undeclared extension), and the profile factories refuse the same input before any profile exists. Options are
read by host code (presentation, converters, toolbar controls); they never reach stored content.

## Commands and keyboard bindings

A host command is a toolbar control (`{id, label, command, enabled?, shortcut?}`): the control and its keyboard
shortcut run the same command through the coordinator's guarded command path, with the same eligibility. A
disabled control's shortcut does nothing; an editor that does not mount the control has no binding for its chord.
A refused or failing command is reported through `onError` and leaves the document and history unchanged.

Bindings are admitted when the editor mounts, before it creates any DOM or installs any listener, in local,
document, shared and shared-document coordinators (`admitRichControlShortcuts`):

- `shortcut` is `[shift+]<a-z | 0-9 | \>` or `[shift+]enter`, pressed with Ctrl (Cmd on Apple platforms). Any other
  value (`"Shift+K"`, `"alt+j"`, `"f5"`) is refused instead of silently never firing.
- No two admitted controls may bind the same chord. The error names both controls and the chord.
- An admitted control chord takes precedence over the editor's built-in fallbacks (a host may rebind Ctrl+B); the
  shortcut help dialog lists the effective owner ([EDITOR_SHELL.md](EDITOR_SHELL.md)).

## Presentation decorations

`mountRichDecorations(editor, {decorate, onError?, nonce?})` adds a presentation extension to any rich DOM
coordinator. `decorate` receives `{revision, blocks}` (every text block's `id`, `type`, own `text` and nesting
`depth`, in reading order) after each publication and returns at most 256 decorations:

- `{block, kind: "highlight", tone?}` tints the block (`tone`: `info`, `warning` or `accent`);
- `{block, kind: "placeholder", label}` shows `label` (1–128 characters, no controls) at the block's inline start.

Decorations are painted on a separate `aria-hidden`, `inert` overlay with `pointer-events: none`, never inside the
editable surface, so stored content, the selection, Copy and every export are unchanged. Several decoration layers
may share an editor.

Isolation: when `decorate` throws, or returns anything invalid (an unknown block, an unknown field, a placeholder
without a label, too many entries), that layer is cleared, `onError` is called once for the revision, and the
callback is retried on the next publication (or `refresh()`). Other layers, commands and rendering keep working;
nothing is written. `dispose()` removes the layer and its listeners only; disposing the editor disposes its layers.

## Developer inspector

`attachRichInspector(editor, {onUpdate?})` returns a read-only inspector. `snapshot()` projects:

- `revision`, `selection` and `readOnly` from the owner;
- `document`, the owner's structural document;
- `blocks`: every text block's stored `model` text and its `rendered` text, with `matches`, and `differences`, the
  ids whose rendering differs from the model (empty in a consistent editor);
- `controls`: each admitted toolbar control's rendered `enabled` and `pressed` state.

`onUpdate` receives a fresh snapshot after each publication or selection change. `detach()` removes the
subscription and publishes nothing; later `snapshot()` calls throw. Inspectors on different editors are
independent. No editor mounts an inspector by default, and the default `@breditor/editor` surface exposes no
diagnostic state beyond its declared API.

## Conformance

- Rust: `crates/breditor-wasm/tests/extension_diagnosis.rs` (deterministic resolution, every refusal naming its
  declaration, factories refusing the same inputs).
- jsdom: `packages/breditor-editor/tests/extension_keymap_admission.test.ts` (admission before DOM and listeners,
  same command and eligibility from key and button, no binding without the control, refused invocation) and
  `packages/breditor-editor/tests/developer_tools.test.ts` (decoration state, isolation, validation, disposal;
  inspector projections, model/render differences, detaching).
- Browsers: `experiments/rich-browser/extension-sdk.spec.mjs` over the real Rust/Wasm owner in Chromium, Firefox
  and WebKit. The V6 workflow hides an inline format from authoring, reopens its exact checkpoint,
  verifies Undo and Redo, and carries the stored mark through the HTML converter.
- Installed shared SDK: `experiments/shared-browser/v6-custom-blocks.spec.mjs` connects two writers. A peer can
  retain the opaque block without a registry, add the registry to edit it, and selectively undo a deletion.

## HTML converters for extension marks

`createRichInterchange(owner, {extensionMarks})` declares how each extension inline format looks in HTML. A
converter names the format, a class token and one `data-*` attribute per property of the format's typed contract:

```ts
const interchange = createRichInterchange(editor, {extensionMarks: [{
  format: "example/level", className: "x-level",
  attributes: {"example/level": "data-level", "example/note": "data-note"},
}]});
// exportHtml: <span class="x-level" data-level="2" data-note="…">text</span>
```

The owner must report its inline catalog (`inlineCatalogJson()`; local and shared rich editors do). The adapter
checks every converter against that catalog when it is created and throws `TypeError` naming the converter when:

- the list has more than 64 converters, or a converter has an unknown key;
- the format is not in the owner's catalog, or is a first-party `breditor…` format (those have their own conversion);
- two converters name the same format or the same class;
- the class is not `[a-z][a-z0-9-]{0,63}` or starts with `breditor`;
- an attribute is not `data-[a-z][a-z0-9-]{0,58}`, is `data-breditor-…`, is used twice, or the map leaves out a
  declared property or names one the format does not declare.

HTML export writes the span for a mark whose properties fit the contract. Booleans are `true`/`false`, integers are
decimal, strings are escaped, and an absent optional property has no attribute. A mark without a converter keeps the
`unsupported-style` loss.

HTML import turns a `<span>` carrying a converter's class into the mark only when every value fits the declared
type and bounds: `true`/`false`, a canonical decimal integer within its range, a string within its UTF-8 byte
bounds, and every required property present. Otherwise the text is kept without the mark and an
`unsupported-attribute` loss is reported. The values are checked again by the owner's native clipboard admission
before anything reaches the editor or its history, so an invalid value never changes editor state. Converters only
read attributes; no URL in a value is fetched or turned into a link.

## Not covered

- Custom block kinds are covered by rich V6, not by this SDK's inline declarations: one generic
  `breditor/custom-block` node carries every registered kind, a host registry outside the grammar checks authoring
  and resolves its own option overrides, and editors without the extension keep the block byte for byte (see
  [RICH_LANGUAGE_V6.md §15](RICH_LANGUAGE_V6.md)). Rich V1–V5 grammars stay sealed.
- Native enforcement of `enabledBy`: a format that is not advertised for authoring is still admitted by the generic
  format commands, paste and shared replay (it is part of the grammar). Hosts build controls from
  `authoringFormats`.
- Markdown converters for extension marks: Markdown export keeps the documented `unsupported-style` loss for an
  extension mark (only the HTML converters in "HTML converters for extension marks" carry it).
