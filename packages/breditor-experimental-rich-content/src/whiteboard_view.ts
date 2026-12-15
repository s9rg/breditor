// Rich V6 whiteboards (slice 21): the live board view. It draws the stored board through the shared drawing
// description and turns pointer, pen, touch and keyboard input into the slice's commands through a port (the local
// owner and the shared editor implement it over their native commands). Pan, zoom, the tool and the selection are
// view state and never stored. Each gesture commits once (on release); the frames in between are previews.
import {
 describeObject,endpointPoint,objectBounds,readWhiteboard,readingOrder,restack,stackingOrder,zTop,
 defaultRichWhiteboardLabels,richWhiteboardLimits,whiteboardStoredProperties,
 type RichWhiteboard,type RichWhiteboardAnchor,type RichWhiteboardBox,type RichWhiteboardColor,type RichWhiteboardEndpoint,
 type RichWhiteboardLabels,type RichWhiteboardObject,type RichWhiteboardShape,
} from "./whiteboard.js";
import {buildSvg,connectionHandles,whiteboardObjectNodes} from "./whiteboard_svg.js";
import type {ElementNode} from "./model.js";

/** A new object as the commands take it: stored properties without the `breditor/` prefix, plus plain text. */
export interface RichWhiteboardNewObject {readonly properties:Readonly<Record<string,unknown>>;readonly text?:string}
/** One object's changed fields (`updateWhiteboardObjects`). */
export interface RichWhiteboardObjectPatch {
 readonly object:string;readonly geometry?:readonly number[];readonly z?:string;readonly color?:RichWhiteboardColor;readonly shape?:RichWhiteboardShape;
 readonly arrowStart?:RichWhiteboardEndpoint;readonly arrowEnd?:RichWhiteboardEndpoint;readonly arrowHead?:"end"|"both"|"none";readonly line?:"solid"|"dashed";
 readonly strokeWidth?:number;readonly label?:string|null;
}
/** The board commands, each one Undo step (docs/RICH_LANGUAGE_V6.md slice 21). */
export interface RichWhiteboardPort {
 addObjects(board:string,objects:readonly RichWhiteboardNewObject[]):void;
 updateObjects(board:string,patches:readonly RichWhiteboardObjectPatch[]):void;
 deleteObjects(board:string,ids:readonly string[]):void;
 /** Replace an object's text (the ordinary text commands inside the object). */
 setObjectText(board:string,object:string,text:string,before?:string):void;
 /** A per-writer id prefix (`[a-z0-9]{1,8}`), so concurrent writers never choose the same object id. */
 readonly writer:string;
}
export type RichWhiteboardTool="select"|"sticky"|"shape"|"text"|"arrow"|"pen"|"eraser";
export const richWhiteboardTools:readonly RichWhiteboardTool[]=Object.freeze(["select","sticky","shape","text","arrow","pen","eraser"]);
export interface RichWhiteboardViewLabels extends RichWhiteboardLabels {
 readonly board:string;readonly tools:Readonly<Record<RichWhiteboardTool,string>>;readonly zoomIn:string;readonly zoomOut:string;readonly zoomReset:string;
 readonly selected:string;readonly deleted:string;readonly changedRemotely:string;readonly editText:string;
}
export const defaultRichWhiteboardViewLabels:RichWhiteboardViewLabels=Object.freeze({
 ...defaultRichWhiteboardLabels,board:"whiteboard",
 tools:Object.freeze({select:"Select",sticky:"Sticky note",shape:"Shape",text:"Text",arrow:"Arrow",pen:"Pen",eraser:"Eraser"}),
 zoomIn:"Zoom in",zoomOut:"Zoom out",zoomReset:"Reset zoom",selected:"Selected: {name}",deleted:"Deleted {count}",changedRemotely:"Changed by another writer: {name}",editText:"Edit text",
});
export interface RichWhiteboardViewOptions {readonly labels?:RichWhiteboardViewLabels;readonly grid?:boolean;readonly onError?:(error:unknown)=>void;readonly createObjectId?:()=>string;
 /** Called after the selected objects change (last = active), and with none when the view is destroyed. A shared
  * editor publishes it as presence; it is UI state only, never a command, a lock or history. */
 readonly onSelectionChange?:(ids:readonly string[])=>void}
