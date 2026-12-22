// Read-only projection of one admitted Rust view. Never an independently mutable document.
import type {FormatLiteral,RichCell,RichPoint,RichView,RichDocumentView,RichSelectionPolicy,RichEditorView} from "./core.js";
import {recordModelChange,type RichModelChange} from "./model_change.js";
export interface TextNode {kind:"text";text:string;formats:readonly FormatLiteral[]}
export interface ElementNode {kind:"element";type:string;properties:Readonly<Record<string,unknown>>;children:readonly AstNode[]}
export type AstNode=TextNode|ElementNode;
export interface RichModel<P extends RichSelectionPolicy="original"> {
 readonly view:RichEditorView<P>;
 readonly schema:Readonly<{name:string;version:number;fingerprint:string}>;
 readonly root:ElementNode;
 readonly nodes:ReadonlyMap<string,ElementNode>;
 readonly parents:ReadonlyMap<string,ElementNode>;
 readonly textBlocks:readonly ElementNode[];
}
/** Shared read-only presentation shape; original models remain a closed narrower family. */
export type RichPresentationModel=RichModel<RichSelectionPolicy>;
export type RichDocumentModel=RichModel<"document-v1">;
export const property=(node:ElementNode,name:string):unknown=>node.properties[`breditor/${name}`];
export const id=(node:ElementNode):string=>String(property(node,"block-id"));
export const isProse=(node:ElementNode):boolean=>node.type==="breditor/paragraph"||node.type==="breditor/heading";
/** Rich V4 section summary: inline text like a paragraph, but never split, joined or converted. */
export const isSummary=(node:ElementNode):boolean=>node.type==="breditor/details-summary";
/** Prose or a summary: text that admits inline formats. */
export const isInlineText=(node:ElementNode):boolean=>isProse(node)||isSummary(node);
/** Rich V6 document title: plain text, at most one, only as the root's first child; never split, joined or converted. */
export const isTitle=(node:ElementNode):boolean=>node.type==="breditor/document-title";
export const isText=(node:ElementNode):boolean=>isInlineText(node)||node.type==="breditor/code-block"||isTitle(node);
/** Rich V6 skip-level item: a list item whose only child is one nested list (no head, no marker). */
export const isSkipItem=(node:ElementNode):boolean=>node.type==="breditor/list-item"&&node.children.length===1&&node.children[0]!.kind==="element"&&(node.children[0]!.type==="breditor/bullet-list"||node.children[0]!.type==="breditor/ordered-list");
export const text=(node:ElementNode):string=>node.children.map(child=>child.kind==="text"?child.text:"").join("");
export const cellKey=(cell:RichCell):string=>JSON.stringify([cell.table,cell.row,cell.column]);
export function model(view:RichView):RichModel {
 return presentationModel<"original">(view,"original");
}
/** Explicit extended projection, never relabeled as the original selection protocol. */
export function documentModel(view:RichDocumentView):RichDocumentModel {
 return presentationModel<"document-v1">(view,"document-v1");
}
/** Coordinators bind the selected family at construction, independently from schema language. */
type ParsedDocument={root:ElementNode;schema:{name:string;version:number};schemaFingerprint:string};
/** The parsed document of each model root, and its top-level block spans once an incremental read needs them. */
const parsed=new WeakMap<ElementNode,{json:string;document:ParsedDocument;blocks?:{head:number;spans:number[]}|null}>();
/** End of the JSON object or array starting at `index`, or -1. */
function valueEnd(json:string,index:number):number {
 let depth=0;
 for(let at=index;at<json.length;at++){
  const code=json.charCodeAt(at);
  if(code===34){
   // Jump to each quote; it closes the string unless an odd run of backslashes escapes it.
   for(;;){
    at=json.indexOf('"',at+1);if(at<0)return -1;
    let slashes=0;while(json.charCodeAt(at-1-slashes)===92)slashes++;
    if(slashes%2===0)break;
   }
  }
  else if(code===123||code===91)depth++;
  else if((code===125||code===93)&&--depth===0)return at+1;
 }
 return -1;
}
/** Push the start and end of each object in `json[from,to)`, a comma-separated run of objects. */
function spansIn(json:string,from:number,to:number,spans:number[]):boolean {
 for(let at=from;at<to;){
  if(json.charCodeAt(at)!==123)return false;
  const end=valueEnd(json,at);if(end<0||end>to)return false;
  spans.push(at,end);at=end;
  if(at<to&&(json.charCodeAt(at++)!==44||at===to))return false;
 }
 return true;
}
type Blocks={head:number;spans:number[]};
function blocksOf(entry:{json:string;document:ParsedDocument;blocks?:Blocks|null}):Blocks|null {
 if(entry.blocks!==undefined)return entry.blocks;
 const {json,document}=entry,shell=JSON.stringify({...document,root:{...document.root,children:[]}}),spans:number[]=[];
 const head=shell.length-3;
 entry.blocks=shell.endsWith("[]}}")&&json.endsWith("]}}")&&json.slice(0,head)===shell.slice(0,head)&&spansIn(json,head,json.length-3,spans)&&
  spans.length===document.root.children.length*2?{head,spans}:null;
 return entry.blocks;
}
/**
 * Reparse only the top-level blocks whose JSON changed since `previous`. Rust encodes each block canonically
 * and independently, so equal text at the same block boundary is the same block. Anything unexpected returns
 * undefined, and the caller parses the whole document.
 */
