/**
 * Inert static document renderer.
 *
 * Turns canonical Breditor rich document JSON into an escaped HTML string without a DOM,
 * Wasm module or editor owner, so it can run in Node, edge workers and SSR passes. The
 * output follows the live rich renderer's presentation structure (the same element names,
 * `data-rich-*` hooks, inline recipe order, table geometry and block layout values) minus
 * every editing affordance: no contenteditable islands, selection buttons or event hooks.
 *
 * Safety model: every node, property and inline format literal is validated against the
 * closed rich-content grammar before output. Unknown node types and format kinds either
 * throw or are skipped with a report; nothing from document data is ever passed through as
 * markup. Links resolve through the shared `safeLinkV1` policy from
 * `@breditor/experimental-rich-content/rendering` (re-exported from the browser presentation module), the same canonicalizer the live editor uses. Style
 * attributes appear only as values computed from bounded integers.
 */
import {publishedStyleNonce,trustStaticRendererHtml,type StaticTrustedHtml} from "./static_trusted_html.js";
import {
 compileInlineFormatRecipes,createInlineFormatRenderManifest,resolveInlineFormatRenderAttributes,isCanonicalLanguageTagV1,isImageLinkHrefV1,imageLinkRenderAttributesV1,isImageLinkHrefV2,imageLinkRenderAttributesV2,
 type BrowserProfileFormatDescriptor,type InlineFormatRenderRecipe,type InlineFormatRenderAttribute,
} from "@breditor/experimental-rich-content/rendering";
import {isRichImageReferenceUrl,resolveRichImageReferencePolicy,richImageReferenceAdmitted,type RichCheckedImageReferencePolicy,type RichImageReferencePolicy} from "@breditor/experimental-rich-content/rendering";
import {groupMergeFieldRuns,isRichFieldLabel,isRichFieldName,mergeFieldFormat,mergeFieldOf,richMergeFieldClass,richMergeFieldFormat,richTemplateSlotClass,richTemplateSlotKind,richTemplateStyles} from "@breditor/experimental-rich-content/rendering";
import {groupMentionRuns,mentionOf,richMentionFormat,richMentionIdProperty,richMentionKindProperty,richMentionLabelProperty,richMentionPrefixProperty} from "@breditor/experimental-rich-content/rendering";
import {isRichMentionChipAttributeName,requireRichMentionRenderer,richMentionChipPresentation,richMentionChipWithoutDisplay,richMentionScopedDisplayStyles,richMentionTextAttribute,type RichMentionRenderer} from "@breditor/experimental-rich-content/rendering";
import {bookmarkAttributes,internalLinkAttributes,internalLinkOf,isBookmarkName} from "@breditor/experimental-rich-content/rendering";
import {groupRubyRuns,richRubyAnnotationMaxBytes,richRubyAnnotationProperty,richRubyClass,richRubyFormat} from "@breditor/experimental-rich-content/rendering";
import {groupFootnoteRuns,hasFootnoteRuns,richFootnoteFormat,richFootnoteIdMaxBytes,richFootnoteIdPrefix,richFootnoteIdProperty,richFootnoteRefClass,richFootnoteRefIdPrefix,richFootnotesClass,richFootnoteTextMaxBytes,richFootnoteTextProperty} from "@breditor/experimental-rich-content/rendering";
import {legalListMarkersWith,richLegalListStyles,explicitBulletListMarker,isListContainer,captionAbove,presentationAttributes,richCellPresentationFields,richTablePresentationFields,richLayoutTableRoleCode,richTableNestingLimit,richTablePresentationStyles,richImageLayouts,richImageLayoutStylesFor} from "@breditor/experimental-rich-content/rendering";
import {richTaskCheckLabel} from "@breditor/experimental-rich-content/rendering";
import {pageBreakAttributes,richPrintStyles,resolveRichPrintLayout,richUiStringsEn,encodePageRunningIntent,hasPageRunningContent,isRichRunningText,type RichPrintOptions,type RichPrintLayout,type RichPageRunningContent} from "@breditor/experimental-rich-content/rendering";
import {headingHierarchy,richTableOfContentsClass,type HeadingBranch} from "@breditor/experimental-rich-content/rendering";
import {isRichNoteId,richNoteIdProperty,richNoteKindProperty,richNoteKind,richNoteRefClass,richNoteReferenceFormat,richNotesClass,richNotesKind} from "@breditor/experimental-rich-content/rendering";
import {isRichHtmlCommentText,richHtmlCommentAnchorClass,richHtmlCommentAnchorFormat,richHtmlCommentIdProperty,richHtmlCommentPlacementProperty,richHtmlCommentTextProperty} from "@breditor/experimental-rich-content/rendering";
import {embedFieldsAdmitted,embedStyleTokenAdmitted,providerUrl} from "@breditor/experimental-rich-content/rendering";
import {isRichGeneralHtmlAttributes,isRichHtmlStack,mergeHtmlStartTag,htmlStackEntries,richGeneralHtmlBlockElements,richHtmlBlockKind,richHtmlInlineFormat,richHtmlStackProperty} from "@breditor/experimental-rich-content/rendering";
import {customKindAdmitted,customAttributesAdmitted,customFallbackAdmitted} from "@breditor/experimental-rich-content/rendering";
import {exportWhiteboardSvg,readWhiteboard,richWhiteboardKind,richWhiteboardObjectKind,whiteboardStoredProperties} from "@breditor/experimental-rich-content/rendering";
import {CodeSyntaxBudget,codeSyntaxPalette} from "@breditor/experimental-rich-content/rendering";
import {responsiveImageSourceSet,type ImageRenditionPolicy} from "./responsive_images.js";

/** Immutable image binding handed to the host resolver; mirrors the live `AssetBinding`. */
export interface StaticAssetBinding {readonly image:string;readonly asset:string;readonly generation:string}

/** Explicit resource ceilings. Each is clamped to a fixed hard maximum. */
export interface StaticRenderLimits {
 /** Maximum UTF-8 bytes of a JSON string input, or of all text in an object input. Default 16 MiB. */
 maxInputBytes?:number;
 /** Maximum element nesting depth below the document root. Default 128, hard maximum 512. */
 maxDepth?:number;
 /** Maximum element plus text nodes. Default 250 000, hard maximum 2 000 000. */
 maxNodes?:number;
}

export interface StaticTableOfContentsOptions {
 /** Visible title and navigation landmark name. Defaults to "Table of contents". */
 label?:string;
 /** Unique instance prefix when putting more than one copy of a document on a page. */
 idPrefix?:string;
}

export interface StaticRenderOptions {
 /**
  * Synchronous host asset lookup. Returned URLs pass the static image URL policy:
  * canonical credential-free http(s), a root-relative path, or a bounded base64
  * `data:image/(png|jpeg|gif|webp|avif)` URL. Anything else leaves the image unresolved.
  * Promises are not awaited; SSR output must be synchronous. Rich V6 embed media (video, audio, poster and
  * captions) resolve through it too, with `image` set to the embed's block id.
  */
 resolveAsset?:(binding:StaticAssetBinding)=>string|undefined|null;
 /** Opt-in browser source selection for published host-owned images with a valid fallback. */
 imageRenditions?:ImageRenditionPolicy<StaticAssetBinding>;
 /**
  * Rich V6 embed styles the host declares (style tokens, at most 32). Only an embed whose stored `style` token is
  * listed is written with `data-breditor-embed-style`, for the host's own stylesheet; any other stored token is
  * left out and the embed carries `data-embed-style-state="unavailable"`. Built-in alignments are always written
  * (`data-breditor-embed-align`), with their rules in a `<style data-breditor-embeds>` of the full document.
  */
 embedStyles?:readonly string[];
 /**
  * Number block equations (V6 math embeds) (1), (2), … in document order: each gets `data-equation-number` and a
  * visible `<span class="breditor-equation-number">(n)</span>` label after its source. Off by default.
  */
 equationNumbers?:boolean;
 /** `"error"` (default) throws on unknown node types or inline format kinds; `"skip"` omits and reports them. */
 unknown?:"error"|"skip";
 /** Emit only the block children, without the surface wrapper element. */
 fragment?:boolean;
 /** Emit `data-rich-block` / `data-rich-text` / `data-rich-cell` hooks (default true). */
 blockIds?:boolean;
 limits?:StaticRenderLimits;
 /** Accessible label of V4 page-break elements (default the English catalog `pageBreakLabel`, "Page break"). */
 pageBreakLabel?:string;
 /** Accessible name of a rich V6 contents block (defaults to the English `tableOfContentsLabel`, "Contents"). */
 tableOfContentsLabel?:string;
 /** Text a rich V6 contents block shows when the document has no heading (defaults to "No headings yet"). */
 tableOfContentsEmptyLabel?:string;
 /** Opt-in footnote extension chrome (default the English catalog `footnotesLabel`, `footnoteReferenceLabel`
  * and `footnoteBackLabel`; `{number}` is replaced by the derived note number). */
 footnoteLabels?:{readonly notes?:string;readonly reference?:string;readonly back?:string};
 /** Rich V6 footnotes and endnotes chrome (default the English catalog `notesLabel`, `notesFootnotes`,
  * `notesEndnotes`, `notesUnreferenced`, `noteFootnoteLabel`, `noteEndnoteLabel`, `noteMissingLabel` and
  * `noteBackLabel`; `{number}` is replaced by the derived note number). */
 noteLabels?:Readonly<Partial<Record<StaticNoteLabel,string>>>;
 /**
  * Accessible label of a task checkbox whose task text is empty (default the English catalog
  * `taskCheckFallbackLabel`, "Task completed"). Other task checkboxes are named by their task text, cut to
  * `RICH_TASK_LABEL_MAX_CODE_POINTS` (120) code points exactly as the live renderer does.
  */
 taskCheckFallbackLabel?:string;
 /**
  * Print/export mode (default off, output unchanged). `true` or bounded `RichPrintOptions` including an
  * optional running header and page counters. The wrapper starts with a `<style data-breditor-print>`
  * holding `richPrintStyles` for that layout (fragments carry no stylesheet; hosts add `richPrintStyles`
  * themselves), and a table's leading rows whose every cell is a header cell (no row span crossing into a
  * body row) are emitted in `<thead>` so paged media repeats them on each page.
  */
 print?:boolean|RichPrintOptions;
 /**
  * Legal multi-level numbering presentation (default off, output unchanged), with the same derived
  * markers as the live `legalListNumbering` option: ordered lists get `data-rich-legal` and
  * `role="list"`, their items `data-rich-legal-marker="1.2."`. The wrapper carries a
  * `<style data-breditor-legal-lists>` with `richLegalListStyles`; fragments carry no stylesheet. (Rich V6 table
  * and cell presentation likewise adds `<style data-breditor-table-presentation>` with `richTablePresentationStyles`.)
  */
 legalListNumbering?:boolean;
 /**
  * Rich V6 image layout: below this viewport width (CSS px, default 480; 0 never) wrapped and inline
  * images show as blocks. A document with a wrapped or inline image adds `<style data-breditor-image-layout>`.
  */
 imageLayoutBreakpoint?:number;
 /**
  * Rich V6 reference images: the origins (`https://host[:port]`) whose `image-src` URLs are written as
  * `<img src>` (with `referrerpolicy="no-referrer"` and lazy loading). Without it, or for another origin, a
  * reference image is written unloaded with `data-asset-state="blocked"`; `resolveAsset` is never asked.
  */
 imageReferencePolicy?:RichImageReferencePolicy;
 /** Prepend a linked table of contents to the rendered document, including fragment output. */
 tableOfContents?:boolean|StaticTableOfContentsOptions;
 /** Color syntax in labeled code blocks using the bounded live editor language set. */
 codeHighlighting?:boolean;
 /**
  * Content Security Policy nonce copied onto each emitted `<style>` (print, legal lists, code colors, mentions),
  * so a nonce-based `style-src` admits them. Base64/base64url characters only. Omitted: no attribute.
  */
 nonce?:string;
 /**
  * Optional V4 mention chip decoration, the same hook and sanitizer as the live
  * `mentionPresentation` option (display text, title, class tokens, `data-mention-host-*`). The chip
  * text stays the stored `@label`; display text adds `data-mention-display` and wraps the stored
  * pieces in `<span data-mention-text>`, and the wrapper then carries a
  * `<style data-breditor-mentions>` with `richMentionDisplayStyles` inside a prelude-less `@scope`
  * block, which confines it to the style element's parent (the static surface wrapper; specificity is
  * unchanged), so it cannot style chips or other content outside that one surface (fragments carry no
  * stylesheet).
  * A hook that throws or returns an invalid value leaves that chip at its default output.
  */
 mentionPresentation?:RichMentionRenderer;
 /**
  * Link URL policy of the rendered document's rich language: 1 (default, `safeLinkV1`, rich V1–V4;
  * output unchanged) or 2 (`safeLinkV2`, rich V5): canonical `mailto:`, `tel:` and `sms:` inline and
  * image links then render as same-window `<a href>` instead of inert anchors (docs/LINK_URL_POLICY.md).
  */
 linkPolicyVersion?:1|2;
}

/** `blocked`: a V6 reference image whose origin `imageReferencePolicy` does not admit (rendered unloaded). */
export type StaticImageState="ready"|"unresolved"|"rejected"|"error"|"blocked";
export type StaticMergeConflictReason="axes-deleted"|"axes-reordered"|"old-axis-moved-inside"|"singleton"|"overlap";
export interface StaticRenderReport {
 /** Unknown nodes or format kinds omitted in `"skip"` mode, by JSON path. Never includes document text. */
 readonly skipped:readonly {readonly kind:"node"|"format";readonly type:string;readonly path:string}[];
 readonly images:readonly {readonly image:string;readonly state:StaticImageState}[];
 /** Axisless tables are retained document state with no visible grid; they render nothing. */
 readonly hiddenTables:readonly string[];
 /** Merge intents that are inactive in the derived geometry (content stays in base cells). */
 readonly inactiveMerges:readonly {readonly table:string;readonly merge:string;readonly reason:StaticMergeConflictReason}[];
}
export interface StaticRenderResult {readonly html:string;readonly report:StaticRenderReport}

/** Validation failure. `path` locates the offending JSON value; messages never echo document content. */
export class StaticDocumentError extends Error {
 readonly code:string;readonly path:string;
 constructor(code:string,message:string,path:string){super(`${message} at ${path}`);this.name="StaticDocumentError";this.code=code;this.path=path;}
}

/** Wrapper attributes shared by the vanilla string and the React component. */
export const staticSurfaceClass="breditor-rich-surface";
/**
 * `richMentionDisplayStyles` inside a prelude-less `@scope` block (`richMentionScopedDisplayStyles`), so the
 * `<style data-breditor-mentions>` a full static document carries only restyles chips inside its own
 * parent: the wrapper `renderStaticDocument` emits, or the framework-owned wrapper around
 * `renderStaticDocumentContents`. It never reaches a live editor's chips, a second static document or
 * fragment, or other `.breditor-mention` content on the host page. The implicit `:scope` adds no
 * specificity, so host overrides still win as before. The declarations are unchanged.
 */
const staticMentionDisplayStyles=richMentionScopedDisplayStyles;
/** Built-in embed alignment rules (`data-breditor-embed-align`); include them with fragment output. */
export const staticEmbedAlignStyles="[data-breditor-embed-align=start],[data-breditor-embed-align=center],[data-breditor-embed-align=end]{width:fit-content;max-width:100%;box-sizing:border-box}[data-breditor-embed-align=start]{margin-inline:0 auto}[data-breditor-embed-align=center]{margin-inline:auto}[data-breditor-embed-align=end]{margin-inline:auto 0}[data-breditor-embed-align=full]{width:auto}";
/** Include this stylesheet with fragment output or apply an equivalent host theme. */
export const staticCodeHighlightingStyles=Object.entries(codeSyntaxPalette).map(([kind,color])=>
 `[data-breditor-code-token="${kind}"]{color:var(--breditor-code-${kind},${color})}`
).join("");

/** Render inert HTML for one canonical document; throws {@link StaticDocumentError} on invalid input. */
export function renderStaticDocument(document:unknown,options:StaticRenderOptions={}):string {
 return renderStaticDocumentWithReport(document,options).html;
}

/** Same as {@link renderStaticDocument}, plus a report of skipped, hidden and unresolved content. */
export function renderStaticDocumentWithReport(document:unknown,options:StaticRenderOptions={}):StaticRenderResult {
 const rendered=renderContents(document,options,!options.fragment);
 if(options.fragment)return rendered;
 return {...rendered,html:`<div class="${staticSurfaceClass}" data-breditor-rich="" data-breditor-static="">${rendered.html}</div>`};
}

