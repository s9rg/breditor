// Opt-in block drag handle shared by the local and shared rich editors through a small host port.
// DOM here is presentation only: every accepted drop or keyboard move is one guarded retained-ID
// move (or, for a selected sibling range, one guarded group of retained-ID moves) dispatched through
// the owner's queue, so block IDs move (never copy/delete), Rust validates the complete group, and one
// dispatch is one native Undo step. Rejected or stale targets publish nothing. Mouse, touch and pen
// all use Pointer Events on the handle; touch and pen need a long press and never use HTML5 drag events.
import {createRichStyleElement} from "./style_element.js";
import {id,presentationModel,type ElementNode,type RichPresentationModel} from "./model.js";
import {registerRichPresentationShortcut} from "./shortcut_registry.js";
import {defaultRichUi,type RichUiLocale,type RichUiStringKey} from "./ui_locale.js";
import type {RichDomEditor} from "./controller.js";
import type {RichSelectionPolicy} from "./core.js";
import {resolveRichBlockRangeMove,resolveRichBlockRangeStep,richBlockRangeDropTargets,richHandleBlock,richHandleBlocks,richSelectionBlock,richSelectionBlocks,type RichBlockDropTarget,type RichBlockMove,type RichBlockMovePolicy,type RichBlockRangeMoveResolution,type RichBlockMoveRejection,type RichLocatedBlockDropTarget} from "./block_move.js";

export interface RichBlockDragOptions {
 /** Default `sibling-v1`; `flow-v1` additionally offers grammar-legal cross-container drops. */
 policy?:RichBlockMovePolicy;
 /** Accessible handle label; overrides the editor catalog's blockDragLabel. Announcements use the port's `uiLocale()`. */
 label?:string;
 /** Reserve Alt+Shift+ArrowUp/ArrowDown inside the editor to move the caret's block (default true). On macOS
  * this replaces the native Option+Shift+Up/Down "extend selection to paragraph" shortcut; pass false to keep
  * it. The same keys on the focused handle always work. */
 editorShortcut?:boolean;
 /** Touch and pen: how long the handle must be pressed before a drag starts, in milliseconds (default 400). */
 longPressMs?:number;
 /** Scroll the editor's scroll container while a pointer drag is near its top or bottom edge (default true). */
 autoScroll?:boolean;
 /** Called after Rust accepted one move publication. `blocks` is present only for a multi-block range,
  * `pointerType` only for a touch or pen drag. */
 onMove?:(event:{block:string;parent:string|null;before:string|null;source:"pointer"|"keyboard";blocks?:readonly string[];pointerType?:string})=>void;
 /** Called when a pointer drop or keyboard request is refused before or by native admission. When the
  * owner's refusal carries a typed move reason (shared `move_block`), `native` names it. */
 onReject?:(event:{block:string;reason:RichBlockMoveRejection|"native";blocks?:readonly string[];native?:RichBlockMoveRejection})=>void;
}
export interface RichBlockDrag {
 readonly layer:HTMLDivElement;readonly handle:HTMLButtonElement;readonly indicator:HTMLDivElement;
 /** Block currently owning the handle, or null when hidden. */
 activeBlock():string|null;
 /** Blocks the handle would carry now: the selected sibling range when the active block is in it, else the active block. */
 activeBlocks():readonly string[];
 /** Programmatic equivalent of a drop. Returns true when Rust accepted one move. */
 move(block:string,target:RichBlockDropTarget):boolean;
 /** Programmatic equivalent of Alt+Shift+ArrowUp/ArrowDown. */
 step(block:string,direction:-1|1):boolean;
 /** Drop a contiguous sibling range as one native group (one Undo step). */
 moveBlocks(blocks:readonly string[],target:RichBlockDropTarget):boolean;
 /** Step a contiguous sibling range one sibling slot as one native group. */
 stepBlocks(blocks:readonly string[],direction:-1|1):boolean;
 dispose():void;
}
/** Host port: the minimum an editor owner must offer the drag handle. */
export interface RichBlockDragPort {
 /** Rendered editable surface carrying `[data-rich-block]` elements. */
 readonly surface:HTMLElement;
 /** The handle layer is inserted immediately before this element (normally the status line). */
 readonly anchor:HTMLElement;
 /** Presentation model of the current publication (cache it by revision). */
 model():RichPresentationModel;
 /** Current publication revision, read again after a dispatch. */
 revision():string;
 /** Moves are refused rather than queued while closed, busy or composing. */
 state():{readonly closed:boolean;readonly busy:boolean;readonly composing:boolean};
 /** Close an open natural-typing group so a move never merges into typed text. */
 closeTypingGroup():void;
 /** Publish exactly one guarded move; throw when the owner refuses it. */
 dispatch(move:RichBlockMove,focus:boolean,revision:string):void;
 /** Publish several moves, in order, as ONE guarded native group and one Undo step; throw when refused.
  * Without it (or when `supportsGroup()` is false) the handle carries one block at a time. */
 dispatchGroup?(moves:readonly RichBlockMove[],focus:boolean,revision:string):void;
 supportsGroup?():boolean;
 /** Typed reason carried by an error thrown from `dispatch` / `dispatchGroup`, when the owner has one. */
 nativeReason?(error:unknown):RichBlockMoveRejection|undefined;
 /** Publication notifications; a drag in progress is cancelled when the editor becomes read-only. */
 subscribe?(listener:()=>void):()=>void;
 focus():void;
 /** Editor UI locale for labels and announcements; English when absent. */
 uiLocale?():RichUiLocale;
}

