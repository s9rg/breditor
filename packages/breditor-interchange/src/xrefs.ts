/**
 * Rich V6 cross-references (docs/RICH_LANGUAGE_V6.md slice 20). This package has no runtime dependency, so the laws
 * are an identical copy of `@breditor/experimental-rich-content`'s `xrefs.ts` (a parity test compares them). Native
 * admission stays authoritative, and the editor's export path runs `updateCrossReferences()` first, so the cached
 * value written here is the live one.
 *
 * HTML (export, and the only shape import recognizes): `<a href="#\u2026" data-xref="target" data-xref-display="n">cached</a>`.
 * The href is the target's exported anchor: `bm-<name>` for a bookmark, the heading's bookmark anchor or `toc-<block>`,
 * the note's list item, and `xref-<id>` on a captioned table or figure. A dangling reference has no href and reports
 * `cross-reference-dangling`.
 */
import {bookmarkIdPrefix,internalLinkFormat,isBookmarkName} from "./bookmark.js";
import type {Literal,Node} from "./wire.js";

export const crossReferenceFormat="breditor/cross-reference";
const TARGET="breditor/xref-target",DISPLAY="breditor/xref-display",CACHED="breditor/xref-cached";
const encoder=new TextEncoder();
const forbidden=/[\u0000-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]/u;
const loneSurrogate=/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u;
const identity=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const noteId=/^[a-z0-9][a-z0-9-]{0,63}$/;
export type XrefKind="bookmark"|"heading"|"note"|"caption";
export interface XrefTarget {readonly kind:XrefKind;readonly id:string}
export function parseXrefTarget(value:unknown):XrefTarget|undefined{
 if(typeof value!=="string")return undefined;
 const colon=value.indexOf(":"),kind=value.slice(0,colon) as XrefKind,id=value.slice(colon+1);
 if(colon<1||!["bookmark","heading","note","caption"].includes(kind))return undefined;
 return (kind==="bookmark"?isBookmarkName(id):(kind==="note"?noteId:identity).test(id))?{kind,id}:undefined;
}
export function isXrefDisplay(value:unknown):value is 1|2|3|4{return value===1||value===2||value===3||value===4;}
export function isXrefCached(value:unknown):value is string{
 return typeof value==="string"&&value!==""&&!forbidden.test(value)&&!loneSurrogate.test(value)&&encoder.encode(value).length<=1024;
}
export interface XrefValue {readonly target:string;readonly display:1|2|3|4;readonly cached:string}
export function xrefOf(format:Literal):XrefValue|undefined{
 if(format.type!==crossReferenceFormat)return undefined;
 const p=format.properties,keys=Object.keys(p);
 if(keys.length!==3||!keys.every(key=>key===TARGET||key===DISPLAY||key===CACHED))return undefined;
 const target=p[TARGET],display=p[DISPLAY],cached=p[CACHED];
 return parseXrefTarget(target)&&isXrefDisplay(display)&&isXrefCached(cached)?{target:target as string,display,cached}:undefined;
}
export function xrefLiteral(value:XrefValue):Literal{return {type:crossReferenceFormat,properties:{[TARGET]:value.target,[DISPLAY]:value.display,[CACHED]:value.cached}};}
/** The exact export anchor: its text (which HTML white space processing cannot change) is the cached value. */
export function xrefFromAnchor(tag:string,attribute:(name:string)=>string|undefined,text:string):Literal|undefined{
 if(tag!=="a")return undefined;
 const target=attribute("data-xref"),display=Number(attribute("data-xref-display"));
 if(!parseXrefTarget(target)||!isXrefDisplay(display)||!isXrefCached(text)||/[\t\n\f\r]| {2}/.test(text))return undefined;
 return xrefLiteral({target:target!,display,cached:text});
}
type Run=Extract<Node,{kind:"text"}>;
export type XrefUnit={kind:"nodes";nodes:Node[]}|{kind:"xref";xref:XrefValue;pieces:Run[]};
export function hasCrossReference(nodes:readonly Node[]):boolean{return nodes.some(node=>node.kind==="text"&&node.formats.some(format=>format.type===crossReferenceFormat));}
/** Whole reference units (consecutive runs of one literal that are whole copies of its cached value) among other nodes. */
export function xrefUnits(nodes:readonly Node[]):XrefUnit[]{
 const out:XrefUnit[]=[];
 const plain=(node:Node)=>{const last=out.at(-1);if(last?.kind==="nodes")last.nodes.push(node);else out.push({kind:"nodes",nodes:[node]});};
 const literal=(node:Node)=>node.kind==="text"?node.formats.find(format=>format.type===crossReferenceFormat):undefined;
 for(let index=0;index<nodes.length;){
  const first=literal(nodes[index]!),xref=first&&xrefOf(first);
  if(!first||!xref){plain(nodes[index]!);index++;continue;}
  const key=JSON.stringify(first);let end=index+1;
  while(end<nodes.length&&JSON.stringify(literal(nodes[end]!))===key)end++;
  const stretch=nodes.slice(index,end) as Run[],unit=xref.cached,text=stretch.map(run=>run.text).join("");index=end;
  if(text.length%unit.length!==0||text!==unit.repeat(text.length/unit.length)){for(const node of stretch)plain(node);continue;}
  let pieces:Run[]=[],filled=0;
  for(const run of stretch){
   const formats=run.formats.filter(format=>format.type!==crossReferenceFormat);let rest=run.text;
   while(rest){const take=Math.min(rest.length,unit.length-filled);pieces.push({...run,text:rest.slice(0,take),formats});rest=rest.slice(take);filled+=take;if(filled===unit.length){out.push({kind:"xref",xref,pieces});pieces=[];filled=0;}}
  }
 }
 return out;
}
/** The exported anchor id of a captioned table or figure that a reference names. */
export const captionAnchor=(id:string):string=>`xref-${id}`;
/**
 * The exported anchor of every non-note target present in `root`, keyed by stored target (notes resolve through the
 * export's numbering). Headings and captions that a reference names are also returned so the export writes their ids.
 */
