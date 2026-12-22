// V6 cross-reference fields, local and shared. Rust owns cached units, writes and history.
import type {ToolbarControl} from "./actions.js";
import type {RichCommand,RichCoreEditor,RichSelection,RichSelectionPolicy} from "./core.js";
import type {RichToolbarChoice,RichToolbarField,RichToolbarReading} from "./toolbar_control_view.js";
import type {RichUiStringKey} from "./ui_locale.js";
import {id,type AstNode,type ElementNode,type RichPresentationModel,type TextNode} from "./model.js";
import {anchorOf,bookmarkOf,isBookmarkName} from "./bookmark.js";
import {isRichNoteId,noteOf,noteReferenceOf,richNoteNumbering} from "./notes.js";
import {tableCaptionOf} from "./table_caption.js";

export const richCrossReferenceFormat="breditor/cross-reference";
const format=richCrossReferenceFormat;
const invalid=/[\u0000-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]/u;
const encoder=new TextEncoder();
const displays:readonly RichCrossReferenceDisplay[]=["text","ordinal","page","relative"];
export type RichCrossReferenceDisplay="text"|"ordinal"|"page"|"relative";
export type RichCrossReferenceTargetKind="bookmark"|"heading"|"note"|"caption";
export interface RichCrossReferenceIssue {
 readonly kind:"missing"|"stale";
 readonly block:string;
 /** The stored target, `kind:identity`. */
 readonly target:string;
 /** The target's identity: a heading or caption block, a bookmark name or a note id. */
 readonly heading:string;
 readonly display:RichCrossReferenceDisplay;
 readonly cached:string;
}
interface Reference {target:string;heading:string;display:RichCrossReferenceDisplay;cached:string}
interface Entry {label:string;number:number|undefined;position:number}
/** Every target of one document, keyed by its stored `kind:identity`, with reading positions. */
export interface CrossReferenceTargets {
 readonly entries:ReadonlyMap<string,Entry>;
 readonly positions:ReadonlyMap<string,number>;
 readonly headings:ReadonlyMap<string,{text:string;ordinal:number}>;
}

type Unit={kind:"run";run:TextNode}|{kind:"reference";reference:Reference;pieces:TextNode[]};
const literal=(run:TextNode)=>run.formats.find(value=>value.type===format);
const isText=(node:AstNode):node is TextNode=>node.kind==="text";
const isElement=(node:AstNode):node is ElementNode=>node.kind==="element";
/** A plain label of at most 1024 UTF-8 bytes, trimmed, or `fallback` when empty (Rust `bounded_label`). */
function boundedLabel(text:string,fallback:string):string{
 let label="",bytes=0;
 for(const c of text){
  const character=invalid.test(c)?" ":c;
  const size=encoder.encode(character).length;
  if(bytes+size>1024)break;
  label+=character;
  bytes+=size;
 }
 return label.replace(/^ +| +$/g,"")||fallback;
}
const ownText=(node:ElementNode)=>node.children.filter(isText).filter(run=>!literal(run)).map(run=>run.text).join("");
function subtreeText(node:ElementNode):string{
 const pieces:string[]=[],stack=[node];
 while(stack.length){
  const element=stack.pop()!;
  const text=ownText(element);
  if(text)pieces.push(text);
  for(let index=element.children.length-1;index>=0;index--){const child=element.children[index]!;if(isElement(child))stack.push(child);}
 }
 return pieces.join(" ");
}

/** Parse a stored target as Rust does: `bookmark:`, `heading:`, `note:` or `caption:` and a valid identity. */
export function parseCrossReferenceTarget(value:unknown):{kind:RichCrossReferenceTargetKind;identity:string}|undefined{
 if(typeof value!=="string"||encoder.encode(value).length>136)return undefined;
 const colon=value.indexOf(":");
 if(colon<0)return undefined;
 const kind=value.slice(0,colon),identity=value.slice(colon+1);
 if(kind==="bookmark")return isBookmarkName(identity)?{kind,identity}:undefined;
 if(kind==="note")return isRichNoteId(identity)?{kind,identity}:undefined;
 if(kind==="heading"||kind==="caption")return identity?{kind,identity}:undefined;
 return undefined;
}