const MESSAGES:Readonly<Record<RichBlockMoveRejection|"native",RichUiStringKey>>={
 read_only:"blockDragReadOnly",unknown_block:"blockDragUnknownBlock",not_movable:"blockDragNotMovable",
 invalid_target:"blockDragInvalidTarget",cyclic:"blockDragCyclic",cross_container:"blockDragCrossContainer",
 grammar:"blockDragGrammar",empties_source:"blockDragEmptiesSource",item_lead:"blockDragItemLead",
 boundary:"blockDragBoundary",too_many:"blockDragTooMany",native:"blockDragNative",
};
/** Touch movement tolerated during the long press before it counts as a scroll or swipe attempt (CSS px). */
const TOUCH_SLOP=10;
/** Auto-scroll band at the scroll container's top and bottom edge, and the fastest step per frame (CSS px). */
const EDGE=48,MAX_SCROLL=18;
/** How far outside the surface's side a drag still targets the block at its height: the 44 px touch handle plus slack (CSS px). */
const GUTTER=64;
/** Vertical offsets probed across the surface, nearest first, to reach a block over the margin between two blocks (CSS px). */
const GAP_PROBES=[0,-4,4,-8,8,-12,12,-16,16,-20,20,-24,24] as const;
/** After a layout change the handle is placed again on the next frame and once this long after (ms): an
 * on-screen keyboard, a caret scrolled into view or content above the editor can still move the block then. */
const SETTLE_MS=250;
/** Content direction of a rendered block (its block-direction or inherited), never the chrome direction. */
function blockIsRtl(element:HTMLElement):boolean{try{return element.ownerDocument.defaultView?.getComputedStyle(element).direction==="rtl";}catch{return false;}}
/** WebKit measures client rects against the visual viewport but lays out fixed boxes against the layout
 * viewport, so while the visual viewport is panned (iOS scrolls it to keep the caret above the on-screen
 * keyboard; pinch zoom) a fixed box placed at a rect lands `visualViewport.offsetTop` too high. Other engines
 * measure both against the layout viewport and need no correction (the same rule floating-ui applies). */
function fixedBoxOffset(win:Window):()=>{x:number;y:number}{
 let webKit=false;try{webKit=(win as Window&{CSS?:{supports?:(property:string,value:string)=>boolean}}).CSS?.supports?.("-webkit-backdrop-filter","none")===true;}catch{/* no CSS.supports: not WebKit */}
 return ()=>{const viewport=webKit?win.visualViewport:null;return viewport?{x:viewport.offsetLeft,y:viewport.offsetTop}:{x:0,y:0};};
}
export const richBlockDragStyles=`.breditor-block-drag-handle{position:fixed;z-index:20;display:inline-flex;align-items:center;justify-content:center;width:20px;height:22px;padding:0;border:0;border-radius:4px;background:transparent;color:#6b7280;cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;font:14px/1 system-ui}.breditor-block-drag[data-pointer=touch] .breditor-block-drag-handle{width:44px;height:44px;font-size:18px}@media (pointer:coarse){.breditor-block-drag-handle{width:44px;height:44px;font-size:18px}}.breditor-block-drag-handle:hover,.breditor-block-drag-handle:focus-visible,.breditor-block-drag-handle[aria-pressed=true]{background:#e5e7eb;color:#111827}.breditor-block-drag-handle[hidden]{display:none}.breditor-block-drag[data-dragging] .breditor-block-drag-handle{cursor:grabbing;pointer-events:none}.breditor-block-drop-indicator{position:fixed;z-index:19;height:0;border-top:2px solid var(--breditor-drop-color,#2563eb);pointer-events:none}.breditor-block-drop-indicator[data-state=invalid]{border-top-style:dashed;border-color:var(--breditor-drop-invalid-color,#dc2626)}.breditor-block-drop-indicator[hidden]{display:none}.breditor-block-drag-live{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}`;

interface Hit {resolution:RichBlockRangeMoveResolution;target:RichBlockDropTarget|null;element:HTMLElement|null}
interface Drag {blocks:readonly string[];pointer:number;hit:Hit|null;touch:boolean;pointerType:string;x:number;y:number;captured:boolean;scroller:Element}
interface Press {blocks:readonly string[];pointer:number;pointerType:string;x:number;y:number;timer:ReturnType<typeof setTimeout>}
const touchLike=(event:PointerEvent):boolean=>event.pointerType==="touch"||event.pointerType==="pen";

