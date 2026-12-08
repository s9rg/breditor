/**
 * Opt-in presentation extensions and developer inspection for local, document, shared and shared-document DOM
 * coordinators (docs/EXTENSION_SDK.md). Neither tool reads or writes editable DOM state, publishes a command, or
 * is mounted by default.
 *
 * - `mountRichDecorations`: a host callback derives per-block highlights and placeholder labels from the current
 *   document, painted on an inert `aria-hidden` overlay above the surface. Stored content, the selection and
 *   exported data never change. A callback that throws or returns invalid decorations is isolated: its layer is
 *   cleared, the failure is reported once per revision, and it is retried on the next publication.
 * - `attachRichInspector`: a read-only projection of the owner revision, selection, structural document,
 *   rendered text blocks (with any model/render difference) and toolbar command state. Detaching it removes its
 *   subscriptions and publishes nothing.
 */
import {createRichStyleElement} from "./style_element.js";
import type {RichContextUiHost} from "./context_ui_types.js";

/** The owner read both tools use: the coordinator's `view()` (local `RichEditorView`, shared `SharedEditorView`). */
export interface RichDeveloperToolsHost extends Pick<RichContextUiHost,"surface"|"subscribeContextUi"|"contextUiState"|"contextControlIds"> {
 view():{readonly revision:string;readonly documentJson:string;readonly selection?:unknown};
}
/** One text-bearing block of the current document, as a decoration callback sees it. */
export interface RichDecorationBlock {readonly id:string;readonly type:string;readonly text:string;readonly depth:number}
export interface RichDecorationState {readonly revision:string;readonly blocks:readonly RichDecorationBlock[]}
/** `highlight` tints the block's box; `placeholder` shows `label` at the block's inline start (aria-hidden). */
export interface RichBlockDecoration {readonly block:string;readonly kind:"highlight"|"placeholder";readonly label?:string;readonly tone?:"info"|"warning"|"accent"}
export interface RichDecorationsOptions {
 /** Pure function of the document state. It must not touch the editor; its result is validated before painting. */
 readonly decorate:(state:RichDecorationState)=>readonly RichBlockDecoration[];
 /** Called once per revision when `decorate` throws or returns invalid decorations. */
 readonly onError?:(error:unknown)=>void;
 /** CSP nonce for the injected stylesheet. */
 readonly nonce?:string;
}
export interface RichDecorations {
 readonly layer:HTMLDivElement;
 /** Last applied state: the decorated revision, the painted decorations and the isolated failure, if any. */
 state():{readonly revision:string|null;readonly decorations:readonly RichBlockDecoration[];readonly failed:boolean;readonly disposed:boolean};
 /** Re-run `decorate` now (for state the callback reads from outside the document). */
 refresh():void;
 dispose():void;
}

export const RICH_DECORATIONS_MAX=256;
const LABEL_MAX=128;
export const richDecorationStyles=`[data-breditor-decorations]{position:fixed;inset:0;pointer-events:none;z-index:15;overflow:hidden}
[data-breditor-decorations]>div{position:fixed;box-sizing:border-box;border-radius:3px}
[data-breditor-decorations] [data-decoration=highlight]{background:rgba(255,213,79,.28);outline:1px solid rgba(180,130,0,.45)}
[data-breditor-decorations] [data-decoration=highlight][data-tone=info]{background:rgba(66,133,244,.16);outline-color:rgba(26,90,190,.45)}
[data-breditor-decorations] [data-decoration=highlight][data-tone=warning]{background:rgba(229,57,53,.14);outline-color:rgba(183,28,28,.5)}
[data-breditor-decorations] [data-decoration=placeholder]{font:italic 13px/1.4 system-ui,sans-serif;color:#5f6b66;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:0 2px}
@media (prefers-color-scheme:dark){[data-breditor-decorations] [data-decoration=placeholder]{color:#a9b5b0}}`;

