import type {SharedDomEditor} from "./controller.js";
import type {SharedPresence} from "./presence.js";
import type {RichPoint,RichSelection,SharedView,SharedDocumentSelection,SharedSelectionPolicy,SharedWhiteboardSelection} from "./types.js";

export interface SharedPresenceOverlayOptions<P extends SharedSelectionPolicy="original"> {editor:SharedDomEditor<P>;presence:SharedPresence<P>;selectionEditing?:P}
interface Rect {left:number;top:number;width:number;height:number}
interface Bounds {left:number;top:number;right:number;bottom:number}
interface PresenceRect {rect:Rect;clipFrom:Element|null}
const palette=["#b83250","#1768b2","#15734b","#9358a6","#b45c16","#2c7584","#716427","#8f486a"];
const key=(cell:{table:string;row:string;column:string}):string=>JSON.stringify([cell.table,cell.row,cell.column]);
function endpoint(block:HTMLElement,point:RichPoint):[Node,number]|undefined{
 let left=Number(point.offset);const walker=block.ownerDocument.createTreeWalker(block,4);let node=walker.nextNode();
 while(node){const size=node.textContent?.length??0;if(left<=size)return[node,left];left-=size;node=walker.nextNode();}
 return left===0?[block,0]:undefined;
}
function clippingParent(element:Element):Element|null{
 if(element.assignedSlot)return element.assignedSlot;
 if(element.parentElement)return element.parentElement;
 const root=element.getRootNode();
 return "host" in root?(root as ShadowRoot).host:null;
}
function clippingBounds(window:Window,element:Element|null,viewport:Bounds,cache:Map<Element,Bounds>,observed:Set<Element>):Bounds{
 if(!element||element===window.document.documentElement)return viewport;
 const cached=cache.get(element);
 if(cached)return cached;
 let bounds=clippingBounds(window,clippingParent(element),viewport,cache,observed);
 const style=window.getComputedStyle(element),clipsX=style.overflowX!==""&&style.overflowX!=="visible",clipsY=style.overflowY!==""&&style.overflowY!=="visible";
 if(clipsX||clipsY){
  observed.add(element);
  const box=element.getBoundingClientRect(),left=box.left+element.clientLeft,top=box.top+element.clientTop;
  bounds={left:clipsX?Math.max(bounds.left,left):bounds.left,right:clipsX?Math.min(bounds.right,left+element.clientWidth):bounds.right,
   top:clipsY?Math.max(bounds.top,top):bounds.top,bottom:clipsY?Math.min(bounds.bottom,top+element.clientHeight):bounds.bottom};
 }
 cache.set(element,bounds);
 return bounds;
}
function textRects(surface:HTMLElement,selection:Extract<RichSelection,{kind:"text"}>):PresenceRect[]{
 const blocks=[...surface.querySelectorAll<HTMLElement>("[data-rich-text]")];
 let start=selection.anchor,end=selection.focus;
 let from=blocks.findIndex(block=>block.dataset["richText"]===start.block),to=blocks.findIndex(block=>block.dataset["richText"]===end.block);
 if(from<0||to<0)return[];
 if(from>to||(from===to&&Number(start.offset)>Number(end.offset))){[from,to]=[to,from];[start,end]=[end,start];}
 const first=blocks[from]!,last=blocks[to]!,a=endpoint(first,start),f=endpoint(last,end);if(!a||!f)return[];
 const range=surface.ownerDocument.createRange();
 if(from===to&&start.offset===end.offset){
  range.setStart(...a);range.collapse(true);
  let rect=range.getClientRects()[0]??range.getBoundingClientRect();
  if(rect.height===0)rect=first.getBoundingClientRect();
  return [{rect:{left:rect.left,top:rect.top,width:2,height:rect.height},clipFrom:first}];
 }
 const rects:PresenceRect[]=[];
 // Each block can have a different scroll container, including a cell inside a scrolling table.
 for(let index=from;index<=to&&rects.length<256;index++){
  const block=blocks[index]!;range.selectNodeContents(block);
  if(index===from)range.setStart(...a);
  if(index===to)range.setEnd(...f);
  for(const rect of [...range.getClientRects()].slice(0,256-rects.length))rects.push({rect,clipFrom:block});
 }
 return rects;
}
function gridRects(surface:HTMLElement,selection:Extract<RichSelection,{kind:"grid"}>,view:Pick<SharedView,"tables">):PresenceRect[]{
 const table=view.tables.find(t=>t.id===selection.anchor.table);if(!table||table.hidden||selection.focus.table!==table.id)return[];
 const row=(id:string)=>table.rows.indexOf(id),column=(id:string)=>table.columns.findIndex(c=>c.id===id);
 let r0=Math.min(row(selection.anchor.row),row(selection.focus.row)),r1=Math.max(row(selection.anchor.row),row(selection.focus.row)),c0=Math.min(column(selection.anchor.column),column(selection.focus.column)),c1=Math.max(column(selection.anchor.column),column(selection.focus.column));
 if(Math.min(r0,c0)<0)return[];
 const masters=table.cells.filter(c=>key(c.base)===key(c.master));
 // Derive paint bounds only from Rust's already admitted active spans. This is not an editing,
 // merge or selection planner and cannot mutate the model.
 for(let round=0;round<=table.rows.length+table.columns.length;round++){
  let changed=false;for(const cell of masters){const r=row(cell.base.row),c=column(cell.base.column),endR=r+cell.rowSpan-1,endC=c+cell.columnSpan-1;
   if(r>r1||endR<r0||c>c1||endC<c0)continue;
   const next=[Math.min(r0,r),Math.max(r1,endR),Math.min(c0,c),Math.max(c1,endC)];if(next[0]!==r0||next[1]!==r1||next[2]!==c0||next[3]!==c1){[r0,r1,c0,c1]=next as[number,number,number,number];changed=true;}
  }if(!changed)break;
 }
 const wanted=new Set(masters.filter(cell=>{const r=row(cell.base.row),c=column(cell.base.column);return r>=r0&&r<=r1&&c>=c0&&c<=c1;}).map(cell=>key(cell.master)));
 return[...surface.querySelectorAll<HTMLElement>("[data-rich-cell]")].filter(n=>wanted.has(n.dataset["richCell"]??"")).slice(0,256).map(n=>({rect:n.getBoundingClientRect(),clipFrom:clippingParent(n)}));
}
function rectangles(surface:HTMLElement,selection:SharedDocumentSelection,view:Pick<SharedView,"tables">):PresenceRect[]{
 if(selection.kind==="document")return[{rect:surface.getBoundingClientRect(),clipFrom:clippingParent(surface)}];
 if(selection.kind==="text")return textRects(surface,selection);
 if(selection.kind==="grid")return gridRects(surface,selection,view);
 // Peers publish a gap as its nearest atom's node selection, so a gap is never drawn.
 if(selection.kind==="gap")return [];
 const node=[...surface.querySelectorAll<HTMLElement>("[data-rich-block]")].find(n=>n.dataset["richBlock"]===selection.block);
 return node?[{rect:node.getBoundingClientRect(),clipFrom:clippingParent(node)}]:[];
}
/** Outlines around the board objects a peer holds, in live and read-only boards alike. The ids are
 * already resolved by Rust; an object that is not rendered (deleted, or not arrived yet) is skipped. */