/**
 * @internal Render the same contents and styles into a framework-owned wrapper. The caller must place
 * the markup inside `<div class="breditor-rich-surface" data-breditor-rich="" data-breditor-static="">`
 * as the direct parent of the embedded styles: the mention display stylesheet is `@scope`d to the
 * element that contains it, so the markup must not be split across several parents.
 */
export function renderStaticDocumentContents(document:unknown,options:Omit<StaticRenderOptions,"fragment">={}):string {
 return renderContents(document,options,true).html;
}

/** The ` nonce="…"` attribute text, or "" when no nonce is configured. */
function staticStyleNonce(nonce:unknown):string {
 if(nonce===undefined||nonce==="")return "";
 if(typeof nonce!=="string"||!/^[A-Za-z0-9+/_-]{1,256}={0,2}$/.test(nonce))throw new TypeError("nonce must be a base64 or base64url string");
 return ` nonce="${nonce}"`;
}

/**
 * Renders the inner static markup (as `renderStaticDocumentContents`) and returns it as `TrustedHTML`
 * from the `breditor-static-html` policy when the realm enforces Trusted Types, otherwise as the same
 * string (server rendering, older engines, or a host policy that refuses the name and handles strings
 * with its own `default` policy). In a browser, `nonce` defaults to `<meta property="csp-nonce">`.
 * Insert it inside `<div class="breditor-rich-surface" data-breditor-rich="" data-breditor-static="">`,
 * the wrapper `renderStaticDocument` emits: the embedded mention display stylesheet is `@scope`d to the
 * element that directly contains it, so it never reaches chips elsewhere on the page.
 */
export function renderStaticDocumentTrustedContents(document:unknown,options:Omit<StaticRenderOptions,"fragment">={}):StaticTrustedHtml|string {
 // An empty explicit nonce means "none given", like the live stylesheets: the meta carrier still applies.
 const nonce=options.nonce!==undefined&&options.nonce!==""?options.nonce:publishedStyleNonce();
 return trustStaticRendererHtml(renderStaticDocumentContents(document,nonce===undefined?options:{...options,nonce}));
}
export {staticTrustedTypesPolicyName,type StaticTrustedHtml} from "./static_trusted_html.js";

function renderContents(document:unknown,options:StaticRenderOptions,includeStyles:boolean):StaticRenderResult {
 const renderer=new Renderer(options,includeStyles);
 const root=renderer.admit(document);
 renderer.legal(root);
 const body=renderer.render(root);
 const nonce=staticStyleNonce(options.nonce);
 const style=includeStyles?[
  renderer.print?`<style data-breditor-print=""${nonce}>${richPrintStyles(printLayout(renderer.print,root))}</style>`:"",
  options.legalListNumbering===true||renderer.hasLegalMarkers?`<style data-breditor-legal-lists=""${nonce}>${richLegalListStyles}</style>`:"",
  renderer.hasCodeColors?`<style data-breditor-code-highlighting=""${nonce}>${staticCodeHighlightingStyles}</style>`:"",
  renderer.hasMentionDisplay?`<style data-breditor-mentions=""${nonce}>${staticMentionDisplayStyles}</style>`:"",
  renderer.hasTemplates?`<style data-breditor-templates=""${nonce}>${richTemplateStyles}</style>`:"",
  renderer.hasEmbedAlign?`<style data-breditor-embeds=""${nonce}>${staticEmbedAlignStyles}</style>`:"",
  renderer.hasTablePresentation?`<style data-breditor-table-presentation=""${nonce}>${richTablePresentationStyles}</style>`:"",
  renderer.hasImageLayout?`<style data-breditor-image-layout=""${nonce}>${renderer.imageLayoutStyles}</style>`:"",
 ].join(""):"";
 return {html:style+body,report:Object.freeze({skipped:Object.freeze(renderer.skipped),images:Object.freeze(renderer.images),hiddenTables:Object.freeze(renderer.hiddenTables),inactiveMerges:Object.freeze(renderer.inactiveMerges)})};
}

/** Rich V6 running content stored on the root replaces the host's `pageContent`, header and page numbers box by box. */
function printLayout(layout:RichPrintLayout,root:Element):RichPrintLayout{
 const p=root.properties,text=(name:string)=>typeof p[name]==="string"?p[name] as string:undefined;
 const stored:RichPageRunningContent=encodePageRunningIntent({header:text("page-header"),footer:text("page-footer"),...(p["page-first-different"]===true?{firstPageDifferent:true,firstHeader:text("page-first-header"),firstFooter:text("page-first-footer")}:{})});
 return hasPageRunningContent(stored)?{...layout,pageContent:stored}:layout;
}

// ---------------------------------------------------------------------------------------
// Shared mapping tables. Inline recipes are the standard inline V1 declarations used by the
// live editor (`createStandardRichInlinePresentationV1`), compiled by the same DOM-free
// `compileInlineFormatRecipes` so the outer-to-inner nesting is identical. Property domains
// mirror the Rust standard inline V1 catalog. A parity test compares both tables.

const K={strong:"breditor/strong",italic:"breditor-inline/italic",underline:"breditor-inline/underline",strike:"breditor-inline/strike",code:"breditor-inline/code",subscript:"breditor-inline/subscript",superscript:"breditor-inline/superscript",link:"breditor-inline/link",textColor:"breditor-inline/text-color",backgroundColor:"breditor-inline/background-color",textSize:"breditor-inline/text-size",fontFamily:"breditor-inline/font-family"} as const;
const P={href:"breditor-inline/href",newWindow:"breditor-inline/new-window",rgb24:"breditor-inline/rgb24",pixels:"breditor-inline/pixels",family:"breditor-inline/family"} as const;
const integerType=(minimum:number,maximum:number)=>({kind:"integer" as const,minimum,maximum});
/** @internal Standard inline V1 format catalog (Rust `standard_inline_v1.rs`). */
export const staticInlineCatalogV1:readonly BrowserProfileFormatDescriptor[]=Object.freeze([
 ...[K.strong,K.italic,K.underline,K.strike,K.code,K.subscript,K.superscript].map(kind=>({kind,revision:1,properties:[]})),
 {kind:K.link,revision:1,properties:[{name:P.href,presence:"required",valueType:{kind:"string",minimumUtf8Bytes:1,maximumUtf8Bytes:2048}},{name:P.newWindow,presence:"required",valueType:{kind:"boolean"}}]},
 {kind:K.textColor,revision:1,properties:[{name:P.rgb24,presence:"required",valueType:integerType(0,0xffffff)}]},
 {kind:K.backgroundColor,revision:1,properties:[{name:P.rgb24,presence:"required",valueType:integerType(0,0xffffff)}]},
 {kind:K.textSize,revision:1,properties:[{name:P.pixels,presence:"required",valueType:integerType(8,96)}]},
 {kind:K.fontFamily,revision:1,properties:[{name:P.family,presence:"required",valueType:integerType(1,4)}]},
] as BrowserProfileFormatDescriptor[]);
/** Rich V4 native text-language format (Rust `text_language.rs`). */
const LANGUAGE="breditor/text-language",LANGUAGE_TAG="breditor/language-tag";
/** Rich V6 explicit run direction (Rust `text_direction.rs`): 1 ltr, 2 rtl. */
const DIRECTION="breditor/text-direction",DIRECTION_PROPERTY="breditor/direction";
/** Rich V6 inline math (Rust `inline_math.rs`): shown as its LaTeX source text, like the live baseline. */
const INLINE_MATH="breditor/inline-math",INLINE_MATH_SOURCE="breditor/math-source";
/**
 * @internal Standard inline V1 catalog plus the rich V4 `breditor/text-language` format and the rich V6
 * `breditor/text-direction` format (older documents never carry it, so their output is unchanged).
 */
export const staticInlineCatalogV4:readonly BrowserProfileFormatDescriptor[]=Object.freeze([...staticInlineCatalogV1,
 {kind:LANGUAGE,revision:1,properties:[{name:LANGUAGE_TAG,presence:"required",valueType:{kind:"string",minimumUtf8Bytes:2,maximumUtf8Bytes:35}}]},
 {kind:DIRECTION,revision:1,properties:[{name:DIRECTION_PROPERTY,presence:"required",valueType:integerType(1,2)}]},
 {kind:INLINE_MATH,revision:1,properties:[{name:INLINE_MATH_SOURCE,presence:"required",valueType:{kind:"string",minimumUtf8Bytes:1,maximumUtf8Bytes:1024}}]},
] as BrowserProfileFormatDescriptor[]);
/**
 * @internal Rich V6 inline HTML comment on its anchor grapheme (Rust `html_comment_anchor.rs`). It has no recipe:
 * the anchor renders inside `<span class="breditor-html-comment-anchor">`, exactly like the live renderer.
 */
export const staticHtmlCommentAnchorFormatV6:BrowserProfileFormatDescriptor=Object.freeze({kind:richHtmlCommentAnchorFormat,revision:1,properties:Object.freeze([
 {name:richHtmlCommentIdProperty,presence:"required",valueType:{kind:"string",minimumUtf8Bytes:1,maximumUtf8Bytes:64}},
 {name:richHtmlCommentPlacementProperty,presence:"required",valueType:integerType(1,2)},
 {name:richHtmlCommentTextProperty,presence:"required",valueType:{kind:"string",minimumUtf8Bytes:0,maximumUtf8Bytes:4096}},
])} as BrowserProfileFormatDescriptor);
/** Rich V6 note chrome a host may relabel (`StaticRenderOptions.noteLabels`). */
export type StaticNoteLabel="notes"|"footnotes"|"endnotes"|"unreferenced"|"footnote"|"endnote"|"missing"|"back";
/** @internal Rich V6 note reference on its anchor grapheme (Rust `notes.rs`); rendered as a marker after its run, not a recipe. */
export const staticNoteReferenceFormatV6:BrowserProfileFormatDescriptor=Object.freeze({kind:richNoteReferenceFormat,revision:1,properties:Object.freeze([
 {name:richNoteIdProperty,presence:"required",valueType:{kind:"string",minimumUtf8Bytes:1,maximumUtf8Bytes:64}},
 {name:richNoteKindProperty,presence:"required",valueType:integerType(1,2)},
])} as BrowserProfileFormatDescriptor);
/** @internal Rich V6 General HTML inline element stack (Rust `html_inline.rs`); rendered by the stack, not a recipe. */
export const staticHtmlInlineFormatV6:BrowserProfileFormatDescriptor=Object.freeze({kind:richHtmlInlineFormat,revision:1,properties:Object.freeze([
 {name:richHtmlStackProperty,presence:"required",valueType:{kind:"string",minimumUtf8Bytes:1,maximumUtf8Bytes:2048}},
])} as BrowserProfileFormatDescriptor);
const free:readonly [string,InlineFormatRenderRecipe["element"]][]=[[K.strong,"strong"],[K.italic,"em"],[K.underline,"u"],[K.strike,"s"],[K.code,"code"],[K.subscript,"sub"],[K.superscript,"sup"]];
/** @internal Outer-to-inner recipes, identical to the live standard inline V1 presentation. */
export const staticInlineRecipesV1:readonly InlineFormatRenderRecipe[]=compileInlineFormatRecipes(staticInlineCatalogV1,createInlineFormatRenderManifest({recipes:[
 ...free.map(([formatKind,element])=>({formatKind,element})),
 {formatKind:K.link,element:"a",classes:["breditor-link"],before:Object.values(K).filter(kind=>kind!==K.link),attributes:{kind:"safeLinkV1",hrefProperty:P.href,openInNewWindowProperty:P.newWindow}},
 {formatKind:K.textColor,element:"span",classes:["breditor-inline-text-color"],attributes:{kind:"safeRgb24V1",propertyName:P.rgb24,channel:"text"}},
 {formatKind:K.backgroundColor,element:"span",classes:["breditor-inline-background-color"],attributes:{kind:"safeRgb24V1",propertyName:P.rgb24,channel:"background"}},
 {formatKind:K.textSize,element:"span",classes:["breditor-inline-text-size"],attributes:{kind:"safeTextSizeV1",propertyName:P.pixels}},
 {formatKind:K.fontFamily,element:"span",classes:["breditor-inline-font-family"],attributes:{kind:"safeIntegerTokenV1",propertyName:P.family,tokens:[{value:1,token:"system"},{value:2,token:"sans"},{value:3,token:"serif"},{value:4,token:"mono"}]}},
]}));
/**
 * @internal Outer-to-inner recipes used for output, identical to the live standard presentation
 * over a V4 catalog: V1 recipes plus `<span class="breditor-text-language" lang="…">`. A V1–V3
 * document never carries the language format, so its output is unchanged.
 */
export const staticInlineRecipesV4:readonly InlineFormatRenderRecipe[]=compileInlineFormatRecipes(staticInlineCatalogV4.filter(format=>format.kind!==INLINE_MATH),createInlineFormatRenderManifest({recipes:[
 ...free.map(([formatKind,element])=>({formatKind,element})),
 {formatKind:K.link,element:"a",classes:["breditor-link"],before:[...Object.values(K).filter(kind=>kind!==K.link),LANGUAGE,DIRECTION],attributes:{kind:"safeLinkV1",hrefProperty:P.href,openInNewWindowProperty:P.newWindow}},
 {formatKind:K.textColor,element:"span",classes:["breditor-inline-text-color"],attributes:{kind:"safeRgb24V1",propertyName:P.rgb24,channel:"text"}},
 {formatKind:K.backgroundColor,element:"span",classes:["breditor-inline-background-color"],attributes:{kind:"safeRgb24V1",propertyName:P.rgb24,channel:"background"}},
 {formatKind:K.textSize,element:"span",classes:["breditor-inline-text-size"],attributes:{kind:"safeTextSizeV1",propertyName:P.pixels}},
 {formatKind:K.fontFamily,element:"span",classes:["breditor-inline-font-family"],attributes:{kind:"safeIntegerTokenV1",propertyName:P.family,tokens:[{value:1,token:"system"},{value:2,token:"sans"},{value:3,token:"serif"},{value:4,token:"mono"}]}},
 {formatKind:LANGUAGE,element:"span",classes:["breditor-text-language"],attributes:{kind:"safeLanguageTagV1",propertyName:LANGUAGE_TAG}},
 {formatKind:DIRECTION,element:"span",classes:["breditor-text-direction"],after:[LANGUAGE],attributes:{kind:"safeTextDirectionV1",propertyName:DIRECTION_PROPERTY}},
]}));
/**
 * @internal Rich V4 `breditor/mention` declaration (Rust `mention.rs`). It has no inline
 * recipe: a mention renders as one structural chip `<span class="breditor-mention" data-mention-kind
 * data-mention-id>@label</span>` grouping its styled pieces, exactly like the live renderer.
 */
export const staticMentionFormatV4:BrowserProfileFormatDescriptor=Object.freeze({kind:richMentionFormat,revision:1,properties:Object.freeze([
 {name:richMentionIdProperty,presence:"required",valueType:{kind:"string",minimumUtf8Bytes:1,maximumUtf8Bytes:128}},
 {name:richMentionKindProperty,presence:"required",valueType:{kind:"string",minimumUtf8Bytes:3,maximumUtf8Bytes:4}},
 {name:richMentionLabelProperty,presence:"required",valueType:{kind:"string",minimumUtf8Bytes:1,maximumUtf8Bytes:256}},
])} as BrowserProfileFormatDescriptor);
/**
 * @internal Rich V6 `breditor/mention` revision 2 (Rust `mention_format_v6`): an open kind token and a
 * stored prefix; the chip text is prefix + label and the chip adds `data-mention-prefix`.
 */
export const staticMentionFormatV6:BrowserProfileFormatDescriptor=Object.freeze({kind:richMentionFormat,revision:2,properties:Object.freeze([
 {name:richMentionIdProperty,presence:"required",valueType:{kind:"string",minimumUtf8Bytes:1,maximumUtf8Bytes:128}},
 {name:richMentionKindProperty,presence:"required",valueType:{kind:"string",minimumUtf8Bytes:1,maximumUtf8Bytes:32}},
 {name:richMentionLabelProperty,presence:"required",valueType:{kind:"string",minimumUtf8Bytes:1,maximumUtf8Bytes:256}},
 {name:richMentionPrefixProperty,presence:"required",valueType:{kind:"string",minimumUtf8Bytes:1,maximumUtf8Bytes:16}},
])} as BrowserProfileFormatDescriptor);
/**
 * @internal The opt-in ruby V1 extension format (`breditor-ruby/ruby`, docs/RUBY_ANNOTATIONS.md). It has
 * no recipe: each group of equal annotations renders as `<ruby class="breditor-ruby" data-rich-ruby="">base
 * <rp>(</rp><rt>annotation</rt><rp>)</rp></ruby>`. An annotation outside the authoring policy renders as plain base.
 */
