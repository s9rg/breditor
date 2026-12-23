/**
 * Native rich document → WordprocessingML. Pure, synchronous and deterministic: identifiers
 * (relationships, numbering, drawing ids, media names) are assigned in document order and no
 * clock, randomness or environment value is read. Every source feature without a faithful DOCX
 * representation reports an aggregated loss code; nothing is silently dropped.
 */
import {holdsGeneralHtml} from "../general_html.js";
import {withoutEditableRanges} from "../editable_range.js";
import {isSkipItem} from "../skip_item.js";
import {fail,limits} from "../budget.js";
import {bulletMarkers} from "../bullet_markers.js";
import {FILE_LINK_POLICY,safeUrl} from "../safe_url.js";
import {isCanonicalLanguageTagV1} from "../language_tag.js";
import {isEmittableImageLinkHrefFor} from "../image_link_href.js";
import {mentionUnits,mentionFormat} from "../mention.js";
import {rubyAnnotationOf,rubyFormat} from "../ruby.js";
import {footnoteFormat,footnoteOf,type Footnote} from "../footnote.js";
import {noteReferenceFormat,notesKind,referenceOf,RichNotes,sameReference,storedNotes,type NoteReference} from "../notes.js";
import {anchorNameOf,bookmarkAnchorFormat,bookmarkProperty,internalLinkOf,isBookmarkName} from "../bookmark.js";
import {sniffImage,type SniffedImage} from "./image.js";
import {embedFallbackText} from "../embed.js";
import {fieldUnits,hasMergeField,mergeFieldFormat,slotOf,templateSlotKind} from "../templates.js";
import {whiteboardFallback} from "../whiteboard_fallback.js";
import {relType,type AbstractKind,type NumAbstract,type NumInstance} from "./parts.js";
import {layoutTableRole} from "../layout_table.js";
import {docxCellPresentation,docxLayoutTableStyle,docxTableCaptionStyles,docxTablePresentation} from "../table_presentation.js";
import type {ContentsCollector} from "./contents.js";
import {captionSequenceMarker,captionSequences,countedSequences,hasHeadingReference,headingLabel,headingReferenceUnits,isHeadingReference,piecesForHeadingLink,referenceOf as crossReferenceOf,storedTarget,validHeadingId,withoutHeadingLinks,type CaptionLabel,type CaptionSequences,type HeadingReference} from "../heading_cross_references.js";
import type {Element as WireElement,Node as WireNode,Text as WireText} from "../wire.js";
import {MediaContentIndex} from "../media_content.js";

/** Reused interchange codes plus DOCX-specific ones (`image-format`, `mention-entity`, and
 * `contents-entry` when an opt-in contents list's cached entry differs from what Word regenerates). */
export type DocxLossCode="unsupported-element"|"whiteboard-drawing"|"unsupported-attribute"|"unsupported-style"|"style-approximation"|"unsafe-link"|"image-reference"|"image-format"|"block-structure"|"table-geometry"|"list-numbering"|"mention-entity"|"removed-content"|"contents-entry"|"html-comment"|"html-feature"|"note-dangling"|"note-unreferenced";
export interface DocxLoss {readonly code:DocxLossCode;readonly count:number;readonly effect:"loss"}
export interface DocxImageBinding {readonly asset:string;readonly generation:string}
export const docxLimits=Object.freeze({
  /** UTF-16 code units of the native document JSON (whole documents, so 8× the clipboard source bound). */
  documentChars:8*1024*1024,
  /** Visited native nodes (4× the interchange output-node bound). */
  nodes:4*limits.outputNodes,
  depth:limits.depth,rows:limits.rows,columns:limits.columns,cells:limits.cells,
  /** Distinct embedded images and bytes, matching the default rich asset-store file bound. */
  images:256,imageBytes:10*1024*1024,totalImageBytes:64*1024*1024,
  /** Generated XML (UTF-16 code units) across all parts. */
  xmlChars:32*1024*1024,
});

export interface JsonText {kind:"text";text:string;formats:{type:string;properties:Record<string,unknown>}[]}
export interface JsonElement {kind:"element";type:string;properties:Record<string,unknown>;children:JsonNode[]}
export type JsonNode=JsonText|JsonElement;
type Literal=JsonText["formats"][number];

interface DocxHeading {readonly node:JsonElement;readonly ordinal:number}
interface DocxHeadingField {readonly reference:HeadingReference;readonly pieces:readonly WireText[]}
interface DocxHeadingTarget {readonly index:number;readonly text:string;readonly safe:boolean}
interface DocxHeadingReferences {
  readonly headings:ReadonlyMap<string,DocxHeading|null>;
  /** Stored targets the document's fields name; only these ranges are marked. */
  readonly wanted:ReadonlySet<string>;
  readonly targets:Map<string,DocxHeadingTarget>;
  readonly fields:DocxHeadingField[];
  readonly sequences:CaptionSequences;
  /** The numbered captions written so far, by `captionSequenceMarker` index. */
  readonly seqs:{readonly label:CaptionLabel;readonly ordinal:number;readonly owner:JsonElement}[];
}
const headingFieldMarker=/<!--BreditorXref(field|start|end|seq)([0-9]+)-->/gu;
/** A bookmark name a Word field instruction can name. */
const wordFieldBookmark=/^[A-Za-z_][A-Za-z0-9_]{0,39}$/u;
/** The Word field of one stored field over the bookmark `name`: REF text (`\h`), number (`\n`) and above or below
 * (`\p`), PAGEREF, and NOTEREF for a note's number. A caption's number is a `REF \h` of the bookmark around its
 * `SEQ` field, as Word's own caption references are. A note's above or below is a `REF \p` of the bookmark around
 * its reference mark: Word 16.118 updated a `NOTEREF \p` to the number and the direction ("1 above"). A note's body
 * text has no field: Word's note references offer only the number, the page and above or below. */
function wordFieldInstruction(reference:HeadingReference,name:string):string|undefined {
  const {kind,display}=reference;
  if(display===3)return `PAGEREF ${name} \\h`;
  if(kind==="note")return display===2?`NOTEREF ${name} \\h`:display===4?`REF ${name} \\p \\h`:undefined;
  if(display===4)return `REF ${name} \\p \\h`;
  // A heading or bookmark number (a heading ordinal) has no field: Word's `REF \\n` shows the paragraph's list
  // number, and exported headings have none (owner decision 2026-12-22).
  if(display===2)return kind==="caption"?`REF ${name} \\h`:undefined;
  return `REF ${name} \\h`;
}
const headingFieldMarkup=/<w:(?:fldChar|fldSimple|hyperlink|bookmarkStart|footnoteReference|endnoteReference|ruby|br|tab)\b|<!--BreditorXref/u;
const ownedFieldMarks=new Set([mergeFieldFormat,bookmarkAnchorFormat,noteReferenceFormat,footnoteFormat,rubyFormat]);