const element=(node:unknown):node is {kind:"element";type:string;properties?:Record<string,unknown>;children?:unknown[]}=>typeof node==="object"&&node!==null&&(node as {kind?:unknown}).kind==="element";
/** Text-bearing blocks of the stored document in reading order (block id, type, own text runs, nesting depth). */
export function richDecorationBlocks(documentJson:string):readonly RichDecorationBlock[]{
 const blocks:RichDecorationBlock[]=[];
 const walk=(node:unknown,depth:number):void=>{
  if(!element(node))return;const id=node.properties?.["breditor/block-id"],children=node.children??[];
  const runs=children.filter((child):child is {kind:"text";text:string}=>typeof child==="object"&&child!==null&&(child as {kind?:unknown}).kind==="text");
  if(typeof id==="string"&&(runs.length>0||!children.some(element)))blocks.push(Object.freeze({id,type:node.type,text:runs.map(run=>run.text).join(""),depth}));
  for(const child of children)walk(child,depth+1);
 };
 const root=(JSON.parse(documentJson) as {root?:unknown}).root;if(element(root))for(const child of root.children??[])walk(child,0);
 return Object.freeze(blocks);
}
function admit(value:unknown,known:ReadonlySet<string>):readonly RichBlockDecoration[]{
 if(!Array.isArray(value))throw new TypeError("Decorations must be an array");
 if(value.length>RICH_DECORATIONS_MAX)throw new RangeError(`At most ${RICH_DECORATIONS_MAX} decorations`);
 return Object.freeze(value.map((item:unknown,index)=>{
  if(typeof item!=="object"||item===null||Array.isArray(item))throw new TypeError(`Decoration ${index} must be an object`);
  const {block,kind,label,tone,...rest}=item as Record<string,unknown>;
  if(Object.keys(rest).length)throw new TypeError(`Decoration ${index} has unknown fields ${Object.keys(rest).join(", ")}`);
  if(typeof block!=="string"||!known.has(block))throw new TypeError(`Decoration ${index} names no current text block`);
  if(kind!=="highlight"&&kind!=="placeholder")throw new TypeError(`Decoration ${index} kind must be highlight or placeholder`);
  if(label!==undefined&&(typeof label!=="string"||!label.trim()||label.length>LABEL_MAX||/[\u0000-\u001F\u007F-\u009F]/.test(label)))throw new TypeError(`Decoration ${index} label must be 1–${LABEL_MAX} characters without controls`);
  if(kind==="placeholder"&&label===undefined)throw new TypeError(`Decoration ${index} placeholder needs a label`);
  if(tone!==undefined&&tone!=="info"&&tone!=="warning"&&tone!=="accent")throw new TypeError(`Decoration ${index} tone must be info, warning or accent`);
  return Object.freeze({block,kind,...(label!==undefined?{label}:{}),...(tone!==undefined?{tone}:{})}) as RichBlockDecoration;
 }));
}

const mounted=new WeakMap<HTMLElement,number>();
/** Mount one decoration layer on an editor. Several layers may share an editor; each is isolated from the others. */
export function mountRichDecorations(host:RichDeveloperToolsHost,options:RichDecorationsOptions):RichDecorations{
 if(typeof options?.decorate!=="function")throw new TypeError("Expected a decorate function");
 if(options.onError!==undefined&&typeof options.onError!=="function")throw new TypeError("Expected an onError function");
 const surface=host.surface,d=surface.ownerDocument,win=d.defaultView;if(!win)throw Error("Decorations need a browsing context");
 if(host.contextUiState().closed)throw Error("Decorations need an open editor");
 const abort=new AbortController(),signal=abort.signal;
 const layer=d.createElement("div");layer.dataset["breditorDecorations"]="";layer.setAttribute("aria-hidden","true");layer.setAttribute("inert","");
 const style=createRichStyleElement(d,richDecorationStyles,options.nonce);style.dataset["breditorDecorationStyles"]="";layer.append(style);
 const place=():void=>{const full=d.fullscreenElement,parent=full&&full!==surface&&full.contains(surface)?full:d.body??d.documentElement;if(layer.parentNode!==parent)parent.append(layer);};
 place();mounted.set(surface,(mounted.get(surface)??0)+1);
 let disposed=false,revision:string|null=null,decorations:readonly RichBlockDecoration[]=[],failed=false,reported:string|null=null,frame:number|undefined;
 const clear=():void=>{for(const child of [...layer.children])if(child!==style)child.remove();};
 const report=(error:unknown,at:string):void=>{if(reported===at)return;reported=at;try{options.onError?.(error);}catch{/* A host reporter cannot change editor state. */}};
 const paint=():void=>{
  clear();if(disposed||!surface.isConnected)return;
  const bounds=surface.getBoundingClientRect(),fragment=d.createDocumentFragment();
  for(const item of decorations){
   const target=[...surface.querySelectorAll<HTMLElement>("[data-rich-text],[data-rich-block]")].find(node=>(node.dataset["richText"]??node.dataset["richBlock"])===item.block);if(!target)continue;
   const r=target.getBoundingClientRect();if(r.bottom<bounds.top||r.top>bounds.bottom||r.width===0&&r.height===0)continue;
   const box=d.createElement("div");box.dataset["decoration"]=item.kind;box.dataset["decorationBlock"]=item.block;if(item.tone)box.dataset["tone"]=item.tone;
   if(item.kind==="highlight")box.style.cssText=`left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`;
   else{const rtl=win.getComputedStyle(target).direction==="rtl",width=Math.max(0,Math.min(r.width,320));box.style.cssText=`top:${r.top}px;height:${r.height}px;width:${width}px;${rtl?`left:${r.right-width}px;text-align:right`:`left:${r.left}px`}`;box.textContent=item.label??"";}
   fragment.append(box);
  }
  layer.append(fragment);
 };
 const run=():void=>{
  frame=undefined;if(disposed)return;
  const view=host.view();revision=view.revision;
  try{
   const blocks=richDecorationBlocks(view.documentJson);
   const result=options.decorate(Object.freeze({revision:view.revision,blocks}));
   decorations=admit(result,new Set(blocks.map(block=>block.id)));failed=false;
  }catch(error){decorations=Object.freeze([]);failed=true;report(error,view.revision);}
  paint();
 };
 const schedule=():void=>{if(!disposed&&frame===undefined)frame=win.requestAnimationFrame(run);};
 const repaint=():void=>{if(!disposed)win.requestAnimationFrame(paint);};
 const unsubscribe=host.subscribeContextUi(()=>{if(host.contextUiState().closed){api.dispose();return;}if(host.contextUiState().revision!==revision)schedule();else repaint();});
 win.addEventListener("scroll",repaint,{signal,capture:true,passive:true});win.addEventListener("resize",repaint,{signal});
 d.addEventListener("fullscreenchange",()=>{place();repaint();},{signal});
 const api:RichDecorations={layer,
  state:()=>Object.freeze({revision,decorations,failed,disposed}),
  refresh(){if(disposed)return;revision=null;reported=null;run();},
  dispose(){if(disposed)return;disposed=true;if(frame!==undefined)win.cancelAnimationFrame(frame);abort.abort();try{unsubscribe();}catch{/* already detached */}layer.remove();
   const count=(mounted.get(surface)??1)-1;if(count>0)mounted.set(surface,count);else mounted.delete(surface);}};
 run();
 return api;
}