export const staticRubyFormatV1:BrowserProfileFormatDescriptor=Object.freeze({kind:richRubyFormat,revision:1,properties:Object.freeze([
 {name:richRubyAnnotationProperty,presence:"required",valueType:{kind:"string",minimumUtf8Bytes:1,maximumUtf8Bytes:richRubyAnnotationMaxBytes}},
])} as BrowserProfileFormatDescriptor);
/**
 * @internal The opt-in footnote V1 extension format (`breditor-footnote/footnote`, docs/FOOTNOTES.md). It has
 * no recipe: each reference renders its anchor, then a numbered `<sup><a>` marker, and the notes list follows
 * the document. A literal outside the authoring policy renders as plain anchor text.
 */
export const staticFootnoteFormatV1:BrowserProfileFormatDescriptor=Object.freeze({kind:richFootnoteFormat,revision:1,properties:Object.freeze([
 {name:richFootnoteIdProperty,presence:"required",valueType:{kind:"string",minimumUtf8Bytes:1,maximumUtf8Bytes:richFootnoteIdMaxBytes}},
 {name:richFootnoteTextProperty,presence:"required",valueType:{kind:"string",minimumUtf8Bytes:1,maximumUtf8Bytes:richFootnoteTextMaxBytes}},
])} as BrowserProfileFormatDescriptor);
const catalogByKind=new Map([...staticInlineCatalogV4,staticHtmlCommentAnchorFormatV6,staticHtmlInlineFormatV6,staticNoteReferenceFormatV6,staticMentionFormatV4,staticRubyFormatV1,staticFootnoteFormatV1].map(format=>[format.kind,format]));
const linkPolicy=staticInlineRecipesV1.find(recipe=>recipe.formatKind===K.link)!.attributes!;

/** Block layout codes, identical to `applyBlockLayout` and Rust `block_layout.rs`. */
const alignments=["start","center","end","justify","left","right"] as const;
const directions=["ltr","rtl","auto"] as const;

/** Ordered-list marker types of rich V4, identical to `applyListNumbering` and Rust `list_numbering.rs`. */
const listTypes=["1","a","A","i","I"] as const;
/** Rich V6 stored bullet markers by native code 1–3. */
const bulletTypes=["disc","circle","square"] as const;

/** Rich child grammar: the union of rich languages V1–V3 plus the V4 list numbering,
 * image-link properties, collapsible sections (`breditor/details`, Rust `details.rs`), table
 * captions (one trailing `breditor/paragraph` after a table's rows, Rust `table_caption.rs`) and
 * page breaks (`breditor/page-break`, document root only, Rust `page_break.rs`). */
// Rich V6 slice 16: a block HTML comment is admitted wherever a horizontal rule is.
// Rich V6 slice 17: a General HTML block is admitted wherever a quote is.
const flowKinds=["template-slot","paragraph","heading","bullet-list","ordered-list","image","blockquote","html-block","code-block","horizontal-rule","html-comment","task-list","details","embed","custom-block"].map(local=>`breditor/${local}`);
/** Rich V6 slice 12 embed fields (Rust `embed.rs`); values are checked by the shared embed law. */
const embedProperties=["embed-kind","title","provider","provider-media","provider-id","start","privacy","asset-id","asset-generation","poster-asset-id","poster-asset-generation","captions-asset-id","captions-asset-generation","captions-language","url","width","height","source","align","style"];
/** V4: at most this many sections on any root-to-leaf path (Rust `RICH_DETAILS_MAX_DEPTH`). */
const MAX_DETAILS_DEPTH=8;
const flowWithTables=[...flowKinds,"breditor/table"];
interface Grammar {readonly children:readonly string[]|"text"|"none";readonly minimum:number;readonly maximum?:number;readonly required:readonly string[];readonly optional?:readonly string[];readonly firstTextBlock?:boolean}
const layout=["block-align","block-direction","block-indent","line-height-percent"];
const grammar:Readonly<Record<string,Grammar>>={
 // Rich V6 slice 10: the root's running page content (printed through the @page margin boxes).
 "breditor/document":{children:["breditor/document-title",...flowWithTables,"breditor/page-break","breditor/table-of-contents",richNotesKind,richWhiteboardKind],minimum:1,required:["document-id"],optional:["page-header","page-footer","page-first-different","page-first-header","page-first-footer"]},
 // Rich V6 slice 21: a board at the root and in quotes, sections and General HTML blocks; its objects follow the
 // shared whiteboard law (checked whole when the board renders).
 [richWhiteboardKind]:{children:[richWhiteboardObjectKind],minimum:0,maximum:2000,required:["block-id","title","board-height"]},
 [richWhiteboardObjectKind]:{children:"text",minimum:0,required:["block-id","object-id","object-kind","z"],optional:["color","geometry","shape","arrow-start","arrow-end","arrow-head","line","path","stroke-width","label"]},
 /** Rich V6: at most one plain-text title, only as the root's first child (Rust `document_title.rs`). */
 "breditor/document-title":{children:"text",minimum:0,required:["block-id"]},
 // Rich V6 slice 17: every carrier admits an optional canonical General HTML attribute list (`html-attributes`).
 "breditor/paragraph":{children:"text",minimum:0,required:["block-id"],optional:[...layout,"bookmark","html-attributes"]},
 "breditor/heading":{children:"text",minimum:0,required:["block-id","level"],optional:[...layout,"bookmark","html-attributes"]},
 "breditor/code-block":{children:"text",minimum:0,required:["block-id"],optional:["language",...layout,"bookmark","html-attributes"]},
 "breditor/bullet-list":{children:["breditor/list-item"],minimum:1,required:["block-id"],optional:["bullet-style","html-attributes"]},
 "breditor/ordered-list":{children:["breditor/list-item"],minimum:1,required:["block-id","start"],optional:["list-style","list-reversed","list-legal","html-attributes"]},
 "breditor/list-item":{children:flowWithTables,minimum:1,required:["block-id"],optional:["list-item-value","html-attributes"],firstTextBlock:true},
 "breditor/task-list":{children:["breditor/task-item"],minimum:1,required:["block-id"],optional:["html-attributes"]},
 "breditor/task-item":{children:flowWithTables,minimum:1,required:["block-id","checked"],optional:["html-attributes"],firstTextBlock:true},
 "breditor/blockquote":{children:[...flowWithTables,richWhiteboardKind],minimum:1,required:["block-id"]},
 [richTemplateSlotKind]:{children:[...flowWithTables,richWhiteboardKind],minimum:1,required:["block-id","slot-name","slot-label"],optional:["slot-required"]},
 "breditor/html-block":{children:[...flowWithTables,richWhiteboardKind],minimum:1,required:["block-id","html-name"],optional:["html-attributes"]},
 "breditor/horizontal-rule":{children:"none",minimum:0,maximum:0,required:["block-id"]},
 "breditor/page-break":{children:"none",minimum:0,maximum:0,required:["block-id"]},
 "breditor/html-comment":{children:"none",minimum:0,maximum:0,required:["block-id","comment-text"]},
 // Rich V6 slice 18: one trailing notes container of note bodies (a quote's flow without tables).
 [richNotesKind]:{children:[richNoteKind],minimum:0,required:["block-id"]},
 [richNoteKind]:{children:flowKinds,minimum:1,required:["block-id","note-id","note-kind"]},
 // Rich V6 slice 12: an atomic embed wherever a horizontal rule is.
 "breditor/embed":{children:"none",minimum:0,maximum:0,required:["block-id","embed-kind"],optional:embedProperties.slice(1)},
 // Rich V6 slice 15: an atomic custom block of any kind wherever an embed is; values follow the opaque law.
 "breditor/custom-block":{children:"none",minimum:0,maximum:0,required:["block-id","custom-kind","custom-revision","custom-attributes"],optional:["custom-fallback"]},
 // Rich V6 slice 11: a root-only atomic contents block with an optional `max-level` 1–6.
 "breditor/table-of-contents":{children:"none",minimum:0,maximum:0,required:["block-id"],optional:["max-level"]},
 "breditor/details":{children:["breditor/details-summary",...flowWithTables,richWhiteboardKind],minimum:2,required:["block-id"],optional:["details-open"]},
 "breditor/details-summary":{children:"text",minimum:0,required:["block-id"]},
 "breditor/image":{children:["breditor/paragraph"],minimum:0,maximum:1,required:["block-id","image-id","alt-text","decorative"],optional:["asset-id","asset-generation","image-src","width","height","image-href","image-link-new-window","image-layout","html-attributes"]},
 "breditor/table":{children:["breditor/table-row","breditor/paragraph"],minimum:0,maximum:257,required:["block-id","table-id","columns","merges","retracted-merges"],optional:["caption-side","table-border","table-background","table-width","table-role","html-attributes"]},
 "breditor/table-row":{children:["breditor/table-cell"],minimum:0,maximum:128,required:["block-id","row-id"]},
 "breditor/table-cell":{children:flowWithTables,minimum:1,required:["block-id","column-id","header"],optional:["cell-vertical-align","cell-fill","cell-padding","html-attributes"]},
};
/** The start tag a rendered carrier's stored attributes merge into (headings and HTML blocks are computed). */
const carrierTags:Readonly<Record<string,string>>={"breditor/paragraph":"p","breditor/code-block":"pre","breditor/bullet-list":"ul","breditor/task-list":"ul","breditor/ordered-list":"ol",
 "breditor/list-item":"li","breditor/task-item":"li","breditor/table":"table","breditor/image":"img"};
/** The HTML element a carrier's General HTML attribute list is checked against (Rust `carrier_element`). */
function carrierElement(type:string,properties:Readonly<Record<string,unknown>>):string|undefined {
 switch(type){
  case "breditor/paragraph":case "breditor/heading":case "breditor/code-block":return "p";
  case "breditor/list-item":case "breditor/task-item":return "li";
  case "breditor/bullet-list":case "breditor/task-list":return "ul";
  case "breditor/ordered-list":return "ol";
  case "breditor/table":return "table";
  case "breditor/table-cell":return "td";
  case "breditor/image":return "img";
  case richHtmlBlockKind:return typeof properties["html-name"]==="string"?properties["html-name"]:undefined;
  default:return undefined;
 }
}

// ---------------------------------------------------------------------------------------
// Admitted tree. Validation copies everything into this closed shape before any output.

interface Text {readonly kind:"text";readonly text:string;readonly formats:readonly {readonly type:string;readonly properties:Readonly<Record<string,unknown>>}[]}
interface Element {readonly kind:"element";readonly type:string;readonly properties:Readonly<Record<string,unknown>>;readonly children:readonly Node[];readonly path:string}
type Node=Text|Element;
interface Column {readonly id:string;readonly width:number}
interface Cell {readonly table:string;readonly row:string;readonly column:string}
interface Resolved {readonly base:Cell;readonly master:Cell;rowSpan:number;columnSpan:number;sources:Cell[]}

