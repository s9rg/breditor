// Render only the admitted Rust AST and its derived non-destructive table geometry.
import {provisionalInputStyles} from "./selection.js";
import {applyPageRunning} from "./page_running.js";
import {applyImageReference,checkedImageReferencePolicy,imageReferenceOf,type RichImageReferencePolicy} from "./image_reference.js";
import {richEditableRangeFormat,richEditableRangeIdProperty} from "./editable_range.js";
import type {FormatLiteral,RichCell,RichView} from "./core.js";
import {cellKey,id,property,sourceCell,text,type AstNode,type ElementNode,type RichPresentationModel,type TextNode,isSkipItem} from "./model.js";
import {requireRichInlinePresentation,richInlineRecipes,richInlinePresentationHasFootnotes,richInlinePresentationHasRuby,type RichInlinePresentation} from "./inline_presentation.js";
import {createFootnoteMarker,createFootnotesSection,groupFootnoteRuns,hasFootnoteRuns,placeFootnotesSection,type RichFootnote} from "./footnote.js";
import {createRubyElement,groupRubyRuns} from "./ruby.js";
import {applyBlockLayout} from "./block_layout_presentation.js";
import {applyListNumbering,bulletStyleOf,explicitBulletListMarker,isListContainer,listItemValueOf} from "./list_numbering_presentation.js";
import {captionAbove,presentationAttributes} from "./table_presentation.js";
import {richLayoutTableRoleCode} from "./layout_table.js";
import {legalListAttribute,legalListMarkerAttribute,legalListMarkers} from "./list_structure.js";
import {wrapImageLink} from "./image_link.js";
import {applyImageLayout} from "./image_layout.js";
import {groupMergeFieldRuns,richMergeFieldClass,richTemplateSlotClass,templateSlotOf} from "./templates.js";
import {createMentionChip,groupMentionRuns} from "./mention.js";
import {requireRichMentionRenderer,richMentionChipPresentation,type RichMentionRenderer} from "./mention_presentation.js";
import {createPageBreakElement,richPageBreakKind} from "./page_break.js";
import {createTableOfContentsElement,richTableOfContentsKind} from "./table_of_contents.js";
import {createHtmlCommentElement,hasHtmlCommentAnchor,richHtmlCommentKind,wrapHtmlCommentAnchor} from "./html_comment.js";
import {createNoteMarker,createNotesElement,noteReferenceOf,richNoteNumbering,richNoteReferenceFormat,richNotesKind,type RichNoteNumbering} from "./notes.js";
import {applyLiveHtmlAttributes,createHtmlBlockElement,htmlAttributesOf,htmlBlockName,htmlInlineStack,richHtmlBlockKind,wrapHtmlInline} from "./general_html.js";
import {createCrossReference,crossReferenceTargets,crossReferenceUnits} from "./cross_references.js";
import {createEmbedElement,groupInlineMathRuns,renderInlineMathIsland,embedFields,requireRichEmbedHost,richEmbedClass,richEmbedKind,type RichEmbedHost} from "./embed.js";
import {createCustomBlockElement,richCustomBlockClass,richCustomBlockKind} from "./custom_block.js";
import {richWhiteboardKind} from "./whiteboard.js";
import {createWhiteboardFigure} from "./whiteboard_svg.js";
import {anchorOf,bookmarkAttributes,bookmarkNames,bookmarkOf,internalLinkAttributes,internalLinkOf,richBookmarkAnchorFormat} from "./bookmark.js";
import {resolveRichUi,type RichUiLocale,type RichUiOptions} from "./ui_locale.js";
import {richTaskCheckLabel} from "./task_check_label.js";
import {applyWritingSuggestions,isLongPlainAsciiToken,longTokenAttribute} from "./plain_text_render.js";
import {richLinkPolicyVersionOfPresentation} from "./standard_inline_v1.js";
export const structuralBlockStylesV2=`${provisionalInputStyles}
[data-breditor-rich] [data-rich-text]{white-space:pre-wrap;min-height:1em}
[data-breditor-rich] p[${longTokenAttribute}]{font-kerning:none}
[data-breditor-rich] blockquote{border-left:3px solid #9dbbb0;margin:12px 0;padding:1px 16px}
[data-breditor-rich] pre{font-family:ui-monospace,monospace;background:#f1f5f2;padding:12px;overflow:auto}
[data-breditor-rich] [data-task-list]{list-style:none;padding-left:12px}
[data-breditor-rich] [data-rich-task]{display:grid;grid-template-columns:var(--breditor-task-control-size,24px) minmax(0,1fr);gap:8px;margin:8px 0}
[data-breditor-rich] input[data-task-check]{inline-size:var(--breditor-task-control-size,18px);block-size:var(--breditor-task-control-size,18px);margin:4px 0}
[data-breditor-rich] [data-task-body]>:first-child{margin-top:0}
[data-breditor-rich] button[data-select-cell]{min-inline-size:24px;min-block-size:24px}
@media (pointer:coarse){[data-breditor-rich] [data-rich-task]{--breditor-task-control-size:44px}}
[data-breditor-rich] hr{border:0;border-top:2px solid #9dbbb0;margin:16px 0}
[data-breditor-rich] details[data-rich-details]{border:1px solid #c9d8d2;border-radius:6px;margin:12px 0;padding:4px 12px}
[data-breditor-rich] summary[data-rich-text]{font-weight:600;cursor:text;padding:4px 0}
[data-breditor-rich] details[data-rich-details][open]>summary[data-rich-text]{border-bottom:1px solid #e3ece8;margin-bottom:4px}
[data-breditor-rich] h1[data-document-title][data-document-title-empty]::before{content:attr(${"data-document-title-placeholder"});color:GrayText;pointer-events:none;float:inline-start;block-size:0}`;
/** V6 document title: the localized placeholder shown while the title is empty. */
export const documentTitlePlaceholderAttribute="data-document-title-placeholder";
export const richTableScrollStyles=`[data-rich-table-scroll]{max-inline-size:100%;contain:inline-size;overflow-x:auto}[data-rich-table-scroll-controls]{display:flex;justify-content:end;gap:4px}[data-rich-table-scroll-controls][hidden]{display:none}[data-rich-table-scroll-controls] button[aria-disabled=true]{opacity:.48;cursor:default}[data-rich-table-scroll-controls] button:focus-visible{outline:2px solid Highlight;outline-offset:2px}@media (pointer:coarse){[data-rich-table-scroll-controls] button{min-inline-size:44px;min-block-size:44px}}@media print{[data-rich-table-scroll]{contain:none;overflow:visible}[data-rich-table-scroll-controls]{display:none}}`;
export interface AssetBinding {image:string;asset:string;generation:string}
export interface RenderOptions {
 resolveAsset?:(binding:AssetBinding)=>string|undefined|Promise<string|undefined>;
 /** Rich V6 reference images: the origins the editor may load `image-src` URLs from. Without it (or for
  * another origin) a reference image renders as a placeholder; `resolveAsset` is never asked. */
 imageReferencePolicy?:RichImageReferencePolicy;
 inlineTag?:(format:FormatLiteral)=>"span"|"strong"|"em"|"code";
 inlinePresentation?:RichInlinePresentation;
 /** Chrome catalog; only the V4 page-break marker label (`pageBreakLabel`) reads it. */
 ui?:RichUiOptions;
 /** Rich V4 bookmarks and internal links: bookmarked blocks get `id="bm-<name>"` and
  * `data-rich-bookmark`, internal links `href="#bm-<name>"` (or `data-rich-link-broken` when no block
  * carries the name). The controller sets it for a V4 owner; omitted keeps V1–V3 output exact. */
 bookmarks?:boolean;
 /** Opt-in legal multi-level numbering (`1.`, `1.2.`, `1.2.3.`) for every nested ordered list, derived
  * at render time from admitted structure and starts (see `legalListMarkers`); presentation only,
  * never stored. Omitted keeps the existing output exact, except for rich V6 chains that store
  * legal numbering (`breditor/list-legal`), which are always numbered this way. */
 legalListNumbering?:boolean;
 /** Opt-in horizontal table viewports for narrow editor layouts. */
 scrollableTables?:boolean;
 /** Optional V4 mention chip decoration (display text, title, classes, host data); sanitized and
  * presentation only — the chip text stays the stored `@label` (see `mention_presentation.ts`). */
 mentionPresentation?:RichMentionRenderer;
 /** Rich V6 embeds: host opt-in players and renderers per kind (see `RichEmbedHost`); omitted renders every embed
  * as an inert placeholder. */
 embeds?:RichEmbedHost;
}
const resolvedUi=new WeakMap<object,RichUiLocale>();
/** Resolve (and cache per options object) the catalog that labels rendered chrome. */
function renderUi(options:RenderOptions):RichUiLocale{
 const ui=options.ui;if(ui===undefined)return resolveRichUi();
 let locale=resolvedUi.get(ui);if(!locale){locale=resolveRichUi(ui);resolvedUi.set(ui,locale);}
 return locale;
}
/** Validate opt-in presentation before publishing host DOM. Legacy callbacks stay separate. */
const embedSignatures=new WeakMap<HTMLElement,string>(),embedHosts=new WeakMap<object,number>();let embedHostCount=0;
/** What an embed element shows: its block, fields, host options object and labels. */
function embedSignature(node:ElementNode,host:RichEmbedHost|undefined,labels:object):string{
 let hostId=0;if(host){hostId=embedHosts.get(host)??++embedHostCount;embedHosts.set(host,hostId);}
 return JSON.stringify([id(node),hostId,embedFields(node),labels]);
}
/**
 * Replace `parent`'s children with `next` without detaching a child that stays: stale children are removed first,
 * then every new child is inserted before the first kept one. A kept embed (an iframe or media element) is never
 * removed from the document, so it does not reload.
 */