/** Mount the handle on any owner through its port. Prefer `mountRichBlockDrag` for `RichDomEditor`. */
export function mountRichBlockDragPort(port:RichBlockDragPort,options:RichBlockDragOptions={}):RichBlockDrag{
 const policy=options.policy??"sibling-v1";if(policy!=="sibling-v1"&&policy!=="flow-v1")throw new TypeError("Expected block move policy sibling-v1 or flow-v1");
 const longPress=options.longPressMs??400;if(typeof longPress!=="number"||!Number.isFinite(longPress)||longPress<0)throw new TypeError("Expected longPressMs to be a finite non-negative number");
 const surface=port.surface,d=surface.ownerDocument,win=d.defaultView!,abort=new AbortController(),signal=abort.signal;
 const ui=port.uiLocale?.()??defaultRichUi,layer=d.createElement("div");layer.className="breditor-block-drag";ui.applyChrome(layer);
 const style=createRichStyleElement(d,richBlockDragStyles);
 const handle=d.createElement("button");handle.type="button";handle.className="breditor-block-drag-handle";handle.textContent="⋮⋮";handle.hidden=true;handle.draggable=false;
 const label=options.label??ui.text("blockDragLabel");
 handle.setAttribute("aria-label",label);handle.setAttribute("aria-pressed","false");
 const help=d.createElement("span");help.className="breditor-block-drag-live";help.id=`breditor-block-drag-help-${Math.random().toString(36).slice(2)}`;
 help.textContent=ui.text("blockDragHelp");
 handle.setAttribute("aria-describedby",help.id);
 const indicator=d.createElement("div");indicator.className="breditor-block-drop-indicator";indicator.hidden=true;indicator.setAttribute("aria-hidden","true");
 const live=d.createElement("p");live.className="breditor-block-drag-live";live.setAttribute("role","status");live.setAttribute("aria-live","polite");
 layer.append(style,handle,help,indicator,live);port.anchor.before(layer);

 let active:string|null=null,disposed=false,frame:number|undefined,ownScroll:{element:Element;top:number}|undefined;
 let drag:Drag|undefined,press:Press|undefined,mode:{blocks:readonly string[];targets:readonly RichLocatedBlockDropTarget[];index:number}|undefined;
 const model=():RichPresentationModel=>port.model();
 const fixedOffset=fixedBoxOffset(win);
 const elementFor=(block:string):HTMLElement|null=>{for(const element of surface.querySelectorAll<HTMLElement>("[data-rich-block]"))if(element.dataset["richBlock"]===block)return element;return null;};
 const announce=(message:string):void=>{live.textContent=message;};
 const readOnly=():boolean=>model().view.readOnly===true;
 const grouped=():boolean=>typeof port.dispatchGroup==="function"&&port.supportsGroup?.()!==false;
 /** The blocks the handle on `block` carries now (a selected range only when the owner can group moves). */
 const blocksFor=(block:string):readonly string[]=>grouped()?richHandleBlocks(model(),block):[block];
 const selectionBlocks=():readonly string[]=>{if(grouped())return richSelectionBlocks(model());const block=richSelectionBlock(model());return block===null?[]:[block];};
 const draggingMessage=(blocks:readonly string[]):string=>blocks.length>1?ui.text("blockDragDraggingBlocks",{count:blocks.length}):ui.text("blockDragDragging");

 function place():void{
  if(disposed)return;
  if((drag||press||mode)&&readOnly())cancelAll(ui.text("blockDragReadOnly"));
  const element=active&&!readOnly()?elementFor(active):null;
  if(!element){if(!mode&&!drag){handle.hidden=true;active=null;}return;}
  if(!mode&&!drag&&!press&&options.label===undefined){const count=blocksFor(active!).length;handle.setAttribute("aria-label",count>1?ui.text("blockDragLabelBlocks",{count}):label);}
  const rect=element.getBoundingClientRect(),offset=fixedOffset(),size=handle.offsetWidth||(layer.dataset["pointer"]==="touch"?44:20);
  // A sticky toolbar or fixed header drawn over the block's top would otherwise sit under (or on top of)
  // the handle: slide it down to the block's first uncovered line, or hide it while the block is covered.
  // Never while a press or drag holds the handle, since hiding it would drop its pointer capture.
  let top=rect.top;
  if(!drag&&!press){const cover=coverBottom(element,rect);if(cover!==null){if(cover+Math.min(size,rect.height)/2>rect.bottom){handle.hidden=true;return;}top=Math.max(top,cover);}}
  handle.hidden=false;handle.style.top=`${top+offset.y}px`;handle.style.left=`${(blockIsRtl(element)?rect.right+4:Math.max(0,rect.left-size-4))+offset.x}px`;
  if(mode)showTarget(mode.targets[mode.index]);
 }
 /** Bottom edge of a fixed or sticky box (the editor's sticky toolbar, a host's fixed header) drawn over
  * the top of the block, or null when its top line is visible. */
 function coverBottom(element:HTMLElement,rect:DOMRect):number|null{
  if(typeof d.elementFromPoint!=="function"||rect.width<=0||rect.height<=0)return null;
  const y=Math.max(rect.top,0)+1;if(y>=rect.bottom||y>=(win.innerHeight||Infinity))return null;
  const over=d.elementFromPoint(rect.left+Math.min(8,rect.width/2),y);
  if(!over||element.contains(over)||surface.contains(over)||layer.contains(over))return null;
  for(let box:Element|null=over;box&&box!==d.body&&box!==d.documentElement;box=box.parentElement){
   const position=win.getComputedStyle(box).position;
   if(position==="fixed"||position==="sticky")return box.getBoundingClientRect().bottom;
  }
  return null;
 }
 /** Place now, again on the next frame and once more after SETTLE_MS (coalesced). */
 let settleFrame:number|undefined,settleTimer:ReturnType<typeof setTimeout>|undefined;
 function placeSoon():void{
  place();if(disposed)return;
  if(settleFrame===undefined)settleFrame=requestFrame(()=>{settleFrame=undefined;place();});
  if(settleTimer!==undefined)win.clearTimeout(settleTimer);settleTimer=win.setTimeout(()=>{settleTimer=undefined;place();},SETTLE_MS);
 }
 function setActive(block:string|null):void{if(drag||mode||press)return;active=block;place();}
 function hideIndicator():void{indicator.hidden=true;delete indicator.dataset["state"];delete layer.dataset["dropRejected"];}
 function showLine(element:HTMLElement,side:"before"|"after",valid:boolean):void{
  const rect=element.getBoundingClientRect(),offset=fixedOffset();indicator.hidden=false;indicator.dataset["state"]=valid?"valid":"invalid";
  indicator.style.top=`${(side==="before"?rect.top:rect.bottom)-1+offset.y}px`;indicator.style.left=`${rect.left+offset.x}px`;indicator.style.width=`${rect.width}px`;
 }
 function showTarget(target:RichLocatedBlockDropTarget|undefined):void{const element=target&&elementFor(target.anchor);if(!target||!element){hideIndicator();return;}delete layer.dataset["dropRejected"];showLine(element,target.side,true);}

 /** The element under the pointer. In the gutter beside the text (either side, for RTL handles), where
  * a finger dragging straight down from the handle runs, or in the margin between two blocks, it is the
  * nearest block across the surface at about that height instead. Farther out nothing is under it, so
  * dragging away still cancels. */
 function blockUnder(x:number,y:number):Element|null{
  const under=d.elementFromPoint?.(x,y)??null,inside=!!under&&surface.contains(under);
  if(inside&&under.closest("[data-rich-block]"))return under;
  const box=surface.getBoundingClientRect();
  if(box.width>0&&y>=box.top&&y<=box.bottom&&x>=box.left-GUTTER&&x<=box.right+GUTTER){
   const across=box.left+box.width/2;
   for(const dy of GAP_PROBES){
    const probe=d.elementFromPoint?.(across,y+dy)??null;
    if(probe&&surface.contains(probe)&&probe.closest("[data-rich-block]"))return probe;
   }
  }
  return inside?under:null;
 }
 /** Deepest-first semantic resolution: climb rendered blocks under the pointer until one admits the drop. */
 function hitAt(blocks:readonly string[],x:number,y:number):Hit|null{
  const under=blockUnder(x,y);if(!under)return null;
  const value=model();let first:Hit|null=null;
  for(let element=(under as Element).closest<HTMLElement>("[data-rich-block]");element&&surface.contains(element);element=element.parentElement?.closest<HTMLElement>("[data-rich-block]")??null){
   const anchor=element.dataset["richBlock"]!,rect=element.getBoundingClientRect(),side=y<rect.top+rect.height/2?"before":"after";
   const target={anchor,side} as const,resolution=resolveRichBlockRangeMove(value,blocks,target,policy),hit={resolution,target,element};
   if(resolution.kind!=="rejected")return hit;first??=hit;
  }
  return first;
 }
 function reject(blocks:readonly string[],reason:RichBlockMoveRejection|"native",native?:RichBlockMoveRejection):false{
  announce(ui.text(MESSAGES[native??reason]));
  try{options.onReject?.({block:blocks[0]!,reason,...(blocks.length>1?{blocks}:{}),...(native?{native}:{})});}catch{/* host callback cannot rewind */}
  return false;
 }
 /** Close an open typing group first, then plan against the fresh publication and dispatch with its
  * exact revision: a stale plan is refused by the native guard and nothing is published. */
 function plan(blocks:readonly string[],produce:(value:RichPresentationModel)=>RichBlockRangeMoveResolution,source:"pointer"|"keyboard",focus:boolean,pointerType?:string):boolean{
  if(disposed||blocks.length===0)return false;
  // While the editor is busy or composing, a dispatch only queues; that queued move would be refused as
  // stale once the current work publishes. Refuse it now rather than report a move that never happens.
  const state=port.state();if(state.closed||state.busy||state.composing)return reject(blocks,"native");
  if(blocks.length>1&&!grouped())return reject(blocks,"native");
  try{port.closeTypingGroup();}catch{return reject(blocks,"native");}
  const value=model(),resolution=produce(value);
  if(resolution.kind==="unchanged"){announce(ui.text("blockDragUnchanged"));return false;}
  if(resolution.kind==="rejected")return reject(blocks,resolution.reason);
  try{if(resolution.moves.length===1)port.dispatch(resolution.moves[0]!,focus,value.view.revision);else port.dispatchGroup!(resolution.moves,focus,value.view.revision);}
  catch(error){let native:RichBlockMoveRejection|undefined;try{native=port.nativeReason?.(error);}catch{/* unclassified */}return reject(blocks,"native",native);}
  if(port.revision()===value.view.revision)return reject(blocks,"native");
  announce(blocks.length>1?ui.text("blockDragMovedBlocks",{count:blocks.length}):ui.text("blockDragMoved"));
  try{options.onMove?.({block:blocks[0]!,parent:resolution.parent,before:resolution.before,source,...(blocks.length>1?{blocks:resolution.blocks}:{}),...(pointerType?{pointerType}:{})});}catch{/* host callback cannot rewind */}
  return true;
 }

 // Hover/focus ownership of the single floating handle. A touch or pen press on text only moves the
 // handle (passively): it never prevents scrolling, selection or the caret.
 // Only a hovering pointer moves the handle here: a finger or pen moving over the editor is starting a
 // scroll, and one that starts in the padding (no block under it) used to clear the handle, so it vanished
 // as soon as the page moved. Touch and pen choose the block with a tap below.
 surface.addEventListener("pointermove",event=>{if(touchLike(event))return;if(event.pointerType==="mouse")delete layer.dataset["pointer"];if(drag||mode||press)return;const element=(event.target as Element|null)?.closest?.<HTMLElement>("[data-rich-block]");const block=element?.dataset["richBlock"];setActive(block?richHandleBlock(model(),block):null);},{signal});
 // iOS WebKit treats content that becomes visible between a touch's start and its synthetic click as a
 // hover: it then drops the click and the focus, so the first tap on an unfocused editor placed no
 // caret. A hidden handle therefore waits for the tap's click (or the focus it brings); an already
 // visible one just moves.
 let touchBlock:string|null=null;
 surface.addEventListener("pointerdown",event=>{if(!touchLike(event)||drag||mode||press)return;layer.dataset["pointer"]="touch";touchBlock=null;const block=(event.target as Element|null)?.closest?.<HTMLElement>("[data-rich-block]")?.dataset["richBlock"];if(!block)return;const target=richHandleBlock(model(),block);touchBlock=target;if(!handle.hidden)setActive(target);},{signal,passive:true});
 surface.addEventListener("click",()=>{if(touchBlock===null)return;const block=touchBlock;touchBlock=null;setActive(block);},{signal});
 surface.addEventListener("pointercancel",()=>{touchBlock=null;},{signal,passive:true});
 surface.addEventListener("focusout",()=>{touchBlock=null;},{signal});
 // Focus follows the caret's block, except that the block a touch press chose wins: on the first tap after
 // a load the focus can arrive while the published selection is still the old or default one (the first
 // block), which put the handle beside a block the user never touched. The tap's click then confirms it.
 surface.addEventListener("focusin",()=>{if(handle.matches(":hover"))return;const block=touchBlock??richSelectionBlock(model());if(block||layer.dataset["pointer"]!=="touch")setActive(block);},{signal});
 handle.addEventListener("focus",()=>{if(!active)setActive(richSelectionBlock(model()));},{signal});
 handle.addEventListener("blur",()=>{if(mode)cancelMode(ui.text("blockDragCancelled"));},{signal});
 // The handle never starts an HTML5 drag or a long-press context menu.
 handle.addEventListener("dragstart",event=>event.preventDefault(),{signal});
 handle.addEventListener("contextmenu",event=>{if(press||drag||layer.dataset["pointer"]==="touch")event.preventDefault();},{signal});
 // Chrome on Android otherwise runs its own long press: once the drag starts the handle stops taking
 // hits, so the press lands on the text under it, which selects text, opens the menu or the keyboard
 // and cancels the pointer. Consuming the touch on the handle keeps the whole gesture for the drag,
 // and a menu or selection a press still triggers elsewhere is refused while it lasts.
 handle.addEventListener("touchstart",event=>{if(event.cancelable)event.preventDefault();},{signal,passive:false});
 const refuseWhilePressed=(event:Event):void=>{if(press||drag?.touch)event.preventDefault();};
 win.addEventListener("contextmenu",refuseWhilePressed,{signal,capture:true});
 win.addEventListener("selectstart",refuseWhilePressed,{signal,capture:true});

 // Edge auto-scroll of the nearest scrollable ancestor (or the page) while a pointer drag is near its edge.
 function scroller():Element{
  for(let element:Element|null=surface;element&&element!==d.body&&element!==d.documentElement;element=element.parentElement){
   const overflow=win.getComputedStyle(element).overflowY;
   if((overflow==="auto"||overflow==="scroll"||overflow==="overlay")&&element.scrollHeight>element.clientHeight)return element;
  }
  return d.scrollingElement??d.documentElement;
 }
 const pageScroller=(element:Element):boolean=>element===d.scrollingElement||element===d.documentElement||element===d.body;
 function scrollSpeed(current:Drag):number{
  const element=current.scroller,rect=pageScroller(element)?{top:0,bottom:win.innerHeight}:element.getBoundingClientRect();
  const top=Math.max(0,rect.top),bottom=Math.min(win.innerHeight||rect.bottom,rect.bottom);
  if(current.y<top+EDGE)return -Math.ceil(MAX_SCROLL*Math.min(1,(top+EDGE-current.y)/EDGE));
  if(current.y>bottom-EDGE)return Math.ceil(MAX_SCROLL*Math.min(1,(current.y-(bottom-EDGE))/EDGE));
  return 0;
 }
 const requestFrame=(callback:()=>void):number=>typeof win.requestAnimationFrame==="function"?win.requestAnimationFrame(callback):win.setTimeout(callback,16) as unknown as number;
 const cancelFrame=(handleId:number):void=>{if(typeof win.cancelAnimationFrame==="function")win.cancelAnimationFrame(handleId);else win.clearTimeout(handleId);};
 function stopAutoScroll():void{if(frame!==undefined)cancelFrame(frame);frame=undefined;}
 function autoScroll():void{if(options.autoScroll===false||!drag||frame!==undefined||scrollSpeed(drag)===0)return;frame=requestFrame(scrollStep);}
 function scrollStep():void{
  frame=undefined;if(!drag||disposed)return;
  const element=drag.scroller,speed=scrollSpeed(drag);if(speed===0)return;
  const before=element.scrollTop;element.scrollTop=before+speed;if(element.scrollTop===before)return;
  ownScroll={element,top:element.scrollTop};track();frame=requestFrame(scrollStep);
 }
 const isOwnScroll=(event:Event):boolean=>{
  const element=event.target===d?d.scrollingElement??d.documentElement:event.target;
  return !!ownScroll&&element===ownScroll.element&&Math.abs(ownScroll.element.scrollTop-ownScroll.top)<2;
 };

 // Pointer drag: mouse starts on press; touch and pen start after a long press on the handle only.
 function startDrag(blocks:readonly string[],pointer:number,pointerType:string,x:number,y:number,touch:boolean):void{
  let captured=false;
  if(touch)try{handle.setPointerCapture(pointer);captured=handle.hasPointerCapture?.(pointer)??true;}catch{captured=false;}
  drag={blocks,pointer,hit:null,touch,pointerType,x,y,captured,scroller:scroller()};
  layer.dataset["dragging"]="";announce(draggingMessage(blocks));
 }
 function cancelPress():void{if(!press)return;win.clearTimeout(press.timer);press=undefined;}
 function track():void{
  if(!drag)return;const hit=hitAt(drag.blocks,drag.x,drag.y);drag.hit=hit;
  if(!hit?.element||!hit.target||hit.resolution.kind==="unchanged"){hideIndicator();return;}
  showLine(hit.element,hit.target.side,hit.resolution.kind==="move");
  if(hit.resolution.kind==="rejected")layer.dataset["dropRejected"]=hit.resolution.reason;else delete layer.dataset["dropRejected"];
 }
 handle.addEventListener("pointerdown",event=>{
  if(event.button!==0||!active||readOnly()||mode||drag||press)return;
  const blocks=blocksFor(active);
  if(touchLike(event)){
   layer.dataset["pointer"]="touch";place();
   const pending:Press={blocks,pointer:event.pointerId,pointerType:event.pointerType,x:event.clientX,y:event.clientY,timer:win.setTimeout(()=>{
    if(press!==pending)return;press=undefined;
    if(disposed||readOnly()||mode||port.state().closed){announce(ui.text("blockDragCancelled"));return;}
    startDrag(pending.blocks,pending.pointer,pending.pointerType,pending.x,pending.y,true);
   },longPress)};
   press=pending;return;
  }
  event.preventDefault();startDrag(blocks,event.pointerId,event.pointerType||"mouse",event.clientX,event.clientY,false);
 },{signal});
 win.addEventListener("pointermove",event=>{
  if(press&&event.pointerId===press.pointer){if(Math.hypot(event.clientX-press.x,event.clientY-press.y)>TOUCH_SLOP)cancelPress();return;}
  if(!drag||event.pointerId!==drag.pointer)return;event.preventDefault();
  if(readOnly()){endDrag(false,ui.text("blockDragReadOnly"));return;}
  drag.x=event.clientX;drag.y=event.clientY;track();autoScroll();
 },{signal});
 function endDrag(drop:boolean,message=ui.text("blockDragCancelled")):void{
  if(!drag)return;const {blocks,hit,pointer,captured,touch,pointerType}=drag;drag=undefined;stopAutoScroll();ownScroll=undefined;
  if(captured)try{handle.releasePointerCapture(pointer);}catch{/* already released */}
  delete layer.dataset["dragging"];hideIndicator();
  if(!drop){announce(message);return;}
  if(!hit?.target){reject(blocks,"invalid_target");return;}
  const target=hit.target;plan(blocks,value=>resolveRichBlockRangeMove(value,blocks,target,policy),"pointer",true,touch?pointerType:undefined);place();
 }
 function cancelAll(message=ui.text("blockDragCancelled")):void{cancelPress();if(drag)endDrag(false,message);if(mode)cancelMode(message);}
 win.addEventListener("pointerup",event=>{if(press&&event.pointerId===press.pointer)cancelPress();else if(drag&&event.pointerId===drag.pointer)endDrag(true);},{signal});
 win.addEventListener("pointercancel",event=>{if(press&&event.pointerId===press.pointer)cancelPress();else if(drag&&event.pointerId===drag.pointer)endDrag(false);},{signal});
 handle.addEventListener("lostpointercapture",event=>{if(drag?.captured&&event.pointerId===drag.pointer)endDrag(false);},{signal});
 win.addEventListener("keydown",event=>{if((drag||press)&&event.key==="Escape"){event.preventDefault();cancelPress();endDrag(false);}},{signal,capture:true});
 // A page or container scroll the drag did not cause cancels a touch press or drag (the gesture is no
 // longer where the user aimed it); a mouse drag only follows the scrolled layout.
 win.addEventListener("scroll",event=>{
  if(press)cancelPress();
  if(drag?.touch&&!isOwnScroll(event)){endDrag(false);return;}
  place();if(drag)track();
 },{signal,capture:true,passive:true});
 win.addEventListener("orientationchange",()=>{cancelPress();if(drag)endDrag(false);},{signal});
 win.screen?.orientation?.addEventListener?.("change",()=>{cancelPress();if(drag)endDrag(false);},{signal});

 // Keyboard move mode on the focused handle.
 const order=():{pre:Map<string,number>;end:Map<string,number>}=>{const pre=new Map<string,number>(),end=new Map<string,number>();let n=0;const walk=(node:ElementNode):void=>{for(const child of node.children){if(child.kind!=="element")continue;const key=id(child);pre.set(key,n++);walk(child);end.set(key,n-1);}};walk(model().root);return {pre,end};};
 function startMode():void{
  const block=active;if(!block||readOnly())return;const blocks=blocksFor(block),targets=richBlockRangeDropTargets(model(),blocks,policy);
  if(!targets.length){announce(ui.text("blockDragNoTargets"));return;}
  mode={blocks,targets,index:-1};handle.setAttribute("aria-pressed","true");
  announce(blocks.length>1?ui.text("blockDragPickedUpBlocks",{blocks:blocks.length,count:targets.length}):ui.text("blockDragPickedUp",{count:targets.length}));
 }
 function cancelMode(message:string):void{if(!mode)return;mode=undefined;handle.setAttribute("aria-pressed","false");hideIndicator();announce(message);}
 function cycle(direction:-1|1|"first"|"last"):void{
  if(!mode)return;const count=mode.targets.length;
  if(direction==="first")mode.index=0;else if(direction==="last")mode.index=count-1;
  else if(mode.index<0){const {pre,end}=order(),at=pre.get(mode.blocks[0]!)!,tail=end.get(mode.blocks.at(-1)!)!;const key=(t:RichLocatedBlockDropTarget):number=>t.side==="before"?pre.get(t.anchor)!-0.5:end.get(t.anchor)!+0.5;
   if(direction<0){let found=-1;mode.targets.forEach((t,i)=>{if(key(t)<at)found=i;});mode.index=found<0?0:found;}
   else{const found=mode.targets.findIndex(t=>key(t)>tail);mode.index=found<0?count-1:found;}}
  else mode.index=Math.min(count-1,Math.max(0,mode.index+direction));
  showTarget(mode.targets[mode.index]);announce(ui.text("blockDragPosition",{index:mode.index+1,count}));
 }
 handle.addEventListener("keydown",event=>{
  if(event.isComposing)return;const k=event.key;
  if(mode){
   if(k==="Escape"){event.preventDefault();cancelMode(ui.text("blockDragCancelled"));return;}
   if(k==="ArrowUp"||k==="ArrowLeft"){event.preventDefault();cycle(-1);return;}
   if(k==="ArrowDown"||k==="ArrowRight"){event.preventDefault();cycle(1);return;}
   if(k==="Home"||k==="End"){event.preventDefault();cycle(k==="Home"?"first":"last");return;}
   if(k==="Enter"||k===" "){event.preventDefault();const {blocks,targets,index}=mode;const target=targets[index];mode=undefined;handle.setAttribute("aria-pressed","false");hideIndicator();
    if(!target){announce(ui.text("blockDragCancelled"));return;}plan(blocks,value=>resolveRichBlockRangeMove(value,blocks,target,policy),"keyboard",false);place();return;}
   return;
  }
  if(event.altKey&&event.shiftKey&&!event.ctrlKey&&!event.metaKey&&(k==="ArrowUp"||k==="ArrowDown")){event.preventDefault();if(active){const blocks=blocksFor(active);plan(blocks,value=>resolveRichBlockRangeStep(value,blocks,k==="ArrowUp"?-1:1),"keyboard",false);place();}return;}
  if(k==="Enter"||k===" "){event.preventDefault();startMode();return;}
  if(k==="Escape"){event.preventDefault();port.focus();}
 },{signal});
 // Reserved editor shortcut: Alt+Shift+ArrowUp/ArrowDown moves the caret's block (or the selected
 // sibling range) one sibling slot.
 layer.parentElement!.addEventListener("keydown",event=>{
  if(options.editorShortcut===false||event.isComposing||!(event.target instanceof Node)||!surface.contains(event.target))return;
  if(!event.altKey||!event.shiftKey||event.ctrlKey||event.metaKey||(event.key!=="ArrowUp"&&event.key!=="ArrowDown"))return;
  event.preventDefault();event.stopPropagation();
  const blocks=selectionBlocks();if(!blocks.length){announce(ui.text(MESSAGES.not_movable));return;}
  plan(blocks,value=>resolveRichBlockRangeStep(value,blocks,event.key==="ArrowUp"?-1:1),"keyboard",true);setActive(blocks[0]!);
 },{signal,capture:true});

 const releaseShortcut=options.editorShortcut===false?()=>{}:registerRichPresentationShortcut(surface,{id:"ui:block-move-up",group:"blocks",label:ui.text("shortcutMoveBlockUp"),keys:[{key:"ArrowUp",alt:true,shift:true}]}),
  releaseShortcutDown=options.editorShortcut===false?()=>{}:registerRichPresentationShortcut(surface,{id:"ui:block-move-down",group:"blocks",label:ui.text("shortcutMoveBlockDown"),keys:[{key:"ArrowDown",alt:true,shift:true}]});
 const observer=new win.MutationObserver(()=>placeSoon());observer.observe(surface,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:["contenteditable"]});
 let unsubscribe:()=>void=()=>{};
 try{unsubscribe=port.subscribe?.(()=>placeSoon())??unsubscribe;}catch{/* an owner without notifications still has the DOM observer */}
 win.addEventListener("resize",()=>placeSoon(),{signal});
 // Content above the editor that grows or shrinks moves the block with no scroll or mutation inside it.
 const resizeObserver=typeof win.ResizeObserver==="function"?new win.ResizeObserver(()=>placeSoon()):null;
 resizeObserver?.observe(surface);if(d.body)resizeObserver?.observe(d.body);
 // The iOS keyboard pans and shrinks the visual viewport, often with no window scroll or resize event.
 win.visualViewport?.addEventListener("scroll",()=>placeSoon(),{signal,passive:true});
 win.visualViewport?.addEventListener("resize",()=>placeSoon(),{signal});

 return {layer,handle,indicator,
  activeBlock:()=>active,
  activeBlocks:()=>active===null?[]:blocksFor(active),
  move:(block,target)=>plan([block],value=>resolveRichBlockRangeMove(value,[block],target,policy),"keyboard",false),
  step:(block,direction)=>plan([block],value=>resolveRichBlockRangeStep(value,[block],direction),"keyboard",false),
  moveBlocks:(blocks,target)=>{const range=[...blocks];return plan(range,value=>resolveRichBlockRangeMove(value,range,target,policy),"keyboard",false);},
  stepBlocks:(blocks,direction)=>{const range=[...blocks];return plan(range,value=>resolveRichBlockRangeStep(value,range,direction),"keyboard",false);},
  dispose(){if(disposed)return;disposed=true;cancelPress();stopAutoScroll();drag=undefined;mode=undefined;abort.abort();observer.disconnect();resizeObserver?.disconnect();if(settleFrame!==undefined)cancelFrame(settleFrame);if(settleTimer!==undefined)win.clearTimeout(settleTimer);try{unsubscribe();}catch{/* owner already closed */}layer.remove();releaseShortcut();releaseShortcutDown();},
 };
}

