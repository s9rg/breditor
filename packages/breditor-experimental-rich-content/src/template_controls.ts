// Stock V6 forms prepare commands. The editor owner applies policy, identity and history checks.
import type {ToolbarControl} from "./actions.js";
import type {RichCommand,RichCoreEditor,RichSelection,RichSelectionPolicy} from "./core.js";
import {id,type ElementNode,type RichPresentationModel,type TextNode} from "./model.js";
import {replaceableFlowV2,structuralIntervalV2} from "./structural_context_v2.js";
import {groupMergeFieldRuns,isRichFieldLabel,isRichFieldName,isRichFieldValue,richTemplateSlotKind,templateSlotOf} from "./templates.js";
import type {RichToolbarField,RichToolbarReading} from "./toolbar_control_view.js";

type TemplateCommand=Extract<RichCommand,{kind:"insertMergeField"|"setMergeField"|"wrapTemplateSlot"|"setTemplateSlot"|"unwrapTemplateSlot"}>;
type Values=Readonly<Record<string,string>>;
interface TemplateControl {
 readonly id:string;
 readonly label:string;
 readonly fields?:readonly RichToolbarField[];
 enabled(model:RichPresentationModel):boolean;
 read?(model:RichPresentationModel):RichToolbarReading;
 command(model:RichPresentationModel,values:Values,allocate:(kind:string)=>string):TemplateCommand|null;
}

function fieldTarget(model:RichPresentationModel){
 const selection=model.view.selection;
 if(selection?.kind!=="text"||selection.anchor.block!==selection.focus.block)return;
 const block=model.nodes.get(selection.anchor.block);
 if(!block||!["breditor/paragraph","breditor/heading","breditor/details-summary"].includes(block.type))return;
 const start=Math.min(Number(selection.anchor.offset),Number(selection.focus.offset));
 const end=Math.max(Number(selection.anchor.offset),Number(selection.focus.offset));
 if(start===end)return {selection};
 let offset=0;
 for(const unit of groupMergeFieldRuns(block.children.filter((node):node is TextNode=>node.kind==="text"))){
  const next=offset+(unit.kind==="run"?unit.run.text.length:unit.field.label.length);
  if(unit.kind==="field"&&start>=offset&&end<=next){
   const target:Extract<RichSelection,{kind:"text"}>={
    kind:"text",
    anchor:{block:id(block),offset:String(offset),affinity:"after"},
    focus:{block:id(block),offset:String(next),affinity:"before"},
   };
   return {selection:target,field:unit.field};
  }
  offset=next;
 }
 return {selection};
}

function enclosingSlot(model:RichPresentationModel,block:string){
 for(let node=model.nodes.get(block);node;node=model.parents.get(id(node))){
  if(node.type===richTemplateSlotKind)return node;
 }
 return undefined;
}

// Slots share quote grammar. The title, notes and root-only break and contents blocks
// cannot be moved into them, even when those blocks sit between two selected paragraphs.
const rootOnlySlotChildren=new Set([
 "breditor/document-title","breditor/notes","breditor/page-break","breditor/table-of-contents",
]);
function slotTarget(model:RichPresentationModel){
 const selection=model.view.selection;
 if(selection?.kind==="gap"){
  const parent=selection.parent;
  const slot="block" in parent?enclosingSlot(model,parent.block):undefined;
  return slot?{slot}:undefined;
 }
 if(selection?.kind==="node"){
  const slot=enclosingSlot(model,selection.block);
  if(slot)return {slot};
 }else if(selection?.kind==="text"){
  const start=enclosingSlot(model,selection.anchor.block);
  const end=enclosingSlot(model,selection.focus.block);
  if(start||end)return start&&start===end?{slot:start}:undefined;
 }
 const range=structuralIntervalV2(model,(value,node)=>
  replaceableFlowV2(value,node)||value.parents.get(id(node))?.type==="breditor/note");
 if(!range||range.nodes.some(node=>rootOnlySlotChildren.has(node.type)||containsSlot(node)))return;
 return {range};
}

