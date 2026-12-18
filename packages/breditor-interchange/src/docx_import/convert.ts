import {layoutTableRole,tableNestingLimit} from "../layout_table.js";
import {fontNamePresets} from "../font_names.js";
import {admitValue,matchFont,type InterchangeValueKind,type InterchangeValuePolicy} from "../value_policy.js";
/**
 * WordprocessingML → native rich node records (the same neutral DTOs the HTML importer stages
 * for `admitClipboardRoot`). Pure and synchronous: image bindings are resolved before conversion,
 * identifiers come from the shared `Budget` in document order, and every source feature without
 * a native representation reports an aggregated loss code.
 */
import {Budget,fail,limits} from "../budget.js";
import {append,element,format,type Element,type Literal,type Node} from "../wire.js";
import {bulletMarker,bulletMarkerOfGlyph,bulletMarkers,isListContainer} from "../bullet_markers.js";
import {safeUrl,type LinkPolicyVersion} from "../safe_url.js";
import {canonicalLanguageTagV1,languageTagDirectionV1} from "../language_tag.js";
import {imageHrefProperty,imageLinkNewWindowProperty,isImageLinkHrefFor} from "../image_link_href.js";
import {bookmarkAnchorFormat,bookmarkAnchorLiteral,bookmarkAnchorNameProperty,bookmarkProperty,isBookmarkName} from "../bookmark.js";
import {isRubyAnnotation,rubyLiteral} from "../ruby.js";
import {noteReferenceFormat,noteReferenceLiteral,richNoteBody,richNotesContainer,type NoteKind} from "../notes.js";
import {lastGraphemeLength} from "../footnote.js";
import {firstGraphemeLength} from "../html_comment.js";
import {fieldLiteral,isFieldLabel,isFieldName,mergeFieldFormat,slotProperties,type SlotValue} from "../templates.js";
import {cachedRefText,captionSequenceLabel,DocxHeadingReferences,isRefInstruction,noteLayoutPrefix,privateXrefAlias,sequencePrefixLength,textRefBookmark,type WordReferenceField} from "./heading_references.js";
import type {CaptionLabel,CrossReferenceDisplay} from "../heading_cross_references.js";
import {NS,type Relationship} from "./package.js";
import {attr,child,children,elements,isEl,textOf,type XmlElement} from "./xml.js";
import {docxImportCell,docxImportTable,docxLayoutTableStyle} from "../table_presentation.js";
import {intAttr,onOff,wAttr,type ListLevel,type NumberingLevel,type Numbering,type Styles} from "./styles.js";

const W=NS.w;
/** Interchange/DOCX-export codes plus import-only codes for review state and page furniture. */
export type DocxImportLossCode="unsupported-element"|"unsupported-attribute"|"unsupported-style"|"style-approximation"|"unsafe-link"|"image-reference"|"image-format"|"image-alt"|"image-size"|"block-structure"|"table-geometry"|"list-numbering"|"removed-content"|"tracked-change"|"comment"|"note"|"field"|"page-layout"|"nested-table"|"table-cell-style";
export interface DocxImportLoss {readonly code:DocxImportLossCode;readonly count:number;readonly effect:"loss"}
/**
 * Rich V4 table cells have no vertical alignment or fill (docs/RICH_TABLES.md). Top alignment (Word's
 * default, how Breditor lays cells out), no fill, and the export's own light header shade on a cell that
 * imports as a header cell are not losses.
 */
