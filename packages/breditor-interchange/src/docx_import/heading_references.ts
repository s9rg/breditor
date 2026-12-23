import {headingReferenceLiteral,validCachedHeading,validHeadingId,type CaptionLabel,type CrossReferenceDisplay,type HeadingReference} from "../heading_cross_references.js";
import {anchorNameOf,bookmarkProperty,isBookmarkName} from "../bookmark.js";
import {isNoteId} from "../notes.js";
import {property,type Element,type Literal,type Node,type Text} from "../wire.js";
import {NS} from "./package.js";
import {wAttr} from "./styles.js";
import {elements,isEl,textOf,type XmlElement} from "./xml.js";

const W=NS.w;
const bookmarkName=/^[A-Za-z_][A-Za-z0-9_]{0,39}$/u;
const fieldInstruction=/^(REF|PAGEREF|NOTEREF)\s+(?:"([A-Za-z_][A-Za-z0-9_]{0,39})"|([A-Za-z_][A-Za-z0-9_]{0,39}))(?=\s|$)(.*)$/iu;
const allowedSwitch=/^(?:\\h|\\n|\\p|\\\*\s*MERGEFORMAT)$/iu;

export const isRefInstruction=(value:string):boolean=>/^(?:REF|PAGEREF|NOTEREF)(?:\s|$)/iu.test(value.trim());

export type WordReferenceField="REF"|"PAGEREF"|"NOTEREF";
/** A REF that returns the bookmark's text, with `\n` its paragraph number (display 2) or with `\p` "above" or
 * "below" (display 4); a PAGEREF (display 3); a NOTEREF for a note's number (2) or with `\p` its direction (4).
 * Other switches stay opaque. */
export function textRefBookmark(instruction:string):{readonly alias:string;readonly display:CrossReferenceDisplay;readonly field:WordReferenceField}|undefined {
  if(instruction.length>256)return undefined;
  const match=fieldInstruction.exec(instruction.trim().replace(/\s+/gu," "));
  if(!match)return undefined;
  const field=match[1]!.toUpperCase() as WordReferenceField;
  const switches=match[4]!.trim().replace(/\\\*\s+MERGEFORMAT/giu,"\\*MERGEFORMAT").split(" ").filter(Boolean);
  if(!switches.every(value=>allowedSwitch.test(value)))return undefined;
  const count=(name:string)=>switches.filter(value=>value.toLowerCase()===name).length;
  const numbers=count("\\n"),relative=count("\\p");
  if(numbers>1||relative>1||count("\\h")>1||numbers+relative>1)return undefined;
  if(field==="PAGEREF"&&numbers+relative)return undefined;
  if(field==="NOTEREF"&&numbers)return undefined;
  const display=field==="PAGEREF"?3:relative?4:field==="NOTEREF"||numbers?2:1;
  return {alias:(match[2]??match[3]!).toLowerCase(),display,field};
}
/** A native heading ordinal: a positive decimal without leading zeros. */
const ordinalText=/^[1-9][0-9]{0,9}$/u;

/** The label of a caption sequence field: `SEQ Table` or `SEQ Figure`, with only the Arabic format, `MERGEFORMAT`
 * and a restart at 1 (`\r 1`) as switches. Other identifiers and switches stay opaque. */
export function captionSequenceLabel(instruction:string):CaptionLabel|undefined {
  if(instruction.length>256)return undefined;
  const match=/^SEQ (Table|Figure)((?: \\\* ?(?:ARABIC|MERGEFORMAT)| \\r 1)*)$/u.exec(instruction.trim().replace(/\s+/gu," "));
  return match?match[1] as CaptionLabel:undefined;
}
/** The separator Word users put between a caption's number and its text: `: `, `. `, ` - `, ` – `, ` — `, a space,
 * or nothing when the caption has no text. */
const captionSeparator=/^(?:[:.] | [-\u2013\u2014] | |$)/u;
type SequencePiece={readonly kind:string;readonly text?:string};
/** The length of a caption's "Table 1: " prefix: the label and a space, the sequence result (a positive decimal),
 * then a separator, all plain text. `undefined` when the paragraph has another shape. */
