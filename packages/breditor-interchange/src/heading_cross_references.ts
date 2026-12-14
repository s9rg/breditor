/** The sealed local V6 heading-reference literal and its HTML projection. */
import {isBookmarkName,bookmarkIdPrefix} from "./bookmark.js";
import {escapeAttribute} from "./safe_url.js";
import {bytes,type Budget} from "./budget.js";
import {notesKind} from "./notes.js";
import {property,type Element,type Literal,type Node,type Text} from "./wire.js";

export const crossReferenceFormat="breditor/cross-reference";
export const headingMarker="data-breditor-xref-heading";
export const targetAttribute="data-xref";
export const displayAttribute="data-xref-display";
const targetProperty="breditor/xref-target",displayProperty="breditor/xref-display",cachedProperty="breditor/xref-cached";
const maxBytes=1024;
const invalid=/[\u0000-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]/u;
const blockId=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
export const validHeadingId=(value:unknown):value is string=>typeof value==="string"&&blockId.test(value);
export const validCachedHeading=(label:string):boolean=>label.replace(/^ +| +$/g,"")!==""&&!invalid.test(label)&&bytes(label)<=maxBytes;
export interface HeadingReference {readonly block:string;readonly display:1|2;readonly cached:string}
export const isHeadingReference=(format:Literal):boolean=>format.type===crossReferenceFormat;
export function referenceOf(format:Literal):HeadingReference|undefined {
 if(!isHeadingReference(format))return undefined;
 const target=format.properties[targetProperty],display=format.properties[displayProperty],cached=format.properties[cachedProperty];
 const block=typeof target==="string"&&target.startsWith("heading:")?target.slice(8):undefined;
 if(validHeadingId(block)&&(display===1||display===2)&&typeof cached==="string"&&validCachedHeading(cached))return {block,display,cached};
 return undefined;
}
export function headingReferenceLiteral(reference:HeadingReference):Literal {
 return {type:crossReferenceFormat,properties:{[targetProperty]:`heading:${reference.block}`,[displayProperty]:reference.display,[cachedProperty]:reference.cached}};
}
export function nativeHeadingTarget(target:string|undefined,display:string|undefined):Omit<HeadingReference,"cached">|undefined {
 const block=target?.startsWith("heading:")?target.slice(8):undefined;
 if(validHeadingId(block)&&(display==="1"||display==="2"))return {block,display:display==="1"?1:2};
 return undefined;
}

const referenceIn=(node:Node)=>node.kind==="text"?node.formats.find(isHeadingReference):undefined;
export const hasHeadingReference=(nodes:readonly Node[]):boolean=>nodes.some(node=>referenceIn(node)!==undefined);
function label(node:Element):string{
 let out="",length=0;
 for(const run of node.children){
  if(run.kind!=="text"||referenceIn(run))continue;
  for(const char of run.text){
   const safe=invalid.test(char)?" ":char,width=bytes(safe);
   if(length+width>maxBytes)return out.replace(/^ +| +$/g,"")||"Untitled heading";
   out+=safe;length+=width;
  }
 }
 return out.replace(/^ +| +$/g,"")||"Untitled heading";
}
export interface ExportHeading {readonly anchor:string;readonly ordinal:number;readonly text:string}
export function headingAnchor(block:string,bookmark:unknown,contents:boolean):string {
 return isBookmarkName(bookmark)?`${bookmarkIdPrefix}${bookmark}`:`${contents?"toc":"xref"}-${block}`;
}
export function validHeadingAnchor(block:string,id:string|undefined):id is string {
 return id===`xref-${block}`||id===`toc-${block}`||id?.startsWith(bookmarkIdPrefix)===true&&isBookmarkName(id.slice(bookmarkIdPrefix.length));
}
/** Collect only headings targeted by fields in the main flow. */
export function exportHeadings(nodes:readonly Node[],bookmarks:boolean,contents:boolean):ReadonlyMap<string,ExportHeading> {
 const wanted=new Set<string>(),headings:Element[]=[];
 const stack=[...nodes].reverse();
 while(stack.length){
  const node=stack.pop()!;
  if(node.kind==="element"){
   if(node.type===notesKind)continue;
   if(node.type==="breditor/heading")headings.push(node);
   for(let index=node.children.length-1;index>=0;index--)stack.push(node.children[index]!);
  }else{
   const value=referenceIn(node),reference=value&&referenceOf(value);
   if(reference)wanted.add(reference.block);
  }
 }
 const result=new Map<string,ExportHeading>();
 for(const [index,heading] of headings.entries()){
  const block=property(heading,"block-id");
  if(validHeadingId(block)&&wanted.has(block))result.set(block,{anchor:headingAnchor(block,bookmarks?property(heading,"bookmark"):undefined,contents),ordinal:index+1,text:label(heading)});
 }
 return result;
}

