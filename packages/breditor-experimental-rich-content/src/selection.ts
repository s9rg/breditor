// Stable logical selections bridge native ranges; DOM coordinates never become durable identity.
import type {RichCommand,RichPoint,RichSelection,RichDocumentSelection} from "./core.js";
import {id,sourceCell,type ElementNode,type RichPresentationModel,type TextNode} from "./model.js";
import {gapNeighbours} from "./gap_cursor.js";
import {crossReferenceUnits} from "./cross_references.js";
import {groupMergeFieldRuns} from "./templates.js";
const blockSelector="[data-rich-text]";
function containing(node:Node):HTMLElement|null {
 return (node.nodeType===1?node as Element:node.parentElement)?.closest<HTMLElement>(blockSelector)??null;
}
function point(surface:HTMLElement,node:Node,offset:number,side:"start"|"end"):RichPoint|null {
 const block=containing(node);
 if(block&&surface.contains(block)){
  const range=surface.ownerDocument.createRange();range.setStart(block,0);range.setEnd(node,offset);
  return {block:block.dataset["richText"]??"",offset:String(range.toString().length),affinity:"after"};
 }
 if(!surface.contains(node)&&node!==surface)return null;
 const children=node.childNodes;
 const child=side==="start"?children[offset]:children[offset-1];
 let nearest:HTMLElement|null=null;
 if(child){nearest=containing(child);if(!nearest&&child.nodeType===1){const matches=(child as Element).querySelectorAll<HTMLElement>(blockSelector);nearest=side==="start"?matches[0]??null:matches[matches.length-1]??null;}}
 if(!nearest){const matches=surface.querySelectorAll<HTMLElement>(blockSelector);nearest=side==="start"?matches[0]??null:matches[matches.length-1]??null;}
 return nearest?{block:nearest.dataset["richText"]??"",offset:String(side==="start"?0:nearest.textContent?.length??0),affinity:"after"}:null;
}
export function readNative(surface:HTMLElement,value:RichPresentationModel,rangeEditing:"original"|"general-v1"=value.view.format==="breditor/rich-document-view"?"general-v1":value.view.rangeEditing??"original"):RichSelection|null {
 const native=surface.ownerDocument.getSelection();
 if(!native?.anchorNode||!native.focusNode)return null;
 // A caret in the gap cursor's provisional input is the gap itself, never a text position.
 if(inGapInput(native.anchorNode)||inGapInput(native.focusNode))return null;
 let anchor=point(surface,native.anchorNode,native.anchorOffset,"start"),focus=native.isCollapsed&&anchor?{...anchor}:point(surface,native.focusNode,native.focusOffset,"end");
 if(!anchor||!focus)return null;
 const prior=value.view.selection;
 if(prior?.kind==="text"){
  if(anchor.block===prior.anchor.block&&anchor.offset===prior.anchor.offset)anchor={...anchor,affinity:prior.anchor.affinity};
  if(focus.block===prior.focus.block&&focus.offset===prior.focus.offset)focus={...focus,affinity:prior.focus.affinity};
 }
 const a=sourceCell(value,anchor.block),f=sourceCell(value,focus.block);
 // Original input treats cross-cell browser ranges as a grid. Explicit general
 // mode retains their partial text endpoints; cell-picker grid selection is separate.
 if(rangeEditing==="original"&&a&&f&&a.table===f.table&&(a.row!==f.row||a.column!==f.column))return {kind:"grid",anchor:a,focus:f};
 return {kind:"text",anchor,focus};
}
export function readTarget(surface:HTMLElement,range:StaticRange):Extract<RichSelection,{kind:"text"}>|null {
 const anchor=point(surface,range.startContainer,range.startOffset,"start"),focus=range.startContainer===range.endContainer&&range.startOffset===range.endOffset&&anchor?{...anchor}:point(surface,range.endContainer,range.endOffset,"end");
 return anchor&&focus?{kind:"text",anchor,focus}:null;
}
/** A browser target at the current caret is typing, not range replacement.
 * Compare coordinates only: the logical caret retains its native affinity/pending styles.
 */
export function isCurrentCaretTarget(selection:RichSelection|null,target:Extract<RichSelection,{kind:"text"}>):boolean {
 return selection?.kind==="text"&&selection.anchor.block===selection.focus.block&&selection.anchor.offset===selection.focus.offset&&target.anchor.block===target.focus.block&&target.anchor.offset===target.focus.offset&&target.focus.block===selection.focus.block&&target.focus.offset===selection.focus.offset;
}
/** The first rendered text block with this id (`tag` narrows the element). The selector stops there, where
 * collecting every block first costs a walk of the whole surface. */
