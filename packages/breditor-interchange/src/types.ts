/** Explicit conversion only: these values never grant edit, storage or network authority. */
export interface ClipboardTransfer {
  readonly format:"breditor/rich-clipboard-transfer";
  readonly formatVersion:1;
  readonly kind:"text"|"flow"|"grid";
  readonly structuredJson:string;
  readonly plainText:string;
}
/** Both local and shared native facades implement this structural, independently versioned boundary. */
export interface InterchangeOwner {
  supportsClipboardInterchange?():boolean;
  admitClipboardRoot?(kind:"text"|"flow"|"grid",rootJson:string):ClipboardTransfer;
  validateClipboard?(clipboardJson:string):ClipboardTransfer;
  /** Rich V4 owners admit ordered-list marker style and reversal. Absent or false keeps
   * the original conversion: those HTML features are reported as `list-numbering` losses. */
  supportsListNumbering?():boolean;
  /** Rich V6 list markers (stored bullet marker, item ordinals, `decimal-leading-zero`). */
  supportsListMarkers?():boolean;
  /** Rich V4 owners admit the native `breditor/text-language` inline format. Absent or
   * false keeps the original conversion: `lang`/`xml:lang` are accepted and silently dropped. */
  supportsTextLanguage?():boolean;
  /** Rich V6 slice 7: explicit per-run text direction. */
  supportsTextDirection?():boolean;
  /** Rich V6 slice 11: the root-level contents block. */
  supportsTableOfContents?():boolean;
  /** Rich V6 slice 16: block and inline HTML comments. */
  supportsHtmlComments?():boolean;
  /** Rich V6 slice 17: General HTML Support. HTML import keeps only what `generalHtmlPolicy()` admits. */
  supportsGeneralHtml?():boolean;
  /** The current host General HTML allowlist; `null` (the default) admits nothing. */
  generalHtmlPolicy?():{readonly elements:readonly string[];readonly attributes:readonly string[]}|null;
  /** Rich V6 slice 18: rich footnotes and endnotes (`breditor/note-reference` and the `breditor/notes` container).
   * HTML and DOCX import then keep notes as rich bodies instead of the plain-text footnote extension. */
  supportsNotes?():boolean;
  /** Rich V6 whiteboards (`breditor/whiteboard`, slice 21): the exported board figure imports as a board. */
  supportsWhiteboards?():boolean;
  /** Rich V6 embeds (`breditor/embed`). */
  supportsEmbeds?():boolean;
  /** Rich V6 custom blocks (`breditor/custom-block`, slice 15): the exported `div.breditor-custom-block` imports
   * under the opaque law, whatever its kind. */
  supportsCustomBlocks?():boolean;
  /** Rich V4 owners admit image links (`breditor/image-href`). Absent or false keeps the
   * original conversion: an `<a href>` around an `<img>` is dropped (an unsafe href still reports
   * `unsafe-link`), and `<figure><a><img></a></figure>` falls back with `block-structure`. */
  supportsImageLinks?():boolean;
  /** Rich V4 owners admit collapsible sections (`breditor/details`). Absent or false keeps
   * the original conversion: `<details>`/`<summary>` are unwrapped into ordinary flow. */
  supportsDetails?():boolean;
  /** Rich V4 owners admit native mention entities (`breditor/mention`). Absent or false keeps
   * the original conversion: a `<span class="breditor-mention" …>` imports as its plain `@label` text. */
  supportsMentions?():boolean;
  supportsMentionKinds?():boolean;
  /** Rich V6 document title: `<h1 data-breditor-document-title>` imports as the title. */
  supportsDocumentTitle?():boolean;
  /** Rich V6 skip-level list items: an `<li>` holding only a nested list imports as a skip item. */
  supportsSkipItems?():boolean;
  /** Rich V6 inline bookmarks: `<span id="bm-name">` inside a block imports as a `breditor/bookmark-anchor`. */
  supportsInlineBookmarks?():boolean;
  /** Rich V6 table and cell presentation tokens (`breditor/cell-*`, `breditor/table-*`, `breditor/caption-side`). */
  supportsTablePresentation?():boolean;
  /** Rich V6 slice 19: merge fields and template slots. */
  supportsTemplates?():boolean;
  /** The authoring owner uses the opt-in local V6 heading-reference grammar. */
  supportsCrossReferences?():boolean;
  /** The owner admits every cross-reference target and display (`targets-v1`). */
  supportsCrossReferenceTargets?():boolean;
  /** Rich V6 image layout (block, wrap-start, wrap-end, inline). */
  supportsImageLayout?():boolean;
  /** Rich V6 reference images (`image-src`). */
  supportsImageReferences?():boolean;
  /** Rich V6 layout and nested tables: `breditor/table-role` and a table inside a table cell (two deep). Absent or
   * false refuses nested HTML tables and flattens nested DOCX tables (`nested-table`). */
  supportsLayoutTables?():boolean;
  /** Rich V4 owners admit one trailing table caption paragraph. Absent or false keeps the
   * original conversion: `<caption>` content becomes ordinary flow before the table (`block-structure`). */
  supportsTableCaptions?():boolean;
  /** Rich V4 owners admit root-level page breaks (`breditor/page-break`). Absent or false keeps the
   * original conversion: CSS forced-break declarations report `unsupported-style`, Word's `<br clear=all>`
   * stays a line break and Google Docs' hidden page-break `<hr>` is removed (`removed-content`). */
  supportsPageBreaks?():boolean;
  /** Rich V4 owners admit bookmarks (`breditor/bookmark` on paragraphs, headings and code blocks)
   * and internal `#name` links. Absent or false keeps the original conversion: element ids are dropped
   * silently, `<a name>` reports `unsupported-attribute` and `href="#…"` reports `unsafe-link`. */
  supportsBookmarks?():boolean;
  /** Owners whose profile includes the opt-in ruby V1 extension (`breditor-ruby/ruby`, any rich language)
   * admit `<ruby>` base/`<rt>` pairs as annotated base text. Absent or false keeps the original conversion:
   * `<ruby>`, `<rt>` and `<rp>` report `unsupported-element` and their text flows inline. */
  supportsRubyAnnotations?():boolean;
  /** Owners whose profile includes the opt-in footnote V1 extension (`breditor-footnote/footnote`, any rich
   * language) admit standard footnote markup (`<sup><a href="#id">` plus a notes list) and Markdown
   * `[^label]` references as footnotes. Absent or false keeps the original conversion. */
  supportsFootnotes?():boolean;
  /** Link URL policy of the owner's rich language: `2` (`safeLinkV2`, rich V5) imports and exports
   * canonical `mailto:`, `tel:` and `sms:` links in addition to http(s); absent or `1` keeps the
   * original `safeLinkV1` conversion (contact links report `unsafe-link`). See docs/LINK_URL_POLICY.md. */
  linkPolicyVersion?():number;
  /** The owner's typed inline catalog (`breditor/inline-format-catalog`). Required only for
   * `InterchangeOptions.extensionMarks`, which are checked against it when the adapter is created. */
  inlineCatalogJson?():string;
}
export type InterchangeLossCode = "html-repaired"|"removed-content"|"unsupported-element"|"unsupported-attribute"|"unsupported-style"|"style-approximation"|"unsafe-link"|"image-reference"|"media-reference"|"image-alt"|"image-size"|"block-structure"|"table-geometry"|"table-width"|"table-cell-style"|"list-numbering"|"markdown-feature"|"html-comment"|"html-feature"|"note-dangling"|"note-unreferenced"|"smart-chip"|"equation-number"|"whiteboard-text-wrap"|"whiteboard-drawing"|TruncatingLimitLossCode;
/**
 * HTML import limits a host may set through `InterchangeOptions.htmlImportLimits` (defaults and
 * maxima: `htmlImportLimitBounds`). Byte counts are UTF-8.
 * - Refusing (the whole import fails `resource-limit` with this `limit`): `sourceBytes`, `nodes`
 *   (every node the parser constructs), `depth` (counting `<html>` as 1) and `textBytes` (all
 *   character data outside `<style>`/`<script>`).
 * - Truncating (the item is dropped and a `resource-limit-…` loss is counted, the rest imports):
 *   `attributes` per element, `attributeBytes` per value, `styleAttributes` (style attributes that
 *   are read), `styleAttributeBytes` per style attribute, `styleElements`, `stylesheetBytes` (all
 *   `<style>` text together), `cssRules`, `cssDeclarations` (in `<style>` rules) and `urlBytes` (a link
 *   `href`).
 */
