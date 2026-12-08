import type {RichBulletStyle,RichBulletStylePatch,RichListItemValuePatch,RichListNumberingPatch,RichListNumberStyle,RichSelectionPolicy} from "./core.js";
import {id,selectedText,type ElementNode,type RichPresentationModel} from "./model.js";
import type {ActionContext} from "./actions.js";
import type {RichToolbarField,RichToolbarReading} from "./toolbar_control_view.js";
import {bulletStyleOf,bulletStyles,listItemValueOf,listNumberStyles,listNumberingOf} from "./list_numbering_presentation.js";
import {isRichV4Family} from "./rich_language.js";
interface NumberingReader {richLanguageVersion?():1|2|3|4|5|6;supportsListNumbering?():boolean;supportsListMarkers?():boolean}
/** Highest native ordinal; Rust also checks that the final ordinal fits. */
const MAX_ORDINAL=2_147_483_647;
const lists=new Set(["breditor/bullet-list","breditor/ordered-list","breditor/task-list"]);
function nearestList(model:RichPresentationModel,block:string):ElementNode|undefined{
 let node=model.nodes.get(block);
 while(node){if(lists.has(node.type))return node;node=model.parents.get(id(node));}
 return undefined;
}
/** The ordered list that directly owns the whole selection; a nested bullet or task list is its own
 * target, so it never borrows an ancestor's numbering. */
export function selectedOrderedList(model:RichPresentationModel):ElementNode|undefined{
 const s=model.view.selection;
 if(s?.kind==="node"){const node=model.nodes.get(s.block);return node?.type==="breditor/ordered-list"?node:node?nearestList(model,id(node)):undefined;}
 if(s?.kind!=="text"||!selectedText(model))return undefined;
 const a=nearestList(model,s.anchor.block),f=nearestList(model,s.focus.block);
 return a&&a===f&&a.type==="breditor/ordered-list"?a:undefined;
}
export interface ListNumberingControl {
 readonly id:string;readonly label:string;readonly fields:readonly RichToolbarField[];
 read(model:RichPresentationModel):RichToolbarReading;
 patch(model:RichPresentationModel,fields:Readonly<Record<string,string>>):RichListNumberingPatch|null;
}
/** One owner-bound V4 control; it reads the admitted AST and produces intent only. A rich V6 owner
 * also offers `decimal-leading-zero` (01, 02, 03). */
export function listNumberingControl(core:NumberingReader):ListNumberingControl{
 if(!isRichV4Family(core.richLanguageVersion?.())||core.supportsListNumbering?.()!==true)throw Error("Use an explicitly selected matching rich V4 owner");
 const markers=core.supportsListMarkers?.()===true;
 const styleOptions=[{value:"default",label:"Default"},{value:"decimal",label:"1, 2, 3"},...(markers?[{value:"decimal-leading-zero",label:"01, 02, 03"}]:[]),{value:"lower-alpha",label:"a, b, c"},{value:"upper-alpha",label:"A, B, C"},{value:"lower-roman",label:"i, ii, iii"},{value:"upper-roman",label:"I, II, III"}];
 return Object.freeze({id:"list-numbering",label:"List numbering",fields:Object.freeze([
  {id:"style",label:"Numbering style",type:"select",options:styleOptions},
  {id:"order",label:"Counting order",type:"select",options:[{value:"ascending",label:"Ascending"},{value:"reversed",label:"Reversed (counts down)"}]},
  {id:"start",label:"Start at",type:"number",min:1,max:MAX_ORDINAL,placeholder:"1"},
 ] satisfies RichToolbarField[]),
 read(model:RichPresentationModel):RichToolbarReading{
  const list=selectedOrderedList(model);if(!list)return {kind:"unavailable"};
  const value=listNumberingOf(list)!;
  return {kind:"uniform",values:{style:value.style===undefined?"default":listNumberStyles[value.style-1]!,order:value.reversed?"reversed":"ascending",start:String(value.start)}};
 },
 patch(model:RichPresentationModel,fields:Readonly<Record<string,string>>):RichListNumberingPatch|null{
  const list=selectedOrderedList(model);if(!list)return null;
  const current=listNumberingOf(list)!,patch:RichListNumberingPatch={list:id(list)};
  const style=fields["style"],order=fields["order"],start=fields["start"];
  if(style){
   if(style!=="default"&&(!(listNumberStyles as readonly string[]).includes(style)||(style==="decimal-leading-zero"&&!markers)))throw new TypeError("Unknown numbering style");
   const next=style==="default"?undefined:listNumberStyles.indexOf(style as RichListNumberStyle)+1;
   if(next!==current.style)patch.style=style==="default"?null:style as RichListNumberStyle;
  }
  if(order){
   if(order!=="ascending"&&order!=="reversed")throw new TypeError("Unknown counting order");
   if((order==="reversed")!==current.reversed)patch.reversed=order==="reversed";
  }
  if(start){
   if(!/^[1-9][0-9]*$/.test(start))throw new TypeError("Enter a whole starting number");
   const n=Number(start);if(!Number.isSafeInteger(n)||n>MAX_ORDINAL)throw new TypeError("Starting number is outside its supported range");
   if(n!==current.start)patch.start=n;
  }
  return Object.keys(patch).length>1?patch:null;
 }});
}
/** Toolbar adapter: native commands only, bound to the same owner it was built for. */
export function listNumberingToolbarControl<P extends RichSelectionPolicy>(core:NumberingReader&object){
 const spec=listNumberingControl(core);
 return {id:spec.id,label:spec.label,fields:spec.fields,mixedHint:"Numbering applies to the whole ordered list that contains the selection.",
  read:(c:ActionContext<P>)=>spec.read(c.model),enabled:(c:ActionContext<P>)=>selectedOrderedList(c.model)!==undefined,
  command(c:ActionContext<P>,_value?:string,fields:Readonly<Record<string,string>>={}){if(c.core!==core)throw Error("Numbering control belongs to a different Rust owner");const data=spec.patch(c.model,fields);return data?{kind:"setListNumbering" as const,data}:null;}};
}

