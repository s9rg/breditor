// V6 heading fields, local and shared. Rust owns cached units, writes and history.
import type {ToolbarControl} from "./actions.js";
import type {RichCommand,RichCoreEditor,RichSelection,RichSelectionPolicy} from "./core.js";
import type {RichToolbarField,RichToolbarReading} from "./toolbar_control_view.js";
import {id,type AstNode,type ElementNode,type RichPresentationModel,type TextNode} from "./model.js";

const format="breditor/cross-reference";
const invalid=/[\u0000-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]/u;
const encoder=new TextEncoder();
export type RichCrossReferenceDisplay="text"|"ordinal";
export interface RichCrossReferenceIssue {
 readonly kind:"missing"|"stale";
 readonly block:string;
 readonly heading:string;
 readonly display:RichCrossReferenceDisplay;
 readonly cached:string;
}
interface Reference {heading:string;display:RichCrossReferenceDisplay;cached:string}
interface Heading {text:string;ordinal:number}

type Unit={kind:"run";run:TextNode}|{kind:"reference";reference:Reference;pieces:TextNode[]};
const literal=(run:TextNode)=>run.formats.find(value=>value.type===format);
const isText=(node:AstNode):node is TextNode=>node.kind==="text";
function headingLabel(node:ElementNode):string{
 let label="",bytes=0;
 for(const run of node.children){
  if(!isText(run)||literal(run))continue;
  for(const c of run.text){
   const character=invalid.test(c)?" ":c;
   const size=encoder.encode(character).length;
   if(bytes+size>1024)return label.replace(/^ +| +$/g,"")||"Untitled heading";
   label+=character;
   bytes+=size;
  }
 }
 return label.replace(/^ +| +$/g,"")||"Untitled heading";
}

/** Headings are in reading order, with stable identities and a bounded plain-text label. */
export function crossReferenceHeadings(root:AstNode):ReadonlyMap<string,Heading>{
 const headings=new Map<string,Heading>();
 const stack=[root];
 while(stack.length){
  const node=stack.pop()!;
  if(node.kind!=="element")continue;
  if(node.type==="breditor/heading"){
   headings.set(id(node),{text:headingLabel(node),ordinal:headings.size+1});
   continue;
  }
  for(let index=node.children.length-1;index>=0;index--)stack.push(node.children[index]!);
 }
 return headings;
}

/** Split stored runs at whole cached-unit boundaries, including adjacent identical references. */
export function crossReferenceUnits(runs:readonly TextNode[]):Unit[]{
 const units:Unit[]=[];
 for(let index=0;index<runs.length;){
  const run=runs[index]!;
  const value=literal(run);
  const target=value?.properties["breditor/xref-target"],code=value?.properties["breditor/xref-display"],cached=value?.properties["breditor/xref-cached"];
  if(typeof target!=="string"||!target.startsWith("heading:")||(code!==1&&code!==2)||typeof cached!=="string"||!cached){
   units.push({kind:"run",run});
   index++;
   continue;
  }
  const reference:Reference={heading:target.slice(8),display:code===1?"text":"ordinal",cached};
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

function liveLabel(reference:Reference,headings:ReadonlyMap<string,Heading>):string|undefined{
 const heading=headings.get(reference.heading);
 return heading&&(reference.display==="text"?heading.text:String(heading.ordinal));
}

export function crossReferenceIssues(model:RichPresentationModel):readonly RichCrossReferenceIssue[]{
 let headings:ReadonlyMap<string,Heading>|undefined;
 const issues:RichCrossReferenceIssue[]=[];
 for(const [block,node] of model.nodes){
  const runs=node.children.filter(isText);
  if(!runs.some(literal))continue;
  headings??=crossReferenceHeadings(model.root);
  for(const unit of crossReferenceUnits(runs)){
   if(unit.kind!=="reference")continue;
   const live=liveLabel(unit.reference,headings);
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
export function createCrossReference(document:Document,reference:Reference,headings:ReadonlyMap<string,Heading>,pieces:Node[]):HTMLElement{
 const span=document.createElement("span");
 const live=liveLabel(reference,headings);
 span.contentEditable="false";
 span.dataset["richXref"]=reference.heading;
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

/** Stock cross-reference forms, shared by the local and the collaborative toolbars. */
export function crossReferenceControlDefinitions():readonly CrossReferenceControl[]{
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
  {
   id:"update-cross-references",label:"Update cross-references",
   enabled:model=>crossReferenceIssues(model).some(issue=>issue.kind==="stale"),
   command:()=>({kind:"updateCrossReferences"}),
  },
 ];
}

export function crossReferenceToolbarControls<P extends RichSelectionPolicy>(core:RichCoreEditor<P>):readonly ToolbarControl<P>[] {
 if(core.supportsCrossReferences?.()!==true)return [];
 return crossReferenceControlDefinitions().map(definition=>({
  id:definition.id,label:definition.label,owner:core,
  ...(definition.fields?{fields:definition.fields}:{}),
  ...(definition.read?{read:context=>definition.read!(context.model)}:{}),
  enabled:context=>definition.enabled(context.model),
  command:(context,_value,values={})=>definition.command(context.model,values),
 }));
}