function reconcileChildren(parent:HTMLElement,next:readonly Node[]):void{
 const keep=new Set(next);
 for(const child of [...parent.childNodes])if(!keep.has(child))child.remove();
 let cursor=parent.firstChild;
 for(const node of next){if(node===cursor){cursor=cursor.nextSibling;continue;}parent.insertBefore(node,cursor);}
 while(cursor){const following=cursor.nextSibling;cursor.remove();cursor=following;}
}
export function requireRenderOptions(value:RichPresentationModel,options:RenderOptions):void {
 if(options.legalListNumbering!==undefined&&typeof options.legalListNumbering!=="boolean")throw new TypeError("legalListNumbering must be a boolean");
 if(options.scrollableTables!==undefined&&typeof options.scrollableTables!=="boolean")throw new TypeError("scrollableTables must be a boolean");
 requireRichMentionRenderer(options.mentionPresentation);
 checkedImageReferencePolicy(options.imageReferencePolicy);
 requireRichEmbedHost(options.embeds);
 if(options.inlinePresentation){if(options.inlineTag)throw new TypeError("Use either inlinePresentation or inlineTag, not both");requireRichInlinePresentation(options.inlinePresentation,value.schema);}
}
/** A lone LF at the very end of a `pre-wrap` text block creates no line box after it, so Chromium
 * and WebKit canonicalize a caret after it to the position before it (their `beforeinput` target
 * ranges point before the LF, so typed text landed before the break) and no engine shows the new
 * empty line. The live renderer appends this presentation-only `<br>` to such a block: it has no
 * text, so Range.toString, textContent and the text-node walkers in selection.ts ignore it, and
 * model offsets, search, composition reconcile and clipboard are unchanged. Static output omits it. */