const identity=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const codeLanguage=/^[A-Za-z0-9][A-Za-z0-9+_.#-]{0,63}$/;
const fingerprint=/^sha256:[0-9a-f]{64}$/;
const canonicalU64=/^(0|[1-9][0-9]{0,19})$/;
const loneSurrogate=/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const encoder=new TextEncoder();
const U64_MAX=(1n<<64n)-1n;
const MAX_ORDINAL=2_147_483_647;
const maxContentsEntries=512;
const maxContentsLabelUnits=512;
const contentsPrefix=/^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

interface ContentsHeading {
 readonly id:string;
 readonly level:number;
 readonly label:string;
}

function contentsOptions(value:StaticRenderOptions["tableOfContents"]):Readonly<StaticTableOfContentsOptions>|undefined {
 if(value===undefined||value===false)return undefined;
 if(value===true)return {};
 if(typeof value!=="object"||value===null||Array.isArray(value))throw new TypeError("tableOfContents must be a Boolean or contents options");
 const {label,idPrefix}=value;
 if(label!==undefined&&(typeof label!=="string"||!label.trim()||label.length>256||loneSurrogate.test(label)||/[\u0000-\u001F\u007F]/.test(label)))throw new TypeError("Contents label must be nonempty text of at most 256 characters");
 if(idPrefix!==undefined&&(typeof idPrefix!=="string"||!contentsPrefix.test(idPrefix)))throw new TypeError("Contents idPrefix must be a letter followed by at most 63 letters, digits, underscores, or hyphens");
 return {...(label===undefined?{}:{label}),...(idPrefix===undefined?{}:{idPrefix})};
}

function headingLabel(node:Element):string {
 let label="";
 for(const child of node.children){
  if(child.kind!=="text")continue;
  const chunk=label.length===0?child.text.trimStart():child.text;
  label+=chunk.slice(0,maxContentsLabelUnits+1-label.length);
  if(label.length>maxContentsLabelUnits)break;
 }
 const truncated=label.length>maxContentsLabelUnits;
 label=label.slice(0,maxContentsLabelUnits).replace(/[\uD800-\uDBFF]$/,"").trim();
 return label+(truncated?"…":"")||"Untitled heading";
}

function contentsList(branches:readonly HeadingBranch<ContentsHeading>[]):string {
 return `<ol>${branches.map(({heading,children})=>
  `<li><a href="#${escapeHtmlAttribute(heading.id)}">${escapeHtmlText(heading.label)}</a>${children.length?contentsList(children):""}</li>`
 ).join("")}</ol>`;
}

const isRecord=(value:unknown):value is Record<string,unknown>=>typeof value==="object"&&value!==null&&!Array.isArray(value);
const own=(value:Record<string,unknown>,key:string):unknown=>Object.hasOwn(value,key)?value[key]:undefined;
const utf8Length=(value:string):number=>encoder.encode(value).length;
const clamp=(value:number|undefined,fallback:number,maximum:number):number=>value===undefined?fallback:Number.isSafeInteger(value)&&value>0?Math.min(value,maximum):fallback;

const htmlTextEscapes={"&":"&amp;","<":"&lt;",">":"&gt;","\r":"&#13;"} as const;
/** Escape text content and preserve carriage returns through the HTML parser. */
export function escapeHtmlText(value:string):string {
 return value.replace(/[&<>\r]/g,character=>htmlTextEscapes[character as keyof typeof htmlTextEscapes]);
}
/** Escape a double-quoted attribute value. */
export function escapeHtmlAttribute(value:string):string {return value.replace(/[&<>"']/g,c=>c==="&"?"&amp;":c==="<"?"&lt;":c===">"?"&gt;":c==='"'?"&quot;":"&#39;");}

const imageMimes=/^data:image\/(png|jpeg|gif|webp|avif);base64,[A-Za-z0-9+/]+={0,2}$/;
const MAX_DATA_URL_BYTES=8*1024*1024;
const rootRelative=/^\/(?![/\\])[A-Za-z0-9\-._~!$&'()*+,;=:@%/]*(\?[A-Za-z0-9\-._~!$&'()*+,;=:@%/?]*)?(#[A-Za-z0-9\-._~!$&'()*+,;=:@%/?]*)?$/;
/**
 * Static image URL policy. Absolute URLs pass the shared `safeLinkV1` canonicalizer
 * (http/https only, no credentials, no whitespace/controls/backslashes, ≤2048 bytes).
 * Root-relative paths use a closed RFC 3986 character set. `data:` is admitted only for
 * bounded base64 raster images; `javascript:`, `vbscript:`, SVG and every other scheme fail.
 */
export function staticImageUrl(value:unknown):string|undefined {
 if(typeof value!=="string"||value.length===0)return undefined;
 if(value.startsWith("data:"))return value.length<=MAX_DATA_URL_BYTES&&imageMimes.test(value)?value:undefined;
 if(value.startsWith("/"))return value.length<=2048&&rootRelative.test(value)?value:undefined;
 return safeHref(value);
}
/** Canonical href through the live editor's link policy, or undefined. */
export function staticSafeHref(value:unknown):string|undefined {return typeof value==="string"?safeHref(value):undefined;}
function safeHref(value:string):string|undefined {
 const attributes=resolveInlineFormatRenderAttributes(linkPolicy,[{name:P.href,value},{name:P.newWindow,value:false}]);
 return attributes[0]?.name==="href"?attributes[0].value:undefined;
}

const noteLabelDefaults:Readonly<Record<StaticNoteLabel,string>>=Object.freeze({notes:richUiStringsEn.notesLabel,footnotes:richUiStringsEn.notesFootnotes,endnotes:richUiStringsEn.notesEndnotes,unreferenced:richUiStringsEn.notesUnreferenced,
 footnote:richUiStringsEn.noteFootnoteLabel,endnote:richUiStringsEn.noteEndnoteLabel,missing:richUiStringsEn.noteMissingLabel,back:richUiStringsEn.noteBackLabel});
/** The export's note anchors (Rust `export/notes.rs`): `fn-note-N`, `fn-endnote-N`, `fnref-…-N[-k]`. */
const staticNoteAnchor=(kind:number,n:number)=>`fn-${kind===2?"endnote":"note"}-${n}`;
const staticReferenceAnchor=(kind:number,n:number,k:number)=>`fnref-${kind===2?"endnote":"note"}-${n}${k===1?"":`-${k}`}`;
interface StaticNoteReference {readonly id:string;readonly kind:number}
const noteReferenceIn=(run:Text):StaticNoteReference|undefined=>{
 const literal=run.formats.find(format=>format.type===richNoteReferenceFormat);
 return literal?{id:String(literal.properties[richNoteIdProperty]),kind:Number(literal.properties[richNoteKindProperty])}:undefined;
};
const sameNoteReference=(a:StaticNoteReference|undefined,b:StaticNoteReference|undefined)=>a?.id===b?.id&&a?.kind===b?.kind;
function hasNoteReference(node:Element):boolean{return node.children.some(child=>child.kind==="text"?noteReferenceIn(child)!==undefined:hasNoteReference(child));}
/** Derived note numbering (Rust `RichNotes`): each kind counts its stored notes in first-reference order. */
interface StaticNoteNumbering {readonly numbers:Map<string,number>;readonly kinds:Map<string,number>;readonly counts:Map<string,number>;readonly seen:Map<string,number>;readonly footnotes:Element[];readonly endnotes:Element[];readonly unreferenced:Element[]}
function staticNoteNumbering(root:Element):StaticNoteNumbering{
 const container=root.children.find((child):child is Element=>child.kind==="element"&&child.type===richNotesKind);
 const stored=new Map<string,Element>();
 for(const note of container?.children??[])if(note.kind==="element")stored.set(String(note.properties["note-id"]),note);
 // References in document order: the main flow, then note bodies in container order; adjacent runs of one literal are one.
 const references:StaticNoteReference[]=[];
 const walk=(node:Element):void=>{
  let previous:StaticNoteReference|undefined;
  for(const child of node.children){
   if(child.kind==="text"){const reference=noteReferenceIn(child);if(reference&&!sameNoteReference(previous,reference))references.push(reference);previous=reference;}
   else{previous=undefined;if(child.type!==richNotesKind)walk(child);}
  }
 };
 walk(root);for(const note of stored.values())walk(note);
 const numbers=new Map<string,number>(),kinds=new Map<string,number>(),counts=new Map<string,number>(),ordered:[Element[],Element[]]=[[],[]];
 for(const reference of references){
  const note=stored.get(reference.id);if(!note)continue;
  counts.set(reference.id,(counts.get(reference.id)??0)+1);
  if(numbers.has(reference.id))continue;
  const kind=Number(note.properties["note-kind"]),list=ordered[kind-1]!;list.push(note);numbers.set(reference.id,list.length);kinds.set(reference.id,kind);
 }
 return {numbers,kinds,counts,seen:new Map(),footnotes:ordered[0],endnotes:ordered[1],unreferenced:[...stored.values()].filter(note=>!numbers.has(String(note.properties["note-id"])))};
}

class Renderer {
 readonly skipped:{kind:"node"|"format";type:string;path:string}[]=[];
 readonly images:{image:string;state:StaticImageState}[]=[];
 readonly hiddenTables:string[]=[];
 readonly inactiveMerges:{table:string;merge:string;reason:StaticMergeConflictReason}[]=[];
 readonly #skip:boolean;readonly #ids:boolean;readonly #resolve:StaticRenderOptions["resolveAsset"];
 readonly #renditions:StaticRenderOptions["imageRenditions"];
 readonly #references:RichCheckedImageReferencePolicy|undefined;
 readonly #maxBytes:number;readonly #maxDepth:number;readonly #maxNodes:number;readonly #pageBreak:string;readonly #tableOfContents:{readonly label:string;readonly empty:string};readonly #taskFallback:string;
 /** Opt-in footnotes: labels and the notes collected in output (document) order. */
 readonly #footnoteLabels:{readonly notes:string;readonly reference:string;readonly back:string};readonly #notes:string[]=[];
 /** Rich V6 notes: chrome labels, and the numbering derived from the admitted tree before output. */
 readonly #noteLabels:Readonly<Record<StaticNoteLabel,string>>;
 #richNotes:StaticNoteNumbering|undefined;
 /** Validated print layout, or undefined when print mode is off. */
 readonly print:RichPrintLayout|undefined;
 #nodes=0;#textBytes=0;#detailsDepth=0;#tableDepth=0;
 /** V4 bookmark names seen during admission (unique per document). */
 readonly #bookmarks=new Set<string>();
 /** V6 inline anchor names seen during admission, and those whose first stretch was rendered. */
 readonly #anchors=new Set<string>();
 readonly #slotNames=new Set<string>();
 #insideSlot=false;
 #hasTemplates=false;
 get hasTemplates():boolean{return this.#hasTemplates;}
 readonly #anchored=new Set<string>();
 readonly #linkPolicy:1|2;readonly #legal:boolean;#markers:ReadonlyMap<Element,string>=new Map();
 readonly #contentsOptions:Readonly<StaticTableOfContentsOptions>|undefined;
 readonly #contentsHeadings=new Map<string,ContentsHeading>();
 #contentsScope:string|undefined;
 readonly #codeBudget:CodeSyntaxBudget|undefined;
 #hasCodeColors=false;
 get hasCodeColors():boolean{return this.#hasCodeColors;}
 readonly #mentionPresentation:RichMentionRenderer|undefined;
 #hasMentionDisplay=false;
 readonly #mentionStyles:boolean;
 get hasMentionDisplay():boolean{return this.#hasMentionDisplay;}
 #hasEmbedAlign=false;readonly #embedStyles:ReadonlySet<string>;readonly #equationNumbers:boolean;#equations=0;
 get hasEmbedAlign():boolean{return this.#hasEmbedAlign;}
 constructor(options:StaticRenderOptions,styles=true){
  this.#mentionStyles=styles;
  if(typeof options!=="object"||options===null||Array.isArray(options))throw new TypeError("Static render options must be an object");
  if(options.unknown!==undefined&&options.unknown!=="error"&&options.unknown!=="skip")throw new TypeError("unknown must be \"error\" or \"skip\"");
  if(options.resolveAsset!==undefined&&typeof options.resolveAsset!=="function")throw new TypeError("resolveAsset must be a function");
  this.#skip=options.unknown==="skip";this.#ids=options.blockIds!==false;this.#resolve=options.resolveAsset;
  this.#renditions=options.imageRenditions;
  const breakpoint=options.imageLayoutBreakpoint;
  if(breakpoint!==undefined&&(typeof breakpoint!=="number"||!Number.isInteger(breakpoint)||breakpoint<0||breakpoint>10000))throw new TypeError("imageLayoutBreakpoint must be an integer from 0 to 10000 CSS pixels");
  this.imageLayoutStyles=richImageLayoutStylesFor(breakpoint);
  this.#references=resolveRichImageReferencePolicy(options.imageReferencePolicy);
  const embedStyles=options.embedStyles;
  if(embedStyles!==undefined&&(!Array.isArray(embedStyles)||embedStyles.length>32||!embedStyles.every(embedStyleTokenAdmitted)||new Set(embedStyles).size!==embedStyles.length))throw new TypeError("embedStyles must be up to 32 unique style tokens");
  this.#embedStyles=new Set(embedStyles??[]);
  if(options.equationNumbers!==undefined&&typeof options.equationNumbers!=="boolean")throw new TypeError("equationNumbers must be a boolean");
  this.#equationNumbers=options.equationNumbers===true;
  if(options.linkPolicyVersion!==undefined&&options.linkPolicyVersion!==1&&options.linkPolicyVersion!==2)throw new TypeError("linkPolicyVersion must be 1 or 2");
  this.#linkPolicy=options.linkPolicyVersion??1;
  const label=options.pageBreakLabel??richUiStringsEn.pageBreakLabel;
  if(typeof label!=="string"||!label.trim()||label.length>512||/[\u0000-\u001F\u007F]/.test(label))throw new TypeError("pageBreakLabel must be a nonempty string of at most 512 characters without control characters");
  this.#pageBreak=label;
  const contentsLabel=(value:unknown,fallback:string,name:string):string=>{const text=value??fallback;if(typeof text!=="string"||!text.trim()||text.length>512||/[\u0000-\u001F\u007F]/.test(text))throw new TypeError(`${name} must be a nonempty string of at most 512 characters without control characters`);return text;};
  this.#tableOfContents={label:contentsLabel(options.tableOfContentsLabel,richUiStringsEn.tableOfContentsLabel,"tableOfContentsLabel"),empty:contentsLabel(options.tableOfContentsEmptyLabel,richUiStringsEn.tableOfContentsEmpty,"tableOfContentsEmptyLabel")};
  const fallback=options.taskCheckFallbackLabel??richUiStringsEn.taskCheckFallbackLabel;
  if(typeof fallback!=="string"||!fallback.trim()||fallback.length>512||/[\u0000-\u001F\u007F]/.test(fallback))throw new TypeError("taskCheckFallbackLabel must be a nonempty string of at most 512 characters without control characters");
  this.#taskFallback=fallback;
  const labels=options.footnoteLabels??{};
  if(typeof labels!=="object"||labels===null||Array.isArray(labels)||Object.keys(labels).some(key=>!["notes","reference","back"].includes(key)))throw new TypeError("footnoteLabels must be an object with notes, reference and back");
  const label_=(value:unknown,fallback:string,name:string)=>{const text=value??fallback;if(typeof text!=="string"||!text.trim()||text.length>512||/[\u0000-\u001F\u007F]/.test(text))throw new TypeError(`footnoteLabels.${name} must be a nonempty string of at most 512 characters without control characters`);return text;};
  const noteLabels=options.noteLabels??{};
  if(typeof noteLabels!=="object"||noteLabels===null||Array.isArray(noteLabels)||Object.keys(noteLabels).some(key=>!(key in noteLabelDefaults)))throw new TypeError(`noteLabels must be an object with ${Object.keys(noteLabelDefaults).join(", ")}`);
  this.#noteLabels=Object.freeze(Object.fromEntries(Object.entries(noteLabelDefaults).map(([key,fallback])=>[key,label_((noteLabels as Record<string,unknown>)[key],fallback,key)])) as Record<StaticNoteLabel,string>);
  this.#footnoteLabels=Object.freeze({notes:label_(labels.notes,richUiStringsEn.footnotesLabel,"notes"),reference:label_(labels.reference,richUiStringsEn.footnoteReferenceLabel,"reference"),back:label_(labels.back,richUiStringsEn.footnoteBackLabel,"back")});
  if(options.legalListNumbering!==undefined&&typeof options.legalListNumbering!=="boolean")throw new TypeError("legalListNumbering must be a Boolean");
  this.#legal=options.legalListNumbering===true;
  this.#contentsOptions=contentsOptions(options.tableOfContents);
  if(options.codeHighlighting!==undefined&&typeof options.codeHighlighting!=="boolean")throw new TypeError("codeHighlighting must be a Boolean");
  this.#codeBudget=options.codeHighlighting?new CodeSyntaxBudget():undefined;
  this.#mentionPresentation=requireRichMentionRenderer(options.mentionPresentation);
  if(options.print!==undefined&&typeof options.print!=="boolean"&&(typeof options.print!=="object"||options.print===null))throw new TypeError("print must be a Boolean or print options");
  this.print=options.print===undefined||options.print===false?undefined:resolveRichPrintLayout(options.print===true?{}:options.print);
  const limits=options.limits??{};
  this.#maxBytes=clamp(limits.maxInputBytes,16*1024*1024,64*1024*1024);
  this.#maxDepth=clamp(limits.maxDepth,128,512);
  this.#maxNodes=clamp(limits.maxNodes,250_000,2_000_000);
 }
 #fail(code:string,message:string,path:string):never {throw new StaticDocumentError(code,message,path);}

 // ---- admission ------------------------------------------------------------------
 admit(input:unknown):Element {
  let value=input;
  if(typeof input==="string"){
   if(input.length>this.#maxBytes||utf8Length(input)>this.#maxBytes)this.#fail("limit","Document JSON exceeds its byte limit","$");
   try{value=JSON.parse(input) as unknown;}catch{this.#fail("json","Document is not valid JSON","$");}
  }
  if(!isRecord(value))this.#fail("shape","Document must be a JSON object","$");
  let root:unknown=value;
  if(own(value,"kind")===undefined){
   const keys=Object.keys(value);
   if(own(value,"format")!=="breditor/document")this.#fail("format","Unsupported document format","$.format");
   const version=own(value,"formatVersion");
   if(version!==1&&version!==2)this.#fail("format","Unsupported document format version","$.formatVersion");
   const allowed=version===2?["format","formatVersion","schema","schemaFingerprint","root"]:["format","formatVersion","schema","root"];
   if(keys.some(key=>!allowed.includes(key))||allowed.some(key=>!Object.hasOwn(value as object,key)))this.#fail("shape","Document envelope has missing or unexpected fields","$");
   const schema=own(value,"schema");
   if(!isRecord(schema)||Object.keys(schema).length!==2||typeof own(schema,"name")!=="string"||!Number.isSafeInteger(own(schema,"version")))this.#fail("shape","Invalid schema binding","$.schema");
   if(version===2&&(typeof own(value,"schemaFingerprint")!=="string"||!fingerprint.test(own(value,"schemaFingerprint") as string)))this.#fail("shape","Invalid schema fingerprint","$.schemaFingerprint");
   root=own(value,"root");
  }
  const element=this.#node(root,"root",0);
  if(!element||element.kind!=="element"||element.type!=="breditor/document")this.#fail("shape","Root must be a breditor/document element","root");
  return element;
 }
 #node(value:unknown,path:string,depth:number,parent?:string):Node|undefined {
  if(++this.#nodes>this.#maxNodes)this.#fail("limit","Document exceeds its node limit",path);
  if(depth>this.#maxDepth)this.#fail("limit","Document exceeds its depth limit",path);
  if(!isRecord(value))this.#fail("shape","Node must be an object",path);
  const kind=own(value,"kind");
  if(kind==="text")return this.#text(value,path,parent);
  if(kind!=="element")this.#fail("shape","Node kind must be element or text",path);
  const keys=Object.keys(value);
  if(keys.length<4||keys.length>5||keys.some(key=>!["kind","type","entityId","properties","children"].includes(key)))this.#fail("shape","Element has missing or unexpected fields",path);
  const type=own(value,"type"),properties=own(value,"properties"),children=own(value,"children");
  if(typeof type!=="string"||type.length>256)this.#fail("shape","Element type must be a bounded string",path);
  const rule=grammar[type];
  if(!rule){
   if(this.#skip){this.skipped.push({kind:"node",type,path});return undefined;}
   this.#fail("unknown-node",`Unknown node type ${JSON.stringify(type.slice(0,64))}`,path);
  }
  if(Object.hasOwn(value,"entityId")&&own(value,"entityId")!==null)this.#fail("shape","Rich elements do not carry entity identities",path);
  if(!isRecord(properties)||!Array.isArray(children))this.#fail("shape","Element properties must be an object and children an array",path);
  const props=this.#properties(type,rule,properties,`${path}.properties`);
  const raw=children as unknown[];
  if(raw.length<rule.minimum||(rule.maximum!==undefined&&raw.length>rule.maximum))this.#fail("grammar","Child count is outside the rich grammar",path);
  // The 257th table child can only be a V4 caption: the row ceiling stays 256.
  if(type==="breditor/table"&&raw.length>256&&!(isRecord(raw[256])&&own(raw[256],"type")==="breditor/paragraph"))this.#fail("grammar","Child count is outside the rich grammar",path);
  const admitted:Node[]=[],section=type==="breditor/details";
  const slot=type===richTemplateSlotKind;
  if(slot){
   const name=String(props["slot-name"]);
   if(this.#insideSlot||this.#slotNames.has(name))this.#fail("grammar","Template slots have unique names and cannot nest",path);
   this.#slotNames.add(name);
   this.#insideSlot=true;
  }
  if(section&&++this.#detailsDepth>MAX_DETAILS_DEPTH)this.#fail("grammar","Collapsible sections exceed the nesting bound",path);
  // Rich V6 slice 5 (Rust `layout_table.rs`): a table may sit inside one table's cell, no deeper.
  const tabular=type==="breditor/table";
  if(tabular&&++this.#tableDepth>richTableNestingLimit)this.#fail("grammar","Tables exceed the nesting bound",path);
  for(let index=0;index<raw.length;index++){
   const childPath=`${path}.children[${index}]`,child=this.#node(raw[index],childPath,depth+1,type);
   if(!child)continue;
   if(child.kind==="text"){if(rule.children!=="text")this.#fail("grammar","Text is not allowed here",childPath);}
   else if(rule.children==="text"||rule.children==="none"||!rule.children.includes(child.type))this.#fail("grammar",`${child.type} is not allowed inside ${type}`,childPath);
   if(child.kind==="element"&&(child.type==="breditor/details-summary")!==(section&&index===0))this.#fail("grammar","A collapsible section has exactly one leading summary",childPath);
   if(child.kind==="element"&&child.type==="breditor/document-title"&&(type!=="breditor/document"||index!==0||raw.length<2))this.#fail("grammar","A document title is the root's first child, before at least one block",childPath);
   if(type==="breditor/table"&&child.kind==="element"&&(child.type==="breditor/paragraph")!==(index===raw.length-1&&child.type==="breditor/paragraph"))this.#fail("grammar","A table caption is one paragraph after every row",childPath);
   // Neighbours whose formats became equal once an editable-range mark was omitted merge back.
   const previous=admitted.at(-1);
   if(previous?.kind==="text"&&child.kind==="text"&&JSON.stringify(previous.formats)===JSON.stringify(child.formats)){admitted[admitted.length-1]=Object.freeze({...previous,text:previous.text+child.text});continue;}
   admitted.push(child);
  }
  if(section)this.#detailsDepth--;
  if(slot)this.#insideSlot=false;
  // Rich V6 notes: the container is the root's last child and its note ids are unique.
  if(type===richNotesKind){
   const ids=admitted.map(child=>child.kind==="element"?String(child.properties["note-id"]):"");
   if(new Set(ids).size!==ids.length)this.#fail("grammar","Note ids are unique",path);
  }
  if(type==="breditor/document"&&admitted.some((child,index)=>child.kind==="element"&&child.type===richNotesKind&&index!==admitted.length-1))this.#fail("grammar","The notes container is the root's last child",path);
  if(tabular){
   this.#tableDepth--;
   // A layout table has no header cells.
   if(props["table-role"]===richLayoutTableRoleCode&&admitted.some(row=>row.kind==="element"&&row.type==="breditor/table-row"&&row.children.some(cell=>cell.kind==="element"&&cell.properties["header"]===true)))this.#fail("grammar","A layout table cannot have header cells",path);
  }
  // A General HTML figure keeps the native picture model: it never holds an image directly.
  if(type===richHtmlBlockKind&&props["html-name"]==="figure"&&admitted.some(child=>child.kind==="element"&&child.type==="breditor/image"))this.#fail("grammar","An HTML figure cannot hold an image",path);
  // V6 title: plain text without line breaks, at most 1024 UTF-8 bytes.
  if(type==="breditor/document-title"){
   const value=admitted.map(child=>child.kind==="text"?child.text:"").join("");
   if(admitted.some(child=>child.kind==="text"&&child.formats.length>0)||/[\n\r]/u.test(value)||new TextEncoder().encode(value).length>1024)this.#fail("grammar","A document title is plain text without line breaks, at most 1024 bytes",path);
  }
  if(rule.firstTextBlock){
   const first=raw[0],firstType=isRecord(first)?own(first,"type"):undefined;
   // Rich V6 skip item: a list item whose only child is one nested list (Rust `skip_item.rs`).
   const skip=type==="breditor/list-item"&&raw.length===1&&(firstType==="breditor/bullet-list"||firstType==="breditor/ordered-list");
   if(firstType!=="breditor/paragraph"&&firstType!=="breditor/heading"&&!skip)this.#fail("grammar","List item must begin with a paragraph or heading",path);
  }
  if(type==="breditor/ordered-list"&&(props["start"] as number)+Math.max(raw.length-1,0)>MAX_ORDINAL)this.#fail("grammar","Ordered list final ordinal exceeds its ceiling",path);
  return Object.freeze({kind:"element",type,properties:props,children:Object.freeze(admitted),path});
 }
 #text(value:Record<string,unknown>,path:string,parent:string|undefined):Text|undefined {
  const keys=Object.keys(value);
  if(keys.length!==3||!keys.includes("text")||!keys.includes("formats"))this.#fail("shape","Text node has missing or unexpected fields",path);
  const text=own(value,"text"),formats=own(value,"formats");
  if(typeof text!=="string"||loneSurrogate.test(text))this.#fail("shape","Text must be a well-formed string",path);
  this.#textBytes+=utf8Length(text);
  if(this.#textBytes>this.#maxBytes)this.#fail("limit","Document text exceeds its byte limit",path);
  if(!Array.isArray(formats)||formats.length>256)this.#fail("shape","Formats must be a bounded array",path);
  if(parent==="breditor/code-block"&&formats.length)this.#fail("grammar","Code blocks cannot contain inline formats",path);
  const admitted:{type:string;properties:Record<string,unknown>}[]=[],seen=new Set<string>();
  for(let index=0;index<formats.length;index++){
   const format=formats[index] as unknown,formatPath=`${path}.formats[${index}]`;
   if(!isRecord(format)||Object.keys(format).length!==2||typeof own(format,"type")!=="string"||!isRecord(own(format,"properties")))this.#fail("shape","Format literal must be {type, properties}",formatPath);
   const type=own(format,"type") as string,properties=own(format,"properties") as Record<string,unknown>;
   if(seen.has(type))this.#fail("format","Duplicate format literal",formatPath);
   seen.add(type);
   // A rich V6 inline editable exception is a permission anchor, not content: static output omits it
   // (after checking its identity, the same content-identity grammar as Rust `editable_range.rs`).
   if(type==="breditor/editable-range"){
    const id=properties["breditor/range-id"];
    if(Object.keys(properties).length!==1||typeof id!=="string"||!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(id))this.#fail("format","Invalid editable range literal",formatPath);
    continue;
   }
   // A rich V6 inline bookmark anchor (Rust `bookmark.rs`): a bookmark name, never also a block bookmark.
   if(type==="breditor/bookmark-anchor"){
    const name=properties["breditor/name"];
    if(Object.keys(properties).length!==1||!isBookmarkName(name)||this.#bookmarks.has(name))this.#fail("format","Invalid bookmark anchor literal",formatPath);
    this.#anchors.add(name);admitted.push({type,properties:Object.freeze({"breditor/name":name})});
    continue;
   }
   if(type===richMergeFieldFormat){
    const field=mergeFieldOf({type,properties});
    if(!field)this.#fail("format","Invalid merge field literal",formatPath);
    admitted.push(mergeFieldFormat(field));
    continue;
   }
   // A mention literal with a stored prefix is the V6 revision; the union grammar admits both.
   const declaration=type===richMentionFormat&&Object.hasOwn(properties,richMentionPrefixProperty)?staticMentionFormatV6:catalogByKind.get(type);
   if(!declaration){
    if(this.#skip){this.skipped.push({kind:"format",type:type.slice(0,256),path:formatPath});continue;}
    this.#fail("unknown-format",`Unknown format kind ${JSON.stringify(type.slice(0,64))}`,formatPath);
   }
   const names=Object.keys(properties);
   if(names.length!==declaration.properties.length||declaration.properties.some(property=>!Object.hasOwn(properties,property.name)))this.#fail("format","Format literal properties do not match the catalog",formatPath);
   const copy:Record<string,unknown>={};
   for(const property of declaration.properties){
    const item=properties[property.name],type=property.valueType;
    const valid=type.kind==="boolean"?typeof item==="boolean":type.kind==="integer"?typeof item==="number"&&Number.isSafeInteger(item)&&(type.minimum===null||item>=type.minimum)&&(type.maximum===null||item<=type.maximum)
     :typeof item==="string"&&!loneSurrogate.test(item)&&utf8Length(item)>=type.minimumUtf8Bytes&&utf8Length(item)<=type.maximumUtf8Bytes;
    if(!valid||declaration.kind===LANGUAGE&&!isCanonicalLanguageTagV1(item)||declaration.kind===richHtmlCommentAnchorFormat&&(property.name===richHtmlCommentTextProperty&&!isRichHtmlCommentText(item)||property.name===richHtmlCommentIdProperty&&!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/u.test(item as string)))this.#fail("format","Format literal property is outside its declared domain",formatPath);
    copy[property.name]=item;
   }
   if(declaration.kind===richMentionFormat&&!mentionOf({type,properties:copy}))this.#fail("format","Format literal property is outside its declared domain",formatPath);
   if(declaration.kind===richNoteReferenceFormat&&!isRichNoteId(copy[richNoteIdProperty]))this.#fail("format","Format literal property is outside its declared domain",formatPath);
   if(declaration.kind===richHtmlInlineFormat&&!isRichHtmlStack(copy[richHtmlStackProperty]))this.#fail("format","Format literal property is outside its declared domain",formatPath);
   if(declaration.kind===INLINE_MATH&&(!String(copy[INLINE_MATH_SOURCE]).trim()||/\p{Cc}/u.test(String(copy[INLINE_MATH_SOURCE]))))this.#fail("format","Format literal property is outside its declared domain",formatPath);
   admitted.push({type,properties:Object.freeze(copy)});
  }
  return Object.freeze({kind:"text",text,formats:Object.freeze(admitted)});
 }
 #properties(type:string,rule:Grammar,value:Record<string,unknown>,path:string):Record<string,unknown> {
  const allowed=[...rule.required,...(rule.optional??[])],result:Record<string,unknown>={};
  for(const key of Object.keys(value)){
   if(!key.startsWith("breditor/")||!allowed.includes(key.slice(9)))this.#fail("property","Unexpected property",`${path}[${JSON.stringify(key.slice(0,64))}]`);
   result[key.slice(9)]=value[key];
  }
  for(const name of rule.required)if(!Object.hasOwn(result,name))this.#fail("property",`Missing required property breditor/${name}`,path);
  const at=(name:string)=>`${path}["breditor/${name}"]`;
  const id=(name:string)=>{const item=result[name];if(typeof item!=="string"||!identity.test(item))this.#fail("property","Invalid identity",at(name));return item;};
  const integer=(name:string,min:number,max:number)=>{const item=result[name];if(typeof item!=="number"||!Number.isSafeInteger(item)||item<min||item>max)this.#fail("property","Integer outside the rich contract",at(name));return item;};
  const boolean=(name:string)=>{if(typeof result[name]!=="boolean")this.#fail("property","Required boolean property",at(name));};
  if(type==="breditor/document"){
   id("document-id");
   for(const name of ["page-header","page-footer","page-first-header","page-first-footer"])if(Object.hasOwn(result,name)&&!isRichRunningText(result[name]))this.#fail("property","Invalid running page text",at(name));
   if(Object.hasOwn(result,"page-first-different")&&result["page-first-different"]!==true)this.#fail("property","The first-page flag is stored only as true",at("page-first-different"));
   if(result["page-first-different"]!==true&&(Object.hasOwn(result,"page-first-header")||Object.hasOwn(result,"page-first-footer")))this.#fail("property","First-page running text needs the first-page flag",path);
   return Object.freeze(result);
  }
  id("block-id");
  // Board objects: the board checks them whole under the whiteboard law.
  if(type===richWhiteboardObjectKind)return Object.freeze(result);
  switch(type){
   case "breditor/heading":integer("level",1,6);break;
   case "breditor/ordered-list":integer("start",1,MAX_ORDINAL);if(Object.hasOwn(result,"list-style"))integer("list-style",1,6);if(Object.hasOwn(result,"list-reversed")&&result["list-reversed"]!==true)this.#fail("property","List reversal is only canonical as true",at("list-reversed"));if(Object.hasOwn(result,"list-legal")&&result["list-legal"]!==true)this.#fail("property","Legal numbering is only canonical as true",at("list-legal"));break;
   case "breditor/bullet-list":if(Object.hasOwn(result,"bullet-style"))integer("bullet-style",1,3);break;
   case "breditor/list-item":if(Object.hasOwn(result,"list-item-value"))integer("list-item-value",1,MAX_ORDINAL);break;
   case "breditor/table-of-contents":if(Object.hasOwn(result,"max-level"))integer("max-level",1,6);break;
   case richTemplateSlotKind:
    if(!isRichFieldName(result["slot-name"])||!isRichFieldLabel(result["slot-label"])||
       (Object.hasOwn(result,"slot-required")&&result["slot-required"]!==true))
     this.#fail("property","Invalid template slot properties",path);
    break;
   case richNoteKind:if(!isRichNoteId(result["note-id"]))this.#fail("property","Invalid note id",at("note-id"));integer("note-kind",1,2);break;
   case "breditor/html-comment":if(!isRichHtmlCommentText(result["comment-text"]))this.#fail("property","Comment data outside the HTML comment law",at("comment-text"));break;
   case "breditor/task-item":boolean("checked");break;
   case "breditor/embed":{
    const fields=Object.fromEntries(Object.entries(result).filter(([name])=>name!=="block-id")) as Record<string,string|number|boolean>;
    // A stored HTML snippet is never written by this renderer (see `#embed`), so only its size and characters matter.
    if(!embedFieldsAdmitted(fields,{html:()=>true}))this.#fail("property","Embed fields outside the rich contract",path);break;
   }
   case "breditor/custom-block":{
    const kind=result["custom-kind"],revision=result["custom-revision"],attributes=result["custom-attributes"],fallback=result["custom-fallback"];
    if(typeof kind!=="string"||!customKindAdmitted(kind)||typeof revision!=="number"||!Number.isInteger(revision)||revision<1||revision>65_535||typeof attributes!=="string"||!customAttributesAdmitted(attributes)||(fallback!==undefined&&(typeof fallback!=="string"||!customFallbackAdmitted(fallback))))this.#fail("property","Custom block value outside the rich contract",path);break;
   }
   case "breditor/details":if(Object.hasOwn(result,"details-open")&&result["details-open"]!==true)this.#fail("property","Section open state is only canonical as true",at("details-open"));break;
   case "breditor/code-block":if(Object.hasOwn(result,"language")&&(typeof result["language"]!=="string"||!codeLanguage.test(result["language"])))this.#fail("property","Invalid code language token",at("language"));break;
   case "breditor/table-row":id("row-id");break;
   case "breditor/table-cell":id("column-id");boolean("header");
    // V6 slice 4: closed presentation tokens (absent in V1–V5 documents).
    for(const field of richCellPresentationFields)if(Object.hasOwn(result,field.property))integer(field.property,1,field.tokens.length);break;
   case "breditor/image":{
    id("image-id");boolean("decorative");
    // Exactly one source: the asset pair, or a V6 reference URL (Rust `image_reference.rs`).
    if(Object.hasOwn(result,"image-src")){
     if(!isRichImageReferenceUrl(result["image-src"]))this.#fail("property","Invalid image reference URL",at("image-src"));
     if(Object.hasOwn(result,"asset-id")||Object.hasOwn(result,"asset-generation"))this.#fail("property","An image has either an asset binding or a reference URL",path);
    }else{
     for(const name of ["asset-id","asset-generation"])if(!Object.hasOwn(result,name))this.#fail("property",`Missing required property breditor/${name}`,path);
     id("asset-id");id("asset-generation");
    }
    const alt=result["alt-text"];
    if(typeof alt!=="string"||loneSurrogate.test(alt))this.#fail("property","Invalid image alt",at("alt-text"));
    if(result["decorative"]===true?alt!=="":(utf8Length(alt)>4096||alt.trim()===""))this.#fail("property","Invalid image alt",at("alt-text"));
    const width=Object.hasOwn(result,"width"),height=Object.hasOwn(result,"height");
    if(width!==height)this.#fail("property","Image display dimensions must be supplied as a pair",path);
    if(width){integer("width",1,4096);integer("height",1,4096);}
    // V6 slice 6 (Rust `image_layout.rs`): 1 block, 2 wrap-start, 3 wrap-end, 4 inline.
    if(Object.hasOwn(result,"image-layout"))integer("image-layout",1,4);
    // V4 image link (Rust `image_link.rs`): one canonical admitted target, `true`-only
    // new-window flag that needs a target, and never on a decorative image.
    if(Object.hasOwn(result,"image-href")){
     if(!(this.#linkPolicy===2?isImageLinkHrefV2(result["image-href"]):isImageLinkHrefV1(result["image-href"])))this.#fail("property","Invalid image link target",at("image-href"));
     if(result["decorative"]===true)this.#fail("property","A decorative image cannot carry a link",at("image-href"));
    }
    if(Object.hasOwn(result,"image-link-new-window")&&(result["image-link-new-window"]!==true||!Object.hasOwn(result,"image-href")))this.#fail("property","Image link window flag is only canonical as true with a target",at("image-link-new-window"));
    break;
   }
   case "breditor/table":id("table-id");
    for(const field of richTablePresentationFields)if(Object.hasOwn(result,field.property))integer(field.property,1,field.tokens.length);
    if(Object.hasOwn(result,"table-role"))integer("table-role",1,2);break;
   case richHtmlBlockKind:if(typeof result["html-name"]!=="string"||!richGeneralHtmlBlockElements.includes(result["html-name"]))this.#fail("property","HTML block name is outside the sealed set",at("html-name"));break;
  }
  // Rich V6 slice 17 (Rust `general_html::validate`): a canonical sealed list the carrier's element may hold; a
  // cell's span is native geometry, never an attribute.
  if(Object.hasOwn(result,"html-attributes")){
   const list=result["html-attributes"],element=carrierElement(type,result);
   if(typeof list!=="string"||element===undefined||!isRichGeneralHtmlAttributes(element,list)||type==="breditor/table-cell"&&/(?:^| )(?:colspan|rowspan)="/u.test(list))this.#fail("property","html-attributes is not a canonical sealed attribute list",at("html-attributes"));
  }
  // V4 bookmark (Rust `bookmark.rs`): a bounded name, unique per document.
  if(Object.hasOwn(result,"bookmark")){
   const name=result["bookmark"];
   if(!isBookmarkName(name))this.#fail("property","Invalid bookmark name",at("bookmark"));
   if(this.#bookmarks.has(name)||this.#anchors.has(name))this.#fail("property","Duplicate bookmark name",at("bookmark"));
   this.#bookmarks.add(name);
  }
  if(Object.hasOwn(result,"block-align"))integer("block-align",1,6);
  if(Object.hasOwn(result,"block-direction"))integer("block-direction",1,3);
  if(Object.hasOwn(result,"block-indent"))integer("block-indent",0,12);
  if(Object.hasOwn(result,"line-height-percent"))integer("line-height-percent",100,300);
  return Object.freeze(result);
 }

 // ---- output -----------------------------------------------------------------------
 children(element:Element):string {return element.children.map(child=>this.#flow(child)).join("");}
 /** Collect contents while rendering headings, so both links and targets use displayed order. */
 render(root:Element):string {
  this.#richNotes=root.children.some(child=>child.kind==="element"&&child.type===richNotesKind)||hasNoteReference(root)?staticNoteNumbering(root):undefined;
  return this.#withFootnotes(this.#body(root));
 }
 /** Rich V6 note marker after a reference's runs: the export's `fnref-note-N[-k]` anchors; "?" for a missing note. */
 #noteMarker(id:string,kind:number):string {
  const numbering=this.#richNotes!,number=numbering.numbers.get(id),attributes=` class="${richNoteRefClass}" data-rich-note-ref="${escapeHtmlAttribute(id)}" data-note-kind="${kind}"`;
  if(number===undefined)return `<sup${attributes} data-note-dangling=""><a role="doc-noteref" aria-label="${escapeHtmlAttribute(this.#noteLabels.missing)}">?</a></sup>`;
  const k=(numbering.seen.get(id)??0)+1,noteKind=numbering.kinds.get(id)!;numbering.seen.set(id,k);
  return `<sup${attributes} id="${staticReferenceAnchor(noteKind,number,k)}"><a href="#${staticNoteAnchor(noteKind,number)}" role="doc-noteref" aria-label="${escapeHtmlAttribute(this.#noteLabels[noteKind===1?"footnote":"endnote"].replaceAll("{number}",String(number)))}">${number}</a></sup>`;
 }
 /** Rich V6 notes area in place of the container: footnotes, endnotes, then unreferenced notes (as live). */
 #notesSection(container:Element):string {
  const numbering=this.#richNotes!;
  const group=(name:"footnotes"|"endnotes"|"unreferenced",notes:readonly Element[]):string=>{
   if(!notes.length)return "";
   const items=notes.map(note=>{
    const id=String(note.properties["note-id"]),kind=Number(note.properties["note-kind"]),number=numbering.numbers.get(id),count=numbering.counts.get(id)??0;
    const back=number===undefined||!count?"":`<p class="${richNotesClass}-back">${Array.from({length:count},(_,index)=>`<a href="#${staticReferenceAnchor(kind,number,index+1)}" role="doc-backlink" aria-label="${escapeHtmlAttribute(this.#noteLabels.back.replaceAll("{number}",String(number)))}">\u21a9</a>`).join(" ")}</p>`;
    return `<li${number===undefined?"":` id="${staticNoteAnchor(kind,number)}"`}${this.#blockAttributes(note,false)} data-rich-note="${escapeHtmlAttribute(id)}" data-note-number="${number??""}">${this.#flowChildren(note)}${back}</li>`;
   }).join("");
   const role=name==="unreferenced"?"":` role="doc-${name}"`;
   return `<p class="${richNotesClass}-heading" data-rich-notes-heading="${name}">${escapeHtmlText(this.#noteLabels[name])}</p><ol data-rich-notes-group="${name}"${role}>${items}</ol>`;
  };
  const body=group("footnotes",numbering.footnotes)+group("endnotes",numbering.endnotes)+group("unreferenced",numbering.unreferenced);
  return body?`<section class="${richNotesClass}"${this.#blockAttributes(container,false)} data-rich-notes="" aria-label="${escapeHtmlAttribute(this.#noteLabels.notes)}">${body}</section>`:"";
 }
 /** Opt-in footnotes: the notes list after the document, numbered like the markers. */
 #withFootnotes(body:string):string {
  if(!this.#notes.length)return body;
  const label=(template:string,number:number)=>escapeHtmlAttribute(template.replaceAll("{number}",String(number)));
  const items=this.#notes.map((text,index)=>{const n=index+1;return `<li id="${richFootnoteIdPrefix}${n}" data-rich-footnote="${n}">${escapeHtmlText(text)} <a href="#${richFootnoteRefIdPrefix}${n}" role="doc-backlink" aria-label="${label(this.#footnoteLabels.back,n)}">\u21a9</a></li>`;}).join("");
  return `${body}<section class="${richFootnotesClass}" data-rich-footnotes="" role="doc-endnotes" aria-label="${escapeHtmlAttribute(this.#footnoteLabels.notes)}"><ol>${items}</ol></section>`;
 }
 #footnoteMarker(text:string):string {
  this.#notes.push(text);const n=this.#notes.length;
  return `<sup class="${richFootnoteRefClass}" data-rich-footnote-ref="${n}" id="${richFootnoteRefIdPrefix}${n}"><a href="#${richFootnoteIdPrefix}${n}" role="doc-noteref" aria-label="${escapeHtmlAttribute(this.#footnoteLabels.reference.replaceAll("{number}",String(n)))}">${n}</a></sup>`;
 }
 #body(root:Element):string {
  // Rich V6 contents blocks: headings get navigation ids, and each block lists them once all are known.
  const blocks=root.children.some(child=>child.kind==="element"&&child.type==="breditor/table-of-contents");
  if(!this.#contentsOptions&&!blocks)return this.children(root);
  this.#contentsScope=this.#contentsOptions?.idPrefix??String(root.properties["document-id"]);
  const raw=this.children(root),body=blocks?raw.replace(/<breditor-contents-block data-level="([1-6])"><\/breditor-contents-block>/gu,(_,level:string)=>this.#contentsBlock(Number(level))):raw;
  if(!this.#contentsOptions||!this.#contentsHeadings.size)return body;
  const label=this.#contentsOptions.label??"Table of contents";
  return `<nav data-breditor-contents="" aria-label="${escapeHtmlAttribute(label)}"><p>${escapeHtmlText(label)}</p>${contentsList(headingHierarchy([...this.#contentsHeadings.values()]))}</nav>${body}`;
 }
 /** One V6 contents block: the headings up to `maxLevel` as a nested linked list, or an empty note. */
 #contentsBlock(maxLevel:number):string {
  const headings=[...this.#contentsHeadings.values()].filter(heading=>heading.level<=maxLevel);
  const list=headings.length?contentsList(headingHierarchy(headings)):`<p class="${richTableOfContentsClass}-empty">${escapeHtmlText(this.#tableOfContents.empty)}</p>`;
  return `<nav class="${richTableOfContentsClass}" data-rich-table-of-contents="" aria-label="${escapeHtmlAttribute(this.#tableOfContents.label)}">${list}</nav>`;
 }
 #contentsAnchor(node:Element):string {
  if(this.#contentsScope===undefined||this.#contentsHeadings.size>=maxContentsEntries)return "";
  const block=String(node.properties["block-id"]);
  if(this.#contentsHeadings.has(block))return "";
  const id=`breditor-contents-${this.#contentsScope}~${block}`;
  this.#contentsHeadings.set(block,{id,label:headingLabel(node),level:Number(node.properties["level"])});
  return ` id="${escapeHtmlAttribute(id)}"`;
 }
 #highlightCode(node:Element,language:string):string|undefined {
  const budget=this.#codeBudget,grammar=budget?.acceptLanguage(language);
  if(!budget||!grammar)return undefined;
  const pieces:string[]=[];
  let length=0;
  for(const child of node.children){
   if(child.kind!=="text")continue;
   length+=child.text.length;
   if(length>budget.maxBlockUnits)return undefined;
   pieces.push(child.text);
  }
  const source=pieces.join(""),tokens=budget.tokens(source,grammar);
  if(!tokens.length)return undefined;
  this.#hasCodeColors=true;
  let offset=0,html="";
  for(const token of tokens){
   html+=escapeHtmlText(source.slice(offset,token.start));
   html+=`<span data-breditor-code-token="${token.kind}">${escapeHtmlText(source.slice(token.start,token.end))}</span>`;
   offset=token.end;
  }
  return html+escapeHtmlText(source.slice(offset));
 }
 /** Derive legal markers once from the admitted tree. */
 legal(root:Element):void {
  // Every chain with the host option; otherwise only rich V6 chains that store legal numbering.
  const elements=(node:Element):Element[]=>node.children.filter((child):child is Element=>child.kind==="element");
  this.#markers=legalListMarkersWith<Element>(root,{type:node=>node.type,children:elements,start:node=>node.properties["start"],reversed:node=>node.properties["list-reversed"]===true,value:node=>node.properties["list-item-value"],legal:node=>node.properties["list-legal"]===true,all:this.#legal});
 }
 /** Whether any item carries a legal marker (the legal-list stylesheet is then included). */
 get hasLegalMarkers():boolean{return this.#markers.size>0;}
 /** Whether any rendered table or cell carries a presentation attribute (the wrapper then adds its stylesheet). */
 hasTablePresentation=false;
 /** Whether any rendered image is wrapped or inline (the wrapper then adds the image layout stylesheet). */
 hasImageLayout=false;
 /** The image layout stylesheet at the validated `imageLayoutBreakpoint`. */
 readonly imageLayoutStyles:string;
 #blockAttributes(node:Element,text:boolean):string {
  if(!this.#ids)return "";
  const id=escapeHtmlAttribute(String(node.properties["block-id"]));
  return text?` data-rich-block="${id}" data-rich-text="${id}"`:` data-rich-block="${id}"`;
 }
 /** Allowlisted computed layout: `dir` from a closed token set, style from bounded integers only. */
 #layout(node:Element):string {
  const p=node.properties,align=p["block-align"] as number|undefined,direction=p["block-direction"] as number|undefined,indent=p["block-indent"] as number|undefined,height=p["line-height-percent"] as number|undefined;
  const style:string[]=[];
  if(align!==undefined)style.push(`text-align:${alignments[align-1]!}`);
  if(indent!==undefined)style.push(`margin-inline-start:${indent*2}em`);
  if(height!==undefined)style.push(`line-height:${height/100}`);
  return (style.length?` style="${style.join(";")}"`:"")+(direction!==undefined?` dir="${directions[direction-1]!}"`:"");
 }
 /** V4 bookmark anchor: `id="bm-<name>" data-rich-bookmark="<name>"`, as in the live renderer. */
 #bookmark(node:Element):string {
  const name=node.properties["bookmark"];
  return typeof name==="string"?bookmarkAttributes(name).map(a=>` ${a.name}="${escapeHtmlAttribute(a.value)}"`).join(""):"";
 }
 #inline(node:Text):string {
  let html=escapeHtmlText(node.text);
  if(!node.formats.length)return html;
  const selected=new Map(node.formats.map(format=>[format.type,format]));
  const recipes=staticInlineRecipesV4.filter(recipe=>selected.has(recipe.formatKind));
  for(const recipe of [...recipes].reverse()){
   const literal=selected.get(recipe.formatKind)!;
   // Rich V5 (`linkPolicyVersion: 2`): the Link recipe resolves with safeLinkV2 (contact links).
   const policy=recipe.formatKind===K.link&&this.#linkPolicy===2&&recipe.attributes?.kind==="safeLinkV1"?{...recipe.attributes,kind:"safeLinkV2" as const}:recipe.attributes;
   const attributes:readonly InlineFormatRenderAttribute[]=policy?resolveInlineFormatRenderAttributes(policy,Object.entries(literal.properties).map(([name,value])=>({name,value:value as string|number|boolean}))):[];
   let open=`<${recipe.element} data-rich-format="${escapeHtmlAttribute(recipe.formatKind)}"`;
   if(recipe.classes.length)open+=` class="${escapeHtmlAttribute(recipe.classes.join(" "))}"`;
   for(const attribute of attributes)open+=` ${attribute.name}="${escapeHtmlAttribute(attribute.value)}"`;
   // V4 internal link `#name`: `href="#bm-name"`, or a broken marker for a dangling target.
   const internal=recipe.formatKind===K.link?internalLinkOf(literal):undefined;
   if(internal!==undefined)for(const attribute of internalLinkAttributes(internal,this.#bookmarks.has(internal)||this.#anchors.has(internal)))open+=` ${attribute.name}="${escapeHtmlAttribute(attribute.value)}"`;
   html=`${open}>${html}</${recipe.element}>`;
  }
  // V6 inline HTML comment: the live renderer's inert anchor span; the comment data is never written.
  if(selected.has(richHtmlCommentAnchorFormat))html=`<span class="${richHtmlCommentAnchorClass}" data-rich-format="${richHtmlCommentAnchorFormat}">${html}</span>`;
  // V6 slice 17: the admitted inline element stack, outer to inner, around everything else.
  const stack=selected.get(richHtmlInlineFormat)?.properties[richHtmlStackProperty];
  if(typeof stack==="string")for(const entry of [...(htmlStackEntries(stack)??[])].reverse())html=`<${entry.name}${entry.attributes?` ${entry.attributes}`:""}>${html}</${entry.name}>`;
  // V6 inline anchor: a structural span, as in the live renderer; the name's first stretch carries its id.
  const anchor=selected.get("breditor/bookmark-anchor")?.properties["breditor/name"];
  if(typeof anchor==="string"){
   const first=!this.#anchored.has(anchor);this.#anchored.add(anchor);
   html=`<span data-rich-bookmark-anchor="${escapeHtmlAttribute(anchor)}"${first?bookmarkAttributes(anchor).map(a=>` ${a.name}="${escapeHtmlAttribute(a.value)}"`).join(""):""}>${html}</span>`;
  }
  return html;
 }
 /** V4 mentions: whole `@label` units (V6: prefix + label) become chips around their styled pieces. */
 #inlineChildren(node:Element):string {
  const runs=node.children.filter((child):child is Text=>child.kind==="text");
  const hasMergeField=(run:Text)=>run.formats.some(format=>format.type===richMergeFieldFormat);
  if(!runs.some(hasMergeField))return this.#inlineRuns(runs,node.path);
  this.#hasTemplates=true;
  let output="";
  let ordinary:Text[]=[];
  for(const unit of groupMergeFieldRuns(runs)){
   if(unit.kind==="run"){
    if(hasMergeField(unit.run))this.#fail("grammar","Merge field text must be whole copies of its label",node.path);
    ordinary.push(unit.run);
    continue;
   }
   output+=this.#inlineRuns(ordinary,node.path);
   ordinary=[];
   output+=`<span class="${richMergeFieldClass}" data-rich-merge-field="${escapeHtmlAttribute(unit.field.name)}">${this.#inlineRuns(unit.pieces,node.path)}</span>`;
  }
  return output+this.#inlineRuns(ordinary,node.path);
 }
 #inlineRuns(runs:readonly Text[],path:string):string {
  const rebuild=(run:Text,text:string,formats:readonly Text["formats"][number][])=>Object.freeze({kind:"text" as const,text,formats});
  let items;
  try{items=groupMentionRuns(runs,rebuild,true);}
  catch{return this.#fail("grammar","Mention text must be whole copies of @ plus its label",path);}
  // V6 inline math (no recipe): each stretch of one source is one `span.breditor-inline-math`, as live.
  const mathSource=(run:Text):string|undefined=>{const value=run.formats.find(format=>format.type===INLINE_MATH)?.properties[INLINE_MATH_SOURCE];return typeof value==="string"?value:undefined;};
  // One span per unit: a stretch of equal literals is whole copies of the source, split at every copy's end.
  const mentions=(list:ReturnType<typeof groupMentionRuns<Text>>)=>{
   let out="",open:string|undefined,filled=0;
   for(const item of list){
    const source=item.kind==="run"?mathSource(item.run):undefined;
    if(source===undefined||item.kind!=="run"){if(open!==undefined)out+="</span>";open=undefined;out+=unit(item);continue;}
    if(source!==open&&open!==undefined){out+="</span>";open=undefined;}
    let rest=item.run.text;
    while(rest){
     if(open===undefined){out+='<span class="breditor-inline-math" data-inline-math="">';open=source;filled=0;}
     const take=Math.min(rest.length,Math.max(1,source.length-filled));
     out+=this.#inline(rebuild(item.run,rest.slice(0,take),item.run.formats));rest=rest.slice(take);filled+=take;
     if(filled>=source.length){out+="</span>";open=undefined;}
    }
   }
   return open!==undefined?`${out}</span>`:out;
  };
  const unit=(item:ReturnType<typeof groupMentionRuns<Text>>[number]):string=>{
   if(item.kind==="run")return this.#inline(item.run);
   let chip=richMentionChipPresentation(item.mention,this.#mentionPresentation);
   // Attribute names are checked again at emission; anything else falls back to the default chip.
   if(!chip.attributes.every(attribute=>isRichMentionChipAttributeName(attribute.name)))chip=richMentionChipPresentation(item.mention);
   const pieces=item.pieces.map(piece=>this.#inline(piece)).join("");
   // A linked unit (Rust admits a link over a whole mention) keeps its stored text visible, so its
   // focusable `<a>` is never inside the aria-hidden span.
   if(/<a[\s>]/.test(pieces))chip=richMentionChipWithoutDisplay(chip);
   const open=chip.attributes.map(({name,value})=>` ${name}="${escapeHtmlAttribute(value)}"`).join("");
   if(chip.display===undefined)return `<span${open}>${pieces}</span>`;
   this.#hasMentionDisplay=true;
   // The stored pieces are hidden from screen readers only when the output carries the stylesheet
   // whose `::before` names the chip; a fragment (no stylesheet) keeps them readable.
   return `<span${open}><span ${richMentionTextAttribute}=""${this.#mentionStyles?' aria-hidden="true"':""}>${pieces}</span></span>`;
  };
  // Opt-in ruby extension: group equal annotations; mentions are grouped within each segment.
  const ruby=(list:readonly Text[],grouped?:ReturnType<typeof groupMentionRuns<Text>>)=>{
   if(!list.some(run=>run.formats.some(format=>format.type===richRubyFormat)))return mentions(grouped??groupMentionRuns(list,rebuild));
   return groupRubyRuns(list,(run,formats)=>rebuild(run,run.text,formats)).map(segment=>{
    const body=mentions(groupMentionRuns(segment.runs,rebuild));
    return segment.kind==="plain"?body:`<ruby class="${richRubyClass}" data-rich-ruby="">${body}<rp>(</rp><rt>${escapeHtmlText(segment.annotation)}</rt><rp>)</rp></ruby>`;
   }).join("");
  };
  // Opt-in footnote extension: each reference's anchor is followed by its numbered marker.
  const footnoted=(list:readonly Text[],grouped?:ReturnType<typeof groupMentionRuns<Text>>)=>{
   if(!hasFootnoteRuns(list))return ruby(list,grouped);
   return groupFootnoteRuns(list,(run,formats)=>rebuild(run,run.text,formats)).map(segment=>ruby(segment.runs)+(segment.kind==="footnote"?this.#footnoteMarker(segment.footnote.text):"")).join("");
  };
  // Rich V6 notes (outside the footnote extension, as in Rust `notes`): each reference's runs, then its marker.
  if(!runs.some(run=>noteReferenceIn(run)))return footnoted(runs,items);
  let out="";
  for(let index=0;index<runs.length;){
   const reference=noteReferenceIn(runs[index]!),group:Text[]=[];
   while(index<runs.length&&sameNoteReference(noteReferenceIn(runs[index]!),reference)){const run=runs[index]!;group.push(reference?rebuild(run,run.text,run.formats.filter(format=>format.type!==richNoteReferenceFormat)):run);index++;}
   out+=footnoted(group)+(reference?this.#noteMarker(reference.id,reference.kind):"");
  }
  return out;
 }
 /** Ancestor list containers of the node being rendered (bullet markers cycle by this depth). */
 #listDepth=0;
 /** Type of the element whose children are being written (an item ordinal shows only in an ordered list). */
 #parentKind:string|undefined;
 #flowChildren(node:Element):string {
  const list=isListContainer(node.type),outer=this.#parentKind;if(list)this.#listDepth++;this.#parentKind=node.type;
  try{return node.children.map(child=>this.#flow(child)).join("");}finally{if(list)this.#listDepth--;this.#parentKind=outer;}
 }
 #flow(node:Node):string {
  const html=this.#flowNode(node);
  if(node.kind==="text")return html;
  // Rich V6 slice 17: a carrier's stored General HTML attributes join its own start tag, after the renderer's own.
  const stored=node.properties["html-attributes"];if(typeof stored!=="string")return html;
  const tag=node.type==="breditor/heading"?`h${String(node.properties["level"])}`:node.type===richHtmlBlockKind?String(node.properties["html-name"]):carrierTags[node.type];
  return tag===undefined?html:mergeHtmlStartTag(html,tag,stored)[0];
 }
 #flowNode(node:Node):string {
  if(node.kind==="text")return this.#inline(node);
  const p=node.properties,inner=()=>node.type==="breditor/paragraph"||node.type==="breditor/heading"||node.type==="breditor/details-summary"?this.#inlineChildren(node):this.#flowChildren(node);
  switch(node.type){
   case "breditor/paragraph":case "breditor/heading":{
    const tag=node.type==="breditor/paragraph"?"p":`h${String(p["level"])}`;
    const bookmark=this.#bookmark(node),contents=node.type==="breditor/heading"?this.#contentsAnchor(node):"";
    const target=bookmark&&contents?`<span${contents}></span>`:"";
    return `<${tag}${this.#blockAttributes(node,true)}${this.#layout(node)}${bookmark||contents}>${target}${node.children.length?inner():"<br>"}</${tag}>`;
   }
   case "breditor/code-block":{
    const label=typeof p["language"]==="string"?p["language"]:undefined;
    const language=label?` data-language="${escapeHtmlAttribute(label)}"`:"";
    const code=label?this.#highlightCode(node,label):undefined;
    return `<pre${this.#blockAttributes(node,true)}${this.#layout(node)}${this.#bookmark(node)}${language}><code>${code??(node.children.length?inner():"<br>")}</code></pre>`;
   }
   // Default bullet cycle (disc, circle, square): explicit only where the user agent stops cycling (live parity).
   // A rich V6 stored marker wins over the cycle.
   case "breditor/bullet-list":{const marker=typeof p["bullet-style"]==="number"?bulletTypes[p["bullet-style"]-1]!:explicitBulletListMarker(this.#listDepth);return `<ul${this.#blockAttributes(node,false)}${marker!==undefined?` type="${marker}"`:""}>${inner()}</ul>`;}
   case "breditor/ordered-list":return `<ol${this.#blockAttributes(node,false)} start="${String(p["start"])}"${p["list-style"]===6?' style="list-style-type:decimal-leading-zero"':p["list-style"]!==undefined?` type="${listTypes[(p["list-style"] as number)-1]!}"`:""}${p["list-reversed"]===true?" reversed":""}${node.children.some(item=>this.#markers.has(item as Element))?' data-rich-legal="" role="list"':""}>${inner()}</ol>`;
   case "breditor/list-item":{const skip=node.children.length===1&&node.children[0]!.kind==="element"&&(node.children[0]!.type==="breditor/bullet-list"||node.children[0]!.type==="breditor/ordered-list");if(skip)return `<li${this.#blockAttributes(node,false)} data-rich-skip-item="" style="list-style-type:none">${inner()}</li>`;const marker=this.#markers.get(node),value=this.#parentKind==="breditor/ordered-list"&&typeof p["list-item-value"]==="number"?` value="${String(p["list-item-value"])}"`:"";return `<li${this.#blockAttributes(node,false)}${value}${marker!==undefined?` data-rich-legal-marker="${escapeHtmlAttribute(marker)}"`:""}>${inner()}</li>`;}
   case "breditor/task-list":return `<ul${this.#blockAttributes(node,false)} data-task-list="" role="list">${inner()}</ul>`;
   case "breditor/task-item":{
    const value=this.#ids?escapeHtmlAttribute(String(p["block-id"])):"",id=this.#ids?` data-rich-task="${value}"`:"";
    const lead=node.children[0],label=richTaskCheckLabel(lead?.kind==="element"?lead.children.map(child=>child.kind==="text"?child.text:"").join(""):"",this.#taskFallback);
    return `<li${this.#blockAttributes(node,false)}${id}><input type="checkbox" data-task-check="${value}" aria-label="${escapeHtmlAttribute(label)}" disabled=""${p["checked"]===true?' checked=""':""}><div data-task-body="">${inner()}</div></li>`;
   }
   case richTemplateSlotKind:{
    this.#hasTemplates=true;
    const name=escapeHtmlAttribute(String(p["slot-name"])),label=escapeHtmlAttribute(String(p["slot-label"]));
    return `<div class="${richTemplateSlotClass}"${this.#blockAttributes(node,false)} data-rich-template-slot="${name}" data-label="${label}"${p["slot-required"]===true?' data-required=""':""} role="group" aria-label="${label}">${inner()}</div>`;
   }
   case "breditor/blockquote":return `<blockquote${this.#blockAttributes(node,false)}>${inner()}</blockquote>`;
   // V6 slice 17: a General HTML block is its sealed element around its flow.
   case richHtmlBlockKind:{const name=String(p["html-name"]);return `<${name}${this.#blockAttributes(node,false)}>${inner()}</${name}>`;}
   case "breditor/horizontal-rule":return `<hr${this.#blockAttributes(node,false)}>`;
   // V6 block comment: a real HTML comment; the admitted data law keeps it inside the comment.
   case richNotesKind:return this.#notesSection(node);
   case "breditor/html-comment":return `<!--${String(p["comment-text"])}-->`;
   case "breditor/embed":return this.#embed(node);
   // V6 slice 21: the board's deterministic SVG in its figure, as HTML export writes it.
   case richWhiteboardKind:return this.#whiteboard(node);
   // V6 slice 15: the opaque custom block form with its fallback text; host renderers never run here.
   case "breditor/custom-block":{const block=this.#ids?` data-rich-block="${escapeHtmlAttribute(String(p["block-id"]))}"`:"",fallback=p["custom-fallback"];
    return `<div class="breditor-custom-block"${block} data-custom-kind="${escapeHtmlAttribute(String(p["custom-kind"]))}" data-custom-revision="${String(p["custom-revision"])}" data-custom-attributes="${escapeHtmlAttribute(String(p["custom-attributes"]))}" style="white-space:pre-wrap">${typeof fallback==="string"?escapeHtmlText(fallback):""}</div>`;}
   // V4 page break: the live marker's attributes minus editing affordances (`break-after:page`).
   case "breditor/table-of-contents":{const level=p["max-level"];// A raw tag escaped text can never contain (every `<` in text is escaped), resolved in #body.
    return `<breditor-contents-block data-level="${typeof level==="number"&&Number.isInteger(level)&&level>=1&&level<=6?level:6}"></breditor-contents-block>`;}
   case "breditor/page-break":return `<div${this.#blockAttributes(node,false)}${this.#ids?` data-rich-page-break="${escapeHtmlAttribute(String(p["block-id"]))}"`:""}${pageBreakAttributes(this.#pageBreak).map(a=>` ${a.name}="${escapeHtmlAttribute(a.value)}"`).join("")}></div>`;
   // Native disclosure: `open` mirrors persisted state; readers may toggle the static output freely.
   case "breditor/details":return `<details${this.#blockAttributes(node,false)}${this.#ids?` data-rich-details="${escapeHtmlAttribute(String(p["block-id"]))}"`:""}${p["details-open"]===true?' open=""':""}>${inner()}</details>`;
   // V6 document title: a marked plain-text level-1 heading.
   case "breditor/document-title":return `<h1${this.#blockAttributes(node,true)} data-breditor-document-title="">${node.children.length?this.#inlineChildren(node):"<br>"}</h1>`;
   case "breditor/details-summary":return `<summary${this.#blockAttributes(node,true)}>${node.children.length?inner():"<br>"}</summary>`;
   case "breditor/image":return this.#image(node);
   case "breditor/table":return this.#table(node);
  }
  // Unreachable: admission only produces grammar types handled above.
  return this.#fail("unknown-node","Unhandled node type",node.path);
 }
 /**
  * V6 embed, inert: provider videos and pages are links (never iframes), asset media resolve through `resolveAsset`
  * as `<video>`/`<audio controls>`, math and Mermaid keep their source as code, and HTML snippets are not
  * written (a static page has no host renderer opt-in): their title or an empty marker stands in.
  */
 #whiteboard(node:Element):string {
  const prefixed=(e:Element):Parameters<typeof readWhiteboard>[0]=>({kind:"element",type:e.type,properties:Object.fromEntries(Object.entries(e.properties).map(([k,v])=>[`breditor/${k}`,v])),
   children:e.children.map(c=>c.kind==="element"?prefixed(c):c) as never});
  const stored=prefixed(node);let board;
  try{board=readWhiteboard(stored);}catch{return this.#fail("property","Whiteboard outside the rich contract",node.path);}
  const block=this.#ids?` data-rich-block="${escapeHtmlAttribute(board.id)}"`:"";
  return `<figure data-breditor-whiteboard=""${block} data-board-height="${board.height}">${exportWhiteboardSvg(board,{stored:whiteboardStoredProperties(stored)})}<figcaption>${escapeHtmlText(board.title)}</figcaption></figure>`;
 }
 #embed(node:Element):string {
  const p=node.properties,kind=String(p["embed-kind"]),title=typeof p["title"]==="string"?p["title"]:undefined;
  const block=this.#ids?` data-rich-block="${escapeHtmlAttribute(String(p["block-id"]))}"`:"";
  // Placement: the alignment (checked by the embed law at admission) and only a host-declared style token.
  const align=typeof p["align"]==="string"?` data-breditor-embed-align="${escapeHtmlAttribute(p["align"])}"`:"";
  if(align)this.#hasEmbedAlign=true;
  const style=typeof p["style"]!=="string"?"":this.#embedStyles.has(p["style"])?` data-breditor-embed-style="${escapeHtmlAttribute(p["style"])}"`:` data-embed-style-state="unavailable"`;
  const open=`${block} data-breditor-embed="${escapeHtmlAttribute(kind)}"${title!==undefined?` title="${escapeHtmlAttribute(title)}"`:""}${align}${style}`;
  const link=(url:string)=>`<a href="${escapeHtmlAttribute(url)}" rel="noopener noreferrer">${escapeHtmlText(title??url)}</a>`;
  if(kind==="video"&&typeof p["provider"]==="string"){
   const url=providerUrl(p["provider"],String(p["provider-media"]),String(p["provider-id"]),typeof p["start"]==="number"?p["start"]:undefined)!;
   return `<figure${open}>${link(url)}</figure>`;
  }
  if(kind==="iframe")return `<figure${open}>${link(String(p["url"]))}</figure>`;
  if(kind==="math"&&this.#equationNumbers){const n=++this.#equations;return `<pre${open} data-equation-number="${n}"><code class="language-latex">${escapeHtmlText(String(p["source"]))}</code><span class="breditor-equation-number">(${n})</span></pre>`;}
  if(kind==="math"||kind==="mermaid")return `<pre${open}><code class="language-${kind==="math"?"latex":"mermaid"}">${escapeHtmlText(String(p["source"]))}</code></pre>`;
  if(kind==="html")return `<div${open}>${title!==undefined?escapeHtmlText(title):""}</div>`;
  const resolve=(prefix:string):string|undefined=>{
   if(!this.#resolve||typeof p[`${prefix}asset-id`]!=="string")return undefined;
   try{const value=this.#resolve(Object.freeze({image:String(p["block-id"]),asset:String(p[`${prefix}asset-id`]),generation:String(p[`${prefix}asset-generation`])}));return typeof value==="string"?staticImageUrl(value):undefined;}catch{return undefined;}
  };
  const src=resolve(""),poster=kind==="video"?resolve("poster-"):undefined,captions=kind==="video"?resolve("captions-"):undefined;
  const size=kind==="video"&&typeof p["width"]==="number"?` width="${String(p["width"])}" height="${String(p["height"])}"`:"";
  const track=captions?`<track kind="captions" srclang="${escapeHtmlAttribute(String(p["captions-language"]))}" src="${escapeHtmlAttribute(captions)}">`:"";
  return `<${kind}${open} controls=""${src?` src="${escapeHtmlAttribute(src)}"`:""}${poster?` poster="${escapeHtmlAttribute(poster)}"`:""}${size} data-asset-state="${src?"ready":"unresolved"}">${track}${title!==undefined?escapeHtmlText(title):""}</${kind}>`;
 }
 #image(node:Element):string {
  const p=node.properties,binding=Object.freeze({image:String(p["image-id"]),asset:String(p["asset-id"]),generation:String(p["asset-generation"])});
  let state:StaticImageState="unresolved",src:string|undefined,reference="";
  const url=p["image-src"];
  if(typeof url==="string"){
   // V6 reference image: only an admitted origin is loaded, never through resolveAsset.
   if(richImageReferenceAdmitted(url,this.#references)){src=url;state="ready";}else state="blocked";
   reference=` referrerpolicy="no-referrer" loading="lazy"`;
  }else if(this.#resolve){
   try{
    const value=this.#resolve(binding);
    if(typeof value==="string"){src=staticImageUrl(value);state=src?"ready":"rejected";}
    else if(value!==undefined&&value!==null)state="unresolved";
   }catch{state="error";}
  }
  this.images.push({image:binding.image,state});
  const size=typeof p["width"]==="number"?` width="${String(p["width"])}" height="${String(p["height"])}"`:"";
  const caption=node.children.length?`<figcaption>${node.children.map(child=>this.#flow(child)).join("")}</figcaption>`:"";
  const block=this.#ids?` data-rich-block="${escapeHtmlAttribute(String(p["block-id"]))}"`:"";
  const sources=src&&typeof url!=="string"?responsiveImageSourceSet(this.#renditions,binding,p["width"],staticImageUrl):undefined;
  const responsive=sources?` srcset="${escapeHtmlAttribute(sources.srcset)}" sizes="${escapeHtmlAttribute(sources.sizes)}"`:"";
  const image=`<img alt="${escapeHtmlAttribute(String(p["alt-text"]))}"${size}${src?` src="${escapeHtmlAttribute(src)}"`:""}${responsive}${reference}>`;
  // V6 slice 6: a wrapped or inline image (block, the default, writes nothing).
  const code=p["image-layout"],layout=typeof code==="number"&&code>1?richImageLayouts[code-1]:undefined;
  if(layout)this.hasImageLayout=true;
  const arrangement=layout?` data-rich-image-layout="${layout}"`:"";
  return `<figure${block} data-rich-image="${escapeHtmlAttribute(binding.image)}"${arrangement} data-asset-state="${state}">${this.#imageLink(p,image)}${caption}</figure>`;
 }
 /** V4: the link wraps the image only, with the inline `safeLinkV1` attribute set. */
 #imageLink(p:Readonly<Record<string,unknown>>,image:string):string {
  const href=p["image-href"];if(typeof href!=="string")return image;
  const attributes=this.#linkPolicy===2?imageLinkRenderAttributesV2(href,p["image-link-new-window"]===true):imageLinkRenderAttributesV1(href,p["image-link-new-window"]===true);
  if(attributes[0]?.name!=="href"||attributes[0].value!==href)return image;
  return `<a data-rich-image-link="" class="breditor-image-link"${attributes.map(a=>` ${a.name}="${escapeHtmlAttribute(a.value)}"`).join("")}>${image}</a>`;
 }
 /** V6 slice 4: the same presentation data attributes as the live renderer. */
 #presentation(properties:Readonly<Record<string,unknown>>,cell:boolean):string{
  const attributes=presentationAttributes(properties,cell);
  if(attributes.length)this.hasTablePresentation=true;
  return attributes.map(([name,token])=>` ${name}="${escapeHtmlAttribute(token)}"`).join("");
 }
 #table(node:Element):string {
  const tableId=String(node.properties["table-id"]);
  const geometry=resolveTableGeometry(tableId,node,(code,message,suffix)=>this.#fail(code,message,`${node.path}${suffix}`));
  for(const conflict of geometry.conflicts)this.inactiveMerges.push({table:tableId,...conflict});
  if(geometry.rows.length===0||geometry.columns.length===0){this.hiddenTables.push(tableId);return "";}
  // V4: a trailing caption paragraph. <caption> must be the table's first child; it is
  // shown after the rows (`caption-side:bottom`), exactly like the live renderer.
  const last=node.children[node.children.length-1],captionNode=last?.kind==="element"&&last.type==="breditor/paragraph"?last:undefined;
  // V6 slice 4: a stored `caption-side` top shows it above the rows.
  const caption=captionNode?`<caption data-rich-table-caption="${escapeHtmlAttribute(tableId)}" style="caption-side:${captionAbove(node.properties)?"top":"bottom"}">${this.#flow(captionNode)}</caption>`:"";
  const bodies=new Map<string,Element>();
  for(const row of node.children)if(row.kind==="element")for(const cell of row.children)if(cell.kind==="element")bodies.set(cellKey({table:tableId,row:String(row.properties["row-id"]),column:String(cell.properties["column-id"])}),cell);
  const block=this.#ids?` data-rich-block="${escapeHtmlAttribute(String(node.properties["block-id"]))}"`:"";
  const look=this.#presentation(node.properties,false);
  // V6 slice 5: a layout table is presentational for assistive technology.
  const role=node.properties["table-role"]===richLayoutTableRoleCode?' role="presentation"':"";
  let html=`<table${block} data-rich-table="${escapeHtmlAttribute(tableId)}"${role}${look}>${caption}<colgroup>`;
  for(const column of geometry.columns)html+=`<col style="width:${column.width}px">`;
  html+="</colgroup>";
  const head=this.print?headerRows(geometry,bodies):0;
  if(head===0)html+="<tbody>";else html+="<thead>";
  for(const [index,row] of geometry.rows.entries()){
   if(head>0&&index===head)html+="</thead><tbody>";
   html+="<tr>";
   for(const column of geometry.columns){
    const cell=geometry.cells.get(`${row}\u0000${column.id}`)!;
    if(cellKey(cell.base)!==cellKey(cell.master))continue;
    const base=bodies.get(cellKey(cell.base))!,tag=base.properties["header"]===true?"th":"td";
    const open=`<${tag} rowspan="${cell.rowSpan}" colspan="${cell.columnSpan}"${this.#ids?` data-rich-cell="${escapeHtmlAttribute(cellKey(cell.base))}"`:""}${this.#presentation(base.properties,true)}>`;
    // V6 slice 17: the anchor cell's stored General HTML attributes (a covered cell's are not written).
    const stored=base.properties["html-attributes"];
    html+=typeof stored==="string"?mergeHtmlStartTag(open,tag,stored)[0]:open;
    for(const source of cell.sources){
     const original=bodies.get(cellKey(source));if(!original)continue;
     html+=`<div data-source-cell="${escapeHtmlAttribute(JSON.stringify(source))}">${original.children.map(child=>this.#flow(child)).join("")}</div>`;
    }
    html+=`</${tag}>`;
   }
   html+="</tr>";
  }
  return `${html}</tbody></table>`;
 }
}

const cellKey=(cell:Cell):string=>JSON.stringify([cell.table,cell.row,cell.column]);
/**
 * Print mode: the number of leading rows that form a repeatable header group: the longest run of leading
 * rows in which the cell covering every slot is a header cell (`header: true` on the covering master) and
 * no such cell continues below the run. At least one body row always remains. Zero means the table has
 * no header group (all rows stay in `<tbody>`).
 */
function headerRows(geometry:{readonly rows:readonly string[];readonly columns:readonly Column[];readonly cells:ReadonlyMap<string,Resolved>},bodies:ReadonlyMap<string,Element>):number{
 let count=0,reach=-1;
 for(const [index,row] of geometry.rows.entries()){
  if(index===geometry.rows.length-1)return count;
  for(const column of geometry.columns){
   const cell=geometry.cells.get(`${row}\u0000${column.id}`),master=cell&&geometry.cells.get(`${cell.master.row}\u0000${cell.master.column}`);
   if(!master||bodies.get(cellKey(master.base))?.properties["header"]!==true)return count;
   reach=Math.max(reach,geometry.rows.indexOf(master.base.row)+master.rowSpan-1);
  }
  if(reach<=index)count=index+1;
 }
 return count;
}

// ---------------------------------------------------------------------------------------
// Table geometry: a direct port of Rust `TableShape::resolve` (rich_content/table_geometry.rs)
// and the `table_view` property admission in `ast_properties.rs`. Deterministic for any
// record order; inactive merges keep content in their base cells.

interface Region {id:string;stamp:readonly [bigint,bigint,bigint];rows:readonly string[];columns:readonly string[];rowStart:number;rowEnd:number;columnStart:number;columnEnd:number}
type Fail=(code:string,message:string,pathSuffix:string)=>never;
const unique=(values:readonly string[])=>new Set(values).size===values.length;

function interval(current:readonly string[],context:readonly string[],start:number,end:number):[number,number]|StaticMergeConflictReason {
 const members=context.slice(start,end+1),positions=new Map(current.map((id,index)=>[id,index]));
 const surviving=members.flatMap(id=>positions.has(id)?[positions.get(id)!]:[]);
 if(!surviving.length)return "axes-deleted";
 for(let index=1;index<surviving.length;index++)if(surviving[index-1]!>=surviving[index]!)return "axes-reordered";
 const first=surviving[0]!,last=surviving[surviving.length-1]!,known=new Set(context),inside=new Set(members);
 for(let index=first;index<=last;index++){const id=current[index]!;if(known.has(id)&&!inside.has(id))return "old-axis-moved-inside";}
 return [first,last];
}

/** @internal Resolve one admitted table node into visible geometry. */
export function resolveTableGeometry(table:string,node:{readonly properties:Readonly<Record<string,unknown>>;readonly children:readonly unknown[]},fail:Fail):{rows:string[];columns:Column[];cells:Map<string,Resolved>;conflicts:{merge:string;reason:StaticMergeConflictReason}[]} {
 const p=node.properties,records=p["columns"];
 if(!Array.isArray(records)||records.length>128)fail("table","Table columns must be an array of at most 128 records",'.properties["breditor/columns"]');
 const columns=(records as unknown[]).map((record,index):Column=>{
  const at=`.properties["breditor/columns"][${index}]`;
  if(!isRecord(record)||Object.keys(record).length!==2)fail("table","Column record must be {id, width}",at);
  const id=own(record,"id"),width=own(record,"width");
  if(typeof id!=="string"||!identity.test(id))fail("table","Invalid table column identity",at);
  if(typeof width!=="number"||!Number.isSafeInteger(width)||width<32||width>4096)fail("table","Column width outside 32–4096",at);
  return {id,width};
 });
 // A V4 caption paragraph (always last) is not a row.
 const all=node.children as readonly Element[],tail=all[all.length-1],rowNodes=tail?.type==="breditor/paragraph"?all.slice(0,-1):all;
 if(rowNodes.length>256||rowNodes.length*columns.length>4096)fail("table","Table exceeds its row or base-cell ceiling","");
 const rows=rowNodes.map((row,rowIndex)=>{
  if(row.children.length!==columns.length)fail("table","Row must contain exactly one base cell per column",`.children[${rowIndex}]`);
  row.children.forEach((cell,index)=>{if(cell.kind!=="element"||cell.properties["column-id"]!==columns[index]!.id)fail("table","Base cell order must match stable table column order",`.children[${rowIndex}].children[${index}]`);});
  return String(row.properties["row-id"]);
 });
 const columnIds=columns.map(column=>column.id);
 if(!unique(rows)||!unique(columnIds))fail("table","Table axes must be unique","");
 const mergeRecords=p["merges"],retractedRecords=p["retracted-merges"];
 if(!Array.isArray(mergeRecords)||mergeRecords.length>256)fail("table","Merges must be an array of at most 256 records",'.properties["breditor/merges"]');
 if(!Array.isArray(retractedRecords)||retractedRecords.length>256)fail("table","Retracted merges must be an array of at most 256 identities",'.properties["breditor/retracted-merges"]');
 const fields=["id","lamport","writer","counter","rows","columns","first-row","last-row","first-column","last-column"];
 const regions=(mergeRecords as unknown[]).map((record,index):Region=>{
  const at=`.properties["breditor/merges"][${index}]`;
  if(!isRecord(record)||Object.keys(record).length!==fields.length||fields.some(field=>!Object.hasOwn(record,field)))fail("table","Merge record must contain exactly its declared fields",at);
  const string=(key:string)=>{const value=own(record,key);if(typeof value!=="string"||!identity.test(value))fail("table","Invalid merge identity field",at);return value;};
  const word=(key:string)=>{const value=own(record,key);if(typeof value!=="string"||!canonicalU64.test(value)||BigInt(value)>U64_MAX)fail("table","Causal words must be canonical unsigned decimal strings",at);return BigInt(value);};
  const axes=(key:string,max:number)=>{const value=own(record,key);if(!Array.isArray(value)||value.length>max||value.some(item=>typeof item!=="string"||!identity.test(item)))fail("table","Invalid merge axis context",at);return value as string[];};
  const id=string("id"),lamport=word("lamport"),writer=word("writer"),counter=word("counter");
  if(writer===0n)fail("table","Merge writer cannot be zero",at);
  const contextRows=axes("rows",256),contextColumns=axes("columns",128);
  if(contextRows.length*contextColumns.length>4096||!unique(contextRows)||!unique(contextColumns))fail("table","Invalid merge context shape",at);
  const rowStart=contextRows.indexOf(string("first-row")),rowEnd=contextRows.indexOf(string("last-row")),columnStart=contextColumns.indexOf(string("first-column")),columnEnd=contextColumns.indexOf(string("last-column"));
  if(rowStart<0||rowEnd<0||columnStart<0||columnEnd<0||rowStart>rowEnd||columnStart>columnEnd||(rowStart===rowEnd&&columnStart===columnEnd))fail("table","Invalid captured merge bounds",at);
  return {id,stamp:[lamport,writer,counter],rows:contextRows,columns:contextColumns,rowStart,rowEnd,columnStart,columnEnd};
 });
 for(let index=1;index<regions.length;index++)if(regions[index-1]!.id>=regions[index]!.id)fail("table","Merge records must have unique ascending identity order",'.properties["breditor/merges"]');
 const retracted=(retractedRecords as unknown[]).map((value,index)=>{if(typeof value!=="string"||!identity.test(value))fail("table","Invalid retracted merge identity",`.properties["breditor/retracted-merges"][${index}]`);return value;});
 for(let index=1;index<retracted.length;index++)if(retracted[index-1]!>=retracted[index]!)fail("table","Merge retractions must have unique ascending identity order",'.properties["breditor/retracted-merges"]');
 const compare=(left:Region,right:Region):number=>{
  for(let index=0;index<3;index++){const a=left.stamp[index]!,b=right.stamp[index]!;if(a!==b)return a<b?1:-1;}
  return left.id<right.id?1:left.id>right.id?-1:0;
 };
 const ordered=regions.filter(region=>!retracted.includes(region.id)).sort(compare);
 const cells=new Map<string,Resolved>(),grid:Resolved[]=[];
 for(const row of rows)for(const column of columnIds){const base={table,row,column};const cell={base,master:base,rowSpan:1,columnSpan:1,sources:[base]};grid.push(cell);cells.set(`${row}\u0000${column}`,cell);}
 const occupied=new Array<boolean>(grid.length).fill(false),conflicts:{merge:string;reason:StaticMergeConflictReason}[]=[];
 for(const region of ordered){
  const r=interval(rows,region.rows,region.rowStart,region.rowEnd),c=typeof r==="string"?r:interval(columnIds,region.columns,region.columnStart,region.columnEnd);
  if(typeof r==="string"||typeof c==="string"){conflicts.push({merge:region.id,reason:typeof r==="string"?r:c as StaticMergeConflictReason});continue;}
  const [firstRow,lastRow]=r,[firstColumn,lastColumn]=c;
  if(firstRow===lastRow&&firstColumn===lastColumn){conflicts.push({merge:region.id,reason:"singleton"});continue;}
  const indices:number[]=[];
  for(let row=firstRow;row<=lastRow;row++)for(let column=firstColumn;column<=lastColumn;column++)indices.push(row*columnIds.length+column);
  if(indices.some(index=>occupied[index])){conflicts.push({merge:region.id,reason:"overlap"});continue;}
  const masterIndex=firstRow*columnIds.length+firstColumn,master=grid[masterIndex]!.base,sources=indices.map(index=>grid[index]!.base);
  for(const index of indices){occupied[index]=true;const cell=grid[index]!;Object.assign(cell,{master,sources:[],rowSpan:0,columnSpan:0});}
  Object.assign(grid[masterIndex]!,{rowSpan:lastRow-firstRow+1,columnSpan:lastColumn-firstColumn+1,sources});
 }
 return {rows,columns,cells,conflicts};
}