/** Index every target in reading order: a pre-order walk of all elements, the notes container included. */
export function crossReferenceTargets(root:AstNode):CrossReferenceTargets{
 const entries=new Map<string,Entry>(),positions=new Map<string,number>(),headingMap=new Map<string,{text:string;ordinal:number}>();
 if(!isElement(root))return {entries,positions,headings:headingMap};
 const numbering=richNoteNumbering(root);
 const headings:[number,number][]=[],bookmarks:[string,string,number][]=[],notes:[string,string,number][]=[];
 const notePositions=new Map<string,number>();
 let tables=0,images=0,position=0;
 const stack:AstNode[]=[root];
 while(stack.length){
  const node=stack.pop()!;
  if(!isElement(node))continue;
  const here=position++;
  const block=node.properties["breditor/block-id"];
  const blockId=typeof block==="string"&&block?block:undefined;
  if(blockId!==undefined&&!positions.has(blockId))positions.set(blockId,here);
  if(node.type==="breditor/heading"&&blockId!==undefined){
   const ordinal=headings.length+1;
   headings.push([here,ordinal]);
   const text=boundedLabel(ownText(node),"Untitled heading");
   if(!entries.has(`heading:${blockId}`)){entries.set(`heading:${blockId}`,{label:text,number:ordinal,position:here});headingMap.set(blockId,{text,ordinal});}
  }
  const name=bookmarkOf(node);
  if(name!==undefined)bookmarks.push([name,subtreeText(node),here]);
  let previous:string|undefined;
  for(const child of node.children){
   if(!isText(child)){previous=undefined;continue;}
   const anchor=anchorOf(child.formats),skip=!!literal(child);
   if(anchor!==undefined){
    if(previous===anchor){
     const last=bookmarks[bookmarks.length-1];
     if(last&&last[0]===anchor&&last[2]===here&&!skip)last[1]+=child.text;
    }else if(!bookmarks.some(([n])=>n===anchor))bookmarks.push([anchor,skip?"":child.text,here]);
   }
   previous=anchor;
   for(const value of child.formats){const reference=noteReferenceOf(value);if(reference&&!notePositions.has(reference.id))notePositions.set(reference.id,here);}
  }
  const note=noteOf(node);
  if(note)notes.push([note.id,subtreeText(node),here]);
  let caption:[ElementNode,number]|undefined;
  if(node.type==="breditor/table"){const found=tableCaptionOf(node);if(found)caption=[found,++tables];}
  else if(node.type==="breditor/image"){const found=node.children.find((child):child is ElementNode=>isElement(child)&&child.type==="breditor/paragraph");if(found)caption=[found,++images];}
  if(caption&&blockId!==undefined&&!entries.has(`caption:${blockId}`))
   entries.set(`caption:${blockId}`,{label:boundedLabel(ownText(caption[0]),"Untitled caption"),number:caption[1],position:here});
  for(let index=node.children.length-1;index>=0;index--)stack.push(node.children[index]!);
 }
 for(const [name,text,here] of bookmarks){
  if(entries.has(`bookmark:${name}`))continue;
  let number:number|undefined;
  for(let index=headings.length-1;index>=0;index--)if(headings[index]![0]<=here){number=headings[index]![1];break;}
  entries.set(`bookmark:${name}`,{label:boundedLabel(text,"Untitled bookmark"),number,position:here});
 }
 for(const [note,text,here] of notes){
  if(entries.has(`note:${note}`))continue;
  entries.set(`note:${note}`,{label:boundedLabel(text,"Untitled note"),number:numbering.numbers.get(note),position:notePositions.get(note)??here});
 }
 return {entries,positions,headings:headingMap};
}

/** Headings in reading order, with stable identities and a bounded plain-text label. */
export function crossReferenceHeadings(root:AstNode):ReadonlyMap<string,{text:string;ordinal:number}>{
 return crossReferenceTargets(root).headings;
}

