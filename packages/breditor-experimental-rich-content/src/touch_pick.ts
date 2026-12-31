/**
 * @internal Route surface pointer presses to `pick`. A mouse press picks at once. A finger or pen on an image,
 * another selectable block or a table cell button may be starting a scroll or a pinch, so it only picks when the
 * browser reports the finished tap as a click; until then the caret stays where it was.
 */
export function mountRichPick(surface:HTMLElement,pick:(event:MouseEvent)=>void,signal:AbortSignal):void {
 let pending:PointerEvent|null=null;
 surface.addEventListener("pointerdown",event=>{
  const target=event.target as Element;pending=null;
  if((event.pointerType==="touch"||event.pointerType==="pen")&&!target.closest("input[data-task-check]")&&
   (target.closest("[data-select-cell],[data-select-node]")||target.closest("[data-rich-image]")&&!target.closest("[data-rich-text]")))pending=event;
  else pick(event);
 },{signal});
 surface.addEventListener("pointercancel",()=>{pending=null;},{signal});
 // The tap's compatibility mouse press must not move the caret or focus first, as when the press itself was cancelled.
 surface.addEventListener("mousedown",event=>{if(pending){event.preventDefault();event.stopImmediatePropagation();}},{capture:true,signal});
 surface.addEventListener("click",()=>{const press=pending;pending=null;if(press)pick(press);},{capture:true,signal});
}
