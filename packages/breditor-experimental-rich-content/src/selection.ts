// Stable logical selections bridge native ranges; DOM coordinates never become durable identity.
import type {RichPoint,RichSelection,RichDocumentSelection} from "./core.js";
import {sourceCell,type RichPresentationModel} from "./model.js";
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
function endpoint(surface:HTMLElement,value:RichPoint):[Node,number]|null {
 const block=[...surface.querySelectorAll<HTMLElement>(blockSelector)].find(node=>node.dataset["richText"]===value.block);
 if(!block)return null;
 let remaining=Number(value.offset);const walker=surface.ownerDocument.createTreeWalker(block,4);let node=walker.nextNode();
 while(node){const length=node.textContent?.length??0;if(remaining<=length)return outsideMention(block,node,remaining);remaining-=length;node=walker.nextNode();}
 return remaining===0?[block,0]:null;
}
/** A V4 mention chip or a rendered V6 inline formula is a non-editable island: carets rest beside it, never inside. */
function outsideMention(block:HTMLElement,node:Node,offset:number):[Node,number]{
 const chip=node.parentElement?.closest<HTMLElement>("[data-mention-id],[data-inline-math-rendered]");
 if(!chip||!block.contains(chip)||!chip.parentNode)return [node,offset];
 const before=node.ownerDocument!.createRange();before.setStart(chip,0);before.setEnd(node,offset);
 const index=Array.prototype.indexOf.call(chip.parentNode.childNodes,chip) as number;
 return [chip.parentNode,before.toString().length===0?index:index+1];
}
export function restoreNative(surface:HTMLElement,selection:RichSelection|null):void {
 const native=surface.ownerDocument.getSelection();if(!native)return;
 // A selected atom gets a native range around its element: Firefox and WebKit send no beforeinput or composition
 // for OS input (emoji panel, dictation, a soft keyboard, an IME) without one. The controllers own every such input.
 if(selection?.kind==="node"){
  const element=[...surface.querySelectorAll<HTMLElement>("[data-rich-block]")].find(candidate=>candidate.dataset["richBlock"]===selection.block);
  if(element?.parentNode){const range=surface.ownerDocument.createRange();range.selectNode(element);native.removeAllRanges();native.addRange(range);return;}
 }
 if(selection?.kind!=="text"){native.removeAllRanges();return;}
 const anchor=endpoint(surface,selection.anchor),focus=endpoint(surface,selection.focus);
 if(anchor&&focus)native.setBaseAndExtent(anchor[0],anchor[1],focus[0],focus[1]);
}
/** Whole-root DOM selection is presentation only, not synthetic native text coordinates. */
export function restoreDocumentNative(surface:HTMLElement,selection:RichDocumentSelection|null):void {
 if(selection?.kind!=="document"){restoreNative(surface,selection);return;}
 const native=surface.ownerDocument.getSelection();if(!native)return;
 const range=surface.ownerDocument.createRange();range.selectNodeContents(surface);native.removeAllRanges();native.addRange(range);
}
/** Recognize an explicit native root range; never infer Select All from first/last text offsets. */
export function nativeSelectsDocument(surface:HTMLElement):boolean {
 const native=surface.ownerDocument.getSelection();if(!native||native.rangeCount!==1||native.isCollapsed)return false;
 const range=native.getRangeAt(0);return range.startContainer===surface&&range.startOffset===0&&range.endContainer===surface&&range.endOffset===surface.childNodes.length;
}