/** Split stored runs at whole cached-unit boundaries, including adjacent identical references. */
export function crossReferenceUnits(runs:readonly TextNode[]):Unit[]{
 const units:Unit[]=[];
 for(let index=0;index<runs.length;){
  const run=runs[index]!;
  const value=literal(run);
  const target=value?.properties["breditor/xref-target"],code=value?.properties["breditor/xref-display"],cached=value?.properties["breditor/xref-cached"];
  const parsed=parseCrossReferenceTarget(target);
  if(!parsed||typeof target!=="string"||(code!==1&&code!==2&&code!==3&&code!==4)||typeof cached!=="string"||!cached){
   units.push({kind:"run",run});
   index++;
   continue;
  }
  const reference:Reference={target,heading:parsed.identity,display:displays[code-1]!,cached};
  let end=index+1;
  while(end<runs.length){
   const next=literal(runs[end]!)?.properties;
   if(next?.["breditor/xref-target"]!==target||next["breditor/xref-display"]!==code||next["breditor/xref-cached"]!==cached)break;
   end++;
  }
  const stretch=runs.slice(index,end);
  index=end;
  const text=stretch.map(segment=>segment.text).join("");
  if(text.length%cached.length!==0||text!==cached.repeat(text.length/cached.length)){
   for(const segment of stretch)units.push({kind:"run",run:segment});
   continue;
  }
  let pieces:TextNode[]=[],used=0;
  for(const segment of stretch){
   let rest=segment.text;
   const formats=segment.formats.filter(prop=>prop.type!==format);
   while(rest.length){
    const width=Math.min(rest.length,cached.length-used);
    pieces.push({...segment,text:rest.slice(0,width),formats});
    rest=rest.slice(width);
    used+=width;
    if(used===cached.length){units.push({kind:"reference",reference,pieces});pieces=[];used=0;}
   }
  }
 }
 return units;
}

/** The live value of a reference held in block `from` (Rust `Targets::resolve`); a page keeps its cache. */
function liveLabel(reference:Reference,targets:CrossReferenceTargets,from:string|undefined):string|undefined{
 const entry=targets.entries.get(reference.target);
 if(!entry)return undefined;
 switch(reference.display){
  case "text":return entry.label;
  case "ordinal":return entry.number===undefined?undefined:String(entry.number);
  case "page":return reference.cached;
  case "relative":{const at=from===undefined?undefined:targets.positions.get(from);return at===undefined?undefined:entry.position<=at?"above":"below";}
 }
}

export function crossReferenceIssues(model:RichPresentationModel):readonly RichCrossReferenceIssue[]{
 let targets:CrossReferenceTargets|undefined;
 const issues:RichCrossReferenceIssue[]=[];
 for(const [block,node] of model.nodes){
  const runs=node.children.filter(isText);
  if(!runs.some(literal))continue;
  targets??=crossReferenceTargets(model.root);
  for(const unit of crossReferenceUnits(runs)){
   if(unit.kind!=="reference")continue;
   const live=liveLabel(unit.reference,targets,block);
   if(live!==unit.reference.cached)issues.push({...unit.reference,block,kind:live===undefined?"missing":"stale"});
  }
 }
 return issues;
}

export const crossReferenceStyles=
 "[data-rich-xref]{border-radius:3px;padding:0 2px;background:color-mix(in srgb,Highlight 12%,transparent);user-select:all}"+
 "[data-rich-xref-state=stale],[data-rich-xref-state=missing]{text-decoration:underline dotted}"+
 "[data-rich-xref-cache]{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}";

