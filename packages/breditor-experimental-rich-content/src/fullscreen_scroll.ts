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
 * viewport. A visible caret never moves the page, and the DOM selection itself is never changed.
 */
export function revealFullscreenCaret(surface:HTMLElement):void {
 const d=surface.ownerDocument,w=d.defaultView;if(!w||d.activeElement!==surface)return;
 const selection=d.getSelection?.(),node=selection?.focusNode;if(!selection||!node||!surface.contains(node))return;
 const element=node.nodeType===1?node as Element:node.parentElement;if(!element)return;
 let rect:DOMRect|undefined;
 try{const range=d.createRange();range.setStart(node,selection.focusOffset);range.collapse(true);rect=range.getBoundingClientRect?.();}catch{rect=undefined;}
 // Collapsed ranges at block edges can report an empty rect; fall back to the containing element.
 if(!rect||rect.top===0&&rect.bottom===0&&rect.left===0&&rect.right===0)rect=element.getBoundingClientRect();
 if(rect.top===0&&rect.bottom===0&&rect.left===0&&rect.right===0)return;
 // A software keyboard shrinks the visual viewport, not the layout viewport.
 const view=w.visualViewport,top=view?.offsetTop??0,left=view?.offsetLeft??0,height=view?.height??w.innerHeight,width=view?.width??w.innerWidth;
 if(rect.bottom>top&&rect.top<top+height&&rect.right>left&&rect.left<left+width)return;
 element.scrollIntoView?.({block:"nearest",inline:"nearest"});
}

/**
 * After local input, keep the caret visible: the editor replaces native input with its own render,
 * which skips the browser's scroll-to-caret (on phones the on-screen keyboard would cover it). Runs
 * after the next frame so rendering and layout have settled; a visible caret never moves the page.
 */
export function revealCaretAfterInput(surface:HTMLElement):void {
 const w=surface.ownerDocument.defaultView;if(!w?.requestAnimationFrame)return;
 w.requestAnimationFrame(()=>{if(surface.isConnected)revealFullscreenCaret(surface);});
}
