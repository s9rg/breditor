/** @internal Page scroll bookmark and caret reveal for fullscreen transitions; presentation only. */
export interface FullscreenScroll {readonly x:number;readonly y:number;readonly scrollers:readonly {readonly element:Element;readonly top:number;readonly left:number}[]}

/** Record the window offset and every scrolled ancestor of the target, outermost last. */
export function captureFullscreenScroll(target:HTMLElement):FullscreenScroll|null {
 const d=target.ownerDocument,w=d.defaultView;if(!w)return null;
 const scrollers:{element:Element;top:number;left:number}[]=[],root=d.scrollingElement;
 for(let node:Element|null=target;node;node=node.parentElement)if(node!==root&&(node.scrollTop!==0||node.scrollLeft!==0))scrollers.push({element:node,top:node.scrollTop,left:node.scrollLeft});
 return {x:w.scrollX,y:w.scrollY,scrollers};
}

/** Put the page back where it was before entry; detached scrollers are skipped. */
export function restoreFullscreenScroll(target:HTMLElement,scroll:FullscreenScroll|null):void {
 const w=target.ownerDocument.defaultView;if(!scroll||!w)return;
 for(const {element,top,left} of scroll.scrollers)if(element.isConnected){element.scrollTop=top;element.scrollLeft=left;}
 if(w.scrollX===scroll.x&&w.scrollY===scroll.y)return;
 try{w.scrollTo(scroll.x,scroll.y);}catch{/* A document without layout keeps its offset. */}
}

/**
 * Scroll the focused editor's caret (the selection focus) into view only when it is outside the
 * visual viewport or behind the editor's own pinned `toolbar`. A visible caret never moves the page, and the DOM
 * selection itself is never changed. `behindToolbar` leaves a caret that is out of view altogether where it is.
 */
export function revealFullscreenCaret(surface:HTMLElement,toolbar?:HTMLElement,behindToolbar=false):void {
 const d=surface.ownerDocument,w=d.defaultView;
 // Focus may sit in a nested editable inside the surface (an image caption), not the surface itself.
 if(!w||!d.activeElement||!surface.contains(d.activeElement))return;
 const selection=d.getSelection?.(),node=selection?.focusNode;if(!selection||!node||!surface.contains(node))return;
 const element=node.nodeType===1?node as Element:node.parentElement;if(!element)return;
 const caret=():DOMRect|undefined=>{
  let rect:DOMRect|undefined;
  try{const range=d.createRange();range.setStart(node,selection.focusOffset);range.collapse(true);rect=range.getBoundingClientRect?.();}catch{rect=undefined;}
  // Collapsed ranges at block edges can report an empty rect; fall back to the containing element.
  if(!rect||rect.top===0&&rect.bottom===0&&rect.left===0&&rect.right===0)rect=element.getBoundingClientRect();
  return rect.top===0&&rect.bottom===0&&rect.left===0&&rect.right===0?undefined:rect;
 };
 // A software keyboard shrinks the visual viewport, not the layout viewport.
 const view=w.visualViewport,left=view?.offsetLeft??0,width=view?.width??w.innerWidth;
 let top=view?.offsetTop??0,height=view?.height??w.innerHeight;
 // A toolbar overlaps the text only while it is pinned; one covering most of the view leaves no better place to scroll to.
 const bar=toolbar?.getBoundingClientRect(),text=surface.getBoundingClientRect(),covered=bar&&bar.height>0&&bar.top<text.bottom&&bar.bottom>text.top?bar.bottom-top:0;
 const pinned=covered>0&&covered<height/2;if(pinned){top+=covered;height-=covered;}
 // A line half under the toolbar or the keyboard cannot be read, so it counts as hidden.
 const visible=(rect:DOMRect)=>{const half=Math.min(rect.height,24)/2;return rect.bottom-(pinned?half:0)>top&&rect.top+half<top+height&&rect.right>left&&rect.left<left+width;};
 let rect=caret();if(!rect||visible(rect)||behindToolbar&&(!pinned||rect.bottom<=top-covered||rect.top>=top))return;
 // Scroll the page by the caret's own offset: scrolling its block "nearest" fails inside a block
 // taller than the viewport (it lands on the block's top, or does not move at all).
 const margin=Math.min(24,height/4);
 const dy=rect.bottom>top+height?rect.bottom-(top+height)+margin:rect.top<top?rect.top-top-margin:0;
 try{if(dy!==0)w.scrollBy(0,dy);}catch{/* A document without layout keeps its offset. */}
 rect=caret();
 // A nested scroll container (a scrollable table viewport, a host panel) needs its own scroll.
 if(rect&&!visible(rect))element.scrollIntoView?.({block:"nearest",inline:"nearest"});
}

/**
 * After local input, keep the caret visible: the editor replaces native input with its own render,
 * which skips the browser's scroll-to-caret (on phones the on-screen keyboard would cover it). Runs
 * after the next frame so rendering and layout have settled; a visible caret never moves the page.
 */
export function revealCaretAfterInput(surface:HTMLElement,toolbar?:HTMLElement):void {
 const w=surface.ownerDocument.defaultView;if(!w?.requestAnimationFrame)return;
 w.requestAnimationFrame(()=>{if(surface.isConnected)revealFullscreenCaret(surface,toolbar);});
}

/**
 * When the on-screen keyboard opens, the browser scrolls the caret into view without knowing about a pinned
 * toolbar, which can leave the line behind it. For a second, check whenever scrolling settles; a touch ends that. A caret
 * the reader has scrolled away from stays out of view (a desktop window resize also gets here).
 *
 * A finger or pen tap in the editor that opened the keyboard asked for that line, so it is also brought out from under
 * the keyboard: Chrome on Android can stop short when its address bar returns while it is still scrolling.
 */
export function revealCaretAfterKeyboard(surface:HTMLElement,toolbar:HTMLElement,ready:()=>boolean,signal:AbortSignal):void {
 const w=surface.ownerDocument.defaultView,view=w?.visualViewport;if(!w||!view)return;
 let height=view.height,scale=view.scale,until=0,tapped=-Infinity,byTap=false,timer:number|undefined,late:number|undefined;
 const reveal=(behindToolbar:boolean):void=>{if(surface.isConnected&&ready())revealFullscreenCaret(surface,toolbar,behindToolbar);};
 const stop=():void=>{w.clearTimeout(timer);w.clearTimeout(late);until=0;tapped=-Infinity;};
 const wait=():void=>{
  if(w.performance.now()>until)return;
  w.clearTimeout(timer);timer=w.setTimeout(()=>reveal(true),150);
  // The browser's own scroll can start half a second after the keyboard; stepping in sooner would move the page twice.
  if(byTap){w.clearTimeout(late);late=w.setTimeout(()=>reveal(false),600);}
 };
 view.addEventListener("resize",()=>{
  // Pinch zoom and a collapsing address bar also resize the viewport; only a keyboard takes this much at one scale.
  const opened=view.scale===scale&&height-view.height>120;height=view.height;scale=view.scale;
  if(opened){const now=w.performance.now();until=now+1000;byTap=now-tapped<2000;}wait();
 },{signal});
 view.addEventListener("scroll",wait,{signal});w.addEventListener("scroll",wait,{signal,passive:true,capture:true});
 w.addEventListener("pointerdown",stop,{signal,passive:true,capture:true});signal.addEventListener("abort",stop,{once:true});
 // A touch that scrolls ends in pointercancel instead, so only a tap gets here.
 surface.addEventListener("pointerup",event=>{if(event.pointerType!=="mouse")tapped=w.performance.now();},{signal,passive:true,capture:true});
}