/** Keep the cached text in the light DOM, so selection and clipboard offsets still match Rust. */
export function createCrossReference(document:Document,reference:Reference,targets:CrossReferenceTargets,from:string|undefined,pieces:Node[]):HTMLElement{
 const span=document.createElement("span");
 const live=liveLabel(reference,targets,from);
 span.contentEditable="false";
 span.dataset["richXref"]=reference.heading;
 span.dataset["richXrefTarget"]=reference.target;
 if(live===reference.cached){span.append(...pieces);return span;}
 span.dataset["richXrefState"]=live===undefined?"missing":"stale";
 const cache=document.createElement("span");
 cache.dataset["richXrefCache"]="";
 cache.setAttribute("aria-hidden","true");
 cache.append(...pieces);
 const shown=document.createElement("span");
 const label=document.createElement("span");
 label.dataset["richXrefLive"]="";
 label.textContent=live??"Reference missing";
 shown.attachShadow({mode:"open"}).append(label);
 span.title=live===undefined?"Reference missing":`Stored text is “${reference.cached}”`;
 span.append(cache,shown);
 return span;
}

const prose=new Set(["breditor/paragraph","breditor/heading","breditor/details-summary"]);
function selectionTarget(model:RichPresentationModel):{selection:Extract<RichSelection,{kind:"text"}>;reference?:Reference}|undefined{
 const selection=model.view.selection;
 if(selection?.kind!=="text"||selection.anchor.block!==selection.focus.block)return;
 const block=model.nodes.get(selection.anchor.block);
 if(!block||!prose.has(block.type))return;
 const start=Math.min(Number(selection.anchor.offset),Number(selection.focus.offset));
 const end=Math.max(Number(selection.anchor.offset),Number(selection.focus.offset));
 let offset=0;
 for(const unit of crossReferenceUnits(block.children.filter(isText))){
  const after=offset+(unit.kind==="run"?unit.run.text.length:unit.reference.cached.length);
  if(unit.kind==="reference"&&offset===start&&after===end)return {selection,reference:unit.reference};
  offset=after;
 }
 return {selection};
}

type CrossReferenceCommand=Extract<RichCommand,{kind:"insertCrossReference"|"setCrossReference"|"updateCrossReferences"}>;
interface CrossReferenceControl {
 readonly id:string;
 readonly label:string;
 readonly fields?:readonly RichToolbarField[];
 enabled(model:RichPresentationModel):boolean;
 read?(model:RichPresentationModel):RichToolbarReading;
 command(model:RichPresentationModel,values:Readonly<Record<string,string>>):CrossReferenceCommand|null;
}

const kindOrder:readonly RichCrossReferenceTargetKind[]=["heading","bookmark","note","caption"];
const kindLabels:Readonly<Record<RichCrossReferenceTargetKind,string>>={heading:"Heading",bookmark:"Bookmark",note:"Note",caption:"Caption"};
/** The catalog template of each kind's choice (`crossReferenceTarget*`); kinds always numbered have no unnumbered form. */
const kindTemplates:Readonly<Record<RichCrossReferenceTargetKind,readonly [RichUiStringKey,RichUiStringKey|undefined]>>={
 heading:["crossReferenceTargetHeading",undefined],bookmark:["crossReferenceTargetBookmark","crossReferenceTargetBookmarkUnnumbered"],
 note:["crossReferenceTargetNote","crossReferenceTargetNoteUnnumbered"],caption:["crossReferenceTargetCaption",undefined],
};
/** Target choices for the extended form: every live target except the selection's own heading. Each choice carries
 * its English `label` and the catalog template the toolbar shows, so kind names follow the UI locale. */
function targetOptions(model:RichPresentationModel,block:string):RichToolbarChoice[]{
 const options:{kind:number;position:number;choice:RichToolbarChoice}[]=[];
 for(const [target,entry] of crossReferenceTargets(model.root).entries){
  const parsed=parseCrossReferenceTarget(target);
  if(!parsed||(parsed.kind==="heading"&&parsed.identity===block))continue;
  const [numbered,unnumbered]=kindTemplates[parsed.kind],key=entry.number===undefined?unnumbered:numbered;
  const label=`${kindLabels[parsed.kind]}${entry.number===undefined?"":` ${entry.number}`}: ${entry.label}`;
  const text=key&&Object.freeze({key,values:Object.freeze(entry.number===undefined?{label:entry.label}:{number:entry.number,label:entry.label})});
  options.push({kind:kindOrder.indexOf(parsed.kind),position:entry.position,choice:Object.freeze(text?{value:target,label,text}:{value:target,label})});
 }
 return options.sort((a,b)=>a.kind-b.kind||a.position-b.position).map(({choice})=>choice);
}

