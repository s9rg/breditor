import {Budget,fail,limits} from "./budget.js";
import {imageLayoutCode,imageLayoutCssNames,importedImageLayout} from "./image_layout.js";
import {checkImageReferencePolicy,importedImageReference} from "./image_reference.js";
import {asciiLowercase,attribute,htmlTree,isElement,plainText,type HtmlElement,type HtmlNode} from "./html_tree.js";
import {smartChipAttribute,smartChipOf} from "./smart_chips.js";
import {declarations,initialStyle,styleFor,tableStructure,type StyleState} from "./html_style.js";
import {append,element,nodeText,property,rootJson,text as textNode,type Element,type Literal,type Node,type Text} from "./wire.js";
import type {ImportedAsset,InterchangeOptions,MediaSource} from "./types.js";
import {customBlockAdmitted} from "./custom_block.js";
import {captionAnchor,captionMarker,crossReferenceFormat,displayAttribute,headingMarker,ImportedHeadingReferences,nativeHeadingTarget,targetAttribute,validCachedHeading,validHeadingAnchor,validHeadingId} from "./heading_cross_references.js";
import {fieldFromSpan,mergeFieldFormat,slotFromDiv,slotProperties} from "./templates.js";
import {readWhiteboard} from "./whiteboard.js";
import {embedAlignments,embedFieldsAdmitted,embedIframeUrlAdmitted,embedStyleTokenAdmitted,recognizeEmbedProviderUrl,serializeEmbedHtml,type EmbedFields,type EmbedHtmlAdapter} from "./embed.js";
import {importTable,pixels} from "./html_table.js";
import {Stylesheets,type CascadedStyle} from "./html_stylesheet.js";
import {approximatedInlineElements,blockElements,containerElements,normalizeAliases,restoreConvertedSpaces,paragraphElements,quietInlineElements,removedElements} from "./html_element_policy.js";
import {canonicalLanguageTagV1,languageTagDirectionV1} from "./language_tag.js";
import {imageHrefProperty,imageLinkNewWindowProperty,isImageLinkHrefFor} from "./image_link_href.js";
import {linkPolicyOf} from "./safe_url.js";
import {extensionMarkLiteral,extensionMarksOf} from "./extension_marks.js";
import {mentionFormat,mentionFromSpan,inlineMathFormat,inlineMathFromSpan,inlineMathLiteral,isInlineMathSource} from "./mention.js";
import {isRubyAnnotation,rubyFormat,rubyLiteral} from "./ruby.js";
import {footnoteFormat,footnoteLiteral,isFootnoteText,lastGraphemeLength} from "./footnote.js";
import {firstGraphemeLength,htmlCommentAnchorFormat,htmlCommentAnchorLiteral,htmlCommentAnchorOf,htmlCommentJoin,isHtmlCommentText} from "./html_comment.js";
import {noteReferenceFormat,noteReferenceLiteral,richNotesContainer,richNoteBody,type NoteKind} from "./notes.js";
import {tableNestingLimit} from "./layout_table.js";
import {presentationAttributeNames,presentationCssNames,presentationOwnsCss} from "./html_table_presentation.js";
import {anchorName,bookmarkAnchorFormat,bookmarkAnchorLiteral,bookmarkIdPrefix,bookmarkProperty,internalLinkFormat} from "./bookmark.js";
import {escapeAttributeValue,generalAttributeAdmitted,htmlAttributesProperty,htmlInlineFormat,htmlStackProperty,isCanonicalStyle,isHtmlBlockName,isHtmlInlineName,isValidHtmlAttributes,isValidHtmlStack,generalHtmlLimits} from "./general_html.js";
import {originalTagName} from "./html_element_policy.js";
import {unwrapEmailPresentation} from "./html_email_import.js";
import {bulletMarker,bulletMarkerKeyword,bulletMarkers} from "./bullet_markers.js";
import {classTokens,githubLinkMetadata,notionClipboardSource,notionLeaf,notionTodoBlock,notionTodoParts,taskMarker,unstrikeChecked,type NotionTodoParts} from "./task_items.js";
const crossReferenceAttributes=new Set([targetAttribute,displayAttribute]);
const incompatibleCrossReferenceMarks=new Set([mentionFormat,inlineMathFormat,mergeFieldFormat,crossReferenceFormat]);
const crossReferenceEdgeSpace=/^[\t\n\f\r ]|[\t\n\f\r ]$/u;
/** Attributes consumed by a recognized V6 merge field span and template slot `div`. */
const fieldAttributes:ReadonlySet<string>=new Set(["data-merge-field","data-default"]);
const slotAttributes:ReadonlySet<string>=new Set(["data-template-slot","data-label","data-required"]);
/** Attributes consumed by a recognized V4 mention span. */
const mentionAttributes:ReadonlySet<string>=new Set(["data-mention-kind","data-mention-id"]);
const inlineMathAttributes:ReadonlySet<string>=new Set(["data-breditor-math"]);
const inlineBookmarkAttributes:ReadonlySet<string>=new Set(["id"]);
/** Pandoc's `<span class="math inline">\(source\)</span>` or a `<span class="math-inline">\(source\)</span>` without
 * this exporter's attribute: exactly one `\(…\)` around an admitted source. */
function delimitedInlineMath(tag:string,className:string|undefined,text:string):string|undefined{
 const classes=(className??"").split(/\s+/);
 if(tag!=="span"||!(classes.includes("math-inline")||classes.includes("math")&&classes.includes("inline")))return undefined;
 if(!text.startsWith("\\(")||!text.endsWith("\\)"))return undefined;
 const source=text.slice(2,-2);
 // Unambiguous only: no nested delimiters, and a source the native law admits.
 return source.includes("\\(")||source.includes("\\)")||!isInlineMathSource(source)?undefined:source;
}
/** Elements that start a block in flow content (docs/HTML_CSS_POLICY.md); table parts belong to the table importer. */
const blocks:ReadonlySet<string>=new Set([...blockElements].filter(name=>!["html","head","body","tbody","thead","tfoot","tr","td","th","colgroup"].includes(name)));
// `google-sheets-html-origin` is Google Sheets' transparent producer wrapper around its table.
const containers:ReadonlySet<string>=new Set([...containerElements,"google-sheets-html-origin"]);
/** Form controls are dropped by inline conversion, after task-list checkbox detection has seen them. */
const formControls:ReadonlySet<string>=new Set(["input","button","select","textarea","datalist","optgroup","option","meter","progress","selectedcontent"]);
const removed:ReadonlySet<string>=new Set([...[...removedElements].filter(name=>!formControls.has(name)),"style"]);
// Non-rendered document metadata (Office ProgId/Generator, File-List companions, charset, empty titles).
const metadata:ReadonlySet<string>=new Set(["meta","title","base","link","basefont","nextid"]);
const inlineTags:ReadonlySet<string>=new Set(["span","b","strong","i","em","u","s","strike","del","code","sub","sup","a","small","big","font","label","abbr","mark","wbr",...quietInlineElements]);
/** CSS `display` values that make an inline-level element a block of its own, and the ones honored silently. */
const blockDisplays:ReadonlySet<string>=new Set(["block","flex","grid","flow-root","list-item","table"]);
const captionInline=(node:HtmlElement):boolean=>node.childNodes.every(child=>!isElement(child)||
  (inlineTags.has(child.tagName)||["br","ruby","rt","rp"].includes(child.tagName))&&captionInline(child));
/** Whether an ancestor `<a>` already links this element. */
function insideLink(node:HtmlElement):boolean {
  for(let up:unknown=node.parentNode;up&&typeof up==="object"&&"tagName" in up;up=(up as HtmlElement).parentNode)if((up as HtmlElement).tagName==="a")return true;
  return false;
}
const knownAttributes=new Set(["style","class","id","dir","align","lang","href","target","rel","src","alt","width","height","start","value","rowspan","colspan","span","type","checked","disabled","data-breditor-placeholder","data-breditor-document-title","data-breditor-table-of-contents","data-breditor-cell-partition","data-breditor-cell-row","data-breditor-cell-column","data-breditor-cell-header"]);
const structuralRoles=new Set(["presentation","none","list","listitem"]);
// Google Docs checklist items carry their checked state as ARIA; task conversion consumes it.
const taskRoleAttributes:ReadonlySet<string>=new Set(["role","aria-checked"]);
// Docs lays a checklist item's paragraph out beside its checkbox image; the native task item draws the box.
const checklistLayoutProperties:ReadonlySet<string>=new Set(["display","vertical-align"]);
// Word for the web flat-list metadata that structural conversion consumes.
const flatListAttributes:ReadonlySet<string>=new Set(["data-aria-level","data-aria-posinset","data-listid","aria-setsize"]);
const wordBullets=/^[·•●○◦▪■□◆◇►➢➤✓✔\-–—*o§Øüvqnl]$/;
const htmlNodeAdapter:EmbedHtmlAdapter<HtmlNode>={
  kind:node=>isElement(node)?"element":node.nodeName==="#text"?"text":"other",
  tag:node=>(node as HtmlElement).tagName,
  attributes:node=>(node as HtmlElement).attrs.filter(a=>a.namespace===undefined&&a.prefix===undefined).map(a=>[a.name,a.value] as const),
  children:node=>{const element=node as HtmlElement;return element.tagName==="template"?[]:element.childNodes;},
  text:node=>plainText(node),
};
/** Target-owner capabilities read once by the adapter; they select conversion, never admission. */
export interface ImportCapabilities {readonly listNumbering:boolean;
  readonly crossReferences?:boolean;
  /** Rich V6 `targets-v1` cross-references (`crossReferenceVersion() === 2`): bookmark, note and caption targets and page and relative displays. */
  readonly crossReferenceTargets?:boolean;
  /** Rich V6 list markers: `decimal-leading-zero`, a stored bullet marker and explicit item ordinals. */
  readonly listMarkers?:boolean;readonly textLanguage?:boolean;/** Rich V6 explicit run direction (`supportsTextDirection`). */readonly textDirection?:boolean;/** Rich V6 whiteboards (`supportsWhiteboards`). */readonly whiteboards?:boolean;/** Rich V6 reference images (`supportsImageReferences`). */readonly imageReferences?:boolean;/** Rich V6 image layout (`supportsImageLayout`). */readonly imageLayout?:boolean;/** Rich V6 contents block (`supportsTableOfContents`). */readonly tableOfContents?:boolean;/** Rich V6 block and inline HTML comments (`supportsHtmlComments`). */readonly htmlComments?:boolean;/** Rich V6 embeds (`supportsEmbeds`). */readonly embeds?:boolean;/** Rich V6 custom blocks (`supportsCustomBlocks`). */readonly customBlocks?:boolean;readonly imageLinks?:boolean;readonly details?:boolean;readonly mentions?:boolean;/** Rich V6 mention kinds and stored prefixes (`supportsMentionKinds`). */readonly mentionKinds?:boolean;/** Rich V6 document title (`supportsDocumentTitle`). */readonly documentTitle?:boolean;/** Rich V6 skip-level list items (`supportsSkipItems`). */readonly skipItems?:boolean;/** Rich V6 General HTML: the owner's current host allowlist (`generalHtmlPolicy`), read once per import; absent or `null` imports no General HTML. */readonly generalHtml?:()=>GeneralHtmlImportPolicy|null;/** Rich V6 inline bookmarks (`supportsInlineBookmarks`). */readonly inlineBookmarks?:boolean;/** Rich V6 slice 19 merge fields and template slots (`supportsTemplates`). */readonly templates?:boolean;/** Rich V6 table and cell presentation (`supportsTablePresentation`). */readonly tablePresentation?:boolean;/** Rich V6 slice 18 footnotes and endnotes (`supportsNotes`): notes import with rich bodies instead of the plain-text footnote extension. */readonly notes?:boolean;/** Rich V6 layout and nested tables (`supportsLayoutTables`). */readonly layoutTables?:boolean;readonly tableCaptions?:boolean;readonly pageBreaks?:boolean;readonly bookmarks?:boolean;readonly ruby?:boolean;readonly footnotes?:boolean}
/** Rich V4 native text-language format (Rust `text_language.rs`). */
export const textLanguageFormat="breditor/text-language",textLanguageTag="breditor/language-tag";
/** Rich V6 explicit run direction (Rust `text_direction.rs`): 1 ltr, 2 rtl. */
export const textDirectionFormat="breditor/text-direction",textDirectionProperty="breditor/direction";
const htmlSpace=/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g;
/** Rich V4 marker codes (Rust `list_numbering.rs`). Maps avoid inherited-key lookups. */
export const cssListStyles:ReadonlyMap<string,number>=new Map([["decimal",1],["lower-alpha",2],["lower-latin",2],["upper-alpha",3],["upper-latin",3],["lower-roman",4],["upper-roman",5]]);
const htmlListTypes:ReadonlyMap<string,number>=new Map([["1",1],["a",2],["A",3],["i",4],["I",5]]);
// `reversed` is interpreted (not reported as unknown) only for numbering-capable owners.
const numberingAttributes:ReadonlySet<string>=new Set(["reversed"]);
/** Rich V6 also consumes the stored legal-numbering marker attribute. */
const markerNumberingAttributes:ReadonlySet<string>=new Set(["reversed","data-breditor-list-legal"]);
// `open` is persisted section state, interpreted only for section-capable (V4) owners.
const detailsAttributes:ReadonlySet<string>=new Set(["open"]);
/** Rich V4 section nesting bound (Rust `RICH_DETAILS_MAX_DEPTH`). */
const maxDetailsDepth=8;
/**
 * Rich V4 page breaks. CSS forced-break properties (`page-break-before/after`, `break-before/after`)
 * and Word's break markers are consumed only for page-break-capable owners; V1–V3 keep reporting them as
 * `unsupported-style`. `left`/`right`/`recto`/`verso` force a page too but name a page side the native block
 * cannot keep (`style-approximation`).
 */
const breakProperties=["page-break-before","page-break-after","break-before","break-after"] as const;
const pageBreakValues:ReadonlyMap<string,boolean>=new Map([["always",true],["page",true],["left",false],["right",false],["recto",false],["verso",false]]);
/** Declarations a recognized Word/Docs page-break carrier holds besides the break itself. */
const carrierProperties:ReadonlySet<string>=new Set([...breakProperties,"mso-special-character","mso-break-type","display"]);
/** `clear` is Word's `<br clear=all>` page-break carrier attribute. */
const carrierAttributes:ReadonlySet<string>=new Set(["clear"]);
interface PageBreaks {readonly before:boolean;readonly after:boolean}
/**
 * Flat producer list entry: Word desktop `mso-list` paragraphs or Word for the web `data-aria-level` items.
 * `styles` (numbering-capable owners only) parallels `numbers` (or has one entry when `numbers` is empty) with each
 * reading's V4 marker code; undefined is decimal. Absent keeps the original decimal-only reconstruction.
 */
interface FlatItem {level:number;group:string;ordered:boolean;numbers:number[];styles?:(number|undefined)[];body:(state:StyleState)=>Element[];
  /** A task item (Word checkbox-glyph bullet `☐` open, `☑`/`☒` checked) and its state. */
  checked?:boolean}
const romanPattern=/^m{0,3}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})$/;
function roman(value:string):number|null {
  if(!value||!romanPattern.test(value))return null;const digits:Record<string,number>={i:1,v:5,x:10,l:50,c:100,d:500,m:1000};let total=0;
  for(let i=0;i<value.length;i++){const n=digits[value[i]!]!,next=digits[value[i+1]??""]??0;total+=n<next?-n:n;}return total;
}
/**
 * Word marker text → candidate ordinals (preferred first), [] for a bullet glyph, null if unrecognized.
 * `styles[i]` is the V4 marker code reading `numbers[i]` (undefined = decimal, the native default).
 * `exact` = native decimal keeps it; `styled` = a numbering-capable (V4) owner keeps it exactly: a plain
 * `N.`/`N)`, or a letter/roman `a.`/`a)` read as lower/upper alpha or roman with that start.
 */