type Unit={kind:"nodes";nodes:Node[]}|{kind:"reference";reference:HeadingReference;pieces:Text[]};
function headingReferenceUnits(nodes:readonly Node[],b:Budget):Unit[]{
 const out:Unit[]=[];
 let plain:Node[]=[];
 const flush=()=>{if(plain.length){out.push({kind:"nodes",nodes:plain});plain=[];}};
 for(let index=0;index<nodes.length;){
  const node=nodes[index]!,literal=referenceIn(node),reference=literal&&referenceOf(literal);
  if(!reference){if(literal)b.loss("removed-content");plain.push(node);index++;continue;}
  let after=index+1;
  while(after<nodes.length){
   const next=referenceIn(nodes[after]!);
   if(!next||JSON.stringify(next.properties)!==JSON.stringify(literal.properties))break;
   after++;
  }
  const runs=nodes.slice(index,after) as Text[],value=runs.map(run=>run.text).join("");
  index=after;
  const width=reference.cached.length;
  if(value.length%width||value!==reference.cached.repeat(value.length/width)){
   b.loss("removed-content");plain.push(...withoutHeadingLinks(runs,b));continue;
  }
  flush();let pieces:Text[]=[],used=0;
  for(const run of runs){
   let rest=run.text;
   const formats=run.formats.filter(mark=>!isHeadingReference(mark));
   while(rest){
    const take=Math.min(rest.length,width-used);
    pieces.push({...run,text:rest.slice(0,take),formats});rest=rest.slice(take);used+=take;
    if(used===width){out.push({kind:"reference",reference,pieces});pieces=[];used=0;}
   }
  }
 }
 flush();return out;
}

/** A field owns its hyperlink. Omit a competing run-level anchor before writing HTML. */
export function withoutHeadingLinks(pieces:readonly Text[],b:Budget):Text[]{
 return pieces.map(piece=>{
  const formats=piece.formats.filter(format=>format.type!=="breditor-inline/link");
  if(formats.length!==piece.formats.length)b.loss("style-approximation");
  return {...piece,formats};
 });
}
export function piecesForHeadingLink(pieces:readonly Text[],reference:HeadingReference,heading:ExportHeading,b:Budget):Text[]{
 const live=reference.display===1?heading.text:String(heading.ordinal);
 const output=live===reference.cached?pieces:[{...pieces[0]!,text:live}];
 return withoutHeadingLinks(output,b);
}

const pendingAnchor="breditor/pending-xref-anchor";

/** Bind unique HTML anchors only after conversion has determined the surviving main-flow headings. */
export class ImportedHeadingReferences {
 #ids=new Map<string,number>();
 #headings:{source:string;anchor:string;block:string}[]=[];
 noteHtmlId(id:string):void{this.#ids.set(id,(this.#ids.get(id)??0)+1);}
 bind(source:string,anchor:string,block:string):void{this.#headings.push({source,anchor,block});}
 pending(reference:HeadingReference,anchor:string):Literal{
  const literal=headingReferenceLiteral(reference);
  literal.properties[pendingAnchor]=anchor;
  return literal;
 }
 resolve(body:readonly Element[],b:Budget):void {
  const present=new Set<string>();
  const stack:Node[]=[...body];
  while(stack.length){
   const node=stack.pop()!;
   if(node.kind!=="element"||node.type===notesKind)continue;
   const block=property(node,"block-id");
   if(node.type==="breditor/heading"&&validHeadingId(block))present.add(block);
   for(const child of node.children)stack.push(child);
  }
  const headings=new Map<string,{anchor:string;block:string}|null>();
  for(const heading of this.#headings){
   const {source,anchor,block}=heading;
   if(present.has(block))headings.set(source,!headings.has(source)&&this.#ids.get(anchor)===1?heading:null);
  }
  const visit=(node:Element,insideNotes:boolean):void=>{
   const inNote=insideNotes||node.type===notesKind;
   for(const child of node.children)if(child.kind==="element")visit(child,inNote);
   if(!hasHeadingReference(node.children))return;
   const children:Node[]=[];
   for(const child of node.children){
    if(child.kind!=="text"){children.push(child);continue;}
    const formats=child.formats.flatMap(format=>{
     if(!isHeadingReference(format))return [format];
     const reference=referenceOf(format),heading=!inNote&&reference&&headings.get(reference.block);
     if(!reference||!heading||heading.anchor!==format.properties[pendingAnchor]){
      b.loss("removed-content");return [];
     }
     return [headingReferenceLiteral({...reference,block:heading.block})];
    });
    const prior=children.at(-1);
    if(prior?.kind==="text"&&JSON.stringify(prior.formats)===JSON.stringify(formats))prior.text+=child.text;
    else children.push({...child,formats});
   }
   node.children=children;
  };
  for(const node of body)visit(node,false);
 }
}

export interface HeadingReferenceProjection {
 anchor(block:string):string|undefined;
 render(nodes:readonly Node[],plain:(nodes:readonly Node[])=>string,mainFlow:boolean):string|undefined;
}

/** Link main-flow HTML fields and preserve cached text for references involving notes. */
export function projectHeadingReferences(nodes:readonly Node[],b:Budget,bookmarks:boolean,contents:boolean):HeadingReferenceProjection {
 const headings=exportHeadings(nodes,bookmarks,contents);
 return {
  anchor(block){
   const heading=headings.get(block);
   return heading&&` id="${escapeAttribute(heading.anchor)}" ${headingMarker}="${escapeAttribute(block)}"`;
  },
  render(nodes,plain,mainFlow){
   if(!hasHeadingReference(nodes))return undefined;
   return headingReferenceUnits(nodes,b).map(unit=>{
    if(unit.kind==="nodes")return plain(unit.nodes);
    const {reference,pieces}=unit,heading=mainFlow?headings.get(reference.block):undefined;
    if(!heading){b.loss("removed-content");return plain(withoutHeadingLinks(pieces,b));}
    const text=plain(piecesForHeadingLink(pieces,reference,heading,b));
    return `<a href="#${escapeAttribute(heading.anchor)}" ${targetAttribute}="heading:${escapeAttribute(reference.block)}" ${displayAttribute}="${reference.display}">${text}</a>`;
   }).join("");
  },
 };
}