function containsSlot(node:ElementNode):boolean{
 return node.type===richTemplateSlotKind||node.children.some(child=>child.kind==="element"&&containsSlot(child));
}

function namedValues(values:Values){
 const name=values["name"],label=values["label"];
 if(!isRichFieldName(name)||!isRichFieldLabel(label))
  throw new TypeError("Enter a valid name and a plain-text label without leading or trailing whitespace.");
 return {name,label};
}

const nameField:RichToolbarField={id:"name",label:"Name",type:"text",maxLength:64};
const labelField:RichToolbarField={id:"label",label:"Label",type:"text",maxLength:256};

export function templateControlDefinitions():readonly TemplateControl[]{
 return [
  {
   id:"merge-field",label:"Merge field",
   fields:[
    nameField,labelField,
    {id:"fallback",label:"Missing value",type:"select",options:[{value:"report",label:"Report missing value"},{value:"default",label:"Use default text"}]},
    {id:"default",label:"Default text",type:"text",maxLength:1024,enabledWhen:{field:"fallback",value:"default"}},
   ],
   enabled:model=>fieldTarget(model)!==undefined,
   read(model){
    const target=fieldTarget(model);
    if(!target)return {kind:"unavailable"};
    const field=target.field;
    if(!field)return {kind:"unset",values:{fallback:"report"}};
    return {kind:"uniform",values:{name:field.name,label:field.label,fallback:field.default===undefined?"report":"default",default:field.default??""}};
   },
   command(model,values){
    const target=fieldTarget(model);
    if(!target)return null;
    const fallback=values["fallback"]==="default"?values["default"]??"":null;
    if(fallback!==null&&!isRichFieldValue(fallback))throw new TypeError("Default text must be plain text of at most 1024 bytes.");
    return {kind:target.field?"setMergeField":"insertMergeField",data:{...namedValues(values),selection:target.selection,default:fallback}};
   },
  },
  {
   id:"template-slot",label:"Template slot",
   fields:[nameField,labelField,{id:"required",label:"Content",type:"select",options:[{value:"optional",label:"Optional"},{value:"required",label:"Required"}]}],
   enabled:model=>slotTarget(model)!==undefined,
   read(model){
    const target=slotTarget(model);
    if(!target)return {kind:"unavailable"};
    const slot=target.slot&&templateSlotOf(target.slot);
    return slot?{kind:"uniform",values:{name:slot.name,label:slot.label,required:slot.required?"required":"optional"}}:{kind:"unset",values:{required:"optional"}};
   },
   command(model,values,allocate){
    const target=slotTarget(model);
    if(!target)return null;
    const properties={...namedValues(values),required:values["required"]==="required"};
    return target.slot
     ?{kind:"setTemplateSlot",data:{...properties,slot:id(target.slot)}}
     :{kind:"wrapTemplateSlot",data:{...properties,first:target.range.first,last:target.range.last,wrapper:allocate("template-slot")}};
   },
  },
  {
   id:"remove-template-slot",label:"Remove template slot",
   enabled:model=>slotTarget(model)?.slot!==undefined,
   command(model){
    const slot=slotTarget(model)?.slot;
    return slot?{kind:"unwrapTemplateSlot",data:{slot:id(slot)}}:null;
   },
  },
 ];
}

export function templateToolbarControls<P extends RichSelectionPolicy>(core:RichCoreEditor<P>):readonly ToolbarControl<P>[] {
 if(core.supportsTemplates?.()!==true)return [];
 return templateControlDefinitions().map(definition=>({
  id:definition.id,label:definition.label,owner:core,
  ...(definition.fields?{fields:definition.fields}:{}),
  ...(definition.read?{read:context=>definition.read!(context.model)}:{}),
  enabled:context=>context.core===core&&definition.enabled(context.model),
  command:(context,_value,values={})=>context.core===core?definition.command(context.model,values,context.allocate):null,
 }));
}