export const trailingBreakAttribute="data-rich-trailing-break";
export function endsWithLineBreak(children:readonly AstNode[]):boolean {
 const last=children[children.length-1];return last?.kind==="text"&&last.text.endsWith("\n");
}
function appendTrailingBreak(target:HTMLElement,node:ElementNode):void {
 if(!endsWithLineBreak(node.children))return;
 const anchor=target.ownerDocument.createElement("br");anchor.setAttribute(trailingBreakAttribute,"");target.append(anchor);
}
const assetBindings=new WeakMap<HTMLElement,{bitmap:HTMLImageElement;binding:AssetBinding;attempt:number}>();
function resolveImage(figure:HTMLElement,options:RenderOptions):void {
 const record=assetBindings.get(figure);if(!record)return;
 const attempt=++record.attempt,{bitmap,binding}=record;
 const live=()=>assetBindings.get(figure)===record&&record.attempt===attempt&&figure.isConnected;
 const apply=(url:string|undefined):void=>{if(!live())return;if(url){bitmap.src=url;figure.dataset["assetState"]="ready";}else if(!bitmap.hasAttribute("src"))figure.dataset["assetState"]="unresolved";};
 try{
  const resolved=options.resolveAsset?.({...binding});
  if(typeof resolved==="string"){bitmap.src=resolved;figure.dataset["assetState"]="ready";}
  else if(resolved)void Promise.resolve(resolved).then(apply).catch(()=>{if(live()&&!bitmap.hasAttribute("src"))figure.dataset["assetState"]="error";});
  else if(!bitmap.hasAttribute("src"))figure.dataset["assetState"]="unresolved";
 }catch{if(!bitmap.hasAttribute("src"))figure.dataset["assetState"]="error";}
}
/** Retry only current immutable image bindings. Text, selection, composition and Rust history are
 * untouched. Per-element attempts fence a delayed resolver after replacement/removal/refresh. */
export function refreshAssets(surface:HTMLElement,options:RenderOptions):void {
 for(const figure of surface.querySelectorAll<HTMLElement>("figure[data-rich-image]"))resolveImage(figure,options);
}
/** Presentation-only marking of editable regions; never a document property or an enforcement mechanism. */
export function applyRestrictedPresentation(surface:HTMLElement,value:RichPresentationModel):void {
 const restricted=value.view.restricted;
 surface.toggleAttribute("data-rich-restricted",!!restricted);
 const editable=new Set(restricted?.editable??[]),cells=new Set<string>();
 // Table cells and rows render without a block id: mark their base cells instead.
 for(const block of editable){
  const node=value.nodes.get(block),parts=node?.type==="breditor/table-row"?node.children.filter(child=>child.kind==="element").map(child=>id(child as ElementNode)):node?.type==="breditor/table-cell"?[block]:[];
  for(const part of parts){const cell=sourceCell(value,part);if(cell)cells.add(cellKey(cell));}
 }
 const blockSelector=editable.size?"[data-rich-block]":"[data-rich-block][data-rich-editable-region]";
 const cellSelector=cells.size?"[data-rich-cell]":"[data-rich-cell][data-rich-editable-region]";
 for(const element of surface.querySelectorAll<HTMLElement>(blockSelector))element.toggleAttribute("data-rich-editable-region",editable.has(element.dataset["richBlock"]??""));
 for(const element of surface.querySelectorAll<HTMLElement>(cellSelector))element.toggleAttribute("data-rich-editable-region",cells.has(element.dataset["richCell"]??""));
}
/** Default marking for `data-rich-editable-region` under `data-rich-restricted`; hosts may restyle. */
export const richRestrictedEditingStyles="[data-rich-restricted] [data-rich-editable-region],[data-rich-restricted] .breditor-editable-range{outline:1px dashed color-mix(in srgb,Highlight 70%,transparent);outline-offset:2px;background:color-mix(in srgb,Highlight 8%,transparent)}";
/** Apply native editability and navigation policy to the surface and its editing islands. */
export function applyEditingPolicy(surface:HTMLElement,readOnly:boolean):void {
 surface.contentEditable=readOnly?"false":"true";surface.setAttribute("aria-readonly",String(readOnly));
 for(const link of surface.querySelectorAll<HTMLElement>("a[data-rich-image-link]")){if(readOnly)link.removeAttribute("tabindex");else link.tabIndex=-1;}
 for(const link of surface.querySelectorAll<HTMLAnchorElement>("a[data-rich-embed-link][href]"))link.tabIndex=readOnly?0:-1;
 // Footnote markers (opt-in extension) are inert while editing, ordinary links when read-only.
 for(const link of surface.querySelectorAll<HTMLElement>("sup[data-rich-footnote-ref]>a,sup[data-rich-note-ref]>a[href],section[data-rich-notes] a[role=doc-backlink]")){if(readOnly)link.removeAttribute("tabindex");else link.tabIndex=-1;}
 if(readOnly)surface.tabIndex=0;else surface.removeAttribute("tabindex");
 for(const caption of surface.querySelectorAll<HTMLElement>("figcaption"))caption.contentEditable=readOnly?"false":"true";
 for(const check of surface.querySelectorAll<HTMLInputElement>("input[data-task-check]"))check.disabled=readOnly;
}
const tableScrollCleanup=new WeakMap<HTMLElement,()=>void>();
export function releaseRichTableScroll(surface:HTMLElement):void{
 tableScrollCleanup.get(surface)?.();
 tableScrollCleanup.delete(surface);
}
function refreshTableScroll(viewport:HTMLElement,controls:HTMLElement):void {
 const distance=viewport.scrollWidth-viewport.clientWidth;
 controls.hidden=distance<=0;
 if(controls.hidden)return;
 const rtl=viewport.ownerDocument.defaultView?.getComputedStyle(viewport).direction==="rtl";
 const left=rtl?-distance:0,right=rtl?0:distance;
 for(const button of controls.querySelectorAll<HTMLButtonElement>("[data-scroll-table]")){
  const edge=button.dataset["scrollTable"]==="left"?left:right;
  button.setAttribute("aria-disabled",String(Math.abs(viewport.scrollLeft-edge)<1));
 }
}
/** One text run's live element chain, the same for every run without a grouping literal (see `groupedInlineFormats`).
 * `bookmarks` is the document's bookmark names (V4) and `anchored` the V6 anchor names a render pass has already given an id. */