export function sequencePrefixLength(pieces:readonly SequencePiece[],sequence:{readonly label:CaptionLabel;readonly start:number;readonly end:number}):number|undefined {
  if(!pieces.every(piece=>piece.kind==="text"))return undefined;
  const text=(from:number,to?:number)=>pieces.slice(from,to).map(piece=>piece.text??"").join("");
  const label=text(0,sequence.start),number=text(sequence.start,sequence.end),separator=captionSeparator.exec(text(sequence.end));
  if(label!==`${sequence.label} `||!ordinalText.test(number)||!separator)return undefined;
  return label.length+number.length+separator[0].length;
}
/** The runs of one complex field: `begin`, instruction runs, `separate`, result runs, `end`. Returns its instruction
 * and the index after its `end` run, or `undefined`. */
function complexField(siblings:readonly XmlElement[],from:number):{readonly instruction:string;readonly result:string;readonly next:number}|undefined {
  const charType=(run:XmlElement|undefined)=>{
    if(!run||!isEl(run,W,"r"))return undefined;
    const items=elements(run).filter(item=>!isEl(item,W,"rPr"));
    return items.length===1&&isEl(items[0]!,W,"fldChar")?wAttr(items[0]!,"fldCharType"):undefined;
  };
  const only=(run:XmlElement,local:string)=>{
    const items=elements(run).filter(item=>!isEl(item,W,"rPr"));
    return isEl(run,W,"r")&&items.length>0&&items.every(item=>isEl(item,W,local))?items.map(textOf).join(""):undefined;
  };
  if(charType(siblings[from])!=="begin")return undefined;
  let index=from+1,instruction="",result="";
  for(;index<siblings.length&&charType(siblings[index])===undefined;index++){
    const part=only(siblings[index]!,"instrText");if(part===undefined)return undefined;instruction+=part;
  }
  if(charType(siblings[index])!=="separate")return undefined;
  for(index++;index<siblings.length&&charType(siblings[index])===undefined;index++){
    const part=only(siblings[index]!,"t");if(part===undefined)return undefined;result+=part;
  }
  return charType(siblings[index])==="end"?{instruction,result,next:index+1}:undefined;
}
/** The "Table 1: " layout around a caption sequence field, which sits outside the caption's whole range, and the
 * bookmarks around exactly its field (a caption-number REF's target). */
function captionLayout(paragraph:XmlElement):{readonly prefix:readonly XmlElement[];readonly aliases:readonly string[]} {
  const siblings=elements(paragraph).filter(item=>!isEl(item,W,"pPr")),none={prefix:[],aliases:[]};
  const label=siblings[0]&&isEl(siblings[0],W,"r")?elements(siblings[0]).filter(item=>!isEl(item,W,"rPr")):[];
  if(label.length!==1||!isEl(label[0]!,W,"t"))return none;
  let index=1;
  const start=siblings[index]&&isEl(siblings[index]!,W,"bookmarkStart")?siblings[index++]:undefined;
  const field=complexField(siblings,index);
  const name=captionSequenceLabel(field?.instruction??"");
  if(!field||name===undefined||textOf(label[0]!)!==`${name} `)return none;
  index=field.next;
  const end=siblings[index]&&isEl(siblings[index]!,W,"bookmarkEnd")?siblings[index++]:undefined;
  const aliases:string[]=[],alias:string|undefined=start===undefined?undefined:wAttr(start,"name");
  if(start!==undefined&&end!==undefined&&bookmarkId(start)!==undefined&&bookmarkId(start)===bookmarkId(end)&&alias!==undefined&&bookmarkName.test(alias))aliases.push(alias.toLowerCase());
  const separator=siblings[index],items=separator&&isEl(separator,W,"r")?elements(separator).filter(item=>!isEl(item,W,"rPr")):[];
  const separatorText=items.length===1&&isEl(items[0]!,W,"t")?textOf(items[0]!):"";
  const separate=separatorText!==""&&captionSeparator.exec(separatorText)?.[0]===separatorText;
  return {prefix:siblings.slice(0,separate?index+1:index),aliases};
}

/** Generated aliases are Word anchors, never visible bookmark names in the native document. */
export const privateXrefAlias=(name:string):boolean=>/^_BreditorXref[1-9][0-9]*$/iu.test(name);
const silentBoundary=new Set(["pPr","bookmarkStart","bookmarkEnd","proofErr","permStart","permEnd","commentRangeStart","commentRangeEnd"]);
const bookmarkId=(node:XmlElement):number|undefined=>{
  const id=wAttr(node,"id");
  return id!==undefined&&/^\d{1,10}$/u.test(id)?Number(id):undefined;
};
function count<K>(counts:Map<K,number>,key:K):void{counts.set(key,(counts.get(key)??0)+1);}

