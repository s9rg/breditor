import {randomUuid} from "./random_uuid.js";
import type {RichCommand} from "./commands.js";
import {id,type ElementNode} from "./model.js";
import {objectName,readWhiteboard,readingOrder} from "./whiteboard.js";
import {
 defaultRichWhiteboardViewLabels,mountWhiteboard,richWhiteboardTools,
 type RichWhiteboardObjectPatch,type RichWhiteboardView,
} from "./whiteboard_view.js";

export const whiteboardEditorStyles=`
[data-breditor-rich] .breditor-whiteboard-tools{display:flex;flex-wrap:wrap;gap:4px;margin-block:8px}
[data-breditor-rich] .breditor-whiteboard-tools button[aria-pressed=true]{background:#d8eee7}
[data-breditor-rich] .breditor-whiteboard-frame{border:1px solid #aabbb3;background:white}
[data-breditor-rich] .breditor-whiteboard-frame:focus-visible{outline:2px solid Highlight}
[data-breditor-rich] .breditor-whiteboard-status{font-size:.8em;min-height:1em}
[data-breditor-rich] .breditor-whiteboard-connect summary{cursor:pointer}
[data-breditor-rich] .breditor-whiteboard-connect[open] div{display:flex;align-items:end;flex-wrap:wrap;gap:8px;margin-block:4px}
`;

/** The drawing area and its controls own focus and input inside the prose surface. */
export function inWhiteboardEditor(target:Element|undefined|null):boolean{
 return !!target?.closest("[data-rich-whiteboard-editor]");
}

// The wire uses the exact stored local names. The view's patch properties are camel-cased.
const propertyName:Readonly<Record<string,string>>={
 arrowStart:"arrow-start",arrowEnd:"arrow-end",arrowHead:"arrow-head",strokeWidth:"stroke-width",
};

type Entry={view:RichWhiteboardView;source:string;update(node:ElementNode):void;dispose():void};
export type WhiteboardUiCommand=Extract<RichCommand,{kind:"addWhiteboardObjects"|"updateWhiteboardObjects"|"deleteWhiteboardObjects"|"setWhiteboardObjectText"}>|{kind:"undo"|"redo"};

/** Keep board-local selection, pan, zoom and focus across native document publications. */
export class WhiteboardEditors{
 readonly #mounted=new Map<string,Entry>();
 constructor(
  readonly document:Document,
  readonly writer:string,
  readonly allocate:()=>string,
  readonly execute:(command:WhiteboardUiCommand)=>void,
  readonly report:(error:unknown)=>void,
  /** Optional: each board's selected objects as they change (none when a board unmounts), for presence. */
  readonly select?:(block:string,objects:readonly string[])=>void,
 ){}

