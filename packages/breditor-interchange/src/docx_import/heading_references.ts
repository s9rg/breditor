import {headingReferenceLiteral,validCachedHeading,validHeadingId} from "../heading_cross_references.js";
import {property,type Element,type Literal,type Node,type Text} from "../wire.js";
import {NS} from "./package.js";
import {wAttr} from "./styles.js";
import {elements,isEl,textOf,type XmlElement} from "./xml.js";

const W=NS.w;
const bookmarkName=/^[A-Za-z_][A-Za-z0-9_]{0,39}$/u;
const fieldInstruction=/^REF\s+(?:"([A-Za-z_][A-Za-z0-9_]{0,39})"|([A-Za-z_][A-Za-z0-9_]{0,39}))(?=\s|$)(.*)$/iu;
const allowedSwitch=/^(?:\\h|\\n|\\\*\s*MERGEFORMAT)$/iu;

export const isRefInstruction=(value:string):boolean=>/^REF(?:\s|$)/iu.test(value.trim());

/** A REF that returns the bookmark's text, or with `\n` its paragraph number (display 2).
 * Other number, page and relative switches stay opaque. */
export function textRefBookmark(instruction:string):{readonly alias:string;readonly display:1|2}|undefined {
  if(instruction.length>256)return undefined;
  const match=fieldInstruction.exec(instruction.trim().replace(/\s+/gu," "));
  if(!match)return undefined;
  const switches=match[3]!.trim().replace(/\\\*\s+MERGEFORMAT/giu,"\\*MERGEFORMAT").split(" ").filter(Boolean);
  if(!switches.every(value=>allowedSwitch.test(value)))return undefined;
  const numbers=switches.filter(value=>/^\\n$/iu.test(value)).length;
  if(numbers>1||switches.filter(value=>/^\\h$/iu.test(value)).length>1)return undefined;
  return {alias:(match[1]??match[2]!).toLowerCase(),display:numbers?2:1};
}
/** A native heading ordinal: a positive decimal without leading zeros. */
const ordinalText=/^[1-9][0-9]{0,9}$/u;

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

const pendingFormat="breditor/docx-pending-heading-reference";
interface Pending {readonly alias:string;readonly cached:string;readonly display:1|2}
interface Retained {readonly scope:Element;readonly runs:Text[];split:boolean}

export class DocxHeadingReferences {
  #names=new Map<string,number>();
  #ranges=new WeakMap<XmlElement,string[]>();
  #destinations=new Map<string,Element>();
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
      const names=wholeRanges(paragraph,starts,ends,prefix);
      if(names.length)this.#ranges.set(paragraph,names);
    }
  }

  heading(paragraph:XmlElement,heading:Element):void {
    for(const alias of this.#ranges.get(paragraph)??[])this.#destinations.set(alias,heading);
  }

  marker(alias:string,cached:string,display:1|2=1):Literal {
    const marker={type:pendingFormat,properties:{"breditor/docx-pending-id":++this.#nextMarker}};
    this.#pending.set(marker,{alias,cached,display});
    return marker;
  }

  resolve(root:readonly Element[],loss:()=>void):void {
    if(!this.#pending.size)return;
    const present=new Set<Element>(),groups=new Map<Literal,Retained>(),changed=new Set<Element>();
    const pending:Node[]=[...root];
    while(pending.length){
      const node=pending.pop()!;
      if(node.kind!=="element")continue;
      present.add(node);
      for(const child of node.children){
        if(child.kind==="element"){pending.push(child);continue;}
        const marker=child.formats.find(mark=>mark.type===pendingFormat);
        if(!marker)continue;
        changed.add(node);
        const group=groups.get(marker);
        if(group){group.runs.push(child);group.split||=group.scope!==node;}
        else groups.set(marker,{scope:node,runs:[child],split:false});
      }
    }
    for(const [marker,{alias,cached,display}] of this.#pending){
      const target=this.#destinations.get(alias),id=target&&property(target,"block-id");
      const group=groups.get(marker);
      const bound=group&&!group.split&&group.runs.map(run=>run.text).join("")===cached&&
        target?.type==="breditor/heading"&&present.has(target)&&this.#names.get(alias)===1&&validHeadingId(id)&&
        (display===1||ordinalText.test(cached));
      const literal=bound?headingReferenceLiteral({block:id,display,cached}):undefined;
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

/** Match the same exact, bounded cached text admitted by native heading fields. */
export function cachedRefText(runs:readonly Text[]):string|undefined {
  let cached="";
  for(const run of runs){if(cached.length+run.text.length>1024)return undefined;cached+=run.text;}
  return validCachedHeading(cached)?cached:undefined;
}
