import {imageReferenceOf} from "./image_reference.js";
import {isSkipItem} from "./skip_item.js";
import {bulletMarkers,explicitBulletMarker,isListContainer} from "./bullet_markers.js";
import {Budget,bytes,fail,failLimit,limits} from "./budget.js";
import {customBlockAdmitted} from "./custom_block.js";
import {readWhiteboard,whiteboardStoredProperties} from "./whiteboard.js";
import {exportWhiteboardSvg,whiteboardTextClipped} from "./whiteboard_svg.js";
import {escapeAttribute as a,escapeText as t,linkPolicyOf,safeUrl,type LinkPolicyVersion} from "./safe_url.js";
import {extensionMarkAttributes,extensionMarksOf} from "./extension_marks.js";
import {isContactHrefV2} from "./safe_link_href.js";
import {nodeText,property,stringProperty,type Element,type Literal,type Node} from "./wire.js";
import type {ImportedAsset,InterchangeOptions} from "./types.js";
import type {ResponsiveImageSourceSet} from "./responsive_images.js";
import {languageTagDirectionV1} from "./language_tag.js";
import {isEmittableImageLinkHrefFor,isImageLinkHrefFor} from "./image_link_href.js";
import {mentionUnits} from "./mention.js";
import type {HeadingReferenceProjection,projectHeadingReferences} from "./heading_cross_references.js";
import {fieldUnits,hasMergeField,slotOf,templateSlotKind} from "./templates.js";
import {rubyFormat,rubyUnits} from "./ruby.js";
import {hasHtmlCommentAnchors,htmlCommentKind,htmlCommentMarkup,htmlCommentUnits,isHtmlCommentText} from "./html_comment.js";
import {footnoteNoteId,footnoteRefId,footnoteUnits,hasFootnotes,type Footnote} from "./footnote.js";
import {anchorUnits,bookmarkIdPrefix,hasBookmarkAnchor,internalLinkOf,isBookmarkName} from "./bookmark.js";
import {emailCellVariant,emailColumnWidth,emailFluidColumnStyle,emailFluidTableStyle,emailImageStyle,emailStyle,emailTableAttributes} from "./html_email.js";
import {captionAbove,presentationDeclarations} from "./table_presentation.js";
import {imageLayoutDeclarations} from "./image_layout.js";
import {isLayoutTable} from "./layout_table.js";
import {embedAlignments,embedHtmlAdmitted,embedMaxStart,embedProviderUrl,embedStyleTokenAdmitted} from "./embed.js";
import {hasNoteReference,noteAnchor,referenceAnchor,referenceAt,sameReference,storedNotes,withoutReference,RichNotes,notesKind} from "./notes.js";
import {carrierTag,hasHtmlInline,htmlBlockKind,htmlInlineFormat,htmlStackClose,isHtmlBlockName,isValidHtmlAttributes,mergeStartTag,obsoleteGeneralHtmlElements,stackAt} from "./general_html.js";
export const subscriptFormat="breditor-inline/subscript",superscriptFormat="breditor-inline/superscript";
/**
 * Subscript and superscript are mutually exclusive presentations. A stored run carrying both
 * literals (admitted, never silently normalized in the document) exports as superscript only,
 * matching its canonical render nesting (`<sub>` outside, innermost `<sup>` wins) and reporting
 * `style-approximation`.
 */