function wordMarker(raw:string):{numbers:number[];styles:(number|undefined)[];exact:boolean;styled:boolean}|null {
  const value=raw.replace(/\s+/g,"");
  let m=/^(\d{1,9})[.)]$/.exec(value);if(m)return{numbers:[Number(m[1])],styles:[undefined],exact:true,styled:true};
  m=/^\((\d{1,9})\)$/.exec(value)??/^(?:\d{1,9}\.){1,8}(\d{1,9})\.?$/.exec(value);if(m)return{numbers:[Number(m[1])],styles:[undefined],exact:false,styled:false};
  m=/^(\(?)([a-z]{1,4}|[A-Z]{1,4})[.)]$/.exec(value);
  if(m){
    const upper=m[2]!!==m[2]!.toLowerCase(),word=m[2]!.toLowerCase(),letters=word.split("").every(c=>c===word[0])?(word.length-1)*26+word.charCodeAt(0)-96:null,numeral=roman(word),numbers:number[]=[],styles:(number|undefined)[]=[];
    const alpha=upper?3:2,romanStyle=upper?5:4,add=(n:number,style:number)=>{if(!numbers.includes(n)){numbers.push(n);styles.push(style);}};
    // A lone `i` opens a roman list in Word's defaults; other ambiguous letters read alphabetically first.
    if(word==="i"&&numeral!==null)add(numeral,romanStyle);if(letters!==null)add(letters,alpha);if(numeral!==null)add(numeral,romanStyle);
    // `(a)` keeps both parentheses, which a native `a.` marker cannot show.
    if(numbers.length)return{numbers,styles,exact:false,styled:!m[1]};
  }
  if(wordBullets.test(value))return{numbers:[],styles:[],exact:true,styled:true};
  return null;
}
/** Conversion staging only. Native schema/clipboard admission is always required before publication. */
export class HtmlConversion {
  #css=new WeakMap<HtmlElement,CascadedStyle>();#blockDescendant=new WeakMap<HtmlElement,boolean>();#word=new WeakMap<HtmlElement,FlatItem|null>();
  #markers=new WeakSet<HtmlElement>();#checkboxes=new WeakSet<HtmlElement>();
  /** Leading `☐`/`☑`/`☒` task markers: text node → length of the glyph prefix the item text drops. */
  #glyphs=new WeakMap<HtmlNode,number>();
  /** Notion page-DOM to-do blocks' parts, and their further text leaves (converted as paragraphs of the task body). */
  #notionTodoParts=new WeakMap<HtmlElement,NotionTodoParts>();#notionLeaves=new WeakSet<HtmlElement>();
  /** Task lists converted from Notion's one-block-per-list `ul.to-do-list`, so adjacent ones join. */
  #notionTaskLists=new WeakSet<Element>();
  /** Docs checklist paragraphs whose `display`/`vertical-align` only place them beside the checkbox image. */
  #checklistLayout=new WeakSet<HtmlElement>();
  /** Ancestor lists of the list being converted; a bullet marker survives only as its depth's default. */
  #listDepth=0;
  #preservedEnd=new WeakSet<Text>();#detailsDepth=0;/** Open template slots: slots never nest, so an inner slot `div` converts as ordinary markup. */#slotDepth=0;/** Template slot names already used. */#slotNames=new Set<string>();
  /** V4: nodes whose forced-break declarations were consumed, and page breaks derived from block properties. */
  #breakConsumed=new WeakSet<HtmlElement>();#carrier=new WeakSet<HtmlElement>();#soft=new WeakSet<Element>();
  /** V4: Word for the web items whose own `list-style-type` became their list's native style. */
  #listStyleConsumed=new WeakSet<HtmlElement>();
  /** V4: `<a name|id>` anchors already adopted or reported, and every adopted bookmark name. */
  #anchors=new WeakSet<HtmlElement>();#bookmarkNames=new Set<string>();
  #references:ImportedHeadingReferences|undefined;

  collectReferenceAnchors(nodes:readonly HtmlNode[]):void {
    if(!this.capabilities.crossReferences)return;
    this.#references=new ImportedHeadingReferences();
    const stack=[...nodes];
    while(stack.length){
      const node=stack.pop()!;
      if(!isElement(node))continue;
      const id=attribute(node,"id");
      if(id!==undefined)this.#references.noteHtmlId(id);
      for(const child of node.childNodes)stack.push(child);
    }
  }
  #recordReferenceHeading(source:HtmlElement,heading:Element|undefined):void {
    if(!this.#references||heading?.type!=="breditor/heading")return;
    const sourceId=attribute(source,headingMarker),anchor=attribute(source,"id"),block=property(heading,"block-id");
    if(validHeadingId(sourceId)&&validHeadingId(block))this.#references.bind(sourceId,anchor,block);
  }
  #recordReferenceCaption(source:HtmlElement,block:Element|undefined):void {
    if(!this.#references||block?.type!=="breditor/table"&&block?.type!=="breditor/image")return;
    const sourceId=attribute(source,captionMarker),anchor=attribute(source,"id"),id=property(block,"block-id");
    if(validHeadingId(sourceId)&&validHeadingId(id))this.#references.bindCaption(sourceId,anchor,id);
  }
  resolveHeadingReferences(body:Element[]):void{this.#references?.resolve(body,this.b,anchor=>this.#richSources.get(anchor)?.id);}
  #markedHeadingReference(node:HtmlElement):boolean {
    return this.capabilities.crossReferences===true&&node.tagName==="a"&&attribute(node,targetAttribute)!==undefined;
  }

