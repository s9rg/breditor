/** The sealed local V6 heading-reference literal and its export projection. */
import {anchorNameOf,bookmarkIdPrefix,bookmarkProperty,isBookmarkName} from "./bookmark.js";
import {escapeAttribute} from "./safe_url.js";
import {bytes,type Budget} from "./budget.js";
import {isNoteId,noteAnchor,notesKind,storedNotes,type RichNotes} from "./notes.js";
import {property,type Element,type Literal,type Node,type Text} from "./wire.js";

export const crossReferenceFormat="breditor/cross-reference";
export const headingMarker="data-breditor-xref-heading";
export const captionMarker="data-breditor-xref-caption";
export const targetAttribute="data-xref";
export const displayAttribute="data-xref-display";
const targetProperty="breditor/xref-target",displayProperty="breditor/xref-display",cachedProperty="breditor/xref-cached";
const maxBytes=1024;
const invalid=/[\u0000-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]/u;
const blockId=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
export const validHeadingId=(value:unknown):value is string=>typeof value==="string"&&blockId.test(value);
export const validCachedHeading=(label:string):boolean=>label.replace(/^ +| +$/g,"")!==""&&!invalid.test(label)&&bytes(label)<=maxBytes;
/** A stored target kind (Rust `RichCrossReferenceTarget`). */
export type CrossReferenceKind="heading"|"bookmark"|"note"|"caption";
/** 1 text, 2 number, 3 page, 4 above or below (Rust `RichCrossReferenceDisplay`). */
export type CrossReferenceDisplay=1|2|3|4;
/** One stored field: `kind:id` names its target; `cached` is its unit text. */
export interface HeadingReference {readonly kind:CrossReferenceKind;readonly id:string;readonly display:CrossReferenceDisplay;readonly cached:string}
/** The `kind:identity` target grammar (Rust `RichCrossReferenceTarget::parse`). */
export function parseCrossReferenceTarget(value:unknown):{readonly kind:CrossReferenceKind;readonly id:string}|undefined {
 if(typeof value!=="string"||bytes(value)>136)return undefined;
 const colon=value.indexOf(":");if(colon<0)return undefined;
 const kind=value.slice(0,colon),id=value.slice(colon+1);
 if((kind==="heading"||kind==="caption")&&validHeadingId(id))return {kind,id};
 if(kind==="bookmark"&&isBookmarkName(id))return {kind,id};
 if(kind==="note"&&isNoteId(id))return {kind,id};
 return undefined;
}
export const storedTarget=(reference:{readonly kind:CrossReferenceKind;readonly id:string}):string=>`${reference.kind}:${reference.id}`;
const displayOf=(value:unknown):CrossReferenceDisplay|undefined=>value===1||value===2||value===3||value===4?value:undefined;
export const isHeadingReference=(format:Literal):boolean=>format.type===crossReferenceFormat;
export function referenceOf(format:Literal):HeadingReference|undefined {
 if(!isHeadingReference(format))return undefined;
 const target=parseCrossReferenceTarget(format.properties[targetProperty]),display=displayOf(format.properties[displayProperty]),cached=format.properties[cachedProperty];
 if(target&&display&&typeof cached==="string"&&validCachedHeading(cached))return {...target,display,cached};
 return undefined;
}
export function headingReferenceLiteral(reference:HeadingReference):Literal {
 return {type:crossReferenceFormat,properties:{[targetProperty]:storedTarget(reference),[displayProperty]:reference.display,[cachedProperty]:reference.cached}};
}
/** An HTML `data-xref`/`data-xref-display` pair. Without `targets` (a `headings-v1` owner) only heading text and numbers. */
export function nativeHeadingTarget(target:string|undefined,display:string|undefined,targets=false):Omit<HeadingReference,"cached">|undefined {
 const parsed=parseCrossReferenceTarget(target),code=display===undefined||!/^[1-4]$/u.test(display)?undefined:displayOf(Number(display));
 if(!parsed||!code||!targets&&(parsed.kind!=="heading"||code>2))return undefined;
 return {...parsed,display:code};
}
/** The fragment an exported field links: `bm-name` for a bookmark, `xref-block` for a caption. */
export const captionAnchor=(block:string):string=>`xref-${block}`;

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
/** Whether a table or image holds the caption a `caption:` target names (Rust `export::cross_references`). */
function hasCaption(node:Element):boolean {
 if(node.type==="breditor/table"){
  const elements=node.children.filter(child=>child.kind==="element");
  return elements.length>1&&elements.at(-1)!.type==="breditor/paragraph";
 }
 const first=node.children[0];
 return node.type==="breditor/image"&&first?.kind==="element"&&first.type==="breditor/paragraph";
}
/** The Word (`SEQ`) and ODF (`text:sequence`) sequence that numbers a table or image caption. */
export type CaptionLabel="Table"|"Figure";
/** The caption a caption ordinal counts (Rust `export::cross_references`): a table's trailing paragraph, or an
 * image's first paragraph child. Unlike `hasCaption`, a table without rows still counts. */