export type HtmlImportLimitName="sourceBytes"|"nodes"|"depth"|"textBytes"|"attributes"|"attributeBytes"|"styleAttributes"|"styleAttributeBytes"|"styleElements"|"stylesheetBytes"|"cssRules"|"cssDeclarations"|"urlBytes";
export type HtmlImportLimits=Readonly<Record<HtmlImportLimitName,number>>;
export type HtmlImportLimitOptions=Readonly<Partial<Record<HtmlImportLimitName,number>>>;
/** One loss code per truncating limit. */
export type TruncatingLimitLossCode="resource-limit-attributes"|"resource-limit-attribute-bytes"|"resource-limit-style-attributes"|"resource-limit-style-attribute-bytes"|"resource-limit-style-elements"|"resource-limit-stylesheet-bytes"|"resource-limit-css-rules"|"resource-limit-css-declarations"|"resource-limit-url-bytes";
/**
 * The limit named by a `resource-limit` import failure: a refusing HTML import limit, or a fixed bound
 * (HTML repair work, output size, CSS selector matching work, class tokens per element, table axes,
 * Markdown tokens). Open-ended: a newer adapter may name another bound, so handle unknown names.
 */
export type InterchangeResourceLimit="sourceBytes"|"nodes"|"depth"|"textBytes"|"treeMutations"|"outputNodes"|"outputBytes"|"selectorMatching"|"classTokens"|"tableRows"|"tableColumns"|"tableCells"|"markdownTokens"|(string&{});
/** Counts are aggregated and bounded. No source text, URL, CSS, HTML or asset identifier is echoed. */
export interface InterchangeLoss {readonly code:InterchangeLossCode;readonly count:number;readonly effect:"loss"|"compatibility"}
export type InterchangeErrorCode="invalid-source"|"resource-limit"|"empty"|"unsupported-content"|"malformed-table"|"asset-policy"|"native-admission";
/** A `resource-limit` failure of HTML or Markdown import names the exceeded `limit` when one applies; export failures never carry `limit`. */
export type InterchangeResult<T>=Readonly<{ok:true;value:T;losses:readonly InterchangeLoss[]}>|Readonly<{ok:false;error:InterchangeErrorCode;limit?:InterchangeResourceLimit;losses:readonly InterchangeLoss[]}>;
/** Resolving a source reference means the host already owns these immutable bytes. */
export interface ImportedAsset {readonly asset:string;readonly generation:string}
/** Rendered candidates describe existing resources. The host retains ownership of the bytes. */
export interface ImageRendition {
  readonly url:string;
  /** Intrinsic width of the rendition in image pixels. */
  readonly width:number;
}
export interface ImageRenditionPolicy {
  /** Look up at most 16 renditions for this saved asset. */
  readonly resolve:(binding:ImportedAsset)=>Readonly<{
    candidates:readonly ImageRendition[];
    /** Maximum rendered width in CSS pixels. Defaults to the image width when stored. */
    displayWidth?:number;
  }>|undefined;
  /** Approve each canonical candidate for this exact asset generation. */
  readonly allowUrl:(url:string,binding:ImportedAsset)=>boolean;
}
export interface ImageSource {readonly src:string;readonly alt:string|null}
/** A rich V6 video/audio embed's media (`role`) source URL, offered to `resolveMedia`. */
export interface MediaSource {readonly src:string;readonly role:"video"|"audio"|"poster"|"captions"}
export interface InterchangeOptions {
  /** Synchronous host registry lookup only. The library never fetches or decodes source URLs. */
  readonly resolveImage?:(source:ImageSource)=>ImportedAsset|undefined;
  /**
   * Rich V6 reference images: for an owner with `supportsImageReferences`, an image `src` on one of these
   * origins (`https://host[:port]`) imports as a reference image (its canonical URL, never fetched) instead of
   * asking `resolveImage`. Export always writes a reference image's URL unchanged.
   */
  readonly imageReferencePolicy?:{readonly origins:readonly string[]};
  /** Rich V6 embeds: synchronous host registry lookup for video, audio, poster and caption sources (never fetched).
   * Without it, or when it returns undefined, the media embed is dropped with `media-reference`. Export resolves
   * embed media through `exportImage`. */
  readonly resolveMedia?:(source:MediaSource)=>ImportedAsset|undefined;
  /** Portable absolute HTTP(S) URL for host-owned bytes. Missing/unsafe references become reported text. */
  readonly exportImage?:(asset:ImportedAsset)=>string|undefined;
  /** Responsive sources for semantic HTML publication of host-owned images with a valid fallback. */
  readonly imageRenditions?:ImageRenditionPolicy;
  /**
   * Optional host font/size/color policy (`createStandardInlineValuePolicyV1` from
   * `@breditor/experimental-rich-content`; docs/FONT_AND_COLOR_POLICY.md). HTML and Markdown import then keep only
   * the configured families, sizes and colors: adjusted values report `style-approximation`, rejected or
   * malformed ones `unsupported-style`. Omitted keeps the original schema-wide conversion.
   */
  readonly valuePolicy?:InterchangeValuePolicy;
  /** Lower (or, up to `htmlImportLimitBounds[name].max`, raise) HTML import limits. Applies to
   * `importHtml` and `importMarkdown`. An unknown name or a value that is not an integer from 1 to
   * the maximum throws when the adapter is created. */
  readonly htmlImportLimits?:HtmlImportLimitOptions;
  /** HTML converters for extension inline formats (docs/EXTENSION_SDK.md, "HTML converters for extension marks"):
   * each maps one format of the owner's inline catalog to `<span class>` with one `data-*` attribute per typed
   * property. HTML export writes that span (no `unsupported-style` loss) and HTML import turns it back into the mark
   * when every value fits the declared contract. An invalid list throws `TypeError` when the adapter is created. */
  readonly extensionMarks?:readonly RichExtensionMarkConverter[];
  /** Number block equations (V6 math embeds) on HTML export: `data-equation-number` plus a visible
   * `<span class="breditor-equation-number">(n)</span>` after the source, in document order, byte-identical to the
   * Rust export (`RichExportOptions::equation_numbers`); import ignores the label. Markdown has no equation numbers:
   * each block equation reports one `equation-number` loss instead. */
  readonly equationNumbers?:boolean;
}
/** Explicit host target policy; native kind/shape admission still decides whether it is valid. */
export interface InterchangeImportOptions {
  readonly kind?:"auto"|"flow"|"grid";
  /** `importMarkdown` only (`importHtml` ignores it): `true` links GFM autolink literals (`https://…`,
   * `http://…`, `www.…`) whose target the native typed `autolink-v1` policy admits. Omitted or `false`
   * keeps the version-one dialect, where those literals stay text. Anything but a boolean rejects. */
  readonly autolinks?:boolean;
  /** `importMarkdown` only: `true` reads GitHub's own GFM 0.29 extensions instead of Breditor's
   * conservative versions: extended autolinks exactly as GFM defines them (`www.` → `http://www.`,
   * `ftp://` and email addresses, links end at `<`, no path repair; docs/GFM_CONFORMANCE.md) and
   * single-tilde strikethrough (`~text~`). Every target still passes the HTML link policy. Takes
   * precedence over `autolinks`. Omitted or `false` keeps the version-one dialect. Anything but a
   * boolean rejects. */
  readonly gfm?:boolean;
}
/** Opt-in Markdown contents section (docs/RICH_INTERCHANGE.md#markdown-contents-section). */
export interface MarkdownContentsOptions {
  /** Paragraph shown above the list. Nonempty after trimming, at most 256 characters, no control
   * characters or lone surrogates. Defaults to "Table of contents". */
  readonly title?:string;
  /** Shallowest heading level listed (1–6, default 1). */
  readonly minLevel?:number;
  /** Deepest heading level listed (1–6, default 6, at least `minLevel`). */
  readonly maxLevel?:number;
  /** Placement; only `"start"` (before the first block) is defined. */
  readonly position?:"start";
}
export interface MarkdownExportOptions {
  /** `true` or options: prepend a contents section linking every listed heading. Omitted or `false`
   * keeps the output byte for byte. Any malformed value fails with `unsupported-content`. */
  readonly contents?:boolean|MarkdownContentsOptions;
}
export interface RichInterchange {
  importHtml(source:string,options?:InterchangeImportOptions):InterchangeResult<ClipboardTransfer>;
  importMarkdown(source:string,options?:InterchangeImportOptions):InterchangeResult<ClipboardTransfer>;
  exportHtml(clipboardJson:string):InterchangeResult<string>;
  /** `options.contents` prepends a contents section linking GFM heading ids (docs/RICH_INTERCHANGE.md). */
  exportMarkdown(clipboardJson:string,options?:MarkdownExportOptions):InterchangeResult<string>;
}