export function renderTextRun(document:Document,node:TextNode,options:RenderOptions,bookmarks:ReadonlySet<string>|undefined,anchored:Set<string>):Node{
  let result:Node=document.createTextNode(node.text);
  if(options.inlinePresentation){
   for(const {recipe,attributes} of [...richInlineRecipes(options.inlinePresentation,node.formats)].reverse()){
    const wrapper=document.createElement(recipe.element);wrapper.dataset["richFormat"]=recipe.formatKind;if(recipe.classes.length)wrapper.className=recipe.classes.join(" ");for(const attribute of attributes)wrapper.setAttribute(attribute.name,attribute.value);
    // V4 internal link: the external policy emits no href for `#name`; the bookmark grammar does.
    const internal=bookmarks&&recipe.formatKind==="breditor-inline/link"?node.formats.map(internalLinkOf).find(name=>name!==undefined):undefined;
    if(internal!==undefined)for(const attribute of internalLinkAttributes(internal,bookmarks!.has(internal)))wrapper.setAttribute(attribute.name,attribute.value);
    wrapper.append(result);result=wrapper;
   }
   // V6 inline HTML element stack: its sealed elements around the styled run (behaviour-neutral attributes only).
   const stack=htmlInlineStack(node.formats);if(stack!==undefined)result=wrapHtmlInline(document,result,stack);
   // V6 inline HTML comment: an inert span on the anchor (outermost); its data is never rendered.
   if(hasHtmlCommentAnchor(node.formats))result=wrapHtmlCommentAnchor(document,result);
  }else for(const format of node.formats.filter(format=>format.type!==richEditableRangeFormat&&format.type!==richBookmarkAnchorFormat)){const tag=options.inlineTag?.(format)??(format.type==="breditor/strong"?"strong":"span");if(!["span","strong","em","code"].includes(tag))throw new TypeError("Unsupported legacy inline tag");const wrapper=document.createElement(tag);wrapper.dataset["richFormat"]=format.type;wrapper.append(result);result=wrapper;}
  // A rich V6 inline bookmark anchor: a structural span; the name's first stretch carries the anchor id.
  const anchorName=anchorOf(node.formats);
  if(anchorName!==undefined){const span=document.createElement("span");span.dataset["richBookmarkAnchor"]=anchorName;if(bookmarks&&!anchored.has(anchorName)){anchored.add(anchorName);for(const attribute of bookmarkAttributes(anchorName))span.setAttribute(attribute.name,attribute.value);}span.append(result);result=span;}
  // A rich V6 inline editable exception: a structural span (no recipe) that restricted styles outline.
  const range=node.formats.find(format=>format.type===richEditableRangeFormat);
  if(range){const span=document.createElement("span");span.className="breditor-editable-range";span.dataset["richEditableRange"]=String(range.properties[richEditableRangeIdProperty]??"");span.append(result);result=span;}
  return result;
}
export function render(surface:HTMLElement,value:RichPresentationModel,options:RenderOptions,whiteboard?:(node:ElementNode)=>HTMLElement,headingCrossReferences=false):void {
 requireRenderOptions(value,options);
 // Rich V6 running content is not flow: the surface carries it for print and the paged view.
 applyPageRunning(surface,value.root);
 const document=surface.ownerDocument;
 const tableScroll=new Map<string,{offset:number;focus:string|undefined}>();
 const tableViewports:{viewport:HTMLElement;table:HTMLTableElement;controls:HTMLElement}[]=[];
 const priorEmbeds=new Map<string,HTMLElement>();
 for(const element of surface.querySelectorAll<HTMLElement>(`.${richEmbedClass},.${richCustomBlockClass}`)){const signature=embedSignatures.get(element);if(signature!==undefined)priorEmbeds.set(signature,element);}
 releaseRichTableScroll(surface);
 if(options.scrollableTables){
  for(const viewport of surface.querySelectorAll<HTMLElement>("[data-rich-table-scroll]")){
   const focus=viewport.parentElement?.querySelector<HTMLElement>("[data-scroll-table]:focus");
   tableScroll.set(viewport.dataset["richTableScroll"]!,{offset:viewport.scrollLeft,focus:focus?.dataset["scrollTable"]});
  }
 }
 let tableNumber=0;
 // The chrome catalog, resolved at most once per render (`renderUi` resolves afresh when `options.ui` is undefined).
 let chromeUi:RichUiLocale|undefined;const chrome=():RichUiLocale=>chromeUi??=renderUi(options);
 const bookmarks=options.bookmarks===true?new Set(bookmarkNames(value.root)):undefined;
 // V6 inline anchor names already rendered (only a name's first stretch carries its id).
 const anchored=new Set<string>();
 // The host option numbers every chain; otherwise only chains that store rich V6 legal numbering.
 // Walk the tree only when it can produce markers.
 const storedLegal=options.legalListNumbering!==true&&[...value.nodes.values()].some(node=>node.type==="breditor/ordered-list"&&property(node,"list-legal")===true);
 const legalMarkers=options.legalListNumbering===true||storedLegal?legalListMarkers(value.root,options.legalListNumbering===true):undefined,legal=legalMarkers?.size?legalMarkers:undefined;
 // Ancestor list containers of the node being rendered (bullet markers cycle by this depth).
 let listDepth=0;
 // Type of the element whose children are being rendered (an item ordinal shows only in an ordered list).
 let parentKind:string|undefined;
 const anchor=(element:HTMLElement,node:ElementNode):void=>{const name=bookmarks?bookmarkOf(node):undefined;if(name!==undefined)for(const attribute of bookmarkAttributes(name))element.setAttribute(attribute.name,attribute.value);};
 // V4 mentions render as inert chips grouping their styled pieces (text blocks and summaries).
 // V6 inline math: each stretch of one source is one inert span showing its source text, or (slice 12c, with
 // `embeds.inlineMath`) a non-editable island rendering the formula over the hidden source text.
 let xrefTargets:ReturnType<typeof crossReferenceTargets>|undefined;
 // The text block whose inline content is being rendered: relative displays compare its reading position.
 let xrefBlock:string|undefined;
 const mathInline=(runs:readonly TextNode[]):Node[]=>{
  const out:Node[]=[];let plain:TextNode[]=[];
  for(const item of groupInlineMathRuns(runs,(run,text,formats)=>({...run,text,formats}))){
   if(item.kind==="run"){plain.push(item.run);continue;}
   out.push(...templateInline(plain));plain=[];
   const span=document.createElement("span");span.className="breditor-inline-math";span.dataset["inlineMath"]="";span.append(...mentionInline(item.pieces));
   // Slice 12c: with a host renderer the unit becomes a non-editable island (like a mention chip) showing the formula.
   if(options.embeds?.inlineMath)renderInlineMathIsland(document,span,item.source,options.embeds.inlineMath);
   out.push(span);
  }
  out.push(...templateInline(plain));return out;
 };
 const mentionInline=(runs:readonly TextNode[]):Node[]=>groupMentionRuns(runs,(run,text,formats)=>({...run,text,formats})).map(item=>item.kind==="run"?flow(item.run):createMentionChip(document,item.mention,item.pieces.map(flow),options.mentionPresentation?richMentionChipPresentation(item.mention,options.mentionPresentation):undefined));
 const referenceInline=(runs:readonly TextNode[]):Node[]=>{
  const output:Node[]=[];
  let plain:TextNode[]=[];
  for(const unit of crossReferenceUnits(runs)){
   if(unit.kind==="run"){plain.push(unit.run);continue;}
   output.push(...mentionInline(plain));
   plain=[];
   xrefTargets??=crossReferenceTargets(value.root);
   output.push(createCrossReference(document,unit.reference,xrefTargets,xrefBlock,unit.pieces.map(flow)));
  }
  output.push(...mentionInline(plain));
  return output;
 };
 // Opt-in ruby extension: each group of equal annotations is one `<ruby>` around its base pieces.
 const ruby=options.inlinePresentation!==undefined&&richInlinePresentationHasRuby(options.inlinePresentation);
 const plainInline=headingCrossReferences?referenceInline:mentionInline;
 const templateInline=(runs:readonly TextNode[]):Node[]=>{
  const output:Node[]=[];
  let plain:TextNode[]=[];
  for(const unit of groupMergeFieldRuns(runs)){
   if(unit.kind==="run"){plain.push(unit.run);continue;}
   output.push(...plainInline(plain));
   plain=[];
   const chip=document.createElement("span");
   chip.className=richMergeFieldClass;
   chip.dataset["richMergeField"]=unit.field.name;
   chip.contentEditable="false";
   chip.append(...unit.pieces.map(flow));
   output.push(chip);
  }
  output.push(...plainInline(plain));
  return output;
 };
 const rubyInline=(runs:readonly TextNode[]):Node[]=>!ruby?mathInline(runs):groupRubyRuns(runs,(run,formats)=>({...run,formats})).flatMap(segment=>segment.kind==="plain"?mathInline(segment.runs):[createRubyElement(document,segment.annotation,mathInline(segment.runs))]);
 // Opt-in footnote extension: a marker after each reference's anchor, numbered in render (document)
 // order, and the notes list as the surface's next sibling.
 const footnotes=options.inlinePresentation!==undefined&&richInlinePresentationHasFootnotes(options.inlinePresentation),notes:RichFootnote[]=[];
 // V6 notes: a marker after each reference's anchor (numbers derived once per render), the notes area in place
 // of the trailing container.
 let noteNumbering:RichNoteNumbering|undefined;const noteOccurrences=new Map<string,number>();
 const numbering=()=>noteNumbering??=richNoteNumbering(value.root);
 const appendInline=(target:HTMLElement,node:ElementNode):void=>{
  xrefBlock=id(node);
  const runs=node.children.filter((child):child is TextNode=>child.kind==="text");
  if(!runs.some(run=>run.formats.some(format=>format.type===richNoteReferenceFormat))){appendFootnoted(target,runs);return;}
  let group:TextNode[]=[],current:{id:string;kind:1|2}|undefined;
  const flush=()=>{
   appendFootnoted(target,group);
   if(current){const n=(noteOccurrences.get(current.id)??0)+1;noteOccurrences.set(current.id,n);const stored=numbering().notes.get(current.id),kind=stored?(stored.properties["breditor/note-kind"] as 1|2):current.kind;target.append(createNoteMarker(document,current.id,kind,numbering().numbers.get(current.id),n,chrome()));}
   group=[];
  };
  for(const run of runs){
   const literal=run.formats.find(format=>format.type===richNoteReferenceFormat),reference=literal&&noteReferenceOf(literal);
   if(reference?.id!==current?.id&&group.length)flush();
   current=reference;group.push(run);
  }
  if(group.length)flush();
 };
 const appendFootnoted=(target:HTMLElement,runs:readonly TextNode[]):void=>{
  if(!footnotes||!hasFootnoteRuns(runs)){target.append(...rubyInline(runs));return;}
  for(const segment of groupFootnoteRuns(runs,(run,formats)=>({...run,formats}))){
   target.append(...rubyInline(segment.runs));
   if(segment.kind==="footnote"){notes.push(segment.footnote);target.append(createFootnoteMarker(document,notes.length,chrome()));}
  }
 };
 const flow=(node:AstNode):Node=>{
  if(node.kind==="text")return renderTextRun(document,node,options,bookmarks,anchored);
  if(node.type==="breditor/table")return table(node);
  if(node.type==="breditor/image")return image(node);
  // V4 page break: a non-editable, node-selectable marker that forces a page break when printed.
  if(node.type===richPageBreakKind)return createPageBreakElement(document,node,chrome().text("pageBreakLabel"));
  // V6 contents block: a non-editable, node-selectable list derived from the current headings.
  if(node.type===richTableOfContentsKind)return createTableOfContentsElement(document,node,value.root,{label:chrome().text("tableOfContentsLabel"),empty:chrome().text("tableOfContentsEmpty")});
  // V6 HTML block: its sealed element (outlined and named) around an editable quote-like flow.
  if(node.type===richHtmlBlockKind){
   const element=createHtmlBlockElement(document,node,chrome().text("htmlBlockLabel",{name:htmlBlockName(node)})),outer=parentKind;parentKind=node.type;
   try{for(const child of node.children)element.append(flow(child));}finally{parentKind=outer;}return element;
  }
  // V6 notes area: footnotes, endnotes and unreferenced notes, each note's body editable in place.
  if(node.type===richNotesKind){
   const outer=parentKind;parentKind="breditor/note";
   try{return createNotesElement(document,node,numbering(),note=>note.children.map(flow),chrome());}finally{parentKind=outer;}
  }
  // V6 block HTML comment: a non-editable, node-selectable marker showing its data as text.
  if(node.type===richHtmlCommentKind)return createHtmlCommentElement(document,node,chrome().text("htmlCommentLabel"));
  // V6 embed: a non-editable, node-selectable figure; players and renderers are host opt-in.
  // An unchanged embed (same fields, host and labels) keeps its element, so a playing player or a rendered
  // equation survives edits elsewhere; at the top level it is never detached (see `reconcileChildren`).
  if(node.type===richEmbedKind){
   const t=chrome(),labels={embed:t.text("embedGeneric"),video:t.text("embedVideo"),audio:t.text("embedAudio"),iframe:t.text("embedIframe"),math:t.text("embedMath"),mermaid:t.text("embedMermaid"),html:t.text("embedHtml"),unavailable:t.text("embedUnavailable")};
   const signature=embedSignature(node,options.embeds,labels),prior=priorEmbeds.get(signature);
   if(prior){priorEmbeds.delete(signature);return prior;}
   const element=createEmbedElement(document,node,options.embeds,labels);embedSignatures.set(element,signature);return element;
  }
  // V6 custom block (slice 15): the host renderer for its kind, or an opaque card with the fallback text. An
  // unchanged block keeps its element, like an embed.
  if(node.type===richCustomBlockKind){
   const t=chrome(),labels={block:t.text("customBlockGeneric"),unavailable:t.text("customBlockUnavailable")};
   const signature=embedSignature(node,options.embeds,labels),prior=priorEmbeds.get(signature);
   if(prior){priorEmbeds.delete(signature);return prior;}
   const element=createCustomBlockElement(document,node,options.embeds?.customBlocks,labels);embedSignatures.set(element,signature);return element;
  }
  if(node.type===richWhiteboardKind)return whiteboard?.(node)??createWhiteboardFigure(document,node);
  if(node.type==="breditor/horizontal-rule"){
   const rule=document.createElement("hr");rule.contentEditable="false";rule.dataset["richBlock"]=id(node);rule.dataset["selectNode"]=id(node);return rule;
  }
  if(node.type==="breditor/task-item"){
   const item=document.createElement("li");item.dataset["richBlock"]=id(node);item.dataset["richTask"]=id(node);
   const lead=node.children[0],label=richTaskCheckLabel(lead?.kind==="element"?text(lead):"",chrome().text("taskCheckFallbackLabel"));
   const check=document.createElement("input");check.type="checkbox";check.contentEditable="false";check.checked=property(node,"checked")===true;check.dataset["taskCheck"]=id(node);
   check.setAttribute("aria-label",label);item.append(check);
   const body=document.createElement("div");body.dataset["taskBody"]="";for(const child of node.children)body.append(flow(child));item.append(body);return item;
  }
  if(node.type==="breditor/details"){
   // V4 section: native disclosure semantics; `open` mirrors persisted document state.
   // While editing, the controller cancels native summary toggling (see applyEditingPolicy).
   const details=document.createElement("details");details.dataset["richBlock"]=id(node);details.dataset["richDetails"]=id(node);details.open=property(node,"details-open")===true;
   for(const child of node.children)details.append(flow(child));return details;
  }
  if(node.type==="breditor/document-title"){
   // V6 document title: a plain-text level-1 heading; an empty title shows a placeholder.
   const title=document.createElement("h1");title.dataset["richBlock"]=id(node);title.dataset["richText"]=id(node);title.dataset["documentTitle"]="";
   const placeholder=chrome().text("documentTitlePlaceholder");title.setAttribute(documentTitlePlaceholderAttribute,placeholder);
   // Assistive technology hears the title as distinct from a body heading, and an empty title by its placeholder
   // (CSS generated content is not a reliable accessible name).
   title.setAttribute("aria-roledescription",chrome().text("documentTitleRole"));
   if(node.children.length===0){title.dataset["documentTitleEmpty"]="";title.setAttribute("aria-label",placeholder);title.append(document.createElement("br"));}
   appendInline(title,node);appendTrailingBreak(title,node);return title;
  }
  if(node.type==="breditor/details-summary"){
   const summary=document.createElement("summary");summary.dataset["richBlock"]=id(node);summary.dataset["richText"]=id(node);
   if(node.children.length===0)summary.append(document.createElement("br"));
   appendInline(summary,node);appendTrailingBreak(summary,node);return summary;
  }
  if(node.type==="breditor/code-block"){
   const pre=document.createElement("pre");pre.dataset["richBlock"]=id(node);pre.dataset["richText"]=id(node);applyBlockLayout(pre,node);anchor(pre,node);const language=property(node,"language");if(typeof language==="string")pre.dataset["language"]=language;
   const code=document.createElement("code");for(const child of node.children)code.append(flow(child));if(node.children.length===0)code.append(document.createElement("br"));appendTrailingBreak(code,node);pre.append(code);return pre;
  }
  const tag=node.type==="breditor/paragraph"?"p":node.type==="breditor/heading"?`h${String(property(node,"level"))}`:node.type==="breditor/bullet-list"||node.type==="breditor/task-list"?"ul":node.type==="breditor/ordered-list"?"ol":node.type==="breditor/list-item"?"li":node.type==="breditor/blockquote"?"blockquote":"div";
  const element=document.createElement(tag);element.dataset["richBlock"]=id(node);applyLiveHtmlAttributes(element,htmlAttributesOf(node));
  const slot=templateSlotOf(node);
  if(slot){
   element.classList.add(richTemplateSlotClass);
   element.dataset["richTemplateSlot"]=slot.name;
   element.dataset["label"]=slot.label;
   if(slot.required)element.dataset["required"]="";
   element.setAttribute("role","group");
   element.setAttribute("aria-label",slot.label);
  }
  if(node.type==="breditor/task-list"){element.dataset["taskList"]="";element.setAttribute("role","list");}
  if(node.type==="breditor/ordered-list")applyListNumbering(element,node);
  // Default bullet cycle (disc, circle, square), explicit only where the user agent stops cycling.
  // A rich V6 stored marker wins over the derived cycle.
  const bullet=node.type==="breditor/bullet-list"?bulletStyleOf(node)??explicitBulletListMarker(listDepth):undefined;if(bullet!==undefined)element.setAttribute("type",bullet);
  // A rich V6 explicit ordinal shows only inside an ordered list (HTML `<li value>`).
  const ordinal=node.type==="breditor/list-item"?listItemValueOf(node):undefined;
  if(ordinal!==undefined&&parentKind==="breditor/ordered-list")element.setAttribute("value",String(ordinal));
 if(legal&&node.type==="breditor/ordered-list"&&node.children.some(item=>item.kind==="element"&&legal.has(item))){element.setAttribute(legalListAttribute,"");element.setAttribute("role","list");}
 // A rich V6 skip item (a level with no item of its own) shows no marker, legal or derived.
 const skip=isSkipItem(node);if(skip){element.dataset["richSkipItem"]="";element.style.listStyleType="none";}
 const marker=legal&&node.type==="breditor/list-item"&&!skip?legal.get(node):undefined;if(marker!==undefined)element.setAttribute(legalListMarkerAttribute,marker);
  if(node.type==="breditor/paragraph"||node.type==="breditor/heading"){
   element.dataset["richText"]=id(node);
   applyBlockLayout(element,node);anchor(element,node);
   if(isLongPlainAsciiToken(node))element.setAttribute(longTokenAttribute,"");
   applyWritingSuggestions(element,node);
   if(node.children.length===0)element.append(document.createElement("br"));
  }
  // V4 mentions render as inert chips grouping their styled pieces.
  if(node.type==="breditor/paragraph"||node.type==="breditor/heading"){appendInline(element,node);appendTrailingBreak(element,node);}
  else{const list=isListContainer(node.type),outer=parentKind;if(list)listDepth++;parentKind=node.type;try{for(const child of node.children)element.append(flow(child));}finally{if(list)listDepth--;parentKind=outer;}}
  return element;
 };
 const image=(node:ElementNode):HTMLElement=>{
  const figure=document.createElement("figure");figure.contentEditable="false";figure.dataset["richBlock"]=id(node);figure.dataset["richImage"]=String(property(node,"image-id"));
  // V6 slice 6: wrapped and inline layouts, styled by `richImageLayoutStylesFor`.
  applyImageLayout(figure,node);
  const bitmap=document.createElement("img");bitmap.alt=String(property(node,"alt-text"));bitmap.draggable=false;
  const width=property(node,"width"),height=property(node,"height");if(typeof width==="number"&&typeof height==="number"){bitmap.width=width;bitmap.height=height;}
  // V6 slice 6b: a reference image loads its own URL under the host origin policy, never through resolveAsset.
  const reference=imageReferenceOf(node);
  if(reference!==undefined)applyImageReference(figure,bitmap,reference,checkedImageReferencePolicy(options.imageReferencePolicy));
  else{
   const binding={image:String(property(node,"image-id")),asset:String(property(node,"asset-id")),generation:String(property(node,"asset-generation"))};
   assetBindings.set(figure,{bitmap,binding,attempt:0});resolveImage(figure,options);
  }
  figure.append(wrapImageLink(bitmap,node,richLinkPolicyVersionOfPresentation(options.inlinePresentation)));
  const pick=document.createElement("button");pick.type="button";pick.dataset["selectNode"]=id(node);pick.textContent="Select image";figure.append(pick);
  if(node.children.length){const caption=document.createElement("figcaption");caption.contentEditable="true";for(const child of node.children)caption.append(flow(child));figure.append(caption);}
  return figure;
 };
 const table=(node:ElementNode):HTMLElement=>{
  const element=document.createElement("table"),tableId=String(property(node,"table-id"));element.dataset["richBlock"]=id(node);element.dataset["richTable"]=tableId;
  // V6 slice 4: closed presentation tokens as data attributes, styled by `richTablePresentationStyles`.
  for(const [name,token] of presentationAttributes(node.properties,false))element.setAttribute(name,token);
  // V6 slice 5: a layout table is presentational for assistive technology.
  const layout=property(node,"table-role")===richLayoutTableRoleCode;
  if(layout){element.setAttribute("role","presentation");element.dataset["richTableRole"]="layout";}
  const geometry=value.view.tables.find(table=>table.id===tableId);
  if(!geometry||geometry.hidden){const placeholder=document.createElement("div");placeholder.contentEditable="false";placeholder.dataset["selectNode"]=id(node);placeholder.textContent="Hidden table — select to restore axes or remove";return placeholder;}
  const bodies=new Map<string,ElementNode>();
  for(const row of node.children)if(row.kind==="element")for(const cell of row.children)if(cell.kind==="element")bodies.set(cellKey({table:tableId,row:String(property(row,"row-id")),column:String(property(cell,"column-id"))}),cell);
  // V4 caption: the table's trailing paragraph. HTML requires <caption> as the table's
  // first child; `caption-side:bottom` shows it after the rows, matching document/reading order.
  const captionNode=node.children[node.children.length-1];
  if(captionNode?.kind==="element"&&captionNode.type==="breditor/paragraph"){const caption=document.createElement("caption");caption.dataset["richTableCaption"]=tableId;caption.style.captionSide=captionAbove(node.properties)?"top":"bottom";caption.append(flow(captionNode));element.append(caption);}
  const cols=document.createElement("colgroup");for(const column of geometry.columns){const col=document.createElement("col");col.style.width=`${column.width}px`;cols.append(col);}element.append(cols);
  const cells=new Map(geometry.cells.map(cell=>[cellKey(cell.base),cell] as const));
  // Leading header rows form a <thead> so paged media repeats them on every printed page, exactly as the
  // static renderer does: the longest run of leading rows where the cell covering every slot is a header
  // cell and no such cell continues below the run. At least one body row always remains.
  const headerRows=((): number=>{
   let count=0,reach=-1;
   for(const [index,row] of geometry.rows.entries()){
    if(index===geometry.rows.length-1)return count;
    for(const column of geometry.columns){
     const cell=cells.get(cellKey({table:tableId,row,column:column.id})),master=cell&&cells.get(cellKey(cell.master)),base=master&&bodies.get(cellKey(master.base));
     if(!master||!base||property(base,"header")!==true)return count;
     reach=Math.max(reach,geometry.rows.indexOf(master.base.row)+master.rowSpan-1);
    }
    if(reach<=index)count=index+1;
   }
   return count;
  })();
  const head=headerRows?document.createElement("thead"):undefined,body=document.createElement("tbody");
  for(const [rowIndex,row] of geometry.rows.entries()){const tr=document.createElement("tr");
   for(const column of geometry.columns){const key=cellKey({table:tableId,row,column:column.id}),cell=cells.get(key);
    if(!cell||cell.master.table!==tableId||cell.master.row!==row||cell.master.column!==column.id)continue;
    const base=bodies.get(key),td=document.createElement(property(base??node,"header")===true?"th":"td");td.rowSpan=cell.rowSpan;td.colSpan=cell.columnSpan;td.dataset["richCell"]=key;
    if(base)for(const [name,token] of presentationAttributes(base.properties,true))td.setAttribute(name,token);
    const pick=document.createElement("button");pick.type="button";pick.contentEditable="false";pick.dataset["selectCell"]=JSON.stringify(cell.base);pick.textContent="Select cell";td.append(pick);
    for(const source of cell.sources){const original=bodies.get(cellKey(source));if(!original)continue;const partition=document.createElement("div");partition.dataset["sourceCell"]=JSON.stringify(source);for(const child of original.children)partition.append(flow(child));td.append(partition);}
    tr.append(td);
   }(head&&rowIndex<headerRows?head:body).append(tr);
  }if(head)element.append(head);element.append(body);
  if(!options.scrollableTables)return element;
  const frame=document.createElement("div"),controls=document.createElement("div"),viewport=document.createElement("div");
  controls.dataset["richTableScrollControls"]="";
  controls.contentEditable="false";
  viewport.dataset["richTableScroll"]=tableId;
  // A layout table's scroll viewport is not announced as a table region.
  const ui=chrome(),number=++tableNumber;
  if(!layout){viewport.setAttribute("role","region");viewport.setAttribute("aria-label",ui.text("tableScrollRegion",{number}));}
  element.style.minInlineSize=`${geometry.columns.reduce((width,column)=>width+column.width,0)}px`;
  for(const [direction,icon,delta] of [["left","←",-72],["right","→",72]] as const){
   const button=document.createElement("button");
   button.type="button";button.dataset["scrollTable"]=direction;button.textContent=icon;
   button.setAttribute("aria-label",ui.text(direction==="left"?"tableScrollLeft":"tableScrollRight",{number}));
   button.addEventListener("click",()=>{
    refreshTableScroll(viewport,controls);
    if(!controls.hidden&&button.getAttribute("aria-disabled")!=="true")viewport.scrollBy({left:delta,behavior:"instant"});
   });
   button.addEventListener("keydown",event=>{
    if(event.altKey||event.ctrlKey||event.metaKey||(event.key!=="ArrowLeft"&&event.key!=="ArrowRight"))return;
    event.preventDefault();event.stopPropagation();viewport.scrollBy({left:event.key==="ArrowLeft"?-72:72,behavior:"instant"});
   });
   controls.append(button);
  }
  viewport.append(element);
  viewport.addEventListener("scroll",()=>refreshTableScroll(viewport,controls));
  frame.append(controls,viewport);tableViewports.push({viewport,table:element,controls});
  return frame;
 };
 reconcileChildren(surface,value.root.children.map(flow));
 if(footnotes||notes.length)placeFootnotesSection(surface,createFootnotesSection(document,notes,chrome()));else placeFootnotesSection(surface,undefined);
 applyEditingPolicy(surface,value.view.readOnly===true);
 applyRestrictedPresentation(surface,value);
 paintSelection(surface,value);
 if(tableViewports.length){
  const refresh=()=>{for(const {viewport,controls} of tableViewports)refreshTableScroll(viewport,controls);};
  for(const {viewport,controls} of tableViewports){
   const previous=tableScroll.get(viewport.dataset["richTableScroll"]!);
   if(previous){
    viewport.scrollLeft=previous.offset;
    if(previous.focus){
     const button=[...controls.querySelectorAll("button")].find(item=>item.dataset["scrollTable"]===previous.focus);
     button?.focus({preventScroll:true});
    }
   }
  }
  refresh();
  const Resize=document.defaultView?.ResizeObserver,Mutation=document.defaultView?.MutationObserver;
  const resize=Resize?new Resize(refresh):null;
  for(const {viewport,table} of tableViewports){resize?.observe(viewport);resize?.observe(table);}
  // Hosts can change direction through markup or CSS without resizing the table.
  const direction=Mutation?new Mutation(refresh):null;
  if(direction){
   const attributes={attributes:true,attributeFilter:["dir","class","style"]};
   for(let target:HTMLElement|null=surface;target;target=target.parentElement)direction.observe(target,attributes);
  }
  tableScrollCleanup.set(surface,()=>{resize?.disconnect();direction?.disconnect();});
 }
}
export function paintSelection(surface:HTMLElement,value:RichPresentationModel):void {
 const selection=value.view.selection;
 surface.toggleAttribute("data-document-selected",selection?.kind==="document");
 const masters=new Set(value.view.grid?.masters.map(cellKey)??[]);
 const node=selection?.kind==="node"?selection.block:undefined;
 // Ordinary text editing only needs to clear markers left by an earlier selection.
 const cellSelector=masters.size?"[data-rich-cell]":"[data-rich-cell][data-selected]";
 const blockSelector=node!==undefined?"[data-rich-block]":"[data-rich-block][data-node-selected]";
 for(const element of surface.querySelectorAll<HTMLElement>(cellSelector))element.toggleAttribute("data-selected",masters.has(element.dataset["richCell"]??""));
 for(const element of surface.querySelectorAll<HTMLElement>(blockSelector))element.toggleAttribute("data-node-selected",node!==undefined&&node===element.dataset["richBlock"]);
}