/** Opt-in block drag handle for the local `RichDomEditor`: each accepted move is one guarded
 * `{kind:"moveBlock"}` command, and a selected sibling range one guarded `commandGroup` of `moveBlock`
 * steps; either is one native Undo step. Editors that do not call this are unchanged. */
export function mountRichBlockDrag<P extends RichSelectionPolicy>(editor:RichDomEditor<P>,options:RichBlockDragOptions={}):RichBlockDrag{
 let cached:{revision:string;model:RichPresentationModel}|undefined;
 const lower=(move:RichBlockMove)=>({kind:"moveBlock" as const,data:{block:move.block,parent:move.parent,before:move.before}});
 return mountRichBlockDragPort({
  surface:editor.surface,anchor:editor.status,
  model(){const view=editor.view();if(cached?.revision!==view.revision){const family=(view.format==="breditor/rich-document-view"?"document-v1":"original") as P;cached={revision:view.revision,model:presentationModel<P>(view,family)};}return cached.model;},
  revision:()=>editor.view().revision,
  state:()=>editor.contextUiState(),
  closeTypingGroup(){if(editor.view().historyGrouping==="typing-v1")editor.closeTypingGroup();},
  dispatch(move,focus,revision){editor.execute(lower(move),focus,revision);},
  dispatchGroup(moves,focus,revision){editor.execute({kind:"commandGroup",data:{commands:moves.map(lower)}},focus,revision);},
  supportsGroup:()=>editor.supportsCommandGroup(),
  subscribe:listener=>editor.subscribeContextUi(listener),
  focus:()=>editor.focus(),
  uiLocale:()=>editor.uiLocale(),
 },options);
}