  /** Opt-in footnotes: note text by target id (`undefined` outside the policy), the dropped notes
   * containers and the ids a marker referenced. */
  #notes=new Map<string,string|undefined>();#noteContainers=new WeakSet<HtmlElement>();#usedNotes=new Set<string>();
  /**
   * Footnote-capable owners: find standard notes lists (Breditor, Pandoc, markdown-it-footnote, GitHub):
   * a `section`/`div`/`aside`/`footer`/`ol` with class `footnotes`, role `doc-endnotes`/`doc-footnotes` or
   * `data-footnotes`. Each `li[id]` inside is one note; its text is whitespace-collapsed without back-links.
   */
  collectFootnotes(nodes:readonly HtmlNode[]):void {
    if(this.capabilities.notes){this.#collectRichNotes(nodes);return;}
    if(!this.capabilities.footnotes)return;
    const tokens=(node:HtmlElement,name:string)=>(attribute(node,name)??"").split(/[\t\n\f\r ]+/);
    const container=(node:HtmlElement)=>["section","div","aside","footer","ol"].includes(node.tagName)&&(tokens(node,"class").includes("footnotes")||["doc-endnotes","doc-footnotes"].includes(attribute(node,"role")??"")||attribute(node,"data-footnotes")!==undefined);
    const backlink=(node:HtmlElement)=>node.tagName==="a"&&!this.#markedHeadingReference(node)&&(attribute(node,"href")??"").startsWith("#")&&(attribute(node,"role")==="doc-backlink"||tokens(node,"class").some(c=>c==="footnote-back"||c==="footnote-backref"||c==="data-footnote-backref")||attribute(node,"data-footnote-backref")!==undefined||/^[\u21a9\u2191\ufe0e\s]+$/u.test(plainText(node)));
    const note=(node:HtmlNode):string=>!isElement(node)?plainText(node):backlink(node)?"":node.tagName==="br"?" ":node.childNodes.map(note).join("")+(["p","div","li","h1","h2","h3","h4","h5","h6"].includes(node.tagName)?" ":"");
    const items=(node:HtmlElement)=>{for(const child of node.childNodes){if(!isElement(child))continue;const key=child.tagName==="li"?attribute(child,"id"):undefined;if(key){const value=note(child).replace(/[\t\n\f\r ]+/g," ").replace(htmlSpace,"");this.#notes.set(key,isFootnoteText(value)?value:undefined);}else items(child);}};
    const visit=(node:HtmlNode)=>{if(!isElement(node))return;if(container(node)){this.#noteContainers.add(node);items(node);return;}for(const child of node.childNodes)visit(child);};
    for(const node of nodes)visit(node);
  }
  /** Notes no marker referenced are dropped: one `removed-content` each. */
  reportUnreferencedFootnotes():void {
    const unused=[...this.#notes.keys()].filter(key=>!this.#usedNotes.has(key)).length+[...new Set(this.#richSources.values())].filter(source=>source.id===undefined).length;
    if(unused)this.b.loss("removed-content",unused);
  }
  // --- Rich V6 slice 18: footnotes and endnotes with rich bodies ------------------------------------------
  /** Note sources by every target key a reference may name; a source takes its note id at its first reference. */
  #richSources=new Map<string,RichNoteSource>();#richOrder:RichNoteSource[]=[];#noteBacklinks=new WeakSet<HtmlElement>();
  /** References seen in a text block before any text, anchored on its first grapheme (`#inlineText`). */
  #leadingReferences=new WeakMap<Node[],RichNoteSource[]>();
  /**
   * Find note bodies: Breditor's and standard notes sections (`role="doc-footnotes"`, `role="doc-endnotes"`, and the
   * plain-extension `class="footnotes"` lists, as footnotes) whose `li[id]` hold the bodies; Word HTML footnote and
   * endnote lists (`mso-element:footnote-list`/`endnote-list`, targets `_ftnN`/`_ednN`); Google Docs notes (the
   * `<a id="ftntN" href="#ftnt_refN">` back-link that opens each note's `<div>`). Back-links are dropped.
   */
  #collectRichNotes(nodes:readonly HtmlNode[]):void {
    const tokens=(node:HtmlElement,name:string)=>(attribute(node,name)??"").split(/[\t\n\f\r ]+/);
    const role=(node:HtmlElement)=>attribute(node,"role")??"";
    const standard=(node:HtmlElement)=>["section","div","aside","footer","ol"].includes(node.tagName)&&(tokens(node,"class").includes("footnotes")||["doc-endnotes","doc-footnotes"].includes(role(node))||attribute(node,"data-footnotes")!==undefined);
    const msoElement=(node:HtmlElement)=>this.css(node).get("mso-element")?.trim().toLowerCase();
    const backlink=(node:HtmlElement)=>node.tagName==="a"&&(attribute(node,"href")??"").startsWith("#")&&(attribute(node,"role")==="doc-backlink"||tokens(node,"class").some(c=>c==="footnote-back"||c==="footnote-backref"||c==="data-footnote-backref")||attribute(node,"data-footnote-backref")!==undefined||/^[\u21a9\u2191\ufe0e\s]+$/u.test(plainText(node)));
    const add=(keys:readonly (string|undefined)[],kind:NoteKind,body:readonly HtmlNode[])=>{const source:RichNoteSource={kind,body,id:undefined};for(const key of keys)if(key&&!this.#richSources.has(key))this.#richSources.set(key,source);};
    const marks=(node:HtmlNode,test:(a:HtmlElement)=>boolean)=>{if(!isElement(node)||this.#markedHeadingReference(node))return;if(test(node))this.#noteBacklinks.add(node);else node.childNodes.forEach(child=>marks(child,test));};
    const items=(node:HtmlElement,kind:NoteKind)=>{for(const child of node.childNodes){if(!isElement(child))continue;const key=child.tagName==="li"?attribute(child,"id"):undefined;if(key){marks(child,backlink);add([key],kind,child.childNodes);}else items(child,kind);}};
    const word=(node:HtmlElement,kind:NoteKind)=>{
      for(const child of node.childNodes){
        if(!isElement(child))continue;
        if(msoElement(child)!==(kind===1?"footnote":"endnote")){word(child,kind);continue;}
        const keys:(string|undefined)[]=[attribute(child,"id")],back=kind===1?"#_ftnref":"#_ednref";
        marks(child,a=>{if(a.tagName!=="a"||!(attribute(a,"href")??"").startsWith(back))return false;keys.push(attribute(a,"name"));return true;});
        add(keys,kind,child.childNodes);
      }
    };
    const google=(node:HtmlElement,ancestors:readonly HtmlElement[])=>{
      if(this.#markedHeadingReference(node))return;
      if(node.tagName==="a"&&/^ftnt\d+$/.test(attribute(node,"id")??"")&&/^#ftnt_ref\d+$/.test(attribute(node,"href")??"")){
        const holder=[...ancestors].reverse().find(a=>a.tagName==="div")??[...ancestors].reverse().find(a=>a.tagName==="p");
        if(holder){this.#noteBacklinks.add(node);this.#noteContainers.add(holder);add([attribute(node,"id")],1,holder.childNodes);}
        return;
      }
      for(const child of node.childNodes)if(isElement(child))google(child,[...ancestors,node]);
    };
    const visit=(node:HtmlNode)=>{
      if(!isElement(node))return;
      if(standard(node)){this.#noteContainers.add(node);items(node,role(node)==="doc-endnotes"&&!tokens(node,"class").includes("footnotes")?2:1);return;}
      const mso=msoElement(node);
      if(mso==="footnote-list"||mso==="endnote-list"){this.#noteContainers.add(node);word(node,mso==="footnote-list"?1:2);return;}
      for(const child of node.childNodes)visit(child);
    };
    for(const node of nodes)visit(node);
    for(const node of nodes)if(isElement(node))google(node,[]);
  }
  /** The rich note source a reference marker points at: `<sup><a href="#key"></a></sup>` or an `<a href="#key">`. A
   * `role="doc-noteref"` marker with no note to point at (Breditor's dangling "?") stays a dangling reference. */
  #richReference(node:HtmlElement):RichNoteSource|undefined {
    if(!this.capabilities.notes)return undefined;
    const target=(a:HtmlElement)=>{
      if(this.#markedHeadingReference(a))return undefined;
      const href=attribute(a,"href"),source=href?.startsWith("#")?this.#richSources.get(href.slice(1)):undefined;
      return source??(attribute(a,"role")==="doc-noteref"&&!a.childNodes.some(isElement)?{kind:1,body:[],id:undefined,dangling:true}:undefined);
    };
    if(node.tagName==="sup"){const significant=node.childNodes.filter(n=>isElement(n)||plainText(n).trim()!=="");const only=significant[0];return significant.length===1&&only&&isElement(only)&&only.tagName==="a"?target(only):undefined;}
    return node.tagName==="a"?target(node):undefined;
  }
  /** The note id of a source, assigned at its first anchored reference (`n1`, `n2`, …). */
  #richNoteId(source:RichNoteSource):string {
    if(source.id===undefined){this.#richOrder.push(source);source.id=`n${this.#richOrder.length}`;}
    return source.id;
  }
  /** Anchor one reference on the grapheme before its marker (trailing spaces skipped); with no text before it in this
   * block, on the first grapheme after it. A grapheme already anchoring a reference refuses another (reported). */
  #attachRichReference(output:Node[],source:RichNoteSource):void {
    const last=output.at(-1);
    const text=last?.kind==="text"?last.text.replace(/ +$/,""):"";
    if(last?.kind!=="text"||!text||text.endsWith("\n")){const pending=this.#leadingReferences.get(output)??[];pending.push(source);this.#leadingReferences.set(output,pending);return;}
    if(last.formats.some(f=>f.type===noteReferenceFormat)){this.b.loss("removed-content");return;}
    const length=lastGraphemeLength(text),anchor=text.slice(-length),tail=last.text.slice(text.length),formats=last.formats;
    last.text=text.slice(0,-length);if(!last.text)output.pop();
    this.b.node();output.push({kind:"text",text:anchor,formats:sortFormats([...formats,noteReferenceLiteral(this.#richNoteId(source),source.kind)])});
    if(tail){this.b.node();output.push({kind:"text",text:tail,formats:[...formats]});}
  }
  /** Anchor this block's leading references on the first grapheme of the text just appended (one reference each). */
  #anchorLeadingReferences(output:Node[],start:number,offset:number):void {
    const pending=this.#leadingReferences.get(output);if(!pending)return;
    const run=output[start];if(run?.kind!=="text"||run.text.length<=offset)return;
    this.#leadingReferences.delete(output);
    const [first,...rest]=pending;if(rest.length)this.b.loss("removed-content",rest.length);
    const before=run.text.slice(0,offset),after=run.text.slice(offset),length=firstGraphemeLength(after);
    const pieces:Node[]=[];
    if(before)pieces.push({kind:"text",text:before,formats:[...run.formats]});
    pieces.push({kind:"text",text:after.slice(0,length),formats:sortFormats([...run.formats,noteReferenceLiteral(this.#richNoteId(first!),first!.kind)])});
    if(after.length>length)pieces.push({kind:"text",text:after.slice(length),formats:[...run.formats]});
    for(let n=1;n<pieces.length;n++)this.b.node();
    output.splice(start,1,...pieces);
  }
  /** A block that ended with leading references and no text keeps none of them (reported). */
  #dropLeadingReferences(output:Node[]):void {const pending=this.#leadingReferences.get(output);if(pending){this.#leadingReferences.delete(output);this.b.loss("removed-content",pending.length);}}
  /** The trailing notes container: each referenced note's body in note-id order, converted as flow (a body note
   * references are numbered too); `undefined` without referenced notes. */
  richNotesContainer():Element|undefined {
    const notes:Element[]=[];
    for(let index=0;index<this.#richOrder.length;index++){
      const source=this.#richOrder[index]!;if(source.dangling)continue;
      const body=richNoteBody(this.b,this.flow(source.body)),first=body[0];
      // The space after a Word or Google Docs back-link number separates nothing. A heading
      // reference must still span its exact cached label, including a nonbreaking space.
      const lead=first?.type==="breditor/paragraph"?first.children[0]:undefined;
      if(lead?.kind==="text"&&!lead.formats.some(format=>format.type===crossReferenceFormat)){
        lead.text=lead.text.replace(/^[ \u00a0]+/u,"");if(!lead.text)first!.children.shift();
      }
      notes.push(element(this.b,"note",body,{"breditor/note-id":source.id!,"breditor/note-kind":source.kind}));
    }
    return notes.length?richNotesContainer(this.b,notes):undefined;
  }
  /** The note id a reference marker points at: `<sup><a href="#id"></a></sup>` or a marked bare `<a>`. */
  #noteRef(node:HtmlElement):string|undefined {
    if(!this.#notes.size)return undefined;
    const target=(a:HtmlElement)=>{
      if(this.#markedHeadingReference(a))return undefined;
      const href=attribute(a,"href");return href?.startsWith("#")&&this.#notes.has(href.slice(1))?href.slice(1):undefined;
    };
    if(node.tagName==="sup"){const significant=node.childNodes.filter(n=>isElement(n)||plainText(n).trim()!=="");const only=significant[0];return significant.length===1&&only&&isElement(only)&&only.tagName==="a"?target(only):undefined;}
    if(node.tagName==="a"&&(["doc-noteref"].includes(attribute(node,"role")??"")||(attribute(node,"class")??"").split(/[\t\n\f\r ]+/).includes("footnote-ref")||attribute(node,"data-footnote-ref")!==undefined))return target(node);
    return undefined;
  }
  /** Attach one note to the grapheme before its marker; refused (reported) when there is none. */
  #attachNote(output:Node[],key:string):void {
    const value=this.#notes.get(key),last=output.at(-1);this.#usedNotes.add(key);
    if(value===undefined||last?.kind!=="text"||!last.text||last.text.endsWith("\n")||last.formats.some(f=>f.type===footnoteFormat)){this.b.loss("removed-content");return;}
    const length=lastGraphemeLength(last.text),anchor=last.text.slice(-length);
    last.text=last.text.slice(0,-length);if(!last.text)output.pop();
    this.b.node();output.push({kind:"text",text:anchor,formats:[...last.formats,footnoteLiteral({id:`fn-${this.b.id()}`,text:value})].sort((a,c)=>a.type<c.type?-1:a.type>c.type?1:0)});
  }
  /** V6 slice 16: comments seen in a text block before any text, anchored before its first grapheme. */
  #leadingComments=new WeakMap<Node[],string[]>();
  /** The admitted data of one parsed comment node, or `undefined` (reported) when the law refuses it. */
  #commentData(node:HtmlNode):string|undefined{
    const data=(node as unknown as {data:string}).data;
    // Clipboard plumbing, not authored content: CF_HTML fragment markers and Office conditional comments.
    if(/^\s*(?:StartFragment|EndFragment)\s*$/i.test(data)||/^\[if\b|^\[endif\]|<!\[endif\]$/i.test(data))return undefined;
    if(isHtmlCommentText(data))return data;
    this.b.loss("removed-content");return undefined;
  }
  /** Rich V6 inline comment: after the grapheme before it, joined with a comment already there; before the
   * first grapheme when no text precedes it in this block. */
  #attachComment(output:Node[],data:string):void {
    const last=output.at(-1);
    if(last?.kind!=="text"||!last.text){const pending=this.#leadingComments.get(output)??[];pending.push(data);this.#leadingComments.set(output,pending);return;}
    const length=lastGraphemeLength(last.text),existing=last.formats.find(f=>f.type===htmlCommentAnchorFormat);
    const current=existing?htmlCommentAnchorOf(existing):undefined;
    if(existing&&last.text.length===length&&current?.placement===1){
      const joined=current.text+htmlCommentJoin+data;
      if(!isHtmlCommentText(joined)){this.b.loss("removed-content");return;}
      last.formats=last.formats.map(f=>f===existing?htmlCommentAnchorLiteral({...current,text:joined}):f);return;
    }
    if(existing){this.b.loss("removed-content");return;}
    const anchor=last.text.slice(-length);last.text=last.text.slice(0,-length);if(!last.text)output.pop();
    this.b.node();output.push({kind:"text",text:anchor,formats:sortFormats([...last.formats,htmlCommentAnchorLiteral({id:`hc-${this.b.id()}`,placement:1,text:data})])});
  }
  /** Anchor this block's leading comments before the first grapheme of the text just appended. */
  #anchorLeadingComments(output:Node[]):void {
    const pending=this.#leadingComments.get(output),last=output.at(-1);
    if(!pending||last?.kind!=="text"||!last.text)return;
    this.#leadingComments.delete(output);
    const data=pending.join(htmlCommentJoin);
    if(!isHtmlCommentText(data)||last.formats.some(f=>f.type===htmlCommentAnchorFormat)){this.b.loss("removed-content");return;}
    const length=firstGraphemeLength(last.text),head=last.text.slice(0,length);
    output.splice(output.length-1,0,{kind:"text",text:head,formats:sortFormats([...last.formats,htmlCommentAnchorLiteral({id:`hc-${this.b.id()}`,placement:2,text:data})])});
    this.b.node();last.text=last.text.slice(length);if(!last.text)output.pop();
  }
  /** A block that ended with leading comments and no text keeps none of them (reported). */
  #dropLeadingComments(output:Node[]):void {if(this.#leadingComments.delete(output))this.b.loss("removed-content");}
  /** The source is Notion's clipboard HTML, whose to-dos are `[ ]`/`[x]` bullet prefixes. */
  notionClipboard=false;
  // --- Rich V6 slice 17: General HTML Support -------------------------------------------------------------
  // Only names the host allowlist admits are kept; native meaning wins (`u`/`s`/`del` stay underline/strike, `lang`
  // stays the text language, `colspan`/`rowspan` stay the merge, `value` stays the item ordinal), so a General
  // HTML attribute or style declaration holds only what native conversion would otherwise drop.
  #ghsPolicyRead=false;#ghsPolicyValue:GeneralHtmlImportPolicy|null=null;
  #ghsInfo=new Map<HtmlElement,GeneralHtmlInfo|undefined>();
  #ghsPolicy():GeneralHtmlImportPolicy|null{
    if(!this.#ghsPolicyRead){this.#ghsPolicyRead=true;const policy=this.capabilities.generalHtml?.()??null;this.#ghsPolicyValue=policy&&Array.isArray(policy.elements)&&Array.isArray(policy.attributes)?policy:null;}
    return this.#ghsPolicyValue;
  }
  /** The kept attributes of one element (memoized): the canonical list, its names and the style properties it took. */
  #ghs(node:HtmlElement):GeneralHtmlInfo|undefined{
    const policy=this.#ghsPolicy();if(!policy)return undefined;
    if(this.#ghsInfo.has(node))return this.#ghsInfo.get(node);
    const element=ghsCarrierElement(node,policy),info=element===undefined?undefined:this.#ghsCollect(node,element,policy);
    this.#ghsInfo.set(node,info);return info;
  }
  #ghsCollect(node:HtmlElement,element:string,policy:GeneralHtmlImportPolicy):GeneralHtmlInfo|undefined{
    const admits=(name:string)=>policy.attributes.some(entry=>entry===name||entry==="aria-*"&&name.startsWith("aria-")||entry==="data-*"&&name.startsWith("data-"));
    const pairs:[string,string][]=[],css=new Set<string>();
    for(const attr of node.attrs){
      const name=attr.name;
      if(attr.namespace!==undefined||attr.prefix!==undefined||!admits(name)||pairs.some(([other])=>other===name))continue;
      // Native meaning wins.
      if(name==="lang"&&this.capabilities.textLanguage||(name==="colspan"||name==="rowspan")||name==="value"&&element==="li"||name==="id"&&this.#anchors.has(node))continue;
      if(name==="style"){
        const kept=new Map<string,string>();
        for(const declaration of attr.value.split(";")){
          const colon=declaration.indexOf(":");if(colon<0)continue;
          const property=declaration.slice(0,colon).trim().toLowerCase(),value=declaration.slice(colon+1).trim().replace(/[\t\n\f\r ]+/gu," ");
          if(nativeStyle(element,property)||this.capabilities.tablePresentation===true&&presentationOwnsCss(element,property,value)||!isCanonicalStyle(`${property}: ${value}`))continue;
          kept.delete(property);kept.set(property,value);
        }
        const style=[...kept].map(([property,value])=>`${property}: ${value}`).join("; ");
        if(!kept.size||!isCanonicalStyle(style))continue;
        for(const property of kept.keys())css.add(property);
        pairs.push([name,style]);continue;
      }
      const value=attr.value.normalize("NFC");
      if(generalAttributeAdmitted(element,name,value))pairs.push([name,value]);
    }
    if(!pairs.length)return undefined;
    pairs.sort(([x],[y])=>x<y?-1:x>y?1:0);
    const list=pairs.map(([name,value])=>`${name}="${escapeAttributeValue(value)}"`).join(" ");
    // Over the bounds (32 attributes, 4096 bytes): every attribute stays reported.
    if(pairs.length>generalHtmlLimits.attributes||!isValidHtmlAttributes(element,list))return undefined;
    return {attributes:list,kept:new Set(pairs.map(([name])=>name)),css,stored:false};
  }
  /** The CSS properties General HTML keeps for `node` (table presentation leaves them alone). */
  generalKeptCss(node:HtmlElement):ReadonlySet<string>{return this.#ghs(node)?.css??new Set();}
  /** The canonical attributes a carrier stores for `node` (marked kept), or `undefined`. */
  generalAttributes(node:HtmlElement):string|undefined{const info=this.#ghs(node);if(!info)return undefined;info.stored=true;return info.attributes;}
  #storeGeneralAttributes(node:HtmlElement,target:Element|undefined):void{
    if(!target)return;const list=this.generalAttributes(node);if(list!==undefined)target.properties[htmlAttributesProperty]=list;
  }
  /** The admitted block element name of `node`, or `undefined` (native conversion owns it). */
  #ghsBlockName(node:HtmlElement):string|undefined{
    const policy=this.#ghsPolicy(),name=node.tagName;
    if(!policy||!isHtmlBlockName(name)||!policy.elements.includes(name))return undefined;
    if(name==="figure"&&node.childNodes.some(n=>isElement(n)&&["img","picture","table"].includes(n.tagName)))return undefined;
    return name;
  }
  #ghsDetails(node:HtmlElement):boolean{
    if(this.#ghsBlockName(node)===undefined)return false;
    const summary=node.childNodes.find((n):n is HtmlElement=>isElement(n)&&n.tagName==="summary");
    return summary===undefined||summary.childNodes.some(n=>isElement(n)&&this.blockLevel(n));
  }
  /** Push `node`'s inline element onto the stack of `state`; whether it is kept. */
  #ghsInline(node:HtmlElement,state:StyleState):boolean{
    const policy=this.#ghsPolicy();if(!policy)return false;
    const name=ghsName(node);if(!isHtmlInlineName(name)||nativeInlineExports.has(name)||!policy.elements.includes(name))return false;
    const info=this.#ghs(node);if(name==="span"&&!info)return false;
    const current=state.formats.get(htmlInlineFormat)?.properties[htmlStackProperty];
    const stack=`${typeof current==="string"?current:""}<${name}${info?` ${info.attributes}`:""}>`;
    if(!isValidHtmlStack(stack)){this.b.loss("unsupported-element");return false;}
    state.formats.set(htmlInlineFormat,{type:htmlInlineFormat,properties:{[htmlStackProperty]:stack}});
    if(info)info.stored=true;return true;
  }
  /** Kept attributes no stored form ended up holding are reported once per element. */
  reportUnstoredGeneralHtml():void{for(const info of this.#ghsInfo.values())if(info&&!info.stored)this.b.loss("unsupported-attribute");}
  constructor(readonly b:Budget,readonly options:InterchangeOptions,readonly sheets:Stylesheets,readonly capabilities:ImportCapabilities={listNumbering:false},
    private readonly interchangeNewline?:HtmlElement){}
  /** Cascaded CSS of one element; custom properties come from its nearest HTML ancestor (computed first, once). */
  css(node:HtmlElement):Map<string,string>{return this.#cascade(node).values;}
  #cascade(node:HtmlElement):CascadedStyle{
    let value=this.#css.get(node);if(value)return value;
    const chain:HtmlElement[]=[];
    for(let at:HtmlElement|undefined=node;at&&!this.#css.has(at);){chain.push(at);const up:unknown=at.parentNode;at=up&&typeof up==="object"&&"tagName" in up?up as HtmlElement:undefined;}
    for(const item of chain.reverse()){
      const up:unknown=item.parentNode,parent=up&&typeof up==="object"&&"tagName" in up?this.#css.get(up as HtmlElement)?.customs:undefined;
      const important=new Set<string>();this.#css.set(item,this.sheets.apply(item,declarations(item,this.b,important),important,parent));
    }
    return this.#css.get(node)!;
  }
  /** V6 slice 6: an image's or figure's layout; physical floats follow the nearest `dir`. */
  #importedLayout(node:HtmlElement,css:ReadonlyMap<string,string>){
    let dir:string|undefined;
    for(let at:unknown=node;at&&typeof at==="object"&&"tagName" in at&&dir===undefined;at=(at as HtmlElement).parentNode)dir=attribute(at as HtmlElement,"dir")?.trim().toLowerCase();
    return importedImageLayout(css,dir==="rtl",attribute(node,"style"));
  }
  /** V6 slice 6: the layout declarations an image or figure interprets (none when it declares no layout). */
  #imageLayoutCss(node:HtmlElement,css:ReadonlyMap<string,string>):readonly string[]{
    if(this.capabilities.imageLayout!==true||(node.tagName!=="img"&&node.tagName!=="figure")||this.#importedLayout(node,css)===undefined)return [];
    return imageLayoutCssNames;
  }
  /** `interpreted` names attributes that structural conversion already consumed for this node. */
  style(node:HtmlElement,parent:StyleState,interpreted?:ReadonlySet<string>,privateFragment=false):StyleState {
    if(interpreted===undefined&&node.tagName==="ol"&&this.capabilities.listNumbering)interpreted=this.capabilities.listMarkers===true?markerNumberingAttributes:numberingAttributes;
    if(this.#anchors.has(node))interpreted=new Set([...(interpreted??[]),"name"]);
    // V6 slice 4: table import interprets cell and table presentation (`table_presentation.ts`).
    const presentation=this.capabilities.tablePresentation===true?presentationCssNames(node.tagName):[],presentationAttributes=this.capabilities.tablePresentation===true?presentationAttributeNames(node.tagName):[];
    if(presentationAttributes.length)interpreted=new Set([...(interpreted??[]),...presentationAttributes]);
    const ghs=this.#ghs(node);if(ghs)interpreted=new Set([...(interpreted??[]),...ghs.kept]);
    // Google Docs smart chips (`smart_chips.ts`): the visible text stays; one `smart-chip` notice per chip.
    const chip=smartChipOf(node);
    if(chip){interpreted=new Set([...(interpreted??[]),smartChipAttribute]);this.b.loss("smart-chip");}
    for(const attr of node.attrs)if(attr.namespace!==undefined||attr.prefix!==undefined||!this.#knownAttribute(node,attr.name,attr.value,interpreted))this.b.loss("unsupported-attribute");
    const css=this.css(node),broken=this.#breakConsumed.has(node)?this.#carrier.has(node)?carrierProperties:new Set<string>(breakProperties):undefined;
    // V6 slice 6: a floated or inline-block image or figure interprets its layout declarations.
    const layout=this.#imageLayoutCss(node,css);
    const consumed=presentation.length||layout.length?new Set([...(broken??[]),...presentation,...layout]):broken;
    const listStyle=this.#listStyleConsumed.has(node),checklist=this.#checklistLayout.has(node);
    // V4: `href="#name"` (or `#bm-name`) is an internal link; the external link policy never sees it.
    const internal=privateFragment?undefined:this.#internalHref(node),linkless=privateFragment||internal!==undefined?{...node,attrs:node.attrs.filter(attr=>attr.name!=="href")}:node;
    const filtered=presentationAttributes.length?{...linkless,attrs:linkless.attrs.filter(attr=>!presentationAttributes.includes(attr.name))}:linkless;
    // A person chip outside any link reads as a `mailto:` link to its email, under the same link policy as `<a href>`.
    const source=chip?.email!==undefined&&node.tagName==="span"&&!insideLink(node)?{...filtered,tagName:"a",attrs:[...filtered.attrs,{name:"href",value:`mailto:${chip.email}`}]}:filtered;
    const state=styleFor(source,parent,this.b,consumed||listStyle||checklist||ghs?.css.size?new Map([...css].filter(([name])=>!consumed?.has(name)&&!ghs?.css.has(name)&&!(listStyle&&name==="list-style-type")&&!(checklist&&checklistLayoutProperties.has(name)))):css,this.options.valuePolicy,linkPolicyOf(this.options));
    if(internal!==undefined)state.formats.set("breditor-inline/link",internalLinkFormat(internal));
    if((internal!==undefined||privateFragment)&&attribute(node,"target")?.toLowerCase()==="_blank")this.b.loss("unsupported-attribute");
    if(this.capabilities.textLanguage)this.#language(node,state);
    return state;
  }
  /**
   * V4: `lang` (or the equivalent `xml:lang`) on any element becomes the text language
   * of every text run below it, exactly as HTML inherits it; a block-level value therefore tags the
   * block's runs. A well-formed tag is stored in canonical case. `lang=""` means unknown and
   * removes an inherited language without a notice. A malformed, private-use, extension or
   * over-long tag also removes it and reports `unsupported-attribute`. When both attributes are
   * present `lang` is used and a disagreeing `xml:lang` is reported. An inline element's explicit `ltr`/`rtl`
   * opposite to the direction derived from its own language (`languageTagDirectionV1`) is reported.
   */
  #language(node:HtmlElement,state:StyleState):void {
    this.#languageValue(node,state);
    // Inline `dir` is not stored: export derives it from the run's language (docs/RICH_LANGUAGE_V4.md,
    // "Inline direction"), so a Breditor export round trips. Only an element carrying its own language and an
    // explicit direction opposite to the derived one is reported. A `dir` on an element without its own `lang`
    // (an LTR phone number in Hebrew text, MediaWiki `<span dir>`) is dropped silently, as in V1-V3, and a tag
    // already reported as malformed is not reported twice. `dir` is matched as HTML does (asciiLowercase): a
    // padded value such as " rtl " is invalid, never a conflict (styleFor reports it once, like `dir="sideways"`).
    const dir=asciiLowercase(attribute(node,"dir"));
    const ownLanguage=attribute(node,"lang")!==undefined||attribute(node,"xml:lang")!==undefined;
    if(inlineTags.has(node.tagName)&&(dir==="ltr"||dir==="rtl")){
      const derived=languageTagDirectionV1(state.formats.get(textLanguageFormat)?.properties[textLanguageTag]);
      // V6 stores an inline `ltr`/`rtl` as the explicit run direction, except when it only restates the direction
      // its own language derives (what a language-only export writes), so V6 HTML round trips exactly.
      if(this.capabilities.textDirection===true){
        if(ownLanguage&&derived===dir)state.formats.delete(textDirectionFormat);
        else state.formats.set(textDirectionFormat,{type:textDirectionFormat,properties:{[textDirectionProperty]:dir==="ltr"?1:2}});
        return;
      }
      if(ownLanguage&&derived!==null&&derived!=="auto"&&derived!==dir)this.b.loss("unsupported-attribute");
    }
  }
  #languageValue(node:HtmlElement,state:StyleState):void {
    const plain=attribute(node,"lang"),xml=attribute(node,"xml:lang"),raw=plain??xml;
    if(raw===undefined)return;
    const value=raw.replace(htmlSpace,"");
    if(plain!==undefined&&xml!==undefined&&canonicalLanguageTagV1(xml.replace(htmlSpace,""))!==canonicalLanguageTagV1(value))this.b.loss("unsupported-attribute");
    if(!value){state.formats.delete(textLanguageFormat);return;}
    const tag=canonicalLanguageTagV1(value);
    if(tag===null){state.formats.delete(textLanguageFormat);this.b.loss("unsupported-attribute");return;}
    state.formats.set(textLanguageFormat,{type:textLanguageFormat,properties:{[textLanguageTag]:tag}});
  }
  #knownAttribute(node:HtmlElement,name:string,value:string,interpreted?:ReadonlySet<string>):boolean {
    if(knownAttributes.has(name)||interpreted?.has(name))return true;
    if(this.#references&&name===headingMarker&&/^h[1-6]$/u.test(node.tagName)&&validHeadingId(value))return true;
    if(this.#references&&name===captionMarker&&(node.tagName==="table"||node.tagName==="figure")&&validHeadingId(value))return true;
    // A table `border` that parses as zero (HTML's non-negative integer rules) draws no border, as without it.
    if(name==="border"&&node.tagName==="table"&&/^[\t\n\f\r ]*\+?0+(?!\d)/u.test(value))return true;
    // Interpreted (and reported as `table-cell-style` unless kept) by `styleFor`.
    if((name==="valign"||name==="bgcolor")&&tableStructure.has(node.tagName))return true;
    // Legacy `<font color face size>` (LibreOffice's HTML writer, Gmail and other mail clients): read by `declarations`.
    if(node.tagName==="font"&&(name==="color"||name==="face"||name==="size"))return true;
    if(this.#carrier.has(node)&&carrierAttributes.has(name))return true;
    // Namespace declarations (Office `xmlns:o`, Sheets `xmlns`) and `xml:lang` (same as `lang`) are syntax, not content.
    if(name==="xmlns"||name.startsWith("xmlns:")||name==="xml:lang")return true;
    // Structural ARIA that only restates the list/paragraph structure being imported.
    // GitHub link hovercard metadata and Notion's per-run `data-token-index` describe nothing the content keeps.
    if(githubLinkMetadata(node,name)||name==="data-token-index"&&node.tagName==="span")return true;
    // V6 slice 5: the Breditor layout marker is the table role, read by `importTable`.
    if(name==="data-breditor-table-role"&&node.tagName==="table"&&this.capabilities.layoutTables===true)return true;
    return name==="role"&&structuralRoles.has(value.trim().toLowerCase())||name==="aria-level"&&node.tagName==="li";
  }
  /** The extension mark a `<span>` with a converter's class carries (`literal` undefined, reported as
   * `unsupported-attribute`, when its attributes break the contract); the converter's attributes are interpreted. */
  #extensionMark(node:HtmlElement):{readonly literal:Literal|undefined;readonly attributes:ReadonlySet<string>}|undefined {
    const marks=extensionMarksOf(this.options).byClass;
    if(node.tagName!=="span"||marks.size===0)return undefined;
    const mark=(attribute(node,"class")??"").split(/[\t\n\f\r ]+/).map(token=>marks.get(token)).find(Boolean);
    if(!mark)return undefined;
    const literal=extensionMarkLiteral(mark,name=>attribute(node,name));
    if(!literal)this.b.loss("unsupported-attribute");
    return {literal,attributes:mark.attributes};
  }
  /** Bookmark-capable owners only: the bookmark name of an `<a href="#…">` fragment in the native grammar. */
  #internalHref(node:HtmlElement):string|undefined {
    if(!this.capabilities.bookmarks||node.tagName!=="a")return undefined;
    const raw=attribute(node,"href");
    return raw?.startsWith("#")?anchorName(raw.slice(1)):undefined;
  }
  /**
   * V4 anchors of one `<p>`, `<h1>`–`<h6>` or `<pre>`: its own `id`, then every `<a name>` /
   * `<a id>` inside it, in document order. Collected before the block converts so `name` is consumed.
   */
  #anchorCandidates(node:HtmlElement):string[] {
    if(!this.capabilities.bookmarks)return [];
    const found:string[]=[],own=attribute(node,"id"),referenceId=this.#references&&/^h[1-6]$/u.test(node.tagName)?attribute(node,headingMarker):undefined;
    if(own!==undefined&&!(validHeadingId(referenceId)&&validHeadingAnchor(referenceId,own)&&!own.startsWith(bookmarkIdPrefix)))found.push(own);
    const walk=(items:readonly HtmlNode[])=>{for(const item of items){if(!isElement(item))continue;
      if(item.tagName==="a"){const value=attribute(item,"name")??attribute(item,"id");if(value!==undefined){found.push(value);this.#anchors.add(item);}}
      walk(item.childNodes);}};
    walk(node.childNodes);return found;
  }
  /**
   * The first valid, unused candidate becomes the bookmark of the block's first paragraph, heading or code
   * block. Invalid names, names already used in this import and further anchors are reported
   * (`unsupported-attribute`): a document has at most one bookmark per block and unique names.
   */
  #adoptAnchors(candidates:readonly string[],output:readonly Element[],start:number):void {
    if(!candidates.length)return;
    const target=output.slice(start).find(n=>["breditor/paragraph","breditor/heading","breditor/code-block"].includes(n.type));
    for(const raw of candidates){
      const name=anchorName(raw);
      if(target&&name!==undefined&&!this.#bookmarkNames.has(name)&&target.properties[bookmarkProperty]===undefined){target.properties[bookmarkProperty]=name;this.#bookmarkNames.add(name);}
      else this.b.loss("unsupported-attribute");
    }
  }
  #metadata(node:HtmlElement):boolean {
    if(!metadata.has(node.tagName))return false;
    // A referenced external stylesheet is never loaded; its styling is reported, other links are companions.
    if(node.tagName==="link"&&(attribute(node,"rel")??"").toLowerCase().split(/\s+/).includes("stylesheet"))this.b.loss("unsupported-style");
    return true;
  }
  /** Producer-private paragraph-mark placeholders: Word `<o:p>` and Word for the web `EOP` runs holding only (no-break) spaces. */
  #paragraphMark(node:HtmlElement):boolean {
    return(node.tagName==="o:p"||node.tagName==="span"&&(attribute(node,"class")??"").split(/\s+/).includes("EOP"))&&node.childNodes.every(n=>!isElement(n))&&!/[^\t\n\f\r \u00a0]/.test(plainText(node));
  }
  #safe(node:HtmlElement):boolean {
    if(node.tagName==="style"&&this.sheets.consumed(node))return false;
    if(this.#metadata(node))return false;
    if(node.namespaceURI!=="http://www.w3.org/1999/xhtml"||removed.has(node.tagName)||this.#hidden(node)){this.b.loss("removed-content");return false;}return true;
  }
  #hidden(node:HtmlElement):boolean {
    if(attribute(node,"hidden")!==undefined)return true;
    const css=this.css(node);return css.get("display")?.trim().toLowerCase()==="none"||["hidden","collapse"].includes(css.get("visibility")?.trim().toLowerCase()??"")||css.get("mso-hide")?.trim().toLowerCase()==="all";
  }
  excluded(node:HtmlElement):boolean{return this.#hidden(node);}
  #containsBlock(node:HtmlElement):boolean {
    let value=this.#blockDescendant.get(node);if(value===undefined){value=node.childNodes.some(n=>isElement(n)&&(this.blockLevel(n)||this.#containsBlock(n)));this.#blockDescendant.set(node,value);}return value;
  }
  /**
   * Whether an element starts its own block: a block element of the policy, or an inline-level text
   * element (never a replaced or void one) whose author CSS gives it a block `display`.
   */
  blockLevel(node:HtmlElement):boolean {
    if(blocks.has(node.tagName))return true;
    if(node.namespaceURI!=="http://www.w3.org/1999/xhtml"||["br","wbr","img","ruby","rt","rp","rb","rtc"].includes(node.tagName)||removed.has(node.tagName)||formControls.has(node.tagName))return false;
    const display=this.css(node).get("display")?.trim().toLowerCase();
    return display!==undefined&&blockDisplays.has(display);
  }
  #inlineText(output:Node[],value:string,state:StyleState,joinsPreviousText:boolean):void {
    if(state.whiteSpace==="normal")value=value.replace(/[\t\n\f\r ]+/g," ");
    else if(state.whiteSpace==="pre-line")value=value.replace(/[\t\f\r ]+/g," ");
    if(state.whiteSpace!=="pre"&&!joinsPreviousText)value=value.replace(/^ +/,"");
    if(!value)return;
    const leading=this.#leadingReferences.has(output),start=output.length,previous=output.at(-1),offset=previous?.kind==="text"?previous.text.length:0;
    append(this.b,output,value,[...state.formats.values()]);
    if(leading)this.#anchorLeadingReferences(output,output.at(-1)===previous?start-1:start,output.at(-1)===previous?offset:0);
    if(this.capabilities.htmlComments)this.#anchorLeadingComments(output);
    const last=output.at(-1);if(last?.kind==="text"){if(state.whiteSpace==="pre")this.#preservedEnd.add(last);else this.#preservedEnd.delete(last);}
  }
  inline(nodes:readonly HtmlNode[],state:StyleState,joinsPreviousText=false):Node[] {
    const output:Node[]=[],syntheticBreaks=new Set<Text>();
    const joinsText=()=>{
      const previous=output.at(-1);
      return previous===undefined?joinsPreviousText:previous.kind==="text"&&!/[ \n]$/.test(previous.text);
    };
    const writeText=(value:string,style:StyleState)=>this.#inlineText(output,value,style,joinsText());
    const walk=(items:readonly HtmlNode[],parent:StyleState)=>{
      for(const node of items){
        if(!isElement(node)){
          if(node.nodeName==="#text")writeText(plainText(node).slice(this.#glyphs.get(node)??0),parent);
          // Rich V6: a comment inside text is kept on its anchor grapheme.
          else if(node.nodeName==="#comment"&&this.capabilities.htmlComments){const data=this.#commentData(node);if(data!==undefined)this.#attachComment(output,data);}
          continue;
        }
        if(!this.#safe(node)||this.#markers.has(node)||this.#checkboxes.has(node)||this.#paragraphMark(node)||node===this.interchangeNewline||this.#noteContainers.has(node)||this.#noteBacklinks.has(node))continue;
        // Rich V6 notes: a reference marker anchors its note on the grapheme before it.
        const richReference=this.#richReference(node);if(richReference!==undefined){this.#attachRichReference(output,richReference);continue;}
        // Opt-in footnote extension: a reference marker attaches its note to the preceding grapheme.
        const noteRef=this.#noteRef(node);if(noteRef!==undefined){this.#attachNote(output,noteRef);continue;}
        // A due date, reminder or assignee inside a task item keeps its text but not its meaning.
        // V4: Word's `<br clear=all style='page-break-before:always'>` splits the paragraph at a page break.
        if(node.tagName==="br"&&this.#breakCarrier(node)){this.style(node,parent);output.push(this.#pageBreak(false));continue;}
        // Opt-in ruby extension: each base/`<rt>` pair becomes base text carrying the annotation.
        if(node.tagName==="ruby"&&this.capabilities.ruby){this.#ruby(node,this.style(node,parent),walk);continue;}
        // V6 slice 12c: an inline formula span. The exported form keeps its pieces' styles; Pandoc's delimited form
        // becomes the bare source. The markup is only parsed, never rendered or run.
        if(this.capabilities.embeds){
         const text=plainText(node),exact=inlineMathFromSpan(node.tagName,name=>attribute(node,name),text);
         if(exact){const next=this.style(node,parent,inlineMathAttributes);next.formats.set(inlineMathFormat,exact);walk(node.childNodes,next);continue;}
         const delimited=delimitedInlineMath(node.tagName,attribute(node,"class"),text);
         if(delimited!==undefined){const next=this.style(node,parent);next.formats.set(inlineMathFormat,inlineMathLiteral(delimited));writeText(delimited,next);continue;}
        }
        // V6 slice 8: a `<span id="bm-name">` (this exporter's form) inside a block is an inline bookmark
        // over its text. A name already taken by a bookmark keeps its text only (`unsupported-attribute`).
        if(this.capabilities.inlineBookmarks&&node.tagName==="span"){
         // Only this exporter's `bm-` ids: arbitrary page ids (headline or citation spans) stay plain text.
         const raw=attribute(node,"id"),name=raw?.startsWith(bookmarkIdPrefix)?anchorName(raw):undefined;
         if(name!==undefined&&!this.#bookmarkNames.has(name)){
          this.#bookmarkNames.add(name);
          const next=this.style(node,parent,inlineBookmarkAttributes);next.formats.set(bookmarkAnchorFormat,bookmarkAnchorLiteral(name));walk(node.childNodes,next);continue;
         }
        }
        if(this.#references&&this.#markedHeadingReference(node)){
          const target=nativeHeadingTarget(attribute(node,targetAttribute),attribute(node,displayAttribute),this.capabilities.crossReferenceTargets===true);
          const href=attribute(node,"href"),anchor=href?.startsWith("#")?href.slice(1):undefined;
          const privateFragment=target!==undefined&&(target.kind==="heading"?validHeadingAnchor(target.id,anchor):target.kind==="caption"?anchor===captionAnchor(target.id)
            :target.kind==="bookmark"?anchor===`${bookmarkIdPrefix}${target.id}`:anchor!==undefined&&this.#richSources.has(anchor));
          const next=this.style(node,parent,crossReferenceAttributes,privateFragment);
          next.formats.delete("breditor-inline/link");
          const pieces=this.inline(node.childNodes,next,joinsText()),cached=pieces.map(nodeText).join("");
          const literal=privateFragment&&validCachedHeading(cached)&&!crossReferenceEdgeSpace.test(cached)&&!crossReferenceEdgeSpace.test(plainText(node))
            &&pieces.every(piece=>piece.kind==="text"&&!piece.formats.some(format=>incompatibleCrossReferenceMarks.has(format.type)))
            ?this.#references.pending({...target,cached},anchor!):undefined;
          if(!literal)this.b.loss("unsupported-attribute");
          for(const piece of pieces){
            if(piece.kind!=="text"){output.push(piece);continue;}
            if(literal)piece.formats=[...piece.formats,literal].sort((a,c)=>a.type<c.type?-1:a.type>c.type?1:0);
            // The child pieces already consumed the conversion node budget.
            const previous=output.at(-1),start=output.length,offset=previous?.kind==="text"?previous.text.length:0;
            if(previous?.kind==="text"&&JSON.stringify(previous.formats)===JSON.stringify(piece.formats))previous.text+=piece.text;
            else output.push(piece);
            if(this.#leadingReferences.has(output))this.#anchorLeadingReferences(output,output.at(-1)===previous?start-1:start,output.at(-1)===previous?offset:0);
            if(this.capabilities.htmlComments)this.#anchorLeadingComments(output);
            const last=output.at(-1);
            if(last?.kind==="text"){if(this.#preservedEnd.has(piece))this.#preservedEnd.add(last);else this.#preservedEnd.delete(last);}
          }
          continue;
        }
        // V4: the exact exported mention span becomes a mention over its `@label` text.
        const mention=this.capabilities.mentions?mentionFromSpan(node.tagName,name=>attribute(node,name),plainText(node),this.capabilities.mentionKinds===true):undefined;
        // V6 slice 19: the exact exported merge field span becomes a field over its label text.
        const field=!mention&&this.capabilities.templates===true?fieldFromSpan(node.tagName,name=>attribute(node,name),plainText(node)):undefined;
        if(field){const next=this.style(node,parent,fieldAttributes);next.formats.set(mergeFieldFormat,field);walk(node.childNodes,next);continue;}
        // A host converter's extension mark: `<span class>` whose data attributes fit the format's contract.
        const mark=mention?undefined:this.#extensionMark(node);
        const next=this.style(node,parent,mention?mentionAttributes:mark?.attributes);
        if(mention)next.formats.set(mentionFormat,mention);
        if(mark?.literal)next.formats.set(mark.literal.type,mark.literal);
        const general=!mention&&!mark&&this.#ghsInline(node,next);
        if(node.tagName==="br"){if(attribute(node,"data-breditor-placeholder")!=="1")append(this.b,output,"\n",[...next.formats.values()]);continue;}
        if(node.tagName==="o:p"){walk(node.childNodes,next);continue;}
        if(node.tagName==="img"){const image=this.image(node,next);if(image)output.push(image);else writeText(attribute(node,"alt")??"",next);continue;}
        if(formControls.has(node.tagName)){this.b.loss("removed-content");continue;}
        // An author-CSS block inside text that must stay one block (a heading's kicker line): its own line.
        if(!blocks.has(node.tagName)&&this.blockLevel(node)){
          const last=output.at(-1);if(last?.kind==="text"&&!last.text.endsWith("\n")&&last.text)append(this.b,output,"\n",[...parent.formats.values()]);
          walk(node.childNodes,next);
          const end=output.at(-1);if(end?.kind==="text"&&end.text&&!end.text.endsWith("\n")){append(this.b,output,"\n",[...parent.formats.values()]);syntheticBreaks.add(output.at(-1) as Text);}
          continue;
        }
        if(!general){
          if(!inlineTags.has(node.tagName))this.b.loss("unsupported-element");
          if(node.tagName==="small"||node.tagName==="big"||node.tagName==="abbr")this.b.loss("unsupported-style");
          if(approximatedInlineElements.has(node.tagName))this.b.loss("style-approximation");
        }
        // `<q>` renders quotation marks; they become text, alternating double and single by nesting
        // (a kept General HTML `<q>` draws its own).
        if(node.tagName==="q"&&!general){const marks=this.#quoteMarks(node);writeText(marks[0],next);walk(node.childNodes,next);writeText(marks[1],next);continue;}
        walk(node.childNodes,next);
      }
    };
    walk(nodes,state);
    this.#dropLeadingComments(output);this.#dropLeadingReferences(output);
    // A line break added after an author-CSS block that ends the text separates nothing.
    const last=output.at(-1);
    if(last?.kind==="text"&&syntheticBreaks.has(last)&&last.text.endsWith("\n")){last.text=last.text.slice(0,-1);if(!last.text)output.pop();}
    return output;
  }
  /**
   * `<ruby>`: base nodes up to each `<rt>` take that annotation (`rp` is presentation, `rb` unwraps).
   * The reading is whitespace-collapsed and must satisfy the annotation policy; otherwise, or for
   * a base without `<rt>`, the base stays plain text and the reading is dropped (`removed-content`).
   * Nested annotation containers (`rtc`) are reported as `unsupported-element`.
   */
  #ruby(node:HtmlElement,state:StyleState,walk:(items:readonly HtmlNode[],parent:StyleState)=>void):void {
    let base:HtmlNode[]=[];
    const emit=(annotation?:string)=>{if(!base.length)return;walk(base,annotation===undefined?state:{...state,formats:new Map(state.formats).set(rubyFormat,rubyLiteral(annotation))});base=[];};
    for(const child of node.childNodes){
      if(!isElement(child)){base.push(child);continue;}
      if(child.tagName==="rp")continue;
      if(child.tagName==="rb"){base.push(...child.childNodes);continue;}
      if(child.tagName==="rtc"){this.b.loss("unsupported-element");continue;}
      if(child.tagName!=="rt"){base.push(child);continue;}
      const reading=plainText(child).replace(/[\t\n\f\r ]+/g," ").replace(htmlSpace,"");
      if(base.length&&isRubyAnnotation(reading))emit(reading);else{if(reading)this.b.loss("removed-content");emit();}
    }
    emit();
  }
  #soleBreak(nodes:readonly HtmlNode[]):boolean {
    const empty=(n:HtmlNode):boolean=>isElement(n)?inlineTags.has(n.tagName)&&n.childNodes.every(empty):!plainText(n).trim();
    const significant=nodes.filter(n=>!empty(n));
    return significant.length===1&&isElement(significant[0]!)&&significant[0]!.tagName==="br";
  }
  #quoteMarks(node:HtmlElement):readonly [string,string] {
    let depth=0;for(let at:unknown=node.parentNode;at&&typeof at==="object"&&"tagName" in at;at=(at as HtmlElement).parentNode)if((at as HtmlElement).tagName==="q")depth++;
    return depth%2?["\u2018","\u2019"]:["\u201c","\u201d"];
  }
  #trim(runs:Node[],state:StyleState):void {
    if(state.whiteSpace==="pre")return;
    const last=runs.at(-1);
    if(last?.kind==="text"&&!this.#preservedEnd.has(last))last.text=last.text.replace(/ +$/,"");
    while(runs[0]?.kind==="text"&&!(runs[0] as Text).text)runs.shift();while(runs.at(-1)?.kind==="text"&&!(runs.at(-1) as Text).text)runs.pop();
  }
  prose(nodes:readonly HtmlNode[],state:StyleState,heading?:number,allowEmpty=true):Element[] {
    const pieces=this.inline(nodes,state);this.#trim(pieces,state);
    // A sole native HTML placeholder is one empty paragraph, not a hard break.
    // So is a sole `<br>` next to only empty inline wrappers (Cocoa HTML Writer's `<p><span></span><br></p>`).
    if(allowEmpty&&pieces.length===1&&pieces[0]?.kind==="text"&&pieces[0].text==="\n"&&this.#soleBreak(nodes))pieces.length=0;
    if(!allowEmpty&&!pieces.length)return[];
    const output:Element[]=[],layout={...state.layout,...(heading===undefined?{}:{"breditor/level":heading})};let runs:Node[]=[];
    const flush=()=>{if(runs.length){output.push(element(this.b,heading===undefined?"paragraph":"heading",runs,layout));runs=[];}};
    for(const piece of pieces){if(piece.kind==="element"){flush();output.push(piece);}else runs.push(piece);}flush();
    // Lifting images out of an unstyled paragraph that holds nothing else (a Markdown block image) loses nothing.
    // A V4 page break splitting the paragraph loses nothing: the text either side stays in order.
    const lifted=pieces.filter(p=>p.kind==="element"&&p.type!=="breditor/page-break");
    if(lifted.length&&!(heading===undefined&&!Object.keys(state.layout).length&&pieces.every(p=>p.kind==="element")))this.b.loss("block-structure");
    if(!output.length)output.push(element(this.b,heading===undefined?"paragraph":"heading",[],layout));
    return output;
  }
  /** Tables being imported around the current flow (V6 slice 5 nesting bound). */
  #tableDepth=0;
  /** Whether a table may start in this flow: anywhere outside tables, or (V6 layout tables) in a table cell while
   * fewer than `tableNestingLimit` tables enclose it. A caption never holds a table. */
  #tableAdmitted(insideTable:boolean|"cell"|"caption"):boolean{
    return !insideTable||this.capabilities.layoutTables===true&&insideTable==="cell"&&this.#tableDepth<tableNestingLimit;
  }
  /** Import one table (and its leading caption blocks), counting it as enclosing its cells' flows. */
  #nestedTable(run:()=>Element[]):Element[]{this.#tableDepth++;try{return run();}finally{this.#tableDepth--;}}
  flow(nodes:readonly HtmlNode[],state=initialStyle(),insideTable:boolean|"cell"|"caption"=false):Element[] {
    const output:Element[]=[];let pending:HtmlNode[]=[];
    const flush=()=>{
      // A lone <br> between blocks renders one empty line (Docs, Notes): an empty paragraph, not a hard break.
      const significant=pending.filter(n=>isElement(n)||plainText(n).trim()!=="");
      if(state.whiteSpace!=="pre"&&significant.length===1&&isElement(significant[0]!)&&significant[0]!.tagName==="br"&&significant[0]!==this.interchangeNewline&&!this.#hidden(significant[0]!)&&attribute(significant[0]!,"data-breditor-placeholder")!=="1"&&!this.#breakCarrier(significant[0]!)){this.style(significant[0]!,state);output.push(element(this.b,"paragraph",[],{...state.layout}));}
      else if(significant.length||state.whiteSpace==="pre"&&pending.length)output.push(...this.prose(pending,state,undefined,false));
      pending=[];
    };
    const blank=(n:HtmlNode)=>!isElement(n)&&!plainText(n).trim();
    for(let i=0;i<nodes.length;i++){
      const node=nodes[i]!;
      // Rich V6: a comment with no text before it in this flow position is a block comment.
      if(node.nodeName==="#comment"&&this.capabilities.htmlComments&&pending.every(blank)){
        pending=[];const data=this.#commentData(node);if(data!==undefined)output.push(element(this.b,"html-comment",[],{"breditor/comment-text":data}));continue;
      }
      if(!isElement(node)){pending.push(node);continue;}
      if(this.#noteContainers.has(node)||this.#checkboxes.has(node))continue;
      // Notion page DOM: consecutive to-do blocks with checkbox evidence are one task list. Every other
      // Notion block (and a to-do without a checkbox or text leaf) converts as ordinary markup.
      if(this.#notionTodo(node)){
        flush();const run=[node];
        for(let j=i+1;j<nodes.length;j++){const n=nodes[j]!;if(blank(n)){i=j;continue;}if(!isElement(n)||!this.#notionTodo(n))break;run.push(n);i=j;}
        output.push(element(this.b,"task-list",run.map(block=>this.#notionTask(block,state,insideTable))));continue;
      }
      // A further text leaf of a Notion to-do: its text, as a paragraph of the task's body.
      if(this.#notionLeaves.has(node)){flush();output.push(...this.prose(node.childNodes,state));continue;}
      // V6: a marked `<nav data-breditor-table-of-contents>` is one contents block; its listed entries are derived
      // from the headings, so they are not imported. Older owners keep importing the nav's list.
      if(this.capabilities.tableOfContents===true&&node.tagName==="nav"&&!this.#hidden(node)&&attribute(node,"data-breditor-table-of-contents")!==undefined){
        flush();const raw=attribute(node,"data-max-level"),level=raw!==undefined&&/^[1-6]$/u.test(raw)?Number(raw):undefined;
        if(raw!==undefined&&level===undefined)this.b.loss("unsupported-attribute");
        output.push(element(this.b,"table-of-contents",[],level===undefined?{}:{"breditor/max-level":level}));continue;
      }
      // V6 slice 12: our exported embeds, provider/https iframes and host-resolved video/audio.
      // V6 slice 15: our exported custom block form, any kind, under the opaque law.
      // V6 slice 19: our exported template slot `div`, around its imported flow.
      if(this.capabilities.templates===true&&!this.#hidden(node)&&this.#slotDepth===0){
        const slot=slotFromDiv(node.tagName,name=>attribute(node,name));
        // Slot names are document-unique: a repeated name converts as ordinary markup (`block-structure`).
        if(slot&&this.#slotNames.has(slot.name))this.b.loss("block-structure");
        else if(slot){this.#slotNames.add(slot.name);flush();this.#slotDepth++;const body=this.flow(node.childNodes,this.style(node,state,slotAttributes),insideTable);this.#slotDepth--;output.push(element(this.b,"template-slot",body.length?body:[element(this.b,"paragraph")],slotProperties(slot)));continue;}
      }
      if(this.capabilities.customBlocks===true&&!this.#hidden(node)){const custom=this.#customBlock(node);if(custom){flush();output.push(custom);continue;}}
      // V6 slice 21: our exported board figure reads back into a board; any other SVG stays foreign markup.
      if(this.capabilities.whiteboards===true&&!this.#hidden(node)){const board=this.#whiteboard(node);if(board){flush();output.push(board);continue;}}
      if(this.capabilities.embeds===true&&!this.#hidden(node)){const embed=this.#embed(node);if(embed!==undefined){flush();if(embed)output.push(embed);continue;}}
      // V4: Google Docs' hidden `<hr style="page-break-before:always;display:none">` and our own
      // `<div style="break-after:page"></div>` are page-break carriers: each is exactly one page break.
      if((node.tagName==="hr"||node.tagName==="div"&&!this.#hidden(node))&&this.#breakCarrier(node)){flush();this.style(node,state);output.push(this.#pageBreak(false));continue;}
      if(this.#hidden(node)&&node.tagName!=="style"){this.b.loss("removed-content");continue;}
      // Word for Mac: sibling `<ol>`/`<ul>` runs whose items carry `mso-list:lN levelK lfoM`, with a deeper level
      // written as a list nested directly in a list. The levels rebuild one nested list structure.
      const mac=this.#wordListItems(node,state,0);
      if(mac){
        flush();const items=[...mac];
        for(let j=i+1;j<nodes.length;j++){const n=nodes[j]!;if(blank(n)){i=j;continue;}const next=isElement(n)?this.#wordListItems(n,state,0):null;if(!next)break;items.push(...next);i=j;}
        // A level-1 item of another list override (`lfo`) restarts the list, as Word's own numbering does.
        for(let start=0;start<items.length;){let end=start+1;while(end<items.length&&!(items[end]!.level===1&&items[end]!.group!==items[end-1]!.group&&items.slice(start,end).every(x=>x.group!==items[end]!.group)))end++;output.push(...this.#flatLists(items.slice(start,end),state));start=end;}
        continue;
      }
      const word=this.#wordItem(node);
      // One list continues while its items share a group (`lN`/`lfoM`); Word gives checkbox-glyph items a
      // separate list per state, so a task item directly after a task item also continues it.
      if(word){flush();const items=[word];for(let j=i+1;j<nodes.length;j++){const n=nodes[j]!;if(blank(n)){i=j;continue;}const next=isElement(n)?this.#wordItem(n):null;if(!next||next.group!==word.group&&!(next.checked!==undefined&&items.at(-1)!.checked!==undefined))break;items.push(next);i=j;}output.push(...this.#flatLists(items,state));continue;}
      if(this.#flatList(node)){
        flush();const items=this.#flatListItems(node,state);
        for(let j=i+1;j<nodes.length;j++){const n=nodes[j]!;if(blank(n)){i=j;continue;}if(!isElement(n)||!this.#flatList(n))break;items.push(...this.#flatListItems(n,state));i=j;}
        for(let start=0;start<items.length;){let end=start+1;while(end<items.length&&items[end]!.group===items[start]!.group)end++;output.push(...this.#flatLists(items.slice(start,end),state));start=end;}
        continue;
      }
      // A General HTML `<details>` (its summary holds blocks, or it has none) stays that element when admitted.
      if(node.tagName==="details"&&this.capabilities.details&&!this.#ghsDetails(node)){flush();if(this.#safe(node))output.push(...this.#details(node,state,insideTable));continue;}
      if(!this.blockLevel(node)&&!containers.has(node.tagName)&&!this.#containsBlock(node)){pending.push(node);continue;}
      flush();if(!this.#safe(node))continue;
      // V4: forced breaks declared on a content block become page breaks around its output.
      const breaks=this.#blockBreaks(node),mark=output.length;
      const tag=node.tagName,next=tag==="ul"||tag==="ol"?this.#listStyle(node,state):this.style(node,state);
      const generalBlock=this.#ghsBlockName(node);
      // V6 slice 17: an admitted General HTML block keeps its element around its flow.
      if(generalBlock!==undefined){
        const body=this.flow(node.childNodes,next,insideTable),properties:Record<string,unknown>={"breditor/html-name":generalBlock};
        const list=this.generalAttributes(node);if(list!==undefined)properties[htmlAttributesProperty]=list;
        output.push(element(this.b,"html-block",body.length?body:[element(this.b,"paragraph")],properties));
      }
      else if(containers.has(tag))output.push(...this.flow(node.childNodes,next,insideTable));
      // A paragraph holding author-CSS blocks (`<span style="display:block">`) lays out as those blocks.
      else if(tag==="p"&&this.#containsBlock(node)){const anchors=this.#anchorCandidates(node),start=output.length;output.push(...this.flow(node.childNodes,next,insideTable));this.#adoptAnchors(anchors,output,start);}
      else if(tag==="p"||/^h[1-6]$/.test(tag)){const anchors=this.#anchorCandidates(node),start=output.length;output.push(...this.prose(node.childNodes,next,tag==="p"?undefined:Number(tag[1])));this.#adoptAnchors(anchors,output,start);
        if(output.length===start+1){this.#storeGeneralAttributes(node,output[start]);this.#recordReferenceHeading(node,output[start]);}
        // V6: a marked level-1 heading is a document-title candidate (see `documentTitleRoot`).
        if(tag==="h1"&&attribute(node,"data-breditor-document-title")!==undefined&&output.length===start+1)this.#titleCandidates.add(output[start]!);}
      else if(tag==="ul"||tag==="ol"){
        const lists=this.#list(node,next,insideTable),previous=output.at(-1),first=lists[0];
        // Notion writes each to-do block as its own `<ul class="to-do-list">`; with nothing between them
        // (whitespace aside), adjacent ones are one task list.
        const notion=tag==="ul"&&classTokens(node).includes("to-do-list");
        if(notion&&first?.type==="breditor/task-list"&&previous&&this.#notionTaskLists.has(previous)){previous.children.push(...first.children);lists.shift();}
        if(notion)for(const list of lists)if(list.type==="breditor/task-list")this.#notionTaskLists.add(list);
        if(lists.length===1)this.#storeGeneralAttributes(node,lists[0]);
        output.push(...lists);
      }
      else if(tag==="blockquote"){const body=this.flow(node.childNodes,next,insideTable);output.push(element(this.b,"blockquote",body.length?body:[element(this.b,"paragraph")]));}
      else if(tag==="pre"){const anchors=this.#anchorCandidates(node),start=output.length;const code=this.#code(node,next);this.#storeGeneralAttributes(node,code);output.push(code);this.#adoptAnchors(anchors,output,start);}
      else if(tag==="hr")output.push(element(this.b,"horizontal-rule"));
      else if(tag==="table"){if(!this.#tableAdmitted(insideTable))fail("unsupported-content");const parts=this.#nestedTable(()=>importTable(this,node,next)),table=parts.find(part=>part.type==="breditor/table");this.#storeGeneralAttributes(node,table);this.#recordReferenceCaption(node,table);output.push(...parts);}
      else if(tag==="figure"){const parts=this.#figure(node,next,insideTable);if(parts.length===1)this.#recordReferenceCaption(node,parts[0]);output.push(...parts);}
      else {if(!inlineTags.has(tag)&&!paragraphElements.has(tag))this.b.loss("unsupported-element");if(approximatedInlineElements.has(tag))this.b.loss("style-approximation");output.push(...this.flow(node.childNodes,next,insideTable));}
      if(breaks?.before)output.splice(mark,0,this.#pageBreak(true));
      if(breaks?.after)output.push(this.#pageBreak(true));
    }
    flush();return output;
  }
  /** V4 forced page breaks named by one element's CSS; undefined when none (or not page-break capable). */
  #breaks(node:HtmlElement):(PageBreaks&{readonly exact:boolean})|undefined {
    if(!this.capabilities.pageBreaks)return undefined;
    const css=this.css(node),value=(name:string)=>{const raw=css.get(name)?.trim().toLowerCase();return raw===undefined?undefined:pageBreakValues.get(raw);};
    const before=value("break-before")??value("page-break-before"),after=value("break-after")??value("page-break-after");
    if(before===undefined&&after===undefined)return undefined;
    return {before:before!==undefined,after:after!==undefined,exact:before!==false&&after!==false};
  }
  /** A content-free `<br>`, `<hr>` or `<div>` whose only role is a forced page break (Word, Google Docs, our export). */
  #breakCarrier(node:HtmlElement):boolean {
    if(this.#carrier.has(node))return true;
    const breaks=this.#breaks(node);if(!breaks)return false;
    if(node.tagName!=="br"&&(node.childNodes.some(n=>isElement(n)||plainText(n).trim())))return false;
    if(!breaks.exact)this.b.loss("style-approximation");
    this.#carrier.add(node);this.#breakConsumed.add(node);return true;
  }
  #blockBreaks(node:HtmlElement):PageBreaks|undefined {
    const breaks=this.#breaks(node);if(!breaks)return undefined;
    if(!breaks.exact)this.b.loss("style-approximation");
    this.#breakConsumed.add(node);return breaks;
  }
  /** One page-break element; `soft` ones come from block properties and collapse like CSS forced breaks. */
  #pageBreak(soft:boolean):Element {const value=element(this.b,"page-break");if(soft)this.#soft.add(value);return value;}
  /**
   * V4 root normalization. A page break is admitted only as a direct child of the document root, so
   * one found inside a quote, list, section, table cell or caption is removed (`block-structure`), leaving an
   * empty paragraph where its container would otherwise be empty. At the root, a page break derived from a
   * block's CSS is dropped at the start or end of the content and next to another page break, as CSS
   * fragmentation would; explicit carriers are kept exactly.
   */
  readonly #titleCandidates=new WeakSet<Element>();
  /**
   * Rich V6 owners (`supportsDocumentTitle`): a marked `<h1 data-breditor-document-title>` that is
   * the first imported block becomes the document title. Its text is plain (formats, a line break
   * or a bound over 1024 bytes report `block-structure`). Any other marked heading stays a heading.
   */
  documentTitleRoot(children:Element[]):Element[] {
    const first=children[0];
    if(!this.capabilities.documentTitle||!first||!this.#titleCandidates.has(first))return children;
    let text="",formatted=false;
    for(const run of first.children){if(run.kind==="text"){text+=run.text;formatted||=run.formats.length>0;}else formatted=true;}
    const plain=text.replace(/\r\n|[\n\r]/gu," ");let bounded=plain;
    while(new TextEncoder().encode(bounded).length>1024)bounded=Array.from(bounded).slice(0,-1).join("");
    if(formatted||plain!==text||bounded!==plain||Object.keys(first.properties).some(key=>key!=="breditor/block-id"&&key!=="breditor/level"))this.b.loss("block-structure");
    const title=element(this.b,"document-title",bounded?[{kind:"text",text:bounded,formats:[]}]:[]);
    return [title,...(children.length>1?children.slice(1):[element(this.b,"paragraph")])];
  }
  pageBreakRoot(children:Element[]):Element[] {
    if(!this.capabilities.pageBreaks)return children;
    const strip=(node:Element):void=>{
      const before=node.children.length;
      // V6 contents blocks are root-only too.
      node.children=node.children.filter(child=>{if(child.kind==="element"&&(child.type==="breditor/page-break"||child.type==="breditor/table-of-contents")){this.b.loss("block-structure");return false;}return true;});
      for(const child of node.children)if(child.kind==="element")strip(child);
      const emptied=node.children.length!==before&&(node.children.length===0||node.type==="breditor/details"&&node.children.length===1);
      if(emptied)node.children.push(element(this.b,"paragraph"));
      if(node.children.length!==before&&(node.type==="breditor/list-item"||node.type==="breditor/task-item")){const first=node.children[0];if(first?.kind!=="element"||!["breditor/paragraph","breditor/heading"].includes(first.type))node.children.unshift(element(this.b,"paragraph"));}
    };
    for(const child of children)if(child.type!=="breditor/page-break"&&child.type!=="breditor/table-of-contents")strip(child);
    const isBreak=(node:Element|undefined)=>node?.type==="breditor/page-break";
    const output:Element[]=[];
    for(const [index,child] of children.entries()){
      if(isBreak(child)&&this.#soft.has(child)&&(output.length===0||index===children.length-1||isBreak(output.at(-1))||isBreak(children[index+1])))continue;
      output.push(child);
    }
    return output;
  }
  /**
   * V4 section: the first `<summary>` child element is the summary (as in HTML); a missing
   * one becomes an empty summary and reports `block-structure`, like any block found inside a summary
   * or a heading summary. `open` maps to persisted open state. Beyond the nesting bound a section is
   * lifted (summary text as a paragraph, then its body) with `block-structure`.
   */
  #details(node:HtmlElement,state:StyleState,insideTable:boolean|"cell"|"caption"):Element[] {
    const next=this.style(node,state,detailsAttributes),summary=node.childNodes.find((n):n is HtmlElement=>isElement(n)&&n.tagName==="summary");
    let runs:Node[]=[];const lead:Element[]=[];
    if(summary&&this.#safe(summary)){
      const blocks=this.prose(summary.childNodes,this.style(summary,next),undefined,true);
      const first=blocks[0];
      if(first&&(first.type==="breditor/paragraph"||first.type==="breditor/heading")){runs=[...first.children];lead.push(...blocks.slice(1));}
      else lead.push(...blocks);
      // A summary is one inline text line: block markup, block layout or extra blocks inside it are flattened or moved.
      if(lead.length||this.#containsBlock(summary)||first&&Object.keys(first.properties).some(k=>k!=="breditor/block-id"))this.b.loss("block-structure");
    }else if(!summary)this.b.loss("block-structure");
    const rest=node.childNodes.filter(n=>n!==summary);
    if(++this.#detailsDepth>maxDetailsDepth){
      this.b.loss("block-structure");const body=this.flow(rest,next,insideTable);this.#detailsDepth--;
      return [element(this.b,"paragraph",runs),...lead,...body];
    }
    const body=[...lead,...this.flow(rest,next,insideTable)];this.#detailsDepth--;
    return [element(this.b,"details",[element(this.b,"details-summary",runs),...(body.length?body:[element(this.b,"paragraph")])],attribute(node,"open")!==undefined?{"breditor/details-open":true}:{})];
  }
  /** The custom block a `div.breditor-custom-block` carries, or undefined (ordinary conversion continues) when it is
   * not exactly the exported form or its value breaks the opaque law. The text content is the fallback. */
  /** Our `<figure data-breditor-whiteboard>`: each `g[data-breditor-object]` carries its stored properties and its
   * `text` lines; the board is admitted under the slice 21 law or not imported as a board at all. */
  #whiteboard(node:HtmlElement):Element|undefined {
    if(node.tagName!=="figure"||attribute(node,"data-breditor-whiteboard")===undefined)return undefined;
    const children=node.childNodes.filter(isElement),svg=children.find(c=>c.tagName==="svg"),caption=children.find(c=>c.tagName==="figcaption");
    const rawHeight=attribute(node,"data-board-height");
    if(!svg||!caption||rawHeight===undefined||!/^[1-9][0-9]{0,3}$/.test(rawHeight))return undefined;
    const objects:Element[]=[];
    for(const g of svg.childNodes.filter(isElement)){
      const id=attribute(g,"data-breditor-object");if(g.tagName!=="g"||id===undefined)continue;
      const properties:Record<string,unknown>={"breditor/object-id":id,"breditor/object-kind":attribute(g,"data-object-kind"),"breditor/z":attribute(g,"data-z")};
      for(const name of ["color","shape","arrow-head","line","label"]){const value=attribute(g,`data-${name}`);if(value!==undefined)properties[`breditor/${name}`]=value;}
      for(const name of ["geometry","arrow-start","arrow-end","path","stroke-width"]){
        const value=attribute(g,`data-${name}`);if(value===undefined)continue;
        try{properties[`breditor/${name}`]=JSON.parse(value);}catch{return undefined;}
      }
      const label=g.childNodes.filter(isElement).find(c=>c.tagName==="text");
      const lines=label?label.childNodes.filter(isElement).filter(c=>c.tagName==="tspan").map(plainText).join("\n"):"";
      // Each object gets a fresh block identity, as every imported block does.
      objects.push(element(this.b,"whiteboard-object",lines?[textNode(this.b,lines)]:[],properties));
    }
    const board=element(this.b,"whiteboard",objects,{"breditor/title":plainText(caption),"breditor/board-height":Number(rawHeight)});
    try{readWhiteboard(board);}catch{return undefined;}
    return board;
  }
  #customBlock(node:HtmlElement):Element|undefined {
    if(node.tagName!=="div"||!(attribute(node,"class")??"").split(/[\t\n\f\r ]+/).includes("breditor-custom-block"))return undefined;
    const kind=attribute(node,"data-custom-kind"),revision=attribute(node,"data-custom-revision"),attributes=attribute(node,"data-custom-attributes");
    if(kind===undefined||revision===undefined||attributes===undefined||!/^[1-9][0-9]{0,4}$/.test(revision))return undefined;
    const fallback=plainText(node).replace(/\r\n?/g,"\n");
    const properties:Record<string,string|number>={"breditor/custom-kind":kind,"breditor/custom-revision":Number(revision),"breditor/custom-attributes":attributes,...(fallback!==""?{"breditor/custom-fallback":fallback}:{})};
    return customBlockAdmitted(properties)?element(this.b,"custom-block",[],properties):undefined;
  }
  /** The embed `node` carries: an element, `null` when it is an embed that is dropped (reported), or undefined
   * when it is not one (ordinary conversion continues). Every field set is checked against the value law. */
  #embed(node:HtmlElement):Element|null|undefined {
    const marked=attribute(node,"data-breditor-embed"),tag=node.tagName;
    if(marked===undefined&&tag!=="iframe"&&tag!=="video"&&tag!=="audio")return undefined;
    const title=attribute(node,"title"),titled=title!==undefined&&title.trim()?{title}:{};
    const size=(width:string|undefined,height:string|undefined):{width?:number;height?:number}=>{
      const w=width!==undefined&&/^[1-9][0-9]{0,3}$/.test(width)?Number(width):undefined,h=height!==undefined&&/^[1-9][0-9]{0,3}$/.test(height)?Number(height):undefined;
      return w!==undefined&&h!==undefined&&w<=4096&&h<=4096?{width:w,height:h}:{};
    };
    const fromUrl=(raw:string):EmbedFields|undefined=>{
      const provider=recognizeEmbedProviderUrl(raw);
      if(provider)return {"embed-kind":"video",provider:provider.provider,"provider-media":provider.media,"provider-id":provider.id,...(provider.start!==undefined?{start:provider.start}:{}),...(provider.privacy?{privacy:true}:{})};
      let url:URL;try{url=new URL(raw.trim());}catch{return undefined;}
      return embedIframeUrlAdmitted(url.href)?{"embed-kind":"iframe",url:url.href,title:url.hostname}:undefined;
    };
    const media=(role:MediaSource["role"],src:string|undefined):ImportedAsset|undefined=>{
      if(src===undefined||!src.trim()||/^[\t\n\f\r ]*file:/i.test(src))return undefined;
      let binding;try{binding=this.options.resolveMedia?.(Object.freeze({src,role}));}catch{fail("asset-policy");}
      if(binding!==undefined&&(typeof binding.asset!=="string"||typeof binding.generation!=="string"))fail("asset-policy");
      return binding;
    };
    let fields:EmbedFields|undefined;
    if(tag==="video"||tag==="audio"){
      const src=attribute(node,"src")??node.childNodes.filter(isElement).find(child=>child.tagName==="source"&&attribute(child,"src")!==undefined)?.attrs.find(a=>a.name==="src")?.value;
      const binding=media(tag,src);
      if(!binding){this.b.loss("media-reference");return null;}
      const record:Record<string,string|number|boolean>={"embed-kind":tag,"asset-id":binding.asset,"asset-generation":binding.generation,...titled};
      if(tag==="video"){
        const poster=attribute(node,"poster");if(poster!==undefined){const bound=media("poster",poster);if(bound){record["poster-asset-id"]=bound.asset;record["poster-asset-generation"]=bound.generation;}else this.b.loss("media-reference");}
        const track=node.childNodes.filter(isElement).find(child=>child.tagName==="track"&&["captions","subtitles"].includes((attribute(child,"kind")??"subtitles").toLowerCase()));
        const language=track?canonicalLanguageTagV1(attribute(track,"srclang")??""):null;
        if(track&&language){const bound=media("captions",attribute(track,"src"));if(bound){record["captions-asset-id"]=bound.asset;record["captions-asset-generation"]=bound.generation;record["captions-language"]=language;}else this.b.loss("media-reference");}
        Object.assign(record,size(attribute(node,"width"),attribute(node,"height")));
      }
      fields=record;
    }else if(tag==="iframe"&&marked===undefined){
      const found=fromUrl(attribute(node,"src")??"");
      if(found)fields={...found,...titled,...size(attribute(node,"width"),attribute(node,"height"))};
    }else if(marked==="video"&&attribute(node,"data-provider")!==undefined){
      const start=attribute(node,"data-start");
      fields={"embed-kind":"video",provider:attribute(node,"data-provider")!,"provider-media":attribute(node,"data-provider-media")??"","provider-id":attribute(node,"data-provider-id")??"",
        ...(start!==undefined?{start:/^[1-9][0-9]{0,5}$/.test(start)?Number(start):-1}:{}),...(attribute(node,"data-privacy")!==undefined?{privacy:true}:{}),...titled,...size(attribute(node,"data-width"),attribute(node,"data-height"))};
    }else if(marked==="iframe"){
      const url=attribute(node,"data-url");
      if(url!==undefined)fields={"embed-kind":"iframe",url,title:title??url,...size(attribute(node,"data-width"),attribute(node,"data-height"))};
    }else if(marked==="math"||marked==="mermaid"){
      // The source is the `code` child when there is one, so an equation number label is not part of it.
      const code=node.childNodes.filter(isElement).find(child=>child.tagName==="code");
      fields={"embed-kind":marked,source:plainText(code??node).replace(/\r\n?/g,"\n"),...titled};
    }else if(marked==="html"){
      const result=serializeEmbedHtml(node.childNodes,htmlNodeAdapter);if(result.removed)this.b.loss("removed-content");
      fields={"embed-kind":"html",source:result.html,...titled};
    }
    // Otherwise: an unrecognized iframe is embedded content the element policy removes; a marked element whose
    // fields the law refuses converts as its ordinary markup (its link or code text).
    if(fields===undefined)return undefined;
    // Placement: a built-in alignment and a lawful host style token are kept (the receiver's renderer shows only
    // the styles its host declares); any other value is dropped and reported.
    for(const [name,admitted] of [["align",(value:string)=>embedAlignments.includes(value)],["style",embedStyleTokenAdmitted]] as const){
      const value=attribute(node,`data-breditor-embed-${name}`);if(value===undefined)continue;
      if(admitted(value))fields={...fields,[name]:value};else this.b.loss("unsupported-attribute");
    }
    // The snippet was just serialized into the canonical subset.
    if(!embedFieldsAdmitted(fields,()=>true))return tag==="video"||tag==="audio"?(this.b.loss("media-reference"),null):undefined;
    return element(this.b,"embed",[],Object.fromEntries(Object.entries(fields).map(([name,value])=>[`breditor/${name}`,value])));
  }
  image(node:HtmlElement,state:StyleState):Element|undefined {
    const src=attribute(node,"src")??"",rawAlt=attribute(node,"alt");let binding;
    // Office/LibreOffice temporary `file:` companions are producer-local paths, never host-owned
    // assets: report them without offering the path to the host registry.
    if(/^[\t\n\f\r ]*file:/i.test(src)){this.b.loss("image-reference");return undefined;}
    // V6 slice 6b: an admitted origin keeps the remote URL as a reference image, without the host registry.
    const reference=this.capabilities.imageReferences===true?importedImageReference(src,checkImageReferencePolicy(this.options.imageReferencePolicy)):undefined;
    if(reference===undefined){
      try{binding=this.options.resolveImage?.(Object.freeze({src,alt:rawAlt??null}));}catch{fail("asset-policy");}
      if(!binding){this.b.loss("image-reference");return undefined;}
      if(typeof binding.asset!=="string"||typeof binding.generation!=="string")fail("asset-policy");
    }
    const missing=rawAlt===undefined||rawAlt!==""&&!rawAlt.trim(),alt=missing?"Image":rawAlt!;if(missing)this.b.loss("image-alt");
    const props:Record<string,unknown>={"breditor/image-id":this.b.id(),...(reference!==undefined?{"breditor/image-src":reference}:{"breditor/asset-id":binding!.asset,"breditor/asset-generation":binding!.generation}),"breditor/decorative":alt==="","breditor/alt-text":alt};
    const css=this.css(node),rawWidth=css.get("width")??attribute(node,"width"),rawHeight=css.get("height")??attribute(node,"height"),width=pixels(rawWidth),height=pixels(rawHeight);
    if(rawWidth!==undefined||rawHeight!==undefined){if(width!==null&&height!==null&&width>=1&&width<=4096&&height>=1&&height<=4096){props["breditor/width"]=Math.round(width);props["breditor/height"]=Math.round(height);if(!Number.isInteger(width)||!Number.isInteger(height))this.b.loss("image-size");}else this.b.loss("image-size");}
    if(this.capabilities.imageLinks)this.#imageLink(props,state);
    if(this.capabilities.imageLayout===true){const code=imageLayoutCode(this.#importedLayout(node,css)??"block");if(code!==undefined)props["breditor/image-layout"]=code;}
    const image=element(this.b,"image",[],props);this.#storeGeneralAttributes(node,image);return image;
  }
  /**
   * V4: an enclosing safe `<a href>` (already canonicalized by the inline-link policy,
   * unsafe hrefs reported as `unsafe-link` there) becomes the image's own link. A canonical target
   * outside the native subset reports `unsafe-link`; a decorative image (`alt=""`) cannot name a
   * link, so the link is dropped with `image-alt`.
   */
  #imageLink(props:Record<string,unknown>,state:StyleState):void {
    const link=state.formats.get("breditor-inline/link");if(!link)return;
    const href=link.properties["breditor-inline/href"];
    if(!isImageLinkHrefFor(href,linkPolicyOf(this.options))){this.b.loss("unsafe-link");return;}
    if(props["breditor/decorative"]===true){this.b.loss("image-alt");return;}
    props[imageHrefProperty]=href;if(link.properties["breditor-inline/new-window"]===true)props[imageLinkNewWindowProperty]=true;
  }
  /** V4 owners only: an `<a href>` whose sole content is one `<img>` (whitespace aside). */
  #linkedImage(node:HtmlElement):HtmlElement|undefined {
    if(!this.capabilities.imageLinks||node.tagName!=="a"||attribute(node,"href")===undefined)return undefined;
    const elements=node.childNodes.filter(isElement);
    if(elements.length!==1||elements[0]!.tagName!=="img"||node.childNodes.some(n=>!isElement(n)&&plainText(n).trim()))return undefined;
    return elements[0];
  }
  #figure(node:HtmlElement,state:StyleState,insideTable:boolean|"cell"|"caption"):Element[] {
    const children=node.childNodes.filter(isElement),[table,tableCaption]=children;
    // The table's own caption wins if both shapes are authored. Other figure contents keep ordinary flow.
    if(this.capabilities.tableCaptions&&children.length===2&&table?.tagName==="table"&&tableCaption?.tagName==="figcaption"&&
      !node.childNodes.some(child=>!isElement(child)&&plainText(child).replace(htmlSpace,""))&&
      !table.childNodes.some(child=>isElement(child)&&child.tagName==="caption")&&!this.#hidden(table)&&!this.#hidden(tableCaption)){
      const content=tableCaption.childNodes.filter(child=>isElement(child)||plainText(child).replace(htmlSpace,""));
      const [first]=content,prose=content.length===1&&first&&isElement(first)&&first.tagName==="p"?first:tableCaption;
      if(captionInline(prose)){
        if(!this.#tableAdmitted(insideTable))fail("unsupported-content");
        return this.#nestedTable(()=>importTable(this,table,this.style(table,state),{node:tableCaption,parent:state}));
      }
    }
    const images:HtmlElement[]=[],captions:HtmlElement[]=[];let other=false;
    // V4: `<figure><a href><img></a><figcaption>` is a linked image with a caption.
    const anchors=new Map<HtmlElement,HtmlElement>();
    for(const n of node.childNodes){if(!isElement(n)){if(plainText(n).trim())other=true;}else if(n.tagName==="img")images.push(n);else if(n.tagName==="figcaption")captions.push(n);else{const linked=this.#linkedImage(n);if(linked){images.push(linked);anchors.set(linked,n);}else other=true;}}
    if(images.length!==1||captions.length>1||other){this.b.loss("block-structure");return this.flow(node.childNodes,state,insideTable);}
    const imageNode=images[0]!,caption=captions[0],anchor=anchors.get(imageNode);
    if(anchor&&this.#hidden(anchor)){this.b.loss("removed-content");return caption&&!this.#hidden(caption)?this.flow(caption.childNodes,this.style(caption,state),insideTable):[];}
    const body=caption&&!this.#hidden(caption)?this.flow(caption.childNodes,this.style(caption,state),insideTable):[];
    if(caption&&this.#hidden(caption))this.b.loss("removed-content");
    if(this.#hidden(imageNode)){this.b.loss("removed-content");return body;}
    const image=this.image(imageNode,this.style(imageNode,anchor?this.style(anchor,state):state));
    // V6 slice 6: a figure's own float or inline-block is the image's layout (the image's own declaration wins).
    const figureLayout=this.capabilities.imageLayout===true?this.#importedLayout(node,this.css(node)):undefined;
    if(image&&figureLayout&&image.properties["breditor/image-layout"]===undefined){const code=imageLayoutCode(figureLayout);if(code!==undefined)image.properties["breditor/image-layout"]=code;}
    if(!image){const runs:Node[]=[];append(this.b,runs,attribute(imageNode,"alt")??"",[]);return [...(runs.length?[element(this.b,"paragraph",runs)]:[]),...body];}
    if(body.length){const runs:Node[]=[];for(const [i,n]of body.entries()){if(i)append(this.b,runs,"\n",[]);if(n.type==="breditor/paragraph"||n.type==="breditor/heading"){for(const run of n.children){if(run.kind==="text")append(this.b,runs,run.text,run.formats);}}else{append(this.b,runs,nodeText(n),[]);this.b.loss("block-structure");}}if(body.length!==1||body[0]!.type!=="breditor/paragraph")this.b.loss("block-structure");image.children=[element(this.b,"paragraph",runs)];}
    return[image];
  }
  #code(node:HtmlElement,state:StyleState):Element {
    const code=node.childNodes.find(n=>isElement(n)&&n.tagName==="code"),language=code&&isElement(code)?attribute(code,"class")?.split(/\s+/).find(c=>c.startsWith("language-"))?.slice(9):undefined;
    const collect=(n:HtmlNode):string=>{
      if(!isElement(n))return plainText(n);if(!this.#safe(n))return"";
      if(n.tagName==="br")return"\n";if(n.tagName==="img"){this.b.loss("image-reference");return attribute(n,"alt")??"";}
      if(!["pre","code","span"].includes(n.tagName)||n.attrs.some(a=>a.name==="style"))this.b.loss("unsupported-style");
      return n.childNodes.map(collect).join("");
    };
    const text=node.childNodes.map(collect).join(""),runs:Node[]=[];append(this.b,runs,text,[]);
    const props={...state.layout};if(language){if(/^[a-zA-Z0-9][a-zA-Z0-9+_.#-]{0,63}$/.test(language))props["breditor/language"]=language;else this.b.loss("unsupported-attribute");}
    return element(this.b,"code-block",runs,props);
  }
  #listStyleType(node:HtmlElement):string|undefined{return this.css(node).get("list-style-type")?.trim().toLowerCase();}
  /** Whether an item draws no marker of its own: its `list-style-type` (inherited from its list) is `none`. */
  #markerNone(li:HtmlElement,listNone:boolean):boolean{const own=this.#listStyleType(li);return own===undefined?listNone:own==="none";}
  /**
   * Style a `<ul>`/`<ol>`. A checklist whose markers are suppressed (`list-style-type: none`) because each
   * item draws its own checkbox consumes that declaration: the native task list draws the checkbox.
   */
  #listStyle(node:HtmlElement,state:StyleState):StyleState {
    if(this.#listStyleType(node)==="none"){
      const items=node.childNodes.filter((n):n is HtmlElement=>isElement(n)&&n.tagName==="li"&&!this.#hidden(n));
      if(items.length&&items.every(li=>taskMarker(li,this.#markerNone(li,true),this.notionClipboard)!==undefined))this.#listStyleConsumed.add(node);
    }
    return this.style(node,state);
  }
  #notionParts(node:HtmlElement):NotionTodoParts{let parts=this.#notionTodoParts.get(node);if(!parts){parts=notionTodoParts(node);this.#notionTodoParts.set(node,parts);}return parts;}
  /** A Notion page-DOM to-do block that converts as a task: visible, with checkbox evidence and a text leaf. */
  #notionTodo(node:HtmlNode):boolean {
    if(!isElement(node)||!notionTodoBlock(node)||this.#hidden(node))return false;
    const parts=this.#notionParts(node);return parts.checked!==undefined&&parts.leaf!==undefined;
  }
  /**
   * One Notion page-DOM to-do block: its first text leaf is the task's text; everything else that is not editor
   * chrome (further leaves, child blocks, images, tables, stray text) follows in document order and converts as
   * ordinary content, with that content's usual notices. Only chrome (empty layout wrappers, the checkbox) is dropped.
   */
  #notionTask(node:HtmlElement,state:StyleState,insideTable:boolean|"cell"|"caption"):Element {
    const parts=this.#notionParts(node);
    for(const n of parts.rest)if(isElement(n)&&notionLeaf(n))this.#notionLeaves.add(n);
    const body=this.prose(parts.leaf!.childNodes,state);
    this.#listDepth++;try{body.push(...this.flow(parts.rest,state,insideTable));}finally{this.#listDepth--;}
    if(!['breditor/paragraph','breditor/heading'].includes(body[0]!.type))body.unshift(element(this.b,"paragraph"));
    return element(this.b,"task-item",body,{"breditor/checked":parts.checked===true});
  }
  /** V4 numbering of one `<ol>`: CSS `list-style-type` wins over the `type` hint, as in HTML. */
  #numbering(node:HtmlElement):{props:Record<string,unknown>;reversed:boolean} {
    const props:Record<string,unknown>={},own=this.css(node).get("list-style-type")?.trim().toLowerCase(),type=attribute(node,"type");
    // Google Docs writes the level's style on every item (`<li style="list-style-type:lower-alpha">`), not on the
    // list. When the list has none and all its items share one recognized non-decimal style, that is the list's style; the
    // items' own declarations are then consumed.
    const items=own===undefined&&type===undefined?node.childNodes.filter((n):n is HtmlElement=>isElement(n)&&n.tagName==="li"&&!this.#hidden(n)):[];
    const shared=items.length?this.#listStyleType(items[0]!):undefined;
    const uniform=shared!==undefined&&shared!=="decimal"&&cssListStyles.has(shared)&&items.every(li=>this.#listStyleType(li)===shared);
    if(uniform)for(const li of items)this.#listStyleConsumed.add(li);
    const css=own??(uniform?shared:undefined);
    // Rich V6 stores `decimal-leading-zero` (code 6); older owners report it (styling decides that).
    const padded=css==="decimal-leading-zero"&&this.capabilities.listMarkers===true;
    const style=padded?6:css!==undefined?cssListStyles.get(css):type!==undefined?htmlListTypes.get(type):undefined;
    // Styling already reported other unrecognized CSS values; bullet markers on an `<ol>` are reported here.
    if(style===undefined&&(css!==undefined?["disc","circle","square","decimal-leading-zero"].includes(css):type!==undefined))this.b.loss("list-numbering");
    if(style!==undefined)props["breditor/list-style"]=style;
    const reversed=attribute(node,"reversed")!==undefined;if(reversed)props["breditor/list-reversed"]=true;
    // Rich V6 stored legal numbering (Breditor's own export marks the chain's outermost list).
    if(this.capabilities.listMarkers===true&&attribute(node,"data-breditor-list-legal")!==undefined)props["breditor/list-legal"]=true;
    return {props,reversed};
  }
  #list(node:HtmlElement,state:StyleState,insideTable:boolean|"cell"|"caption"):Element[] {
    const ordered=node.tagName==="ol",numbering=ordered&&this.capabilities.listNumbering?this.#numbering(node):undefined,step=numbering?.reversed?-1:1;
    const rawStart=attribute(node,"start"),listNone=this.#listStyleType(node)==="none";
    // HTML counts a reversed list without `start` down from its item count; V4 stores that start explicitly.
    const items=node.childNodes.filter(n=>isElement(n)&&n.tagName==="li"&&!this.#hidden(n)).length;
    const output:Element[]=[],bulletProps:Record<string,unknown>={};let current:Element|undefined,ordinal=Number(rawStart??(numbering?.reversed?Math.max(items,1):1));
    if(!Number.isSafeInteger(ordinal)||ordinal>1_000_000_000)fail("unsupported-content");
    // Native ordered lists count from 1; CommonMark `0.` and HTML zero/negative starts are approximated, not rejected.
    if(ordinal<1){this.b.loss("list-numbering");ordinal=1;}
    if(ordered&&!numbering){
      const css=this.css(node).get("list-style-type")?.trim().toLowerCase();
      if(attribute(node,"type")!==undefined&&attribute(node,"type")!=="1"||attribute(node,"reversed")!==undefined)this.b.loss("list-numbering");
      // Formerly reported while styling; the count per list is unchanged.
      if(css!==undefined&&css!=="decimal"&&(cssListStyles.has(css)||css==="decimal-leading-zero"))this.b.loss("list-numbering");
    }else if(!ordered){
      // Rich V6 stores any explicit list-level marker exactly (so its own export round-trips). Older languages keep a
      // marker equal to its depth's default (disc, circle, square, repeating) as derived and report any other. CSS
      // wins over the `type` hint; other CSS values were reported while styling.
      const css=this.css(node).get("list-style-type"),type=attribute(node,"type");
      const marker=bulletMarkerKeyword(css??type),differs=marker!==undefined&&marker!==bulletMarker(this.#listDepth);
      if(marker!==undefined&&this.capabilities.listMarkers===true)bulletProps["breditor/bullet-style"]=bulletMarkers.indexOf(marker)+1;
      else if(differs||css===undefined&&type!==undefined&&marker===undefined)this.b.loss("list-numbering");
      if(attribute(node,"reversed")!==undefined)this.b.loss("list-numbering");
    }
    // A continuation that a reversed count drove below 1 cannot be stored; it restarts at 1 and is reported.
    const listProps=():Record<string,unknown>=>{let start=ordinal;if(start<1){this.b.loss("list-numbering");start=1;}return {"breditor/start":start,...numbering?.props};};
    this.#listDepth++;
    try{
    for(const child of node.childNodes){
      if(!isElement(child)){if(plainText(child).trim())fail("unsupported-content");continue;}
      // Google Docs and Cocoa HTML Writer (Notes/TextEdit/Pages) place a nested list directly in its
      // parent list after the item it belongs to; HTML renders it there, so it nests into that item.
      if((child.tagName==="ul"||child.tagName==="ol")&&!this.#hidden(child)){
        const nested=this.#list(child,this.#listStyle(child,state),insideTable),owner=current?.children.at(-1) as Element|undefined;
        if(owner)owner.children.push(...nested);
        else{
          // Rich V6 keeps a list that starts one level deeper as a skip item; older languages add an empty head.
          const skip=this.capabilities.skipItems===true&&nested.length===1;if(!skip)this.b.loss("block-structure");
          current=element(this.b,ordered?"ordered-list":"bullet-list",[],ordered?listProps():{...bulletProps});output.push(current);current.children.push(element(this.b,"list-item",skip?nested:[element(this.b,"paragraph"),...nested]));ordinal+=step;}
        continue;
      }
      if(child.tagName!=="li"||this.#hidden(child))fail("unsupported-content");
      const marker=taskMarker(child,this.#markerNone(child,listNone),this.notionClipboard),task=marker!==undefined;
      if(marker){
        for(const consumed of marker.consumed)this.#checkboxes.add(consumed);
        if(marker.glyph)this.#glyphs.set(marker.glyph.node,marker.glyph.length);
        if(marker.source==="docs-role")for(const n of child.childNodes)if(isElement(n)&&n.tagName==="p"&&attribute(n,"role")?.trim().toLowerCase()==="presentation")this.#checklistLayout.add(n);
        // The item's own suppressed marker is the checkbox's place, not a list style.
        if(this.#listStyleType(child)==="none")this.#listStyleConsumed.add(child);
      }
      // A rich V6 skip item's suppressed marker (`<li style="list-style-type:none">` holding only a list) is its shape, not a style.
      if(this.capabilities.skipItems===true&&!task&&this.#listStyleType(child)==="none"){
        const content=child.childNodes.filter(n=>isElement(n)||plainText(n).trim()!=="");
        if(content.length===1&&isElement(content[0]!)&&["ul","ol"].includes((content[0] as HtmlElement).tagName))this.#listStyleConsumed.add(child);
      }
      // A rich V6 item keeps its explicit ordinal (HTML `<li value>`); older languages restart the list there.
      let itemValue:number|undefined;
      const explicit=attribute(child,"value");if(ordered&&explicit!==undefined){const n=Number(explicit);if(!Number.isSafeInteger(n)||n<1||n>1_000_000_000)fail("unsupported-content");if(n!==ordinal){if(this.capabilities.listMarkers===true&&!task&&current?.type==="breditor/ordered-list")itemValue=n;else{current=undefined;this.b.loss("list-numbering");}ordinal=n;}}
      const kind=task?"task-list":ordered?"ordered-list":"bullet-list";
      if(!current||current.type!==`breditor/${kind}`){current=element(this.b,kind,[],ordered&&!task?listProps():task?{}:{...bulletProps});output.push(current);}
      if(task&&ordered)this.b.loss("list-numbering");
      const body=this.flow(child.childNodes,this.style(child,state,marker?.source==="docs-role"?taskRoleAttributes:undefined),insideTable);
      // Rich V6: an item that draws no marker of its own (`list-style-type:none`) and holds only one nested
      // list is a skip item (a level with no item). A plain `<li><ul>` still shows its marker: it keeps an empty head.
      const skip=this.capabilities.skipItems===true&&!task&&this.#markerNone(child,listNone)&&body.length===1&&(body[0]!.type==="breditor/bullet-list"||body[0]!.type==="breditor/ordered-list");
      if(!skip&&(!body.length||!['breditor/paragraph','breditor/heading'].includes(body[0]!.type)))body.unshift(element(this.b,"paragraph"));
      if(marker?.checked&&marker.struck)unstrikeChecked(body[0]);
      const item=element(this.b,task?"task-item":"list-item",body,task?{"breditor/checked":marker.checked}:itemValue!==undefined?{"breditor/list-item-value":itemValue}:{});
      this.#storeGeneralAttributes(child,item);current.children.push(item);ordinal+=step;
    }
    }finally{this.#listDepth--;}
    if(!output.length)this.b.loss("block-structure");return output;
  }
  #wordItem(node:HtmlElement):FlatItem|null {
    if(this.#word.has(node))return this.#word.get(node)!;
    let item:FlatItem|null=null;
    if(node.tagName==="p"&&!this.#hidden(node)){
      const declaration=this.css(node).get("mso-list"),m=declaration?/\bl(\d+)\s+level(\d+)\s+lfo(\d+)\b/i.exec(declaration):null;
      if(m){const level=Number(m[2]);if(level<1||level>16)fail("unsupported-content");
        const todo=[...node.childNodes];let marker:HtmlElement|undefined;
        while(todo.length){const n=todo.shift()!;if(isElement(n)){if(this.css(n).get("mso-list")?.toLowerCase()==="ignore"){marker=n;break;}todo.unshift(...n.childNodes);}}
        if(marker){
          this.#markers.add(marker);const text=plainText(marker).replace(/\u00a0/g," ").trim();
          // A checkbox-glyph bullet (the DOCX writer's task numbering, or a Word checklist bullet) is a task item.
          if(/^[☐☑☒]$/u.test(text)){item={level,group:`${m[1]}:${m[3]}`,ordered:false,numbers:[],checked:text!=="☐",body:state=>this.prose(node.childNodes,this.style(node,state))};this.#word.set(node,item);return item;}
          const parsed=wordMarker(text);
          // Unrecognized marker text (custom "Step %1:" formats) keeps list structure as bullets and reports it.
          // Numbering-capable owners keep letter and roman markers as native list styles (`styled`).
          const v4=this.capabilities.listNumbering;if(!parsed||!(v4?parsed.styled:parsed.exact))this.b.loss("list-numbering");
          item={level,group:`${m[1]}:${m[3]}`,ordered:Boolean(parsed?.numbers.length),numbers:parsed?.numbers??[],...(v4&&parsed?{styles:parsed.styles}:{}),body:state=>this.prose(node.childNodes,this.style(node,state))};
        }
        else this.b.loss("list-numbering");
      }
    }
    this.#word.set(node,item);return item;
  }
  /**
   * Word for Mac list markup: an `<ol>`/`<ul>` whose every item (directly, or through lists nested directly in the
   * list) carries `mso-list:lN levelK lfoM`. Returns flat items (level from `mso-list`, ordinal from `start` and the
   * item position, marker style from `type`), or null when the list is not entirely Word-marked.
   */
  /** Whether a list is entirely Word-marked (no notices: styles are read, never applied). */
  #wordMarked(node:HtmlElement,depth:number):boolean {
    if(node.tagName!=="ol"&&node.tagName!=="ul"||this.#hidden(node)||depth>limits.depth)return false;
    let items=0;
    for(const child of node.childNodes){
      if(!isElement(child)){if(plainText(child).trim())return false;continue;}
      if(child.tagName==="ol"||child.tagName==="ul"){if(!this.#wordMarked(child,depth+1))return false;items++;continue;}
      if(child.tagName!=="li"||this.#hidden(child))return false;
      const m=/\bl(\d+)\s+level(\d+)\s+lfo(\d+)\b/i.exec(this.css(child).get("mso-list")??"");if(!m||Number(m[2])<1||Number(m[2])>16)return false;items++;
    }
    return items>0;
  }
  #wordListItems(node:HtmlElement,state:StyleState,depth:number):FlatItem[]|null {
    if(depth===0&&!this.#wordMarked(node,0))return null;
    const items:FlatItem[]=[],ordered=node.tagName==="ol",listState=this.style(node,state);
    const type=attribute(node,"type"),style=ordered?type===undefined?1:htmlListTypes.get(type):undefined;
    const rawStart=ordered?Number(attribute(node,"start")??"1"):1,start=Number.isSafeInteger(rawStart)&&rawStart>=1&&rawStart<=1_000_000_000?rawStart:1;
    let position=0;
    for(const child of node.childNodes){
      if(!isElement(child)){if(plainText(child).trim())return null;continue;}
      if(child.tagName==="ol"||child.tagName==="ul"){const nested=this.#wordListItems(child,listState,depth+1);if(!nested)return null;items.push(...nested);continue;}
      if(child.tagName!=="li"||this.#hidden(child))return null;
      const m=/\bl(\d+)\s+level(\d+)\s+lfo(\d+)\b/i.exec(this.css(child).get("mso-list")??"");if(!m)return null;
      const level=Number(m[2]);if(level<1||level>16)return null;
      const v4=this.capabilities.listNumbering,ordinal=start+position++;
      if(ordered&&style===undefined)this.b.loss("list-numbering");
      else if(ordered&&!v4&&style!==1)this.b.loss("list-numbering");
      const li=child;
      items.push({level,group:`mac:${m[1]}:${m[3]}`,ordered,numbers:ordered?[ordinal]:[],...(v4&&ordered?{styles:[style===1?undefined:style]}:{}),body:()=>{
        const body=this.flow(li.childNodes,this.style(li,listState));
        if(!body.length||!['breditor/paragraph','breditor/heading'].includes(body[0]!.type))body.unshift(element(this.b,"paragraph"));return body;
      }});
    }
    return items.length?items:null;
  }
  /** Word for the web: a (wrapper div around a) ul/ol whose items all carry flat `data-aria-level` nesting. */
  #flatList(node:HtmlElement):{wrapper:HtmlElement|undefined;list:HtmlElement}|null {
    let wrapper:HtmlElement|undefined,list:HtmlElement|undefined=node;
    if(node.tagName==="div"){const elements=node.childNodes.filter(isElement);if(elements.length!==1||node.childNodes.some(n=>!isElement(n)&&plainText(n).trim()))return null;wrapper=node;list=elements[0];}
    if(!list||list.tagName!=="ul"&&list.tagName!=="ol"||this.#hidden(node)||this.#hidden(list))return null;
    let items=0;
    for(const child of list.childNodes){if(!isElement(child)){if(plainText(child).trim())return null;continue;}if(child.tagName!=="li"||!/^(?:[1-9]|1[0-6])$/.test(attribute(child,"data-aria-level")??""))return null;items++;}
    return items?{wrapper,list}:null;
  }
  #flatListItems(node:HtmlElement,state:StyleState):FlatItem[] {
    const {wrapper,list}=this.#flatList(node)!,outer=wrapper?this.style(wrapper,state):state;
    if(!this.#safe(list))return[];
    const listState=this.style(list,outer),ordered=list.tagName==="ol",items:FlatItem[]=[];
    const v4=this.capabilities.listNumbering;
    const listCss=this.css(list).get("list-style-type")?.trim().toLowerCase();
    const typeHint=attribute(list,"type");
    const htmlStyle=typeHint===undefined?undefined:htmlListTypes.get(typeHint);
    const supportedType=ordered&&v4?htmlStyle!==undefined:typeHint===(ordered?"1":"disc");
    const rawStart=ordered?attribute(list,"start"):undefined;
    // Numbering-capable owners judge each item's own style below; others report the list's non-decimal style once more.
    if(!v4&&ordered&&listCss!==undefined&&listCss!=="decimal"&&cssListStyles.has(listCss))this.b.loss("list-numbering");
    if(typeHint!==undefined&&!supportedType||attribute(list,"reversed")!==undefined)this.b.loss("list-numbering");
    for(const li of list.childNodes){
      if(!isElement(li))continue;if(this.#hidden(li))fail("unsupported-content");
      // V1–V3 lists number in decimal only. Unless both the CSS list style and Word's level text
      // (`%1.` / `%1)`) prove a plain decimal ordinal, the letter/roman/compound format is reported.
      // Numbering-capable owners keep decimal, lower/upper alpha and roman styles under the same level-text proof
      // (an unproven level text keeps the style but is reported); an item's own list-style-type is then consumed.
      let style:number|undefined;
      if(ordered){
        const itemCss=this.css(li).get("list-style-type")?.trim().toLowerCase();
        const css=itemCss??listCss;
        const code=css===undefined?htmlStyle:css==="decimal-leading-zero"&&this.capabilities.listMarkers===true?6:cssListStyles.get(css);
        style=v4&&code!==1?code:undefined;
        if(v4&&code!==undefined&&itemCss!==undefined)this.#listStyleConsumed.add(li);
        if((v4?code===undefined:code!==1)||!/^%[1-9][.)]?$/.test(attribute(li,"data-leveltext")??""))this.b.loss("list-numbering");
      }
      const aria=attribute(li,"data-aria-posinset"),position=Number(aria);
      const numbers=ordered&&Number.isSafeInteger(position)&&position>=1&&position<=1_000_000_000?[position]:[];
      // The producer's per-item ordinal wins. HTML start supplies only the
      // first ordinal when the wrapper has no position for that item.
      if(ordered&&items.length===0&&aria===undefined&&rawStart!==undefined){
        const start=Number(rawStart);
        if(!Number.isSafeInteger(start)||start>1_000_000_000)fail("unsupported-content");
        if(start<1)this.b.loss("list-numbering");
        numbers.push(Math.max(1,start));
      }
      items.push({level:Number(attribute(li,"data-aria-level")),group:`aria:${attribute(li,"data-listid")??""}`,ordered,numbers,...(v4&&ordered?{styles:[style]}:{}),body:()=>{
        const body=this.flow(li.childNodes,this.style(li,listState,flatListAttributes));
        if(!body.length||!['breditor/paragraph','breditor/heading'].includes(body[0]!.type))body.unshift(element(this.b,"paragraph"));return body;
      }});
    }
    return items;
  }
  /** Rebuild nesting from flat (level, ordinal) entries. Skipped levels nest one deeper and are reported, never rejected. */
  #flatLists(items:FlatItem[],state:StyleState):Element[] {
    const output:Element[]=[],stack:{level:number;list:Element;item:Element;next:number|null;style:number|undefined}[]=[];
    if(items[0]!.level!==1)this.b.loss("block-structure");
    for(const item of items){
      while(stack.length&&stack.at(-1)!.level>item.level)stack.pop();
      let top=stack.at(-1),list:Element;const kind=item.checked!==undefined?"task-list":item.ordered?"ordered-list":"bullet-list",same=top?.level===item.level?top:undefined;
      let number:number|null=null,style:number|undefined;
      if(item.ordered){
        // Continue the open list with the reading (ordinal and, for V4 owners, marker style) it expects next.
        const open=same&&same.list.type==="breditor/ordered-list"&&same.next!==null?same:undefined,styles=item.styles;
        const reading=open?item.numbers.length?item.numbers.findIndex((n,i)=>n===open.next&&styles?.[i]===open.style):styles?.[0]===open.style?-2:-1:-1;
        if(open&&reading!==-1){number=open.next;style=styles?.[Math.max(reading,0)];}else{number=item.numbers[0]??1;style=styles?.[0];}
        if(number!==null&&number<1){this.b.loss("list-numbering");number=1;}
      }
      const props=number===null?{}:{"breditor/start":number,...(style===undefined?{}:{"breditor/list-style":style})};
      if(!top||top.level<item.level){if(top&&item.level!==top.level+1)this.b.loss("block-structure");list=element(this.b,kind,[],props);if(top)top.item.children.push(list);else output.push(list);top={level:item.level,list,item:list,next:number,style};stack.push(top);}
      else if(top.list.type!==`breditor/${kind}`||number!==null&&number!==top.next||style!==top.style){list=element(this.b,kind,[],props);if(stack.length>1)stack[stack.length-2]!.item.children.push(list);else output.push(list);top.list=list;top.style=style;}
      top.item=item.checked===undefined?element(this.b,"list-item",item.body(state)):element(this.b,"task-item",item.body(state),{"breditor/checked":item.checked});top.list.children.push(top.item);top.next=number===null?null:number+1;
    }
    return output;
  }
}
/** WebKit/Blink's final selection marker can be wrapped by the producer's last element. */
function trailingInterchangeNewline(nodes:readonly HtmlNode[]):HtmlElement|undefined {
  const html=nodes[0];if(!html||!isElement(html))return undefined;
  let tail=html.childNodes.find((node):node is HtmlElement=>isElement(node)&&node.tagName==="body");
  while(tail){
    if(tail.tagName==="br"&&(attribute(tail,"class")??"").split(/[\t\n\f\r ]+/).includes("Apple-interchange-newline"))return tail;
    const significant=tail.childNodes.filter(node=>isElement(node)||/[^\t\n\f\r ]/.test(plainText(node))).at(-1);
    tail=significant&&isElement(significant)?significant:undefined;
  }
  return undefined;
}
export function importHtmlContent(source:string,b:Budget,options:InterchangeOptions,capabilities:ImportCapabilities={listNumbering:false}):{root:string;kind:"text"|"flow"} {
  const nodes=htmlTree(source,b);
  // This library's own email output re-imports as its semantic body; fragment import keeps no preset.
  unwrapEmailPresentation(nodes);
  return importHtmlTree(nodes,b,options,capabilities);
}
export function importHtmlTree(sourceNodes:HtmlNode[],b:Budget,options:InterchangeOptions,capabilities:ImportCapabilities):{root:string;kind:"text"|"flow"} {
  normalizeAliases(sourceNodes);restoreConvertedSpaces(sourceNodes);
  const converter=new HtmlConversion(b,options,new Stylesheets(sourceNodes,b),capabilities,trailingInterchangeNewline(sourceNodes));
  converter.notionClipboard=notionClipboardSource(sourceNodes);
  converter.collectFootnotes(sourceNodes);
  converter.collectReferenceAnchors(sourceNodes);
  const body=converter.documentTitleRoot(converter.pageBreakRoot(converter.flow(sourceNodes)));
  // Rich V6 notes: the referenced bodies close the root in one container.
  const notes=converter.richNotesContainer();if(notes)body.push(notes);converter.reportUnreferencedFootnotes();converter.reportUnstoredGeneralHtml();
  converter.resolveHeadingReferences(body);
  const containsBlock=(n:HtmlNode):boolean=>isElement(n)&&(converter.blockLevel(n)||n.childNodes.some(containsBlock));
  const inline=!sourceNodes.some(containsBlock)&&body.length===1&&body[0]!.type==="breditor/paragraph"&&Object.keys(body[0]!.properties).every(k=>k==="breditor/block-id")&&body[0]!.children.length>0&&body[0]!.children.every(n=>n.kind==="text");
  return{root:rootJson(b,body),kind:inline?"text":"flow"};
}

/** One source note body: its kind, its source nodes and the note id its first reference assigned. */
interface RichNoteSource {readonly kind:NoteKind;readonly body:readonly HtmlNode[];id:string|undefined;readonly dangling?:true}
/** A host General HTML allowlist (rich-content `RichGeneralHtmlPolicy`). */
export interface GeneralHtmlImportPolicy {readonly elements:readonly string[];readonly attributes:readonly string[]}
interface GeneralHtmlInfo {readonly attributes:string;readonly kept:ReadonlySet<string>;readonly css:ReadonlySet<string>;stored:boolean}
/** Inline names the native exporter writes for formats (`<u>`, `<s>`) or reads as one (`<del>`): they always stay those formats. */
const nativeInlineExports:ReadonlySet<string>=new Set(["u","s","del"]);
/** The source name before alias renaming (`acronym` → `abbr`). */
const ghsName=(node:HtmlElement):string=>originalTagName(node)==="acronym"?"acronym":node.tagName;
/** The attribute-law element of a native carrier or an admitted General HTML element. */
function ghsCarrierElement(node:HtmlElement,policy:GeneralHtmlImportPolicy):string|undefined{
  const name=ghsName(node);
  if(name==="p"||name==="pre"||/^h[1-6]$/u.test(name))return "p";
  if(["ul","ol","li","table","img"].includes(name))return name;
  if(name==="td"||name==="th")return "td";
  return (isHtmlBlockName(name)||isHtmlInlineName(name))&&!nativeInlineExports.has(name)&&policy.elements.includes(name)?name:undefined;
}
/** Style properties native conversion reads for `element` (they never become stored style). */
function nativeStyle(element:string,property:string):boolean{
  return property==="line-height"||property==="width"&&["table","td","img"].includes(element)||property==="height"&&element==="img";
}

function sortFormats(formats:Literal[]):Literal[]{return formats.sort((a,c)=>a.type<c.type?-1:a.type>c.type?1:0);}
