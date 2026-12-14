/** The sealed local V6 heading-reference literal and its export projection. */
import {isBookmarkName,bookmarkIdPrefix} from "./bookmark.js";
import {escapeAttribute} from "./safe_url.js";
import {bytes,type Budget} from "./budget.js";
import {notesKind,storedNotes,type RichNotes} from "./notes.js";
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
export function headingLabel(node:Element):string{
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
/** Count headings in native order, then project references and targets only from emitted content. */
function exportHeadings(nodes:readonly Node[],bookmarks:boolean,contents:boolean,notes:RichNotes|undefined,markdown:boolean):ReadonlyMap<string,ExportHeading> {
 const emittedNoteIds=new Set(notes?.skipFootnotes?notes.ordered[1]:notes?.ordered.flat());
 const emittedNotes=new Set(storedNotes(nodes).filter(({id})=>emittedNoteIds.has(id)).map(({note})=>note));
 const wanted=new Set<string>(),headings:{heading:Element;ordinal:number}[]=[];
 const seen=new Set<string>(),ambiguous=new Set<string>();
 const stack=[...nodes].reverse().map(node=>({node,emitted:true}));
 let ordinal=0;
 while(stack.length){
  const {node,emitted}=stack.pop()!;
  if(node.kind==="element"){
   if(node.type==="breditor/heading"){
    ordinal++;
    if(markdown){
     const id=property(node,"block-id");
     if(validHeadingId(id)){if(seen.has(id))ambiguous.add(id);else seen.add(id);}
    }
    if(emitted)headings.push({heading:node,ordinal});
   }
   for(let index=node.children.length-1;index>=0;index--){
    const child=node.children[index]!;
    const emittedChild=emitted&&(node.type!==notesKind||child.kind==="element"&&emittedNotes.has(child));
    stack.push({node:child,emitted:emittedChild});
   }
  }else if(emitted){
   const value=referenceIn(node),reference=value&&referenceOf(value);
   if(reference)wanted.add(reference.block);
  }
 }
 const result=new Map<string,ExportHeading>();
 for(const {heading,ordinal} of headings){
  const block=property(heading,"block-id");
  if(validHeadingId(block)&&wanted.has(block)&&!ambiguous.has(block))result.set(block,{anchor:headingAnchor(block,bookmarks?property(heading,"bookmark"):undefined,contents),ordinal,text:headingLabel(heading)});
 }
 return result;
}

type Unit={kind:"nodes";nodes:Node[]}|{kind:"reference";reference:HeadingReference;pieces:Text[]};
interface HeadingReferenceLosses {loss(code:"removed-content"|"style-approximation"):void}
export function headingReferenceUnits(nodes:readonly Node[],b:HeadingReferenceLosses):Unit[]{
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
export function withoutHeadingLinks(pieces:readonly Text[],b:HeadingReferenceLosses):Text[]{
 return pieces.map(piece=>{
  const formats=piece.formats.filter(format=>format.type!=="breditor-inline/link");
  if(formats.length!==piece.formats.length)b.loss("style-approximation");
  return {...piece,formats};
 });
}
export function piecesForHeadingLink(pieces:readonly Text[],reference:HeadingReference,heading:Pick<ExportHeading,"text"|"ordinal">,b:HeadingReferenceLosses):Text[]{
 const live=reference.display===1?heading.text:String(heading.ordinal);
 const output=live===reference.cached?pieces:[{...pieces[0]!,text:live}];
 return withoutHeadingLinks(output,b);
}

const pendingAnchor="breditor/pending-xref-anchor";

/** Bind unique HTML anchors only after conversion has retained the main flow and its notes. */
export class ImportedHeadingReferences {
 #ids=new Map<string,number>();
 #headings:{source:string;anchor:string|undefined;block:string}[]=[];
 noteHtmlId(id:string):void{this.#ids.set(id,(this.#ids.get(id)??0)+1);}
 bind(source:string,anchor:string|undefined,block:string):void{this.#headings.push({source,anchor,block});}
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
   if(node.kind!=="element")continue;
   const block=property(node,"block-id");
   if(node.type==="breditor/heading"&&validHeadingId(block))present.add(block);
   for(const child of node.children)stack.push(child);
  }
  const headings=new Map<string,{anchor:string;block:string}|null>();
  for(const heading of this.#headings){
   const {source,anchor,block}=heading;
   if(!present.has(block))continue;
   const unique=!headings.has(source)&&validHeadingAnchor(source,anchor)&&this.#ids.get(anchor)===1;
   headings.set(source,unique?{anchor,block}:null);
  }
  const visit=(node:Element):void=>{
   for(const child of node.children)if(child.kind==="element")visit(child);
   if(!hasHeadingReference(node.children))return;
   const children:Node[]=[];
   for(const child of node.children){
    if(child.kind!=="text"){children.push(child);continue;}
    const formats=child.formats.flatMap(format=>{
     if(!isHeadingReference(format))return [format];
     const reference=referenceOf(format),heading=reference&&headings.get(reference.block);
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
  for(const node of body)visit(node);
 }
}

export interface HeadingReferenceProjection {
 destination(block:string):string|undefined;
 anchor(block:string):string|undefined;
 render(nodes:readonly Node[],plain:(nodes:readonly Node[])=>string):string|undefined;
}

/** Resolve fields across the main flow and emitted notes, with cached text for absent targets. */
export function projectHeadingReferences(nodes:readonly Node[],b:Budget,bookmarks:boolean,contents:boolean,notes:RichNotes|undefined,markdown=false):HeadingReferenceProjection {
 // Markdown's explicit anchors use the same reserved IDs as HTML contents links.
 const headings=exportHeadings(nodes,bookmarks,contents||markdown,notes,markdown);
 return {
  destination(block){return headings.get(block)?.anchor;},
  anchor(block){
   const heading=headings.get(block);
   if(!heading)return undefined;
   const id=` id="${escapeAttribute(heading.anchor)}"`;
   return markdown?id:`${id} ${headingMarker}="${escapeAttribute(block)}"`;
  },
  render(nodes,plain){
   if(!hasHeadingReference(nodes))return undefined;
   return headingReferenceUnits(nodes,b).map(unit=>{
    if(unit.kind==="nodes")return plain(unit.nodes);
    const {reference,pieces}=unit,heading=headings.get(reference.block);
    if(!heading){b.loss("removed-content");return plain(withoutHeadingLinks(pieces,b));}
    const text=plain(piecesForHeadingLink(pieces,reference,heading,b));
    const href=`href="#${escapeAttribute(heading.anchor)}"`;
    const typed=markdown?"":` ${targetAttribute}="heading:${escapeAttribute(reference.block)}" ${displayAttribute}="${reference.display}"`;
    return `<a ${href}${typed}>${text}</a>`;
   }).join("");
  },
 };
}
