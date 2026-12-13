/**
 * Rich V6 slice 21: the **Whiteboard** toolbar control. On a text or node selection it inserts a new board after the
 * selected block (as a rule); on a node-selected board it edits that board's title and height. Each apply is one
 * native command and one Undo step. Drawing happens on the board itself (`mountWhiteboard`), never in this form.
 */
import type {RichCoreEditor,RichSelectionPolicy} from "./core.js";
import {positionAfter,type ActionContext,type ToolbarControl} from "./actions.js";
import type {RichControlAttachPort,RichToolbarField,RichToolbarReading} from "./toolbar_control_view.js";
import type {ElementNode} from "./model.js";
import {isWhiteboard,readWhiteboard,richWhiteboardDefaults,richWhiteboardLimits,type RichWhiteboardStoredElement} from "./whiteboard.js";
import {insertWhiteboard,setWhiteboard} from "./whiteboard_commands.js";

type WhiteboardOwner={richLanguageVersion?():number;supportsWhiteboards?():boolean};
type ModelLike={readonly view:{readonly selection:unknown};readonly nodes:ReadonlyMap<string,ElementNode>};
/** The node-selected board of `model`, if any. */
export function selectedWhiteboard(model:ModelLike):ElementNode|undefined{
 const selection=model.view.selection as {kind?:string;block?:string}|null;if(selection?.kind!=="node"||selection.block===undefined)return undefined;
 const node=model.nodes.get(selection.block);return isWhiteboard(node as never)?node:undefined;
}
export interface RichWhiteboardControlLabels {readonly control:string;readonly title:string;readonly height:string}
export const defaultRichWhiteboardControlLabels:RichWhiteboardControlLabels=Object.freeze({control:"Whiteboard",title:"Title",height:"Height"});
/** The editor-independent form and its checked result: `edit` names the selected board an apply changes. */
export interface RichWhiteboardControlDefinition {
 readonly id:"whiteboard";readonly label:string;readonly fields:readonly RichToolbarField[];
 read(model:ModelLike):RichToolbarReading;
 /** Throws `TypeError` for a title or height the whiteboard law refuses. */
 apply(model:ModelLike,values:Readonly<Record<string,string>>):{readonly title:string;readonly height:number;readonly edit?:string};
 attach(port:RichControlAttachPort):void;
}
export function whiteboardControlDefinition(options:{readonly labels?:Partial<RichWhiteboardControlLabels>}={}):RichWhiteboardControlDefinition{
 const labels={...defaultRichWhiteboardControlLabels,...options.labels};
 return Object.freeze({id:"whiteboard" as const,label:labels.control,
  fields:Object.freeze([
   {id:"title",label:labels.title,type:"text" as const,maxLength:richWhiteboardLimits.titleBytes},
   {id:"height",label:labels.height,type:"number" as const,min:richWhiteboardLimits.minHeight,max:richWhiteboardLimits.maxHeight},
  ]),
  read(model:ModelLike):RichToolbarReading{
   const node=selectedWhiteboard(model);
   if(!node)return {kind:"unset",values:{title:"",height:String(richWhiteboardDefaults.height)}};
   const board=readWhiteboard(node as unknown as RichWhiteboardStoredElement);
   return {kind:"uniform",values:{title:board.title,height:String(board.height)}};
  },
  apply(model:ModelLike,values:Readonly<Record<string,string>>){
   const title=(values["title"]??"").trim(),raw=(values["height"]??"").trim(),height=raw===""?richWhiteboardDefaults.height:Number(raw);
   if(!/^[0-9]+$/.test(raw===""?"0":raw))throw new TypeError("Whiteboard refused: board-height");
   const node=selectedWhiteboard(model);
   // The pure command checks the title and height under the whiteboard law (and throws its refusal).
   if(node){setWhiteboard(node as never,{title,height});return {title,height,edit:String(node.properties["breditor/block-id"])};}
   insertWhiteboard("check",title,height);return {title,height};
  },
  attach(port:RichControlAttachPort):void{
   // Enter on a node-selected board opens the form; double-click inside a board belongs to the board's own editing.
   port.surface.addEventListener("keydown",event=>{
    if(event.key!=="Enter"||event.defaultPrevented)return;
    const target=event.target as Element|null;if(target?.closest?.("[data-rich-whiteboard-editor]"))return;
    const selected=port.surface.querySelector(".breditor-whiteboard[data-node-selected]");if(!selected)return;
    event.preventDefault();event.stopImmediatePropagation();port.activate();},{capture:true,signal:port.signal});
  }});
}
/** The local V6 Whiteboard toolbar control (empty for owners without `supportsWhiteboards`). */
export function whiteboardToolbarControls<P extends RichSelectionPolicy>(core:RichCoreEditor<P>&WhiteboardOwner,options:{readonly labels?:Partial<RichWhiteboardControlLabels>}={}):readonly ToolbarControl<P>[]{
 if(core.richLanguageVersion?.()!==6||core.supportsWhiteboards?.()!==true)return Object.freeze([]);
 const definition=whiteboardControlDefinition(options);
 return Object.freeze([{id:definition.id,label:definition.label,owner:core,fields:definition.fields,attach:definition.attach,
  enabled:(c:ActionContext<P>)=>{const s=c.model.view.selection;return s!==null&&s?.kind!=="document";},
  read:(c:ActionContext<P>)=>definition.read(c.model),
  command:(c:ActionContext<P>,_value:unknown,values:Readonly<Record<string,string>>={})=>{
   if(c.core!==core)throw Error("Whiteboard control belongs to a different Rust owner");
   const result=definition.apply(c.model,values);
   return result.edit!==undefined?{kind:"setWhiteboard",data:{block:result.edit,title:result.title,height:result.height}}
    :{kind:"insertWhiteboard",data:{position:positionAfter(c),block:c.allocate("whiteboard"),title:result.title,height:result.height}};}} as ToolbarControl<P>]);
}