/** The generated note mark and its one separating space, which sit outside a first heading range. */
export function noteLayoutPrefix(note:XmlElement):readonly XmlElement[]{
  const first=elements(note)[0];
  if(!first||!isEl(first,W,"p"))return [];
  const [mark,space]=elements(first).filter(item=>!isEl(item,W,"pPr"));
  if(!mark||!space||!isEl(mark,W,"r")||!isEl(space,W,"r"))return [];
  const marker=elements(mark).filter(item=>!isEl(item,W,"rPr")),text=elements(space).filter(item=>!isEl(item,W,"rPr"));
  const name=note.local==="footnote"?"footnoteRef":"endnoteRef";
  return marker.length===1&&isEl(marker[0]!,W,name)&&
    text.length===1&&isEl(text[0]!,W,"t")&&textOf(text[0]!)===" "?[mark,space]:[];
}

function wholeRanges(paragraph:XmlElement,starts:ReadonlyMap<number,number>,ends:ReadonlyMap<number,number>,prefix:readonly XmlElement[]):string[]{
  const siblings=elements(paragraph),tail=new Set<number>();
  const boundary=(item:XmlElement)=>prefix.includes(item)||item.ns===W&&silentBoundary.has(item.local);
  const first=siblings.findIndex(item=>!boundary(item));
  if(first<0)return [];
  let last=siblings.length-1;
  while(boundary(siblings[last]!))last--;
  for(let i=last+1;i<siblings.length;i++){
    const node=siblings[i]!;
    if(!isEl(node,W,"bookmarkEnd"))continue;
    const id=bookmarkId(node);
    if(id!==undefined&&ends.get(id)===1)tail.add(id);
  }
  const names:string[]=[];
  for(let i=0;i<first;i++){
    const node=siblings[i]!;
    if(!isEl(node,W,"bookmarkStart")||wAttr(node,"colFirst")!==undefined||wAttr(node,"colLast")!==undefined)continue;
    const name=wAttr(node,"name"),id=bookmarkId(node);
    if(name!==undefined&&bookmarkName.test(name)&&id!==undefined&&starts.get(id)===1&&tail.has(id)){
      names.push(name.toLowerCase());
    }
  }
  return names;
}

/** Bookmarks around exactly one note reference run: `alias → kind:w:id` (a NOTEREF's target). */
function noteRanges(paragraph:XmlElement,out:Map<string,string>):void {
  const siblings=elements(paragraph);
  for(let i=0;i+2<siblings.length;i++){
    const start=siblings[i]!,run=siblings[i+1]!,end=siblings[i+2]!;
    if(!isEl(start,W,"bookmarkStart")||!isEl(run,W,"r")||!isEl(end,W,"bookmarkEnd")||bookmarkId(start)!==bookmarkId(end))continue;
    const marks=elements(run).filter(item=>!isEl(item,W,"rPr")),name=wAttr(start,"name");
    const mark=marks.length===1?marks[0]!:undefined,id=mark&&wAttr(mark,"id");
    if(name===undefined||!bookmarkName.test(name)||id===undefined)continue;
    if(isEl(mark!,W,"footnoteReference"))out.set(name.toLowerCase(),`1:${id}`);
    else if(isEl(mark!,W,"endnoteReference"))out.set(name.toLowerCase(),`2:${id}`);
  }
}

const pendingFormat="breditor/docx-pending-heading-reference";
interface Pending {readonly alias:string;readonly cached:string;readonly display:CrossReferenceDisplay;readonly field:WordReferenceField}
interface Retained {readonly scope:Element;readonly runs:Text[];split:boolean}
/** What a conversion knows when fields bind: whether the owner admits every target (`targets-v1`), and the
 * imported note id of a Word note (`kind:w:id`). */
export interface DocxReferenceContext {readonly targets:boolean;noteId(key:string):string|undefined}

export class DocxHeadingReferences {
  #names=new Map<string,number>();
  #ranges=new WeakMap<XmlElement,string[]>();
  #destinations=new Map<string,Element>();
  #notes=new Map<string,string>();
  /** Bookmarks around exactly one caption `SEQ` field, by the converted paragraph that holds it. */
  #sequenceRanges=new WeakMap<XmlElement,readonly string[]>();
  #sequenceTargets=new Map<string,Element>();
  /** Converted paragraphs whose "Table 1: " prefix leaves them when they become that label's caption. */
  #sequences=new Map<Element,{readonly label:CaptionLabel;readonly length:number}>();
  #pending=new Map<Literal,Pending>();
  #nextMarker=0;

