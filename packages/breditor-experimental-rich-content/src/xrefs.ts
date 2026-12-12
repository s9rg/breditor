// Rich V6 cross-references (docs/RICH_LANGUAGE_V6.md slice 20): the reference laws, whole-unit grouping, and the
// live-value read. Rust owns the grammar, the commands and history; this module mirrors the laws for rendering and
// forms, and `resolveRichCrossReferences` is the read behind live values and `crossReferenceIssues()`.
//
// A cross-reference is the `breditor/cross-reference` format on an immutable unit whose text is exactly its cached
// value. Its target is an identity (`bookmark:<name>`, `heading:<block-id>`, `note:<note-id>`, `caption:<id>`), so a
// moved target stays linked and only its displayed value changes; a removed target leaves the reference dangling.
import type {FormatLiteral} from "./core.js";
import type {AstNode,ElementNode,TextNode} from "./model.js";
import {anchorOf,bookmarkOf,isBookmarkName} from "./bookmark.js";
import {isRichNoteId,richNoteNumbering} from "./notes.js";
import {tableCaptionOf} from "./table_caption.js";

export const richCrossReferenceFormat="breditor/cross-reference";
export const richXrefTargetProperty="breditor/xref-target";
export const richXrefDisplayProperty="breditor/xref-display";
export const richXrefCachedProperty="breditor/xref-cached";
export const richCrossReferenceClass="breditor-xref";
export const richXrefCachedMaxBytes=1024;
/** Display codes: the target's text, its number, its page, or "above"/"below". */
export const richXrefDisplays=Object.freeze({text:1,number:2,page:3,position:4} as const);
export type RichXrefDisplay=1|2|3|4;
export type RichXrefTargetKind="bookmark"|"heading"|"note"|"caption";
export interface RichXrefTarget {readonly kind:RichXrefTargetKind;readonly id:string}

const encoder=new TextEncoder();
const forbidden=/[\u0000-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]/u;
const loneSurrogate=/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u;
// The bounded ASCII content-identity grammar (Rust `rich_content/identity.rs`).
const identity=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const kinds:readonly RichXrefTargetKind[]=["bookmark","heading","note","caption"];

/** Parse a stored target; `undefined` unless the prefix is known and its identity obeys that kind's law. */
export function parseRichXrefTarget(value:unknown):RichXrefTarget|undefined{
 if(typeof value!=="string")return undefined;
 const colon=value.indexOf(":"),kind=value.slice(0,colon) as RichXrefTargetKind,id=value.slice(colon+1);
 if(colon<1||!kinds.includes(kind))return undefined;
 const valid=kind==="bookmark"?isBookmarkName(id):kind==="note"?isRichNoteId(id):identity.test(id);
 return valid?{kind,id}:undefined;
}
export const richXrefTargetValue=(target:RichXrefTarget):string=>`${target.kind}:${target.id}`;
export function isRichXrefDisplay(value:unknown):value is RichXrefDisplay{return value===1||value===2||value===3||value===4;}
/** A cached value: 1\u20131024 UTF-8 bytes of plain text (it is the unit's text, so never empty). */
export function isRichXrefCached(value:unknown):value is string{
 return typeof value==="string"&&value!==""&&!forbidden.test(value)&&!loneSurrogate.test(value)&&encoder.encode(value).length<=richXrefCachedMaxBytes;
}

export interface RichCrossReference {readonly target:RichXrefTarget;readonly display:RichXrefDisplay;readonly cached:string}
/** The admitted reference of one literal (exactly its three required properties), or `undefined`. */
export function crossReferenceOf(format:FormatLiteral):RichCrossReference|undefined{
 if(format.type!==richCrossReferenceFormat)return undefined;
 const p=format.properties,keys=Object.keys(p);
 if(keys.length!==3||!keys.every(key=>key===richXrefTargetProperty||key===richXrefDisplayProperty||key===richXrefCachedProperty))return undefined;
 const target=parseRichXrefTarget(p[richXrefTargetProperty]),display=p[richXrefDisplayProperty],cached=p[richXrefCachedProperty];
 return target&&isRichXrefDisplay(display)&&isRichXrefCached(cached)?{target,display,cached}:undefined;
}
/** The literal of `reference`. */
export function crossReferenceFormat(reference:RichCrossReference):FormatLiteral{
 if(!parseRichXrefTarget(reference.target&&richXrefTargetValue(reference.target))||!isRichXrefDisplay(reference.display)||!isRichXrefCached(reference.cached))
  throw new TypeError("A cross-reference needs a bookmark, heading, note or caption target, a display of 1-4 and a plain cached value of 1-1024 bytes");
 return {type:richCrossReferenceFormat,properties:{[richXrefTargetProperty]:richXrefTargetValue(reference.target),[richXrefDisplayProperty]:reference.display,[richXrefCachedProperty]:reference.cached}};
}

