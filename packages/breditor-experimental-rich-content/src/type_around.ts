/**
 * Type-around buttons: "Insert paragraph before" and "Insert paragraph after" on a flow atom (image, visible table,
 * horizontal rule, page break, table of contents, HTML comment, embed, custom block). They reach the places beside an
 * atom that have no caret of their own (docs/RICH_GAP_CURSOR.md, "Type-around buttons").
 *
 * The buttons live in a layer right after the editable surface, never inside rendered document DOM. They show on the
 * selected atom, where Tab reaches them, and on a hovered atom for pointer users. Both run the existing
 * `insertParagraphAdjacent` command, so each insertion is one Undo step. They are not rendered while the editor is
 * read-only, or under restricted editing for an atom outside an editable region.
 */
import type {RichPresentationModel} from "./model.js";
import {createRichStyleElement} from "./style_element.js";
/** A block id as a quoted attribute-selector value (CSS.escape where the DOM has it). */
const blockSelector=(block:string):string=>globalThis.CSS?.escape?.(block)??block.replace(/["\\]/g,"\\$&");
import type {RichUiLocale} from "./ui_locale.js";

/** Rendered node types that are flow atoms: blocks with no caret of their own. */
export const richFlowAtomTypes:readonly string[]=Object.freeze(["breditor/image","breditor/table","breditor/horizontal-rule","breditor/page-break","breditor/table-of-contents","breditor/html-comment","breditor/embed","breditor/custom-block"]);

export interface RichTypeAroundPort {
 readonly surface:HTMLElement;
 readonly ui:RichUiLocale;
 /** The current model, or null when closed. */
 model():RichPresentationModel|null;
 /** Whether an edit could run now (not read-only, closed, busy or composing); checked when a button is pressed. */
 writable():boolean;
 /** Insert an empty paragraph beside `block` and put the caret in it. */
 insert(block:string,side:"before"|"after"):void;
}
export interface RichTypeAround {refresh():void;dispose():void}

export const richTypeAroundStyles=`[data-breditor-type-around]{position:relative;height:0;overflow:visible}`+
 `[data-breditor-type-around] button{position:absolute;z-index:2;box-sizing:border-box;width:22px;height:22px;margin:0;padding:0;border:1px solid #398a79;border-radius:11px;background:#fff;color:#173d37;font:14px/20px system-ui,sans-serif;text-align:center;cursor:pointer;opacity:.9}`+
 `[data-breditor-type-around] button:hover{background:#e8f3f0;opacity:1}`+
 `[data-breditor-type-around] button:focus-visible{outline:3px solid #1f5fbf;outline-offset:2px;opacity:1}`+
 `[data-breditor-type-around] button[hidden]{display:none}`+
 `@media print{[data-breditor-type-around]{display:none}}`;

/** Whether `element` lies strictly inside one of the editable region roots (not the root itself). */
function insideEditable(surface:HTMLElement,element:HTMLElement,editable:readonly string[]):boolean {
 for(let at=element.parentElement?.closest<HTMLElement>("[data-rich-block]");at&&surface.contains(at);at=at.parentElement?.closest<HTMLElement>("[data-rich-block]"))
  if(editable.includes(at.dataset["richBlock"]??""))return true;
 return false;
}

/** Mount the buttons right after `port.surface`. The caller refreshes after every render and selection change. */
export function mountRichTypeAround(port:RichTypeAroundPort):RichTypeAround {
 const surface=port.surface,d=surface.ownerDocument,win=d.defaultView!,abort=new win.AbortController();
 const layer=d.createElement("div");layer.dataset["breditorTypeAround"]="";
 const button=(side:"before"|"after")=>{
  const element=d.createElement("button");element.type="button";element.dataset["side"]=side;element.hidden=true;
  const label=port.ui.text(side==="before"?"typeAroundBefore":"typeAroundAfter");
  element.setAttribute("aria-label",label);element.title=label;element.textContent="↵";
  port.ui.applyChrome(element);
  // Keep focus (and the logical selection) in the editor on a pointer press; the click still fires.
  element.addEventListener("pointerdown",event=>{if(event.button===0)event.preventDefault();},{signal:abort.signal});
  element.addEventListener("mousedown",event=>{if(event.button===0)event.preventDefault();},{signal:abort.signal});
  element.addEventListener("click",event=>{
   event.preventDefault();const block=element.dataset["block"];
   if(block&&port.writable())port.insert(block,side);
  },{signal:abort.signal});
  return element;
 };
 const before=button("before"),after=button("after");
 layer.append(createRichStyleElement(d,richTypeAroundStyles),before,after);
 surface.after(layer);
 let hovered:string|undefined,disposed=false;
 const atomElement=(model:RichPresentationModel,block:string|undefined):HTMLElement|undefined=>{
  if(!block)return undefined;const node=model.nodes.get(block);if(!node||!richFlowAtomTypes.includes(node.type))return undefined;
  return surface.querySelector<HTMLElement>(`[data-rich-block="${blockSelector(block)}"]`)??undefined;
 };
 const hide=()=>{for(const element of [before,after]){element.hidden=true;element.tabIndex=-1;delete element.dataset["block"];}};
 function refresh():void {
  if(disposed)return;
  const model=port.model();
  if(!model||model.view.readOnly===true){
   // A focused button would lose its target; hand focus back to the surface instead of the document body.
   if(layer.contains(d.activeElement)&&model)surface.focus({preventScroll:true});
   hide();return;
  }
  const s=model.view.selection,selected=s?.kind==="node"?s.block:undefined;
  const block=atomElement(model,selected)?selected:atomElement(model,hovered)?hovered:undefined,element=atomElement(model,block);
  const restricted=model.view.restricted;
  if(!block||!element||restricted&&!insideEditable(surface,element,restricted.editable)){
   if(layer.contains(d.activeElement))surface.focus({preventScroll:true});
   hide();return;
  }
  const origin=layer.getBoundingClientRect(),rect=element.getBoundingClientRect(),rtl=win.getComputedStyle(element).direction==="rtl";
  const start=rtl?rect.right-22:rect.left,end=rtl?rect.left:rect.right-22;
  for(const [control,left,top] of [[before,start,rect.top-11],[after,end,rect.bottom-11]] as const){
   control.hidden=false;control.dataset["block"]=block;
   // Only the selected atom's buttons are in the Tab order; a hovered atom's are for the pointer.
   control.tabIndex=block===selected?0:-1;
   control.style.left=`${left-origin.left}px`;control.style.top=`${top-origin.top}px`;
  }
 }
 surface.addEventListener("pointermove",event=>{
  if(event.pointerType==="touch")return;
  const target=(event.target as Element|null)?.closest?.("[data-rich-block]") as HTMLElement|null;
  const model=port.model();let next:string|undefined;
  // The nearest enclosing atom: an image inside a table cell wins over the table.
  for(let element:HTMLElement|null=target;element&&surface.contains(element);element=element.parentElement?.closest("[data-rich-block]") as HTMLElement|null){
   const id=element.dataset["richBlock"];if(model&&id&&atomElement(model,id)===element){next=id;break;}
  }
  if(next!==hovered){hovered=next;refresh();}
 },{passive:true,signal:abort.signal});
 layer.addEventListener("pointerleave",event=>{if(!(event.relatedTarget instanceof win.Node&&surface.contains(event.relatedTarget))&&hovered!==undefined){hovered=undefined;refresh();}},{signal:abort.signal});
 // Tab on a selected atom goes straight to its buttons: in DOM order they follow every focusable control inside
 // the surface (cell selectors, task checkboxes, an image's own button). Restricted editing keeps its own Tab route.
 surface.addEventListener("keydown",event=>{
  if(event.key!=="Tab"||event.shiftKey||event.altKey||event.ctrlKey||event.metaKey||event.defaultPrevented||event.isComposing)return;
  if(before.hidden||before.tabIndex!==0||port.model()?.view.restricted)return;
  event.preventDefault();before.focus();
 },{signal:abort.signal});
 before.addEventListener("keydown",event=>{if(event.key==="Tab"&&event.shiftKey&&!event.altKey&&!event.ctrlKey&&!event.metaKey){event.preventDefault();surface.focus({preventScroll:true});}},{signal:abort.signal});
 // Escape on a button returns to the editor with the atom still selected.
 layer.addEventListener("keydown",event=>{if(event.key==="Escape"){event.preventDefault();surface.focus({preventScroll:true});}},{signal:abort.signal});
 surface.addEventListener("pointerleave",event=>{
  // Moving from the atom onto its button keeps the hover.
  if(event.relatedTarget instanceof win.Node&&layer.contains(event.relatedTarget))return;
  if(hovered!==undefined){hovered=undefined;refresh();}
 },{signal:abort.signal});
 win.addEventListener("resize",()=>refresh(),{signal:abort.signal});
 d.addEventListener("scroll",()=>refresh(),{capture:true,passive:true,signal:abort.signal});
 surface.addEventListener("load",()=>refresh(),{capture:true,signal:abort.signal});
 refresh();
 return {refresh,dispose(){if(disposed)return;disposed=true;abort.abort();layer.remove();}};
}
