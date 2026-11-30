# Static rendering and framework adapters

After building the candidate SDK, run `npm run demo:published` to preview a
server-rendered document with linked contents and code colors. Its print view
uses V4 page breaks and the static renderer's print stylesheet.

Status: private SDK candidate in `@breditor/editor`. The API below is not a published
package decision. It covers the "inert data renderer" and "adapter responsibility for other
frameworks" parts of the `framework-integrations` gap in `docs/v1-readiness.json`.

## What it is

`renderStaticDocument(document, options)` turns canonical Breditor rich document JSON into
an HTML string. It does not need a DOM, the Wasm module or an editor owner, so it runs in
Node, edge workers, build-time static generation and server-side rendering.

```ts
// The lean entry avoids loading the interactive editor module graph during SSR.
import {renderStaticDocument,renderStaticDocumentWithReport} from "@breditor/editor/static";

const html=renderStaticDocument(editor.view().documentJson,{
 resolveAsset:({image,asset,generation})=>assetUrls.get(`${asset}@${generation}`),
});
```

```tsx
import {BreditorStaticDocument} from "@breditor/editor/react";

export function Article({documentJson}:{documentJson:string}){
 return <BreditorStaticDocument document={documentJson} options={{resolveAsset}} className="article"/>;
}
```

`BreditorStaticDocument` is pure. It has no effects, refs or state, so `renderToString`,
streaming SSR and React Server Components can render it. Its output is identical,
byte for byte, to the vanilla string with the default wrapper. Under a nonce-based
`style-src`, a server render must pass the response nonce as `options.nonce`, because only the
browser can read `<meta property="csp-nonce">`. Browsers hide `nonce` attributes, so React's
development build may warn about a hydration mismatch here. Production hydration keeps the
server markup.

### Input

- A canonical document envelope (`format: "breditor/document"`, `formatVersion` 1 or 2, with
  `schemaFingerprint` for V2), as a JSON string or a parsed object. `RichView.documentJson`
  and the `{kind:"document"}` initial value of the local editor use this shape.
- A bare `breditor/document` root element is also accepted.