export class LossLedger {
  #map=new Map<DocxLossCode,number>();
  add(code:DocxLossCode,count=1):void{this.#map.set(code,(this.#map.get(code)??0)+count);}
  list():readonly DocxLoss[]{return Object.freeze([...this.#map].sort(([a],[b])=>a<b?-1:1).map(([code,count])=>Object.freeze({code,count,effect:"loss" as const})));}
}

const isRecord=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const loneSurrogate=/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
/** Structural validation of one node record (children are validated as they are visited). */
export function checkNode(value:unknown):JsonNode {
  if(!isRecord(value))fail("invalid-source");
  if(value["kind"]==="text"){
    if(typeof value["text"]!=="string"||!Array.isArray(value["formats"])||loneSurrogate.test(value["text"]))fail("invalid-source");
    for(const f of value["formats"] as unknown[])if(!isRecord(f)||typeof f["type"]!=="string"||!isRecord(f["properties"]))fail("invalid-source");
    return value as unknown as JsonText;
  }
  if(value["kind"]==="element"){
    if(typeof value["type"]!=="string"||!isRecord(value["properties"])||!Array.isArray(value["children"]))fail("invalid-source");
    return value as unknown as JsonElement;
  }
  return fail("invalid-source");
}
/** Accept a `breditor/document` root, a view/record `{root}` or a clipboard `{document:{root}}`. */
export function documentRoot(source:unknown):JsonElement {
  if(typeof source!=="string")fail("invalid-source");
  if(source.length>docxLimits.documentChars)fail("resource-limit");
  let parsed:unknown;try{parsed=JSON.parse(source);}catch{fail("invalid-source");}
  const candidate=isRecord(parsed)&&parsed["kind"]==="element"?parsed:isRecord(parsed)&&isRecord(parsed["root"])?parsed["root"]:isRecord(parsed)&&isRecord(parsed["document"])&&isRecord(parsed["document"]["root"])?parsed["document"]["root"]:undefined;
  const root=checkNode(candidate);if(root.kind!=="element"||root.type!=="breditor/document")fail("invalid-source");
  // A rich V6 editable range is a permission anchor, not content: DOCX, ODT and EPUB omit it.
  return withoutEditableRanges(root);
}
const prop=(node:JsonElement,name:string):unknown=>node.properties[`breditor/${name}`];
const intIn=(v:unknown,min:number,max:number):v is number=>typeof v==="number"&&Number.isInteger(v)&&v>=min&&v<=max;
export function textOf(node:JsonNode):string{return node.kind==="text"?node.text:node.children.map(textOf).join("");}

/** Every image binding in document order, deduplicated (for hosts that load bytes asynchronously). */
export function collectImageBindings(root:JsonElement):DocxImageBinding[] {
  const seen=new Set<string>(),out:DocxImageBinding[]=[];let visited=0;
  const walk=(node:JsonElement,depth:number):void=>{
    if(depth>docxLimits.depth)fail("resource-limit");
    for(const raw of node.children){
      if(++visited>docxLimits.nodes)fail("resource-limit");
      const child=checkNode(raw);if(child.kind!=="element")continue;
      // A V6 reference image has no host bytes to package.
      if(child.type==="breditor/image"&&prop(child,"image-src")===undefined){
        const asset=prop(child,"asset-id"),generation=prop(child,"asset-generation");
        if(typeof asset!=="string"||typeof generation!=="string")fail("invalid-source");
        const key=`${asset}\u0000${generation}`;if(!seen.has(key)){seen.add(key);out.push(Object.freeze({asset,generation}));}
      }
      walk(child,depth+1);
    }
  };
  walk(root,0);if(out.length>docxLimits.images)fail("resource-limit");return out;
}

// --- XML text -------------------------------------------------------------------------------
const invalidXml=/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;
export const esc=(s:string)=>s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
export const escAttr=(s:string)=>esc(s).replace(/"/g,"&quot;").replace(/'/g,"&apos;").replace(/\t/g,"&#9;").replace(/\n/g,"&#10;").replace(/\r/g,"&#13;");

interface Media {readonly relId:string;readonly name:string;readonly image:SniffedImage}
interface Ctx {
  readonly quote:number;
  readonly listQuoteLevel?:number|undefined;
  /** List level in the current Word flow, before applying Word's nine-level limit. */
  readonly listLevel:number;
  /** Ancestor lists outside the current Word flow, modulo the bullet cycle. */
  readonly bulletOffset:number;
  readonly item:{num:{numId:number;level:number}|null}|null;
  /** Rich V6 legal chain an ordered list directly in this item continues (its shared Word instance). */
  readonly legal?:{readonly numId:number}|undefined;
}
const rootCtx:Ctx={quote:0,listLevel:-1,bulletOffset:0,item:null};
const maxWordListLevel=8;
const twipsPerPixel=15,emuPerPixel=9525;
const alignValue=["","left","center","right","both","left","right"] as const;

export interface ConvertOptions {
  readonly image:((binding:DocxImageBinding)=>Uint8Array|undefined)|undefined;
  /** V6 slice 21: the host rasterizer for a board's SVG (`exportWhiteboardImage`). */
  readonly whiteboardImage?:((svg:string)=>Uint8Array|undefined)|undefined;
  readonly contentWidthTwips:number;
  readonly listQuoteStyleId:(level:number)=>string;
  /** Opt-in table of contents: headings it lists get a `_Toc` bookmark. */
  readonly contents?:ContentsCollector|undefined;
  /** Rich V6 contents blocks: the collector they list, supplied by `exportDocx` when the document has one
   * (the opt-in `contents` collector when both are present). */
  readonly blockContents?:ContentsCollector|undefined;
}
export class DocxWriter {
  readonly losses=new LossLedger();
  readonly rels:{id:string;type:string;target:string;external:boolean}[]=[
    {id:"rId1",type:relType.styles,target:"styles.xml",external:false},
    {id:"rId2",type:relType.numbering,target:"numbering.xml",external:false},
    {id:"rId3",type:relType.settings,target:"settings.xml",external:false},
  ];
  readonly media:{name:string;data:Uint8Array;image:SniffedImage}[]=[];
  readonly abstracts:NumAbstract[]=[];
  readonly nums:NumInstance[]=[];
  /** Footnotes in document order, `w:footnote` id N is entry N-1 (ids -1 and 0 are the separators): the opt-in
   * extension's plain text, or a rich V6 note body (its XML once written). */
  readonly footnotes:({text:string}|{note:JsonElement;xml?:string})[]=[];
  /** Rich V6 endnotes in document order (`w:endnote` id N is entry N-1). */
  readonly endnotes:{note:JsonElement;xml?:string}[]=[];
  /** Relationships of `word/footnotes.xml` and `word/endnotes.xml` (links and images in rich note bodies). */
  readonly noteRels:{readonly footnotes:{id:string;type:string;target:string;external:boolean}[];readonly endnotes:{id:string;type:string;target:string;external:boolean}[]}={footnotes:[],endnotes:[]};
  /** The part being written: rich note bodies have their own relationships. */
  #part:"document"|"footnotes"|"endnotes"="document";
  /** Rich V6 notes of the root being written, and the Word note each written note became. */
  #richNotes:RichNotes|undefined;#wordNotes=new Map<string,number>();#mediaRels=new Map<string,string>();#root:readonly JsonNode[]=[];
  #links=new Map<string,string>();#images=new Map<string,Media|null>();#imageBytes=0;
  /** Packaged media parts by their bytes. */
  #mediaByContent=new MediaContentIndex<{name:string;data:Uint8Array;image:SniffedImage}>();
  #visited=0;#drawings=0;#chars=0;
  #listQuoteLevels=new Set<number>();
  get listQuoteLevels():ReadonlySet<number>{return this.#listQuoteLevels;}
  /** V4 bookmark names present in the document, and the next `w:bookmarkStart` id. */
  #bookmarks=new Set<string>();#bookmarkId=0;#headings=0;
  #headingReferences:DocxHeadingReferences|undefined;
  #headingLosses={loss:(code:"removed-content"|"style-approximation")=>this.losses.add(code)};
  /** Bookmark names already written to the package (a root set must not repeat one). */
  #writtenBookmarks=new Set<string>();
  /** Caption labels an earlier root of a root set already numbered with `SEQ` fields. */
  #sequenceLabels=new Set<CaptionLabel>();
  /** The V6 document title text, once written (it then also fills an absent `dc:title`). */
  documentTitle:string|undefined;
  constructor(readonly options:ConvertOptions){}

  #visit(count=1):void{if((this.#visited+=count)>docxLimits.nodes)fail("resource-limit");}
  #emit(xml:string):string{this.#chars+=xml.length;if(this.#chars>docxLimits.xmlChars)fail("resource-limit");return xml;}
  #rel(type:string,target:string,external:boolean):string{const list=this.#part==="document"?this.rels:this.noteRels[this.#part];const id=`rId${list.length+1}`;list.push({id,type,target,external});return id;}
  /** One footnote entry; the first adds the `footnotes.xml` relationship. Returns its `w:id`. */
  #addFootnote(entry:{text:string}|{note:JsonElement}):number{this.footnotes.push(entry);if(this.footnotes.length===1)this.#rel(relType.footnotes,"footnotes.xml",false);return this.footnotes.length;}
  /** One superscript `w:footnoteReference` run; the note joins `word/footnotes.xml`. */
  #footnoteReference(note:Footnote):string{
    return `<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteReference w:id="${this.#addFootnote({text:note.text})}"/></w:r>`;
  }
  /** The note paragraphs of `word/footnotes.xml`: the reference mark, a space and the plain text (opt-in footnotes), or
   * a rich note's blocks with the mark opening its first paragraph. */
  footnoteBodies():string[]{return this.footnotes.map(entry=>"text" in entry?`<w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteRef/></w:r><w:r>${this.#runContent(` ${entry.text}`)}</w:r></w:p>`:entry.xml??"");}
  endnoteBodies():string[]{return this.endnotes.map(entry=>entry.xml??"");}
  /**
   * Rich V6 note reference: the first one of a note in the document becomes a Word footnote or endnote reference;
   * Word notes have exactly one reference, so a repeated reference (or one inside a note body) is its number as
   * superscript text (`style-approximation`). A dangling reference is a superscript "?" (`note-dangling`).
   */
  #noteReference(id:string):string{
    const notes=this.#richNotes;if(!notes)return "";
    const sup=(text:string)=>`<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;
    const number=notes.number(id);if(!number){this.losses.add("note-dangling");return sup("?");}
    const [kind,n]=number,written=this.#wordNotes.get(id);
    if(written!==undefined||this.#part!=="document"){this.losses.add("style-approximation");return sup(String(written??n));}
    const note=storedNotes(this.#root as never).find(stored=>stored.id===id)!.note as unknown as JsonElement;
    // A NOTEREF names a bookmark around the note's one Word reference mark.
    if(kind===1){const wordId=this.#addFootnote({note});this.#wordNotes.set(id,wordId);return this.#markTarget(`note:${id}`,"",true,`<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteReference w:id="${wordId}"/></w:r>`);}
    this.endnotes.push({note});if(this.endnotes.length===1)this.#rel(relType.endnotes,"endnotes.xml",false);
    this.#wordNotes.set(id,this.endnotes.length);
    return this.#markTarget(`note:${id}`,"",true,`<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:endnoteReference w:id="${this.endnotes.length}"/></w:r>`);
  }
  /** Write the bodies of the rich notes referenced so far into their parts, each opening with Word's note mark. */
  #noteBodies():void{
    for(const [part,entries,mark] of [["footnotes",this.footnotes,"footnoteRef"],["endnotes",this.endnotes,"endnoteRef"]] as const){
      for(const entry of entries){
        if(!("note" in entry)||entry.xml!==undefined)continue;
        this.#part=part;
        try{
          const xml=this.blocks(entry.note.children,rootCtx,2),run=`<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:${mark}/></w:r><w:r><w:t xml:space="preserve"> </w:t></w:r>`;
          const open=/^<w:p>(?:<w:pPr>.*?<\/w:pPr>)?/.exec(xml);
          entry.xml=open?open[0]+run+xml.slice(open[0].length):`<w:p>${run}</w:p>${xml}`;
        }finally{this.#part="document";}
      }
    }
  }
  /** After one root: its unreferenced notes are dropped (`note-unreferenced`); a note referenced only inside note
   * bodies has no Word reference, so its body is dropped too (`removed-content`). */
  #finishRichNotes():void{
    const notes=this.#richNotes;if(!notes)return;
    const unreferenced=notes.unreferenced();if(unreferenced)this.losses.add("note-unreferenced",unreferenced);
    const unwritten=[...notes.ordered[0],...notes.ordered[1]].filter(id=>!this.#wordNotes.has(id)).length;if(unwritten)this.losses.add("removed-content",unwritten);
    this.#richNotes=undefined;this.#wordNotes=new Map();
  }
  #linkRel(href:string):string{const key=`${this.#part}\u0000${href}`;let id=this.#links.get(key);if(!id){id=this.#rel(relType.hyperlink,escAttr(href),true);this.#links.set(key,id);}return id;}
  /** An image's relationship id in the part being written (one per media file and part). */
  #mediaRel(name:string):string{const key=`${this.#part}\u0000${name}`;let id=this.#mediaRels.get(key);if(!id){id=this.#rel(relType.image,`media/${name}`,false);this.#mediaRels.set(key,id);}return id;}
  #num(kind:AbstractKind,level:number,start:number|null,bulletOffset=0):number {
    let abstract=this.abstracts.find(a=>a.kind===kind&&a.bulletOffset===bulletOffset);
    if(!abstract){abstract={id:this.abstracts.length,kind,bulletOffset};this.abstracts.push(abstract);}
    const numId=this.nums.length+1;this.nums.push({numId,abstractId:abstract.id,level,start});return numId;
  }

  /** Strip XML-invalid controls (reported) and map hard breaks/tabs to run content. */
  #runContent(text:string):string {
    let removed=0;const clean=text.replace(/\r\n?/g,"\n").replace(invalidXml,()=>{removed++;return "";});
    if(removed)this.losses.add("removed-content",removed);
    let out="";
    for(const piece of clean.split(/(\n|\t)/)){
      if(piece==="\n")out+="<w:br/>";else if(piece==="\t")out+="<w:tab/>";else if(piece)out+=`<w:t xml:space="preserve">${esc(piece)}</w:t>`;
    }
    return out;
  }
  #attr(text:string):string{let removed=0;const clean=text.replace(invalidXml,()=>{removed++;return "";});if(removed)this.losses.add("removed-content",removed);return escAttr(clean);}

  /** Run properties in CT_RPr schema order. */
  #rPr(formats:readonly Literal[],linked:boolean):string {
    let bold=false,italic=false,underline=false,strike=false,code=false,vert:""|"subscript"|"superscript"="",color="",fill="",size=0,family="",lang="",rtl="";
    for(const f of formats){
      const p=f.properties;
      switch(f.type){
        case "breditor/strong":bold=true;break;
        case "breditor-inline/italic":italic=true;break;
        case "breditor-inline/underline":underline=true;break;
        case "breditor-inline/strike":strike=true;break;
        case "breditor-inline/code":code=true;break;
        // Exclusive scripts: a stored run with both exports superscript (the HTML rule) and reports it.
        case "breditor-inline/subscript":if(vert==="superscript")this.losses.add("style-approximation");else vert="subscript";break;
        case "breditor-inline/superscript":if(vert==="subscript")this.losses.add("style-approximation");vert="superscript";break;
        case "breditor-inline/link":break;
        case "breditor-inline/text-color":case "breditor-inline/background-color":{
          const rgb=p["breditor-inline/rgb24"];if(!intIn(rgb,0,0xffffff)){this.losses.add("unsupported-style");break;}
          const hex=rgb.toString(16).padStart(6,"0").toUpperCase();if(f.type==="breditor-inline/text-color")color=hex;else fill=hex;break;
        }
        case "breditor-inline/text-size":{const px=p["breditor-inline/pixels"];if(!intIn(px,8,96)){this.losses.add("unsupported-style");break;}size=Math.round(px*1.5);break;}
        case "breditor-inline/font-family":{const v=p["breditor-inline/family"];if(!intIn(v,1,4)){this.losses.add("unsupported-style");break;}family=["","Segoe UI","Arial","Times New Roman","Courier New"][v]!;break;}
        case "breditor/text-language":{const tag=p["breditor/language-tag"];if(!isCanonicalLanguageTagV1(tag)){this.losses.add("unsupported-attribute");break;}lang=tag;break;}
        // Rich V6 explicit run direction: `w:rtl` (1 writes it explicitly off).
        case "breditor/text-direction":{const v=p["breditor/direction"];if(v!==1&&v!==2){this.losses.add("unsupported-attribute");break;}rtl=v===2?"<w:rtl/>":'<w:rtl w:val="0"/>';break;}
        case mentionFormat:this.losses.add("mention-entity");break;
        // Rich V6 inline HTML comment: Word has no comment-data construct (its comments are review notes).
        case "breditor/html-comment-anchor":this.losses.add("html-comment");break;
        case "breditor/html-inline":this.losses.add("html-feature");break;
        default:this.losses.add("unsupported-style");
      }
    }
    if(code)family="Courier New";
    let x="";
    if(linked)x+='<w:rStyle w:val="Hyperlink"/>';
    if(family)x+=`<w:rFonts w:ascii="${family}" w:hAnsi="${family}" w:cs="${family}"/>`;
    if(bold)x+="<w:b/><w:bCs/>";if(italic)x+="<w:i/><w:iCs/>";if(strike)x+="<w:strike/>";
    if(color)x+=`<w:color w:val="${color}"/>`;if(size)x+=`<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`;
    if(underline)x+='<w:u w:val="single"/>';if(fill)x+=`<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>`;
    if(vert)x+=`<w:vertAlign w:val="${vert}"/>`;if(rtl)x+=rtl;if(lang)x+=`<w:lang w:val="${lang}"/>`;
    return x?`<w:rPr>${x}</w:rPr>`:"";
  }

  inline(nodes:readonly JsonNode[]):string {
    for(const n of nodes)checkNode(n);
    const graph=this.#headingReferences,wire=nodes as readonly WireNode[];
    if(!graph||!hasHeadingReference(wire))return this.#inlineContent(nodes);
    return headingReferenceUnits(wire,this.#headingLosses).map(unit=>{
      if(unit.kind==="nodes")return this.#inlineContent(unit.nodes.map(node=>node.kind==="text"?{...node,formats:node.formats.filter(format=>!isHeadingReference(format))}:node));
      const {reference,pieces}=unit;
      // A Word note, ruby or bookmark range cannot be nested in a REF result. Preserve the
      // other semantics through the normal writer when both units share a native run.
      if(pieces.some(piece=>piece.formats.some(format=>ownedFieldMarks.has(format.type)))){
        this.losses.add("removed-content");
        return this.#inlineContent(withoutHeadingLinks(pieces,this.#headingLosses));
      }
      this.#visit(pieces.length);
      const index=graph.fields.length;graph.fields.push({reference,pieces});
      return `<!--BreditorXreffield${index}-->`;
    }).join("");
  }

  /** Inline content: runs grouped into one `w:hyperlink` per contiguous identical link literal. */
  #inlineContent(nodes:readonly JsonNode[]):string {
    const pieces:{text:string;formats:Literal[];pageBreak?:true;fieldBegin?:string;fieldEnd?:true}[]=[];
    // V6 slice 19: a whole merge field unit is one `MERGEFIELD name` complex field whose cached result is its label
    // (Word has no default value: a default reports `removed-content`).
    const units=hasMergeField(nodes as never)?fieldUnits(nodes as never):[{kind:"nodes" as const,nodes:nodes as never}];
    for(const field of units){
      if(field.kind==="field"){
        if(field.field.default!==undefined)this.losses.add("removed-content");
        field.pieces.forEach((run,index)=>{this.#visit();pieces.push({text:run.text,formats:run.formats as Literal[],...(index===0?{fieldBegin:field.field.name}:{}),...(index===field.pieces.length-1?{fieldEnd:true as const}:{})});});
        continue;
      }
    for(const unit of mentionUnits(field.nodes as never,{math:false})){
      if(unit.kind==="mention"){this.losses.add("mention-entity");for(const run of unit.pieces){this.#visit();pieces.push({text:run.text,formats:run.formats as Literal[]});}continue;}
      const n=unit.node as JsonNode;this.#visit();
      if(n.kind==="text"){pieces.push({text:n.text,formats:n.formats});continue;}
      if(n.type==="breditor/page-break"){pieces.push({text:"",formats:[],pageBreak:true});continue;}
      this.losses.add("block-structure");pieces.push({text:textOf(n),formats:[]});
    }
    }
    // A CRLF can straddle styled runs. Keep the break in the run that owns the CR.
    let previousEndedWithCr=false;
    for(const piece of pieces){
      if(piece.pageBreak)previousEndedWithCr=false;
      if(!piece.text)continue;
      const endsWithCr=piece.text.endsWith("\r");
      if(previousEndedWithCr&&piece.text.startsWith("\n"))piece.text=piece.text.slice(1);
      previousEndedWithCr=endsWithCr;
    }
    // Opt-in ruby extension: the annotation leaves the run formats and becomes a `w:ruby` around the base runs.
    const ruby=pieces.map(piece=>{
      const literal=piece.formats.find(f=>f.type===rubyFormat);if(!literal)return undefined;
      piece.formats=piece.formats.filter(f=>f.type!==rubyFormat);const value=rubyAnnotationOf(literal);if(value===undefined)this.losses.add("removed-content");return value;
    });
    // Opt-in footnote extension: the literal leaves the run formats; a `w:footnoteReference` run follows each reference's last piece.
    const notes=pieces.map(piece=>{
      const literal=piece.formats.find(f=>f.type===footnoteFormat);if(!literal)return undefined;
      piece.formats=piece.formats.filter(f=>f.type!==footnoteFormat);const value=footnoteOf(literal);if(value===undefined)this.losses.add("removed-content");return value;
    });
    // Rich V6 note references: the literal leaves the run formats; the note marker follows each reference's last piece.
    const rich=pieces.map(piece=>{
      const literal=piece.formats.find(f=>f.type===noteReferenceFormat);if(!literal)return undefined;
      piece.formats=piece.formats.filter(f=>f.type!==noteReferenceFormat);return referenceOf(literal);
    });
    const next=(i:number)=>{for(let j=i+1;j<pieces.length;j++){if(!pieces[j]!.text&&!pieces[j]!.pageBreak)continue;return j;}return undefined;};
    // V6 inline bookmark: the anchor leaves the run formats; its first stretch is wrapped in
    // `w:bookmarkStart`/`w:bookmarkEnd` (later stretches keep their text only).
    const anchors=pieces.map(piece=>{
      const name=anchorNameOf(piece.formats);if(name===undefined)return undefined;
      piece.formats=piece.formats.filter(f=>f.type!==bookmarkAnchorFormat);return name;
    });
    const anchorOpen=new Map<number,string>(),anchorClose=new Map<number,number>();
    // Only written pieces (non-empty text after the CRLF pass) carry a marker, so each start has its end.
    const written=(i:number)=>!pieces[i]!.pageBreak&&pieces[i]!.text!=="";
    // A stretch is consecutive pieces of one name (a page break ends it); its first *written* piece opens it,
    // so empty leading pieces never hide the stretch.
    let stretch:string|undefined,started=false;
    for(let i=0;i<pieces.length;i++){
      const name=anchors[i];if(name===undefined||pieces[i]!.pageBreak){stretch=undefined;continue;}
      if(name!==stretch){stretch=name;started=false;}
      if(!written(i)||started)continue;started=true;
      if(this.#writtenBookmarks.has(name))continue;
      this.#writtenBookmarks.add(name);if(name.length>40||name.includes("-"))this.losses.add("style-approximation");
      let end=i;for(let j=i+1;j<pieces.length&&anchors[j]===name&&!pieces[j]!.pageBreak;j++)if(written(j))end=j;
      const id=this.#bookmarkId++;anchorOpen.set(i,`<w:bookmarkStart w:id="${id}" w:name="${escAttr(name)}"/>`);anchorClose.set(end,id);
    }
    const opened=(i:number):string=>anchorOpen.get(i)??"",closed=(i:number):string=>{const id=anchorClose.get(i);return id===undefined?"":`<w:bookmarkEnd w:id="${id}"/>`;};
    const reference=(i:number):string=>{
      let out="";const note=notes[i],j=next(i);
      if(note){const after=j===undefined?undefined:notes[j];if(!(after&&after.id===note.id&&after.text===note.text))out+=this.#footnoteReference(note);}
      const own:NoteReference|undefined=rich[i];
      if(own&&!(j!==undefined&&sameReference(rich[j],own)))out+=this.#noteReference(own.id);
      return out;
    };
    let out="",group:{key:string;href:string|null;anchor?:string;newWindow:boolean;runs:string}|null=null;
    const flush=()=>{if(!group)return;out+=group.anchor!==undefined?`<w:hyperlink w:anchor="${escAttr(group.anchor)}" w:history="1">${group.runs}</w:hyperlink>`:group.href!==null?`<w:hyperlink r:id="${this.#linkRel(group.href)}"${group.newWindow?' w:tgtFrame="_blank"':""} w:history="1">${group.runs}</w:hyperlink>`:group.runs;group=null;};
    for(let index=0;index<pieces.length;index++){
      const piece=pieces[index]!;
      if(piece.pageBreak){flush();out+='<w:r><w:br w:type="page"/></w:r>';continue;}
      if(!piece.text)continue;
      const annotation=ruby[index],linkKey=(p:typeof piece)=>{const l=p.formats.find(f=>f.type==="breditor-inline/link");return l?JSON.stringify(l):"";};
      // One `w:ruby` per contiguous base of one annotation inside one link group.
      let last=index;if(annotation!==undefined)while(last+1<pieces.length&&ruby[last+1]===annotation&&!pieces[last+1]!.pageBreak&&linkKey(pieces[last+1]!)===linkKey(piece))last++;
      const runs=(linked:boolean)=>{
        let base="",references="";
        for(let j=index;j<=last;j++){const p=pieces[j]!;base+=opened(j)+mergeFieldBegin(p.fieldBegin);if(p.text)base+=`<w:r>${this.#rPr(p.formats,linked)}${this.#runContent(p.text)}</w:r>`;if(p.fieldEnd)base+=mergeFieldEnd;const marker=reference(j)+closed(j);if(annotation===undefined)base+=marker;else references+=marker;}
        if(annotation===undefined)return base;
        const tag=piece.formats.find(f=>f.type==="breditor/text-language")?.properties["breditor/language-tag"],lid=isCanonicalLanguageTagV1(tag)?tag:"ja-JP";
        return `<w:r><w:ruby><w:rubyPr><w:rubyAlign w:val="distributeSpace"/><w:hps w:val="10"/><w:hpsRaise w:val="20"/><w:hpsBaseText w:val="21"/><w:lid w:val="${escAttr(lid)}"/></w:rubyPr><w:rt><w:r><w:rPr><w:sz w:val="10"/><w:szCs w:val="10"/></w:rPr>${this.#runContent(annotation)}</w:r></w:rt><w:rubyBase>${base}</w:rubyBase></w:ruby></w:r>`+references;
      };
      const consumed=last;
      const link=piece.formats.find(f=>f.type==="breditor-inline/link"),key=link?JSON.stringify(link):"";
      let href:string|null=null,newWindow=false;
      // V4 internal link `#name`: a document-internal `w:hyperlink w:anchor` to the bookmark.
      // A dangling target (no block carries the name) keeps its text without a link (`unsafe-link`).
      const internal=link?internalLinkOf(link):undefined;
      if(internal!==undefined){
        const anchor=this.#bookmarks.has(internal)?internal:undefined;if(anchor===undefined)this.losses.add("unsafe-link");
        if(!group||group.key!==key){flush();group={key,href:null,...(anchor!==undefined?{anchor}:{}),newWindow:false,runs:""};}
        group.runs+=runs(anchor!==undefined);index=consumed;continue;
      }
      if(link){
        const source=link.properties["breditor-inline/href"];href=typeof source==="string"?safeUrl(source,FILE_LINK_POLICY):null;
        // A contact link (mailto:/tel:/sms:) always opens in the same window, as in HTML export.
        if(href===null)this.losses.add("unsafe-link");newWindow=link.properties["breditor-inline/new-window"]===true&&href!==null&&/^https?:/i.test(href);
      }
      if(!group||group.key!==key){flush();group={key,href,newWindow,runs:""};}
      group.runs+=runs(href!==null);index=consumed;
    }
    flush();return out;
  }

  /** Paragraph properties in CT_PPr order: pStyle, numPr, bidi, spacing, ind, jc. */
  #paragraph(node:JsonElement|undefined,style:string|undefined,content:string,ctx:Ctx,contentsBookmark?:string):string {
    const num=ctx.item?.num??null;if(ctx.item)ctx.item.num=null;
    let bidi:boolean|undefined;
    let indent=0,spacing="",jc="";
    if(node){
      const align=prop(node,"block-align"),dir=prop(node,"block-direction"),level=prop(node,"block-indent"),height=prop(node,"line-height-percent");
      if(dir===1)bidi=false;
      else if(dir===2)bidi=true;
      else if(dir===3)this.losses.add("style-approximation");
      else if(dir!==undefined)this.losses.add("unsupported-attribute");
      if(align!==undefined){if(!intIn(align,1,6))this.losses.add("unsupported-attribute");else{jc=alignValue[align]!;if(bidi&&(align===5||align===6))this.losses.add("style-approximation");}}
      if(level!==undefined){if(!intIn(level,0,12))this.losses.add("unsupported-attribute");else indent=level;}
      if(height!==undefined){if(!intIn(height,100,300))this.losses.add("unsupported-attribute");else spacing=`<w:spacing w:line="${Math.round(240*height/100)}" w:lineRule="auto"/>`;}
    }
    let effectiveStyle=style;
    if(effectiveStyle===undefined&&ctx.quote>0){
      const level=ctx.listQuoteLevel;
      effectiveStyle=level===undefined?"Quote":this.options.listQuoteStyleId(level);
      if(level!==undefined)this.#listQuoteLevels.add(level);
    }
    const listStart=720*(Math.min(ctx.listLevel,maxWordListLevel)+1),start=listStart+720*ctx.quote+720*indent;
    const explicitInd=ctx.quote>0||indent>0||(ctx.listLevel>=0&&!num);
    let p="";
    if(effectiveStyle)p+=`<w:pStyle w:val="${effectiveStyle}"/>`;
    if(num)p+=`<w:numPr><w:ilvl w:val="${num.level}"/><w:numId w:val="${num.numId}"/></w:numPr>`;
    if(bidi!==undefined)p+=bidi?"<w:bidi/>":'<w:bidi w:val="0"/>';
    p+=spacing;
    if(explicitInd&&start>0)p+=`<w:ind w:${bidi?"right":"left"}="${start}"${num?' w:hanging="360"':""}/>`;
    if(jc)p+=`<w:jc w:val="${jc}"/>`;
    // V4 bookmark: `w:bookmarkStart`/`w:bookmarkEnd` around the whole paragraph content. Word's
    // own UI limits names to 40 letters, digits and underscores; other admitted names are kept verbatim.
    if(contentsBookmark!==undefined){const id=this.#bookmarkId++;content=`<w:bookmarkStart w:id="${id}" w:name="${contentsBookmark}"/>${content}<w:bookmarkEnd w:id="${id}"/>`;}
    const name=node?prop(node,"bookmark"):undefined;
    if(name!==undefined){
      if(!isBookmarkName(name))this.losses.add("unsupported-attribute");
      else if(this.#writtenBookmarks.has(name))this.losses.add("unsupported-attribute");
      else{this.#writtenBookmarks.add(name);if(name.length>40||name.includes("-"))this.losses.add("style-approximation");const id=this.#bookmarkId++;content=`<w:bookmarkStart w:id="${id}" w:name="${escAttr(name)}"/>${content}<w:bookmarkEnd w:id="${id}"/>`;}
    }
    return this.#emit(`<w:p>${p?`<w:pPr>${p}</w:pPr>`:""}${content}</w:p>`);
  }
  /** A list item whose first block is not paragraph-like still shows its marker. */
  #flushMarker(ctx:Ctx):string{return ctx.item?.num?this.#paragraph(undefined,undefined,"",ctx):"";}

  /** Set once a separator paragraph was written, so styles.xml defines `BreditorTableSeparator`. */
  tableSeparator=false;
  explicitTableCaption=false;
  layoutTable=false;
  blocks(nodes:readonly JsonNode[],ctx:Ctx,depth:number):string {
    if(depth>docxLimits.depth)fail("resource-limit");
    let out="",afterTable=false;
    for(const raw of nodes){
      const node=checkNode(raw);this.#visit();
      if(node.kind==="text"){this.losses.add("block-structure");out+=this.#paragraph(undefined,undefined,this.inline([node]),ctx);afterTable=false;continue;}
      // Word and LibreOffice join directly adjacent w:tbl elements into one table, so two adjacent tables are
      // separated by an empty `BreditorTableSeparator` paragraph, which import drops again. A table that starts
      // with its caption paragraph is already separated.
      const xml=this.#block(node,ctx,depth);
      // (Flags, not `out.endsWith`: reading the end of the growing string would flatten it on every block.)
      if(afterTable&&xml.startsWith("<w:tbl>")){out+=this.#emit('<w:p><w:pPr><w:pStyle w:val="BreditorTableSeparator"/></w:pPr></w:p>');this.tableSeparator=true;}
      if(!xml)continue;
      out+=xml;afterTable=xml.endsWith("</w:tbl>");
    }
    return out;
  }
  #block(node:JsonElement,ctx:Ctx,depth:number):string {
    const body=(c:Ctx=ctx)=>this.blocks(node.children,c,depth+1);
    // Rich V6 General HTML: Word keeps no stored HTML element or attribute.
    if(holdsGeneralHtml(node as never))this.losses.add("html-feature");
    switch(node.type){
      // Rich V6 notes: the container is written into the notes parts (`#noteBodies`).
      case notesKind:return "";
      case "breditor/html-block":this.losses.add("html-feature");return body();
      // V6 slice 19: a template slot is a block content control: the tag is the name (` required` appended for a
      // required slot; names hold no space) and the alias the label.
      case templateSlotKind:{
        const slot=slotOf(node as never);if(!slot){this.losses.add("unsupported-attribute");return body();}
        return this.#emit(`<w:sdt><w:sdtPr><w:alias w:val="${escAttr(slot.label)}"/><w:tag w:val="${escAttr(slot.name)}${slot.required?" required":""}"/></w:sdtPr><w:sdtContent>`)+body()+this.#emit("</w:sdtContent></w:sdt>");
      }
      case "breditor/paragraph":return this.#paragraph(node,undefined,this.inline(node.children),ctx);
      // V6 document title: Word's built-in Title style (and `dc:title`, see `exportDocx`).
      case "breditor/document-title":this.documentTitle??=node.children.map(run=>isRecord(run)&&run["kind"]==="text"?String(run["text"]):"").join("");return this.#paragraph(node,"Title",this.inline(node.children),ctx);
      case "breditor/heading":{
        const level=prop(node,"level");if(!intIn(level,1,6)){this.losses.add("unsupported-attribute");return this.#paragraph(node,undefined,this.inline(node.children),ctx);}
        // A heading inside a rich note body is not listed by contents.
        const ordinal=this.#headings++,bookmark=this.#part!=="document"?undefined:(this.options.contents??this.blockContents)?.admit(node,level,ordinal,()=>this.losses.add("contents-entry"));
        return this.#paragraph(node,`Heading${level}`,this.#headingTarget(node,this.inline(node.children)),ctx,bookmark);
      }
      case "breditor/blockquote":{
        const listQuote=ctx.quote===0&&ctx.item?.num===null&&ctx.listLevel>=0&&ctx.listLevel<=maxWordListLevel&&node.children.every(child=>
          isRecord(child)&&child["kind"]==="element"&&child["type"]==="breditor/paragraph");
        return body({...ctx,quote:ctx.quote+1,listQuoteLevel:listQuote?ctx.listLevel:undefined,legal:undefined});
      }
      case "breditor/details":{
        // Collapsible sections flatten: summary as a bold paragraph, body as ordinary flow.
        this.losses.add("block-structure");return body();
      }
      case "breditor/details-summary":return this.#paragraph(node,"BreditorSectionSummary",this.inline(node.children),ctx);
      case "breditor/code-block":{
        if(prop(node,"language")!==undefined)this.losses.add("unsupported-attribute");
        for(const child of node.children){const c=checkNode(child);this.#visit();if(c.kind!=="text"||c.formats.length)this.losses.add("unsupported-style");}
        return this.#paragraph(node,"BreditorCodeBlock",`<w:r>${this.#runContent(textOf(node))}</w:r>`,ctx);
      }
      case "breditor/horizontal-rule":return this.#paragraph(undefined,"BreditorHorizontalRule","",ctx);
      // Rich V6 block HTML comment: no Word construct holds it.
      case "breditor/html-comment":this.losses.add("html-comment");return "";
      // V6 slice 12: Word has no embed: math/Mermaid source as code, media as its title and address.
      case "breditor/embed":{this.losses.add("unsupported-element");const fallback=embedFallbackText(node.properties);
        return this.#paragraph(node,fallback.code?"BreditorCodeBlock":undefined,fallback.text?`<w:r>${this.#runContent(fallback.text)}</w:r>`:"",ctx);}
      // V6 slice 15: Word has no custom block: its fallback text as a paragraph.
      case "breditor/custom-block":{this.losses.add("unsupported-element");const fallback=prop(node,"custom-fallback");
        return this.#paragraph(node,undefined,typeof fallback==="string"&&fallback?`<w:r>${this.#runContent(fallback)}</w:r>`:"",ctx);}
      // V6 slice 21: Word gets no drawing: the title as a caption, then the object texts as a list.
      case "breditor/whiteboard":{this.losses.add("whiteboard-drawing");const fallback=whiteboardFallback(node);
        const hook=this.options.whiteboardImage;let bytes:Uint8Array|undefined;
        if(hook){try{bytes=hook(fallback.svg);}catch{fail("asset-policy");}}
        return (bytes!==undefined?this.#image(fallback.picture as JsonElement,ctx,depth,()=>bytes):"")+this.#paragraph(fallback.caption as JsonElement,"Caption",this.inline(fallback.caption.children as JsonNode[]),ctx)+(fallback.list?this.blocks([fallback.list as JsonElement],ctx,depth+1):"");}
      case "breditor/page-break":return this.#flushMarker(ctx)+this.#emit('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
      // V6 contents block: a `TOC` field at its position, resolved after every heading is collected.
      case "breditor/table-of-contents":{const max=prop(node,"max-level");return this.#flushMarker(ctx)+this.#emit(`\u0001TOC${intIn(max,1,6)?max:6}\u0001`);}
      case "breditor/bullet-list":case "breditor/ordered-list":case "breditor/task-list":return this.#flushMarker(ctx)+this.#list(node,ctx,depth);
      case "breditor/image":return this.#image(node,ctx,depth);
      case "breditor/table":return this.#flushMarker(ctx)+this.#table(node,ctx,depth);
      default:{
        this.losses.add("unsupported-element");
        if(node.children.length&&node.children.every(c=>isRecord(c)&&c["kind"]==="text"))return this.#paragraph(node,undefined,this.inline(node.children),ctx);
        return body();
      }
    }
  }
  #list(node:JsonElement,ctx:Ctx,depth:number):string {
    const listLevel=ctx.listLevel+1,level=Math.min(listLevel,maxWordListLevel);
    if(level<listLevel)this.losses.add("list-numbering");
    let numId:number|null=null,open:number|null=null,done:number|null=null;
    let reverseStart:number|undefined,listKind:AbstractKind|undefined,chain:{numId:number}|undefined;
    if(node.type==="breditor/ordered-list"){
      let start=prop(node,"start"),style=prop(node,"list-style");const reversed=prop(node,"list-reversed");
      if(start===undefined)start=1;
      if(typeof start!=="number"||!Number.isSafeInteger(start)||start<0){this.losses.add("unsupported-attribute");start=1;}
      if((start as number)>2147483647){this.losses.add("list-numbering");start=2147483647;}
      if(style!==undefined&&!intIn(style,1,6)){this.losses.add("unsupported-attribute");style=undefined;}
      // Rich V6 `decimal-leading-zero` is Word's native `decimalZero`.
      const kind=(["decimal","lowerLetter","upperLetter","lowerRoman","upperRoman","decimalZero"] as const)[((style as number|undefined)??1)-1]!;
      listKind=kind;
      if(reversed===true){
        this.losses.add("list-numbering");
        // Word increments list instances. A separate restart per item keeps the visible ordinals.
        if(kind==="decimal"&&(start as number)>=node.children.length-1)reverseStart=start as number;
      }else if(reversed!==undefined)this.losses.add("unsupported-attribute");
      const legal=prop(node,"list-legal");
      if(legal!==undefined&&legal!==true)this.losses.add("unsupported-attribute");
      if(ctx.legal!==undefined||legal===true){
        // Rich V6 legal numbering: every ordered list of the chain shares one Word instance so `%1.%2.` reads
        // the parent counters. Decimal only (other styles, reversal and a nested start other than 1 are approximated).
        if(style!==undefined&&style!==1||reversed===true)this.losses.add("list-numbering");
        if(ctx.legal!==undefined){
          if(start!==1)this.losses.add("list-numbering");
          numId=ctx.legal.numId;
        }else numId=this.#num("legal",level,start as number,level);
        chain={numId};reverseStart=undefined;
      }else if(reverseStart===undefined)numId=this.#num(kind,level,start as number);
    }else if(node.type==="breditor/bullet-list"){
      // A rich V6 stored marker: choose the cycle offset whose glyph at this level is that marker.
      const stored=prop(node,"bullet-style");
      if(stored!==undefined&&!intIn(stored,1,3))this.losses.add("unsupported-attribute");
      const offset=intIn(stored,1,3)?(((stored as number)-1-level)%bulletMarkers.length+bulletMarkers.length)%bulletMarkers.length:ctx.bulletOffset;
      numId=this.#num("bullet",level,null,offset);
    }
    let out="";
    for(const [index,raw] of node.children.entries()){
      const item=checkNode(raw);this.#visit();
      if(item.kind!=="element"||!["breditor/list-item","breditor/task-item"].includes(item.type)){
        this.losses.add("unsupported-element");out+=this.blocks([item],{...ctx,listLevel,item:null},depth+1);continue;
      }
      // A rich V6 explicit item ordinal restarts Word's count with a new instance of the same abstract list
      // (the following items continue from it), so the visible ordinals stay exact.
      const ordinal=node.type==="breditor/ordered-list"&&item.type==="breditor/list-item"?prop(item,"list-item-value"):undefined;
      if(ordinal!==undefined){
        if(!intIn(ordinal,1,2147483647))this.losses.add("unsupported-attribute");
        else if(reverseStart===undefined&&listKind!==undefined&&chain===undefined)numId=this.#num(listKind,level,ordinal as number);
        else this.losses.add("list-numbering");
      }
      let id=reverseStart===undefined?numId:this.#num("decimal",level,reverseStart-index);
      if(item.type==="breditor/task-item"||node.type==="breditor/task-list"){
        const checked=prop(item,"checked")===true;
        // The checkbox becomes a static ☐/☒ list marker (not an interactive content control).
        this.losses.add("style-approximation");
        if(checked)id=done??=this.#num("taskDone",level,null);else id=open??=this.#num("taskOpen",level,null);
      }
      const itemCtx:Ctx={...ctx,listLevel,item:{num:{numId:id!,level}},legal:chain};
      // A rich V6 skip item writes no paragraph of its own, so the deeper item's `w:ilvl` jumps.
      // Word does not count the missing paragraph: later ordinals of an ordered list shift.
      if(isSkipItem(item)){
        if(node.type==="breditor/ordered-list"&&index<node.children.length-1)this.losses.add("list-numbering");
        out+=this.blocks(item.children,{...itemCtx,item:null},depth+2);continue;
      }
      out+=this.blocks(item.children,itemCtx,depth+2)+this.#flushMarker(itemCtx);
    }
    return out;
  }
  #image(node:JsonElement,ctx:Ctx,depth:number,load?:()=>unknown):string {
    const asset=prop(node,"asset-id"),generation=prop(node,"asset-generation"),alt=prop(node,"alt-text")??"",decorative=prop(node,"decorative")===true;
    // V6 slice 6b: a reference image has no packaged bytes; it keeps its alternative text.
    const reference=typeof prop(node,"image-src")==="string";if(reference)this.losses.add("image-reference");
    if(!reference&&(typeof asset!=="string"||typeof generation!=="string")||typeof alt!=="string")fail("invalid-source");
    const href=prop(node,"image-href"),newWindow=prop(node,"image-link-new-window")===true&&typeof href==="string"&&/^https?:/i.test(href);
    let link:string|null=null;
    if(href!==undefined){if(isEmittableImageLinkHrefFor(href,FILE_LINK_POLICY))link=href;else this.losses.add("unsafe-link");}
    const media=reference?undefined:this.#media({asset:asset as string,generation:generation as string},load);
    let content:string;
    if(media){
      let width=prop(node,"width"),height=prop(node,"height");
      if(!(intIn(width,1,4096)&&intIn(height,1,4096))){width=media.image.width;height=media.image.height;}
      const max=Math.floor(this.options.contentWidthTwips/twipsPerPixel);let w=width as number,h=height as number;
      if(w>max){h=Math.max(1,Math.round(h*max/w));w=max;}
      const cx=w*emuPerPixel,cy=h*emuPerPixel,id=++this.#drawings,descr=decorative?"":this.#attr(alt);
      const ext=decorative?'<a:extLst><a:ext uri="{C183D7F6-B498-43B3-948B-1728B52AA6E4}"><adec:decorative xmlns:adec="http://schemas.microsoft.com/office/drawing/2017/decorative" val="1"/></a:ext></a:extLst>':"";
      // V6 slice 6: a wrapped image floats at the left (start) or right (end) margin of its column with square wrapping.
      const layout=prop(node,"image-layout"),side=layout===2?"left":layout===3?"right":undefined;
      const open=side?`<wp:anchor distT="0" distB="0" distL="114300" distR="114300" simplePos="0" relativeHeight="${id}" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:align>${side}</wp:align></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapSquare wrapText="bothSides"/>`:`<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>`;
      const drawing=`<w:r><w:drawing>${open}<wp:docPr id="${id}" name="Picture ${id}" descr="${descr}">${ext}</wp:docPr><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="${media.name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${media.relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>${side?"</wp:anchor>":"</wp:inline>"}</w:drawing></w:r>`;
      content=link?`<w:hyperlink r:id="${this.#linkRel(link)}"${newWindow?' w:tgtFrame="_blank"':""} w:history="1">${drawing}</w:hyperlink>`:drawing;
    }else{
      // Missing or unsupported bytes: keep the alternative text (as the link text when linked).
      const runs=alt?`<w:r>${link?'<w:rPr><w:rStyle w:val="Hyperlink"/></w:rPr>':""}${this.#runContent(alt)}</w:r>`:"";
      content=link&&runs?`<w:hyperlink r:id="${this.#linkRel(link)}"${newWindow?' w:tgtFrame="_blank"':""} w:history="1">${runs}</w:hyperlink>`:runs;
    }
    // A captioned image keeps its (possibly empty) paragraph, so its Caption paragraph never directly
    // follows a preceding table, where import would read it as that table's caption.
    let out=media||content||ctx.item?.num||node.children.length?this.#paragraph(undefined,undefined,content,ctx):"";
    for(const [index,raw] of node.children.entries()){
      const child=checkNode(raw);this.#visit();
      out+=child.kind==="element"&&child.type==="breditor/paragraph"?this.#paragraph(child,"Caption",index===0?this.#captionNumber(node)+this.#captionTarget(node,child,this.inline(child.children)):this.inline(child.children),ctx):this.blocks([child],ctx,depth+1);
    }
    return out;
  }
  #media(binding:DocxImageBinding,load:()=>unknown=()=>this.options.image?.(Object.freeze({...binding}))):Media|null {
    const key=`${binding.asset}\u0000${binding.generation}`,known=this.#images.get(key);if(known!==undefined){if(!known)this.losses.add("image-reference");return known&&{...known,relId:this.#mediaRel(known.name)};}
    let bytes:unknown;try{bytes=load();}catch{fail("asset-policy");}
    if(bytes===undefined){this.#images.set(key,null);this.losses.add("image-reference");return null;}
    if(!(bytes instanceof Uint8Array))fail("asset-policy");
    if(bytes.length>docxLimits.imageBytes)fail("resource-limit");
    // Every pasted placement carries its own asset generation, so one picture placed twice arrives as
    // two bindings with identical bytes: they share one media part (content-addressed by the bytes).
    const same=this.#mediaByContent.find(bytes);
    if(same){const media={relId:this.#mediaRel(same.name),name:same.name,image:same.image};this.#images.set(key,media);return media;}
    if((this.#imageBytes+=bytes.length)>docxLimits.totalImageBytes||this.media.length>=docxLimits.images)fail("resource-limit");
    const image=sniffImage(bytes);
    if(!image){this.#images.set(key,null);this.losses.add("image-format");return null;}
    const name=`image${this.media.length+1}.${image.extension}`,part={name,data:new Uint8Array(bytes),image};
    this.media.push(this.#mediaByContent.add(part));
    const media={relId:this.#mediaRel(name),name,image};this.#images.set(key,media);return media;
  }
  #table(node:JsonElement,ctx:Ctx,depth:number):string {
    const elements=node.children.map(checkNode);elements.forEach(()=>this.#visit());
    if(elements.some(e=>e.kind!=="element"))fail("invalid-source");
    const els=elements as JsonElement[],last=els.at(-1),caption=last?.type==="breditor/paragraph"?last:undefined,rows=caption?els.slice(0,-1):els;
    const columnsRaw=prop(node,"columns"),mergesRaw=prop(node,"merges")??[];
    if(!Array.isArray(columnsRaw)||!Array.isArray(mergesRaw))fail("invalid-source");
    const columns=columnsRaw.map((c:unknown)=>{
      if(!isRecord(c)||typeof c["id"]!=="string")fail("invalid-source");
      let width=c["width"];if(!intIn(width,32,4096)){this.losses.add("table-geometry");width=typeof width==="number"&&Number.isFinite(width)?Math.min(4096,Math.max(32,Math.round(width))):120;}
      return{id:c["id"],width:width as number};
    });
    if(rows.length>docxLimits.rows||columns.length>docxLimits.columns||rows.length*columns.length>docxLimits.cells)fail("resource-limit");
    const visible=rows.length>0&&columns.length>0;
    const storedSide=prop(node,"caption-side"),side=storedSide===1||storedSide===2?storedSide:undefined;
    const explicitSide=visible&&caption?side:undefined;
    this.explicitTableCaption ||= explicitSide!==undefined;
    if(storedSide!==undefined&&explicitSide===undefined)this.losses.add("unsupported-attribute");
    const captionXml=caption?this.#paragraph(caption,explicitSide===undefined?"Caption":docxTableCaptionStyles[explicitSide],this.#captionNumber(node)+(visible?this.#captionTarget(node,caption,this.inline(caption.children)):this.inline(caption.children)),{...rootCtx,quote:ctx.quote,listLevel:ctx.listLevel}):"";
    if(!visible){this.losses.add("table-geometry");return captionXml;}
    if(rows.some(r=>r.type!=="breditor/table-row"))fail("invalid-source");
    const rowIds=rows.map(r=>{const id=prop(r,"row-id");if(typeof id!=="string")fail("invalid-source");return id;}),columnIds=columns.map(c=>c.id);
    const cells=rows.map(row=>columnIds.map(column=>{
      const cell=row.children.map(checkNode).find((n):n is JsonElement=>n.kind==="element"&&n.type==="breditor/table-cell"&&prop(n,"column-id")===column);
      return cell??fail("invalid-source");
    }));
    for(const row of rows)if(row.children.length!==columnIds.length)fail("invalid-source");
    const occupied=new Map<string,{r:number;c:number;rs:number;cs:number}>();
    for(const m of mergesRaw as unknown[]){
      if(!isRecord(m))fail("invalid-source");
      const r=rowIds.indexOf(String(m["first-row"])),er=rowIds.indexOf(String(m["last-row"])),c=columnIds.indexOf(String(m["first-column"])),ec=columnIds.indexOf(String(m["last-column"]));
      if(r<0||c<0||er<r||ec<c)fail("invalid-source");
      const bounds={r,c,rs:er-r+1,cs:ec-c+1};
      for(let y=r;y<=er;y++)for(let x=c;x<=ec;x++){if(occupied.has(`${y}:${x}`))fail("invalid-source");occupied.set(`${y}:${x}`,bounds);}
    }
    const layout=prop(node,"table-role")===layoutTableRole;
    this.layoutTable ||= layout;
    const header=(cell:JsonElement)=>!layout&&prop(cell,"header")===true;
    let headerRows=0;while(headerRows<rows.length&&cells[headerRows]!.every(header))headerRows++;
    // Cell numbering starts at Word level zero. Its bullets continue the containing list's cycle.
    const cellCtx:Ctx={...rootCtx,bulletOffset:(ctx.bulletOffset+ctx.listLevel+1)%bulletMarkers.length};
    const empty=(cell:JsonElement)=>cell.children.every(c=>isRecord(c)&&c["kind"]==="element"&&c["type"]==="breditor/paragraph"&&textOf(c as unknown as JsonElement)==="");
    const finish=(xml:string)=>xml.endsWith("</w:p>")?xml:`${xml}<w:p/>`;
    const span=(c:number,cs:number)=>columns.slice(c,c+cs).reduce((s,col)=>s+col.width*twipsPerPixel,0);
    // V6 slice 4: a stored fill replaces the header shade; padding and vertical alignment follow in schema order.
    const tcPr=(c:number,cs:number,vMerge:""|"restart"|"continue",shade:boolean,cell?:JsonElement)=>{const look=cell?docxCellPresentation(cell as unknown as import("../wire.js").Element):{};return `<w:tcPr><w:tcW w:w="${span(c,cs)}" w:type="dxa"/>${cs>1?`<w:gridSpan w:val="${cs}"/>`:""}${vMerge==="restart"?'<w:vMerge w:val="restart"/>':vMerge==="continue"?"<w:vMerge/>":""}${look.shd??(shade?'<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>':"")}${look.tcMar??""}${look.vAlign??""}</w:tcPr>`;};
    let body="";
    for(let r=0;r<rows.length;r++){
      let tr=r<headerRows?"<w:trPr><w:tblHeader/></w:trPr>":"";
      for(let c=0;c<columns.length;c++){
        const m=occupied.get(`${r}:${c}`);
        if(m&&m.c!==c)continue;
        if(m&&m.r!==r){tr+=`<w:tc>${tcPr(c,m.cs,"continue",false,cells[m.r]![m.c])}<w:p/></w:tc>`;continue;}
        const cell=cells[r]![c]!,isHeader=header(cell);
        if(isHeader&&r>=headerRows)this.losses.add("style-approximation");
        let content=this.blocks(cell.children,cellCtx,depth+3);
        if(m){
          // Covered source cells keep independent content natively; DOCX has one body per merged cell.
          for(let y=m.r;y<m.r+m.rs;y++)for(let x=m.c;x<m.c+m.cs;x++){
            if(y===r&&x===c)continue;const covered=cells[y]![x]!;
            if(!empty(covered)){this.losses.add("table-geometry");content+=this.blocks(covered.children,cellCtx,depth+3);}
          }
        }
        tr+=`<w:tc>${tcPr(c,m?.cs??1,m&&m.rs>1?"restart":"",isHeader,cell)}${finish(content)}</w:tc>`;
      }
      body+=`<w:tr>${tr}</w:tr>`;
    }
    const indent=720*(Math.min(ctx.listLevel,maxWordListLevel)+1)+720*ctx.quote,width=columns.reduce((s,c)=>s+c.width*twipsPerPixel,0);
    const look=docxTablePresentation(node as unknown as import("../wire.js").Element);
    const border=look.border??((side:string)=>`<w:${side} w:val="single" w:sz="4" w:space="0" w:color="auto"/>`);
    const tableStyle=layout?`<w:tblStyle w:val="${docxLayoutTableStyle}"/>`:"";
    const tblPr=`<w:tblPr>${tableStyle}${look.full?'<w:tblW w:w="5000" w:type="pct"/>':`<w:tblW w:w="${width}" w:type="dxa"/>`}${indent?`<w:tblInd w:w="${indent}" w:type="dxa"/>`:""}<w:tblBorders>${["top","left","bottom","right","insideH","insideV"].map(border).join("")}</w:tblBorders>${look.shd??""}<w:tblLayout w:type="fixed"/><w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr>`;
    const grid=`<w:tblGrid>${columns.map(c=>`<w:gridCol w:w="${c.width*twipsPerPixel}"/>`).join("")}</w:tblGrid>`;
    const tableXml=this.#emit(`<w:tbl>${tblPr}${grid}${body}</w:tbl>`);
    return explicitSide===2?tableXml+captionXml:captionXml+tableXml;
  }
  /** Body XML; a trailing table (or V6 slot content control) gets the empty paragraph Word itself would add. */
  /** Rich V6: the collector a contents block lists, when the document has one (shares an opt-in one). */
  get blockContents():ContentsCollector|undefined{return this.options.blockContents;}
  body(root:JsonElement):string {
    const raw=this.#rootBlocks(root),xml=this.#contentsBlocks(raw),body=xml.endsWith("</w:p>")?xml:`${xml}<w:p/>`;
    return this.#withContents(body);
  }
  /**
   * Whole root set: each root's blocks in order inside a hidden `_BreditorRoot<n>` bookmark, optionally separated by
   * page breaks. Internal links resolve within their own root; a bookmark name an earlier root already wrote is
   * dropped (`unsupported-attribute`), so the package never repeats a name. Contents list the headings of every root.
   */
  rootSetBody(roots:readonly JsonElement[],pageBreaks:boolean):string {
    const parts=roots.map((root,index)=>{
      this.#bookmarks=new Set();
      const raw=this.#rootBlocks(root),closed=raw.endsWith("</w:p>")||/\u0001TOC[1-6]\u0001$/u.test(raw)?raw:`${raw}<w:p/>`;
      const id=this.#bookmarkId++,start=`<w:bookmarkStart w:id="${id}" w:name="_BreditorRoot${index+1}"/>`,end=`<w:bookmarkEnd w:id="${id}"/>`;
      return this.#emit(`${index>0&&pageBreaks?'<w:p><w:r><w:br w:type="page"/></w:r></w:p>':""}${start}`)+closed+this.#emit(end);
    });
    const xml=this.#contentsBlocks(parts.join(""));
    // Word wants the body's last block before sectPr to be a paragraph.
    return this.#withContents(/<\/w:p>(<w:bookmarkEnd w:id="\d+"\/>)$/.test(xml)?xml:`${xml}<w:p/>`);
  }
  #headingTarget(node:JsonElement,content:string):string {
    const graph=this.#headingReferences,block=prop(node,"block-id");
    if(!graph||!validHeadingId(block)||graph.headings.get(block)?.node!==node)return content;
    return this.#textTarget(`heading:${block}`,node,content);
  }
  /** A table's caption paragraph, or an image's first one, is the range a `caption:` field names. */
  #captionTarget(owner:JsonElement,caption:JsonElement,content:string):string {
    const block=prop(owner,"block-id");
    return validHeadingId(block)?this.#textTarget(`caption:${block}`,caption,content):content;
  }
  /** A numbered caption starts with a placeholder; `#finishHeadingFields` writes "Table 1: " around a `SEQ` field
   * there when Word would count every caption of the label to its Breditor ordinal. */
  #captionNumber(owner:JsonElement):string {
    const graph=this.#headingReferences,entry=graph?.sequences.captions.get(owner as WireElement);
    if(!graph||!entry||!graph.sequences.numbered.has(entry.label))return "";
    const index=graph.seqs.length;graph.seqs.push({...entry,owner});
    return captionSequenceMarker(index);
  }
  #textTarget(key:string,node:JsonElement,content:string):string {
    const text=headingLabel(node as WireElement);
    // Word's REF should reproduce the native live label if updated. A range that contains
    // another field or Word control, or whose text the native label changes, is plain fallback.
    const safe=node.children.every(child=>child.kind==="text")&&textOf(node)===text&&text.replace(invalidXml,"")===text&&!headingFieldMarkup.test(content);
    return this.#markTarget(key,text,safe,content);
  }
  /** Mark the first range of a target the document's fields name; `#finishHeadingFields` bookmarks it when used. */
  #markTarget(key:string,text:string,safe:boolean,content:string):string {
    const graph=this.#headingReferences;
    if(!graph?.wanted.has(key)||graph.targets.has(key))return content;
    const index=graph.targets.size;graph.targets.set(key,{index,text,safe});
    return `<!--BreditorXrefstart${index}-->${content}<!--BreditorXrefend${index}-->`;
  }

  #finishHeadingFields(xml:string,firstFootnote:number,firstEndnote:number):string {
    const graph=this.#headingReferences;
    if(!graph)return xml;
    const aliases=new Map<number,{name:string;id:number}>(),seqAliases=new Map<number,{name:string;id:number}>();
    const counted=countedSequences(xml,graph.seqs,graph.sequences.totals);
    const fields=graph.fields.map(({reference,pieces})=>{
      const target=graph.targets.get(storedTarget(reference)),heading=reference.kind==="heading"?graph.headings.get(reference.id):undefined;
      // A text or number REF needs a range whose text Word can reproduce; page, relative and note fields only a place.
      const usable=reference.kind==="bookmark"
        ?this.#writtenBookmarks.has(reference.id)&&wordFieldBookmark.test(reference.id)
        :target!==undefined&&(target.safe||reference.display>2||reference.kind==="note");
      let name:string|undefined;
      if(reference.kind==="caption"&&reference.display===2){
        // A caption's number names a private bookmark around exactly its counted `SEQ` field.
        const owner=graph.sequences.owners.get(reference.id),index=graph.seqs.findIndex(seq=>seq.owner===owner);
        if(index>=0&&counted.has(graph.seqs[index]!.label)){
          let alias=seqAliases.get(index);
          if(!alias){const id=this.#bookmarkId++;alias={name:`_BreditorXref${id+1}`,id};seqAliases.set(index,alias);}
          name=alias.name;
        }
      }else if(usable&&(wordFieldInstruction(reference,"")!==undefined||reference.kind==="bookmark"&&reference.display===2)||heading&&target!==undefined&&reference.display===2){
        if(reference.kind==="bookmark")name=reference.id;
        else if(target){
          let alias=aliases.get(target.index);
          if(!alias){const id=this.#bookmarkId++;alias={name:`_BreditorXref${id+1}`,id};aliases.set(target.index,alias);}
          name=alias.name;
        }
      }
      const instruction=name===undefined?undefined:wordFieldInstruction(reference,name);
      const content=heading&&target&&reference.display<=2&&(instruction!==undefined||reference.display===2)
        ?piecesForHeadingLink(pieces,reference,{text:target!.text,ordinal:heading.ordinal},this.#headingLosses)
        :withoutHeadingLinks(pieces,this.#headingLosses);
      const runs=content.map(piece=>`<w:r>${this.#rPr(piece.formats,false)}${this.#runContent(piece.text)}</w:r>`).join("");
      if(instruction===undefined){
        this.losses.add("removed-content");
        // A heading or bookmark number is Breditor's ordinal as static text, linked to its target where it has a bookmark.
        return this.#emit(name!==undefined&&reference.display===2&&reference.kind!=="caption"?`<w:hyperlink w:anchor="${name}" w:history="1">${runs}</w:hyperlink>`:runs);
      }
      // Word recomputes every field from its bookmark when updated. A heading text result is the live label;
      // page and relative results keep the stored cached value.
      return this.#emit(`<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${instruction} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${runs}<w:r><w:fldChar w:fldCharType="end"/></w:r>`);
    });
    const resolve=(markup:string):string=>markup.replace(headingFieldMarker,(_,kind:string,index:string)=>{
      if(kind==="field")return fields[Number(index)]!;
      if(kind==="seq")return this.#sequenceField(graph.seqs[Number(index)]!,counted,seqAliases.get(Number(index)));
      const alias=aliases.get(Number(index));if(!alias)return "";
      return this.#emit(kind==="start"?`<w:bookmarkStart w:id="${alias.id}" w:name="${alias.name}"/>`:`<w:bookmarkEnd w:id="${alias.id}"/>`);
    });
    // A DOCX note exists only if the body writer emitted its reference. Resolve after that
    // inventory and all emitted heading paragraphs are known, before exposing any XML part.
    for(const notes of [this.footnotes.slice(firstFootnote),this.endnotes.slice(firstEndnote)]){
      for(const note of notes)if("note" in note&&note.xml!==undefined)note.xml=resolve(note.xml);
    }
    const out=resolve(xml);
    for(const label of counted)this.#sequenceLabels.add(label);
    return out;
  }
  /** "Table " and a `SEQ Table \* ARABIC` field whose cached result is the ordinal, then ": ". In a root set Word
   * counts across roots, so a later root's first caption of a label restarts the sequence (`\r 1`). */
  #sequenceField(seq:{readonly label:CaptionLabel;readonly ordinal:number},counted:ReadonlySet<CaptionLabel>,alias:{name:string;id:number}|undefined):string {
    if(!counted.has(seq.label))return "";
    const reset=seq.ordinal===1&&this.#sequenceLabels.has(seq.label)?" \\r 1":"";
    return this.#emit(`<w:r>${this.#runContent(`${seq.label} `)}</w:r>${alias?`<w:bookmarkStart w:id="${alias.id}" w:name="${alias.name}"/>`:""}<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> SEQ ${seq.label} \\* ARABIC${reset} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r>${this.#runContent(String(seq.ordinal))}</w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>${alias?`<w:bookmarkEnd w:id="${alias.id}"/>`:""}<w:r>${this.#runContent(": ")}</w:r>`);
  }

  #rootBlocks(root:JsonElement):string {
    const headings=new Map<string,DocxHeading|null>(),wanted=new Set<string>();let ordinal=0,hasFields=false;
    const collect=(node:JsonNode,depth:number):void=>{
      if(depth>docxLimits.depth)return;
      if(node.kind!=="element"){
        const anchor=anchorNameOf(node.formats);if(anchor!==undefined)this.#bookmarks.add(anchor);
        for(const format of node.formats){
          if(!isHeadingReference(format))continue;
          hasFields=true;const reference=crossReferenceOf(format);if(reference)wanted.add(storedTarget(reference));
        }
        return;
      }
      const name=node.properties[bookmarkProperty];if(isBookmarkName(name))this.#bookmarks.add(name);
      if(node.type==="breditor/heading"){
        ordinal++;const block=prop(node,"block-id");
        if(validHeadingId(block))headings.set(block,headings.has(block)?null:{node,ordinal});
      }
      for(const child of node.children)collect(child,depth+1);
    };
    collect(root,0);
    const firstFootnote=this.footnotes.length,firstEndnote=this.endnotes.length;
    // Rich note bodies and heading identities both belong to this root.
    this.#root=root.children;this.#richNotes=RichNotes.of(root.children as never);
    this.#headingReferences=hasFields?{headings,wanted,targets:new Map(),fields:[],sequences:captionSequences(root as WireElement),seqs:[]}:undefined;
    try{const xml=this.blocks(root.children,rootCtx,1);this.#noteBodies();return this.#finishHeadingFields(xml,firstFootnote,firstEndnote);}
    finally{this.#headingReferences=undefined;this.#finishRichNotes();}
  }
  #contentsBlocks(raw:string):string{const contents=this.blockContents;return contents?raw.replace(/\u0001TOC([1-6])\u0001/gu,(_,level:string)=>contents.blockXml(Number(level))):raw;}
  // Placement "start": the contents precede the first body block.
  #withContents(body:string):string{return (this.options.contents?this.#emit(this.options.contents.xml()):"")+body;}
}

/** The runs opening a `MERGEFIELD` complex field up to its result (`undefined`: no field starts here). */
function mergeFieldBegin(name:string|undefined):string{
  return name===undefined?"":`<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> MERGEFIELD ${name} \\* MERGEFORMAT </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>`;
}
const mergeFieldEnd='<w:r><w:fldChar w:fldCharType="end"/></w:r>';