export function xrefAnchors(root:readonly Node[],bookmarks:boolean):{anchors:Map<string,string>;headings:Set<string>;captions:Set<string>}{
 const referenced=new Set<string>(),anchors=new Map<string,string>(),headings=new Set<string>(),captions=new Set<string>();
 const scan=(nodes:readonly Node[]):void=>{for(const node of nodes){if(node.kind==="text"){for(const f of node.formats){const x=xrefOf(f);if(x)referenced.add(x.target);}}else scan(node.children);}};
 scan(root);
 if(!referenced.size)return {anchors,headings,captions};
 const caption=(node:Extract<Node,{kind:"element"}>)=>node.type==="breditor/table"?node.children.at(-1)?.kind==="element"&&(node.children.at(-1) as Extract<Node,{kind:"element"}>).type==="breditor/paragraph"
  :node.children.some(child=>child.kind==="element"&&child.type==="breditor/paragraph");
 const visit=(nodes:readonly Node[]):void=>{
  for(const node of nodes){
   if(node.kind==="text"){for(const f of node.formats)if(f.type==="breditor/bookmark-anchor"&&bookmarks){const name=f.properties["breditor/name"];if(typeof name==="string"&&!anchors.has(`bookmark:${name}`))anchors.set(`bookmark:${name}`,`${bookmarkIdPrefix}${name}`);}continue;}
   const block=node.properties["breditor/block-id"],bookmark=node.properties["breditor/bookmark"];
   if(typeof bookmark==="string"&&bookmarks&&!anchors.has(`bookmark:${bookmark}`))anchors.set(`bookmark:${bookmark}`,`${bookmarkIdPrefix}${bookmark}`);
   if(node.type==="breditor/heading"&&typeof block==="string"&&referenced.has(`heading:${block}`)){
    anchors.set(`heading:${block}`,typeof bookmark==="string"&&bookmarks?`${bookmarkIdPrefix}${bookmark}`:`toc-${block}`);headings.add(block);
   }
   const id=node.type==="breditor/table"?node.properties["breditor/table-id"]:node.type==="breditor/image"?node.properties["breditor/image-id"]:undefined;
   if(typeof id==="string"&&referenced.has(`caption:${id}`)&&caption(node)&&!anchors.has(`caption:${id}`)){anchors.set(`caption:${id}`,captionAnchor(id));captions.add(id);}
   visit(node.children);
  }
 };
 visit(root);
 return {anchors,headings,captions};
}
/** Markdown: each reference keeps its cached text; a bookmark target stays a `#name` link. One `loss` per run. */
export function withoutCrossReferences(nodes:readonly Node[],loss:()=>void):Node[]{
 return nodes.flatMap((node):Node[]=>{
  if(node.kind==="element")return [{...node,children:withoutCrossReferences(node.children,loss)}];
  const literal=node.formats.find(format=>format.type===crossReferenceFormat);if(!literal)return [node];
  loss();
  const target=parseXrefTarget(literal.properties[TARGET]),rest=node.formats.filter(format=>format!==literal);
  const link=target?.kind==="bookmark"&&!rest.some(format=>format.type==="breditor-inline/link")?[internalLinkFormat(target.id)]:[];
  return [{...node,formats:[...rest,...link].sort((a,c)=>a.type<c.type?-1:a.type>c.type?1:0)}];
 });
}