/** One rendered text block compared with the stored model. */
export interface RichInspectorBlock {readonly id:string;readonly type:string;readonly model:string;readonly rendered:string|null;readonly matches:boolean}
export interface RichInspectorControl {readonly id:string;readonly rendered:boolean;readonly enabled:boolean|null;readonly pressed:boolean|"mixed"|null}
export interface RichInspectorSnapshot {
 readonly revision:string;readonly selection:unknown;readonly readOnly:boolean;
 /** The owner's structural document (parsed `documentJson`). */
 readonly document:unknown;
 readonly blocks:readonly RichInspectorBlock[];
 /** Ids whose rendered text differs from the stored model (an empty list in a consistent editor). */
 readonly differences:readonly string[];
 readonly controls:readonly RichInspectorControl[];
}
export interface RichInspector {
 snapshot():RichInspectorSnapshot;
 /** Detach: removes the subscription; later `snapshot()` calls throw. Publishes nothing. */
 detach():void;
 readonly attached:boolean;
}
const renderedText=(node:HTMLElement):string=>{
 // Decorative presentation inside a block (aria-hidden markers, inert chrome) is not part of its text.
 const clone=node.cloneNode(true) as HTMLElement;for(const hidden of clone.querySelectorAll("[aria-hidden=true],[data-rich-decoration]"))hidden.remove();
 return (clone.textContent??"").replace(/​|﻿/g,"");
};
/** Attach a read-only inspector; `onUpdate` receives a fresh snapshot after each publication or selection change. */
export function attachRichInspector(host:RichDeveloperToolsHost,options:{readonly onUpdate?:(snapshot:RichInspectorSnapshot)=>void}={}):RichInspector{
 if(options.onUpdate!==undefined&&typeof options.onUpdate!=="function")throw new TypeError("Expected an onUpdate function");
 let attached=true;
 const snapshot=():RichInspectorSnapshot=>{
  if(!attached)throw Error("The inspector is detached");
  const view=host.view(),state=host.contextUiState(),surface=host.surface,root=surface.closest("[data-breditor-rich],[data-breditor-shared]")??surface.parentElement??surface;
  const rendered=new Map<string,HTMLElement>();for(const node of surface.querySelectorAll<HTMLElement>("[data-rich-text]"))rendered.set(node.dataset["richText"]!,node);
  const blocks=richDecorationBlocks(view.documentJson).map(block=>{const node=rendered.get(block.id),text=node?renderedText(node):null;return Object.freeze({id:block.id,type:block.type,model:block.text,rendered:text,matches:text===block.text});});
  const controls=host.contextControlIds().map(id=>{
   const button=[...root.querySelectorAll<HTMLButtonElement>("[data-rich-action],[data-shared-action]")].find(node=>(node.dataset["richAction"]??node.dataset["sharedAction"])===id&&!node.closest("[data-breditor-context-ui],[data-breditor-menubar]"));
   const pressed=button?.getAttribute("aria-pressed");
   return Object.freeze({id,rendered:!!button,enabled:button?!button.disabled:null,pressed:pressed==="true"?true:pressed==="false"?false:pressed==="mixed"?"mixed" as const:null});
  });
  return Object.freeze({revision:view.revision,selection:view.selection??null,readOnly:state.readOnly,document:JSON.parse(view.documentJson) as unknown,
   blocks:Object.freeze(blocks),differences:Object.freeze(blocks.filter(block=>!block.matches).map(block=>block.id)),controls:Object.freeze(controls)});
 };
 const unsubscribe=host.subscribeContextUi(()=>{if(!attached)return;if(host.contextUiState().closed){inspector.detach();return;}try{options.onUpdate?.(snapshot());}catch{/* An inspector consumer cannot change editor state. */}});
 const inspector:RichInspector={snapshot,detach(){if(!attached)return;attached=false;try{unsubscribe();}catch{/* already detached */}},get attached(){return attached;}};
 return inspector;
}