function incremental(previous:RichModel<RichSelectionPolicy>,json:string):{document:ParsedDocument;blocks:Blocks;changed?:RichModelChange}|undefined {
 const entry=parsed.get(previous.root),blocks=entry&&blocksOf(entry);
 if(!entry||!blocks)return;
 const before=entry.json,{head,spans}=blocks,count=spans.length/2,delta=json.length-before.length;
 if(json===before)return {document:entry.document,blocks};
 if(json.slice(0,head)!==before.slice(0,head)||!json.endsWith("]}}"))return;
 // Equal slices compare as flat memory; `startsWith` is many times slower on long strings.
 const same=(index:number,at:number)=>{
  const from=spans[index*2]!,to=spans[index*2+1]!;
  return json.slice(at,at+to-from)===before.slice(from,to);
 };
 // Blocks before the change keep their offsets; each is still followed by another block.
 let start=0;
 while(start<count&&json.charCodeAt(spans[start*2+1]!)===44&&same(start,spans[start*2]!))start++;
 const middleFrom=start?spans[start*2-1]!+1:head;
 // Blocks after the change shift by `delta`; each is the first block or follows a comma.
 let end=count;
 for(;end>start;end--){
  const at=spans[end*2-2]!+delta;
  if(at<middleFrom||at!==head&&json.charCodeAt(at-1)!==44||!same(end-1,at))break;
 }
 const middleTo=end<count?Math.max(middleFrom,spans[end*2]!+delta-1):json.length-3,middle:number[]=[];
 if(!spansIn(json,middleFrom,middleTo,middle))return;
 let added:unknown[];
 try{added=JSON.parse(`[${json.slice(middleFrom,middleTo)}]`) as unknown[];}catch{return;}
 if(added.length*2!==middle.length||added.some(node=>(node as AstNode|null)?.kind!=="element"))return;
 const children=previous.root.children,root={...previous.root,children:[...children.slice(0,start),...added as AstNode[],...children.slice(end)]};
 return {document:{...entry.document,root},changed:{from:previous.root,start,removed:end-start,added:added.length},
  blocks:{head,spans:[...spans.slice(0,start*2),...middle,...spans.slice(end*2).map(offset=>offset+delta)]}};
}
export function presentationModel<P extends RichSelectionPolicy>(view:RichEditorView<P>,policy:P,previous?:RichModel<P>):RichModel<P> {
 if(policy!=="original"&&policy!=="document-v1")throw Error("Unknown rich presentation selection policy");
 if(view.format!==(policy==="document-v1"?"breditor/rich-document-view":"breditor/rich-view")||view.formatVersion!==1)throw Error("Use the explicitly selected native rich view family");
 if(policy==="original"&&view.selection?.kind==="document")throw Error("Original rich presentation does not admit document scope");
 const next=previous&&incremental(previous as RichModel<RichSelectionPolicy>,view.documentJson);
 const document=next?.document??JSON.parse(view.documentJson) as ParsedDocument,root=document.root;
 if(!parsed.has(root))parsed.set(root,{json:view.documentJson,document,...(next?{blocks:next.blocks}:{})});
 const nodes=new Map<string,ElementNode>(),parents=new Map<string,ElementNode>(),textBlocks:ElementNode[]=[];
 const walk=(node:ElementNode,parent?:ElementNode):void=>{
  if(node!==root){nodes.set(id(node),node);if(parent)parents.set(id(node),parent);}
  if(isText(node))textBlocks.push(node);
  for(const child of node.children)if(child.kind==="element")walk(child,node);
 };
 walk(root);
 const result={view,schema:{...document.schema,fingerprint:document.schemaFingerprint},root,nodes,parents,textBlocks};
 if(next?.changed)recordModelChange(result,next.changed);
 return result;
}
export function textTargets(value:RichPresentationModel,selection=value.view.selection):{block:string;start:string;end:string}[] {
 if(selection?.kind!=="text")return [];
 const {anchor,focus}=selection;
 const a=value.textBlocks.findIndex(node=>id(node)===anchor.block),f=value.textBlocks.findIndex(node=>id(node)===focus.block);
 if(a<0||f<0)return [];
 const [start,end]=a<f||(a===f&&BigInt(anchor.offset)<=BigInt(focus.offset))?[anchor,focus]:[focus,anchor];
 return value.textBlocks.slice(Math.min(a,f),Math.max(a,f)+1).flatMap(node=>{
  // A V6 title holds plain text only: it is never a format target.
  if(isTitle(node))return [];
  const first=id(node)===start.block?Number(start.offset):0,last=id(node)===end.block?Number(end.offset):text(node).length;
  return first===last?[]:[{block:id(node),start:String(first),end:String(last)}];
 });
}
export function formatsAt(value:RichPresentationModel,point:RichPoint):readonly FormatLiteral[] {
 const node=value.nodes.get(point.block);if(!node)return [];
 const at=Number(point.offset);let offset=0,previous:readonly FormatLiteral[]=[];
 for(const child of node.children){if(child.kind!=="text")continue;const end=offset+child.text.length;
  if(at<end||(at===end&&point.affinity==="before"))return child.formats;
  previous=child.formats;offset=end;
 }
 return previous;
}
export function selectedText(value:RichPresentationModel):ElementNode|undefined {
 const selection=value.view.selection;
 return selection?.kind==="text"?value.nodes.get(selection.focus.block):undefined;
}
export function selectedTable(value:RichPresentationModel):ElementNode|undefined {
 const selection=value.view.selection;
 if(selection?.kind==="grid")return [...value.nodes.values()].find(node=>property(node,"table-id")===selection.focus.table);
 if(selection?.kind==="node"){const node=value.nodes.get(selection.block);if(node?.type==="breditor/table")return node;}
 let node=selection?.kind==="node"?value.nodes.get(selection.block):selectedText(value);
 while(node){if(node.type==="breditor/table")return node;node=value.parents.get(id(node));}
 return undefined;
}
export function selectedImage(value:RichPresentationModel):ElementNode|undefined {
 const selection=value.view.selection;
 let node=selection?.kind==="node"?value.nodes.get(selection.block):selectedText(value);
 while(node){if(node.type==="breditor/image")return node;node=value.parents.get(id(node));}
 return undefined;
}
export function sourceCell(value:RichPresentationModel,block:string):RichCell|undefined {
 let node=value.nodes.get(block),column:string|undefined,row:string|undefined;
 while(node){
  if(node.type==="breditor/table-cell")column=String(property(node,"column-id"));
  if(node.type==="breditor/table-row")row=String(property(node,"row-id"));
  if(node.type==="breditor/table"&&row&&column)return {table:String(property(node,"table-id")),row,column};
  node=value.parents.get(id(node));
 }
 return undefined;
}