function captionLabel(node:Element):CaptionLabel|undefined {
 if(node.type==="breditor/table"){
  const last=node.children.at(-1);
  return last?.kind==="element"&&last.type==="breditor/paragraph"?"Table":undefined;
 }
 return node.type==="breditor/image"&&node.children.some(child=>child.kind==="element"&&child.type==="breditor/paragraph")?"Figure":undefined;
}
export interface CaptionSequences {
 /** Every captioned table or image with its label and its ordinal among captions of that label. */
 readonly captions:ReadonlyMap<Element,{readonly label:CaptionLabel;readonly ordinal:number}>;
 readonly totals:ReadonlyMap<CaptionLabel,number>;
 /** The first captioned table or image of each block identity (the one a `caption:` target names). */
 readonly owners:ReadonlyMap<string,Element>;
 /** Labels with a number reference to one of their captions. Only these get sequence fields, because a
  * sequence field adds a visible "Table 1: " that Breditor itself does not show. */
 readonly numbered:ReadonlySet<CaptionLabel>;
}
/** Caption ordinals in one pre-order reading walk over a root, including its notes container. */
export function captionSequences(root:Element):CaptionSequences {
 const captions=new Map<Element,{label:CaptionLabel;ordinal:number}>(),totals=new Map<CaptionLabel,number>(),owners=new Map<string,Element>();
 const referenced=new Set<string>(),stack:Node[]=[root];
 while(stack.length){
  const node=stack.pop()!;
  if(node.kind!=="element"){
   const literal=referenceIn(node),reference=literal&&referenceOf(literal);
   if(reference?.kind==="caption"&&reference.display===2)referenced.add(reference.id);
   continue;
  }
  const label=captionLabel(node);
  if(label){
   const ordinal=(totals.get(label)??0)+1;totals.set(label,ordinal);captions.set(node,{label,ordinal});
   const block=property(node,"block-id");
   if(validHeadingId(block)&&!owners.has(block))owners.set(block,node);
  }
  for(let index=node.children.length-1;index>=0;index--)stack.push(node.children[index]!);
 }
 const numbered=new Set<CaptionLabel>();
 for(const block of referenced){const owner=owners.get(block);if(owner)numbered.add(captions.get(owner)!.label);}
 return {captions,totals,owners,numbered};
}
/** A placeholder an exporter writes at the start of a numbered caption, resolved after the whole body exists. */
export const captionSequenceMarker=(index:number):string=>`<!--BreditorXrefseq${index}-->`;
/** The labels whose sequence fields Word or Writer would count to the Breditor ordinals: every caption of the
 * label is written in `xml`, in ordinal order. A caption inside a note, or a nested table whose caption the
 * writer places before its parent's, leaves that label unnumbered. */
export function countedSequences(xml:string,seqs:readonly {readonly label:CaptionLabel;readonly ordinal:number}[],totals:ReadonlyMap<CaptionLabel,number>):Set<CaptionLabel> {
 const seen=new Map<CaptionLabel,number>(),broken=new Set<CaptionLabel>();
 for(const match of xml.matchAll(/<!--BreditorXrefseq([0-9]+)-->/gu)){
  const seq=seqs[Number(match[1])];if(!seq)continue;
  const count=(seen.get(seq.label)??0)+1;seen.set(seq.label,count);
  if(seq.ordinal!==count)broken.add(seq.label);
 }
 return new Set([...seen].filter(([label,count])=>!broken.has(label)&&count===totals.get(label)).map(([label])=>label));
}
const anchoredBlocks=new Set(["breditor/paragraph","breditor/heading","breditor/code-block"]);
/** The bookmark name of a paragraph, heading or code block, whose HTML carries its `bm-` id. */
function anchoredBlock(node:Element):string|undefined {
 const name=property(node,"bookmark");
 return anchoredBlocks.has(node.type)&&isBookmarkName(name)?name:undefined;
}
interface ExportTargets {
 readonly headings:ReadonlyMap<string,ExportHeading>;
 /** The fragment of every linkable stored target. */
 readonly links:ReadonlyMap<string,string>;
 readonly captions:ReadonlySet<string>;
 /** Block bookmarks a field links; Markdown keeps their block's id as HTML. */
 readonly bookmarked:ReadonlySet<string>;
}
/** Count headings in native order, then project references and targets only from emitted content. A bookmark,
 * note or caption target is linkable when this export writes its fragment: the `bm-` id of an emitted bookmark
 * (with `bookmarks`), the item of an emitted note section, or an emitted captioned table or image. */