export type RichXrefUnit<R extends TextNode>={kind:"run";run:R}|{kind:"xref";reference:RichCrossReference;pieces:R[]};
/**
 * Split runs into ordinary runs and whole reference units. Consecutive runs carrying one literal are whole copies of
 * its cached value, each copy one unit of styled pieces (without the reference literal); a stretch that is not whole
 * copies stays ordinary runs, as for mentions and merge fields.
 */
export function groupCrossReferenceRuns<R extends TextNode>(runs:readonly R[]):RichXrefUnit<R>[]{
 const out:RichXrefUnit<R>[]=[];
 const literal=(run:R)=>run.formats.find(format=>format.type===richCrossReferenceFormat);
 for(let index=0;index<runs.length;){
  const first=literal(runs[index]!),reference=first&&crossReferenceOf(first);
  if(!first||!reference){out.push({kind:"run",run:runs[index]!});index++;continue;}
  const key=JSON.stringify(first);let end=index+1;
  while(end<runs.length&&JSON.stringify(literal(runs[end]!))===key)end++;
  const stretch=runs.slice(index,end),text=stretch.map(run=>run.text).join(""),unit=reference.cached;
  index=end;
  if(text.length%unit.length!==0||text!==unit.repeat(text.length/unit.length)){for(const run of stretch)out.push({kind:"run",run});continue;}
  let pieces:R[]=[],filled=0;
  for(const run of stretch){
   const formats=run.formats.filter(format=>format.type!==richCrossReferenceFormat);let rest=run.text;
   while(rest){
    const take=Math.min(rest.length,unit.length-filled);pieces.push({...run,text:rest.slice(0,take),formats});rest=rest.slice(take);filled+=take;
    if(filled===unit.length){out.push({kind:"xref",reference,pieces});pieces=[];filled=0;}
   }
  }
 }
 return out;
}

export type RichXrefState="current"|"stale"|"dangling";
export interface RichResolvedCrossReference {
 /** The block holding the unit and its UTF-16 span there. */
 readonly block:string;readonly start:number;readonly end:number;
 readonly reference:RichCrossReference;
 /** The live display text; for a dangling reference, the cached value. */
 readonly live:string;
 readonly state:RichXrefState;
}
/** Localized "above"/"below" for display 4. */
export interface RichXrefLabels {readonly above:string;readonly below:string}
const englishLabels:RichXrefLabels={above:"above",below:"below"};
interface Located {readonly order:number;readonly text:string;readonly number?:string}

const plain=(node:AstNode):string=>node.kind==="text"?node.text:node.children.map(plain).join("");
const property=(node:ElementNode,name:string):unknown=>node.properties[`breditor/${name}`];
/**
 * Every whole cross-reference unit in document order with its live value and state. Text is the target's plain text
 * (a heading's or block bookmark's block, an inline anchor's first anchored stretch, a caption paragraph, or a note's
 * number); numbers are a heading's outline number (`1.2`), a note's number under its kind, or a captioned table's or
 * figure's ordinal; "above"/"below" compares document order. Page values exist only in paginated output, so a page
 * reference shows and keeps its cached value and is never stale here. The read never edits the document.
 */
