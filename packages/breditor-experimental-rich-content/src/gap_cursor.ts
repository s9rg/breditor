/**
 * Gap cursor helpers (docs/RICH_GAP_CURSOR.md). A gap is a position between two direct children of a flow parent
 * where a paragraph fits but no caret exists: beside an atom, or in a flow with no visible stop. Rust owns the
 * selection kind and decides every admission; these helpers only read the presentation model and the rendered DOM
 * to name a gap, propose one under the pointer and paint its caret bar. They never mutate the document.
 */
import type {FlowPosition} from "./commands.js";
import {isHiddenTable} from "./flow_controls.js";
import {id,property,type ElementNode,type RichPresentationModel} from "./model.js";
import {createRichStyleElement} from "./style_element.js";
/** A block id as a quoted attribute-selector value (CSS.escape where the DOM has it). */
const blockSelector=(block:string):string=>globalThis.CSS?.escape?.(block)??block.replace(/["\\]/g,"\\$&");
import {richFlowAtomTypes} from "./type_around.js";

export type RichGapParent=FlowPosition["parent"];
/** The TypeScript form of `RichSelectionKind::Gap`: `before` is the visible sibling after the gap, null at the end. */
export interface RichGapSelection {readonly kind:"gap";readonly parent:RichGapParent;readonly before:string|null}
/** What sits on one side of a gap. */
export type RichGapSide="atom"|"hidden"|"edge"|"other";

export function isGapSelection(value:unknown):value is RichGapSelection {
 const v=value as {kind?:unknown;parent?:unknown;before?:unknown}|null|undefined;
 return v?.kind==="gap"&&typeof v.parent==="object"&&v.parent!==null&&(v.before===null||typeof v.before==="string");
}

const flowParentTypes:Readonly<Record<string,Exclude<RichGapParent["kind"],"document"|"cell">>>={"breditor/list-item":"listItem","breditor/blockquote":"blockquote","breditor/task-item":"taskItem","breditor/details":"details","breditor/html-block":"htmlBlock","breditor/note":"note","breditor/template-slot":"templateSlot"};

/** The flow parent holding `node`, or null when it is not a flow child (a caption, a table row, a list). */
export function gapParentOf(model:RichPresentationModel,node:ElementNode):RichGapParent|null {
 const parent=model.parents.get(id(node));if(!parent)return null;
 if(parent===model.root||parent.type==="breditor/document")return {kind:"document"};
 if(parent.type==="breditor/table-cell"){
  const row=model.parents.get(id(parent)),table=row?model.parents.get(id(row)):undefined;if(!row||!table)return null;
  return {kind:"cell",cell:{table:String(property(table,"table-id")),row:String(property(row,"row-id")),column:String(property(parent,"column-id"))}};
 }
 const kind=flowParentTypes[parent.type];return kind?{kind,block:id(parent)}:null;
}

/** The element a gap parent names, or null when it is gone. */
export function gapParentNode(model:RichPresentationModel,parent:RichGapParent):ElementNode|null {
 if(parent.kind==="document")return model.root;
 if(parent.kind==="cell"){
  for(const node of model.nodes.values()){
   if(node.type!=="breditor/table-cell"||String(property(node,"column-id"))!==parent.cell.column)continue;
   const row=model.parents.get(id(node)),table=row?model.parents.get(id(row)):undefined;
   if(row&&table&&String(property(row,"row-id"))===parent.cell.row&&String(property(table,"table-id"))===parent.cell.table)return node;
  }
  return null;
 }
 const node=model.nodes.get(parent.block);return node&&flowParentTypes[node.type]===parent.kind?node:null;
}

/** The parent's element children. A section's summary and an item's leading text are text stops, so (as in Rust)
 * no gap sits beside them. */
function flowChildren(parent:ElementNode):ElementNode[] {
 return parent.children.filter((child):child is ElementNode=>child.kind==="element");
}
function side(model:RichPresentationModel,node:ElementNode|null):RichGapSide {
 if(!node)return "edge";
 if(isHiddenTable(model,id(node)))return "hidden";
 return richFlowAtomTypes.includes(node.type)?"atom":"other";
}

/** The visible neighbours of a gap, or null when its parent or its `before` anchor is gone. */
export function gapNeighbours(model:RichPresentationModel,gap:Pick<RichGapSelection,"parent"|"before">):{readonly prev:ElementNode|null;readonly next:ElementNode|null;readonly parent:ElementNode}|null {
 const parent=gapParentNode(model,gap.parent);if(!parent)return null;
 const children=flowChildren(parent),index=gap.before===null?children.length:children.findIndex(child=>id(child)===gap.before);
 if(index<0)return null;
 return {prev:children[index-1]??null,next:children[index]??null,parent};
}

/**
 * The TypeScript mirror of Rust's gap rule, used only to propose a gap under the pointer: each side is an atom, a
 * hidden table or the parent's edge, and at least one is an atom, unless the parent has no visible stop at all.
 * Rust still admits or refuses the proposal (including the insertion grammar, such as a list item's leading text).
 */
export function isGapCandidate(model:RichPresentationModel,gap:Pick<RichGapSelection,"parent"|"before">):boolean {
 const found=gapNeighbours(model,gap);if(!found)return false;
 const before=side(model,found.prev),after=side(model,found.next);
 if(before==="other"||after==="other")return false;
 if(before==="atom"||after==="atom")return true;
 return flowChildren(found.parent).every(child=>side(model,child)==="hidden");
}

type GapUi={text(key:"gapBetween"|"gapBefore"|"gapAfter"|"gapEmpty"|RichGapAtomNameKey,values?:Record<string,string>):string};
export type RichGapAtomNameKey="gapNameImage"|"gapNameTable"|"gapNameRule"|"gapNamePageBreak"|"gapNameTableOfContents"|"gapNameHtmlComment"|"gapNameEmbed"|"gapNameCustomBlock"|"gapNameHiddenTable";
const atomNames:Readonly<Record<string,RichGapAtomNameKey>>={"breditor/image":"gapNameImage","breditor/table":"gapNameTable","breditor/horizontal-rule":"gapNameRule","breditor/page-break":"gapNamePageBreak","breditor/table-of-contents":"gapNameTableOfContents","breditor/html-comment":"gapNameHtmlComment","breditor/embed":"gapNameEmbed","breditor/custom-block":"gapNameCustomBlock"};

/** "Between image and rule", "After table", "Before image" or, in a flow with no visible stop, "Empty place". */
export function gapAnnouncement(model:RichPresentationModel,gap:Pick<RichGapSelection,"parent"|"before">,ui:GapUi):string {
 const found=gapNeighbours(model,gap);
 const name=(node:ElementNode|null):string|null=>{
  if(!node)return null;if(isHiddenTable(model,id(node)))return ui.text("gapNameHiddenTable");
  const key=atomNames[node.type];return key?ui.text(key):null;
 };
 const before=name(found?.prev??null),after=name(found?.next??null);
 if(before&&after)return ui.text("gapBetween",{before,after});
 if(before)return ui.text("gapAfter",{atom:before});
 if(after)return ui.text("gapBefore",{atom:after});
 return ui.text("gapEmpty");
}

function rendered(surface:HTMLElement,block:string):HTMLElement|undefined {
 return surface.querySelector<HTMLElement>(`[data-rich-block="${blockSelector(block)}"]`)??undefined;
}
/** The rendered box a gap sits in: its neighbours' boxes, or the parent's when it has none. */
function gapGeometry(surface:HTMLElement,model:RichPresentationModel,gap:RichGapSelection):{top:number;left:number;right:number}|null {
 const found=gapNeighbours(model,gap);if(!found)return null;
 const prev=found.prev?rendered(surface,id(found.prev))?.getBoundingClientRect():undefined;
 const next=found.next?rendered(surface,id(found.next))?.getBoundingClientRect():undefined;
 const container=(found.parent===model.root?surface:rendered(surface,id(found.parent)))?.getBoundingClientRect();
 if(prev&&next)return {top:(prev.bottom+next.top)/2,left:Math.min(prev.left,next.left),right:Math.max(prev.right,next.right)};
 if(next)return {top:next.top-3,left:next.left,right:next.right};
 if(prev)return {top:prev.bottom+3,left:prev.left,right:prev.right};
 return container?{top:container.top+container.height/2,left:container.left,right:container.right}:null;
}

/**
 * Propose the gap under a pointer at (`x`, `y`), or null. Each rendered atom or hidden table offers the gap before
 * and after it; the one whose vertical band (between the neighbours' boxes, or 12px beyond a parent edge) holds the
 * point wins. Only a proposal: the controller asks Rust to select it.
 */
export function proposeGapAt(surface:HTMLElement,model:RichPresentationModel,x:number,y:number):RichGapSelection|null {
 const reach=12,first=new Map<string,HTMLElement>();let best:{gap:RichGapSelection;depth:number}|null=null;
 for(const element of surface.querySelectorAll<HTMLElement>("[data-rich-block]")){const block=element.dataset["richBlock"]??"";if(!first.has(block))first.set(block,element);}
 const box=(node:ElementNode|undefined)=>node?first.get(id(node))?.getBoundingClientRect():undefined;
 for(const [block,element] of first){
  const node=model.nodes.get(block);if(!node||side(model,node)==="other")continue;
  const parent=gapParentOf(model,node),parentNode=model.parents.get(block);if(!parent||!parentNode)continue;
  const own=element.getBoundingClientRect();if(x<own.left-reach||x>own.right+reach)continue;
  const siblings=flowChildren(parentNode),index=siblings.indexOf(node),prev=siblings[index-1],next=siblings[index+1];
  const depth=ancestry(model,node);
  for(const [before,low,high] of [
   [block,box(prev)?.bottom??own.top-reach,own.top],
   [next?id(next):null,own.bottom,box(next)?.top??own.bottom+reach],
  ] as const){
   if(y<Math.min(low,high)||y>Math.max(low,high))continue;
   const gap:RichGapSelection={kind:"gap",parent,before};
   // The innermost flow wins, so a gap inside a cell beats the document gap around its table.
   if(isGapCandidate(model,gap)&&(!best||depth>best.depth))best={gap,depth};
  }
 }
 return best?.gap??null;
}
function ancestry(model:RichPresentationModel,node:ElementNode):number {let depth=0;for(let at=model.parents.get(id(node));at&&at!==model.root;at=model.parents.get(id(at)))depth++;return depth;}

export const richGapCursorStyles=`[data-breditor-gap-layer]{position:relative;height:0;overflow:visible;pointer-events:none}`+
 // The provisional composition input (selection.ts) takes no room until an IME composes in it.
 `.breditor-rich-gap-input{height:0;margin:0;padding:0;overflow:hidden;caret-color:transparent}`+
 `.breditor-rich-gap-input[data-composing]{height:auto;overflow:visible;caret-color:auto}`+
 `.breditor-rich-gap-cursor{position:absolute;height:2px;background:currentColor;animation:breditor-gap-blink 1.06s steps(1) infinite}`+
 `.breditor-rich-gap-cursor[hidden]{display:none}`+
 `.breditor-rich-gap-cursor[data-preview]{animation:none}`+
 `@keyframes breditor-gap-blink{50%{opacity:0}}`+
 `@media (prefers-reduced-motion:reduce){.breditor-rich-gap-cursor{animation:none}}`+
 `@media print{[data-breditor-gap-layer]{display:none}}`;

/** `preview` paints the bar at a drop target instead of the selection (a drag over a gap); null ends the preview. */
export interface RichGapCursorPainter {paint(model:RichPresentationModel|null):void;preview(model:RichPresentationModel|null,gap:RichGapSelection|null):void;dispose():void}
/** An `aria-hidden` caret bar in a layer right after the surface, shown while the selection is a gap. */
export function mountRichGapCursor(surface:HTMLElement):RichGapCursorPainter {
 const d=surface.ownerDocument,layer=d.createElement("div"),bar=d.createElement("div");
 layer.dataset["breditorGapLayer"]="";bar.className="breditor-rich-gap-cursor";bar.setAttribute("aria-hidden","true");bar.hidden=true;
 layer.append(createRichStyleElement(d,richGapCursorStyles),bar);surface.after(layer);
 let previewing=false,last:RichPresentationModel|null=null;
 const draw=(model:RichPresentationModel|null,s:unknown):void=>{
   const geometry=model&&isGapSelection(s)?gapGeometry(surface,model,s):null;
   if(!geometry){bar.hidden=true;return;}
   const origin=layer.getBoundingClientRect();bar.hidden=false;
   bar.style.color=d.defaultView!.getComputedStyle(surface).color;
   bar.style.left=`${geometry.left-origin.left}px`;bar.style.width=`${Math.max(8,geometry.right-geometry.left)}px`;bar.style.top=`${geometry.top-origin.top-1}px`;
 };
 return {
  paint(model){last=model;if(!previewing)draw(model,model?.view.selection);},
  preview(model,gap){
   if(gap){previewing=true;bar.dataset["preview"]="";draw(model,gap);return;}
   if(!previewing)return;previewing=false;delete bar.dataset["preview"];draw(last,last?.view.selection);
  },
  dispose(){layer.remove();},
 };
}