function exportTargets(nodes:readonly Node[],bookmarks:boolean,contents:boolean,notes:RichNotes|undefined,markdown:boolean):ExportTargets {
 const emittedNoteIds=new Set(notes?.skipFootnotes?notes.ordered[1]:notes?.ordered.flat());
 const emittedNotes=new Set(storedNotes(nodes).filter(({id})=>emittedNoteIds.has(id)).map(({note})=>note));
 const wanted=new Set<string>(),headings:{heading:Element;ordinal:number}[]=[];
 const seen=new Set<string>(),ambiguous=new Set<string>();
 const names=new Set<string>(),blocks=new Set<string>(),captionBlocks:string[]=[];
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
   if(emitted){
    const name=bookmarks?anchoredBlock(node):undefined,block=property(node,"block-id");
    if(name!==undefined){names.add(name);blocks.add(name);}
    if(validHeadingId(block)&&hasCaption(node))captionBlocks.push(block);
   }
   for(let index=node.children.length-1;index>=0;index--){
    const child=node.children[index]!;
    const emittedChild=emitted&&(node.type!==notesKind||child.kind==="element"&&emittedNotes.has(child));
    stack.push({node:child,emitted:emittedChild});
   }
  }else if(emitted){
   const value=referenceIn(node),reference=value&&referenceOf(value);
   if(reference)wanted.add(storedTarget(reference));
   const anchor=bookmarks?anchorNameOf(node.formats):undefined;
   if(anchor!==undefined)names.add(anchor);
  }
 }
 const result=new Map<string,ExportHeading>(),links=new Map<string,string>(),captions=new Set<string>(),bookmarked=new Set<string>();
 for(const {heading,ordinal} of headings){
  const block=property(heading,"block-id");
  if(validHeadingId(block)&&wanted.has(`heading:${block}`)&&!ambiguous.has(block)){
   const target={anchor:headingAnchor(block,bookmarks?property(heading,"bookmark"):undefined,contents),ordinal,text:headingLabel(heading)};
   result.set(block,target);links.set(`heading:${block}`,target.anchor);
  }
 }
 for(const name of names)if(wanted.has(`bookmark:${name}`))links.set(`bookmark:${name}`,`${bookmarkIdPrefix}${name}`);
 for(const name of blocks)if(wanted.has(`bookmark:${name}`))bookmarked.add(name);
 for(const key of wanted){
  const target=parseCrossReferenceTarget(key),number=target?.kind==="note"?notes?.number(target.id):undefined;
  if(number&&(number[0]===2||!notes!.skipFootnotes))links.set(key,noteAnchor(number[0],number[1]));
 }
 for(const block of captionBlocks)if(wanted.has(`caption:${block}`)){captions.add(block);links.set(`caption:${block}`,captionAnchor(block));}
 return {headings:result,links,captions,bookmarked};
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

/** Bind unique HTML anchors only after conversion has retained the main flow and its notes. A heading or caption
 * field binds the marked block that carries its unique fragment; a bookmark field the imported bookmark of its
 * name; a note field the note whose section item its fragment names (`note(anchor)`, the imported note id). */
