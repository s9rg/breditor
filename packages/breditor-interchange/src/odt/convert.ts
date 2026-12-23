/**
 * Native rich document → OpenDocument Text (ODF 1.3) `content.xml` body. Pure, synchronous and
 * deterministic: automatic style names, list styles, frame and note ids and picture names are assigned
 * in document order, and no clock, randomness or environment value is read. It reads the same validated
 * native node records as the DOCX writer (`../docx/convert.ts`), and every feature without a faithful
 * ODF representation reports an aggregated loss; nothing is silently dropped.
 */
import {holdsGeneralHtml} from "../general_html.js";
import {fail} from "../budget.js";
import {bulletMarkers} from "../bullet_markers.js";
import {FILE_LINK_POLICY,safeUrl} from "../safe_url.js";
import {isCanonicalLanguageTagV1} from "../language_tag.js";
import {isEmittableImageLinkHrefFor} from "../image_link_href.js";
import {mentionUnits} from "../mention.js";
import {rubyAnnotationOf,rubyFormat} from "../ruby.js";
import {footnoteFormat,footnoteOf} from "../footnote.js";
import {noteReferenceFormat,notesKind,referenceOf,RichNotes,sameReference,storedNotes} from "../notes.js";
import {bookmarkAnchorFormat,bookmarkProperty,internalLinkOf,isBookmarkName} from "../bookmark.js";
import {checkNode,docxLimits as odtLimits,esc,escAttr,LossLedger,textOf,type DocxImageBinding,type JsonElement,type JsonNode,type JsonText} from "../docx/convert.js";
import {sniffImage,type SniffedImage} from "../docx/image.js";
import {embedFallbackText} from "../embed.js";
import {fieldUnits,hasMergeField,mergeFieldFormat,slotOf,templateSlotKind,type FieldValue} from "../templates.js";
import {whiteboardFallback} from "../whiteboard_fallback.js";
import {captionSequenceMarker,captionSequences,countedSequences,hasHeadingReference,headingLabel,headingReferenceUnits,isHeadingReference,piecesForHeadingLink,referenceOf as crossReferenceOf,validHeadingId,withoutHeadingLinks,type CaptionLabel,type CaptionSequences,type HeadingReference} from "../heading_cross_references.js";
import type {Element as WireElement,Node as WireNode,Text as WireText} from "../wire.js";
import {MediaContentIndex} from "../media_content.js";
export {odtLimits};
type Literal=JsonText["formats"][number];
interface HeadingTarget {readonly node:JsonElement;readonly ordinal:number;emitted?:{index:number;text:string;safe:boolean}}
interface HeadingField {readonly reference:HeadingReference;readonly pieces:readonly WireText[]}
const headingFieldMarker=/<!--BreditorXref(field|start|end|seq)([0-9]+)-->/gu;
/** ODF `text:reference-format` by stored display: text, number (a note's citation), page, above or below. */
const referenceFormats=["","text","number","page","direction"] as const;
const headingFieldMarkup=/<text:(?:bookmark(?:-ref|-start)?|note(?:-ref)?|database-display|reference-ref|ruby|a|line-break|tab)\b|<!--BreditorXref/u;
const ownedFieldMarks=new Set([mergeFieldFormat,bookmarkAnchorFormat,noteReferenceFormat,footnoteFormat,rubyFormat]);
const isRecord=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const prop=(node:JsonElement,name:string):unknown=>node.properties[`breditor/${name}`];
const intIn=(v:unknown,min:number,max:number):v is number=>typeof v==="number"&&Number.isInteger(v)&&v>=min&&v<=max;
const invalidXml=/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;
/** Inches with at most three decimals (deterministic number formatting). */
const inches=(value:number)=>`${Math.round(value*1000)/1000}in`;
const pixelsPerInch=96;
/** Bullet characters for the native disc/circle/square cycle. */
const bulletGlyphs={disc:"\u2022",circle:"\u25e6",square:"\u25aa"} as const;
const alignValue=["","start","center","end","justify","left","right"] as const;
/** List number formats for rich V4/V6 `list-style` 1–6 (decimal-leading-zero has no ODF 1.3 format). */
const numberFormats=["1","a","A","i","I","1"] as const;
interface Ctx {readonly quote:number;readonly level:number;readonly bulletOffset:number}
const rootCtx:Ctx={quote:0,level:-1,bulletOffset:0};
export interface OdtConvertOptions {
  readonly image:((binding:DocxImageBinding)=>Uint8Array|undefined)|undefined;
  /** V6 slice 21: the host rasterizer for a board's SVG (`exportWhiteboardImage`). */
  readonly whiteboardImage?:((svg:string)=>Uint8Array|undefined)|undefined;
  /** Usable text width in inches (page width minus margins); wider images are scaled down. */
  readonly contentWidthInches:number;
}
interface Picture {readonly name:string;readonly data:Uint8Array;readonly image:SniffedImage}
export class OdtWriter {
  readonly losses=new LossLedger();
  readonly pictures:Picture[]=[];
  #styles:string[]=[];#styleKeys=new Map<string,string>();#listStyles:string[]=[];#listKeys=new Map<string,string>();
  #images=new Map<string,Picture|null>();#picturesByContent=new MediaContentIndex<Picture>();#imageBytes=0;#frames=0;#notes=0;#tables=0;#visited=0;#chars=0;
  #bookmarks=new Set<string>();
  /** Bookmarks a cross-reference field names: written as a range, so a Writer text reference reproduces their text. */
  #referencedBookmarks=new Set<string>();
  #headings=new Map<string,HeadingTarget|null>();
  #headingFields:HeadingField[]|undefined;
  #headingDestinations=0;
  /** Caption ranges the document's fields name (`caption:` targets), by table or image block. */
  #captions=new Map<string,{index:number;text:string;safe:boolean}>();#wantedCaptions=new Set<string>();
  /** Caption ordinals, and the numbered captions written so far by `captionSequenceMarker` index. */
  #sequences:CaptionSequences|undefined;#seqs:{readonly label:CaptionLabel;readonly ordinal:number;readonly owner:JsonElement}[]=[];
  #headingLosses={loss:(code:"removed-content"|"style-approximation")=>this.losses.add(code)};
  /** Rich V6 notes of the document, the `text:id` of each written note, the note bodies being written, endnotes written. */
  #richNotes:RichNotes|undefined;#writtenNotes=new Map<string,string>();#noteDepth=0;#root:readonly JsonNode[]=[];endnotes=0;
  /** Notes an above/below field names, and the bookmark written at each one's citation. Writer measures a
   * `text:note-ref` direction from the note body (on the page foot), so the field refers to this place instead. */
  #noteDirections=new Set<string>();#noteDirectionBookmarks=new Map<string,string>();
  constructor(readonly options:OdtConvertOptions){}
  /**
   * Rich V6 note reference: the first one of a note is a `text:note` holding its body blocks; a repeated one is a
   * `text:note-ref` to it. ODF notes cannot nest, so a reference inside a note body to a note not yet written is its
   * number as superscript text (`style-approximation`). A dangling reference is a superscript "?" (`note-dangling`).
   */
  #richNote(id:string):string{
    const notes=this.#richNotes;if(!notes)return "";
    const sup=(content:string)=>`<text:span text:style-name="${this.#style("text","T",'<style:text-properties style:text-position="super 58%"/>')}">${content}</text:span>`;
    const number=notes.number(id);if(!number){this.losses.add("note-dangling");return sup("?");}
    const [kind,n]=number,noteClass=kind===1?"footnote":"endnote",written=this.#writtenNotes.get(id);
    if(written!==undefined)return sup(`<text:note-ref text:note-class="${noteClass}" text:reference-format="text" text:ref-name="${written}">${n}</text:note-ref>`);
    if(this.#noteDepth){this.losses.add("style-approximation");return sup(String(n));}
    const name=`${kind===1?"ftn":"edn"}${++this.#notes}`;this.#writtenNotes.set(id,name);if(kind===2)this.endnotes++;
    let place="";
    if(this.#noteDirections.has(id)){const bookmark=`_BreditorNoteRef${this.#notes}`;this.#noteDirectionBookmarks.set(id,bookmark);place=`<text:bookmark text:name="${bookmark}"/>`;}
    const note=storedNotes(this.#root as never).find(stored=>stored.id===id)!.note as unknown as JsonElement;
    this.#noteDepth++;let body:string;try{body=this.blocks(note.children,rootCtx,2);}finally{this.#noteDepth--;}
    return `${place}<text:note text:id="${name}" text:note-class="${noteClass}"><text:note-citation>${n}</text:note-citation><text:note-body>${body}</text:note-body></text:note>`;
  }
  #visit(count=1):void{if((this.#visited+=count)>odtLimits.nodes)fail("resource-limit");}
  #emit(xml:string):string{this.#chars+=xml.length;if(this.#chars>odtLimits.xmlChars)fail("resource-limit");return xml;}
  /** One automatic style per distinct property set, named by family prefix and first use. */
  #style(family:"text"|"paragraph"|"table"|"table-column"|"table-cell",prefix:string,body:string,parent?:string):string {
    const key=`${family}\u0000${parent??""}\u0000${body}`;let name=this.#styleKeys.get(key);
    if(!name){name=`${prefix}${this.#styleKeys.size+1}`;this.#styleKeys.set(key,name);
      this.#styles.push(`<style:style style:name="${name}" style:family="${family}"${parent?` style:parent-style-name="${parent}"`:""}>${body}</style:style>`);}
    return name;
  }
  /** The automatic styles of `content.xml` (text, paragraph, table and list styles) in first-use order. */
  automaticStyles():string{return this.#styles.join("")+this.#listStyles.join("");}

  /** Text with ODF whitespace: a space after a space (or at the start of a paragraph) is `text:s`. */
  #text(text:string,state:{space:boolean}):string {
    let removed=0;const clean=text.replace(/\r\n?/g,"\n").replace(invalidXml,()=>{removed++;return "";});
    if(removed)this.losses.add("removed-content",removed);
    let out="";
    for(const ch of clean){
      if(ch==="\n"){out+="<text:line-break/>";state.space=true;}
      else if(ch==="\t"){out+="<text:tab/>";state.space=false;}
      else if(ch===" "){out+=state.space?'<text:s/>':" ";state.space=true;}
      else{out+=esc(ch);state.space=false;}
    }
    return out.replace(/(?:<text:s\/>){2,}/g,m=>`<text:s text:c="${m.length/9}"/>`);
  }
  #textProperties(formats:readonly Literal[]):string {
    let x="",vert="";
    for(const f of formats){
      const p=f.properties;
      switch(f.type){
        case "breditor/strong":x+=' fo:font-weight="bold" style:font-weight-asian="bold" style:font-weight-complex="bold"';break;
        case "breditor-inline/italic":x+=' fo:font-style="italic" style:font-style-asian="italic" style:font-style-complex="italic"';break;
        case "breditor-inline/underline":x+=' style:text-underline-style="solid" style:text-underline-width="auto" style:text-underline-color="font-color"';break;
        case "breditor-inline/strike":x+=' style:text-line-through-style="solid" style:text-line-through-type="single"';break;
        case "breditor-inline/code":x+=` fo:font-family="'Courier New'" style:font-family-generic="modern" style:font-pitch="fixed"`;break;
        case "breditor-inline/subscript":if(vert==="super")this.losses.add("style-approximation");vert="sub";break;
        case "breditor-inline/superscript":if(vert==="sub")this.losses.add("style-approximation");vert="super";break;
        case "breditor-inline/link":case "breditor/mention":break;
        case "breditor/html-comment-anchor":this.losses.add("html-comment");break;
        case "breditor/html-inline":this.losses.add("html-feature");break;
        case "breditor-inline/text-color":case "breditor-inline/background-color":{
          const rgb=p["breditor-inline/rgb24"];if(!intIn(rgb,0,0xffffff)){this.losses.add("unsupported-style");break;}
          x+=` ${f.type==="breditor-inline/text-color"?"fo:color":"fo:background-color"}="#${rgb.toString(16).padStart(6,"0")}"`;break;
        }
        case "breditor-inline/text-size":{const px=p["breditor-inline/pixels"];if(!intIn(px,8,96)){this.losses.add("unsupported-style");break;}const pt=`${px*0.75}pt`;x+=` fo:font-size="${pt}" style:font-size-asian="${pt}" style:font-size-complex="${pt}"`;break;}
        case "breditor-inline/font-family":{const v=p["breditor-inline/family"];if(!intIn(v,1,4)){this.losses.add("unsupported-style");break;}
          const [name,generic]=([["",""],["Segoe UI","system"],["Arial","swiss"],["Times New Roman","roman"],["Courier New","modern"]] as const)[v]!;x+=` fo:font-family="'${name}'" style:font-family-generic="${generic}"`;break;}
        case "breditor/text-language":{
          const tag=p["breditor/language-tag"];if(!isCanonicalLanguageTagV1(tag)){this.losses.add("unsupported-attribute");break;}
          const parts=(tag as string).split("-"),language=parts[0]!,region=parts.find((part,i)=>i>0&&/^(?:[A-Z]{2}|\d{3})$/.test(part));
          if(parts.length>1+(region?1:0))this.losses.add("style-approximation");
          x+=` fo:language="${language}"${region?` fo:country="${region}"`:""} style:language-asian="${language}"${region?` style:country-asian="${region}"`:""} style:language-complex="${language}"${region?` style:country-complex="${region}"`:""}`;break;
        }
        default:this.losses.add("unsupported-style");
      }
    }
    if(vert)x+=` style:text-position="${vert} 58%"`;
    return x;
  }
  #span(text:string,formats:readonly Literal[],state:{space:boolean}):string {
    const props=this.#textProperties(formats),content=this.#text(text,state);
    if(!props)return content;
    return `<text:span text:style-name="${this.#style("text","T",`<style:text-properties${props}/>`)}">${content}</text:span>`;
  }
  inline(nodes:readonly JsonNode[],state={space:true}):string {
    const fields=this.#headingFields,wire=nodes as readonly WireNode[];
    if(!fields||!hasHeadingReference(wire))return this.#inlineContent(nodes,state);
    for(const node of nodes)checkNode(node);
    return headingReferenceUnits(wire,this.#headingLosses).map(unit=>{
      if(unit.kind==="nodes")return this.#inlineContent(unit.nodes.map(node=>node.kind==="text"?{...node,formats:node.formats.filter(format=>!isHeadingReference(format))}:node),state);
      const {reference,pieces}=unit;
      if(pieces.some(piece=>piece.formats.some(format=>ownedFieldMarks.has(format.type)))){
        this.losses.add("removed-content");
        return this.#inlineContent(withoutHeadingLinks(pieces,this.#headingLosses),state);
      }
      this.#visit(pieces.length);
      const index=fields.length;fields.push({reference,pieces});
      // Encode a following space explicitly, since the selected cache may end with a space.
      state.space=true;
      return `<!--BreditorXreffield${index}-->`;
    }).join("");
  }

  /** Inline content: spans grouped into one `text:a` per contiguous identical link literal. */
  #inlineContent(nodes:readonly JsonNode[],state:{space:boolean}):string {
    const pieces:{text:string;formats:Literal[];pageBreak?:true;field?:FieldValue}[]=[];
    // V6 slice 19: a whole merge field unit is one `text:database-display` of the column `name` showing the label,
    // styled as its first piece (other piece styles report `style-approximation`; a default `removed-content`).
    const units=hasMergeField(nodes as never)?fieldUnits(nodes as never):[{kind:"nodes" as const,nodes:nodes as never}];
    for(const field of units){
      if(field.kind==="field"){
        this.#visit();const first=field.pieces[0]!,formats=first.formats as Literal[];
        if(field.pieces.some(run=>JSON.stringify(run.formats)!==JSON.stringify(first.formats)))this.losses.add("style-approximation");
        if(field.field.default!==undefined)this.losses.add("removed-content");
        pieces.push({text:field.field.label,formats,field:field.field});continue;
      }
    for(const unit of mentionUnits(field.nodes as never,{math:false})){
      if(unit.kind==="mention"){this.losses.add("mention-entity");for(const run of unit.pieces){this.#visit();pieces.push({text:run.text,formats:run.formats as Literal[]});}continue;}
      const n=checkNode(unit.node);this.#visit();
      if(n.kind==="text"){pieces.push({text:n.text,formats:n.formats});continue;}
      if(n.type==="breditor/page-break"){this.losses.add("block-structure");continue;}
      this.losses.add("block-structure");pieces.push({text:textOf(n),formats:[]});
    }
    }
    let out="",group:{key:string;open:string;body:string}|null=null;
    const flush=()=>{if(!group)return;out+=group.open?`${group.open}${group.body}</text:a>`:group.body;group=null;};
    for(let i=0;i<pieces.length;i++){
      const piece=pieces[i]!;if(!piece.text)continue;
      const ruby=piece.formats.find(f=>f.type===rubyFormat),note=piece.formats.find(f=>f.type===footnoteFormat);
      const richLiteral=piece.formats.find(f=>f.type===noteReferenceFormat),rich=richLiteral&&referenceOf(richLiteral);
      const formats=piece.formats.filter(f=>f.type!==rubyFormat&&f.type!==footnoteFormat&&f.type!==noteReferenceFormat);
      const link=formats.find(f=>f.type==="breditor-inline/link"),key=link?JSON.stringify(link):"";
      let open="";
      if(link){
        const internal=internalLinkOf(link);
        if(internal!==undefined){if(this.#bookmarks.has(internal))open=`<text:a xlink:type="simple" xlink:href="#${escAttr(internal)}">`;else this.losses.add("unsafe-link");}
        else{
          const source=link.properties["breditor-inline/href"],href=typeof source==="string"?safeUrl(source,FILE_LINK_POLICY):null;
          if(href===null)this.losses.add("unsafe-link");
          // A contact link (mailto:/tel:/sms:) always opens in the same window, as in HTML export.
          else open=`<text:a xlink:type="simple" xlink:href="${escAttr(href)}"${link.properties["breditor-inline/new-window"]===true&&/^https?:/i.test(href)?' office:target-frame-name="_blank" xlink:show="new"':""}>`;
        }
      }
      if(!group||group.key!==key){flush();group={key,open,body:""};}
      let body:string;
      if(ruby){
        const annotation=rubyAnnotationOf(ruby);
        if(annotation===undefined){this.losses.add("removed-content");body=this.#span(piece.text,formats,state);}
        else body=`<text:ruby><text:ruby-base>${this.#span(piece.text,formats,state)}</text:ruby-base><text:ruby-text>${this.#text(annotation,{space:true})}</text:ruby-text></text:ruby>`;
      }else if(piece.field){
        const props=this.#textProperties(formats);state.space=false;
        const display=`<text:database-display text:table-name="Breditor" text:table-type="table" text:database-name="Breditor" text:column-name="${escAttr(piece.field.name)}">${esc(piece.field.label)}</text:database-display>`;
        body=props?`<text:span text:style-name="${this.#style("text","T",`<style:text-properties${props}/>`)}">${display}</text:span>`:display;
      }else body=this.#span(piece.text,formats,state);
      if(note){
        const value=footnoteOf(note);
        // One note after the last piece of each reference (consecutive pieces share one literal).
        const next=pieces.slice(i+1).find(p=>p.text);const same=next?.formats.find(f=>f.type===footnoteFormat);
        if(value===undefined)this.losses.add("removed-content");
        else if(!same||JSON.stringify(same)!==JSON.stringify(note)){
          const id=++this.#notes;
          body+=`<text:note text:id="ftn${id}" text:note-class="footnote"><text:note-citation>${id}</text:note-citation><text:note-body><text:p text:style-name="Footnote">${this.#text(value.text,{space:true})}</text:p></text:note-body></text:note>`;
        }
      }
      // Rich V6: one note after the last piece of each reference.
      if(rich){
        const next=pieces.slice(i+1).find(p=>p.text),literal=next?.formats.find(f=>f.type===noteReferenceFormat);
        if(!sameReference(literal&&referenceOf(literal),rich))body+=this.#richNote(rich.id);
      }
      group.body+=body;
    }
    flush();return out;
  }
  /** One paragraph or heading with its automatic paragraph style (alignment, direction, indent, line height). */
  #paragraph(node:JsonElement|undefined,named:string,content:string,ctx:Ctx,options:{heading?:number;breakBefore?:boolean}={}):string {
    let props="";
    if(node){
      const align=prop(node,"block-align"),dir=prop(node,"block-direction"),indent=prop(node,"block-indent"),height=prop(node,"line-height-percent");
      if(align!==undefined){if(intIn(align,1,6))props+=` fo:text-align="${alignValue[align]}"`;else this.losses.add("unsupported-attribute");}
      if(dir===1)props+=' style:writing-mode="lr-tb"';
      else if(dir===2)props+=' style:writing-mode="rl-tb"';
      else if(dir===3){props+=' style:writing-mode="page"';this.losses.add("style-approximation");}
      else if(dir!==undefined)this.losses.add("unsupported-attribute");
      const level=indent===undefined?0:intIn(indent,0,12)?indent:(this.losses.add("unsupported-attribute"),0);
      if(level||ctx.quote)props+=` fo:margin-${dir===2?"right":"left"}="${inches(0.5*(level+ctx.quote))}"`;
      if(height!==undefined){if(intIn(height,100,300))props+=` fo:line-height="${height}%"`;else this.losses.add("unsupported-attribute");}
    }else if(ctx.quote)props+=` fo:margin-left="${inches(0.5*ctx.quote)}"`;
    if(options.breakBefore)props+=' fo:break-before="page"';
    const parent=ctx.quote&&named==="Standard"?"Quotations":named;
    const style=props?this.#style("paragraph","P",`<style:paragraph-properties${props}/>`,parent):parent;
    const name=node?prop(node,"bookmark"):undefined;
    if(name!==undefined){
      if(!isBookmarkName(name))this.losses.add("unsupported-attribute");
      else if(this.#referencedBookmarks.has(name))content=`<text:bookmark-start text:name="${escAttr(name)}"/>${content}<text:bookmark-end text:name="${escAttr(name)}"/>`;
      else content=`<text:bookmark text:name="${escAttr(name)}"/>${content}`;
    }
    return this.#emit(options.heading!==undefined?`<text:h text:style-name="${style}" text:outline-level="${options.heading}">${content}</text:h>`:`<text:p text:style-name="${style}">${content}</text:p>`);
  }
  blocks(nodes:readonly JsonNode[],ctx:Ctx,depth:number):string {
    if(depth>odtLimits.depth)fail("resource-limit");
    let out="",pendingBreak=false;
    for(const raw of nodes){
      const node=checkNode(raw);this.#visit();
      if(node.kind==="text"){this.losses.add("block-structure");out+=this.#paragraph(undefined,"Standard",this.inline([node]),ctx);continue;}
      // A page break becomes `fo:break-before` on the next paragraph (an empty one when nothing follows).
      if(node.type==="breditor/page-break"){if(pendingBreak)out+=this.#paragraph(undefined,"Standard","",ctx,{breakBefore:true});pendingBreak=true;continue;}
      const emitted=this.#block(node,ctx,depth,pendingBreak);
      // The trailing notes container writes its bodies at their references and consumes no break here.
      if(!emitted)continue;
      out+=emitted;pendingBreak=false;
    }
    if(pendingBreak)out+=this.#paragraph(undefined,"Standard","",ctx,{breakBefore:true});
    return out;
  }
  #block(node:JsonElement,ctx:Ctx,depth:number,breakBefore:boolean):string {
    const first=(xml:string)=>breakBefore?this.#paragraph(undefined,"Standard","",ctx,{breakBefore:true})+xml:xml;
    // Rich V6 General HTML: ODF keeps no stored HTML element or attribute.
    if(holdsGeneralHtml(node as never))this.losses.add("html-feature");
    switch(node.type){
      // Rich V6 notes: each body is written at its first reference.
      case notesKind:return "";
      case "breditor/html-block":this.losses.add("html-feature");return first(this.blocks(node.children,ctx,depth+1));
      // V6 slice 19: a template slot is a `text:section` named by the slot (ODF keeps no label or required flag:
      // `unsupported-attribute`); inside a list item, where ODF has no section, its flow (`block-structure`).
      case templateSlotKind:{
        const slot=slotOf(node as never);this.losses.add(slot&&ctx.level<0?"unsupported-attribute":"block-structure");
        const body=this.blocks(node.children,ctx,depth+1);
        return first(slot&&ctx.level<0?`<text:section text:name="${escAttr(slot.name)}">${body}</text:section>`:body);
      }
      case "breditor/paragraph":return this.#paragraph(node,"Standard",this.inline(node.children),ctx,{breakBefore});
      case "breditor/heading":{
        const level=prop(node,"level");
        if(!intIn(level,1,6)){this.losses.add("unsupported-attribute");return this.#paragraph(node,"Standard",this.inline(node.children),ctx,{breakBefore});}
        return this.#paragraph(node,`Heading_20_${level}`,this.#headingTarget(node,this.inline(node.children)),ctx,{heading:level,breakBefore});
      }
      // V6 document title: ODF has no title paragraph role here; it is a level-1 heading.
      case "breditor/document-title":this.losses.add("style-approximation");return this.#paragraph(node,"Heading_20_1",this.inline(node.children),ctx,{heading:1,breakBefore});
      case "breditor/blockquote":return first(this.blocks(node.children,{...ctx,quote:ctx.quote+1},depth+1));
      case "breditor/details":this.losses.add("block-structure");return first(this.blocks(node.children,ctx,depth+1));
      case "breditor/details-summary":return this.#paragraph(node,"Breditor_20_Section_20_Summary",this.inline(node.children),ctx,{breakBefore});
      case "breditor/code-block":{
        if(prop(node,"language")!==undefined)this.losses.add("unsupported-attribute");
        for(const child of node.children){const c=checkNode(child);this.#visit();if(c.kind!=="text"||c.formats.length)this.losses.add("unsupported-style");}
        return this.#paragraph(node,"Preformatted_20_Text",this.#text(textOf(node),{space:true}),ctx,{breakBefore});
      }
      case "breditor/horizontal-rule":return this.#paragraph(undefined,"Horizontal_20_Line","",ctx,{breakBefore});
      // Rich V6 block HTML comment: no ODF construct holds it.
      case "breditor/html-comment":this.losses.add("html-comment");return "";
      // V6 slice 12: ODF has no embed: math/Mermaid source as preformatted text, media as its title and address.
      case "breditor/embed":{this.losses.add("unsupported-element");const fallback=embedFallbackText(node.properties);
        return this.#paragraph(node,fallback.code?"Preformatted_20_Text":"Standard",this.#text(fallback.text,{space:fallback.code}),ctx,{breakBefore});}
      // V6 slice 15: ODF has no custom block: its fallback text as a paragraph.
      case "breditor/custom-block":{this.losses.add("unsupported-element");const fallback=node.properties["breditor/custom-fallback"];
        return this.#paragraph(node,"Standard",this.#text(typeof fallback==="string"?fallback:"",{space:false}),ctx,{breakBefore});}
      // V6 slice 21: ODF gets no drawing: the title as a caption, then the object texts as a list.
      case "breditor/whiteboard":{this.losses.add("whiteboard-drawing");const fallback=whiteboardFallback(node);
        const hook=this.options.whiteboardImage;let bytes:Uint8Array|undefined;
        if(hook){try{bytes=hook(fallback.svg);}catch{fail("asset-policy");}}
        if(bytes!==undefined)return first(this.#image(fallback.picture as JsonElement,ctx,depth,()=>bytes))+this.#paragraph(fallback.caption as JsonElement,"Caption",this.inline(fallback.caption.children as JsonNode[]),ctx)+(fallback.list?this.blocks([fallback.list as JsonElement],ctx,depth+1):"");
        return this.#paragraph(fallback.caption as JsonElement,"Caption",this.inline(fallback.caption.children as JsonNode[]),ctx,{breakBefore})+(fallback.list?this.blocks([fallback.list as JsonElement],ctx,depth+1):"");}
      case "breditor/bullet-list":case "breditor/ordered-list":case "breditor/task-list":return first(this.#list(node,ctx,depth));
      case "breditor/image":return first(this.#image(node,ctx,depth));
      case "breditor/table":return first(this.#table(node,ctx,depth));
      default:{
        this.losses.add("unsupported-element");
        if(node.children.length&&node.children.every(c=>isRecord(c)&&c["kind"]==="text"))return this.#paragraph(node,"Standard",this.inline(node.children),ctx,{breakBefore});
        return first(this.blocks(node.children,ctx,depth+1));
      }
    }
  }
  /**
   * One list style per distinct kind, start and bullet cycle, with all ten ODF levels. A list's level comes
   * from its nesting depth, so the start is written on every level: a nested list with its own style keeps it.
   */
  #listStyle(kind:"bullet"|"number"|"taskOpen"|"taskDone",format:string,start:number,bulletOffset:number):string {
    const key=`${kind}\u0000${format}\u0000${start}\u0000${bulletOffset}`;let name=this.#listKeys.get(key);if(name)return name;
    name=`L${this.#listKeys.size+1}`;this.#listKeys.set(key,name);
    let levels="";
    for(let level=1;level<=10;level++){
      const geometry=`<style:list-level-properties text:list-level-position-and-space-mode="label-alignment"><style:list-level-label-alignment text:label-followed-by="listtab" text:list-tab-stop-position="${inches(0.5*level)}" fo:text-indent="-0.25in" fo:margin-left="${inches(0.5*level)}"/></style:list-level-properties>`;
      if(kind==="number")levels+=`<text:list-level-style-number text:level="${level}" text:style-name="Numbering_20_Symbols" style:num-suffix="." style:num-format="${format}"${start!==1?` text:start-value="${start}"`:""}>${geometry}</text:list-level-style-number>`;
      else{
        const bullet=kind==="taskOpen"?"☐":kind==="taskDone"?"☒":bulletGlyphs[bulletMarkers[(level-1+bulletOffset)%bulletMarkers.length]!];
        levels+=`<text:list-level-style-bullet text:level="${level}" text:style-name="Bullet_20_Symbols" text:bullet-char="${escAttr(bullet)}">${geometry}</text:list-level-style-bullet>`;
      }
    }
    this.#listStyles.push(`<text:list-style style:name="${name}">${levels}</text:list-style>`);
    return name;
  }
  #list(node:JsonElement,ctx:Ctx,depth:number):string {
    const level=ctx.level+1;if(level>=10)this.losses.add("list-numbering");
    let style:string|undefined;
    if(node.type==="breditor/ordered-list"){
      let start=prop(node,"start"),kind=prop(node,"list-style");const reversed=prop(node,"list-reversed");
      if(start===undefined)start=1;
      if(!intIn(start,0,2147483647)){this.losses.add("unsupported-attribute");start=1;}
      if(kind!==undefined&&!intIn(kind,1,6)){this.losses.add("unsupported-attribute");kind=undefined;}
      if(kind===6||reversed===true||prop(node,"list-legal")===true)this.losses.add("list-numbering");
      style=this.#listStyle("number",numberFormats[((kind as number|undefined)??1)-1]!,start as number,0);
    }else if(node.type==="breditor/bullet-list"){
      const stored=prop(node,"bullet-style");
      if(stored!==undefined&&!intIn(stored,1,3))this.losses.add("unsupported-attribute");
      const offset=intIn(stored,1,3)?(((stored as number)-1-level)%bulletMarkers.length+bulletMarkers.length)%bulletMarkers.length:ctx.bulletOffset;
      style=this.#listStyle("bullet","",1,offset);
    }
    let out="";
    for(const raw of node.children){
      const item=checkNode(raw);this.#visit();
      if(item.kind!=="element"||!["breditor/list-item","breditor/task-item"].includes(item.type)){this.losses.add("unsupported-element");out+=`<text:list-item>${this.blocks([item],{...ctx,level},depth+1)}</text:list-item>`;continue;}
      let itemStyle="",value="";
      if(item.type==="breditor/task-item"||node.type==="breditor/task-list"){
        // The checkbox becomes a static ☐/☒ list label (not an interactive form control).
        this.losses.add("style-approximation");itemStyle=` text:style-override="${this.#listStyle(prop(item,"checked")===true?"taskDone":"taskOpen","",1,0)}"`;
      }
      const ordinal=node.type==="breditor/ordered-list"?prop(item,"list-item-value"):undefined;
      if(ordinal!==undefined){if(intIn(ordinal,1,2147483647))value=` text:start-value="${ordinal}"`;else this.losses.add("unsupported-attribute");}
      const body=this.blocks(item.children,{...ctx,level},depth+2);
      out+=`<text:list-item${itemStyle}${value}>${body||'<text:p text:style-name="Standard"/>'}</text:list-item>`;
    }
    return this.#emit(`<text:list${style?` text:style-name="${style}"`:""}>${out}</text:list>`);
  }
  #picture(binding:DocxImageBinding,load:()=>unknown=()=>this.options.image?.(Object.freeze({...binding}))):Picture|null {
    const key=`${binding.asset}\u0000${binding.generation}`,known=this.#images.get(key);if(known!==undefined){if(!known)this.losses.add("image-reference");return known;}
    let bytes:unknown;try{bytes=load();}catch{fail("asset-policy");}
    if(bytes===undefined){this.#images.set(key,null);this.losses.add("image-reference");return null;}
    if(!(bytes instanceof Uint8Array))fail("asset-policy");
    if(bytes.length>odtLimits.imageBytes)fail("resource-limit");
    // Identical bytes (one picture placed twice gets one asset generation per placement) share one package part.
    const same=this.#picturesByContent.find(bytes);if(same){this.#images.set(key,same);return same;}
    if((this.#imageBytes+=bytes.length)>odtLimits.totalImageBytes||this.pictures.length>=odtLimits.images)fail("resource-limit");
    const image=sniffImage(bytes);
    if(!image){this.#images.set(key,null);this.losses.add("image-format");return null;}
    const picture={name:`Pictures/image${this.pictures.length+1}.${image.extension}`,data:new Uint8Array(bytes),image};
    this.pictures.push(this.#picturesByContent.add(picture));this.#images.set(key,picture);return picture;
  }
  #image(node:JsonElement,ctx:Ctx,depth:number,load?:()=>unknown):string {
    const asset=prop(node,"asset-id"),generation=prop(node,"asset-generation"),alt=prop(node,"alt-text")??"",decorative=prop(node,"decorative")===true;
    // V6 slice 6b: a reference image has no packaged bytes; it keeps its alternative text.
    const reference=typeof prop(node,"image-src")==="string";if(reference)this.losses.add("image-reference");
    if(!reference&&(typeof asset!=="string"||typeof generation!=="string")||typeof alt!=="string")fail("invalid-source");
    const href=prop(node,"image-href");let link:string|null=null;
    if(href!==undefined){if(isEmittableImageLinkHrefFor(href,FILE_LINK_POLICY))link=href;else this.losses.add("unsafe-link");}
    const newWindow=prop(node,"image-link-new-window")===true&&link!==null&&/^https?:/i.test(link);
    const anchor=(xml:string)=>link?`<draw:a xlink:type="simple" xlink:href="${escAttr(link)}"${newWindow?' office:target-frame-name="_blank" xlink:show="new"':""}>${xml}</draw:a>`:xml;
    const picture=reference?undefined:this.#picture({asset:asset as string,generation:generation as string},load);
    let content:string;
    if(picture){
      let width=prop(node,"width"),height=prop(node,"height");
      if(!(intIn(width,1,4096)&&intIn(height,1,4096))){width=picture.image.width;height=picture.image.height;}
      let w=(width as number)/pixelsPerInch,h=(height as number)/pixelsPerInch;const max=this.options.contentWidthInches;
      if(w>max){h=h*max/w;w=max;}
      const id=++this.#frames;
      content=anchor(`<draw:frame draw:name="Image${id}" text:anchor-type="as-char" svg:width="${inches(w)}" svg:height="${inches(h)}" draw:z-index="0"><draw:image xlink:href="${picture.name}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad" draw:mime-type="${picture.image.contentType}"/>${decorative||!alt?"":`<svg:desc>${esc(alt.replace(invalidXml,""))}</svg:desc>`}</draw:frame>`);
    }else{
      // Missing or unsupported bytes keep the alternative text (as the link text when linked).
      content=alt?link?`<text:a xlink:type="simple" xlink:href="${escAttr(link)}">${this.#text(alt,{space:true})}</text:a>`:this.#text(alt,{space:true}):"";
    }
    let out=picture||content||node.children.length?this.#paragraph(undefined,"Standard",content,ctx):"";
    for(const [index,raw] of node.children.entries()){
      const child=checkNode(raw);this.#visit();
      out+=child.kind==="element"&&child.type==="breditor/paragraph"?this.#paragraph(child,"Caption",index===0?this.#captionNumber(node)+this.#captionTarget(node,child,this.inline(child.children)):this.inline(child.children),ctx):this.blocks([child],ctx,depth+1);
    }
    return out;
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
    if(rows.length>odtLimits.rows||columns.length>odtLimits.columns||rows.length*columns.length>odtLimits.cells)fail("resource-limit");
    // The caption follows the grid, as Breditor and LibreOffice lay captions out below tables.
    const captionXml=caption?this.#paragraph(caption,"Table",this.#captionNumber(node)+(rows.length&&columns.length?this.#captionTarget(node,caption,this.inline(caption.children)):this.inline(caption.children)),ctx):"";
    if(!rows.length||!columns.length){this.losses.add("table-geometry");return captionXml;}
    if(rows.some(r=>r.type!=="breditor/table-row"))fail("invalid-source");
    const rowIds=rows.map(r=>{const id=prop(r,"row-id");if(typeof id!=="string")fail("invalid-source");return id;}),columnIds=columns.map(c=>c.id);
    for(const row of rows)if(row.children.length!==columnIds.length)fail("invalid-source");
    const cells=rows.map(row=>columnIds.map(column=>row.children.map(checkNode).find((n):n is JsonElement=>n.kind==="element"&&n.type==="breditor/table-cell"&&prop(n,"column-id")===column)??fail("invalid-source")));
    const occupied=new Map<string,{r:number;c:number;rs:number;cs:number}>();
    for(const m of mergesRaw as unknown[]){
      if(!isRecord(m))fail("invalid-source");
      const r=rowIds.indexOf(String(m["first-row"])),er=rowIds.indexOf(String(m["last-row"])),c=columnIds.indexOf(String(m["first-column"])),ec=columnIds.indexOf(String(m["last-column"]));
      if(r<0||c<0||er<r||ec<c)fail("invalid-source");
      const bounds={r,c,rs:er-r+1,cs:ec-c+1};
      for(let y=r;y<=er;y++)for(let x=c;x<=ec;x++){if(occupied.has(`${y}:${x}`))fail("invalid-source");occupied.set(`${y}:${x}`,bounds);}
    }
    const header=(cell:JsonElement)=>prop(cell,"header")===true;
    let headerRows=0;while(headerRows<rows.length&&cells[headerRows]!.every(header))headerRows++;
    const empty=(cell:JsonElement)=>cell.children.every(c=>isRecord(c)&&c["kind"]==="element"&&c["type"]==="breditor/paragraph"&&textOf(c as unknown as JsonElement)==="");
    const id=++this.#tables,width=columns.reduce((s,c)=>s+c.width,0)/pixelsPerInch;
    const tableStyle=this.#style("table","Tb",`<style:table-properties style:width="${inches(width)}" table:align="left"${ctx.quote||ctx.level>=0?` fo:margin-left="${inches(0.5*(ctx.quote+ctx.level+1))}"`:""}/>`);
    const cellStyle=this.#style("table-cell","Tc",'<style:table-cell-properties fo:padding="0.04in" fo:border="0.5pt solid #000000"/>');
    const headerStyle=this.#style("table-cell","Tc",'<style:table-cell-properties fo:padding="0.04in" fo:border="0.5pt solid #000000" fo:background-color="#f2f2f2"/>');
    const cols=columns.map(c=>`<table:table-column table:style-name="${this.#style("table-column","Tcol",`<style:table-column-properties style:column-width="${inches(c.width/pixelsPerInch)}"/>`)}"/>`).join("");
    const row=(r:number)=>{
      let tr="";
      for(let c=0;c<columns.length;c++){
        const m=occupied.get(`${r}:${c}`);
        if(m&&(m.r!==r||m.c!==c)){tr+="<table:covered-table-cell/>";continue;}
        const cell=cells[r]![c]!,isHeader=header(cell);
        if(isHeader&&r>=headerRows)this.losses.add("style-approximation");
        let content=this.blocks(cell.children,{...rootCtx},depth+3);
        if(m)for(let y=m.r;y<m.r+m.rs;y++)for(let x=m.c;x<m.c+m.cs;x++){
          if(y===r&&x===c)continue;const covered=cells[y]![x]!;
          // ODF covered cells may hold content, but consumers hide it; it joins the spanning cell instead.
          if(!empty(covered)){this.losses.add("table-geometry");content+=this.blocks(covered.children,{...rootCtx},depth+3);}
        }
        tr+=`<table:table-cell table:style-name="${isHeader?headerStyle:cellStyle}" office:value-type="string"${m&&m.cs>1?` table:number-columns-spanned="${m.cs}"`:""}${m&&m.rs>1?` table:number-rows-spanned="${m.rs}"`:""}>${content||'<text:p text:style-name="Standard"/>'}</table:table-cell>`;
      }
      return `<table:table-row>${tr}</table:table-row>`;
    };
    let body="";
    if(headerRows)body+=`<table:table-header-rows>${Array.from({length:headerRows},(_,r)=>row(r)).join("")}</table:table-header-rows>`;
    for(let r=headerRows;r<rows.length;r++)body+=row(r);
    return this.#emit(`<table:table table:name="Table${id}" table:style-name="${tableStyle}">${cols}${body}</table:table>`)+captionXml;
  }
  #headingTarget(node:JsonElement,content:string):string {
    const block=prop(node,"block-id"),target=validHeadingId(block)?this.#headings.get(block):undefined;
    if(!this.#headingFields||target?.node!==node)return content;
    const {marked,emitted}=this.#range(node,content);
    target.emitted=emitted;
    return marked;
  }
  /** A table's caption paragraph, or an image's first one, is the range a `caption:` field names. */
  #captionTarget(owner:JsonElement,caption:JsonElement,content:string):string {
    const block=prop(owner,"block-id");
    if(!this.#headingFields||!validHeadingId(block)||!this.#wantedCaptions.has(block)||this.#captions.has(block))return content;
    const {marked,emitted}=this.#range(caption,content);
    this.#captions.set(block,emitted);
    return marked;
  }
  /** A numbered caption starts with a placeholder for "Table 1: " around a `text:sequence`. */
  #captionNumber(owner:JsonElement):string {
    const entry=this.#sequences?.captions.get(owner as WireElement);
    if(!entry||!this.#sequences!.numbered.has(entry.label))return "";
    this.#seqs.push({...entry,owner});
    return captionSequenceMarker(this.#seqs.length-1);
  }
  #range(node:JsonElement,content:string):{marked:string;emitted:{index:number;text:string;safe:boolean}} {
    const text=headingLabel(node as WireElement),index=++this.#headingDestinations;
    // Writer must be able to refresh the same text from this range without capturing fields,
    // controls, or text that the native heading label had to normalize.
    const safe=node.children.every(child=>child.kind==="text")&&textOf(node)===text&&text.replace(invalidXml,"")===text&&!headingFieldMarkup.test(content);
    return {marked:`<!--BreditorXrefstart${index}-->${content}<!--BreditorXrefend${index}-->`,emitted:{index,text,safe}};
  }

  #finishHeadingFields(xml:string):string {
    const fields=this.#headingFields;if(!fields)return xml;
    const aliases=new Map<number,{name:string;range:boolean}>();
    const counted=countedSequences(xml,this.#seqs,this.#sequences?.totals??new Map());
    const sequenceName=(seq:{label:CaptionLabel;ordinal:number})=>`_BreditorSeq${seq.label}${seq.ordinal}`;
    const rendered=fields.map(({reference,pieces})=>{
      const {kind,id,display}=reference,heading=kind==="heading"?this.#headings.get(id):undefined;
      const emitted=kind==="heading"?heading?.emitted:kind==="caption"?this.#captions.get(id):undefined;
      const content=heading&&emitted&&display<=2
        ?piecesForHeadingLink(pieces,reference,{text:emitted.text,ordinal:heading.ordinal},this.#headingLosses)
        :withoutHeadingLinks(pieces,this.#headingLosses);
      const value=esc(content.map(piece=>piece.text).join(""));
      let field:string|undefined;
      if(kind==="note"){
        // A note reference names the written `text:note`; its body text has no reference format.
        const written=this.#writtenNotes.get(id),number=this.#richNotes?.number(id),place=this.#noteDirectionBookmarks.get(id);
        if(written!==undefined&&display===4&&place!==undefined)field=`<text:bookmark-ref text:ref-name="${place}" text:reference-format="direction">${value}</text:bookmark-ref>`;
        else if(written!==undefined&&number&&display>1)field=`<text:note-ref text:note-class="${number[0]===1?"footnote":"endnote"}" text:reference-format="${display===2?"text":referenceFormats[display]}" text:ref-name="${written}">${value}</text:note-ref>`;
      }else if(kind==="bookmark"){
        if(this.#bookmarks.has(id)&&display!==2)field=`<text:bookmark-ref text:ref-name="${escAttr(id)}" text:reference-format="${referenceFormats[display]}">${value}</text:bookmark-ref>`;
      }else if(kind==="caption"&&display===2){
        // A caption's number refers to the value of its counted `text:sequence`.
        const owner=this.#sequences?.owners.get(id),seq=this.#seqs.find(entry=>entry.owner===owner);
        if(seq&&counted.has(seq.label))field=`<text:sequence-ref text:ref-name="${sequenceName(seq)}" text:reference-format="value">${value}</text:sequence-ref>`;
      }else if(emitted&&(emitted.safe||display>2)&&!(kind==="heading"&&display===2)){
        // A text reference refreshes from the range; page and direction need only its place. A heading number
        // has no field: ODF `number` shows the paragraph's list number, and exported headings have none.
        const alias=`_BreditorXref${emitted.index}`;aliases.set(emitted.index,{name:alias,range:emitted.safe});
        field=`<text:bookmark-ref text:ref-name="${alias}" text:reference-format="${referenceFormats[display]}">${value}</text:bookmark-ref>`;
      }
      if(field===undefined){
        this.losses.add("removed-content");
        const state={space:true},text=content.map(piece=>this.#span(piece.text,piece.formats,state)).join("");
        // A bookmark number (a heading ordinal) is its stored value as text linked to the bookmark.
        if(kind==="bookmark"&&display===2&&this.#bookmarks.has(id))return this.#emit(`<text:a xlink:type="simple" xlink:href="#${escAttr(id)}">${text}</text:a>`);
        if(!emitted||kind!=="heading"||display!==2)return this.#emit(text);
        // A heading number is Breditor's ordinal as static text, linked to the emitted heading.
        const alias=`_BreditorXref${emitted.index}`;aliases.set(emitted.index,{name:alias,range:emitted.safe});
        return this.#emit(`<text:a xlink:type="simple" xlink:href="#${alias}">${text}</text:a>`);
      }
      const first=content[0]!,formats=JSON.stringify(first.formats);
      if(content.some(piece=>JSON.stringify(piece.formats)!==formats))this.losses.add("style-approximation");
      const props=this.#textProperties(first.formats);
      return this.#emit(props?`<text:span text:style-name="${this.#style("text","T",`<style:text-properties${props}/>`)}">${field}</text:span>`:field);
    });
    const decls=counted.size?this.#emit(`<text:sequence-decls>${[...counted].map(label=>`<text:sequence-decl text:display-outline-level="0" text:name="${label}"/>`).join("")}</text:sequence-decls>`):"";
    return decls+xml.replace(headingFieldMarker,(_,kind:string,index:string)=>{
      if(kind==="field")return rendered[Number(index)]!;
      if(kind==="seq"){
        const seq=this.#seqs[Number(index)]!;
        if(!counted.has(seq.label))return "";
        return this.#emit(`${seq.label} <text:sequence xmlns:ooow="http://openoffice.org/2004/writer" text:ref-name="${sequenceName(seq)}" text:name="${seq.label}" text:formula="ooow:${seq.label}+1" style:num-format="1">${seq.ordinal}</text:sequence>: `);
      }
      const alias=aliases.get(Number(index));
      if(!alias||(!alias.range&&kind==="end"))return "";
      const tag=alias.range?`text:bookmark-${kind}`:"text:bookmark";
      return this.#emit(`<${tag} text:name="${alias.name}"/>`);
    });
  }

  /** Document body; collect bookmarks and native heading order before writing forward references. */
  body(root:JsonElement):string {
    let ordinal=0,hasFields=false;
    const collect=(node:JsonNode,depth:number):void=>{
      if(depth>odtLimits.depth)return;
      if(node.kind==="text"){
        for(const format of node.formats){
          if(!isHeadingReference(format))continue;
          hasFields=true;const reference=crossReferenceOf(format);
          if(reference?.kind==="caption")this.#wantedCaptions.add(reference.id);
          else if(reference?.kind==="bookmark")this.#referencedBookmarks.add(reference.id);
          else if(reference?.kind==="note"&&reference.display===4)this.#noteDirections.add(reference.id);
        }
        return;
      }
      const name=node.properties[bookmarkProperty];if(isBookmarkName(name))this.#bookmarks.add(name);
      if(node.type==="breditor/heading"){
        ordinal++;const block=prop(node,"block-id");
        if(validHeadingId(block))this.#headings.set(block,this.#headings.has(block)?null:{node,ordinal});
      }
      for(const child of node.children)collect(child,depth+1);
    };
    collect(root,0);
    if(hasFields){this.#headingFields=[];this.#sequences=captionSequences(root as WireElement);}
    this.#root=root.children;this.#richNotes=RichNotes.of(root.children as never);
    const xml=this.blocks(root.children,rootCtx,1),notes=this.#richNotes;
    if(notes){
      // Unreferenced notes are dropped; a note referenced only inside note bodies has no `text:note` of its own.
      const unreferenced=notes.unreferenced();if(unreferenced)this.losses.add("note-unreferenced",unreferenced);
      const unwritten=[...notes.ordered[0],...notes.ordered[1]].filter(id=>!this.#writtenNotes.has(id)).length;if(unwritten)this.losses.add("removed-content",unwritten);
    }
    return this.#finishHeadingFields(xml);
  }
}