export function scriptResolved(formats:readonly Literal[],b:Budget):readonly Literal[] {
  if(!formats.some(f=>f.type===superscriptFormat)||!formats.some(f=>f.type===subscriptFormat))return formats;
  b.loss("style-approximation");return formats.filter(f=>f.type!==subscriptFormat);
}
/** Export only native-admitted DTOs. Every output tag, attribute and CSS property is library-owned. */
export class HtmlExport {
  /** `bookmarks`: the source owner is bookmark-capable (V4), so anchors and internal links are
   * exported; otherwise output is the original one. `email`: every element also carries the fixed
   * inline decoration of `html_email.ts` (see `exportEmailRoot`). `emailDirection`: the direction an
   * email block without its own direction inherits from the page, for physical alignment fallbacks. */
  #equations=0;
  constructor(readonly b:Budget,readonly options:InterchangeOptions,readonly bookmarks=false,
    readonly preparedImage?:(binding:ImportedAsset)=>string|undefined,readonly email=false,
    readonly emailDirection:"ltr"|"rtl"|"auto"="ltr",
    private readonly imageSourceSet?:(binding:ImportedAsset,width:unknown)=>ResponsiveImageSourceSet|undefined){}
  #visited=0;
  /** XHTML (EPUB) output: comments are dropped with `html-comment` (XML comments forbid `--`). */
  dropComments=false;
  /** Markdown HTML-block fallback: a blank line ends the block and comments decode no references, so a
   * comment holding one is dropped with `html-comment` (Rust `markdown_block`). */
  markdownBlock=false;
  /** Admitted comment data as markup, or `undefined` (reported) where it cannot stay exact. */
  #commentMarkup(text:string):string|undefined{
    if(this.dropComments||(this.markdownBlock&&/\n[ \t]*\n/.test(text))){this.b.loss("html-comment");return undefined;}
    return htmlCommentMarkup(text);
  }
  /** V6 contents blocks: every heading of the exported tree, collected only when it holds a contents block
   * (headings then carry a navigation `id`), identical to Rust `contents_headings`. */
  contents:readonly ContentsHeading[]|undefined;
  headingReferences:HeadingReferenceProjection|undefined;
  /** Ancestor list containers of the node being written (bullet markers cycle by this depth). */
  #listDepth=0;
  /** Whether the children being written belong to an ordered list (rich V6 item ordinals show only there). */
  #ordered=false;
  /** Paragraph nesting inside list items, cells and captions: email uses the compact paragraph. */
  #compact=0;
  /** ` style="…"` with the email decoration first; the ordinary output when not email. */
  #style(tag:string,semantic:readonly string[]=[],variant=0):string {
    if(this.email)return ` style="${emailStyle(tag,semantic,variant)}"`;
    return semantic.length?` style="${semantic.join(";")}"`:"";
  }
  #compactly(work:()=>string):string{this.#compact++;try{return work();}finally{this.#compact--;}}
  /** Email content column width: a table with wider authored columns is written fluid (see `html_email.ts`). */
  emailColumn=Number.POSITIVE_INFINITY;
  /** Email tables being written that are fluid: every table nested in one is fluid too. */
  #fluid=0;
  #visit():void{if(++this.#visited>limits.outputNodes)failLimit("outputNodes");}
  /** Opt-in footnotes: note texts in output order; each marker's number is its position + 1. */
  readonly notes:string[]=[];
  /** V6 General HTML: `"drop"` removes every stored element and attribute (DOCX, ODT, email without the
   * `general-html` feature), `"epub"` removes the obsolete elements; each removal reports `html-feature`. */
  generalHtml:"keep"|"drop"|"epub"="keep";
  #keepsElement(name:string):boolean{return this.generalHtml==="keep"||this.generalHtml==="epub"&&!obsoleteGeneralHtmlElements.has(name);}
  /** V6 inline anchor names already written: only a name's first stretch gets its `id`. */
  readonly #anchors=new Set<string>();
  inline(nodes:readonly Node[]):string{
    // V6 inline anchors: consecutive runs carrying one name are one `<span id="bm-…">`, for its first stretch only.
    if(!hasBookmarkAnchor(nodes))return this.#stacked(nodes);
    return anchorUnits(nodes).map(unit=>{
      if(unit.kind==="nodes")return this.#stacked(unit.nodes);
      const inner=this.#stacked(unit.runs);
      if(!this.bookmarks||!isBookmarkName(unit.name)||this.#anchors.has(unit.name))return inner;
      this.#anchors.add(unit.name);return `<span id="${bookmarkIdPrefix}${a(unit.name)}">${inner}</span>`;
    }).join("");
  }
  #stacked(nodes:readonly Node[]):string{
    // V6 General HTML: equal adjacent inline stacks are one element around their runs (Rust `inline`).
    if(!hasHtmlInline(nodes))return this.#commented(nodes);
    let out="",index=0;
    while(index<nodes.length){
      const stack=stackAt(nodes[index]!),group:Node[]=[];
      while(index<nodes.length&&stackAt(nodes[index]!)===stack){
        const node=nodes[index]!;
        if(node.kind==="text"&&node.formats.some(f=>f.type===htmlInlineFormat)){
          // An inadmissible stack is removed; its text stays.
          if(stack===undefined)this.b.loss("removed-content");
          group.push({...node,formats:node.formats.filter(f=>f.type!==htmlInlineFormat)});
        }else group.push(node);
        index++;
      }
      const inner=this.#commented(group);
      if(stack===undefined){out+=inner;continue;}
      const kept=this.#keptStack(stack);
      out+=kept===""?inner:kept+inner+htmlStackClose(kept);
    }
    return out;
  }
  /** The part of a valid stack this output keeps (`html-feature` for each removed element). */
  #keptStack(stack:string):string{
    if(this.generalHtml==="keep")return stack;
    const tags=stack.match(/<[^>]*>/gu)??[];
    return tags.filter(tag=>{const name=/^<([a-z0-9-]+)/u.exec(tag)![1]!;if(this.#keepsElement(name))return true;this.b.loss("html-feature");return false;}).join("");
  }
  #commented(nodes:readonly Node[]):string{
    // Rich V6 inline HTML comments: each comment's anchor run, with the comment before or after it.
    if(hasHtmlCommentAnchors(nodes))return htmlCommentUnits(nodes,()=>this.b.loss("removed-content")).map(unit=>{
      if(unit.kind==="nodes")return this.#richNotes(unit.nodes);
      const anchor=this.#richNotes(unit.runs),comment=this.#commentMarkup(unit.comment.text);
      if(comment===undefined)return anchor;
      return unit.comment.placement===2?comment+anchor:anchor+comment;
    }).join("");
    return this.#richNotes(nodes);
  }
  /** V6 slice 18: derived numbering of rich notes (`undefined` without references or notes). */
  richNotes:RichNotes|undefined;
  /** V6 slice 18: a rich note reference is its anchor runs followed by the note marker (Rust `notes`). */
  #richNotes(nodes:readonly Node[]):string{
    if(!nodes.some(hasNoteReference))return this.#notes(nodes);
    let out="",index=0;
    while(index<nodes.length){
      const reference=referenceAt(nodes[index]),group:Node[]=[];
      while(index<nodes.length&&sameReference(referenceAt(nodes[index]),reference))group.push(withoutReference(nodes[index++]!));
      out+=this.#notes(group);
      if(reference)out+=this.noteMarker(reference.id);
    }
    return out;
  }
  /** EPUB: the target of a note marker (another content document may hold the note); markers are `epub:type="noteref"`. */
  noteHref:((kind:number,n:number,id:string)=>string)|undefined;
  /** One rich note marker; a dangling reference shows "?" and reports `note-dangling`. */
  noteMarker(id:string):string{
    const notes=this.richNotes;if(!notes)return "";
    const k=notes.occurrence(id),number=notes.number(id),link=this.email?this.#style("a"):this.noteHref?' epub:type="noteref"':"";
    if(!number){this.b.loss("note-dangling");return `<sup><a${link} role="doc-noteref">?</a></sup>`;}
    const [kind,n]=number;
    return `<sup id="${referenceAnchor(kind,n,k)}"><a${link} href="${this.noteHref?.(kind,n,id)??`#${noteAnchor(kind,n)}`}" role="doc-noteref">${n}</a></sup>`;
  }
  /** One note's body blocks (EPUB asides). */
  noteBody(note:Element):string{return this.#body(note,0);}
  /** The footnote and endnote sections after the content; unreferenced notes are dropped with
   * `note-unreferenced` (Rust `rich_note_sections`). Email writes each as a styled `<div>`. */
  richNoteSections(root:readonly Node[],depth=0):string{
    const notes=this.richNotes;if(!notes)return "";
    const unreferenced=notes.unreferenced();if(unreferenced)this.b.loss("note-unreferenced",unreferenced);
    const bodies=new Map(storedNotes(root).map(stored=>[stored.id,stored.note] as const));
    let out="";
    for(const [index,role] of [[0,"doc-footnotes"],[1,"doc-endnotes"]] as const){
      if(index===0&&notes.skipFootnotes)continue;
      const kind=index+1;let items="";
      notes.ordered[index].forEach((id,position)=>{
        const n=position+1,body=bodies.get(id);if(!body)return;
        const content=this.#compactly(()=>this.#body(body,depth));
        const backlinks=Array.from({length:notes.count(id)},(_,k)=>`<a${this.email?this.#style("a"):""} href="#${referenceAnchor(kind,n,k+1)}" role="doc-backlink">↩</a>`).join(" ");
        items+=`<li${this.email?this.#style("li"):""} id="${noteAnchor(kind,n)}">${content}<p${this.email?this.#style("p",[],1):""}>${backlinks}</p></li>`;
      });
      if(items)out+=this.email?`<div role="${role}"${this.#style("div")}><ol${this.#style("ol")}>${items}</ol></div>`:`<section role="${role}"><ol>${items}</ol></section>`;
    }
    return out;
  }
  /** Rust `body`: an element's children as blocks one level down (list depth and ordering as its kind). */
  #body(node:Element,depth:number):string{
    const list=isListContainer(node.type);if(list)this.#listDepth++;const ordered=this.#ordered;this.#ordered=node.type==="breditor/ordered-list";
    try{return this.blocks(node.children,depth+1);}finally{if(list)this.#listDepth--;this.#ordered=ordered;}
  }
  #notes(nodes:readonly Node[]):string{
    // Opt-in footnote extension: each reference's anchor is followed by its numbered marker.
    if(!hasFootnotes(nodes))return this.#ruby(nodes);
    return footnoteUnits(nodes,()=>this.b.loss("removed-content")).map(unit=>unit.kind==="nodes"?this.#ruby(unit.nodes):this.#ruby(unit.runs)+this.marker(unit.footnote)).join("");
  }
  /** One numbered `<sup><a>` reference marker; the note is listed by `notesSection`. */
  /** Record one note and return its number (Markdown `[^N]` markers share the numbering). */
  noteNumber(footnote:Footnote):number{this.notes.push(footnote.text);return this.notes.length;}
  marker(footnote:Footnote):string{
    const n=this.noteNumber(footnote);
    return `<sup id="${footnoteRefId(n)}"><a${this.email?this.#style("a"):""} href="#${footnoteNoteId(n)}" role="doc-noteref">${n}</a></sup>`;
  }
  /** The notes list after the content (empty without footnotes), with a back-link to each reference. */
  notesSection():string{
    if(!this.notes.length)return "";
    const items=this.notes.map((text,i)=>`<li${this.email?this.#style("li"):""} id="${footnoteNoteId(i+1)}"><p${this.email?this.#style("p",[],1):""}>${t(text)} <a${this.email?this.#style("a"):""} href="#${footnoteRefId(i+1)}" role="doc-backlink">↩</a></p></li>`).join("");
    return this.email?`<div role="doc-endnotes"${this.#style("div")}><ol${this.#style("ol")}>${items}</ol></div>`:`<section class="footnotes" role="doc-endnotes"><ol>${items}</ol></section>`;
  }
  #ruby(nodes:readonly Node[]):string{
    // Opt-in ruby extension: each group of one equal annotation is one `<ruby>` around its base.
    if(!nodes.some(n=>n.kind==="text"&&n.formats.some(f=>f.type===rubyFormat)))return this.#plain(nodes);
    return rubyUnits(nodes).map(unit=>unit.kind==="nodes"?this.#plain(unit.nodes):`<ruby>${this.#plain(unit.runs)}<rp>(</rp><rt>${t(unit.annotation)}</rt><rp>)</rp></ruby>`).join("");
  }
  #plain(nodes:readonly Node[]):string{
    return this.headingReferences?.render(nodes,plain=>this.#fields(plain))??this.#fields(nodes);
  }
  #fields(nodes:readonly Node[]):string{
    // V6 slice 19: each whole merge field is one span naming the field around its styled label pieces.
    if(!hasMergeField(nodes))return this.#atoms(nodes);
    return fieldUnits(nodes).map(unit=>unit.kind==="nodes"?this.#atoms(unit.nodes)
      :`<span data-merge-field="${a(unit.field.name)}"${unit.field.default!==undefined?` data-default="${a(unit.field.default)}"`:""}>${this.#atoms(unit.pieces)}</span>`).join("");
  }
  #atoms(nodes:readonly Node[]):string{return mentionUnits(nodes).map(unit=>{
    // V4: each whole mention is one inert entity span around its styled pieces; V6 names its prefix.
    // V6 slice 12c: each whole inline formula is one span carrying its source, around its styled pieces.
    if(unit.kind==="math")return `<span class="math-inline" data-breditor-math="${a(unit.source)}">${this.inline(unit.pieces)}</span>`;
    if(unit.kind==="mention")return `<span class="breditor-mention" data-mention-kind="${a(unit.mention.kind)}" data-mention-id="${a(unit.mention.id)}"${unit.mention.prefix!==undefined?` data-mention-prefix="${a(unit.mention.prefix)}"`:""}>${this.inline(unit.pieces)}</span>`;
    const n=unit.node;
    this.#visit();if(n.kind!=="text"){this.b.loss("block-structure");return t(nodeText(n));}
    const formats=scriptResolved(n.formats,this.b);
    let value=t(n.text);for(const f of [...formats].reverse())value=this.#format(value,f,formats);return value;
  }).join("");}
  #format(value:string,f:Literal,run:readonly Literal[]=[]):string {
    const simple:Readonly<Record<string,string>>={"breditor/strong":"strong","breditor-inline/italic":"em","breditor-inline/underline":"u","breditor-inline/strike":"s","breditor-inline/code":"code","breditor-inline/subscript":"sub","breditor-inline/superscript":"sup"};
    const tag=simple[f.type];if(typeof tag==="string")return `<${tag}${tag==="code"?this.#style("code"):""}>${value}</${tag}>`;
    // Email link color yields to an authored text color on the same run.
    const linkStyle=this.email&&!run.some(other=>other.type==="breditor-inline/text-color")?this.#style("a"):"";
    const p=f.properties;
    // V4 internal link `#name`: a fragment link to the exported anchor `bm-<name>`.
    const internal=this.bookmarks?internalLinkOf(f):undefined;
    if(internal!==undefined)return `<a href="#${bookmarkIdPrefix}${a(internal)}"${linkStyle}>${value}</a>`;
    if(f.type==="breditor-inline/link"){
      // Rich V5 owners export with safeLinkV2; a contact link (mailto/tel/sms) always opens in the same window.
      const source=p["breditor-inline/href"],href=typeof source==="string"?safeUrl(source,linkPolicyOf(this.options)):null;
      if(!href){this.b.loss("unsafe-link");return value;}
      if(href!==source)this.b.loss("style-approximation");
      return `<a href="${a(href)}"${p["breditor-inline/new-window"]===true&&!isContactHrefV2(href)?' target="_blank" rel="noopener noreferrer"':""}${linkStyle}>${value}</a>`;
    }
    // V4 text language: only an admitted canonical tag becomes an inert `lang` attribute plus its derived `dir`
    // (docs/RICH_LANGUAGE_V4.md, "Inline direction"); import re-derives `dir`, so V4 HTML round trips exactly.
    // A ruby literal reaching here is outside the annotation policy: the base is kept, the annotation dropped.
    if(f.type===rubyFormat){this.b.loss("removed-content");return value;}
    // V6 explicit run direction (docs/RICH_LANGUAGE_V6.md slice 7): with a valid language on the same run the
    // language span carries this `dir` instead of the derived one; otherwise it is its own `<span dir>`.
    if(f.type==="breditor/text-direction"){
      const dir=explicitDirection(f),language=run.some(other=>other.type==="breditor/text-language"&&languageTagDirectionV1(other.properties["breditor/language-tag"])!==null);
      if(dir===null){this.b.loss("unsupported-attribute");return value;}
      return language?value:`<span dir="${dir}">${value}</span>`;
    }
    if(f.type==="breditor/text-language"){const tag=p["breditor/language-tag"],explicit=run.find(other=>other.type==="breditor/text-direction"),dir=(explicit?explicitDirection(explicit):null)??languageTagDirectionV1(tag);if(languageTagDirectionV1(tag)!==null&&dir!==null)return `<span lang="${a(tag as string)}" dir="${dir}">${value}</span>`;this.b.loss("unsupported-attribute");return value;}
    const rgb=p["breditor-inline/rgb24"],pixels=p["breditor-inline/pixels"],family=p["breditor-inline/family"];
    // Highlight is semantic `<mark>` around a `<span>` with the exact colour: producers that ignore `<mark>` styles
    // (LibreOffice) keep the span's background, and import reads the pair back as one highlight.
    // `color:inherit` cancels the UA `mark{color:MarkText}` so uncoloured text keeps its surrounding colour.
    if(["breditor-inline/text-color","breditor-inline/background-color"].includes(f.type)&&typeof rgb==="number"&&Number.isInteger(rgb)&&rgb>=0&&rgb<=0xffffff){const hex=rgb.toString(16).padStart(6,"0");return f.type==="breditor-inline/text-color"?`<span style="color:#${hex}">${value}</span>`:`<mark${run.some(other=>other.type==="breditor-inline/text-color")?"":' style="color:inherit"'}><span style="background-color:#${hex}">${value}</span></mark>`;}
    if(f.type==="breditor-inline/text-size"&&typeof pixels==="number"&&Number.isInteger(pixels)&&pixels>=8&&pixels<=96)return `<span style="font-size:${pixels}px">${value}</span>`;
    if(f.type==="breditor-inline/font-family"&&typeof family==="number"&&Number.isInteger(family)&&family>=1&&family<=4)return `<span style="font-family:${(this.email?emailFamilies:families)[family]}">${value}</span>`;
    // A host converter for an extension mark (docs/EXTENSION_SDK.md): `<span class data-…>`; a literal outside its
    // contract, or a mark without a converter, stays the documented `unsupported-style` loss.
    const mark=extensionMarksOf(this.options).byFormat.get(f.type);
    if(mark){const attributes=extensionMarkAttributes(mark,f);if(attributes)return `<span class="${a(mark.className)}"${attributes.map(([name,raw])=>` ${name}="${a(raw)}"`).join("")}>${value}</span>`;}
    this.b.loss("unsupported-style");return value;
  }
  /** V4 bookmark: `id="bm-<name>"` from an admitted name only. */
  #contents(node:Element):string {
    const stored=property(node,"max-level"),max=typeof stored==="number"&&Number.isInteger(stored)&&stored>=1&&stored<=6?stored:undefined;
    let items="";
    for(const heading of this.contents??[]){
      if(heading.level>(max??6))continue;
      // A heading's bookmark anchor when bookmarks are exported, else its `toc-` id.
      const target=heading.bookmark!==undefined&&this.bookmarks?`${bookmarkIdPrefix}${heading.bookmark}`:`toc-${heading.block}`;
      items+=`<li data-level="${heading.level}"><a href="#${a(target)}">${t(heading.text)}</a></li>`;
    }
    return `<nav data-breditor-table-of-contents${max===undefined?"":` data-max-level="${max}"`}><ol>${items}</ol></nav>`;
  }
  #anchor(node:Element):string {
    const name=property(node,"bookmark");if(name===undefined||!this.bookmarks)return "";
    if(!isBookmarkName(name))fail("native-admission");return ` id="${bookmarkIdPrefix}${a(name)}"`;
  }
  #layout(node:Element,tag:string,variant=0):string {
    const style=["white-space:pre-wrap"],align=property(node,"block-align"),dir=property(node,"block-direction"),indent=property(node,"block-indent"),height=property(node,"line-height-percent");
    if(typeof align==="number"&&Number.isInteger(align)&&align>=1&&align<=6){
      // Email: a physical fallback precedes logical `start`/`end` for clients without logical values.
      // It follows the block's own direction, else the inherited page direction; an `auto` direction
      // is resolved only by the client, so it gets no fallback.
      const direction=dir===1?"ltr":dir===2?"rtl":dir===3?"auto":this.emailDirection;
      if(this.email&&(align===1||align===3)&&direction!=="auto")style.push(`text-align:${(align===1)===(direction==="ltr")?"left":"right"}`);
      style.push(`text-align:${["","start","center","end","justify","left","right"][align]}`);
    }
    if(typeof dir==="number"&&Number.isInteger(dir)&&dir>=1&&dir<=3){if(dir!==3)style.push(`direction:${dir===1?"ltr":"rtl"}`);
      // Email: `text-align` is inherited (the layout cell and table cells align physically), so a block with
      // its own direction and no alignment repeats its own start right after `direction`, where only this
      // fallback is written; the email importer removes it there.
      if(this.email&&dir!==3&&style.length===2)style.push(`text-align:${dir===1?"left":"right"}`);}
    if(typeof indent==="number"&&Number.isInteger(indent)&&indent>=0&&indent<=12){
      // Email: a physical margin precedes the logical one, which Gmail drops; it follows the same direction
      // as the alignment fallback (none for `auto`), and the email importer removes it.
      const side=dir===1?"left":dir===2?"right":dir===3?undefined:this.emailDirection==="rtl"?"right":this.emailDirection==="ltr"?"left":undefined;
      if(this.email&&side)style.push(`margin-${side}:${indent*2}em`);
      style.push(`margin-inline-start:${indent*2}em`);
    }
    if(typeof height==="number"&&Number.isInteger(height)&&height>=100&&height<=300)style.push(`line-height:${height}%`);
    // Email also repeats an explicit direction as `dir`, which clients that drop CSS `direction` keep.
    const dirAttribute=dir===3?' dir="auto"':this.email&&(dir===1||dir===2)?` dir="${dir===1?"ltr":"rtl"}"`:"";
    return `${this.#style(tag,style,variant)}${dirAttribute}`;
  }
  blocks(nodes:readonly Node[],depth=0):string {
    if(depth>limits.depth)failLimit("depth");return nodes.map(node=>{
      this.#visit();if(node.kind==="text"){this.b.loss("block-structure");return t(node.text);}
      const list=isListContainer(node.type),body=()=>{if(list)this.#listDepth++;const ordered=this.#ordered;this.#ordered=node.type==="breditor/ordered-list";try{return this.blocks(node.children,depth+1);}finally{if(list)this.#listDepth--;this.#ordered=ordered;}};
      const markup=(():string=>{switch(node.type){
        // V6 slice 18: the notes container is written after the content.
        case notesKind:return "";
        case "breditor/paragraph":return `<p${this.#anchor(node)}${this.#layout(node,"p",this.#compact?1:0)}>${this.inline(node.children)}</p>`;
        case "breditor/heading":{const rank=property(node,"level");if(typeof rank!=="number"||!Number.isInteger(rank)||rank<1||rank>6)fail("native-admission");
          // A document with a contents block gives every heading a navigation target.
          let anchor=this.#anchor(node);const id=property(node,"block-id");
          if(typeof id==="string"){
            const reference=this.headingReferences?.anchor(id);
            if(reference!==undefined)anchor=reference;
            else if(!anchor&&this.contents!==undefined)anchor=` id="toc-${a(id)}"`;
          }
          return `<h${rank}${anchor}${this.#layout(node,`h${rank}`)}>${this.inline(node.children)}</h${rank}>`;}
        // V6: the document title is a marked level-1 heading of plain text.
        case "breditor/document-title":return `<h1 data-breditor-document-title${this.#style("h1")}>${this.inline(node.children)}</h1>`;
        case "breditor/blockquote":return `<blockquote${this.#style("blockquote")}>${body()}</blockquote>`;
        // V6 slice 17: a General HTML block is its sealed element around its flow.
        case htmlBlockKind:{const name=property(node,"html-name");if(!isHtmlBlockName(name))fail("native-admission");
          if(!this.#keepsElement(name)){this.b.loss("html-feature");return body();}
          return `<${name}>${body()}</${name}>`;}
        // V6 slice 19: a template slot is a marked `div` around its flow.
        case templateSlotKind:{const slot=slotOf(node);if(!slot)fail("native-admission");
          return `<div data-template-slot="${a(slot.name)}" data-label="${a(slot.label)}"${slot.required?" data-required":""}>${body()}</div>`;}
        // V4 section: native disclosure; `open` only from the admitted `true` flag.
        case "breditor/details":{const open=property(node,"details-open");if(open!==undefined&&open!==true||node.children[0]?.kind!=="element"||node.children[0].type!=="breditor/details-summary")fail("native-admission");return `<details${open===true?" open":""}${this.#style("details")}>${body()}</details>`;}
        case "breditor/details-summary":{
          const preserve=/^ | $| {2}|[\t\n\f\r]/.test(nodeText(node));
          return `<summary${this.#style("summary",preserve?["white-space:pre-wrap"]:[])}>${this.inline(node.children)}</summary>`;
        }
        case "breditor/code-block":{const language=property(node,"language");return `<pre${this.#anchor(node)}${this.#layout(node,"pre")}><code${typeof language==="string"?` class="language-${a(language)}"`:""}>${t(nodeText(node))}</code></pre>`;}
        case "breditor/horizontal-rule":return `<hr${this.#style("hr")}>`;
        // V4 page break: an empty block forcing a page after it (modern and legacy CSS spellings).
        case "breditor/page-break":return '<div style="break-after:page;page-break-after:always"></div>';
        // V6 contents block: one `<li>` per current heading up to `max-level` (entries are never stored).
        case "breditor/table-of-contents":return this.#contents(node);
        // V6 slice 16: a block comment writes its admitted comment data back as a comment.
        case htmlCommentKind:{const text=property(node,"comment-text");if(!isHtmlCommentText(text))fail("native-admission");return this.#commentMarkup(text)??"";}
        // V6 slice 12: links, media elements, code blocks or the sanitized snippet (Rust `embed`).
        case "breditor/embed":return this.#embed(node);
        // V6 slice 15: the opaque custom block form, any kind (Rust `custom_block`).
        case "breditor/custom-block":return this.#customBlock(node);
        // V6 slice 21: the board's deterministic SVG in a marked figure with its title (Rust `whiteboard`).
        case "breditor/whiteboard":return this.#whiteboard(node);
        // The default bullet cycle (disc, circle, square) as CSS where browsers stop cycling (depth 3+).
        // A rich V6 stored marker always wins over the cycle.
        case "breditor/bullet-list":{
          const stored=property(node,"bullet-style");
          if(stored!==undefined&&(typeof stored!=="number"||!Number.isInteger(stored)||stored<1||stored>3))fail("native-admission");
          const marker=typeof stored==="number"?bulletMarkers[stored-1]:explicitBulletMarker(this.#listDepth);
          return `<ul${this.#style("ul",marker!==undefined?[`list-style-type:${marker}`]:[])}>${body()}</ul>`;
        }
        case "breditor/ordered-list":{
          const start=property(node,"start"),style=property(node,"list-style"),reversed=property(node,"list-reversed"),legal=property(node,"list-legal");
          if(legal!==undefined&&legal!==true)fail("native-admission");
          if(typeof start!=="number"||!Number.isSafeInteger(start)||start<1)fail("native-admission");
          // V4 numbering is emitted only from admitted closed values: an HTML `type` token and `reversed`.
          if(style!==undefined&&(typeof style!=="number"||!Number.isInteger(style)||style<1||style>6)||reversed!==undefined&&reversed!==true)fail("native-admission");
          // Email repeats an admitted marker style as CSS, which wins over `type` on re-import too. Rich V6
          // `decimal-leading-zero` has no `type` token, so it is CSS only.
          const marker=typeof style==="number"&&(style===6||this.email&&style>1)?[`list-style-type:${["","decimal","lower-alpha","upper-alpha","lower-roman","upper-roman","decimal-leading-zero"][style]}`]:[];
          return `<ol start="${start}"${typeof style==="number"&&style<6?` type="${["1","a","A","i","I"][style-1]!}"`:""}${reversed===true?" reversed":""}${legal===true?' data-breditor-list-legal=""':""}${this.#style("ol",marker)}>${body()}</ol>`;
        }
        case "breditor/task-list":return `<ul${this.#style("ul",[],1)}>${body()}</ul>`;
        case "breditor/list-item":{
          // A rich V6 explicit ordinal is written only inside an ordered list (HTML `<li value>`).
          const value=property(node,"list-item-value");
          if(value!==undefined&&(typeof value!=="number"||!Number.isSafeInteger(value)||value<1))fail("native-admission");
          // A rich V6 skip item (only child one nested list) shows no marker of its own.
          return `<li${this.#ordered&&typeof value==="number"?` value="${value}"`:""}${this.#style("li",isSkipItem(node)?["list-style-type:none"]:[])}>${this.#compactly(body)}</li>`;
        }
        case "breditor/task-item":{const first=node.children[0];if(first?.kind!=="element"||!['breditor/paragraph','breditor/heading'].includes(first.type))fail("native-admission");return `<li${this.#style("li")}><input type="checkbox" disabled${property(node,"checked")===true?" checked":""}${this.#style("input")}>${this.#compactly(body)}</li>`;}
        case "breditor/image":return this.#image(node,depth);
        case "breditor/table":return this.#table(node,depth);
        default:this.b.loss("unsupported-element");return body();
      }})();
      // V6 slice 17: a carrier's stored attributes join its own start tag.
      const carrier=carrierTag(node);
      return carrier?this.#generalAttributes(markup,carrier[0],carrier[1],node):markup;
    }).join("");
  }
  /** Merge a carrier's stored attribute list into its first start tag (Rust `general_attributes`). */
  #generalAttributes(markup:string,tag:string,element:string,node:Element):string{
    const stored=property(node,"html-attributes");if(stored===undefined)return markup;
    if(typeof stored!=="string"||!isValidHtmlAttributes(element,stored))fail("native-admission");
    if(this.generalHtml==="drop"||node.type===htmlBlockKind&&!this.#keepsElement(element)){this.b.loss("html-feature");return markup;}
    const [merged,skipped]=mergeStartTag(markup,tag,stored);
    for(let n=0;n<skipped;n++)this.b.loss("html-feature");
    return merged;
  }
  imageUrl(node:Element):string|undefined {
    // V6 slice 6b: a reference image writes its stored URL unchanged (the Rust exporter matches).
    const reference=imageReferenceOf(node.properties);if(reference!==undefined)return reference;
    const prepared=this.preparedImage?.(imageBinding(node));if(prepared!==undefined)return prepared;
    let raw;try{raw=this.options.exportImage?.(imageBinding(node));}catch{fail("asset-policy");}
    if(typeof raw!=="string"){this.b.loss("image-reference");return undefined;}
    const safe=safeUrl(raw);if(!safe){this.b.loss("image-reference");return undefined;}return safe;
  }
  /** Rust `media_url`: only an already canonical host URL is used. */
  #mediaUrl(node:Element,prefix:string):string|undefined {
    const asset=property(node,`${prefix}asset-id`),generation=property(node,`${prefix}asset-generation`);
    if(typeof asset!=="string"||typeof generation!=="string")return undefined;
    let raw;try{raw=this.options.exportImage?.(Object.freeze({asset,generation}));}catch{fail("asset-policy");}
    return typeof raw==="string"&&safeUrl(raw)===raw?raw:undefined;
  }
  /** One custom block: its kind, revision and canonical attributes as data attributes and its fallback as
   * pre-wrapped text, byte-identical to Rust. */
  #whiteboard(node:Element):string {
    let board;try{board=readWhiteboard(node);}catch{return fail("native-admission");}
    if(whiteboardTextClipped(board))this.b.loss("whiteboard-text-wrap");
    const svg=exportWhiteboardSvg(board,{stored:whiteboardStoredProperties(node)});
    return `<figure data-breditor-whiteboard="" data-board-height="${board.height}">${svg}<figcaption>${t(board.title)}</figcaption></figure>`;
  }
  #customBlock(node:Element):string {
    if(!customBlockAdmitted(node.properties))fail("native-admission");
    const kind=property(node,"custom-kind") as string,revision=property(node,"custom-revision") as number,attributes=property(node,"custom-attributes") as string,fallback=property(node,"custom-fallback");
    return `<div class="breditor-custom-block" data-custom-kind="${a(kind)}" data-custom-revision="${revision}" data-custom-attributes="${a(attributes)}" style="white-space:pre-wrap">${typeof fallback==="string"?t(fallback):""}</div>`;
  }
  /** One embed (`data-breditor-embed` names its kind; `title` follows when stored), byte-identical to Rust. */
  #embed(node:Element):string {
    const string=(name:string):string|undefined=>{const value=property(node,name);return typeof value==="string"?value:undefined;};
    const integer=(name:string,min:number,max:number):number|undefined=>{const value=property(node,name);return typeof value==="number"&&Number.isSafeInteger(value)&&value>=min&&value<=max?value:undefined;};
    const kind=string("embed-kind")??fail("native-admission"),title=string("title");
    let attributes=` data-breditor-embed="${a(kind)}"${title!==undefined?` title="${a(title)}"`:""}`;
    // Placement: the built-in alignment and the host style token, re-checked here (Rust `embed`).
    const align=string("align"),style=string("style");
    if(align!==undefined){if(!embedAlignments.includes(align))fail("native-admission");attributes+=` data-breditor-embed-align="${align}"`;}
    if(style!==undefined){if(!embedStyleTokenAdmitted(style))fail("native-admission");attributes+=` data-breditor-embed-style="${style}"`;}
    const width=integer("width",1,4096),height=integer("height",1,4096),size=width!==undefined&&height!==undefined?{width,height}:undefined;
    if(kind==="video"&&string("provider")!==undefined){
      const provider=string("provider")!,media=string("provider-media")??fail("native-admission"),id=string("provider-id")??fail("native-admission");
      const start=integer("start",1,embedMaxStart),url=embedProviderUrl(provider,media,id,start)??fail("native-admission");
      attributes+=` data-provider="${a(provider)}" data-provider-media="${a(media)}" data-provider-id="${a(id)}"`;
      if(start!==undefined)attributes+=` data-start="${start}"`;
      if(property(node,"privacy")===true)attributes+=' data-privacy=""';
      if(size)attributes+=` data-width="${size.width}" data-height="${size.height}"`;
      return `<figure${attributes}><a href="${a(url)}">${t(title??url)}</a></figure>`;
    }
    if(kind==="video"||kind==="audio"){
      const video=kind==="video";
      for(const prefix of ["","poster-","captions-"])for(const field of ["asset-id","asset-generation"]){const value=string(`${prefix}${field}`);if(value!==undefined)attributes+=` data-${prefix}${field}="${a(value)}"`;}
      const language=string("captions-language");if(language!==undefined)attributes+=` data-captions-language="${a(language)}"`;
      attributes+=" controls";
      const src=this.#mediaUrl(node,"");if(src)attributes+=` src="${a(src)}"`;else this.b.loss("media-reference");
      if(video){
        if(string("poster-asset-id")!==undefined){const poster=this.#mediaUrl(node,"poster-");if(poster)attributes+=` poster="${a(poster)}"`;else this.b.loss("media-reference");}
        if(size)attributes+=` width="${size.width}" height="${size.height}"`;
      }
      let track="";
      if(language!==undefined){const url=this.#mediaUrl(node,"captions-");if(url)track=`<track kind="captions" srclang="${a(language)}" src="${a(url)}">`;else this.b.loss("media-reference");}
      return `<${kind}${attributes}>${track}</${kind}>`;
    }
    if(kind==="iframe"){
      const url=string("url")??fail("native-admission");if(title===undefined)fail("native-admission");
      attributes+=` data-url="${a(url)}"`;if(size)attributes+=` data-width="${size.width}" data-height="${size.height}"`;
      return `<figure${attributes}><a href="${a(url)}">${t(title)}</a></figure>`;
    }
    if(kind==="math"||kind==="mermaid"){
      const source=string("source")??fail("native-admission");
      if(kind==="math"&&this.options.equationNumbers===true&&this.markdownBlock)this.b.loss("equation-number");
      else if(kind==="math"&&this.options.equationNumbers===true){const n=++this.#equations;return `<pre${attributes} data-equation-number="${n}"><code class="language-latex">${t(source)}</code><span class="breditor-equation-number">(${n})</span></pre>`;}
      return `<pre${attributes}><code class="language-${kind==="math"?"latex":"mermaid"}">${t(source)}</code></pre>`;
    }
    // The native owner admitted the snippet in the canonical sanitized subset; check it again before writing it.
    if(kind==="html"){const source=string("source");if(source===undefined||!embedHtmlAdmitted(source))fail("native-admission");return `<div${attributes}>${source}</div>`;}
    return fail("native-admission");
  }
  #image(node:Element,depth:number):string {
    const src=this.imageUrl(node),alt=stringProperty(node,"alt-text"),caption=node.children.length?this.#compactly(()=>this.blocks(node.children,depth+1)):"";
    const link=imageLink(node,this.b,linkPolicyOf(this.options));
    const target=this.headingReferences?.captionAnchor(property(node,"block-id"))??"";
    if(!src)return `<p${target}${this.#style("p",["white-space:pre-wrap"],this.#compact?1:0)}>${link?`${link.open}${t(alt)}</a>`:t(alt)}</p>${caption}`;
    const width=property(node,"width"),height=property(node,"height"),size=typeof width==="number"&&typeof height==="number"&&Number.isInteger(width)&&Number.isInteger(height)&&width>=1&&height>=1&&width<=4096&&height<=4096?` width="${width}" height="${height}"`:"";
    const sources=this.imageSourceSet&&imageReferenceOf(node.properties)===undefined
      ?this.imageSourceSet(imageBinding(node),width):undefined;
    const responsive=sources?` srcset="${a(sources.srcset)}" sizes="${a(sources.sizes)}"`:"";
    const imageStyle=this.email?` style="${emailImageStyle(size?width as number:undefined)}"`:this.#style("img");
    const image=`<img src="${a(src)}" alt="${a(alt)}"${size}${responsive}${imageStyle}>`;
    return `<figure${target}${this.#style("figure",imageLayoutDeclarations(node,this.email?this.emailDirection==="rtl"?"rtl":"ltr":undefined))}>${link?`${link.open}${image}</a>`:image}${caption?`<figcaption${this.#style("figcaption")}>${caption}</figcaption>`:""}</figure>`;
  }
  #table(node:Element,depth:number):string {
    const elements=node.children.filter((n):n is Element=>n.kind==="element"),last=elements.at(-1);
    // V4 caption: the table's trailing paragraph, exported as the leading <caption>.
    const captionNode=last?.type==="breditor/paragraph"?last:undefined,rows=captionNode?elements.slice(0,-1):elements;
    const columns=property(node,"columns") as {id:string;width:number}[],merges=property(node,"merges") as Record<string,unknown>[];
    if(!Array.isArray(columns)||!Array.isArray(merges))fail("native-admission");if(!rows.length){this.b.loss("table-geometry");return captionNode?this.blocks([captionNode],depth+1):"";}
    for(const c of columns)if(!Number.isInteger(c.width)||c.width<32||c.width>4096)fail("native-admission");
    // Email: a table wider than the content column, or nested in such a table, shrinks with the column.
    const total=columns.reduce((sum,c)=>sum+c.width,0),fluid=this.email&&(this.#fluid>0||total>this.emailColumn);
    if(fluid)this.#fluid++;
    try{return this.#tableMarkup(node,depth,captionNode,rows,columns,merges,fluid,total);}finally{if(fluid)this.#fluid--;}
  }
  #tableMarkup(node:Element,depth:number,captionNode:Element|undefined,rows:Element[],columns:{id:string;width:number}[],merges:Record<string,unknown>[],fluid:boolean,total:number):string {
    const caption=captionNode?`<caption${this.#style("caption",[`caption-side:${captionAbove(node)?"top":"bottom"}`])}>${this.#compactly(()=>this.blocks([captionNode],depth+1))}</caption>`:"";
    const occupied=new Map<string,{r:number;c:number;rs:number;cs:number}>(),rowIds=rows.map(r=>stringProperty(r,"row-id")),columnIds=columns.map(c=>c.id);
    for(const merge of merges){const r=rowIds.indexOf(String(merge["first-row"])),endR=rowIds.indexOf(String(merge["last-row"])),c=columnIds.indexOf(String(merge["first-column"])),endC=columnIds.indexOf(String(merge["last-column"]));if(r<0||c<0||endR<r||endC<c)fail("native-admission");const bounds={r,c,rs:endR-r+1,cs:endC-c+1};for(let y=r;y<=endR;y++)for(let x=c;x<=endC;x++)occupied.set(`${y}:${x}`,bounds);}
    // V6 slice 5: an email layout table draws no grid (its cells drop the grid line, the table writes `border="0"`).
    const layout=isLayoutTable(node);
    const cells=rows.map(row=>columnIds.map(column=>row.children.find((n):n is Element=>n.kind==="element"&&property(n,"column-id")===column)??fail("native-admission")));
    const body=rows.map((_row,r)=>`<tr>${columnIds.map((_column,c)=>{
      const merge=occupied.get(`${r}:${c}`);if(merge&&(merge.r!==r||merge.c!==c))return"";
      const cell=cells[r]![c]!,tag=property(cell,"header")===true?"th":"td";
      let content;const sources:Element[]=[];
      if(merge){const partitions:string[]=[];for(let y=r;y<r+merge.rs;y++)for(let x=c;x<c+merge.cs;x++){const source=cells[y]![x]!;sources.push(source);partitions.push(`<div data-breditor-cell-partition="1" data-breditor-cell-row="${y-r}" data-breditor-cell-column="${x-c}" data-breditor-cell-header="${property(source,"header")===true?1:0}">${this.#compactly(()=>this.blocks(source.children,depth+1))}</div>`);}content=partitions.join("");}
      else{sources.push(cell);content=this.#compactly(()=>this.blocks(cell.children,depth+1));}
      const align=cellAlignment(sources);
      // V6 slice 4: the master cell's stored presentation (a merged region shares it).
      const look=presentationDeclarations(cell,true);
      // Email clients that ignore CSS on cells still read the legacy attributes.
      const legacyLook=this.email?look.map(d=>d.startsWith("vertical-align:")?` valign="${d.slice(15)}"`:d.startsWith("background-color:")?` bgcolor="${d.slice(17)}"`:"").join(""):"";
      const markup=`<${tag}${merge?` rowspan="${merge.rs}" colspan="${merge.cs}"`:""}${legacyLook}${this.#style(tag,[...(align?[`text-align:${align}`]:[]),...look],tag==="td"?emailCellVariant(fluid,layout):fluid?1:0)}>${content}</${tag}>`;
      // V6 slice 17: the anchor cell's stored attributes; a covered source's are lost.
      for(const source of sources)if(source!==cell&&property(source,"html-attributes")!==undefined)this.b.loss("html-feature");
      return this.#generalAttributes(markup,tag,"td",cell);
    }).join("")}</tr>`).join("");
    const legacy=this.email?emailTableAttributes.map(([name,value])=>` ${name}="${layout&&name==="border"?"0":value}"`).join(""):"";
    const look=presentationDeclarations(node,false),style=fluid?` style="${emailFluidTableStyle(total,look)}"`:this.#style("table",look);
    const cols=columns.map(c=>`<col width="${c.width}"${fluid?` style="${emailFluidColumnStyle(c.width,total)}"`:""}>`).join("");
    return `<table${this.headingReferences?.captionAnchor(property(node,"block-id"))??""}${layout?' role="presentation"':""}${legacy}${style}>${caption}<colgroup>${cols}</colgroup><tbody>${body}</tbody></table>`;
  }
}
const cellAlignments:Readonly<Record<number,string>>={2:"center",4:"justify",5:"left",6:"right"};
/**
 * The cell-level `text-align` of one exported cell: the alignment every text block in its source cells
 * shares, when it is physical or center/justify. Rich V4 stores horizontal alignment only on the cell's
 * text blocks (which keep their own `text-align`); the cell copy is for spreadsheet and email readers that
 * look at the `<td>`. Logical start/end, inheritance or mixed values add nothing, so re-import is exact.
 */
export function cellAlignment(cells:readonly Element[]):string|undefined {
  let value:unknown,uniform=true;
  const walk=(nodes:readonly Node[])=>{for(const n of nodes){if(n.kind!=="element"||!uniform)continue;
    if(n.type==="breditor/paragraph"||n.type==="breditor/heading"||n.type==="breditor/code-block"){const own=property(n,"block-align");if(own===undefined||value!==undefined&&own!==value)uniform=false;else value=own;}
    else walk(n.children);}};
  walk(cells.flatMap(cell=>cell.children));
  return uniform&&typeof value==="number"?cellAlignments[value]:undefined;
}
/** V4 image link: the opening `<a>` from admitted canonical values only (link wraps the image, not the caption).
 * A stored target admitted only by the frozen document subset (e.g. an `xn--` label that is not real
 * punycode) renders inert, so it is exported without the link and reported as `unsafe-link`. */
export function imageLink(node:Element,b?:Budget,linkPolicy:LinkPolicyVersion=1):{href:string;newWindow:boolean;open:string}|undefined {
  const href=property(node,"image-href"),newWindow=property(node,"image-link-new-window");
  if(href===undefined&&newWindow===undefined)return undefined;
  if(!isImageLinkHrefFor(href,linkPolicy)||newWindow!==undefined&&newWindow!==true||property(node,"decorative")!==false)fail("native-admission");
  if(!isEmittableImageLinkHrefFor(href,linkPolicy)){b?.loss("unsafe-link");return undefined;}
  return {href,newWindow:newWindow===true,open:`<a href="${a(href)}"${newWindow===true&&!isContactHrefV2(href)?' target="_blank" rel="noopener noreferrer"':""}>`};
}
export function imageBinding(node:Element):ImportedAsset {
  return Object.freeze({asset:stringProperty(node,"asset-id"),generation:stringProperty(node,"asset-generation")});
}
/** Ordinary font presets, and email stacks that keep the same generic family first. */
const families=["","system-ui","sans-serif","serif","monospace"] as const;
const emailFamilies=["","system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif","sans-serif","serif","monospace"] as const;
/** Email body: block content with fixed inline decoration only; inline-only transfers become one paragraph. */
export function exportEmailRoot(nodes:Node[],b:Budget,options:InterchangeOptions,kind:"text"|"flow"|"grid",bookmarks=false,
  direction:"ltr"|"rtl"|"auto"="ltr",generalHtml=false,column=emailColumnWidth()):string {
  if(kind==="text")b.loss("block-structure");
  const writer=new HtmlExport(b,options,bookmarks,undefined,true,direction);writer.emailColumn=column;writer.generalHtml=generalHtml?"keep":"drop";writer.contents=contentsHeadings(nodes);writer.richNotes=RichNotes.of(nodes);const result=writer.blocks(nodes)+writer.richNoteSections(nodes)+writer.notesSection();
  if(result.length>limits.outputBytes||bytes(result)>limits.outputBytes)failLimit("outputBytes");return result;
}
export function exportHtmlRoot(nodes:Node[],b:Budget,options:InterchangeOptions,kind:"text"|"flow"|"grid",bookmarks=false,
  preparedImage?:(binding:ImportedAsset)=>string|undefined,imageSourceSet?:(binding:ImportedAsset,width:unknown)=>ResponsiveImageSourceSet|undefined,projectReferences?:typeof projectHeadingReferences):string {
  const writer=new HtmlExport(b,options,bookmarks,preparedImage,false,"ltr",imageSourceSet),wrapper=nodes[0];writer.contents=contentsHeadings(nodes);writer.richNotes=RichNotes.of(nodes);
  writer.headingReferences=projectReferences?.(nodes,b,bookmarks,writer.contents!==undefined,writer.richNotes);
  if(kind==="text"&&(nodes.length!==1||wrapper?.kind!=="element"||wrapper.type!=="breditor/paragraph"))fail("native-admission");
  if(kind==="text"&&wrapper?.kind==="element"&&Object.keys(wrapper.properties).some(k=>k!=="breditor/block-id"))b.loss("block-structure");
  const result=kind==="text"&&wrapper?.kind==="element"?`<span style="white-space:pre-wrap">${writer.inline(wrapper.children)}</span>${writer.richNoteSections(nodes)}${writer.notesSection()}`:writer.blocks(nodes)+writer.richNoteSections(nodes)+writer.notesSection();if(result.length>limits.outputBytes||bytes(result)>limits.outputBytes)failLimit("outputBytes");return result;
}

/** The `dir` token of one V6 `breditor/text-direction` literal (1 ltr, 2 rtl), or `null`. */
function explicitDirection(format:Literal):"ltr"|"rtl"|null{
  const value=format.properties["breditor/direction"];
  return value===1?"ltr":value===2?"rtl":null;
}

/** One heading a V6 contents block lists. */
export interface ContentsHeading {readonly level:number;readonly bookmark:string|undefined;readonly block:string;readonly text:string}
/** `contents_headings`: the headings of `nodes` in reading order when any contents block exists. */
export function contentsHeadings(nodes:readonly Node[]):readonly ContentsHeading[]|undefined {
  const has=(list:readonly Node[]):boolean=>list.some(node=>node.kind==="element"&&(node.type==="breditor/table-of-contents"||has(node.children)));
  if(!has(nodes))return undefined;
  const out:ContentsHeading[]=[];
  const walk=(list:readonly Node[]):void=>{
    for(const node of list){
      if(node.kind!=="element")continue;
      if(node.type==="breditor/heading"){
        const level=property(node,"level"),block=property(node,"block-id"),bookmark=property(node,"bookmark");
        if(typeof level==="number"&&Number.isInteger(level)&&level>=1&&level<=6&&typeof block==="string")
          out.push({level,bookmark:typeof bookmark==="string"?bookmark:undefined,block,text:nodeText(node).replaceAll("\n"," ")});
      }else walk(node.children);
    }
  };
  walk(nodes);return out;
}