export function resolveRichCrossReferences(root:ElementNode,labels:RichXrefLabels=englishLabels):RichResolvedCrossReference[]{
 const targets=new Map<string,Located>(),found:{block:string;start:number;end:number;order:number;reference:RichCrossReference}[]=[];
 const outline=[0,0,0,0,0,0],counts={table:0,image:0};
 const notes=richNoteNumbering(root).numbers;
 // Document order: block visit order, then UTF-16 offset inside a text block.
 let visited=0;
 const add=(key:string,value:Located)=>{if(!targets.has(key))targets.set(key,value);};
 const visit=(node:ElementNode):void=>{
  const here=visited++*1e6,block=property(node,"block-id");
  if(node.type==="breditor/heading"&&typeof block==="string"){
   const level=Number(property(node,"level"));
   if(Number.isInteger(level)&&level>=1&&level<=6){
    outline[level-1]!++;outline.fill(0,level);
    // Skipped levels are left out: a level-3 heading straight under "2" is "2.1".
    add(`heading:${block}`,{order:here,text:plain(node),number:outline.slice(0,level).filter(n=>n>0).join(".")});
   }
  }
  const name=bookmarkOf(node);if(name!==undefined)add(`bookmark:${name}`,{order:here,text:plain(node)});
  if(node.type==="breditor/table"){
   const caption=tableCaptionOf(node),id=property(node,"table-id");
   if(caption&&typeof id==="string")add(`caption:${id}`,{order:here,text:plain(caption),number:String(++counts.table)});
  }
  if(node.type==="breditor/image"){
   const caption=node.children.find((child):child is ElementNode=>child.kind==="element"&&child.type==="breditor/paragraph"),id=property(node,"image-id");
   if(caption&&plain(caption)!==""&&typeof id==="string")add(`caption:${id}`,{order:here,text:plain(caption),number:String(++counts.image)});
  }
  if(node.type==="breditor/note"){
   const id=property(node,"note-id"),number=typeof id==="string"?notes.get(id):undefined;
   if(typeof id==="string")add(`note:${id}`,{order:here,text:number===undefined?"":String(number),...(number!==undefined?{number:String(number)}:{})});
  }
  if(node.children.length&&node.children.every(child=>child.kind==="text")){
   let offset=0;
   const runs=node.children as readonly TextNode[];
   for(let i=0;i<runs.length;){
    const anchor=anchorOf(runs[i]!.formats);
    if(anchor!==undefined){let end=i,text="";while(end<runs.length&&anchorOf(runs[end]!.formats)===anchor)text+=runs[end++]!.text;add(`bookmark:${anchor}`,{order:here+offset,text});offset+=text.length;i=end;}else offset+=runs[i++]!.text.length;
   }
   offset=0;
   for(const unit of groupCrossReferenceRuns(runs)){
    const length=unit.kind==="run"?unit.run.text.length:unit.pieces.reduce((sum,piece)=>sum+piece.text.length,0);
    if(unit.kind==="xref"&&typeof block==="string")found.push({block,start:offset,end:offset+length,order:here+offset,reference:unit.reference});
    offset+=length;
   }
  }
  for(const child of node.children)if(child.kind==="element")visit(child);
 };
 visit(root);
 return found.map(({block,start,end,order:at,reference})=>{
  const target=targets.get(richXrefTargetValue(reference.target));
  if(!target)return {block,start,end,reference,live:reference.cached,state:"dangling"};
  const live=reference.display===1?target.text:reference.display===2?target.number??target.text:reference.display===3?reference.cached:target.order<at?labels.above:labels.below;
  // An empty live value (a target with no text) cannot be a unit's text; it shows the cached value and is stale.
  const shown=live===""?reference.cached:live;
  return {block,start,end,reference,live:shown,state:live===reference.cached?"current":"stale"};
 });
}
export interface RichXrefIssue {readonly block:string;readonly start:number;readonly end:number;readonly target:string;readonly state:"stale"|"dangling"}
/** The stale and dangling references, as `crossReferenceIssues()` reports them. */
export function richCrossReferenceIssues(root:ElementNode,labels?:RichXrefLabels):RichXrefIssue[]{
 return resolveRichCrossReferences(root,labels).filter(entry=>entry.state!=="current")
  .map(entry=>({block:entry.block,start:entry.start,end:entry.end,target:richXrefTargetValue(entry.reference.target),state:entry.state as "stale"|"dangling"}));
}

/** Live CSS: a reference reads as a link; a stale value is dotted, a dangling one struck through in an error colour. */
export const richCrossReferenceStyles=`.${richCrossReferenceClass}{color:#1a56a8;text-decoration:underline;text-decoration-style:solid}`+
 `.${richCrossReferenceClass}[data-xref-state="stale"]{text-decoration-style:dotted}`+
 `.${richCrossReferenceClass}[data-xref-state="dangling"]{color:#b3261e;text-decoration:line-through}`;