/** Standard inline value kinds a host value policy governs (docs/FONT_AND_COLOR_POLICY.md). */
export type InterchangeValueKind="text-color"|"background-color"|"text-size"|"font-family";
export type InterchangeColorSyntax="hex"|"rgb"|"hsl"|"named";
/** The structural part of `StandardInlineValuePolicyV1` that import uses. */
export interface InterchangeValuePolicy {
  readonly format:"breditor/standard-inline-value-policy";readonly formatVersion:1;
  admit(kind:InterchangeValueKind,value:number):Readonly<{kind:"kept"|"adjusted";value:number}>|Readonly<{kind:"rejected"}>;
  matchFontFamily(names:readonly string[]):Readonly<{preset:"system"|"sans"|"serif"|"mono";first:boolean}>|null;
  colorSyntaxes(channel:"text"|"background"):readonly InterchangeColorSyntax[];
}
/** One extension mark's HTML form: `<span class="className" data-…>` around the marked text. */
export interface RichExtensionMarkConverter {
  /** The extension inline format kind, as the owner's inline catalog lists it (never a first-party `breditor…`
   * namespace: those have their own conversion). */
  readonly format:string;
  /** The class token that identifies the mark on import and is written on export: `[a-z][a-z0-9-]{0,63}`, not
   * starting with `breditor`, unique among the converters. */
  readonly className:string;
  /** Property name → `data-*` attribute name (`data-[a-z][a-z0-9-]{0,58}`, not `data-breditor-…`). Every property of
   * the format's contract must be mapped, and nothing else. */
  readonly attributes?:Readonly<Record<string,string>>;
}