export interface RichWhiteboardView {
 /** Redraw from a new stored board (after a local or remote change). */
 update(node:ElementNode):void;
 readonly element:HTMLElement;
 tool():RichWhiteboardTool;setTool(tool:RichWhiteboardTool):void;
 selection():readonly string[];select(ids:readonly string[]):void;
 view():{readonly x:number;readonly y:number;readonly zoom:number};
 setView(view:{x?:number;y?:number;zoom?:number}):void;
 /** Place a new object of the tool's kind at the view center (the toolbar and keyboard path). */
 place(tool:"sticky"|"shape"|"text"):string|undefined;
 /** Connect two objects with a new arrow (the form path; no dragging). */
 connect(from:string,to:string):string|undefined;
 destroy():void;
}
const grid=8,nudge=8,bigNudge=64,minZoom=0.1,maxZoom=4,snapDistance=16;
const clamp=(value:number,low:number,high:number):number=>Math.min(high,Math.max(low,value));
const sizes={sticky:[160,120],shape:[160,100],text:[200,40]} as const;

export function mountWhiteboard(container:HTMLElement,node:ElementNode,port:RichWhiteboardPort,options:RichWhiteboardViewOptions={}):RichWhiteboardView{
 if(!/^[a-z0-9]{1,8}$/.test(port.writer))throw new TypeError("Whiteboard writer prefix must be 1-8 of [a-z0-9]");
 const labels=options.labels??defaultRichWhiteboardViewLabels,document=container.ownerDocument;
 let stored=node,board:RichWhiteboard=readWhiteboard(node),tool:RichWhiteboardTool="select",selected:string[]=[];
 let view={x:0,y:0,zoom:1},counter=0,editing:string|undefined,destroyed=false;
 const element=document.createElement("figure");
 element.className="breditor-whiteboard";element.dataset["whiteboard"]=board.id;
 const caption=document.createElement("figcaption");caption.className="breditor-whiteboard-title";
 caption.id=`breditor-whiteboard-${board.id}-${Math.random().toString(36).slice(2,8)}`;
 // The drawing area is the focusable group (it carries the active object); the figure's caption names it.
 const frame=document.createElement("div");frame.className="breditor-whiteboard-frame";frame.tabIndex=0;
 frame.setAttribute("role","group");frame.setAttribute("aria-roledescription",labels.board);frame.setAttribute("aria-labelledby",caption.id);
 frame.style.touchAction="none";frame.style.position="relative";frame.style.overflow="hidden";
 const live=document.createElement("div");live.className="breditor-whiteboard-status";live.setAttribute("aria-live","polite");live.setAttribute("role","status");
 element.append(caption,frame,live);container.append(element);
 const svgNamespace="http://www.w3.org/2000/svg";
 const svg=document.createElementNS(svgNamespace,"svg");svg.setAttribute("width","100%");svg.setAttribute("height","100%");svg.setAttribute("aria-hidden","false");
 frame.append(svg);
 const announce=(text:string)=>{live.textContent=text;};
 const fail=(error:unknown)=>{if(options.onError)options.onError(error);else throw error;};
 const run=(action:()=>void)=>{try{action();}catch(error){fail(error);}};
 const newId=():string=>{
  const used=new Set(board.objects.map(o=>o.id));
  if(options.createObjectId){
   const id=options.createObjectId();
   if(!/^[a-z0-9][a-z0-9-]{0,31}$/.test(id)||used.has(id))throw new TypeError("Whiteboard object identity must be fresh");
   return id;
  }
  let id:string;do id=`${port.writer}-${(++counter).toString(36)}`;while(used.has(id));
  return id;
 };
 const object=(id:string)=>board.objects.find(o=>o.id===id);
 // Board coordinates of a client point.
 const toBoard=(clientX:number,clientY:number):{x:number;y:number}=>{
  const r=frame.getBoundingClientRect();
  return {x:Math.round(view.x+(clientX-r.left)/view.zoom),y:Math.round(view.y+(clientY-r.top)/view.zoom)};
 };
 const snap=(value:number,free:boolean)=>options.grid===false||free?value:Math.round(value/grid)*grid;

 // ---- drawing ----------------------------------------------------------------------------------------------
 let preview:RichWhiteboard|undefined;
 function draw(){
  const shown=preview??board;
  caption.textContent=shown.title;
  frame.style.height=`${shown.height}px`;
  const r=frame.getBoundingClientRect(),width=r.width||640;
  svg.setAttribute("viewBox",`${view.x} ${view.y} ${Math.max(1,width/view.zoom)} ${Math.max(1,shown.height/view.zoom)}`);
  svg.replaceChildren();
  const prefix=`wbv-${shown.id}-`,stored_=whiteboardStoredProperties(stored);
  for(const drawing of whiteboardObjectNodes(shown,{idPrefix:prefix,stored:stored_,labels})){
   const g=buildSvg(document,drawing) as SVGGElement,id=g.getAttribute("data-breditor-object")!,o=shown.objects.find(x=>x.id===id)!;
   g.id=`${prefix}o-${id}`;g.setAttribute("role","img");g.setAttribute("aria-label",describeObject(shown,o,labels));
   if(selected.includes(id))g.setAttribute("data-selected","");
   svg.append(g);
  }
  for(const id of selected){
   const o=shown.objects.find(x=>x.id===id);if(!o)continue;
   const b=objectBounds(shown,o),outline=document.createElementNS(svgNamespace,"rect");
   outline.setAttribute("class","breditor-whiteboard-selection");
   for(const [k,v]of [["x",b.x-4],["y",b.y-4],["width",b.width+8],["height",b.height+8]] as const)outline.setAttribute(k,String(v));
   outline.setAttribute("fill","none");outline.setAttribute("stroke","currentColor");outline.setAttribute("stroke-dasharray","4 3");
   svg.append(outline);
  }
  const active=selected.at(-1);
  if(active!==undefined&&shown.objects.some(o=>o.id===active))frame.setAttribute("aria-activedescendant",`${prefix}o-${active}`);else frame.removeAttribute("aria-activedescendant");
  element.dataset["tool"]=tool;
  reportSelection();
 }
 let reported="";
 function reportSelection(){
  const signature=selected.join(" ");if(signature===reported||!options.onSelectionChange)return;reported=signature;
  try{options.onSelectionChange(Object.freeze([...selected]));}catch(error){fail(error);}
 }

 // ---- commands ---------------------------------------------------------------------------------------------
 const boxPatch=(o:RichWhiteboardBox,dx:number,dy:number,dw=0,dh=0):RichWhiteboardObjectPatch=>{
  const k=richWhiteboardLimits.coordinate,s=richWhiteboardLimits;
  return {object:o.id,geometry:[clamp(o.x+dx,-k,k),clamp(o.y+dy,-k,k),clamp(o.width+dw,s.minSize,s.maxSize),clamp(o.height+dh,s.minSize,s.maxSize),o.rotation]};
 };
 /** Moving objects refreshes the cached points of arrows attached to them (one command). */
 function movePatches(target:RichWhiteboard,ids:readonly string[],dx:number,dy:number,dw=0,dh=0):RichWhiteboardObjectPatch[]{
  const patches:RichWhiteboardObjectPatch[]=[],moved=new Set(ids),k=richWhiteboardLimits.coordinate;
  const after:RichWhiteboardObject[]=[];
  for(const o of target.objects){
   if(!moved.has(o.id)){after.push(o);continue;}
   if(o.kind==="stroke"){const x=clamp(o.x+dx,-k,k),y=clamp(o.y+dy,-k,k);patches.push({object:o.id,geometry:[x,y]});after.push({...o,x,y});}
   else if(o.kind==="arrow"){
    const shift=(e:RichWhiteboardEndpoint):RichWhiteboardEndpoint=>e.object!==undefined&&moved.has(e.object)?e:{x:clamp(e.x+dx,-k,k),y:clamp(e.y+dy,-k,k)};
    const start=shift(o.start),end=shift(o.end);patches.push({object:o.id,arrowStart:start,arrowEnd:end});after.push({...o,start,end});
   }
   else{const p=boxPatch(o,dx,dy,dw,dh),[x,y,width,height]=p.geometry as number[];patches.push(p);after.push({...o,x:x!,y:y!,width:width!,height:height!});}
  }
  const next={...target,objects:after};
  for(const o of after)if(o.kind==="arrow"&&!moved.has(o.id)){
   const refresh=(e:RichWhiteboardEndpoint)=>e.object!==undefined&&moved.has(e.object)?{...e,...endpointPoint(next,e)}:undefined;
   const start=refresh(o.start),end=refresh(o.end);
   if(start||end)patches.push({object:o.id,...(start?{arrowStart:start}:{}),...(end?{arrowEnd:end}:{})});
  }
  return patches;
 }
 function applyLocally(target:RichWhiteboard,patches:readonly RichWhiteboardObjectPatch[]):RichWhiteboard{
  return {...target,objects:target.objects.map(o=>{
   const p=patches.find(x=>x.object===o.id);if(!p)return o;
   if(o.kind==="arrow")return {...o,...(p.arrowStart?{start:p.arrowStart}:{}),...(p.arrowEnd?{end:p.arrowEnd}:{})};
   if(o.kind==="stroke")return p.geometry?{...o,x:p.geometry[0]!,y:p.geometry[1]!}:o;
   return p.geometry?{...o,x:p.geometry[0]!,y:p.geometry[1]!,width:p.geometry[2]!,height:p.geometry[3]!}:o;
  })};
 }
 function add(tool_:"sticky"|"shape"|"text",x:number,y:number):string|undefined{
  const z=zTop(board.objects);if(z===undefined){const r=restack(board.objects,board.objects.map(o=>o.id),"back");if(r.patches.length)port.updateObjects(board.id,r.patches);return undefined;}
  const [w,h]=sizes[tool_],id=newId();
  port.addObjects(board.id,[{properties:{"object-id":id,"object-kind":tool_,z,geometry:[snap(x-w/2,false),snap(y-h/2,false),w,h,0],...(tool_==="shape"?{shape:"rectangle"}:{})},text:""}]);
  selected=[id];return id;
 }
 const viewCenter=()=>{const r=frame.getBoundingClientRect();return {x:Math.round(view.x+(r.width||640)/2/view.zoom),y:Math.round(view.y+board.height/2/view.zoom)};};
 function nearestAnchor(point:{x:number;y:number},except?:string):{object:string;anchor:RichWhiteboardAnchor;x:number;y:number}|undefined{
  let best:{object:string;anchor:RichWhiteboardAnchor;x:number;y:number;d:number}|undefined;
  for(const o of board.objects){
   if(o.id===except||o.kind==="arrow"||o.kind==="stroke")continue;
   const b=objectBounds(board,o);
   const inside=point.x>=b.x&&point.x<=b.x+b.width&&point.y>=b.y&&point.y<=b.y+b.height;
   for(const h of connectionHandles(o)){const d=Math.hypot(h.x-point.x,h.y-point.y);if((d<=snapDistance/view.zoom||inside)&&(!best||d<best.d))best={object:o.id,anchor:h.anchor,x:h.x,y:h.y,d};}
  }
  return best&&{object:best.object,anchor:best.anchor,x:best.x,y:best.y};
 }
 function hit(point:{x:number;y:number}):RichWhiteboardObject|undefined{
  for(const o of stackingOrder(board.objects).reverse()){const b=objectBounds(board,o),pad=o.kind==="arrow"||o.kind==="stroke"?6:0;
   if(point.x>=b.x-pad&&point.x<=b.x+b.width+pad&&point.y>=b.y-pad&&point.y<=b.y+b.height+pad)return o;}
  return undefined;
 }
 function remove(ids:readonly string[]){if(!ids.length)return;port.deleteObjects(board.id,ids);announce(labels.deleted.replace("{count}",String(ids.length)));selected=selected.filter(id=>!ids.includes(id));}

 // ---- pointer input ----------------------------------------------------------------------------------------
 type Gesture={kind:"move";start:{x:number;y:number};ids:string[];dx:number;dy:number}|{kind:"pan";client:{x:number;y:number};origin:{x:number;y:number}}
  |{kind:"arrow";start:RichWhiteboardEndpoint;end:RichWhiteboardEndpoint}|{kind:"pen";points:number[]}|{kind:"erase";ids:Set<string>};
 let gesture:Gesture|undefined,pointer:number|undefined,lastPress:{id:string;time:number}|undefined;
 const pointers=new Map<number,{x:number;y:number}>();let pinch:{distance:number;zoom:number}|undefined;
 frame.addEventListener("pointerdown",event=>{
  if(destroyed||editing)return;
  pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
  if(pointers.size===2){
   // Two fingers: view-only pinch zoom and pan; any gesture in progress is abandoned (nothing committed).
   gesture=undefined;preview=undefined;
   const [p,q]=[...pointers.values()];pinch={distance:Math.hypot(p!.x-q!.x,p!.y-q!.y),zoom:view.zoom};draw();return;
  }
  if(pointer!==undefined)return;
  event.preventDefault();frame.focus({preventScroll:true});
  pointer=event.pointerId;frame.setPointerCapture?.(event.pointerId);
  const at=toBoard(event.clientX,event.clientY);
  if(event.button===1||(tool==="select"&&event.altKey)){gesture={kind:"pan",client:{x:event.clientX,y:event.clientY},origin:{x:view.x,y:view.y}};return;}
  switch(tool){
   case "select":{
    const target=hit(at);
    // A second press on the same object within 400 ms edits its text (redraws replace the pressed SVG node, so
    // the platform's dblclick is not reliable here).
    const now=event.timeStamp;
    if(target&&lastPress&&lastPress.id===target.id&&now-lastPress.time<400&&target.kind!=="stroke"){lastPress=undefined;pointer=undefined;selected=[target.id];draw();editText(target.id);return;}
    lastPress=target?{id:target.id,time:now}:undefined;
    if(!target){selected=[];gesture={kind:"pan",client:{x:event.clientX,y:event.clientY},origin:{x:view.x,y:view.y}};draw();return;}
    if(event.shiftKey)selected=selected.includes(target.id)?selected.filter(id=>id!==target.id):[...selected,target.id];
    else if(!selected.includes(target.id))selected=[target.id];
    gesture={kind:"move",start:at,ids:[...selected],dx:0,dy:0};announce(labels.selected.replace("{name}",describeObject(board,target,labels)));draw();return;
   }
   case "sticky":case "shape":case "text":run(()=>add(tool as "sticky"|"shape"|"text",at.x,at.y));pointer=undefined;return;
   case "arrow":{const a=nearestAnchor(at);const start=a??{x:at.x,y:at.y};gesture={kind:"arrow",start,end:{x:at.x,y:at.y}};return;}
   case "pen":gesture={kind:"pen",points:[at.x,at.y]};return;
   case "eraser":{const target=hit(at);gesture={kind:"erase",ids:new Set(target?[target.id]:[])};return;}
  }
 });
 frame.addEventListener("pointermove",event=>{
  if(pointers.has(event.pointerId))pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
  if(pinch&&pointers.size===2){const [p,q]=[...pointers.values()],d=Math.hypot(p!.x-q!.x,p!.y-q!.y);setZoom(pinch.zoom*d/Math.max(1,pinch.distance));return;}
  if(event.pointerId!==pointer||!gesture)return;
  const at=toBoard(event.clientX,event.clientY);
  switch(gesture.kind){
   case "pan":view={...view,x:Math.round(gesture.origin.x-(event.clientX-gesture.client.x)/view.zoom),y:Math.round(gesture.origin.y-(event.clientY-gesture.client.y)/view.zoom)};draw();return;
   case "move":{
    gesture.dx=snap(at.x-gesture.start.x,event.altKey);gesture.dy=snap(at.y-gesture.start.y,event.altKey);
    preview=applyLocally(board,movePatches(board,gesture.ids,gesture.dx,gesture.dy));draw();return;
   }
   case "arrow":{const a=nearestAnchor(at,gesture.start.object);gesture.end=a??{x:at.x,y:at.y};
    const p=endpointPoint(board,gesture.start),q=endpointPoint(board,gesture.end);
    preview={...board,objects:[...board.objects,{kind:"arrow",id:"\u0000preview",z:"zzzzzzzz",color:"black",start:{x:p.x,y:p.y},end:{x:q.x,y:q.y},head:"end",line:"solid",text:""}]};draw();return;}
   case "pen":{
    const g=gesture,points=g.points,last=points.length-2;
    if(points.length/2>=richWhiteboardLimits.pathPoints||Math.abs(at.x-points[last]!)+Math.abs(at.y-points[last+1]!)<2)return;
    points.push(at.x,at.y);
    const ox=points[0]!,oy=points[1]!,path:number[]=[];for(let i=0;i<points.length;i+=2)path.push(points[i]!-ox,points[i+1]!-oy);
    preview={...board,objects:[...board.objects,{kind:"stroke",id:"\u0000preview",z:"zzzzzzzz",color:"black",x:ox,y:oy,path,width:3}]};draw();return;
   }
   case "erase":{const target=hit(at);if(target)gesture.ids.add(target.id);return;}
  }
 });
 const finish=(event:PointerEvent,cancelled:boolean)=>{
  pointers.delete(event.pointerId);if(pointers.size<2)pinch=undefined;
  if(event.pointerId!==pointer)return;
  pointer=undefined;const g=gesture;gesture=undefined;preview=undefined;
  if(!g||cancelled){draw();return;}
  run(()=>{
   switch(g.kind){
    case "move":if(g.dx||g.dy)port.updateObjects(board.id,movePatches(board,g.ids,g.dx,g.dy));break;
    case "arrow":{
     const p=endpointPoint(board,g.start),q=endpointPoint(board,g.end);if(Math.hypot(p.x-q.x,p.y-q.y)<grid)break;
     const z=zTop(board.objects);if(z===undefined)break;
     const id=newId(),end=(e:RichWhiteboardEndpoint,pt:{x:number;y:number})=>e.object!==undefined?{x:pt.x,y:pt.y,object:e.object,anchor:e.anchor!}:{x:pt.x,y:pt.y};
     port.addObjects(board.id,[{properties:{"object-id":id,"object-kind":"arrow",z,"arrow-start":end(g.start,p),"arrow-end":end(g.end,q)}}]);selected=[id];break;
    }
    case "pen":{
     if(g.points.length<4)break;
     const z=zTop(board.objects);if(z===undefined)break;
     const ox=g.points[0]!,oy=g.points[1]!,path:number[]=[],c=richWhiteboardLimits.pathCoordinate;
     for(let i=0;i<g.points.length;i+=2)path.push(clamp(g.points[i]!-ox,-c,c),clamp(g.points[i+1]!-oy,-c,c));
     port.addObjects(board.id,[{properties:{"object-id":newId(),"object-kind":"stroke",z,geometry:[ox,oy],path}}]);break;
    }
    case "erase":remove([...g.ids]);break;
    case "pan":break;
   }
  });
  draw();
 };
 frame.addEventListener("pointerup",event=>finish(event,false));
 frame.addEventListener("pointercancel",event=>finish(event,true));
 frame.addEventListener("wheel",event=>{
  if(!event.ctrlKey&&!event.metaKey){view={...view,x:Math.round(view.x+event.deltaX/view.zoom),y:Math.round(view.y+event.deltaY/view.zoom)};draw();event.preventDefault();return;}
  event.preventDefault();setZoom(view.zoom*(event.deltaY<0?1.1:1/1.1));
 },{passive:false});

 // ---- keyboard ---------------------------------------------------------------------------------------------
 function setZoom(zoom:number){
  const z=clamp(Math.round(zoom*100)/100,minZoom,maxZoom),c=viewCenter();
  const r=frame.getBoundingClientRect(),w=(r.width||640),h=board.height;
  view={zoom:z,x:Math.round(c.x-w/2/z),y:Math.round(c.y-h/2/z)};draw();
 }
 function editText(id:string){
  const o=object(id);if(!o||o.kind==="stroke"||editing)return;
  editing=id;
  const field=document.createElement("textarea");field.className="breditor-whiteboard-text";field.value=o.text;
  field.setAttribute("aria-label",`${labels.editText}: ${describeObject(board,o,labels)}`);
  field.maxLength=o.kind==="arrow"?richWhiteboardLimits.arrowTextBytes:richWhiteboardLimits.textBytes;
  const b=objectBounds(board,o);
  Object.assign(field.style,{position:"absolute",left:`${(b.x-view.x)*view.zoom}px`,top:`${(b.y-view.y)*view.zoom}px`,width:`${Math.max(80,b.width*view.zoom)}px`,height:`${Math.max(32,b.height*view.zoom)}px`});
  const close=(commit:boolean)=>{
   if(editing!==id)return;editing=undefined;
   const value=field.value.replace(/\r\n?/g,"\n");field.remove();frame.focus({preventScroll:true});
   if(commit&&value!==o.text)run(()=>port.setObjectText(board.id,id,value,o.text));
  };
  field.addEventListener("keydown",event=>{if(event.key==="Escape"){event.preventDefault();event.stopPropagation();close(false);}else if(event.key==="Enter"&&(event.ctrlKey||event.metaKey)){event.preventDefault();close(true);}event.stopPropagation();});
  field.addEventListener("blur",()=>close(true));
  frame.append(field);field.focus();
 }
 frame.addEventListener("keydown",event=>{
  if(destroyed||editing||event.target!==frame)return;
  const order=readingOrder(board),current=selected.at(-1),index=current===undefined?-1:order.findIndex(o=>o.id===current);
  const arrows:Record<string,[number,number]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
  const handled=()=>{event.preventDefault();event.stopPropagation();};
  if(event.key in arrows&&selected.length){
   const [x,y]=arrows[event.key]!,step=event.shiftKey?bigNudge:nudge;handled();
   run(()=>{if(event.altKey){const boxes=selected.filter(id=>{const o=object(id);return o&&o.kind!=="arrow"&&o.kind!=="stroke";});if(boxes.length)port.updateObjects(board.id,movePatches(board,boxes,0,0,x*step,y*step));}
    else port.updateObjects(board.id,movePatches(board,selected,x*step,y*step));});
   return;
  }
  if(event.key in arrows&&!selected.length&&order.length){handled();selected=[order[0]!.id];announceSelection();draw();return;}
  switch(event.key){
   case "Tab":
    // Tab leaves the board; Ctrl+Tab cycles objects is not used: arrows move between objects without a selection.
    return;
   case "n":case "N":case "PageDown":case "PageUp":{
    if(!order.length)return;handled();
    const step=event.key==="PageUp"||event.key==="N"?-1:1;selected=[order[(index+step+order.length)%order.length]!.id];announceSelection();draw();return;
   }
   case "Enter":if(current!==undefined){handled();editText(current);}return;
   case "Escape":if(selected.length){handled();selected=[];draw();}return;
   case "Delete":case "Backspace":if(selected.length){handled();run(()=>remove([...selected]));draw();}return;
   // Shift+[ and Shift+] arrive as { and } on many layouts.
   case "[":case "]":case "{":case "}":if(selected.length){handled();
    const toEnd=event.key==="{"||event.key==="}"||event.shiftKey||event.ctrlKey;
    const move=event.key==="]"||event.key==="}"?(toEnd?"front":"forward"):(toEnd?"back":"backward");
    run(()=>{const r=restack(board.objects,selected,move);if(r.patches.length)port.updateObjects(board.id,r.patches);});}return;
   case "+":case "=":handled();setZoom(view.zoom*1.25);return;
   case "-":handled();setZoom(view.zoom/1.25);return;
   case "0":handled();view={x:0,y:0,zoom:1};draw();return;
  }
 });
 function announceSelection(){const o=object(selected.at(-1)!);if(o)announce(labels.selected.replace("{name}",describeObject(board,o,labels)));}

 draw();
 return {
  element,
  update(next){
   if(destroyed)return;
   const before=board;stored=next;board=readWhiteboard(next);
   selected=selected.filter(id=>board.objects.some(o=>o.id===id));
   const active=selected.at(-1);
   if(active!==undefined){const a=before.objects.find(o=>o.id===active),b=board.objects.find(o=>o.id===active);
    if(a&&b&&JSON.stringify(a)!==JSON.stringify(b)&&!gesture)announce(labels.changedRemotely.replace("{name}",describeObject(board,b,labels)));}
   draw();
  },
  tool:()=>tool,
  setTool(next){if(!richWhiteboardTools.includes(next))throw new TypeError("Unknown whiteboard tool");tool=next;gesture=undefined;preview=undefined;draw();},
  selection:()=>Object.freeze([...selected]),
  select(ids){selected=ids.filter(id=>board.objects.some(o=>o.id===id));draw();},
  view:()=>({...view}),
  setView(next){view={x:Math.round(next.x??view.x),y:Math.round(next.y??view.y),zoom:clamp(next.zoom??view.zoom,minZoom,maxZoom)};draw();},
  place(kind){const c=viewCenter();let id:string|undefined;run(()=>{id=add(kind,c.x,c.y);});draw();return id;},
  connect(from,to){
   const a=object(from),b=object(to);
   if(!a||!b||a.kind==="arrow"||b.kind==="arrow"||from===to)throw new TypeError("Connect two existing objects that are not arrows");
   const z=zTop(board.objects);if(z===undefined)return undefined;
   const ca=objectBounds(board,a),cb=objectBounds(board,b);
   const horizontal=Math.abs(cb.x+cb.width/2-(ca.x+ca.width/2))>=Math.abs(cb.y+cb.height/2-(ca.y+ca.height/2));
   const forward=horizontal?cb.x>=ca.x:cb.y>=ca.y;
   const sa:RichWhiteboardAnchor=horizontal?(forward?"right":"left"):(forward?"bottom":"top"),sb:RichWhiteboardAnchor=horizontal?(forward?"left":"right"):(forward?"top":"bottom");
   const end=(o:RichWhiteboardObject,anchor:RichWhiteboardAnchor)=>({...endpointPoint(board,{x:0,y:0,object:o.id,anchor}),object:o.id,anchor});
   const id=newId();
   run(()=>port.addObjects(board.id,[{properties:{"object-id":id,"object-kind":"arrow",z,"arrow-start":end(a,sa),"arrow-end":end(b,sb)}}]));
   selected=[id];draw();return id;
  },
  destroy(){destroyed=true;element.remove();selected=[];reportSelection();},
 };
}