  indexStory(root:XmlElement,note=false):void {
    const starts=new Map<number,number>(),ends=new Map<number,number>();
    const paragraphs:XmlElement[]=[],pending=[root];
    while(pending.length){
      const node=pending.pop()!;
      if(isEl(node,W,"p"))paragraphs.push(node);
      else if(isEl(node,W,"bookmarkStart")){
        const name=wAttr(node,"name"),id=bookmarkId(node);
        if(name!==undefined&&bookmarkName.test(name))count(this.#names,name.toLowerCase());
        if(id!==undefined)count(starts,id);
      }else if(isEl(node,W,"bookmarkEnd")){
        const id=bookmarkId(node);if(id!==undefined)count(ends,id);
      }
      for(const child of elements(node))pending.push(child);
    }
    // Pair raw Word range IDs in this story before matching any converted heading.
    const prefix=note?noteLayoutPrefix(root):[];
    for(const paragraph of paragraphs){
      const layout=note?undefined:captionLayout(paragraph);
      if(layout?.aliases.length)this.#sequenceRanges.set(paragraph,layout.aliases);
      const names=wholeRanges(paragraph,starts,ends,layout?.prefix.length?[...prefix,...layout.prefix]:prefix);
      if(names.length)this.#ranges.set(paragraph,names);
      if(!note)noteRanges(paragraph,this.#notes);
    }
  }

  /** A converted heading, or a paragraph that may become a table or image caption, owns its whole ranges. */
  heading(paragraph:XmlElement,heading:Element):void {
    for(const alias of this.#ranges.get(paragraph)??[])this.#destinations.set(alias,heading);
    for(const alias of this.#sequenceRanges.get(paragraph)??[])this.#sequenceTargets.set(alias,heading);
  }
  /** A converted paragraph that starts with a caption number prefix of `length` characters. */
  sequence(paragraph:Element,label:CaptionLabel,length:number):void{this.#sequences.set(paragraph,{label,length});}

  marker(alias:string,cached:string,display:CrossReferenceDisplay=1,field:WordReferenceField="REF"):Literal {
    const marker={type:pendingFormat,properties:{"breditor/docx-pending-id":++this.#nextMarker}};
    this.#pending.set(marker,{alias,cached,display,field});
    return marker;
  }

  resolve(root:readonly Element[],loss:()=>void,context:DocxReferenceContext={targets:false,noteId:()=>undefined}):void {
    if(!this.#pending.size&&!this.#sequences.size)return;
    const present=new Set<Element>(),groups=new Map<Literal,Retained>(),changed=new Set<Element>();
    const captions=new Map<Element,string>(),labels=new Map<Element,CaptionLabel>(),notes=new Set<string>(),bookmarks=new Map<string,string|null>();
    const bookmark=(name:unknown)=>{
      if(!isBookmarkName(name))return;
      const key=name.toLowerCase(),known=bookmarks.get(key);
      bookmarks.set(key,known===undefined||known===name?name:null);
    };
    const pending:Node[]=[...root];
    while(pending.length){
      const node=pending.pop()!;
      if(node.kind!=="element")continue;
      present.add(node);
      bookmark(node.properties[bookmarkProperty]);
      const id=property(node,"note-id"),block=property(node,"block-id");
      if(node.type==="breditor/note"&&isNoteId(id))notes.add(id);
      // A table's trailing caption paragraph, or an image's first one.
      const elementsOf=node.children.filter((child):child is Element=>child.kind==="element");
      const caption=node.type==="breditor/table"&&elementsOf.length>1?elementsOf.at(-1):node.type==="breditor/image"?node.children[0]:undefined;
      if(caption?.kind==="element"&&caption.type==="breditor/paragraph"){
        labels.set(caption,node.type==="breditor/table"?"Table":"Figure");
        if(validHeadingId(block))captions.set(caption,block);
      }
      for(const child of node.children){
        if(child.kind==="element"){pending.push(child);continue;}
        bookmark(anchorNameOf(child.formats));
        const marker=child.formats.find(mark=>mark.type===pendingFormat);
        if(!marker)continue;
        changed.add(node);
        const group=groups.get(marker);
        if(group){group.runs.push(child);group.split||=group.scope!==node;}
        else groups.set(marker,{scope:node,runs:[child],split:false});
      }
    }
    // A caption of its sequence's label loses the "Table 1: " prefix: Breditor derives the number. Elsewhere the
    // prefix stays text, as any other field result (`field`).
    const numbered=new Set<Element>();
    for(const [paragraph,{label,length}] of this.#sequences){
      if(context.targets&&present.has(paragraph)&&labels.get(paragraph)===label&&stripPrefix(paragraph,length))numbered.add(paragraph);
      else loss();
    }
    const bind=({alias,cached,display,field}:Pending):HeadingReference|undefined=>{
      if(!context.targets&&(display>2||field!=="REF"))return undefined;
      if(this.#names.get(alias)!==1)return undefined;
      // A REF (or PAGEREF) of the bookmark around exactly a caption's `SEQ` field is that caption's number.
      const sequence=this.#sequenceTargets.get(alias);
      if(sequence!==undefined){
        const owner=numbered.has(sequence)?captions.get(sequence):undefined,code=field==="PAGEREF"?3:display===1?2:display===4?4:undefined;
        return owner!==undefined&&field!=="NOTEREF"&&code!==undefined&&(code!==2||ordinalText.test(cached))?{kind:"caption",id:owner,display:code,cached}:undefined;
      }
      // A NOTEREF (or PAGEREF, or the REF \p Breditor writes for above or below) names the bookmark around a
      // note's one reference mark.
      const noteKey=this.#notes.get(alias);
      if(field==="NOTEREF"||(field==="PAGEREF"||field==="REF"&&display===4)&&noteKey!==undefined&&!this.#destinations.has(alias)){
        const id=noteKey===undefined?undefined:context.noteId(noteKey);
        return id!==undefined&&notes.has(id)&&(display!==2||ordinalText.test(cached))?{kind:"note",id,display,cached}:undefined;
      }
      // A visible Word bookmark the conversion kept is a bookmark target (Word names are case-insensitive).
      const name=context.targets&&!privateXrefAlias(alias)?bookmarks.get(alias):undefined;
      if(typeof name==="string")return {kind:"bookmark",id:name,display,cached};
      const target=this.#destinations.get(alias),id=target&&property(target,"block-id");
      if(!target||!present.has(target))return undefined;
      if(target.type==="breditor/heading")return validHeadingId(id)&&(display!==2||ordinalText.test(cached))?{kind:"heading",id,display,cached}:undefined;
      const owner=captions.get(target);
      return owner!==undefined&&context.targets&&display!==2?{kind:"caption",id:owner,display,cached}:undefined;
    };
    for(const [marker,entry] of this.#pending){
      const group=groups.get(marker);
      const reference=group&&!group.split&&group.runs.map(run=>run.text).join("")===entry.cached?bind(entry):undefined;
      const literal=reference?headingReferenceLiteral(reference):undefined;
      if(!literal)loss();
      for(const run of group?.runs??[]){
        run.formats=run.formats.flatMap(mark=>mark!==marker?[mark]:literal?[literal]:[])
          .sort((a,b)=>a.type<b.type?-1:a.type>b.type?1:0);
      }
    }
    // Downgrading a result may make its boundary runs equal to their neighbors.
    for(const block of changed){
      const children:Node[]=[];
      for(const child of block.children){
        const prior=children.at(-1);
        if(prior?.kind==="text"&&child.kind==="text"&&JSON.stringify(prior.formats)===JSON.stringify(child.formats)){
          prior.text+=child.text;
        }else children.push(child);
      }
      block.children=children;
    }
  }
}

/** Remove a caption's first `length` characters, all plain text without a pending field. */
function stripPrefix(paragraph:Element,length:number):boolean {
  let rest=length,index=0;
  for(;rest>0;index++){
    const node=paragraph.children[index];
    if(node?.kind!=="text"||node.formats.some(mark=>mark.type===pendingFormat))return false;
    rest-=node.text.length;
  }
  if(rest<0){const last=paragraph.children[index-1] as Text;paragraph.children=[{...last,text:last.text.slice(last.text.length+rest)},...paragraph.children.slice(index)];}
  else paragraph.children=paragraph.children.slice(index);
  return true;
}

/** Match the same exact, bounded cached text admitted by native heading fields. */
export function cachedRefText(runs:readonly Text[]):string|undefined {
  let cached="";
  for(const run of runs){if(cached.length+run.text.length>1024)return undefined;cached+=run.text;}
  return validCachedHeading(cached)?cached:undefined;
}