export class ImportedHeadingReferences {
 #ids=new Map<string,number>();
 #headings:{source:string;anchor:string|undefined;block:string}[]=[];
 #captions:{source:string;anchor:string|undefined;block:string}[]=[];
 noteHtmlId(id:string):void{this.#ids.set(id,(this.#ids.get(id)??0)+1);}
 bind(source:string,anchor:string|undefined,block:string):void{this.#headings.push({source,anchor,block});}
 bindCaption(source:string,anchor:string|undefined,block:string):void{this.#captions.push({source,anchor,block});}
 pending(reference:HeadingReference,anchor:string):Literal{
  const literal=headingReferenceLiteral(reference);
  literal.properties[pendingAnchor]=anchor;
  return literal;
 }
 resolve(body:readonly Element[],b:Budget,note:(anchor:string)=>string|undefined=()=>undefined):void {
  const present=new Set<string>(),captioned=new Set<string>(),names=new Set<string>(),notes=new Set<string>();
  const stack:Node[]=[...body];
  while(stack.length){
   const node=stack.pop()!;
   if(node.kind!=="element"){const name=anchorNameOf(node.formats);if(name!==undefined)names.add(name);continue;}
   const block=property(node,"block-id"),name=node.properties[bookmarkProperty],id=property(node,"note-id");
   if(node.type==="breditor/heading"&&validHeadingId(block))present.add(block);
   if(validHeadingId(block)&&hasCaption(node))captioned.add(block);
   if(isBookmarkName(name))names.add(name);
   if(node.type==="breditor/note"&&isNoteId(id))notes.add(id);
   for(const child of node.children)stack.push(child);
  }
  const unique=(entries:readonly {source:string;anchor:string|undefined;block:string}[],kept:ReadonlySet<string>,valid:(source:string,anchor:string|undefined)=>boolean)=>{
   const out=new Map<string,{anchor:string;block:string}|null>();
   for(const {source,anchor,block} of entries){
    if(!kept.has(block))continue;
    const once=!out.has(source)&&valid(source,anchor)&&this.#ids.get(anchor!)===1;
    out.set(source,once?{anchor:anchor!,block}:null);
   }
   return out;
  };
  const headings=unique(this.#headings,present,validHeadingAnchor);
  const captions=unique(this.#captions,captioned,(source,anchor)=>anchor===captionAnchor(source));
  const bind=(reference:HeadingReference,anchor:unknown):HeadingReference|undefined=>{
   if(typeof anchor!=="string")return undefined;
   if(reference.kind==="heading"||reference.kind==="caption"){
    const target=(reference.kind==="heading"?headings:captions).get(reference.id);
    return target&&target.anchor===anchor?{...reference,id:target.block}:undefined;
   }
   if(reference.kind==="bookmark")return anchor===`${bookmarkIdPrefix}${reference.id}`&&names.has(reference.id)?reference:undefined;
   const id=note(anchor);
   return id!==undefined&&notes.has(id)?{...reference,id}:undefined;
  };
  const visit=(node:Element):void=>{
   for(const child of node.children)if(child.kind==="element")visit(child);
   if(!hasHeadingReference(node.children))return;
   const children:Node[]=[];
   for(const child of node.children){
    if(child.kind!=="text"){children.push(child);continue;}
    const formats=child.formats.flatMap(format=>{
     if(!isHeadingReference(format))return [format];
     const reference=referenceOf(format),bound=reference&&bind(reference,format.properties[pendingAnchor]);
     if(!bound){b.loss("removed-content");return [];}
     return [headingReferenceLiteral(bound)];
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
 /** The `id` (and HTML marker) of a captioned table or image a field links. */
 captionAnchor(block:unknown):string;
 /** Markdown: a block whose fragment a field links must be written as HTML. */
 forcesHtml(node:Element):boolean;
 render(nodes:readonly Node[],plain:(nodes:readonly Node[])=>string):string|undefined;
}

/** Resolve fields across the main flow and emitted notes, with cached text for absent targets. A heading's text
 * and number are refreshed; every other target and display writes its stored cached value. */
export function projectHeadingReferences(nodes:readonly Node[],b:Budget,bookmarks:boolean,contents:boolean,notes:RichNotes|undefined,markdown=false):HeadingReferenceProjection {
 // Markdown's explicit anchors use the same reserved IDs as HTML contents links.
 const {headings,links,captions,bookmarked}=exportTargets(nodes,bookmarks,contents||markdown,notes,markdown);
 return {
  destination(block){return headings.get(block)?.anchor;},
  anchor(block){
   const heading=headings.get(block);
   if(!heading)return undefined;
   const id=` id="${escapeAttribute(heading.anchor)}"`;
   return markdown?id:`${id} ${headingMarker}="${escapeAttribute(block)}"`;
  },
  captionAnchor(block){
   if(typeof block!=="string"||!captions.has(block))return "";
   const id=` id="${escapeAttribute(captionAnchor(block))}"`;
   return markdown?id:`${id} ${captionMarker}="${escapeAttribute(block)}"`;
  },
  forcesHtml(node){
   const block=property(node,"block-id");
   const name=anchoredBlock(node);
   return name!==undefined&&bookmarked.has(name)||typeof block==="string"&&(node.type==="breditor/heading"?headings.has(block):captions.has(block)&&hasCaption(node));
  },
  render(nodes,plain){
   if(!hasHeadingReference(nodes))return undefined;
   return headingReferenceUnits(nodes,b).map(unit=>{
    if(unit.kind==="nodes")return plain(unit.nodes);
    const {reference,pieces}=unit,key=storedTarget(reference),anchor=links.get(key);
    if(anchor===undefined){b.loss("removed-content");return plain(withoutHeadingLinks(pieces,b));}
    const heading=reference.kind==="heading"&&reference.display<=2?headings.get(reference.id):undefined;
    const text=plain(heading?piecesForHeadingLink(pieces,reference,heading,b):withoutHeadingLinks(pieces,b));
    const href=`href="#${escapeAttribute(anchor)}"`;
    const typed=markdown?"":` ${targetAttribute}="${escapeAttribute(key)}" ${displayAttribute}="${reference.display}"`;
    return `<a ${href}${typed}>${text}</a>`;
   }).join("");
  },
 };
}