The renderer checks the input against the rich content grammar, which is the union of rich
languages V1 to V3 plus the V4 ordered-list numbering properties (`list-style` 1–5,
`list-reversed: true`; see `RICH_LANGUAGE_V4.md`), emitted as `<ol type reversed>`, and the
V4 `breditor/text-language` inline format (a canonical bounded BCP 47 tag), emitted as
`<span class="breditor-text-language" lang="…">` in the same recipe order as the live renderer
(`staticInlineRecipesV4`), and the V4 image link (`image-href`, a canonical safe
HTTP(S) target, and `image-link-new-window: true`; never on a decorative image), emitted as
`<a data-rich-image-link class="breditor-image-link" href [rel target]>` around the `<img>` only,
with the inline `safeLinkV1` attribute set, and V4 collapsible sections (`breditor/details`
with one leading `breditor/details-summary`, at most 8 nested, `details-open: true` only), emitted as
native `<details data-rich-details [open]><summary data-rich-text>…</summary>…</details>` so readers
can toggle static output, and V4 mentions (`breditor/mention` over whole `@label` text),
emitted as one `<span class="breditor-mention" data-mention-kind="…" data-mention-id="…">` chip per
mention around its styled pieces (no link; partial mention text is a `grammar` error), the opt-in
ruby extension (`breditor-ruby/ruby`, any rich language, [RUBY_ANNOTATIONS.md](RUBY_ANNOTATIONS.md)) emitted as one
`<ruby class="breditor-ruby" data-rich-ruby="">base<rp>(</rp><rt>reading</rt><rp>)</rp></ruby>` per group of equal readings, the opt-in
footnote extension (`breditor-footnote/footnote`, [FOOTNOTES.md](FOOTNOTES.md)) emitted as a numbered
`<sup class="breditor-footnote-ref"><a href="#breditor-fn-N" role="doc-noteref">N</a></sup>` after each anchor plus one
`<section class="breditor-footnotes" role="doc-endnotes">` notes list with back-links after the document (labels from
`footnoteLabels`), and V4
table captions (one trailing `breditor/paragraph` after a table's rows), emitted as the table's first child
`<caption data-rich-table-caption="…" style="caption-side:bottom">` so it is laid out after the rows
(a hidden table still renders nothing), and V4 page breaks (`breditor/page-break`, document root
only, no children), emitted as `<div data-rich-page-break class="breditor-page-break" role="separator"
aria-label="Page break" style="break-after:page;page-break-after:always">` (label option `pageBreakLabel`),
and V4 bookmarks (`breditor/bookmark` on paragraphs, headings and code blocks; valid and unique
per document, else a `property` error), emitted as `id="bm-<name>" data-rich-bookmark="<name>"`, with
same-window `#name` links emitted as `href="#bm-<name>" data-rich-internal-link="<name>"` or, when no block
carries the name, without `href` and with `data-rich-link-broken`.
The opt-in `print` option (`true` or bounded `{size, orientation, margin}`) starts the wrapper with
`<style data-breditor-print>` holding `richPrintStyles` and emits a table's leading header group in
`<thead>` so paged media repeats it; without it the output is unchanged (see
[PAGINATION_AND_PRINT.md](PAGINATION_AND_PRINT.md)). It checks the following:

- Exact node and envelope fields. `entityId` must be `null`.
- Required and allowed `breditor/*` properties for each element type. An unexpected property,
  including `__proto__` or any non-`breditor/` key, is an error.
- Identity syntax, heading levels, ordered-list ordinals, code-language tokens, image alt
  rules and the paired image size.
- Block layout integers: alignment 1–6, direction 1–3, indent 0–12, line height 100–300%.
- The allowed children of each parent, and that list and task items begin with a paragraph
  or heading.
- Every inline format literal against the standard inline V1 catalog: exact property set,
  types and ranges.
- Table axes and the merge records. Merges are resolved by a TypeScript port of Rust
  `TableShape::resolve`, so priority order, retraction, overlap and axis-move conflicts give
  the same geometry the live editor shows.

This is a presentation check. It does not prove that a document matches a schema. It never
repairs a document.

### Options

| Option | Default | Meaning |
| --- | --- | --- |
| `resolveAsset(binding)` | none | Synchronous `{image, asset, generation}` lookup. The returned URL must pass the image policy below. A Promise is not awaited, and the image stays unresolved. |
| `unknown` | `"error"` | `"skip"` leaves out unknown node types (with their whole subtree) and unknown format kinds, and reports them. Their content is never passed through. |
| `fragment` | `false` | Return only the block markup, without the surface wrapper. |
| `blockIds` | `true` | Emit `data-rich-block`, `data-rich-text`, `data-rich-task`, `data-task-check` and `data-rich-cell` hooks. |
| `limits` | 16 MiB / depth 128 / 250 000 nodes | `maxInputBytes`, `maxDepth` and `maxNodes`. Each is clamped to a hard maximum (64 MiB, 512, 2 000 000). |
| `taskCheckFallbackLabel` | `"Task completed"` | Accessible name of a task checkbox whose task text is empty; pass the same string as the live editor's UI catalog `taskCheckFallbackLabel`. A nonempty string of at most 512 characters without control characters; anything else throws. |
| `legalListNumbering` | `false` | Legal multi-level markers (`1.`, `1.2.`, `1.2.3.`) on nested ordered lists, identical to the live option: `data-rich-legal` on lists, `data-rich-legal-marker` on items, and (unless `fragment`) a `<style data-breditor-legal-lists>` with `richLegalListStyles`. Presentation only; see [LIST_STRUCTURE.md](LIST_STRUCTURE.md). |
| `mentionPresentation` | none | V4 mention chip hook, the same function and sanitizer as the live option: `(mention) => {text?, title?, classes?, data?}`. Adds class tokens, `title` and `data-mention-host-*` after `data-mention-id`; display `text` adds `data-mention-display` and wraps the stored `@label` pieces in `<span data-mention-text>`, and (unless `fragment`) the output then starts with a `<style data-breditor-mentions>` holding `richMentionDisplayStyles` with every selector scoped to the `.breditor-rich-surface[data-breditor-static]` wrapper (as `:where(.breditor-rich-surface[data-breditor-static]) …`, so specificity is unchanged), so it cannot restyle live-editor chips, fragments or other host content elsewhere on the page; `renderStaticDocumentContents`/`renderStaticDocumentTrustedContents` callers must insert the output inside that wrapper, or decorated chips show no display text while the stored `@label` stays `aria-hidden` and the stored span carries `aria-hidden="true"` (a fragment has neither, so its stored `@label` stays readable). A mention that also carries a link never takes display text. The chip text stays the stored `@label`; a hook that throws or returns an invalid value leaves that chip unchanged. See RICH_LANGUAGE_V4.md "Presentation hook". |

`renderStaticDocumentWithReport` also returns a report with:

- `skipped`: the type and JSON path of each skipped item, never document text.
- `images`: the state of each image (`ready`, `unresolved`, `rejected` or `error`).
- `hiddenTables`: tables with no rows or no columns. These render nothing.
- `inactiveMerges`: inactive merges with the Rust conflict reason.

Invalid input throws `StaticDocumentError` with a stable `code` and a JSON `path`. The
codes are `json`, `shape`, `format` (envelope or format literal), `grammar`, `property`,
`unknown-node`, `unknown-format`, `table` and `limit`. Messages never echo document content.

## Output and parity with the live editor

The markup follows the live rich renderer (`render.ts` in
`@breditor/experimental-rich-content`) element for element:

- Text blocks are `p`/`h1`–`h6`/`pre>code` with `data-rich-block` and `data-rich-text`. An
  empty block holds a `<br>`.
- Lists are `ul`/`ol[start]`/`li`. A task list is `ul[data-task-list][role=list]`, and each
  item holds a disabled checkbox and a `div[data-task-body]`. The checkbox's
  `aria-label` is the trimmed text of the task's lead text block, exactly as in the live
  editor: a name longer than `RICH_TASK_LABEL_MAX_CODE_POINTS` (120 Unicode code points) is
  cut to at most 119 code points on a grapheme cluster boundary (`Intl.Segmenter`; code
  points where it is missing, never inside a surrogate pair), trimmed and ended with `…`
  (`richTaskCheckLabel` in
  `@breditor/experimental-rich-content/rendering`, shared by both renderers). A task with no
  text is named by the `taskCheckFallbackLabel` option (default the English catalog's
  "Task completed").
- A blockquote is `blockquote` and a rule is `hr`.
- An image is `figure[data-rich-image][data-asset-state]` holding an `img` with `alt`, the
  optional `width`/`height` and an optional `src`. A caption is a `figcaption`.
- A table is `table[data-rich-table]` with a `colgroup` of pixel widths and a `tbody`. Each
  visible master cell is a `td` or `th` with `rowspan`/`colspan` and `data-rich-cell`. Inside
  the cell, each source base cell is a `div[data-source-cell]`, so a merged cell keeps every
  body, as in the live editor.
- Inline formats nest in the standard inline V1 recipe order, with the same elements,
  `data-rich-format` attributes, classes and resolved attributes.
- Block layout appears as a `dir` attribute and a `style` built only from bounded integers:
  `text-align`, `margin-inline-start` in `em` and a unitless `line-height`.

The renderer leaves out the editing affordances: `contenteditable`, selection buttons,
`tabindex`, selection markers and the hidden-table restore placeholder. The wrapper is
`<div class="breditor-rich-surface" data-breditor-rich="" data-breditor-static="">`. The
editor's CSS therefore applies once the host includes it: `standardInlineStylesV1`,
`structuralBlockStylesV2` and its own surface rules.

`tests/static_document_parity.test.ts` checks this parity. It renders one fixture that holds
every node type and format through the real live `render()`, using a native table geometry
written by hand. It removes only the editing affordances listed above and compares the
element tree, attributes and text with the static output. It also checks that the static
inline recipe table equals `createStandardRichInlinePresentationV1(...).recipesOuterToInner`.

## Safety policy

- **Text and attributes.** Text is escaped for `&`, `<` and `>`, so `</script>` and
  `<!--` stay inert text. Attribute values are double-quoted and also escape `"` and `'`.
- **Element names.** Element names come from a fixed table. No tag or attribute name ever
  comes from document data.
- **Event handlers and scripts.** The renderer never emits an event handler, `script`,
  `style` element, `iframe`, `object`, `svg` or form element.
- **Links.** Links go through `safeLinkV1` from `@breditor/browser/presentation`, the
  canonicalizer the live editor uses. Only absolute credential-free `http:` or `https:` URLs
  of at most 2048 bytes pass, without whitespace, controls, backslashes or ambiguous
  authority spellings. The emitted href is the canonical, percent-encoded form. A rejected
  href gives an inert `<a class="breditor-link">` with no `href`, as in the live editor.
  `target="_blank"` always comes with `rel="noopener noreferrer"`.
- **Image URLs** (`staticImageUrl`):
  - canonical `http(s)` through the same link policy;
  - root-relative paths with a closed RFC 3986 character set (never `//` or `/\`);
  - `data:image/(png|jpeg|gif|webp|avif);base64,...` up to 8 MiB.

  `javascript:`, `vbscript:`, SVG `data:` URLs, `blob:` and every other scheme are rejected.
  A rejected image renders `alt` without `src` and is reported as `rejected`.
- **Styles.** The only `style` values are computed from validated integers: RGB24 colors,
  font sizes from 8 to 96 px, column widths from 32 to 4096 px, and the block layout codes.
- **Unknown content.** An unknown node or format is an error by default. Skipping is an
  explicit opt-in and is always reported. Nothing is passed through raw.

Hosts that insert the string themselves, with `innerHTML` or a template's raw HTML binding,
should insert only the renderer's own output, unmodified. Under
`require-trusted-types-for 'script'`, use `renderStaticDocumentTrustedContents`. It returns
the same markup as `TrustedHTML` from the `breditor-static-html` policy. It is exported from
both `@breditor/editor` and `@breditor/editor/static`. Under a nonce-based `style-src`, pass
`nonce` so the emitted print, legal-list and code-color `<style>` elements apply. See
[Content Security Policy](CONTENT_SECURITY_POLICY.md).

## Limits and what is not covered

- **Custom formats.** Only the standard inline V1 catalog is known. Custom formats added
  through `additionalInlinePresentation` are unknown here: they throw, or are skipped as
  plain text when `unknown` is `"skip"`.
- **Code.** Code blocks keep `data-language` but get no syntax highlighting.
- **Images.** Asset resolution is synchronous. Resolve URLs before rendering, for example
  from your asset manifest.
- **Package exports.** Importing `@breditor/editor` or `@breditor/editor/react` evaluates
  the editor modules but does not start the Wasm runtime. A dedicated `./static` package
  subpath and a declared `@breditor/browser` dependency are still open package decisions.
  The renderer module imports only `@breditor/browser/presentation`.

## Adapter responsibility for other frameworks

Breditor ships vanilla and React entry points. Vue, Svelte, Angular, Solid and similar hosts
wrap the vanilla owner themselves. An adapter has four duties.

1. **Own exactly one editor per host element.** Call `openLocalEditor({host, initial,
   signal, ...})`, or the shared or document variant, after the element is attached. Do it
   on the client only. Pass an `AbortSignal` so that an unmount during the asynchronous
   Wasm start cancels cleanly, and call `editor.dispose()` on teardown. Never let the
   framework render children into, or patch, the host element. The editor owns that
   subtree.
2. **Treat configuration as initial.** `initial`, `richLanguage`, `history` and the profile
   are applied once, like an uncontrolled input's default value. Recreate the editor, under
   a new key, to change them. Live policy, such as `setReadOnly`, goes through editor
   methods, not re-mounts.
3. **Forward events outward and never write the document back in.** Publish `onChange` /
   `view()` / `checkpointJson()` to framework state for saving. Do not feed that state back
   as new `initial` on every change, because that recreates the owner and drops undo history.
4. **Use the static renderer for SSR and before the editor starts.** On the server, render
   `renderStaticDocument(documentJson, {fragment: true})` inside a wrapper element. On the
   client, mount the editor into a separate host element and remove the static preview once
   `openLocalEditor` resolves. Do not hydrate the editor into the static markup: the static
   tree is a read-only placeholder, not editor state. Read-only pages can ship the static
   output alone, with no Wasm.

### Vue 3

```vue
<script setup lang="ts">
import {onMounted,onBeforeUnmount,ref,shallowRef} from "vue";
import {openLocalEditor,renderStaticDocument,type LocalEditor} from "@breditor/editor";
const props=defineProps<{documentJson:string}>();
const emit=defineEmits<{change:[documentJson:string]}>();
const host=ref<HTMLElement>();const editor=shallowRef<LocalEditor>();const ready=ref(false);
const preview=renderStaticDocument(props.documentJson,{fragment:true}); // runs during SSR too
const controller=new AbortController();
onMounted(async()=>{
 try{
  const opened=await openLocalEditor({host:host.value!,signal:controller.signal,initial:{kind:"document",documentJson:props.documentJson},
   onChange:view=>emit("change",view.documentJson)});
  if(controller.signal.aborted){opened.dispose();return;} // Unmounted while the owner was being created.
  editor.value=opened;ready.value=true;
 }catch(error){if(!controller.signal.aborted)throw error;} // Cancellation is not an error.
});
onBeforeUnmount(()=>{controller.abort();editor.value?.dispose();});
</script>
<template>
 <div v-if="!ready" class="breditor-rich-surface" data-breditor-rich="" data-breditor-static="" v-html="preview"/>
 <div ref="host"/>
</template>
```

`v-html` is acceptable here only because the string comes straight from the renderer.
Keep the editor host free of Vue children.

### Svelte 5

```svelte
<script lang="ts">
 import {onMount} from "svelte";
 import {openLocalEditor,renderStaticDocument,type LocalEditor} from "@breditor/editor";
 let {documentJson,onchange}:{documentJson:string;onchange?:(json:string)=>void}=$props();
 let host:HTMLElement;let ready=$state(false);
 const preview=renderStaticDocument(documentJson,{fragment:true});
 onMount(()=>{
  const controller=new AbortController();let editor:LocalEditor|undefined;
  openLocalEditor({host,signal:controller.signal,initial:{kind:"document",documentJson},onChange:view=>onchange?.(view.documentJson)})
   .then(value=>{if(controller.signal.aborted){value.dispose();return;}editor=value;ready=true;},
    error=>{if(!controller.signal.aborted)throw error;});
  return()=>{controller.abort();editor?.dispose();};
 });
</script>
{#if !ready}<div class="breditor-rich-surface" data-breditor-rich="" data-breditor-static="">{@html preview}</div>{/if}
<div bind:this={host}></div>
```

### Angular

```ts
@Component({selector:"app-breditor",standalone:true,
 template:`@if(!ready){<div class="breditor-rich-surface" data-breditor-rich="" data-breditor-static="" [innerHTML]="preview"></div>}<div #host></div>`})
export class BreditorComponent implements AfterViewInit,OnDestroy {
 @Input({required:true}) documentJson!:string;
 @Output() change=new EventEmitter<string>();
 @ViewChild("host") host!:ElementRef<HTMLElement>;
 ready=false;preview!:SafeHtml;
 #controller=new AbortController();#editor?:LocalEditor;
 constructor(private sanitizer:DomSanitizer,private zone:NgZone,@Inject(PLATFORM_ID) private platform:object){}
 ngOnInit(){this.preview=this.sanitizer.bypassSecurityTrustHtml(renderStaticDocument(this.documentJson,{fragment:true}));}
 async ngAfterViewInit(){
  if(!isPlatformBrowser(this.platform))return;
  const signal=this.#controller.signal;
  try{
   const editor=await this.zone.runOutsideAngular(()=>openLocalEditor({host:this.host.nativeElement,signal,
    initial:{kind:"document",documentJson:this.documentJson},onChange:view=>this.zone.run(()=>this.change.emit(view.documentJson))}));
   if(signal.aborted){editor.dispose();return;} // Destroyed while the owner was being created.
   this.#editor=editor;this.ready=true;
  }catch(error){if(!signal.aborted)throw error;}
 }
 ngOnDestroy(){this.#controller.abort();this.#editor?.dispose();}
}
```

Angular's own sanitizer would remove the `data-*` hooks and inline styles, so the adapter
bypasses it for this one string only. The renderer has already validated it. The adapter
runs the editor outside the zone so that native input does not start change detection, and
re-enters the zone only to emit.

### Checklist for any adapter

- Start the editor on the client only, once per host element, with an abort signal.
  Dispose it on unmount. After the opening resolves, dispose the owner instead of keeping
  it if the signal was aborted meanwhile, and ignore the rejection your own abort causes.
- If the adapter can reopen on the same host element (a Custom Element reconnect, a
  retry), start the next opening only after the previous one has settled.
- Do not let the framework manage the host element's children or attributes.
- Treat options as initial values. Change live policy through editor methods.
- Emit changes outward and never round-trip them into `initial`.
- Render the SSR or no-JS fallback with `renderStaticDocument` in a separate element, and
  remove it once the editor is ready.
- Include the editor CSS if the static output should look the same as the live editor.

The full lifecycle contract (open, readiness, cancellation, idempotent disposal, error
surfacing) is in the editor package README under "Lifecycle contract for adapters".
Runnable, tested examples live in `examples/vanilla`, `examples/web-component` (a
`<breditor-editor>` Custom Element) and `examples/vue`.