function boardRects(surface:HTMLElement,held:SharedWhiteboardSelection|null|undefined):(PresenceRect&{object:string})[]{
 if(!held)return[];
 const board=[...surface.querySelectorAll<HTMLElement>("[data-rich-block]")].find(n=>n.dataset["richBlock"]===held.block);if(!board)return[];
 const drawn=new Map<string,Element>();for(const node of board.querySelectorAll("[data-breditor-object]"))drawn.set(node.getAttribute("data-breditor-object")??"",node);
 const rects:(PresenceRect&{object:string})[]=[];
 for(const object of held.objects.slice(0,256)){const node=drawn.get(object);if(!node)continue;const box=node.getBoundingClientRect();
  rects.push({rect:{left:box.left-3,top:box.top-3,width:box.width+6,height:box.height+6},clipFrom:clippingParent(node),object});}
 return rects;
}
/** Separate fixed-position paint layer. Never installs native selections, wraps text, changes
 * editor content or owns/disposes its independent editor and presence registry. */
export class SharedPresenceOverlay<P extends SharedSelectionPolicy="original"> {
 readonly element:HTMLDivElement;
 #options:SharedPresenceOverlayOptions<P>;#window:Window;#unsubscribe:()=>void;#resize:ResizeObserver;#mutation:MutationObserver;
 #abort=new AbortController();#frame:number|undefined;#closed=false;
 #clips=new Set<Element>();
 #refreshOnScroll=()=>this.refresh();
 constructor(options:SharedPresenceOverlayOptions<P>&(P extends "document-v1"?{selectionEditing:"document-v1"}:unknown)){
  const policy=options.selectionEditing??"original";
  if(options.presence.selectionPolicy()!==policy||options.editor.view().format!==(policy==="document-v1"?"breditor/shared-document-view":"breditor/shared-rich-view"))throw Error("Presence overlay requires matching explicit selection families");
  this.#options=options;const document=options.editor.surface.ownerDocument,window=document.defaultView;if(!window)throw Error("Presence overlay requires a live document");this.#window=window;
  this.element=document.createElement("div");this.element.dataset["sharedPresenceOverlay"]="";this.element.setAttribute("aria-hidden","true");this.element.style.cssText="position:fixed;inset:0;pointer-events:none;z-index:10;overflow:hidden";document.body.append(this.element);
  this.#unsubscribe=options.presence.subscribe(()=>this.refresh());
  this.#resize=new ResizeObserver(()=>this.refresh());this.#resize.observe(options.editor.surface);
  this.#mutation=new MutationObserver(()=>this.refresh());this.#mutation.observe(options.editor.surface,{childList:true,subtree:true,characterData:true,attributes:true});
  window.addEventListener("resize",()=>this.refresh(),{signal:this.#abort.signal});window.addEventListener("scroll",()=>this.refresh(),{signal:this.#abort.signal,capture:true});this.refresh();
 }
 /** Coalesced read-only paint; useful after host-only layout changes. */
 refresh():void{if(this.#closed||this.#frame!==undefined)return;this.#frame=this.#window.requestAnimationFrame(()=>{this.#frame=undefined;this.#paint();});}
 #observeClips(clips:Set<Element>):void{
  const surface=this.#options.editor.surface;
  for(const element of this.#clips){
   if(!clips.has(element)){
    if(element!==surface)this.#resize.unobserve(element);
    element.removeEventListener("scroll",this.#refreshOnScroll);
   }
  }
  for(const element of clips){
   if(!this.#clips.has(element)){
    if(element!==surface)this.#resize.observe(element);
    // Scroll events inside a shadow root do not reach the outer window.
    element.addEventListener("scroll",this.#refreshOnScroll,{signal:this.#abort.signal});
   }
  }
  this.#clips=clips;
 }
 #paint():void{
  if(this.#closed)return;const {editor,presence}=this.#options,surface=editor.surface,fragment=surface.ownerDocument.createDocumentFragment();let count=0;
  const viewport={left:0,top:0,right:this.#window.innerWidth,bottom:this.#window.innerHeight};
  const cache=new Map<Element,Bounds>(),clips=new Set<Element>();
  try{if(surface.isConnected){const bounds=surface.getBoundingClientRect(),view=editor.view();
   for(const peer of presence.view()){const resolution=peer.resolution;
    const shapes:(PresenceRect&{kind:string;object?:string})[]=[];
    // Holding board objects is presence, never a lock: the outline is pointer-transparent like every marker.
    // Held objects come first so the peer's name labels them rather than a caret elsewhere.
    for(const r of boardRects(surface,peer.whiteboard))shapes.push({...r,kind:"whiteboard-object"});
    if(resolution?.kind==="resolved"&&resolution.selection){const kind=resolution.selection.kind;for(const r of rectangles(surface,resolution.selection,view))shapes.push({...r,kind});}
    let labelled=false;for(const {rect,clipFrom,kind,object} of shapes){
     if(count>=2048)break;
     const clip=clippingBounds(this.#window,clipFrom,viewport,cache,clips);
     const left=Math.max(clip.left,bounds.left,rect.left),top=Math.max(clip.top,bounds.top,rect.top);
     const right=Math.min(clip.right,bounds.right,rect.left+rect.width),bottom=Math.min(clip.bottom,bounds.bottom,rect.top+rect.height);
     if(right<=left||bottom<=top)continue;
     const marker=surface.ownerDocument.createElement("div"),color=palette[peer.palette]??palette[0];marker.dataset["peerWriter"]=peer.writer;marker.dataset["peerKind"]=kind;if(object!==undefined)marker.dataset["peerObject"]=object;
     marker.style.cssText=`position:absolute;box-sizing:border-box;left:${left}px;top:${top}px;width:${right-left}px;height:${bottom-top}px;`+(object===undefined?`border:1px solid ${color};background:${color}22`:`border:2px solid ${color};border-radius:3px`);
     let painted=marker;
     if(!labelled){
      const label=surface.ownerDocument.createElement("span");label.dataset["peerLabel"]="";label.dir="auto";label.textContent=peer.label;
      label.style.cssText=`position:absolute;left:0;bottom:100%;white-space:nowrap;background:${color};color:white;font:11px system-ui;padding:1px 4px;border-radius:3px`;
      marker.append(label);labelled=true;
      if(clip!==viewport){
       const layer=surface.ownerDocument.createElement("div");
       layer.style.cssText=`position:absolute;inset:0;clip-path:inset(${clip.top}px ${viewport.right-clip.right}px ${viewport.bottom-clip.bottom}px ${clip.left}px)`;
       layer.append(marker);painted=layer;
      }
     }
     fragment.append(painted);count++;
    }
   }
  }}catch{/* Disposal or temporarily missing layout clears the paint, never document state. */}
  this.#observeClips(clips);
  this.element.replaceChildren(fragment);
 }
 dispose():void{if(this.#closed)return;this.#closed=true;this.#unsubscribe();this.#resize.disconnect();this.#mutation.disconnect();this.#abort.abort();this.#clips.clear();if(this.#frame!==undefined)this.#window.cancelAnimationFrame(this.#frame);this.element.remove();}
}