/** Stock cross-reference forms, shared by the local and the collaborative toolbars. Version 2 (`targets-v1`)
 * offers every target and display; version 1 offers heading text and number. */
export function crossReferenceControlDefinitions(version:1|2=1):readonly CrossReferenceControl[]{
 const update:CrossReferenceControl={
  id:"update-cross-references",label:"Update cross-references",
  enabled:model=>crossReferenceIssues(model).some(issue=>issue.kind==="stale"),
  command:()=>({kind:"updateCrossReferences"}),
 };
 if(version===2)return [{
  id:"cross-reference-target",label:"Cross-reference",
  fields:[{id:"target",label:"Target",type:"select"},
   {id:"show",label:"Show",type:"select",options:[{value:"text",label:"Text"},{value:"ordinal",label:"Number"},{value:"page",label:"Page"},{value:"relative",label:"Above or below"}]}],
  enabled:model=>{
   const target=selectionTarget(model);
   return !!target&&targetOptions(model,target.selection.anchor.block).length>0;
  },
  read:model=>{
   const target=selectionTarget(model);
   if(!target)return {kind:"unavailable"};
   return {kind:target.reference?"uniform":"unset",values:{target:target.reference?.target??"",show:target.reference?.display??"text"},options:{target:targetOptions(model,target.selection.anchor.block)}};
  },
  command:(model,fields)=>{
   const target=selectionTarget(model);
   const stored=fields["target"],display=fields["show"]??"text";
   const parsed=parseCrossReferenceTarget(stored);
   if(!target||!stored||!parsed||(parsed.kind==="heading"&&parsed.identity===target.selection.anchor.block)||!(displays as readonly string[]).includes(display))return null;
   return {kind:target.reference?"setCrossReference":"insertCrossReference",data:{selection:target.selection,target:stored,display:display as RichCrossReferenceDisplay}};
  },
 },update];
 return [
  {
   id:"cross-reference",label:"Cross-reference",
   fields:[{id:"heading",label:"Heading",type:"select"},
    {id:"display",label:"Display",type:"select",options:[{value:"text",label:"Heading text"},{value:"ordinal",label:"Heading number"}]}],
   enabled:model=>{
    const target=selectionTarget(model);
    return !!target&&[...crossReferenceHeadings(model.root).keys()].some(heading=>heading!==target.selection.anchor.block);
   },
   read:model=>{
    const target=selectionTarget(model);
    if(!target)return {kind:"unavailable"};
    const headings=[...crossReferenceHeadings(model.root)].filter(([block])=>block!==target.selection.anchor.block)
     .map(([block,heading])=>({value:block,label:`${heading.ordinal}. ${heading.text}`}));
    return {kind:target.reference?"uniform":"unset",values:{heading:target.reference?.heading??"",display:target.reference?.display??"text"},options:{heading:headings}};
   },
   command:(model,fields)=>{
    const target=selectionTarget(model);
    const heading=fields["heading"],display=fields["display"]??"text";
    if(!target||!heading||heading===target.selection.anchor.block||(display!=="text"&&display!=="ordinal"))return null;
    return {kind:target.reference?"setCrossReference":"insertCrossReference",data:{selection:target.selection,heading,display}};
   },
  },
  update,
 ];
}

export function crossReferenceToolbarControls<P extends RichSelectionPolicy>(core:RichCoreEditor<P>):readonly ToolbarControl<P>[] {
 if(core.supportsCrossReferences?.()!==true)return [];
 return crossReferenceControlDefinitions(core.crossReferenceVersion?.()===2?2:1).map(definition=>({
  id:definition.id,label:definition.label,owner:core,
  ...(definition.fields?{fields:definition.fields}:{}),
  ...(definition.read?{read:context=>definition.read!(context.model)}:{}),
  enabled:context=>definition.enabled(context.model),
  command:(context,_value,values={})=>definition.command(context.model,values),
 }));
}