/** The bullet list that directly owns the whole selection (a nested list is its own target). */
export function selectedBulletList(model:RichPresentationModel):ElementNode|undefined{
 const s=model.view.selection;
 if(s?.kind==="node"){const node=model.nodes.get(s.block);return node?.type==="breditor/bullet-list"?node:node&&nearestList(model,id(node))?.type==="breditor/bullet-list"?nearestList(model,id(node)):undefined;}
 if(s?.kind!=="text"||!selectedText(model))return undefined;
 const a=nearestList(model,s.anchor.block),f=nearestList(model,s.focus.block);
 return a&&a===f&&a.type==="breditor/bullet-list"?a:undefined;
}
/** The list item that directly owns a caret or a selection within one item of an ordered list. */
export function selectedOrderedItem(model:RichPresentationModel):ElementNode|undefined{
 const s=model.view.selection;if(s?.kind!=="text"||!selectedText(model))return undefined;
 const item=(block:string):ElementNode|undefined=>{let node=model.nodes.get(block);while(node){if(node.type==="breditor/list-item"||node.type==="breditor/task-item")return node;if(lists.has(node.type))return undefined;node=model.parents.get(id(node));}return undefined;};
 const a=item(s.anchor.block),f=item(s.focus.block);
 if(!a||a!==f||a.type!=="breditor/list-item")return undefined;
 return model.parents.get(id(a))?.type==="breditor/ordered-list"?a:undefined;
}
function requireMarkers(core:NumberingReader):void{
 if(core.richLanguageVersion?.()!==6||core.supportsListMarkers?.()!==true)throw Error("Use an explicitly selected matching rich V6 owner");
}
/** Owner-bound rich V6 Bullet style control: Default (the depth cycle), Disc, Circle or Square. */
export function bulletStyleControl(core:NumberingReader){
 requireMarkers(core);
 return Object.freeze({id:"bullet-style",label:"Bullet style",fields:Object.freeze([
  {id:"style",label:"Bullet marker",type:"select",options:[{value:"default",label:"Default"},{value:"disc",label:"● Disc"},{value:"circle",label:"○ Circle"},{value:"square",label:"■ Square"}]},
 ] satisfies RichToolbarField[]),
 read(model:RichPresentationModel):RichToolbarReading{
  const list=selectedBulletList(model);if(!list)return {kind:"unavailable"};
  return {kind:"uniform",values:{style:bulletStyleOf(list)??"default"}};
 },
 patch(model:RichPresentationModel,fields:Readonly<Record<string,string>>):RichBulletStylePatch|null{
  const list=selectedBulletList(model);if(!list)return null;const style=fields["style"];if(!style)return null;
  if(style!=="default"&&!(bulletStyles as readonly string[]).includes(style))throw new TypeError("Unknown bullet marker");
  const next=style==="default"?null:style as RichBulletStyle;
  return next===(bulletStyleOf(list)??null)?null:{list:id(list),style:next};
 }});
}
/** Owner-bound rich V6 Item number control: an explicit ordinal for the selected ordered-list item. An
 * empty field clears it, so the item counts on from the previous one again. */