export function renderedTextBlock(root:ParentNode,block:string,tag=""):HTMLElement|null {
 const quoted=globalThis.CSS?.escape?.(block)??block.replace(/["\\]/g,"\\$&");
 return root.querySelector<HTMLElement>(`${tag}[data-rich-text="${quoted}"]`);
}
function endpoint(surface:HTMLElement,value:RichPoint):[Node,number]|null {
 const block=renderedTextBlock(surface,value.block);
 if(!block)return null;
 let remaining=Number(value.offset);const walker=surface.ownerDocument.createTreeWalker(block,4);let node=walker.nextNode();
 while(node){const length=node.textContent?.length??0;if(remaining<=length)return outsideInlineIsland(block,node,remaining);remaining-=length;node=walker.nextNode();}
 return remaining===0?[block,0]:null;
}
/** A mention, merge field, or rendered formula is a non-editable island: carets rest beside it, never inside. */
function outsideInlineIsland(block:HTMLElement,node:Node,offset:number):[Node,number]{
 const chip=node.parentElement?.closest<HTMLElement>("[data-mention-id],[data-rich-merge-field],[data-inline-math-rendered],[data-rich-xref]");
 if(!chip||!block.contains(chip)||!chip.parentNode)return [node,offset];
 const before=node.ownerDocument!.createRange();before.setStart(chip,0);before.setEnd(node,offset);
 const index=Array.prototype.indexOf.call(chip.parentNode.childNodes,chip) as number;
 return [chip.parentNode,before.toString().length===0?index:index+1];
}
type FieldSpan={width:number;atomic:boolean};
function fieldShiftCommand(surface:HTMLElement,value:RichPresentationModel,key:string,spans:(runs:TextNode[])=>FieldSpan[]):Extract<RichCommand,{kind:"setSelection"}>|null {
 const selection=value.view.selection;
 if((key!=="ArrowLeft"&&key!=="ArrowRight")||selection?.kind!=="text")return null;
 const {focus}=selection,block=value.nodes.get(focus.block);
 const native=surface.ownerDocument.getSelection()?.focusNode;
 const text=native&&containing(native);
 if(!block||text?.dataset["richText"]!==focus.block)return null;
 const rtl=surface.ownerDocument.defaultView?.getComputedStyle(text).direction==="rtl";
 const forward=key===(rtl?"ArrowLeft":"ArrowRight"),position=Number(focus.offset);
 let offset=0;
 for(const {width,atomic} of spans(block.children.filter((node):node is TextNode=>node.kind==="text"))){
  const end=offset+width;
  if(atomic&&position===(forward?offset:end)){
   return {kind:"setSelection",selection:{...selection,focus:{...focus,offset:String(forward?end:offset),affinity:forward?"before":"after"}}};
  }
  offset=end;
 }
 return null;
}
/** Extending from a field boundary includes exactly that field before native navigation can skip it. */
export function mergeFieldShiftCommand(surface:HTMLElement,value:RichPresentationModel,key:string):Extract<RichCommand,{kind:"setSelection"}>|null {
 return fieldShiftCommand(surface,value,key,runs=>groupMergeFieldRuns(runs).map(unit=>unit.kind==="run"
  ?{width:unit.run.text.length,atomic:false}:{width:unit.field.label.length,atomic:true}));
}
/** A cross-reference extends by its stored width even while showing a longer live label. */
export function crossReferenceShiftCommand(surface:HTMLElement,value:RichPresentationModel,key:string):Extract<RichCommand,{kind:"setSelection"}>|null {
 return fieldShiftCommand(surface,value,key,runs=>crossReferenceUnits(runs).map(unit=>unit.kind==="run"
  ?{width:unit.run.text.length,atomic:false}:{width:unit.reference.cached.length,atomic:true}));
}
export function restoreNative(surface:HTMLElement,selection:RichSelection|null,model?:RichPresentationModel):void {
 const native=surface.ownerDocument.getSelection();if(!native)return;
 // A selected atom gets a native range around its element: Firefox and WebKit send no beforeinput or composition
 // for OS input (emoji panel, dictation, a soft keyboard, an IME) without one. The controllers own every such input.
 // The iOS keyboard reads the text before the range when it is set and would join a new word to the block above
 // ("Images" and "hell" became "Imageshell"), so there the range starts in an empty provisional paragraph.
 if(selection?.kind==="node"){
  surface.querySelector(`[${gapInputAttribute}]`)?.remove();
  const element=[...surface.querySelectorAll<HTMLElement>("[data-rich-block]")].find(candidate=>candidate.dataset["richBlock"]===selection.block);
  if(element?.parentNode){const range=surface.ownerDocument.createRange();range.selectNode(element);if(iosKeyboard(surface)){const input=provisionalInput(input=>element.before(input),surface.ownerDocument);input.dataset["atom"]="";range.setStart(input,0);}native.removeAllRanges();native.addRange(range);return;}
 }
 surface.querySelector(`[${gapInputAttribute}]`)?.remove();
 if(selection?.kind==="gap"&&model&&placeGapInput(surface,selection,native,model))return;
 if(selection?.kind!=="text"){native.removeAllRanges();return;}
 const anchor=endpoint(surface,selection.anchor),caret=selection.anchor.block===selection.focus.block&&selection.anchor.offset===selection.focus.offset;
 const focus=caret?anchor:endpoint(surface,selection.focus);
 if(!anchor||!focus)return;
 // Placing a selection forces layout. Keep a native range that already has these exact endpoints.
 if(native.rangeCount===1&&native.anchorNode===anchor[0]&&native.anchorOffset===anchor[1]&&native.focusNode===focus[0]&&native.focusOffset===focus[1])return;
 native.setBaseAndExtent(anchor[0],anchor[1],focus[0],focus[1]);
}
/** The gap cursor's provisional input: a presentation-only, zero-height paragraph at the gap. */
export const gapInputAttribute="data-breditor-gap-input";
/** A provisional input takes no room until an IME composes in it; one before a selected atom also moves nothing. */
export const provisionalInputStyles=`.breditor-rich-gap-input{height:0;margin:0;padding:0;overflow:hidden;caret-color:transparent}`+
 `.breditor-rich-gap-input[data-atom]{position:absolute}`+
 `.breditor-rich-gap-input[data-composing]{position:static;height:auto;overflow:visible;caret-color:auto}`;
function inGapInput(node:Node):boolean {
 return !!(node.nodeType===1?node as Element:node.parentElement)?.closest(`[${gapInputAttribute}]`);
}
/**
 * A gap has no text, but an IME, dictation or a soft keyboard needs a native caret to compose into. Put one in a
 * provisional paragraph at the gap: render removes it (it is not in the model), the controllers read only the
 * committed composition text from it, and a cancelled composition leaves nothing behind.
 */
function placeGapInput(surface:HTMLElement,gap:Extract<RichSelection,{kind:"gap"}>,native:Selection,model:RichPresentationModel):boolean {
 const d=surface.ownerDocument;surface.querySelector(`[${gapInputAttribute}]`)?.remove();
 const found=gapNeighbours(model,gap);if(!found)return false;
 const element=(node:ElementNode|null)=>node?[...surface.querySelectorAll<HTMLElement>("[data-rich-block]")].find(e=>e.dataset["richBlock"]===id(node))??null:null;
 const next=element(found.next),prev=next?null:element(found.prev);
 if(!next&&!prev)return false;
 const range=d.createRange();range.setStart(provisionalInput(input=>next?next.before(input):prev!.after(input),d),0);range.collapse(true);native.removeAllRanges();native.addRange(range);return true;
}
function provisionalInput(insert:(input:HTMLElement)=>void,d:Document):HTMLElement {
 const input=d.createElement("p");input.setAttribute(gapInputAttribute,"");input.className="breditor-rich-gap-input";input.append(d.createElement("br"));insert(input);return input;
}
/** iOS and iPadOS WebKit; iPadOS reports itself as a Mac. */
function iosKeyboard(surface:HTMLElement):boolean {
 const navigator=surface.ownerDocument.defaultView?.navigator;
 return !!navigator&&(/^iP(?:hone|ad|od)/.test(navigator.platform)||navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);
}
/**
 * Whether a printable key over a selected atom, gap or whole document is left to the `beforeinput` that follows.
 * The iOS keyboard never learns of a letter whose keydown is cancelled, so a suggestion tapped for that word replaced
 * only the later letters ("Hello" became "Hellipsis"). iOS WebKit always sends `beforeinput` while a native range is
 * inside the surface; other engines may not, so they keep the keydown path.
 */
export function leavesKeyToKeyboard(surface:HTMLElement,event:KeyboardEvent):boolean {
 if(event.metaKey||event.ctrlKey||event.altKey||[...event.key].length!==1||!iosKeyboard(surface))return false;
 const anchor=surface.ownerDocument.getSelection()?.anchorNode;
 return !!anchor&&surface.contains(anchor);
}
/** Whole-root DOM selection is presentation only, not synthetic native text coordinates. */
export function restoreDocumentNative(surface:HTMLElement,selection:RichDocumentSelection|null,model?:RichPresentationModel):void {
 if(selection?.kind!=="document"){restoreNative(surface,selection,model);return;}
 const native=surface.ownerDocument.getSelection();if(!native)return;
 const range=surface.ownerDocument.createRange();range.selectNodeContents(surface);native.removeAllRanges();native.addRange(range);
}
/** Recognize an explicit native root range; never infer Select All from first/last text offsets. */
export function nativeSelectsDocument(surface:HTMLElement):boolean {
 const native=surface.ownerDocument.getSelection();if(!native||native.rangeCount!==1||native.isCollapsed)return false;
 const range=native.getRangeAt(0);return range.startContainer===surface&&range.startOffset===0&&range.endContainer===surface&&range.endOffset===surface.childNodes.length;
}