function cellPresentationLost(tcPr:XmlElement|undefined,header:boolean):boolean {
  const vAlign=wAttr(child(tcPr,W,"vAlign"),"val"),fill=wAttr(child(tcPr,W,"shd"),"fill")?.toUpperCase();
  return vAlign!==undefined&&vAlign!=="top"||fill!==undefined&&fill!=="AUTO"&&!(header&&fill===breditorHeaderShade);
}
/** The fill `@breditor/interchange/docx` writes on header cells. */
const breditorHeaderShade="F2F2F2";
export class ImportLosses {
  #map=new Map<DocxImportLossCode,number>();
  add(code:DocxImportLossCode,count=1):void{this.#map.set(code,(this.#map.get(code)??0)+count);}
  has(code:DocxImportLossCode):boolean{return this.#map.has(code);}
  list():readonly DocxImportLoss[]{return Object.freeze([...this.#map].sort(([a],[b])=>a<b?-1:1).map(([code,count])=>Object.freeze({code,count,effect:"loss" as const})));}
}
export interface ImportCapabilities {readonly listNumbering:boolean;readonly listMarkers?:boolean;readonly textLanguage:boolean;/** Rich V6 image layout (`supportsImageLayout`). */readonly imageLayout?:boolean;/** Rich V6 explicit run direction (`supportsTextDirection`). */readonly textDirection?:boolean;/** Rich V6 contents block (`supportsTableOfContents`). */readonly tableOfContents?:boolean;readonly imageLinks:boolean;readonly tableCaptions:boolean;readonly pageBreaks:boolean;readonly bookmarks:boolean;readonly ruby:boolean;/** Rich V6 document title (`supportsDocumentTitle`). */readonly documentTitle?:boolean;/** Rich V6 skip-level list items (`supportsSkipItems`). */readonly skipItems?:boolean;/** Rich V6 inline bookmarks (`supportsInlineBookmarks`): a partial in-paragraph range imports as an anchor. */readonly inlineBookmarks?:boolean;/** Rich V6 table and cell presentation. */readonly tablePresentation?:boolean;/** Rich V6 footnotes and endnotes (`supportsNotes`). */readonly notes?:boolean;/** Rich V6 layout and nested tables (`supportsLayoutTables`). */readonly layoutTables?:boolean;/** Rich V6 slice 19 merge fields and template slots (`supportsTemplates`). */readonly templates?:boolean;/** Rich V6 text REF fields bound to whole heading bookmarks. */readonly crossReferences?:boolean;/** Rich V6 `targets-v1`: REF, PAGEREF and NOTEREF fields bound to headings, bookmarks, notes and captions. */readonly crossReferenceTargets?:boolean}

export type TrackedChangePolicy="accept"|"reject"|"refuse";
export interface ResolvedImage {readonly asset:string;readonly generation:string}
/**
 * LibreOffice writes a contact link's escaped UTF-8 query decoded, as an IRI (`mailto:a@b.example?subject=✓`).
 * The standard IRI-to-URI step (RFC 3987 §3.1) re-escapes non-ASCII characters of a `mailto:`/`sms:` query as
 * UTF-8 before the link policy decides; the address part is untouched, so a raw Unicode address is still refused.
 */
export function producerTarget(target:string):string {
  const query=target.indexOf("?");
  if(query<0||!/^(?:mailto|sms):/i.test(target))return target;
  // A lone surrogate cannot be encoded; the target is then left as it is, for the policy to refuse.
  try{return target.slice(0,query)+target.slice(query).replace(/[^\u0000-\u007f]/gu,ch=>encodeURIComponent(ch));}catch{return target;}
}
export interface ConvertOptions {
  readonly styles:Styles;readonly numbering:Numbering;
  /** Optional host font/size/color policy (docs/FONT_AND_COLOR_POLICY.md). */
  readonly valuePolicy?:InterchangeValuePolicy|undefined;
  readonly rels:ReadonlyMap<string,Relationship>;
  /** The owner's link URL policy: `safeLinkV2` (contact links) for a rich V5 owner, else `safeLinkV1`. */
  readonly linkPolicy?:LinkPolicyVersion;
  /** Internal part name of an image relationship id, if it resolves inside the archive. */
  readonly imagePart:(id:string)=>string|undefined;
  /** Host bindings by media part, or the loss code reported at each use when it was refused. */
  readonly images:ReadonlyMap<string,ResolvedImage|"image-format"|"image-reference">;
  readonly capabilities:ImportCapabilities;
  readonly trackedChanges:TrackedChangePolicy;
  /** Rich V6 notes (`supportsNotes`): the `w:footnote`/`w:endnote` bodies by Word id, with their parts' relationships.
   * Absent, every note reference reports `note`. */
  readonly notes?:DocxNoteParts|undefined;
}
/** One notes part: its notes by `w:id`, its relationships and its image part lookup. */
export interface DocxNotePart {readonly notes:ReadonlyMap<string,XmlElement>;readonly rels:ReadonlyMap<string,Relationship>;readonly imagePart:(id:string)=>string|undefined}
export interface DocxNoteParts {readonly footnotes?:DocxNotePart|undefined;readonly endnotes?:DocxNotePart|undefined}

// --- Run properties -------------------------------------------------------------------------
interface RunProps {
  bold?:boolean|undefined;italic?:boolean|undefined;underline?:string|undefined;strike?:boolean|undefined;dstrike?:boolean|undefined;vert?:string|undefined;
  color?:string|undefined;fill?:string|undefined;highlight?:string|undefined;size?:number|undefined;font?:string|undefined;lang?:string|undefined;rtl?:boolean|undefined;vanish?:boolean|undefined;code?:boolean|undefined;unsupported?:boolean|undefined;
}
const silentRun=new Set(["rStyle","bCs","iCs","szCs","noProof","kern","lang","webHidden","specVanish","rtl","cs","rPrChange","ins","del","moveFrom","moveTo","oMath"]);
function layer(base:RunProps,rPr:XmlElement|undefined):RunProps {
  if(!rPr)return base;const p={...base};
  for(const c of elements(rPr)){
    if(c.ns!==W)continue;
    switch(c.local){
      case "b":p.bold=onOff(c);break;
      case "i":p.italic=onOff(c);break;
      case "u":{const v=wAttr(c,"val")??"single";p.underline=v==="none"?undefined:v;break;}
      case "strike":p.strike=onOff(c);break;
      case "dstrike":p.dstrike=onOff(c);break;
      case "vertAlign":p.vert=wAttr(c,"val");break;
      case "color":{const v=wAttr(c,"val");p.color=v&&/^[0-9A-Fa-f]{6}$/.test(v)?v.toUpperCase():undefined;break;}
      case "shd":{const v=wAttr(c,"fill");p.fill=v&&/^[0-9A-Fa-f]{6}$/.test(v)?v.toUpperCase():undefined;break;}
      case "highlight":{const v=wAttr(c,"val");p.highlight=v==="none"?undefined:v;break;}
      case "sz":p.size=intAttr(c,"val");break;
      case "rFonts":{const f=wAttr(c,"ascii")??wAttr(c,"hAnsi");if(f!==undefined)p.font=f;break;}
      case "vanish":p.vanish=onOff(c);break;
      default:if(!silentRun.has(c.local))p.unsupported=true;
    }
    if(c.local==="lang"){const v=wAttr(c,"val");if(v!==undefined)p.lang=v;}
    if(c.local==="rtl")p.rtl=onOff(c);
  }
  return p;
}
const highlights:ReadonlyMap<string,number>=new Map([["yellow",0xffff00],["green",0x00ff00],["cyan",0x00ffff],["magenta",0xff00ff],["blue",0x0000ff],["red",0xff0000],["darkBlue",0x000080],["darkCyan",0x008080],["darkGreen",0x008000],["darkMagenta",0x800080],["darkRed",0x800000],["darkYellow",0x808000],["darkGray",0x808080],["lightGray",0xc0c0c0],["black",0x000000],["white",0xffffff]]);
/** Native font family codes: 1 system-ui, 2 sans-serif, 3 serif; `code` = inline code. */
const exactFonts:ReadonlyMap<string,number|"code">=new Map<string,number|"code">([["segoe ui",1],["arial",2],["times new roman",3],["courier new","code"]]);
const approximateFonts:ReadonlyMap<string,number|"code">=new Map<string,number|"code">(
  [...fontNamePresets].filter(([name])=>!exactFonts.has(name)).map(([name,preset])=>[name,preset===4?"code":preset]));
const codeCharacterStyles=new Set(["html code","source text","verbatim char","html typewriter","html keyboard","html sample","code","inline code"]);
const linkColors=new Set(["0563C1","0000FF","1155CC","0000EE","467886","954F72"]);

interface FieldFrame {
  instr:string;phase:"instr"|"result";kind:"toc"|"hyperlink"|"merge"|"other";link:Literal|null|undefined;
  /** V6 slice 19: a `MERGEFIELD` result's runs carry this marker (by identity) until the field ends. */
  merge?:Literal;
  reference?:{alias:string;display:CrossReferenceDisplay;field:WordReferenceField;scope:Piece[];start:number;nested:boolean};
  /** A `SEQ Table` or `SEQ Figure` result that may number a caption (decided when its paragraph ends). */
  sequence?:{label:CaptionLabel;scope:Piece[];start:number;nested:boolean};
}
/** The result pieces of a paragraph's one caption sequence field. */
interface SequenceResult {readonly label:CaptionLabel;readonly scope:Piece[];readonly start:number;readonly end:number}
type Piece={kind:"text";text:string;formats:Literal[]}|{kind:"image";node:Element}|{kind:"page-break"}|{kind:"rule"};
interface InlineState {readonly link:Literal|null|undefined;readonly paragraphRPr:readonly XmlElement[];readonly hyperlink:boolean}
interface ListInfo {readonly numId:number;readonly ilvl:number;readonly resolved:NumberingLevel}
interface Continuation {block:Element;left:number}
interface Item extends Continuation {
  list?:ListInfo|undefined;quote:boolean;caption:boolean;captionSide?:1|2;pageBreak:boolean;table:boolean;
  /** The Word list level this quote explicitly continues. */
  listQuoteLevel?:number|undefined;
  /** Paragraph-style code (HTML Preformatted and friends): adjacent ones merge into one code block. */
  mergeCode:boolean;
  /** Exact paragraph indents in a quote, measured after its own inset. */
  quoteContinuation?:readonly Continuation[]|undefined;
}
const nativeTextBlocks=new Set(["breditor/paragraph","breditor/heading","breditor/code-block"]);

export class DocxConverter {
  readonly losses=new ImportLosses();
  #fields:FieldFrame[]=[];#suppressed=false;#produced=false;
  #references:DocxHeadingReferences|undefined;
  /** The caption sequence field of the paragraph being read: its result pieces, or `null` when not exactly one. */
  #sequence:SequenceResult|null|undefined;
  #pendingBookmarks:string[]=[];
  /** Bookmark candidates per native text block, internal link literals by raw anchor. */
  #bookmarkBlocks:{block:Element;names:string[]}[]=[];
  /** V6 inline bookmarks: ranges open in the current paragraph (by `w:id`), closed ranges, and adopted anchors. */
  #openMarks=new Map<string,{name:string;start:number}>();#closedMarks:{name:string;start:number;end:number}[]=[];
  #inlineAnchors:{literal:Literal;raw:string}[]=[];#rubyDepth=0;#internalLinks:{literal:Literal;raw:string}[]=[];
  #comments=new Set<string>();#counters=new Map<string,(number|undefined)[]>();#restarted=new Set<string>();#nesting=0;
  /** Cell lists are built before their table is placed in the enclosing flow. */
  #cellBulletGlyphs=new WeakMap<Element,string>();
  #baseline:RunProps;#basePPr:ParagraphProps;#docLang:string|undefined;
  constructor(readonly b:Budget,readonly options:ConvertOptions){
    if(options.capabilities.crossReferences===true)this.#references=new DocxHeadingReferences();
    const s=options.styles,normal=s.defaultParagraph;
    let base=layer({},s.docRPr);for(const r of s.paragraphRPr(normal))base=layer(base,r);this.#baseline=base;
    this.#docLang=base.lang;
    let pp=paragraphLayer(emptyParagraph(),s.docPPr);for(const p of s.paragraphPPr(normal))pp=paragraphLayer(pp,p);this.#basePPr=paragraphIndent(pp);
  }

  // ---- body ----------------------------------------------------------------------------
  readonly #titleCandidates=new WeakSet<Element>();
  #titleParagraphs=0;
  body(body:XmlElement):Element[] {
    if(this.#references){
      this.#references.indexStory(body);
      for(const part of [this.options.notes?.footnotes,this.options.notes?.endnotes]){
        for(const note of part?.notes.values()??[])this.#references.indexStory(note,true);
      }
    }
    const items=this.#flow(elements(body),false);
    const out=this.#documentTitle(this.#build(items,true));
    const notes=this.#richNotes();
    this.#finishBookmarks();
    if(this.#comments.size)this.losses.add("comment",this.#comments.size);
    if(!out.length)out.push(element(this.b,"paragraph"));
    if(notes)out.push(notes);
    for(const node of out)this.#normalize(node,0);
    this.#references?.resolve(out,()=>this.losses.add("field"),{targets:this.options.capabilities.crossReferenceTargets===true,noteId:key=>this.#noteIds.get(key)});
    return out;
  }
  /**
   * Rich V6 owners (`supportsDocumentTitle`): a first body paragraph in Word's Title style is the
   * document title, as plain text (formats, line breaks or more than 1024 bytes report
   * `style-approximation`). Any other Title paragraph, later or nested, stays a level-1 heading
   * (`style-approximation`).
   */
  #documentTitle(out:Element[]):Element[] {
    if(!this.options.capabilities.documentTitle)return out;
    // Every Title paragraph that does not become the document title (later, or nested in a
    // table, list or quote) is an approximated level-1 heading.
    const first=out[0],leading=first!==undefined&&this.#titleCandidates.has(first);
    for(let i=leading?1:0;i<this.#titleParagraphs;i++)this.losses.add("style-approximation");
    if(!first||!leading)return out;
    let text="",lossy=Object.keys(first.properties).some(key=>key!=="breditor/block-id"&&key!=="breditor/level");
    for(const run of first.children){if(run.kind==="text"){text+=run.text;if(run.formats.length)lossy=true;}else lossy=true;}
    let plain=text.replace(/\r\n|[\n\r]/gu," ");if(plain!==text)lossy=true;
    while(new TextEncoder().encode(plain).length>1024){plain=Array.from(plain).slice(0,-1).join("");lossy=true;}
    if(lossy)this.losses.add("style-approximation");
    return [element(this.b,"document-title",plain?[{kind:"text",text:plain,formats:[]}]:[]),...(out.length>1?out.slice(1):[element(this.b,"paragraph")])];
  }
  // ---- Rich V6 footnotes and endnotes ---------------------------------------------------
  /** Referenced Word notes in first-reference order, by `kind:w:id`; the part being converted (relationships). */
  #noteIds=new Map<string,string>();#noteOrder:{kind:NoteKind;id:string;body:XmlElement;part:DocxNotePart}[]=[];
  #notePart:DocxNotePart|undefined;#pendingNote:(()=>Literal)|undefined;
  get #rels():ReadonlyMap<string,Relationship>{return this.#notePart?.rels??this.options.rels;}
  #imagePart(id:string):string|undefined{return this.#notePart?this.#notePart.imagePart(id):this.options.imagePart(id);}
  /** A `w:footnoteReference`/`w:endnoteReference`: the note's reference format on the grapheme before it (trailing
   * spaces skipped), or on the first grapheme after it when the paragraph has no text yet. */
  #noteReference(kind:NoteKind,c:XmlElement,out:Piece[]):void {
    const part=kind===1?this.options.notes?.footnotes:this.options.notes?.endnotes,wordId=wAttr(c,"id"),body=wordId===undefined?undefined:part?.notes.get(wordId);
    // A note inside a note body has no rich form either.
    if(!part||!body||this.#notePart){this.losses.add("note");return;}
    // The note takes its id when its reference is anchored, so an unanchored reference leaves no note behind.
    const literal=()=>{
      const key=`${kind}:${wordId}`;let id=this.#noteIds.get(key);
      if(id===undefined){id=`n${this.#noteOrder.length+1}`;this.#noteIds.set(key,id);this.#noteOrder.push({kind,id,body,part});}
      return noteReferenceLiteral(id,kind);
    };
    const last=out.at(-1),text=last?.kind==="text"?last.text.replace(/ +$/,""):"";
    if(last?.kind!=="text"||!text||text.endsWith("\n")){if(this.#pendingNote)this.losses.add("removed-content");this.#pendingNote=literal;return;}
    if(last.formats.some(f=>f.type===noteReferenceFormat)){this.losses.add("removed-content");return;}
    const length=lastGraphemeLength(text),tail=last.text.slice(text.length);
    last.text=text.slice(0,-length);if(!last.text)out.pop();
    out.push({kind:"text",text:text.slice(-length),formats:[...last.formats,literal()]});
    if(tail)out.push({kind:"text",text:tail,formats:[...last.formats]});
  }
  /** The trailing notes container: each referenced note's body as note flow, in first-reference order. */
  #richNotes():Element|undefined {
    if(!this.#noteOrder.length)return undefined;
    const notes=this.#noteOrder.map(({kind,id,body,part})=>{
      this.#notePart=part;
      try{
        const blocks=richNoteBody(this.b,this.#build(this.#flow(elements(body),false),false)),first=blocks[0];
        // The space Word writes after the note's own reference mark separates nothing.
        const lead=first?.type==="breditor/paragraph"?first.children[0]:undefined;
        if(lead?.kind==="text"){lead.text=lead.text.replace(/^[ \u00a0\t]+/u,"");if(!lead.text)first!.children.shift();}
        else if(this.#references&&first?.type==="breditor/heading"&&noteLayoutPrefix(body).length){
          const text=first.children[0];
          if(text?.kind==="text"&&text.text.startsWith(" ")){text.text=text.text.slice(1);if(!text.text)first.children.shift();}
        }
        return element(this.b,"note",blocks,{"breditor/note-id":id,"breditor/note-kind":kind});
      }finally{this.#notePart=undefined;}
    });
    return richNotesContainer(this.b,notes);
  }
  /** Report cell bullet losses after recovery of list ancestry, and merge equivalent text runs. */
  #normalize(node:Element,listDepth:number):void {
    const glyph=this.#cellBulletGlyphs.get(node);
    if(glyph!==undefined)this.#bulletGlyph(node,glyph,listDepth);
    const childListDepth=listDepth+(isListContainer(node.type)?1:0),merged:Node[]=[];
    for(const child of node.children){
      if(child.kind==="text"){
        child.formats=child.formats.filter(f=>f.type!=="breditor-inline/removed-link");
        if(!child.text)continue;
        const last=merged.at(-1);
        if(last?.kind==="text"&&JSON.stringify(last.formats)===JSON.stringify(child.formats)){last.text+=child.text;continue;}
      }else this.#normalize(child,childListDepth);
      merged.push(child);
    }
    node.children=merged;
    // A skip wrapper that later content reached (a second list, a continuation paragraph) is no longer
    // a skip item: it gets an empty head, as an older language's gap does.
    if(node.type==="breditor/list-item"){
      const first=merged[0],headed=first?.kind==="element"&&(first.type==="breditor/paragraph"||first.type==="breditor/heading");
      const skip=merged.length===1&&first?.kind==="element"&&(first.type==="breditor/bullet-list"||first.type==="breditor/ordered-list");
      if(!headed&&!skip){this.losses.add("block-structure");merged.unshift(element(this.b,"paragraph"));}
    }
  }
  /** Tables whose cells are being converted around the current flow (V6 slice 5 nesting bound). */
  #tableDepth=0;
  #flow(nodes:readonly XmlElement[],inTable:boolean):Item[] {
    const items:Item[]=[];
    for(const node of nodes){
      if(node.ns===W)switch(node.local){
        case "p":items.push(...this.#paragraph(node,inTable));continue;
        // V6 slice 5: a layout-tables owner keeps a table inside a table cell, one level deep.
        case "tbl":if(!inTable||this.options.capabilities.layoutTables===true&&this.#tableDepth<tableNestingLimit)items.push(this.#table(node));else items.push(...this.#flattenTable(node));continue;
        case "sdt":{const slot=this.#slot(node,inTable);if(slot)items.push(slot);else items.push(...this.#flow(elements(child(node,W,"sdtContent")),inTable));continue;}
        case "customXml":case "smartTag":items.push(...this.#flow(elements(node),inTable));continue;
        case "ins":case "moveTo":if(this.#tracked(true))items.push(...this.#flow(elements(node),inTable));continue;
        case "del":case "moveFrom":if(this.#tracked(false))items.push(...this.#flow(elements(node),inTable));continue;
        case "bookmarkStart":{const name=wAttr(node,"name");if(name!==undefined&&!this.#suppressed&&!privateXrefAlias(name))this.#pendingBookmarks.push(name);continue;}
        case "sectPr":this.#section(node,false);continue;
        case "bookmarkEnd":case "proofErr":case "permStart":case "permEnd":case "commentRangeEnd":case "moveFromRangeStart":case "moveFromRangeEnd":case "moveToRangeStart":case "moveToRangeEnd":
        case "customXmlInsRangeStart":case "customXmlInsRangeEnd":case "customXmlDelRangeStart":case "customXmlDelRangeEnd":case "tblPr":case "tblGrid":continue;
        case "commentRangeStart":{const id=wAttr(node,"id");if(id!==undefined)this.#comments.add(id);continue;}
      }
      if(isEl(node,NS.mc,"AlternateContent")){const fallback=child(node,NS.mc,"Fallback");if(fallback)items.push(...this.#flow(elements(fallback),inTable));else this.losses.add("unsupported-element");continue;}
      this.losses.add("unsupported-element");
    }
    return items;
  }
  /** Count one revision; `inserted` content is kept when accepting, deleted content when rejecting. */
  #tracked(inserted:boolean):boolean {
    if(this.options.trackedChanges==="refuse")fail("unsupported-content");
    this.losses.add("tracked-change");return inserted===(this.options.trackedChanges==="accept");
  }
  #section(sectPr:XmlElement,inParagraph:boolean):void {
    if(inParagraph)this.losses.add("page-layout");
    const furniture=children(sectPr,W,"headerReference").length+children(sectPr,W,"footerReference").length;
    if(furniture)this.losses.add("page-layout",furniture);
    const cols=intAttr(child(sectPr,W,"cols"),"num");if(cols!==undefined&&cols>1)this.losses.add("page-layout");
    if(child(sectPr,W,"sectPrChange"))this.#tracked(true);
  }

  // ---- paragraphs ----------------------------------------------------------------------
  #paragraph(p:XmlElement,inTable:boolean):Item[] {
    const s=this.options.styles;let pPr=child(p,W,"pPr");
    const change=child(pPr,W,"pPrChange");
    if(change&&!this.#tracked(true))pPr=child(change,W,"pPr");
    const markRPr=child(pPr,W,"rPr");
    for(const local of ["ins","del","moveFrom","moveTo"])if(child(markRPr,W,local))this.#tracked(true);
    const paragraphStyle=wAttr(child(pPr,W,"pStyle"),"val");
    const styleId=paragraphStyle??s.defaultParagraph,semantic=s.semantic(styleId);
    const sectPr=child(pPr,W,"sectPr");if(sectPr)this.#section(sectPr,true);
    // Heading level: built-in Heading N / Title, else an outline level.
    let level:number|undefined;
    const outline=intAttr(child(pPr,W,"outlineLvl"),"val")??s.outlineLevel(styleId);
    if(semantic?.role==="heading")level=semantic.level;
    // V6 owners keep a leading Title paragraph as the document title (see `body`).
    else if(semantic?.role==="title"){level=1;if(!this.options.capabilities.documentTitle)this.losses.add("style-approximation");}
    else if(outline!==undefined&&outline>=0&&outline<=8)level=outline+1;
    if(level!==undefined&&level>6){level=6;this.losses.add("style-approximation");}
    // Numbering: direct, else from the style. A style-numbered heading keeps its heading.
    const direct=child(pPr,W,"numPr"),styleNum=s.numPr(styleId);
    let numId=intAttr(child(direct,W,"numId"),"val"),ilvl=intAttr(child(direct,W,"ilvl"),"val");
    const fromStyle=direct===undefined||numId===undefined;
    if(numId===undefined)numId=styleNum?.numId;if(ilvl===undefined)ilvl=direct?undefined:styleNum?.ilvl;
    if(child(direct,W,"ins"))this.#tracked(true);
    let list:ListInfo|undefined;
    if(numId!==undefined&&numId!==0){
      const resolved=this.options.numbering.resolve(numId,ilvl??0);
      if(resolved&&level!==undefined&&fromStyle)this.losses.add("list-numbering");
      else if(resolved)list={numId,ilvl:ilvl??0,resolved};
      else this.losses.add("list-numbering");
    }
    const semanticRole=semantic?.role;
    const semanticStyle=semanticRole!==undefined&&semanticRole!=="list";
    const paragraphRPr=semanticStyle||level!==undefined?[]:s.paragraphRPr(styleId);
    // Paragraph layout: semantic styles contribute no layout of their own; a numbered paragraph's
    // indentation comes from its numbering level unless set directly.
    let props=paragraphLayer(emptyParagraph(),s.docPPr);
    if(!semanticStyle)for(const layerPPr of s.paragraphPPr(styleId))props=paragraphLayer(props,layerPPr);
    props=paragraphIndent(paragraphLayer(props,pPr));
    if(list)props={...props,left:paragraphIndent(paragraphLayer(emptyParagraph(),pPr),props.bidi).left};
    if(props.unsupported)this.losses.add("unsupported-style");
    // Inline content.
    const wasSuppressed=this.#suppressed;this.#produced=false;
    const pieces:Piece[]=[];
    this.#sequence=undefined;
    this.#inline(elements(p).filter(c=>!isEl(c,W,"pPr")),{link:undefined,paragraphRPr,hyperlink:false},pieces);
    // "Table 1: " around a caption's `SEQ` field: the prefix leaves the caption once conversion attaches it.
    // (Read through a widened type: `#inline` assigned the field after the reset above.)
    const sequence=this.#sequence as SequenceResult|null|undefined;this.#sequence=undefined;
    const captionRole=semantic?.role==="caption"||semantic?.role==="table-caption-above"||semantic?.role==="table-caption-below";
    const numbered=sequence&&sequence.scope===pieces&&captionRole&&level===undefined?sequencePrefixLength(pieces,sequence):undefined;
    if(sequence!==undefined&&numbered===undefined)this.losses.add("field");
    // V6 slice 19: a `MERGEFIELD` still open here (its result runs past the paragraph, or it never ends) is no
    // whole field: its result stays plain text (`field`).
    for(const frame of this.#fields){
      const marker=frame.merge;if(!marker)continue;
      delete frame.merge;this.losses.add("field");
      for(const piece of pieces)if(piece.kind==="text")piece.formats=piece.formats.filter(format=>format!==marker);
    }
    // A text REF cannot carry its result into another paragraph.
    const open=this.#fields[0];
    if(this.#references&&open&&isRefInstruction(open.instr)){
      this.#fields.shift();this.#updateSuppressed();this.losses.add("field");
    }
    // A rich note reference in a paragraph without text keeps no anchor; its note is dropped.
    if(this.#pendingNote){this.#pendingNote=undefined;this.losses.add("removed-content");}
    const bookmarks=this.#pendingBookmarks;this.#pendingBookmarks=[];
    const anchors=this.#inlineMarks(pieces,bookmarks);
    // Anchors reserve their names only where their pieces reach a non-code text block; elsewhere
    // (code, or a suppressed paragraph) the name stays a block bookmark candidate, as before V6.
    if(semanticRole!=="code"&&semanticRole!=="breditor-code"&&!((wasSuppressed||this.#suppressed)&&!this.#produced))this.#inlineAnchors.push(...anchors);
    else bookmarks.push(...anchors.map(anchor=>anchor.raw));
    if((wasSuppressed||this.#suppressed)&&!this.#produced){this.#pendingBookmarks=bookmarks.filter(n=>!n.startsWith("_Toc"));return[];}
    const layout=this.#layout(props,list,semanticRole==="quote");
    const isCode=semanticRole==="code"||semanticRole==="breditor-code";
    const quote=semanticRole==="quote";
    const listQuoteLevel=quote?s.listQuoteLevel(paragraphStyle):undefined;
    const captionSide=semanticRole==="table-caption-above"?1:semanticRole==="table-caption-below"?2:undefined;
    const base:Omit<Item,"block">={quote,listQuoteLevel,left:props.left??0,caption:semanticRole==="caption",...(captionSide===undefined?{}:{captionSide}),pageBreak:false,table:false,mergeCode:semanticRole==="code"};
    // Split at images, page breaks and rules: native images and page breaks are blocks.
    const segments:Piece[][]=[[]];
    for(const piece of pieces){if(piece.kind==="text")segments.at(-1)!.push(piece);else segments.push([piece],[]);}
    const hasText=(seg:Piece[])=>seg.some(x=>x.kind==="text"&&x.text!=="");
    const special=pieces.some(x=>x.kind!=="text"),textual=segments.some(hasText);
    if(textual&&pieces.some(x=>x.kind==="image"||x.kind==="rule"))this.losses.add("block-structure");
    const items:Item[]=[];
    if(props.pageBreakBefore)this.#pageBreak(items,inTable);
    let listInfo=list,bookmarked=false;
    const push=(block:Element,text:boolean)=>{
      items.push({...base,block,list:listInfo});listInfo=undefined;
      if(text&&!bookmarked){bookmarked=true;this.#bookmarkBlocks.push({block,names:bookmarks});}
    };
    const textBlock=(runs:Piece[])=>{
      if(isCode){
        let code="",styled=false;for(const r of runs)if(r.kind==="text"){code+=r.text;if(r.formats.some(f=>f.type!=="breditor-inline/code"&&f.type!==bookmarkAnchorFormat))styled=true;}
        if(styled)this.losses.add("unsupported-style");
        const nodes:Node[]=[];append(this.b,nodes,code,[]);push(element(this.b,"code-block",nodes,{...layout}),true);return;
      }
      const nodes:Node[]=[];for(const r of runs)if(r.kind==="text")append(this.b,nodes,r.text,r.formats);
      // The empty separator the DOCX writer puts between adjacent tables is not content.
      if(!nodes.length&&!special&&semanticRole==="table-separator")return;
      // A rule paragraph: the Breditor style, or an empty paragraph with only a bottom border.
      if(!nodes.length&&!special&&(semanticRole==="rule"||props.bottomBorderOnly)){if(semanticRole!=="rule")this.losses.add("style-approximation");push(element(this.b,"horizontal-rule"),false);return;}
      if(props.border)this.losses.add("unsupported-style");
      const block=element(this.b,level!==undefined?"heading":"paragraph",nodes,{...layout,...(level!==undefined?{"breditor/level":level}:{})});
      // A heading, or a paragraph that may become a caption, owns its whole Word bookmark ranges.
      if(!special&&nodes.length)this.#references?.heading(p,block);
      if(numbered!==undefined&&sequence)this.#references?.sequence(block,sequence.label,numbered);
      if(semantic?.role==="title"){this.#titleCandidates.add(block);this.#titleParagraphs++;}
      push(block,true);
    };
    for(const seg of segments){
      const head=seg[0];if(!head)continue;
      if(head.kind==="image"){push(head.node,false);continue;}
      if(head.kind==="rule"){push(element(this.b,"horizontal-rule"),false);continue;}
      if(head.kind==="page-break"){this.#pageBreak(items,inTable);continue;}
      if(hasText(seg)||!special)textBlock(seg);
    }
    if(!segments.some(seg=>seg.length))textBlock([]);
    if(!bookmarked)this.#pendingBookmarks.push(...bookmarks);
    return items;
  }
  #pageBreak(items:Item[],inTable:boolean):void {
    if(!this.options.capabilities.pageBreaks){this.losses.add("removed-content");return;}
    if(inTable){this.losses.add("block-structure");return;}
    items.push({block:element(this.b,"page-break"),quote:false,left:0,caption:false,pageBreak:true,table:false,mergeCode:false});
  }
  /** Native block layout relative to the list/quote base indentation. */
  #layout(props:ParagraphProps,list:ListInfo|undefined,quote:boolean):Record<string,unknown> {
    const out:Record<string,unknown>={};
    const align=props.align!==undefined&&props.align!==this.#basePPr.align?props.align:undefined;
    if(align!==undefined){const code=alignCodes.get(align);if(code===undefined)this.losses.add("unsupported-attribute");else{out["breditor/block-align"]=code;if(align==="distribute")this.losses.add("style-approximation");}}
    // The native document has no paragraph-direction default. Keep direction from Word's
    // resolved paragraph properties so an inherited RTL default survives import too.
    if(props.bidi!==undefined)out["breditor/block-direction"]=props.bidi?2:1;
    if(props.left!==undefined){
      let extra=props.left-((list?list.resolved.level.indent??720*(list.ilvl+1):0)+(quote?720:0));
      if(!list&&!quote&&props.left===this.#basePPr.left)extra=0;
      if(extra!==0)this.#indent(out,extra);
    }
    if(props.firstLine||(!list&&props.hanging&&props.hanging!==this.#basePPr.hanging)||props.right)this.losses.add("unsupported-style");
    if(props.line!==undefined&&props.line!==this.#basePPr.line){
      if(props.lineRule!=="auto")this.losses.add("unsupported-style");
      else{const percent=Math.round(props.line/2.4);if(percent>=100&&percent<=300){out["breditor/line-height-percent"]=percent;if(Math.abs(props.line/2.4-percent)>0.05)this.losses.add("style-approximation");}else this.losses.add("unsupported-style");}
    }
    return out;
  }
  #indent(out:Record<string,unknown>,twips:number):void {
    if(twips<0){this.losses.add("unsupported-style");return;}
    const level=Math.round(twips/720);
    if(level>12){out["breditor/block-indent"]=12;this.losses.add("style-approximation");return;}
    if(level*720!==twips)this.losses.add("style-approximation");
    if(level>0)out["breditor/block-indent"]=level;
  }

  /** Template slot names already used, and whether a slot is being converted (slots never nest). */
  #slotNames=new Set<string>();#inSlot=false;
  /**
   * V6 slice 19: a block content control whose tag is a field name (` required` appended for a required slot) and
   * whose alias is a label is a template slot, for an owner reporting `supportsTemplates()`. Any other content
   * control, one inside a slot, or one reusing a name converts as its content.
   */
  #slot(sdt:XmlElement,inTable:boolean):Item|undefined {
    if(this.options.capabilities.templates!==true||this.#inSlot)return undefined;
    const pr=child(sdt,W,"sdtPr"),tag=wAttr(child(pr,W,"tag"),"val")?.split(" "),label=wAttr(child(pr,W,"alias"),"val");
    const name=tag?.[0];
    if(!tag||tag.length>2||tag.length===2&&tag[1]!=="required"||!isFieldName(name)||!isFieldLabel(label))return undefined;
    if(this.#slotNames.has(name)){this.losses.add("block-structure");return undefined;}
    this.#slotNames.add(name);this.#inSlot=true;
    const value:SlotValue={name,label,required:tag.length===2};
    let children:Element[];
    try{children=this.#build(this.#flow(elements(child(sdt,W,"sdtContent")),inTable),false);}finally{this.#inSlot=false;}
    if(!children.length)children=[element(this.b,"paragraph")];
    return{block:element(this.b,"template-slot",children,slotProperties(value)),quote:false,left:0,caption:false,pageBreak:false,table:false,mergeCode:false};
  }

  // ---- inline --------------------------------------------------------------------------
  #inline(nodes:readonly XmlElement[],state:InlineState,out:Piece[]):void {
    for(const node of nodes){
      if(node.ns===W)switch(node.local){
        case "r":this.#run(node,state,out);continue;
        case "hyperlink":this.#inline(elements(node),{...state,link:this.#hyperlink(node),hyperlink:true},out);continue;
        case "ins":case "moveTo":if(this.#tracked(true))this.#inline(elements(node),state,out);continue;
        case "del":case "moveFrom":if(this.#tracked(false))this.#inline(elements(node),state,out);continue;
        case "smartTag":case "customXml":case "dir":case "bdo":this.#inline(elements(node),state,out);continue;
        case "sdt":this.#inline(elements(child(node,W,"sdtContent")),state,out);continue;
        case "fldSimple":{
          this.#nestedRef();
          const frame:FieldFrame={instr:wAttr(node,"instr")??"",phase:"result",kind:"other",link:undefined};this.#classify(frame,out);
          this.#fields.push(frame);this.#updateSuppressed();this.#inline(elements(node),state,out);this.#fields.pop();this.#endField(frame,out);this.#updateSuppressed();continue;
        }
        case "bookmarkStart":{
          const name=wAttr(node,"name"),id=wAttr(node,"id");if(name===undefined||this.#suppressed||privateXrefAlias(name))continue;
          // V6: a visible bookmark inside a paragraph may become an inline anchor (decided when the paragraph ends).
          // Inside a ruby base the piece indices belong to the base, not the paragraph: block candidate.
          if(this.options.capabilities.inlineBookmarks&&id!==undefined&&!name.startsWith("_")&&this.#rubyDepth===0){this.#openMarks.set(id,{name,start:this.#boundary(out)});continue;}
          this.#pendingBookmarks.push(name);continue;
        }
        // Inside a ruby base the piece indices are the base's: the range stays open (a block candidate).
        case "bookmarkEnd":{const id=wAttr(node,"id"),open=id===undefined||this.#rubyDepth>0?undefined:this.#openMarks.get(id);if(open&&id!==undefined){this.#openMarks.delete(id);this.#closedMarks.push({...open,end:this.#boundary(out)});}continue;}
        case "commentRangeStart":{const id=wAttr(node,"id");if(id!==undefined)this.#comments.add(id);continue;}
        case "proofErr":case "permStart":case "permEnd":case "commentRangeEnd":case "moveFromRangeStart":case "moveFromRangeEnd":case "moveToRangeStart":case "moveToRangeEnd":
        case "customXmlInsRangeStart":case "customXmlInsRangeEnd":case "customXmlDelRangeStart":case "customXmlDelRangeEnd":case "customXmlPr":case "smartTagPr":case "sdtPr":case "sdtEndPr":continue;
      }
      if(isEl(node,NS.m)){
        // Office Math keeps its linear text; the equation structure is lost.
        this.losses.add("unsupported-element");
        const text=mathText(node);if(text&&!this.#suppressed)this.#text(text,state,undefined,out);continue;
      }
      if(isEl(node,NS.mc,"AlternateContent")){const fallback=child(node,NS.mc,"Fallback");if(fallback)this.#inline(elements(fallback),state,out);else this.losses.add("unsupported-element");continue;}
      this.losses.add("unsupported-element");
    }
  }
  #updateSuppressed():void{this.#suppressed=this.#fields.some(f=>f.phase==="instr"||f.kind==="toc");}
  #nestedRef():void {
    const outer=this.#fields[0];
    if(outer?.reference)outer.reference.nested=true;
    if(outer?.sequence)outer.sequence.nested=true;
  }
  #classify(frame:FieldFrame,out:Piece[]):void {
    const instr=frame.instr.trim(),word=/^\S+/.exec(instr)?.[0]?.toUpperCase()??"";
    if(word==="TOC"){frame.kind="toc";return;}
    if(word==="SEQ"&&this.#references&&this.options.capabilities.crossReferenceTargets===true&&frame.phase==="result"&&this.#rubyDepth===0&&
       (this.#fields.length===0||this.#fields[0]===frame)){
      const label=captionSequenceLabel(instr);
      if(label!==undefined){frame.sequence={label,scope:out,start:this.#boundary(out),nested:false};return;}
    }
    if((word==="REF"||word==="PAGEREF"||word==="NOTEREF")&&this.#references&&frame.phase==="result"&&this.#rubyDepth===0&&
       (this.#fields.length===0||this.#fields[0]===frame)){
      const ref=textRefBookmark(instr);
      if(ref!==undefined)frame.reference={alias:ref.alias,display:ref.display,field:ref.field,scope:out,start:this.#boundary(out),nested:false};
      return;
    }
    // V6 slice 19: `MERGEFIELD name` (switches ignored) imports as a merge field whose label is the cached result.
    if(word==="MERGEFIELD"&&this.options.capabilities.templates===true){
      const name=/^MERGEFIELD\s+(?:"([^"]*)"|(\S+))/i.exec(instr);const value=name?.[1]??name?.[2];
      if(isFieldName(value)){frame.kind="merge";frame.merge={type:mergeFieldFormat,properties:{"breditor/field-name":value}};return;}
    }
    if(word!=="HYPERLINK"){frame.kind="other";return;}
    frame.kind="hyperlink";
    const target=/^HYPERLINK\s+(?:"([^"]*)"|(\S+))/i.exec(instr),anchor=/\\l\s+"([^"]*)"/.exec(instr),newWindow=/\\t\s+"_blank"/i.test(instr)||/\\n(?:\s|$)/.test(instr);
    const url=target?.[1]??target?.[2];
    if(url&&!url.startsWith("\\")){const href=safeUrl(producerTarget(url+(anchor?`#${anchor[1]}`:"")),this.options.linkPolicy);if(href===null){this.losses.add("unsafe-link");frame.link=null;}else frame.link=format("link",{"breditor-inline/href":href,"breditor-inline/new-window":newWindow});}
    else if(anchor)frame.link=this.#internal(anchor[1]!);
    else{this.losses.add("unsafe-link");frame.link=null;}
  }
  #endField(frame:FieldFrame,out:Piece[]):void{
    const sequence=frame.sequence;
    if(sequence){
      // One whole caption number per paragraph; its `field` notice waits for the paragraph's shape.
      const whole=sequence.scope===out&&!sequence.nested&&out.slice(sequence.start).every(piece=>piece.kind==="text");
      this.#sequence=whole&&this.#sequence===undefined?{label:sequence.label,scope:out,start:sequence.start,end:this.#boundary(out)}:null;
      return;
    }
    const reference=frame.reference;
    if(reference&&reference.scope===out&&!reference.nested&&this.#references){
      const pieces=out.slice(reference.start);
      if(pieces.every((piece):piece is Extract<Piece,{kind:"text"}>=>piece.kind==="text"&&
          !piece.formats.some(mark=>mark.type==="breditor-inline/link"||mark.type===mergeFieldFormat||mark.type===noteReferenceFormat))){
        const cached=cachedRefText(pieces);
        if(cached!==undefined){
          const marker=this.#references.marker(reference.alias,cached,reference.display,reference.field);
          for(const piece of pieces)piece.formats.push(marker);
          return;
        }
      }
    }
    const marker=frame.merge;
    if(marker){
      // The result is the label when it obeys the label law; otherwise it stays plain text (`field`).
      const pieces=out.filter((piece):piece is Extract<Piece,{kind:"text"}>=>piece.kind==="text"&&piece.formats.includes(marker));
      const label=pieces.map(piece=>piece.text).join(""),field=isFieldLabel(label)?fieldLiteral({name:String(marker.properties["breditor/field-name"]),label}):undefined;
      for(const piece of pieces)piece.formats=piece.formats.flatMap(format=>format!==marker?[format]:field?[field]:[]);
      if(field)return;
    }
    if(frame.kind!=="hyperlink")this.losses.add("field");
  }
  #fieldLink():Literal|null|undefined{for(let i=this.#fields.length-1;i>=0;i--){const f=this.#fields[i]!;if(f.kind==="hyperlink"&&f.phase==="result")return f.link;}return undefined;}
  #hyperlink(node:XmlElement):Literal|null {
    const id=attr(node,NS.r,"id"),anchor=wAttr(node,"anchor"),newWindow=wAttr(node,"tgtFrame")==="_blank";
    if(id!==undefined){
      const rel=this.#rels.get(id);
      if(!rel||!rel.external){this.losses.add("unsafe-link");return null;}
      const href=safeUrl(producerTarget(rel.target+(anchor!==undefined?`#${anchor}`:"")),this.options.linkPolicy);
      if(href===null){this.losses.add("unsafe-link");return null;}
      return format("link",{"breditor-inline/href":href,"breditor-inline/new-window":newWindow});
    }
    if(anchor!==undefined){if(newWindow)this.losses.add("unsupported-attribute");return this.#internal(anchor);}
    return null;
  }
  #internal(raw:string):Literal {
    const literal=format("link",{"breditor-inline/href":`#${raw}`,"breditor-inline/new-window":false});
    if(!this.#suppressed)this.#internalLinks.push({literal,raw});return literal;
  }
  #run(r:XmlElement,state:InlineState,out:Piece[]):void {
    let rPr=child(r,W,"rPr");
    const change=child(rPr,W,"rPrChange");
    if(change&&!this.#tracked(true))rPr=child(change,W,"rPr");
    for(const c of elements(r)){
      if(c.ns===W){
        if(this.#fieldChar(c,out))continue;
        switch(c.local){
          case "rPr":continue;
          case "t":case "delText":if(!this.#suppressed)this.#text(textOf(c),state,rPr,out);continue;
          case "instrText":case "delInstrText":{const top=this.#fields.at(-1);if(top&&top.phase==="instr")top.instr+=textOf(c);continue;}
          case "tab":case "ptab":if(!this.#suppressed)this.#text("\t",state,rPr,out);continue;
          case "cr":if(!this.#suppressed)this.#text("\n",state,rPr,out);continue;
          case "br":{
            if(this.#suppressed)continue;const type=wAttr(c,"type");
            if(type==="page"){out.push({kind:"page-break"});this.#produced=true;}
            else if(type==="column")this.losses.add("page-layout");
            else this.#text("\n",state,rPr,out);
            continue;
          }
          case "noBreakHyphen":if(!this.#suppressed)this.#text("‑",state,rPr,out);continue;
          case "softHyphen":if(!this.#suppressed)this.#text("­",state,rPr,out);continue;
          case "sym":{
            if(this.#suppressed)continue;const code=parseInt(wAttr(c,"char")??"",16);
            if(Number.isInteger(code)&&code>0x1f&&code<0xd800&&!(code>=0xf000&&code<=0xf0ff))this.#text(String.fromCharCode(code),state,rPr,out);else this.losses.add("unsupported-element");
            continue;
          }
          case "drawing":if(!this.#suppressed)this.#drawing(c,state,out);continue;
          case "pict":if(!this.#suppressed)this.#pict(c,state,out);continue;
          case "footnoteReference":case "endnoteReference":if(!this.#suppressed)this.#noteReference(c.local==="footnoteReference"?1:2,c,out);continue;
          case "commentReference":{const id=wAttr(c,"id");if(id!==undefined)this.#comments.add(id);continue;}
          case "ruby":if(!this.#suppressed)this.#ruby(c,state,out);continue;
          case "lastRenderedPageBreak":case "annotationRef":case "footnoteRef":case "endnoteRef":case "separator":case "continuationSeparator":case "contentPart":continue;
        }
      }
      if(isEl(c,NS.mc,"AlternateContent")){
        const fallback=child(c,NS.mc,"Fallback");
        if(fallback)this.#run({...r,children:[...(rPr?[rPr]:[]),...elements(fallback)]},state,out);else this.losses.add("unsupported-element");
        continue;
      }
      this.losses.add("unsupported-element");
    }
  }
  /** Complex field characters (`w:fldChar`): instructions are read, results kept (TOC results dropped). */
  #fieldChar(c:XmlElement,out:Piece[]):boolean {
    if(c.local!=="fldChar")return false;
    const type=wAttr(c,"fldCharType");
    if(type==="begin"){
      this.#nestedRef();this.#fields.push({instr:"",phase:"instr",kind:"other",link:undefined});
    }else if(type==="separate"){
      const top=this.#fields.at(-1);
      if(top&&top.phase==="instr"){top.phase="result";this.#classify(top,out);}
      else this.#nestedRef();
    }else if(type==="end"){
      const top=this.#fields.pop();if(top){if(top.phase==="instr")this.#classify(top,out);this.#endField(top,out);}
    }else this.#nestedRef();
    this.#updateSuppressed();return true;
  }
  #formats(state:InlineState,rPr:XmlElement|undefined):{formats:Literal[];hidden:boolean} {
    const s=this.options.styles;let p:RunProps={};
    for(const l of state.paragraphRPr)p=layer(p,l);
    const charStyle=wAttr(child(rPr,W,"rStyle"),"val"),charName=s.characterName(charStyle);
    if(charName!=="hyperlink"&&charName!=="internet link")for(const l of s.characterRPr(charStyle))p=layer(p,l);
    if(charName!==undefined&&codeCharacterStyles.has(charName))p.code=true;
    p=layer(p,rPr);
    const out:Literal[]=[],base=this.#baseline,losses=this.losses;
    if(p.unsupported)losses.add("unsupported-style");
    if(p.bold)out.push(format("strong"));
    if(p.italic)out.push(format("italic"));
    const inLink=state.hyperlink||this.#fieldLink()!==undefined;
    if(p.underline!==undefined&&!(inLink&&p.underline==="single")){out.push(format("underline"));if(p.underline!=="single")losses.add("style-approximation");}
    if(p.strike||p.dstrike){out.push(format("strike"));if(p.dstrike&&!p.strike)losses.add("style-approximation");}
    if(p.vert==="superscript"||p.vert==="subscript")out.push(format(p.vert));
    else if(p.vert!==undefined&&p.vert!=="baseline")losses.add("unsupported-style");
    const policy=this.options.valuePolicy,loss=(code:"style-approximation"|"unsupported-style")=>losses.add(code);
    // With a host value policy every candidate is kept, adjusted (`style-approximation`) or dropped (`unsupported-style`).
    const admitted=(kind:InterchangeValueKind,value:number):number|null=>policy?admitValue(policy,kind,value,loss):value;
    const color=(kind:"text-color"|"background-color",value:number)=>{const v=admitted(kind,value);if(v!==null)out.push(format(kind,{"breditor-inline/rgb24":v}));};
    if(p.color!==undefined&&p.color!==base.color&&!(inLink&&linkColors.has(p.color)))color("text-color",parseInt(p.color,16));
    const highlight=p.highlight===undefined?undefined:highlights.get(p.highlight);
    if(p.highlight!==undefined&&highlight===undefined)losses.add("unsupported-style");
    if(highlight!==undefined)color("background-color",highlight);
    else if(p.fill!==undefined&&p.fill!==base.fill)color("background-color",parseInt(p.fill,16));
    if(p.size!==undefined&&p.size!==base.size){
      const px=p.size/1.5,rounded=Math.round(px);
      if(policy){const v=admitted("text-size",rounded);if(v!==null){out.push(format("text-size",{"breditor-inline/pixels":v}));if(v===rounded&&Math.round(rounded*1.5)!==p.size)losses.add("style-approximation");}}
      else if(rounded>=8&&rounded<=96){out.push(format("text-size",{"breditor-inline/pixels":rounded}));if(Math.round(rounded*1.5)!==p.size)losses.add("style-approximation");}
      else losses.add("unsupported-style");
    }
    let code=p.code===true;
    if(policy&&p.font!==undefined&&p.font!==base.font){
      // Built-in monospace names stay inline code; otherwise the policy stacks decide before the built-in table.
      const key=p.font.trim().toLowerCase(),builtIn=exactFonts.get(key)??approximateFonts.get(key);
      if(builtIn==="code"){code=true;if(exactFonts.get(key)===undefined&&p.code!==true)losses.add("style-approximation");}
      else{
        const matched=matchFont(policy,[p.font]),candidate=matched?.family??builtIn;
        if(candidate===undefined)losses.add("unsupported-style");
        else if(!code){const v=admitted("font-family",candidate);if(v!==null){out.push(format("font-family",{"breditor-inline/family":v}));if(v===candidate&&!matched&&exactFonts.get(key)===undefined)losses.add("style-approximation");}}
      }
    }else if(p.font!==undefined&&p.font!==base.font){
      const key=p.font.trim().toLowerCase(),exact=exactFonts.get(key),approx=exact===undefined?approximateFonts.get(key):undefined,family=exact??approx;
      if(family==="code")code=true;
      else if(family!==undefined&&!code)out.push(format("font-family",{"breditor-inline/family":family}));
      else if(family===undefined)losses.add("unsupported-style");
      // A code character style's own monospace font is not a second approximation.
      if(approx!==undefined&&!(family==="code"&&p.code===true))losses.add("style-approximation");
    }
    if(code)out.push(format("code"));
    if(p.lang!==undefined&&p.lang!==this.#docLang){
      if(this.options.capabilities.textLanguage){const tag=canonicalLanguageTagV1(p.lang);if(tag===null)losses.add("unsupported-attribute");else out.push({type:"breditor/text-language",properties:{"breditor/language-tag":tag}});}
    }
    // Rich V6 explicit run direction: `w:rtl` on (2) or explicitly off (1); older owners keep ignoring it.
    // Word sets `w:rtl` on ordinary right-to-left runs; as in HTML import, a value that only restates the direction
    // the run's own language derives is not stored, so a typical Arabic or Hebrew run stays language-only.
    if(p.rtl!==undefined&&p.rtl!==base.rtl&&this.options.capabilities.textDirection===true){
      const language=out.find(f=>f.type==="breditor/text-language")?.properties["breditor/language-tag"];
      if(languageTagDirectionV1(language)!==(p.rtl?"rtl":"ltr"))out.push({type:"breditor/text-direction",properties:{"breditor/direction":p.rtl?2:1}});
    }
    const link=this.#fieldLink()??state.link;if(link)out.push(link);
    for(const field of this.#fields)if(field.merge&&field.phase==="result")out.push(field.merge);
    return{formats:out,hidden:p.vanish===true};
  }
  #text(text:string,state:InlineState,rPr:XmlElement|undefined,out:Piece[]):void {
    if(!text)return;
    const {formats,hidden}=this.#formats(state,rPr);
    if(hidden){this.losses.add("removed-content");return;}
    this.#produced=true;
    const last=out.at(-1);
    // A rich note reference with no text before it anchors on this text's first grapheme.
    const pending=this.#pendingNote;
    if(pending){this.#pendingNote=undefined;const length=firstGraphemeLength(text);out.push({kind:"text",text:text.slice(0,length),formats:[...formats,pending()]});if(text.length>length)out.push({kind:"text",text:text.slice(length),formats});return;}
    if(last?.kind==="text"&&sameFormats(last.formats,formats))last.text+=text;else out.push({kind:"text",text,formats});
  }
  #ruby(ruby:XmlElement,state:InlineState,out:Piece[]):void {
    const annotation=children(child(ruby,W,"rt"),W,"r").map(r=>children(r,W,"t").map(textOf).join("")).join("");
    const base:Piece[]=[];this.#rubyDepth++;try{this.#inline(elements(child(ruby,W,"rubyBase")),state,base);}finally{this.#rubyDepth--;}
    let literal:Literal|undefined;
    if(!this.options.capabilities.ruby)this.losses.add("unsupported-element");
    else if(isRubyAnnotation(annotation))literal=rubyLiteral(annotation);
    else this.losses.add("removed-content");
    for(const piece of base){
      if(piece.kind==="text"&&literal)piece.formats=[...piece.formats,literal];
      out.push(piece);
    }
  }

  // ---- images --------------------------------------------------------------------------
  #drawing(d:XmlElement,state:InlineState,out:Piece[]):void {
    const holder=child(d,NS.wp,"inline")??child(d,NS.wp,"anchor");
    if(!holder){this.losses.add("unsupported-element");return;}
    // V6 slice 6: a floating image with text wrapping beside it (square, tight or through) wraps at the start, or
    // at the end when aligned right (or outside); other floating placement is approximated. Word's left and right are
    // taken as start and end (left-to-right text).
    const layout=holder.local==="anchor"&&this.options.capabilities.imageLayout===true?anchorLayout(holder):undefined;
    // An offset (not aligned) float keeps its wrapping at the start edge, but its position is approximated.
    if(holder.local==="anchor"&&(layout===undefined||!child(child(holder,NS.wp,"positionH"),NS.wp,"align")))this.losses.add("style-approximation");
    const docPr=child(holder,NS.wp,"docPr"),graphicData=child(child(holder,NS.a,"graphic"),NS.a,"graphicData");
    const pic=child(graphicData,NS.pic,"pic"),blip=child(child(pic,NS.pic,"blipFill"),NS.a,"blip");
    const extent=child(holder,NS.wp,"extent");
    const decorative=elements(child(docPr,NS.a,"extLst")).some(ext=>elements(ext).some(e=>e.ns===NS.adec&&e.local==="decorative"&&["1","true"].includes(attr(e,"","val")??"")));
    const description=attr(docPr,"","descr")??"",title=attr(docPr,"","title")??"";
    if(!pic||!blip){this.losses.add("unsupported-element");if(description.trim())this.#text(description,state,undefined,out);return;}
    const click=child(docPr,NS.a,"hlinkClick"),clickId=click?attr(click,NS.r,"id"):undefined;
    let link=state.link;
    if(clickId!==undefined&&link===undefined){const rel=this.#rels.get(clickId);const href=rel?.external?safeUrl(producerTarget(rel.target),this.options.linkPolicy):null;if(href===null)this.losses.add("unsafe-link");link=href===null?null:format("link",{"breditor-inline/href":href,"breditor-inline/new-window":false});}
    const id=attr(blip,NS.r,"embed");
    this.#image(id,decorative,description,title,emu(attr(extent,"","cx")),emu(attr(extent,"","cy")),link,state,out,layout);
  }
  #pict(pict:XmlElement,state:InlineState,out:Piece[]):void {
    let handled=false;
    for(const shape of elements(pict)){
      if(shape.ns!==NS.v)continue;
      if(shape.local==="rect"&&attr(shape,NS.o,"hr")==="t"){out.push({kind:"rule"});this.#produced=true;handled=true;continue;}
      const data=child(shape,NS.v,"imagedata");
      if(data&&!child(shape,NS.v,"textbox")){
        const style=attr(shape,"","style")??"",size=(name:string)=>{const m=new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*(\\d+(?:\\.\\d+)?)(pt|px|in)`).exec(style);return m?Math.round(Number(m[1])*(m[2]==="pt"?4/3:m[2]==="in"?96:1)):undefined;};
        this.#image(attr(data,NS.r,"id"),false,attr(shape,"","alt")??"",attr(data,NS.o,"title")??"",size("width"),size("height"),state.link,state,out);handled=true;continue;
      }
    }
    if(!handled)this.losses.add("unsupported-element");
  }
  #image(id:string|undefined,decorative:boolean,description:string,title:string,width:number|undefined,height:number|undefined,link:Literal|null|undefined,state:InlineState,out:Piece[],layout?:"wrap-start"|"wrap-end"):void {
    const altText=(description.trim()?description:title.trim()?title:"").trim();
    const part=id===undefined?undefined:this.#imagePart(id),binding=part===undefined?undefined:this.options.images.get(part);
    if(binding===undefined||typeof binding==="string"){
      // Unresolved bytes (missing part, external link, refused by host or format): keep the alt text.
      this.losses.add(binding??"image-reference");
      if(altText)this.#text(altText,{...state,link},undefined,out);
      return;
    }
    let alt=decorative?"":altText;
    if(!decorative&&!alt){alt="Image";this.losses.add("image-alt");}
    const props:Record<string,unknown>={"breditor/image-id":this.b.id(),"breditor/asset-id":binding.asset,"breditor/asset-generation":binding.generation,"breditor/decorative":decorative,"breditor/alt-text":alt};
    if(width!==undefined&&height!==undefined&&width>=1&&width<=4096&&height>=1&&height<=4096){props["breditor/width"]=width;props["breditor/height"]=height;}
    else if(width!==undefined||height!==undefined)this.losses.add("image-size");
    if(link){
      const href=link.properties["breditor-inline/href"];
      if(!this.options.capabilities.imageLinks||typeof href!=="string"||href.startsWith("#")||!isImageLinkHrefFor(href,this.options.linkPolicy??1))this.losses.add("unsafe-link");
      else if(decorative)this.losses.add("image-alt");
      else{props[imageHrefProperty]=href;if(link.properties["breditor-inline/new-window"]===true)props[imageLinkNewWindowProperty]=true;}
    }
    if(layout)props["breditor/image-layout"]=layout==="wrap-start"?2:3;
    out.push({kind:"image",node:element(this.b,"image",[],props)});this.#produced=true;
  }

  // ---- tables --------------------------------------------------------------------------
  /**
   * Without V6 layout tables the native grammar has no nested tables (docs/RICH_TABLES.md); with them, a
   * table nests one level deep and a deeper one is flattened here. A flattened table inside a table cell is
   * replaced by its cells' blocks in row-major order inside the outer cell, recursively, and reported
   * once per flattened table (`nested-table`). Covered merge cells without content add nothing.
   * Nesting deeper than the interchange depth bound fails with `resource-limit`.
   */
  #flattenTable(tbl:XmlElement):Item[] {
    if(++this.#nesting>limits.depth)fail("resource-limit");
    this.losses.add("nested-table");
    const items:Item[]=[];
    for(const row of this.#rows(tbl))for(const tc of cellsOf(row)){
      const tcPr=child(tc,W,"tcPr"),vMerge=child(tcPr,W,"vMerge"),hMerge=child(tcPr,W,"hMerge");
      const content=elements(tc).filter(x=>!isEl(x,W,"tcPr"));
      const covered=vMerge&&wAttr(vMerge,"val")!=="restart"||hMerge&&wAttr(hMerge,"val")!=="restart";
      if(covered&&!hasContent(content))continue;
      items.push(...this.#flow(content,true));
    }
    this.#nesting--;
    return items;
  }
  /** Table rows, unwrapping content controls and applying tracked row insertions/deletions. */
  #rows(tbl:XmlElement):XmlElement[] {
    const rows:XmlElement[]=[];
    const collectRows=(nodes:readonly XmlElement[])=>{for(const n of nodes){
      if(isEl(n,W,"tr")){
        const trPr=child(n,W,"trPr");
        if(child(trPr,W,"ins")&&!this.#tracked(true))continue;
        if(child(trPr,W,"del")&&!this.#tracked(false))continue;
        if(child(trPr,W,"trPrChange"))this.#tracked(true);
        rows.push(n);
      }else if(isEl(n,W,"sdt"))collectRows(elements(child(n,W,"sdtContent")));
      else if(isEl(n,W,"customXml"))collectRows(elements(n));
      else if(!isEl(n,W,"tblPr")&&!isEl(n,W,"tblGrid")&&!isEl(n,W,"bookmarkStart")&&!isEl(n,W,"bookmarkEnd")&&!isEl(n,W,"proofErr"))this.losses.add("unsupported-element");
    }};
    collectRows(elements(tbl));
    return rows;
  }
  #table(tbl:XmlElement):Item {
    const tblPr=child(tbl,W,"tblPr");
    if(child(tblPr,W,"tblPrChange"))this.#tracked(true);
    if(child(tblPr,W,"tblCaption"))this.losses.add("unsupported-attribute");
    const style=wAttr(child(tblPr,W,"tblStyle"),"val");
    const declaredLayout=style===docxLayoutTableStyle||(style!==undefined&&this.options.styles.byId.get(style)?.name==="breditor layout table");
    const layout=declaredLayout&&this.options.capabilities.layoutTables===true;
    if(declaredLayout&&!layout)this.losses.add("style-approximation");
    const indent=intAttr(child(tblPr,W,"tblInd"),"w")??0;
    const gridCols=children(child(tbl,W,"tblGrid"),W,"gridCol").map(g=>intAttr(g,"w"));
    const rows=this.#rows(tbl);
    if(rows.length>limits.rows)fail("resource-limit");
    interface Origin {r:number;c:number;rs:number;cs:number;content:XmlElement[];header:boolean;look:Record<string,number>}
    // V6 slice 4: an owner with table presentation stores cell and table presentation tokens.
    const presentation=this.options.capabilities.tablePresentation===true,report={loss:(code:"table-cell-style"|"style-approximation")=>this.losses.add(code)};
    const grid:(Origin|undefined)[][]=rows.map(()=>[]);const origins:Origin[]=[];
    let headerRows=0,headerOpen=true,width=gridCols.length;
    rows.forEach((row,r)=>{
      const trPr=child(row,W,"trPr"),header=!layout&&onOff(child(trPr,W,"tblHeader"))===true;
      if(header&&headerOpen)headerRows++;else headerOpen=false;
      if(header&&!headerOpen)this.losses.add("style-approximation");
      const before=intAttr(child(trPr,W,"gridBefore"),"val")??0;
      if(before>0||(intAttr(child(trPr,W,"gridAfter"),"val")??0)>0)this.losses.add("table-geometry");
      let c=Math.max(0,before);
      for(const tc of cellsOf(row)){
        const tcPr=child(tc,W,"tcPr");
        if(child(tcPr,W,"cellIns")||child(tcPr,W,"cellDel")||child(tcPr,W,"cellMerge")||child(tcPr,W,"tcPrChange"))this.#tracked(true);
        // After the leading-row update above, `headerOpen` means this row imports as header cells.
        if(!presentation&&cellPresentationLost(tcPr,headerOpen))this.losses.add("table-cell-style");
        const span=Math.max(1,intAttr(child(tcPr,W,"gridSpan"),"val")??1),vMerge=child(tcPr,W,"vMerge"),hMerge=child(tcPr,W,"hMerge");
        if(c+span>limits.columns)fail("resource-limit");
        const content=elements(tc).filter(x=>!isEl(x,W,"tcPr"));
        // Legacy horizontal merge: a continuing cell widens the previous origin in this row.
        if(hMerge&&wAttr(hMerge,"val")!=="restart"){
          const prev=grid[r]![c-1];
          if(prev&&prev.r===r&&prev.c+prev.cs===c){prev.cs+=span;for(let x=c;x<c+span;x++)grid[r]![x]=prev;if(hasContent(content)){prev.content.push(...content);this.losses.add("table-geometry");}c+=span;continue;}
        }
        if(vMerge&&wAttr(vMerge,"val")!=="restart"&&r>0){
          const above=grid[r-1]![c];
          if(above&&above.c===c&&above.cs===span&&above.r+above.rs===r){
            above.rs++;for(let x=c;x<c+span;x++)grid[r]![x]=above;
            if(hasContent(content)){above.content.push(...content);this.losses.add("table-geometry");}
            c+=span;continue;
          }
          this.losses.add("table-geometry");
        }
        let look:Record<string,number>={};
        if(presentation){
          const shade=wAttr(child(tcPr,W,"shd"),"fill")?.toUpperCase(),mar=child(tcPr,W,"tcMar");
          const margins=mar?["top","left","bottom","right"].map(side=>intAttr(child(mar,W,side)??child(mar,W,side==="left"?"start":side==="right"?"end":side),"w")).filter((m):m is number=>m!==undefined):[];
          // The export's own header shade on a header-row cell is no fill.
          look=docxImportCell(wAttr(child(tcPr,W,"vAlign"),"val"),shade==="AUTO"||headerOpen&&shade===breditorHeaderShade?undefined:shade,margins,report);
        }
        const origin:Origin={r,c,rs:1,cs:span,content,header:false,look};origins.push(origin);
        for(let x=c;x<c+span;x++)grid[r]![x]=origin;c+=span;
      }
      width=Math.max(width,c);
    });
    if(width>limits.columns||width*rows.length>limits.cells)fail("resource-limit");
    if(!rows.length||!width){this.losses.add("table-geometry");return{block:element(this.b,"paragraph"),quote:false,left:0,caption:false,pageBreak:false,table:false,mergeCode:false};}
    for(const origin of origins)origin.header=origin.r<headerRows;
    const tableId=this.b.id(),rowIds=rows.map(()=>this.b.id()),columnIds=Array.from({length:width},()=>this.b.id());
    let geometry=false;
    const columns=columnIds.map((id,i)=>{
      const twips=gridCols[i];let px=twips===undefined?120:Math.round(twips/15);
      if(twips===undefined||px<32||px>4096){geometry=true;px=Math.min(4096,Math.max(32,px));}
      return{id,width:px};
    });
    if(geometry)this.losses.add("table-geometry");
    let filled=false;
    this.#tableDepth++;
    let nativeRows:Element[];
    try{nativeRows=rows.map((_row,r)=>element(this.b,"table-row",columnIds.map((column,x)=>{
      const origin=grid[r]![x];let body:Element[];
      if(!origin){filled=true;body=[element(this.b,"paragraph")];}
      else if(origin.r===r&&origin.c===x){body=this.#build(this.#flow(origin.content,true),false);dropTrailingEmpty(body);if(!body.length)body.push(element(this.b,"paragraph"));}
      else body=[element(this.b,"paragraph")];
      return element(this.b,"table-cell",body,{"breditor/column-id":column,"breditor/header":origin?.header===true||origin===undefined&&r<headerRows,...origin?.look});
    }),{"breditor/row-id":rowIds[r]}));}finally{this.#tableDepth--;}
    if(filled)this.losses.add("table-geometry");
    const merges=origins.filter(o=>o.rs>1||o.cs>1).map((m,i)=>({id:this.b.id(),lamport:"1",writer:"1",counter:String(i+1),rows:rowIds,columns:columnIds,"first-row":rowIds[m.r],"last-row":rowIds[m.r+m.rs-1],"first-column":columnIds[m.c],"last-column":columnIds[m.c+m.cs-1]})).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
    let tableLook:Record<string,number>={};
    if(presentation){
      const top=child(child(tblPr,W,"tblBorders"),W,"top"),tblW=child(tblPr,W,"tblW"),fill=wAttr(child(tblPr,W,"shd"),"fill")?.toUpperCase();
      tableLook=docxImportTable(top?{val:wAttr(top,"val"),size:intAttr(top,"sz"),color:wAttr(top,"color")}:undefined,fill==="AUTO"?undefined:fill,wAttr(tblW,"type")==="pct"&&intAttr(tblW,"w")===5000,report);
    }
    const block=element(this.b,"table",nativeRows,{"breditor/table-id":tableId,"breditor/columns":columns,"breditor/merges":merges,"breditor/retracted-merges":[],...(layout?{"breditor/table-role":layoutTableRole}:{}),...tableLook});
    return{block,quote:false,left:indent,caption:false,pageBreak:false,table:true,mergeCode:false};
  }

  // ---- structure -----------------------------------------------------------------------
  /** Captions, quotes, code-paragraph runs and lists, in that order, over one container's items. */
  #build(items:Item[],root:boolean):Element[] {
    const hasCaption=(table:Item|undefined)=>{
      const last=table?.block.children.at(-1);
      return last?.kind==="element"&&last.type==="breditor/paragraph";
    };
    // A declared side resolves a caption between two tables before the generic Word Caption heuristic.
    const attached=new Set<Item>();
    for(const [i,item] of items.entries()){
      const side=item.captionSide;if(side===undefined||item.block.type!=="breditor/paragraph")continue;
      const table=items[i+(side===1?1:-1)];
      if(!this.options.capabilities.tableCaptions||!table?.table||item.list||hasCaption(table)){
        this.losses.add("style-approximation");continue;
      }
      table.block.children.push(item.block);attached.add(item);
      if(this.options.capabilities.tablePresentation)table.block.properties["breditor/caption-side"]=side;
      else this.losses.add("style-approximation");
    }
    // Captions: after an image; (rich V4) before a table (Word's default "above"), otherwise right
    // after a table that has none yet ("below"). "Below" is taken only when nothing after the caption
    // could be what it labels: the caption ends the container or is followed by a paragraph with text.
    // Before an image, a table, a page break or an empty spacer it stays flow (it may be "above" that).
    const kept:Item[]=[];
    for(let i=0;i<items.length;i++){
      const item=items[i]!,prev=kept.at(-1),next=items[i+1];
      if(attached.has(item))continue;
      if(item.caption&&item.block.type==="breditor/paragraph"){
        if(prev&&prev.block.type==="breditor/image"&&!prev.block.children.length&&!prev.list){prev.block.children.push(item.block);continue;}
        if(next?.table&&this.options.capabilities.tableCaptions&&!hasCaption(next)){next.block.children.push(item.block);continue;}
        const closes=next===undefined||next.block.type==="breditor/paragraph"&&!next.pageBreak&&next.block.children.some(n=>n.kind!=="text"||n.text.trim()!=="");
        if(closes&&prev?.table&&!prev.list&&this.options.capabilities.tableCaptions&&!hasCaption(prev)){prev.block.children.push(item.block);continue;}
      }
      // Paragraph-style code: consecutive paragraphs are one code block's lines.
      if(item.mergeCode&&prev?.mergeCode&&!item.list&&!prev.list&&prev.block.type==="breditor/code-block"&&item.block.type==="breditor/code-block"&&item.quote===prev.quote){
        const runs=prev.block.children as Node[];append(this.b,runs,`\n${item.block.children.map(n=>n.kind==="text"?n.text:"").join("")}`,[]);continue;
      }
      kept.push(item);
    }
    if(!root)for(const item of kept)if(item.pageBreak)this.losses.add("block-structure");
    const flowItems=root?kept:kept.filter(i=>!i.pageBreak);
    // Adjacent list quotes and ordinary quotes need separate blocks, even with the same indent.
    const grouped:(Item|{quote:Item[]})[]=[];
    for(const item of flowItems){
      if(item.quote){
        const last=grouped.at(-1);
        if(last&&Array.isArray(last.quote)&&last.quote[0]!.listQuoteLevel===item.listQuoteLevel)last.quote.push(item);
        else grouped.push({quote:[item]});
        continue;
      }
      grouped.push(item);
    }
    const sequence=grouped.map(g=>"block" in g?g:this.#quoteGroup(g.quote,!root));
    const out=this.#lists(sequence,!root);
    if(root)dropTrailingEmpty(out);
    return out;
  }
  #quoteGroup(items:Item[],inTable:boolean):Item {
    const listQuoteLevel=items[0]!.listQuoteLevel;
    const children=this.#lists(items.map(item=>({...item,quote:false,listQuoteLevel:undefined})),inTable);
    const paragraphs=listQuoteLevel===undefined?undefined:items.map(({block,left,list})=>{
      const contentLeft=left-720;
      // Preserve existing grouping and loss reports when the source indent was approximated.
      if(list||block.type!=="breditor/paragraph"||contentLeft!==720*Number(block.properties["breditor/block-indent"]??0))return undefined;
      return {block,left:contentLeft};
    });
    return {block:element(this.b,"blockquote",children),quote:false,listQuoteLevel,left:0,caption:false,pageBreak:false,table:false,mergeCode:false,
      quoteContinuation:paragraphs?.every(p=>p!==undefined)?paragraphs:undefined};
  }
  #lists(items:Item[],inTable:boolean):Element[] {
    const out:Element[]=[];
    interface Open {level:number;list:Element;item:Element;numId:number;abstractId:string;kind:string;next:number|null;prev:number|null;indent:number;reversed:boolean;legal:boolean;skipWrapper?:boolean}
    const stack:Open[]=[];
    for(const item of items){
      const info=item.list;
      if(info){
        const shape=this.#listShape(info),number=shape.ordered?this.#count(info):null;
        while(stack.length&&stack.at(-1)!.level>info.ilvl)stack.pop();
        let top=stack.at(-1);
        // Rich V6: an ordinal jump inside one abstract list (Word's restart instance, as DOCX export writes an
        // explicit item ordinal) stays in that list as the item's explicit ordinal. A restart at 1 is an
        // ordinary new list, as before.
        let itemValue:number|undefined;
        if(top&&top.level===info.ilvl){
          const sameKind=top.kind===shape.kind&&(shape.kind==="breditor/task-list"||shape.kind==="breditor/bullet-list"&&(top.numId===info.numId||top.skipWrapper===true&&top.abstractId===info.resolved.abstractId)||
            shape.ordered&&(top.numId===info.numId||top.abstractId===info.resolved.abstractId));
          const same=sameKind&&(!shape.ordered||number===top.next||this.#reverses(top,number));
          if(!same&&sameKind&&shape.ordered&&this.options.capabilities.listMarkers===true&&!top.reversed&&top.numId!==info.numId&&number!==null&&number>1&&top.list.properties["breditor/list-style"]===shape.style)itemValue=number;
          else if(!same){stack.pop();top=undefined;}
        }else top=undefined;
        const body=item.block;
        const first=nativeTextBlocks.has(body.type)&&body.type!=="breditor/code-block"?[body]:[element(this.b,"paragraph"),body];
        const listItem=element(this.b,shape.kind==="breditor/task-list"?"task-item":"list-item",first,shape.kind==="breditor/task-list"?{"breditor/checked":shape.checked}:itemValue!==undefined?{"breditor/list-item-value":itemValue}:{});
        if(top){
          if(itemValue!==undefined){top.numId=info.numId;top.list.children.push(listItem);top.item=listItem;top.prev=number;top.next=number===null?null:number+1;continue;}
          if(number!==null&&top.next!==number){top.reversed=true;top.list.properties["breditor/list-reversed"]=true;}
          top.list.children.push(listItem);top.item=listItem;top.prev=number;top.next=number===null?null:number+1;continue;
        }
        const parent=stack.at(-1),gap=parent?info.ilvl-parent.level-1:info.ilvl;
        // Rich V6 keeps each skipped level as a skip item (a level with no item of its own); older
        // languages nest the deeper list directly (`block-structure`). Task lists never skip.
        const skips=gap>0&&this.options.capabilities.skipItems===true&&shape.kind!=="breditor/task-list"?gap:0;
        if(gap>0&&!skips)this.losses.add("block-structure");
        const props:Record<string,unknown>={};
        if(shape.numberingLoss)this.losses.add("list-numbering");
        if(shape.ordered){
          let start=number!;if(start<1){this.losses.add("list-numbering");start=1;}
          props["breditor/start"]=start;if(shape.style!==undefined)props["breditor/list-style"]=shape.style;
          // A legal level directly inside a legal (or plain ordered) parent item continues that chain: the
          // chain's outermost ordered list stores the flag once.
          if(shape.legal===true){
            let root:Open|undefined;
            for(let i=stack.length-1;i>=0&&stack[i]!.kind==="breditor/ordered-list"&&stack[i]!.level===(i===stack.length-1?info.ilvl-1:stack[i+1]!.level-1);i--)root=stack[i];
            if(root)root.list.properties["breditor/list-legal"]=true;else props["breditor/list-legal"]=true;
          }
        }
        const list=element(this.b,shape.kind.slice("breditor/".length),[listItem],props);
        if(!shape.numberingLoss&&shape.kind==="breditor/bullet-list"){
          const glyph=info.resolved.level.text;
          if(inTable)this.#cellBulletGlyphs.set(list,glyph);
          else this.#bulletGlyph(list,glyph,stack.length);
        }
        // Skipped levels, outermost first. Each wrapper stays open so a later shallower paragraph of the same
        // bullet list continues it. An ordered wrapper never continues: Word does not count the missing
        // paragraph, so the next shallower item starts a new list with Word's own number.
        let holder:Element|undefined=parent?.item;
        const firstLevel=parent?parent.level+1:0;
        for(let i=0;i<skips;i++){
          const skip=element(this.b,"list-item",[]),wrapper=element(this.b,shape.kind.slice("breditor/".length),[skip],shape.kind==="breditor/ordered-list"?{"breditor/start":1}:{});
          if(holder)holder.children.push(wrapper);else out.push(wrapper);
          stack.push({level:firstLevel+i,list:wrapper,item:skip,numId:info.numId,abstractId:info.resolved.abstractId,kind:shape.kind,next:null,prev:null,indent:720*(firstLevel+i+1),reversed:false,legal:false,skipWrapper:true});
          holder=skip;
        }
        if(holder)holder.children.push(list);else out.push(list);
        stack.push({level:info.ilvl,list,item:listItem,numId:info.numId,abstractId:info.resolved.abstractId,kind:shape.kind,next:number===null?null:number+1,prev:number,indent:info.resolved.level.indent??720*(info.ilvl+1),reversed:false,legal:shape.legal===true});
        continue;
      }
      // Continuation: an unnumbered block indented to an open item's text.
      if(stack.length&&!item.pageBreak&&(item.listQuoteLevel===undefined||item.quoteContinuation)){
        const parts=item.quoteContinuation??[item];
        const findTarget=(left:number):Open|undefined=>{
          for(let i=stack.length-1;i>=0;i--){
            const open=stack[i]!,extra=left-open.indent;
            if(item.listQuoteLevel!==undefined&&open.level!==item.listQuoteLevel)continue;
            if(extra>=0&&extra%720===0&&extra<=12*720)return open;
          }
          return undefined;
        };
        const target=findTarget(parts[0]!.left);
        // A consecutive Quote run can straddle list items. Reuse a parent only when all agree.
        if(target&&parts.every(({left})=>findTarget(left)===target)){
          while(stack.at(-1)!==target)stack.pop();
          for(const {block,left} of parts){
            if(block.type==="breditor/table"||block.type==="breditor/image")continue;
            const extra=(left-target.indent)/720;
            if(extra>0)block.properties["breditor/block-indent"]=extra;
            else delete block.properties["breditor/block-indent"];
          }
          target.item.children.push(item.block);continue;
        }
      }
      if(item.listQuoteLevel!==undefined)this.losses.add("block-structure");
      stack.length=0;out.push(item.block);
    }
    return out;
  }
  /** A bullet glyph equal to its depth's default stays derived; rich V6 stores another known glyph's marker on
   * the list, and anything else (or any non-default glyph for an older language) is reported. */
  #bulletGlyph(list:Element,glyph:string,depth:number):void {
    const marker=bulletMarkerOfGlyph(glyph);
    if(marker===bulletMarker(depth))return;
    if(marker!==undefined&&this.options.capabilities.listMarkers===true){list.properties["breditor/bullet-style"]=bulletMarkers.indexOf(marker)+1;return;}
    this.losses.add("list-numbering");
  }
  #reverses(top:{reversed:boolean;prev:number|null;list:Element},number:number|null):boolean {
    if(!this.options.capabilities.listNumbering||number===null||top.prev===null||number!==top.prev-1)return false;
    return top.reversed||top.list.children.length===1;
  }
  /** Native list shape of one numbering level; `numberingLoss` is reported once per native list. */
  #listShape(info:ListInfo):{kind:string;ordered:boolean;style?:number;checked?:boolean;numberingLoss:boolean;legal?:boolean} {
    const {format:fmt,text}=info.resolved.level;
    if(fmt==="bullet"||fmt==="none"){
      const glyph=text.trim(),numberingLoss=fmt==="none";
      if(glyph==="☐")return{kind:"breditor/task-list",ordered:false,checked:false,numberingLoss};
      if(glyph==="☒"||glyph==="☑")return{kind:"breditor/task-list",ordered:false,checked:true,numberingLoss};
      return{kind:"breditor/bullet-list",ordered:false,numberingLoss};
    }
    let style=fmt==="decimalZero"&&this.options.capabilities.listMarkers===true?6:listStyles.get(fmt),numberingLoss=false;
    if(style===undefined){numberingLoss=true;style=1;}
    if(style!==1&&!this.options.capabilities.listNumbering){numberingLoss=true;style=1;}
    const own=`%${info.ilvl+1}`;
    // Rich V6 stores legal numbering: decimal levels whose text is `%b.%…%n.` (Word's legal lists, `w:isLgl`).
    const legalText=/^(?:%[1-9]\.)+$/.test(text)&&text.endsWith(`${own}.`)&&text.split(".").slice(0,-1).every((part,index,parts)=>part===`%${info.ilvl+2-parts.length+index}`);
    if(this.options.capabilities.listMarkers===true&&style===1&&legalText&&(text!==`${own}.`||info.resolved.level.legal===true))return{kind:"breditor/ordered-list",ordered:true,numberingLoss,legal:true};
    if(text!==`${own}.`&&text!==`${own})`)numberingLoss=true;
    return{kind:"breditor/ordered-list",ordered:true,...(style===1?{}:{style}),numberingLoss};
  }
  /** Word list counters: per abstract definition, restarted by `w:startOverride` and by shallower items. */
  #count(info:ListInfo):number {
    const key=info.resolved.abstractId;let levels=this.#counters.get(key);if(!levels){levels=[];this.#counters.set(key,levels);}
    const restartKey=`${info.numId}:${info.ilvl}`,override=info.resolved.startOverride;
    let value:number;
    if(override!==undefined&&!this.#restarted.has(restartKey)){this.#restarted.add(restartKey);value=override;}
    else value=levels[info.ilvl]===undefined?info.resolved.level.start:levels[info.ilvl]!+1;
    levels[info.ilvl]=value;for(let l=info.ilvl+1;l<9;l++)levels[l]=undefined;
    return value;
  }

  // ---- bookmarks -----------------------------------------------------------------------
  /**
   * V6 inline bookmarks of one paragraph: a closed range covering only part of its text becomes an
   * anchor over those pieces. A range covering all of it, an empty one, or one still open at the
   * paragraph's end stays a block bookmark candidate (the V4 behaviour).
   */
  /** Insert a run boundary for an inline bookmark or indivisible field result. */
  #boundary(out:Piece[]):number{out.push({kind:"text",text:"",formats:[]});return out.length-1;}
  #inlineMarks(pieces:Piece[],bookmarks:string[]):{literal:Literal;raw:string}[] {
    const adopted:{literal:Literal;raw:string}[]=[];
    const text=(i:number)=>pieces[i]?.kind==="text"&&(pieces[i] as {text:string}).text!=="";
    const first=pieces.findIndex((_,i)=>text(i));let last=pieces.length-1;while(last>=0&&!text(last))last--;
    for(const {name,start,end} of this.#closedMarks){
      let covered=false;for(let i=start;i<end;i++)if(text(i))covered=true;
      const whole=first<0||(start<=first&&end>last);
      if(!covered||whole){bookmarks.push(name);continue;}
      const literal=bookmarkAnchorLiteral(name);adopted.push({literal,raw:name});
      for(let i=start;i<end;i++){const piece=pieces[i];if(piece?.kind==="text")piece.formats=[...piece.formats.filter(f=>f.type!==bookmarkAnchorFormat),literal];}
    }
    for(const {name} of this.#openMarks.values())bookmarks.push(name);
    this.#openMarks.clear();this.#closedMarks=[];
    return adopted;
  }
  #finishBookmarks():void {
    const referenced=new Set(this.#internalLinks.map(l=>l.raw)),capable=this.options.capabilities.bookmarks;
    const mapping=new Map<string,string>(),used=new Set<string>();
    if(this.#pendingBookmarks.length){for(const n of this.#pendingBookmarks)if(!n.startsWith("_"))this.losses.add("unsupported-attribute");this.#pendingBookmarks=[];}
    for(const {block,names} of this.#bookmarkBlocks){
      if(!names.length)continue;
      const visible=(n:string)=>!n.startsWith("_");
      if(!capable){for(const n of names)if(visible(n))this.losses.add("unsupported-attribute");continue;}
      const chosen=names.find(n=>referenced.has(n)&&!mapping.has(n))??names.find(n=>visible(n)&&!mapping.has(n));
      if(chosen===undefined)continue;
      let name=isBookmarkName(chosen)?chosen:sanitizeBookmark(chosen);
      if(name!==chosen&&visible(chosen))this.losses.add("style-approximation");
      if(used.has(name)){const stem=name.slice(0,60);let n=2;while(used.has(`${stem}-${n}`))n++;name=`${stem}-${n}`;}
      used.add(name);block.properties[bookmarkProperty]=name;
      for(const n of names){
        if(n===chosen||referenced.has(n)&&!mapping.has(n))mapping.set(n,name);
        else if(visible(n))this.losses.add("unsupported-attribute");
      }
    }
    // V6 inline anchors: sanitized and made unique like block bookmarks; links to them retarget.
    for(const {literal,raw} of this.#inlineAnchors){
      let name=isBookmarkName(raw)?raw:sanitizeBookmark(raw);
      if(name!==raw)this.losses.add("style-approximation");
      if(used.has(name)){const stem=name.slice(0,60);let n=2;while(used.has(`${stem}-${n}`))n++;name=`${stem}-${n}`;}
      used.add(name);literal.properties[bookmarkAnchorNameProperty]=name;
      if(!mapping.has(raw))mapping.set(raw,name);
    }
    for(const {literal,raw} of this.#internalLinks){
      const target=capable?mapping.get(raw):undefined;
      if(target!==undefined){literal.properties["breditor-inline/href"]=`#${target}`;continue;}
      this.losses.add("unsafe-link");literal.type="breditor-inline/removed-link";
    }
  }
}

// --- Paragraph properties -------------------------------------------------------------------
interface ParagraphProps {align?:string|undefined;bidi?:boolean|undefined;left?:number|undefined;right?:number|undefined;start?:number|undefined;end?:number|undefined;firstLine?:number|undefined;hanging?:number|undefined;line?:number|undefined;lineRule?:string|undefined;pageBreakBefore?:boolean|undefined;border:boolean;bottomBorderOnly:boolean;unsupported:boolean}
const emptyParagraph=():ParagraphProps=>({border:false,bottomBorderOnly:false,unsupported:false});
const silentParagraph=new Set(["pStyle","numPr","outlineLvl","rPr","pPrChange","sectPr","keepNext","keepLines","widowControl","spacing","contextualSpacing","tabs","suppressAutoHyphens","snapToGrid","textAlignment","adjustRightInd","autoSpaceDE","autoSpaceDN","cnfStyle","divId","mirrorIndents","overflowPunct","kinsoku","wordWrap","topLinePunct","suppressLineNumbers","suppressOverlap","textboxTightWrap"]);
function paragraphLayer(base:ParagraphProps,pPr:XmlElement|undefined):ParagraphProps {
  if(!pPr)return base;const p={...base};
  for(const c of elements(pPr)){
    if(c.ns!==W)continue;
    switch(c.local){
      case "jc":p.align=wAttr(c,"val");break;
      case "bidi":p.bidi=onOff(c);break;
      case "ind":{
        const left=intAttr(c,"left");if(left!==undefined)p.left=left;
        const right=intAttr(c,"right");if(right!==undefined)p.right=right;
        const start=intAttr(c,"start");if(start!==undefined)p.start=start;
        const end=intAttr(c,"end");if(end!==undefined)p.end=end;
        const first=intAttr(c,"firstLine");if(first!==undefined)p.firstLine=first||undefined;
        const hanging=intAttr(c,"hanging");if(hanging!==undefined)p.hanging=hanging||undefined;
        break;
      }
      case "spacing":{const line=intAttr(c,"line");if(line!==undefined){p.line=line;p.lineRule=wAttr(c,"lineRule")??"auto";}break;}
      case "pageBreakBefore":p.pageBreakBefore=onOff(c);break;
      case "pBdr":{const sides=elements(c).filter(x=>x.ns===W&&wAttr(x,"val")!=="nil"&&wAttr(x,"val")!=="none");p.border=sides.length>0;p.bottomBorderOnly=sides.length===1&&sides[0]!.local==="bottom";break;}
      case "shd":{const fill=wAttr(c,"fill");if(fill&&fill.toLowerCase()!=="auto")p.unsupported=true;break;}
      default:if(!silentParagraph.has(c.local))p.unsupported=true;
    }
  }
  return p;
}
/**
 * Normalize Word's paragraph insets to leading and trailing values for block
 * layout and list/quote geometry. Older Breditor exports wrote only w:left,
 * even for RTL paragraphs. Keep that inset when no RTL start is supplied.
 */
function paragraphIndent(props:ParagraphProps,bidi=props.bidi):ParagraphProps {
  if(!bidi)return {...props,left:props.start??props.left,right:props.end??props.right};
  const start=props.start??props.right;
  return {...props,left:start??props.left,right:props.end??(start===undefined?undefined:props.left)};
}
const alignCodes:ReadonlyMap<string,number>=new Map([["left",1],["start",1],["center",2],["right",3],["end",3],["both",4],["distribute",4]]);
const listStyles:ReadonlyMap<string,number>=new Map([["decimal",1],["lowerLetter",2],["upperLetter",3],["lowerRoman",4],["upperRoman",5]]);

// --- helpers --------------------------------------------------------------------------------
function cellsOf(row:XmlElement):XmlElement[]{return elements(row).flatMap(n=>isEl(n,W,"tc")?[n]:isEl(n,W,"sdt")?elements(child(n,W,"sdtContent")).filter(x=>isEl(x,W,"tc")):isEl(n,W,"customXml")?elements(n).filter(x=>isEl(x,W,"tc")):[]);}
function emu(value:string|undefined):number|undefined{if(value===undefined||!/^\d{1,12}$/.test(value))return undefined;return Math.round(Number(value)/9525);}
function sameFormats(a:readonly Literal[],b:readonly Literal[]):boolean{return a.length===b.length&&a.every((f,i)=>f===b[i]||JSON.stringify(f)===JSON.stringify(b[i]));}
function hasContent(nodes:readonly XmlElement[]):boolean{return nodes.some(n=>textOf(n).trim()!==""||elementsDeep(n).some(e=>e.local==="drawing"||e.local==="pict"));}
function elementsDeep(n:XmlElement):XmlElement[]{return elements(n).flatMap(c=>[c,...elementsDeep(c)]);}
function mathText(node:XmlElement):string{return elementsDeep(node).filter(e=>e.ns===NS.m&&e.local==="t").map(textOf).join("");}
function sanitizeBookmark(raw:string):string {
  let name=raw.replace(/[^A-Za-z0-9_-]/g,"_").replace(/^[^A-Za-z]+/,"");
  if(!name)name="bookmark";return name.slice(0,64);
}
/** Word ends every body and cell with a paragraph; one empty paragraph right after a table is that mark. */
function dropTrailingEmpty(blocks:Element[]):void {
  const last=blocks.at(-1),prev=blocks.at(-2);
  if(last&&(prev?.type==="breditor/table"||prev?.type==="breditor/template-slot")&&last.type==="breditor/paragraph"&&!last.children.length&&Object.keys(last.properties).every(k=>k==="breditor/block-id"))blocks.pop();
}
export type {ListLevel};

/** V6 slice 6: the layout of a floating DOCX image whose text wraps beside it, or `undefined`. */
function anchorLayout(holder:XmlElement):"wrap-start"|"wrap-end"|undefined{
  if(!["wrapSquare","wrapTight","wrapThrough"].some(local=>child(holder,NS.wp,local)))return undefined;
  const horizontal=child(holder,NS.wp,"positionH"),alignment=child(horizontal,NS.wp,"align"),align=alignment?textOf(alignment).trim():undefined;
  return align==="right"||align==="outside"?"wrap-end":"wrap-start";
}