 render(paint:(board:(node:ElementNode)=>HTMLElement)=>void):void{
  const seen=new Set<string>();
  paint(node=>{
   const block=id(node),source=JSON.stringify(node);
   let entry=this.#mounted.get(block);
   if(!entry){entry=this.#mount(node,block,source);this.#mounted.set(block,entry);}
   else if(entry.source!==source){entry.update(node);entry.source=source;}
   seen.add(block);
   return entry.view.element;
  });
  for(const [block,entry] of this.#mounted){
   if(!seen.has(block)){entry.dispose();this.#mounted.delete(block);}
  }
 }

 clear():void{
  for(const entry of this.#mounted.values())entry.dispose();
  this.#mounted.clear();
 }

 #mount(node:ElementNode,block:string,source:string):Entry{
  const document=this.document,labels=defaultRichWhiteboardViewLabels;
  let current=node;
  const view=mountWhiteboard(document.createElement("div"),node,{
   writer:this.writer,
   addObjects:(block,objects)=>this.execute({kind:"addWhiteboardObjects",data:{block,objects:objects.map(object=>{
    const {"object-id":id,"object-kind":kind,...fields}=object.properties;
    if(typeof id!=="string"||typeof kind!=="string")throw new TypeError("Missing whiteboard object identity");
    return {id,kind,fields:{...fields,"block-id":this.allocate()},...(object.text!==undefined?{text:object.text}:{})};
   })}}),
   updateObjects:(block,patches)=>this.execute({kind:"updateWhiteboardObjects",data:{block,patches:patches.map(objectPatch)}}),
   deleteObjects:(block,ids)=>this.execute({kind:"deleteWhiteboardObjects",data:{block,ids}}),
   setObjectText:(block,object,text,before)=>{
    const target=readWhiteboard(current).objects.find(entry=>entry.id===object);
    if(!target||target.kind==="stroke"||(before!==undefined&&target.text!==before))throw new Error("The object text changed while it was open");
    this.execute({kind:"setWhiteboardObjectText",data:{block,object,text}});
   },
  },{labels:{...labels,changedRemotely:"Updated: {name}"},onError:this.report,
   createObjectId:()=>randomUuid().replaceAll("-",""),
   ...(this.select?{onSelectionChange:(ids:readonly string[])=>this.select!(block,ids)}:{})});
  const figure=view.element,frame=figure.querySelector<HTMLElement>(".breditor-whiteboard-frame")!;
  figure.setAttribute("contenteditable","false");
  figure.dataset["richBlock"]=block;
  figure.dataset["selectNode"]=block;
  frame.dataset["richWhiteboardEditor"]="";
  const controls=document.createElement("div");
  controls.className="breditor-whiteboard-tools";
  controls.dataset["richWhiteboardEditor"]="";
  controls.setAttribute("role","group");
  controls.setAttribute("aria-label","Whiteboard tools");
  figure.insertBefore(controls,frame);
  const abort=new AbortController(),signal=abort.signal;
  const button=(label:string,action:()=>void):HTMLButtonElement=>{
   const item=document.createElement("button");
   item.type="button";item.textContent=label;
   item.addEventListener("click",action,{signal});
   controls.append(item);
   return item;
  };
  const tools=richWhiteboardTools.map(tool=>{
   const item=button(labels.tools[tool],()=>{
    view.setTool(tool);
    for(const [kind,control] of tools)control.setAttribute("aria-pressed",String(kind===tool));
    frame.focus({preventScroll:true});
   });
   item.setAttribute("aria-pressed",String(tool==="select"));
   return [tool,item] as const;
  });
  button(labels.zoomOut,()=>view.setView({zoom:view.view().zoom/1.25}));
  button(labels.zoomIn,()=>view.setView({zoom:view.view().zoom*1.25}));
  button(labels.zoomReset,()=>view.setView({x:0,y:0,zoom:1}));
  const connections=mountConnections(document,view,signal,this.report);
  figure.insertBefore(connections.element,frame);
  connections.update(node);
  frame.addEventListener("keydown",event=>{
   const tool=view.tool();
   if(event.key==="Enter"&&!event.defaultPrevented&&!event.ctrlKey&&!event.metaKey&&
    (tool==="sticky"||tool==="shape"||tool==="text")){
    event.preventDefault();view.place(tool);
   }
  },{signal});
  for(const name of ["pointerdown","mousedown","beforeinput","input","compositionstart",
   "compositionupdate","compositionend","copy","cut","paste","drop","dragstart"]){
   figure.addEventListener(name,event=>{
    if(event.target instanceof Element&&inWhiteboardEditor(event.target))event.stopPropagation();
   },{signal});
  }
  figure.addEventListener("keydown",event=>{
   if(!(event.target instanceof Element)||!inWhiteboardEditor(event.target))return;
   event.stopPropagation();
   if(event.target.closest("textarea")||event.altKey||!(event.ctrlKey||event.metaKey))return;
   const key=event.key.toLowerCase();
   if(key!=="z"&&key!=="y")return;
   event.preventDefault();
   try{this.execute({kind:key==="y"||event.shiftKey?"redo":"undo"});}catch(error){this.report(error);}
  },{signal});
  const Observer=document.defaultView?.ResizeObserver;
  const resize=Observer?new Observer(()=>view.setView({})):undefined;
  resize?.observe(figure);
  return {
   view,source,
   update(next){current=next;view.update(next);connections.update(next);},
   dispose(){abort.abort();resize?.disconnect();view.destroy();},
  };
 }
}

function objectPatch(patch:RichWhiteboardObjectPatch){
 const {object,...fields}=patch;
 return {object,fields:Object.fromEntries(Object.entries(fields).map(([key,value])=>[propertyName[key]??key,value]))};
}

function mountConnections(document:Document,view:RichWhiteboardView,signal:AbortSignal,report:(error:unknown)=>void){
 const element=document.createElement("details");
 element.className="breditor-whiteboard-connect";
 element.dataset["richWhiteboardEditor"]="";
 const summary=document.createElement("summary");
 summary.textContent="Connect objects";
 const fields=document.createElement("div");
 element.append(summary,fields);
 const field=(label:string)=>{
  const wrapper=document.createElement("label"),input=document.createElement("select");
  wrapper.append(label,input);fields.append(wrapper);return input;
 };
 const from=field("From"),to=field("To"),connect=document.createElement("button");
 connect.textContent="Add arrow";connect.type="button";
 fields.append(connect);
 const refresh=()=>{connect.disabled=!from.value||!to.value||from.value===to.value;};
 for(const select of [from,to])select.addEventListener("change",refresh,{signal});
 connect.addEventListener("click",()=>{
  if(connect.disabled)return;
  try{view.connect(from.value,to.value);}catch(error){report(error);}
 },{signal});
 let labels="";
 return {
  element,
  update(node:ElementNode){
   const board=readWhiteboard(node);
   const targets=readingOrder(board).filter(object=>object.kind!=="arrow")
    .map(object=>({id:object.id,label:objectName(object)}));
   element.hidden=targets.length<2;
   const next=JSON.stringify(targets);
   if(next===labels)return;
   labels=next;
   for(const select of [from,to]){
    const previous=select.value;
    const empty=document.createElement("option");empty.value="";empty.textContent="Choose…";
    select.replaceChildren(empty,...targets.map(object=>{
     const option=document.createElement("option");option.value=object.id;option.textContent=object.label;return option;
    }));
    select.value=targets.some(object=>object.id===previous)?previous:"";
   }
   refresh();
  },
 };
}