export function listItemValueControl(core:NumberingReader){
 requireMarkers(core);
 return Object.freeze({id:"list-item-value",label:"Item number",fields:Object.freeze([
  {id:"value",label:"Number this item",type:"number",min:1,max:MAX_ORDINAL,placeholder:"Counted"},
 ] satisfies RichToolbarField[]),
 read(model:RichPresentationModel):RichToolbarReading{
  const item=selectedOrderedItem(model);if(!item)return {kind:"unavailable"};
  const own=listItemValueOf(item);
  return own===undefined?{kind:"unset",values:{value:""}}:{kind:"uniform",values:{value:String(own)}};
 },
 patch(model:RichPresentationModel,fields:Readonly<Record<string,string>>):RichListItemValuePatch|null{
  const item=selectedOrderedItem(model);if(!item)return null;const raw=fields["value"]??"";
  let value:number|null=null;
  if(raw!==""){
   if(!/^[1-9][0-9]*$/.test(raw))throw new TypeError("Enter a whole item number");
   value=Number(raw);if(!Number.isSafeInteger(value)||value>MAX_ORDINAL)throw new TypeError("Item number is outside its supported range");
  }
  return value===(listItemValueOf(item)??null)?null:{item:id(item),value};
 }});
}
/** The outermost ordered list of the selected list's legal chain: ordered lists directly inside an ordered
 * list's items continue their parent's multi-level numbers. */
export function legalChainRoot(model:RichPresentationModel,list:ElementNode):ElementNode{
 let root=list;
 for(;;){const item=model.parents.get(id(root)),parent=item?.type==="breditor/list-item"?model.parents.get(id(item)):undefined;
  if(parent?.type!=="breditor/ordered-list")return root;root=parent;}
}
/** Owner-bound rich V6 Multi-level numbers control: stores legal numbering (1., 1.1., 1.1.1.) on the outermost
 * ordered list of the selected chain, or removes it. */
export function legalNumberingControl(core:NumberingReader){
 requireMarkers(core);
 const target=(model:RichPresentationModel)=>{const list=selectedOrderedList(model);return list?legalChainRoot(model,list):undefined;};
 return Object.freeze({id:"list-legal",label:"Multi-level numbers",fields:Object.freeze([
  {id:"legal",label:"Numbering",type:"select",options:[{value:"off",label:"1, 2, 3"},{value:"on",label:"1., 1.1., 1.1.1."}]},
 ] satisfies RichToolbarField[]),
 read(model:RichPresentationModel):RichToolbarReading{
  const root=target(model);if(!root)return {kind:"unavailable"};
  return {kind:"uniform",values:{legal:listNumberingOf(root)!.legal?"on":"off"}};
 },
 patch(model:RichPresentationModel,fields:Readonly<Record<string,string>>):RichListNumberingPatch|null{
  const root=target(model),legal=fields["legal"];if(!root||!legal)return null;
  if(legal!=="on"&&legal!=="off")throw new TypeError("Unknown multi-level numbering");
  return (legal==="on")===listNumberingOf(root)!.legal?null:{list:id(root),legal:legal==="on"};
 }});
}
/** Rich V6 toolbar adapters (Bullet style, Item number, Multi-level numbers): native commands only, owner-bound. */
export function listMarkerToolbarControls<P extends RichSelectionPolicy>(core:NumberingReader&object){
 const bullet=bulletStyleControl(core),item=listItemValueControl(core),legal=legalNumberingControl(core);
 const owned=(c:ActionContext<P>)=>{if(c.core!==core)throw Error("List marker control belongs to a different Rust owner");};
 return [
  {id:bullet.id,label:bullet.label,fields:bullet.fields,mixedHint:"The marker applies to the whole bullet list that contains the selection.",
   read:(c:ActionContext<P>)=>bullet.read(c.model),enabled:(c:ActionContext<P>)=>selectedBulletList(c.model)!==undefined,
   command(c:ActionContext<P>,_value?:string,fields:Readonly<Record<string,string>>={}){owned(c);const data=bullet.patch(c.model,fields);return data?{kind:"setBulletStyle" as const,data}:null;}},
  {id:item.id,label:item.label,fields:item.fields,mixedHint:"The number applies to the ordered-list item that contains the caret.",
   read:(c:ActionContext<P>)=>item.read(c.model),enabled:(c:ActionContext<P>)=>selectedOrderedItem(c.model)!==undefined,
   command(c:ActionContext<P>,_value?:string,fields:Readonly<Record<string,string>>={}){owned(c);const data=item.patch(c.model,fields);return data?{kind:"setListItemValue" as const,data}:null;}},
  {id:legal.id,label:legal.label,fields:legal.fields,mixedHint:"Multi-level numbers apply to the outermost numbered list and every numbered list nested in it.",
   read:(c:ActionContext<P>)=>legal.read(c.model),enabled:(c:ActionContext<P>)=>selectedOrderedList(c.model)!==undefined,
   command(c:ActionContext<P>,_value?:string,fields:Readonly<Record<string,string>>={}){owned(c);const data=legal.patch(c.model,fields);return data?{kind:"setListNumbering" as const,data}:null;}},
 ];
}
