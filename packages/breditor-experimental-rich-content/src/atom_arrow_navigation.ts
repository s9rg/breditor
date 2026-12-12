// Plain arrow keys around atom blocks (docs/RICH_FLOW_NAVIGATION.md, "Arrow keys and atoms").
// Images, horizontal rules and page breaks are contenteditable=false, so native caret movement
// skips them (or, for images, drops into the caption), and a logical node selection has no DOM
// range for the browser to move. These keys are therefore routed to native `navigateFlow`:
// - a selected atom (image, visible table, rule or page break) leaves to the previous/next stop;
//   at a document or domain edge the selection is kept (Enter/Shift+Enter add a paragraph);
// - a collapsed caret at the edge of a text block whose adjacent flow stop is an image, rule or
//   page break selects that atom. Rust plans the destination; this module only decides which keys
//   to route.
// Tables are containers for the caret: from adjacent text the key enters the first/last cell text
// (native movement skips or mis-enters them in some engines). Up/Down keep the caret's column: Down
// enters the first row's cell under the caret's horizontal position (Up, the last row's), measured
// before the native move. Only the x coordinate is used, which a soft-wrap point does not disturb;
// without layout (or a usable caret rectangle) the first/last cell is entered. From the first/last cell text of a
// table, the key enters an adjacent table or moves to the stop beyond the table; with no stop
// beyond the table it selects the whole table so Enter/Shift+Enter can add a paragraph after/before it.
// Other cell, caption and text-to-text movement stays native.
//
// Left/Right follow the text block's computed direction: in a right-to-left block ArrowLeft moves
// forward (logically after). Up/Down are never measured: a collapsed DOM range at a soft-wrap point
// reports the wrong line in every engine. Instead a vertical plan carries a `probe`; the caller lets
// the native move run and applies the commands only if the caret left the text block or did not
// move (`crossedBlock`). Movement between wrapped lines of one block therefore stays native.
import type {RichCommand} from "./core.js";
import {id,isText,property,text,type ElementNode,type RichPresentationModel} from "./model.js";

type Key="ArrowUp"|"ArrowDown"|"ArrowLeft"|"ArrowRight";
const FLOW_ATOMS=["breditor/image","breditor/table","breditor/horizontal-rule","breditor/page-break","breditor/table-of-contents","breditor/html-comment","breditor/embed","breditor/custom-block"];
/** Atoms selected from adjacent text. Tables are entered natively, cell by cell, instead. */
const CARET_ATOMS=["breditor/image","breditor/horizontal-rule","breditor/page-break","breditor/table-of-contents","breditor/html-comment","breditor/embed","breditor/custom-block"];
const CONTAINERS=["breditor/bullet-list","breditor/ordered-list","breditor/list-item","breditor/blockquote","breditor/task-list","breditor/task-item","breditor/details","breditor/html-block"];
const visible=(node:ElementNode):readonly ElementNode[]=>{
 const children=node.children.filter((child):child is ElementNode=>child.kind==="element");
 return node.type==="breditor/details"&&property(node,"details-open")!==true?children.slice(0,1):children;
};
/** The first/last stop inside `node` (transparent containers are descended), or the node itself. */
function edge(node:ElementNode,forward:boolean):ElementNode|undefined{
 let current:ElementNode|undefined=node;
 while(current&&CONTAINERS.includes(current.type)){const children=visible(current);current=forward?children[0]:children[children.length-1];}
 return current;
}
/** The adjacent flow stop of a text block in its editing domain, mirroring Rust's sibling/ancestor walk. */
export function adjacentFlowStop(model:RichPresentationModel,block:string,forward:boolean):ElementNode|undefined{
 let current=model.nodes.get(block);
 while(current){
  const parent=model.parents.get(id(current));
  if(!parent||["breditor/table-cell","breditor/image","breditor/table"].includes(parent.type))return undefined;
  const siblings=visible(parent),index=siblings.indexOf(current),next=siblings[index+(forward?1:-1)];
  if(next)return edge(next,forward);
  if(parent===model.root)return undefined;
  current=parent;
 }
 return undefined;
}
const caretAt=(block:string,offset:number,affinity:"before"|"after"):RichCommand=>{const point={block,offset:String(offset),affinity};return {kind:"setSelection",selection:{kind:"text",anchor:point,focus:{...point}}};};
const textElements=(root:Element):HTMLElement[]=>[...root.querySelectorAll<HTMLElement>("[data-rich-text]")];
function tableElement(surface:HTMLElement,block:string):HTMLTableElement|undefined{
 return [...surface.querySelectorAll<HTMLTableElement>("table[data-rich-table]")].find(element=>element.dataset["richBlock"]===block);
}
/** Text blocks of a table's own cells in DOM (visual) order; merged-away cells are not rendered. */
function cellTexts(table:HTMLTableElement):HTMLElement[]{
 return textElements(table).filter(element=>{const cell=element.closest("td,th");return !!cell&&cell.closest("table")===table;});
}
/** Leaving a table's first/last cell text where no stop exists beyond the table selects the table. */
function tableExit(surface:HTMLElement,model:RichPresentationModel,element:HTMLElement,vertical:boolean,forward:boolean,offset:number,length:number,mixed=false):RichCommand[]|null{
 const cell=element.closest<HTMLTableCellElement>("td,th"),table=cell?.closest<HTMLTableElement>("table[data-rich-table]");
 if(!cell||!table||!surface.contains(table))return null;
 const block=table.dataset["richBlock"],texts=cellTexts(table),own=textElements(cell).filter(candidate=>candidate.closest("td,th")===cell);
 const rows=table.rows;
 if(!block||!rows?.length||!model.nodes.has(block))return null;
 const leaving=vertical
  ?forward?cell.parentElement===rows[rows.length-1]&&own.at(-1)===element&&!table.caption:cell.parentElement===rows[0]&&own[0]===element
  :forward?element===texts.at(-1)&&(mixed||offset===length)&&!table.caption:element===texts[0]&&(mixed||offset===0);
 if(!leaving)return null;
 const next=adjacentFlowStop(model,block,forward);
 if(!next)return [{kind:"setSelection",selection:{kind:"node",block}}];
 if(next.type==="breditor/table")return enterTable(surface,model,next,forward);
 // Text or another atom: Rust plans the stop beyond the whole table.
 return [{kind:"setSelection",selection:{kind:"node",block}},{kind:"navigateFlow",data:{movement:forward?"after":"before"}}];
}
/** The cell of a table's first (forward) or last row whose horizontal span holds `x`, else the nearest one. */
function cellInColumn(table:HTMLTableElement,forward:boolean,x:number):HTMLTableCellElement|undefined{
 const rows=table.rows,row=rows[forward?0:rows.length-1];if(!row)return undefined;
 const band=row.getBoundingClientRect(),middle=band.top+band.height/2;
 // A cell merged across rows belongs to the first row that renders it, so match by the row's band.
 const cells=[...table.querySelectorAll<HTMLTableCellElement>("td,th")].filter(cell=>{if(cell.closest("table")!==table)return false;const r=cell.getBoundingClientRect();return r.width>0&&r.top<=middle&&r.bottom>=middle;});
 let best:HTMLTableCellElement|undefined,distance=Infinity;
 for(const cell of cells){const r=cell.getBoundingClientRect(),d=x<r.left?r.left-x:x>r.right?x-r.right:0;if(d<distance){best=cell;distance=d;}}
 return best;
}
/** Enter a visible table at its first (forward) or last cell text; a hidden table keeps native movement.
 * With a measured caret `x`, a vertical entry uses the cell of the entered row under that column. */
function enterTable(surface:HTMLElement,model:RichPresentationModel,target:ElementNode,forward:boolean,x?:number):RichCommand[]|null{
 const table=tableElement(surface,id(target)),texts=table?cellTexts(table):[];
 const column=table&&x!==undefined?cellInColumn(table,forward,x):undefined,own=column?texts.filter(element=>element.closest("td,th")===column):[];
 const entry=(forward?own[0]:own.at(-1))??(forward?texts[0]:texts.at(-1)),entryNode=entry?model.nodes.get(entry.dataset["richText"]??""):undefined;
 return entry&&entryNode?[caretAt(id(entryNode),forward?0:text(entryNode).length,forward?"after":"before")]:null;
}
/** Whether `element` lays out right to left (block layout direction or an inherited `dir`). */
const strongRtl=/[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]|\ud802[\udc00-\udfff]|\ud803[\udc00-\udfff]|\ud83a[\udc00-\udfff]/u;
const strongLtr=/[A-Za-z\u00c0-\u02af\u0370-\u058f\u0900-\u1fff\u2c00-\u2dff\u3040-\ud7ff\uf900-\ufaff]/u;
/** Does the text hold strong characters of both directions (so its visual and logical edges can differ)? */
export function isMixedDirection(value:string):boolean{return strongRtl.test(value)&&strongLtr.test(value);}
/**
 * Whether the editor edits general ranges. A shared view reports `rangeEditing`; a local view does not (the local
 * controller knows its own mode and passes it explicitly).
 */
const generalRanges=(model:RichPresentationModel):boolean=>(model.view as {rangeEditing?:string}).rangeEditing==="general-v1";
export function isRightToLeft(element:Element):boolean{
 return element.ownerDocument.defaultView?.getComputedStyle(element).direction==="rtl";
}
/** DOM caret before a vertical key; `crossedBlock` compares the caret after the native move. */
export interface VerticalProbe{readonly element:HTMLElement;readonly node:Node|null;readonly offset:number;
 /** The caret's horizontal position before the move, when layout reports one. */
 readonly x?:number}
/** Routed commands for one key. A `probe` means: apply only if the native vertical move crossed the block. */
export interface AtomArrowPlan{readonly commands:readonly RichCommand[];readonly probe:VerticalProbe|null;
 /** Replaces `crossedBlock` as the after-the-native-move check, when present. */
 readonly settled?:()=>boolean}
/** The after-the-native-move check of a deferred plan: its own `settled`, else `crossedBlock`. */
export function shouldApplyDeferred(plan:AtomArrowPlan):boolean{return plan.settled?plan.settled():crossedBlock(plan.probe!);}
/** After the native default of a vertical key: did the caret leave the text block, or not move? */
export function crossedBlock(probe:VerticalProbe):boolean{
 const selection=probe.element.ownerDocument.getSelection();
 if(!selection||selection.rangeCount===0||!selection.focusNode)return true;
 if(!probe.element.contains(selection.focusNode))return true;
 return selection.focusNode===probe.node&&selection.focusOffset===probe.offset;
}
/** The current DOM caret as a probe for `element`. */
export function probeVerticalMove(element:HTMLElement):VerticalProbe{
 const selection=element.ownerDocument.getSelection(),x=caretX(element,selection);
 return {element,node:selection?.focusNode??null,offset:selection?.focusOffset??0,...(x===undefined?{}:{x})};
}
/** The collapsed caret's x inside `element`; an empty block (no caret rectangle) uses its start edge. */
function caretX(element:HTMLElement,selection:Selection|null):number|undefined{
 if(selection&&selection.rangeCount>0&&selection.focusNode&&element.contains(selection.focusNode)){
  const range=selection.getRangeAt(0).cloneRange();range.collapse(false);
  const rect=typeof range.getClientRects==="function"?range.getClientRects()[0]:undefined;
  if(rect&&(rect.height>0||rect.width>0))return rect.left;
 }
 const box=element.getBoundingClientRect();if(box.width===0&&box.height===0)return undefined;
 return isRightToLeft(element)?box.right:box.left;
}
const blockElement=(surface:HTMLElement,block:string):HTMLElement|undefined=>[...surface.querySelectorAll<HTMLElement>("[data-rich-block]")].find(candidate=>candidate.dataset["richBlock"]===block);
/**
 * The plan for one unmodified arrow key next to/on an atom, or `null` to keep native movement.
 * Horizontal keys are resolved now (by offset and direction); vertical keys from a caret carry a probe.
 */
export function atomArrowPlan(surface:HTMLElement,model:RichPresentationModel,key:Key):AtomArrowPlan|null{
 const s=model.view.selection,vertical=key==="ArrowUp"||key==="ArrowDown";
 const logicalForward=(element:Element|undefined):boolean=>vertical?key==="ArrowDown":(key==="ArrowRight")!==(element?isRightToLeft(element):false);
 if(s?.kind==="node"){
  const node=model.nodes.get(s.block);if(!node||!FLOW_ATOMS.includes(node.type))return null;
  return {commands:[{kind:"navigateFlow",data:{movement:logicalForward(blockElement(surface,s.block)??surface)?"after":"before"}}],probe:null};
 }
 if(s?.kind!=="text"||s.anchor.block!==s.focus.block||s.anchor.offset!==s.focus.offset)return null;
 const node=model.nodes.get(s.focus.block);if(!node||!isText(node))return null;
 const element=textElements(surface).find(candidate=>candidate.dataset["richText"]===id(node));if(!element)return null;
 const forward=logicalForward(element),offset=Number(s.focus.offset),length=text(node).length,edgeOffset=forward?length:0;
 // In a block mixing both directions the logical edge is not the visual edge, so a horizontal key is deferred like a
 // vertical one: the native visual move runs, and the key is routed only if the caret stayed put or left the block.
 const mixed=!vertical&&isMixedDirection(text(node));
 if(!vertical&&!mixed&&offset!==edgeOffset)return null;
 const probe=vertical||mixed?probeVerticalMove(element):null;
 const exit=tableExit(surface,model,element,vertical,forward,offset,length,mixed);if(exit)return {commands:exit,probe};
 const target=adjacentFlowStop(model,id(node),forward);if(!target)return null;
 if(target.type==="breditor/table"){const commands=enterTable(surface,model,target,forward,vertical?probe?.x:undefined);return commands?{commands,probe}:null;}
 if(!CARET_ATOMS.includes(target.type))return null;
 const commands:RichCommand[]=[];
 if(offset!==edgeOffset)commands.push(caretAt(id(node),edgeOffset,forward?"before":"after"));
 commands.push({kind:"navigateFlow",data:{movement:forward?"after":"before"}});
 return {commands,probe};
}
/** The status announcement for a selected flow atom, or `null` for any other selection. */
export function selectedAtomAnnouncement(model:RichPresentationModel,ui:{text(key:"atomSelectedImage"|"atomSelectedImageAlt"|"atomSelectedRule"|"atomSelectedPageBreak"|"atomSelectedTableOfContents"|"atomSelectedHtmlComment"|"atomSelectedEmbed"|"atomSelectedCustomBlock"|"atomSelectedTable",values?:Readonly<Record<string,string>>):string}):string|null{
 const s=model.view.selection,node=s?.kind==="node"?model.nodes.get(s.block):undefined;
 switch(node?.type){
  case "breditor/image":{const alt=property(node,"alt-text");return typeof alt==="string"&&alt!==""&&property(node,"decorative")!==true?ui.text("atomSelectedImageAlt",{alt}):ui.text("atomSelectedImage");}
  case "breditor/horizontal-rule":return ui.text("atomSelectedRule");
  case "breditor/page-break":return ui.text("atomSelectedPageBreak");
  case "breditor/table-of-contents":return ui.text("atomSelectedTableOfContents");
  case "breditor/html-comment":return ui.text("atomSelectedHtmlComment");
  case "breditor/embed":return ui.text("atomSelectedEmbed");
  case "breditor/custom-block":return ui.text("atomSelectedCustomBlock");
  case "breditor/table":return ui.text("atomSelectedTable");
  default:return null;
 }
}
/** A vertical probe for the current collapsed text caret's block, or `null` for any other selection. */
export function caretProbe(surface:HTMLElement,model:RichPresentationModel):VerticalProbe|null{
 const s=model.view.selection;
 if(s?.kind!=="text"||s.anchor.block!==s.focus.block||s.anchor.offset!==s.focus.offset)return null;
 const element=textElements(surface).find(candidate=>candidate.dataset["richText"]===s.focus.block);
 return element?probeVerticalMove(element):null;
}
/**
 * Home/End/PageUp/PageDown on a selected atom, and Shift+Left/Right from a text edge across an adjacent
 * image, rule or page break, or `null` to keep native handling:
 * - a selected image, table, rule or page break has no DOM caret, so these keys would do nothing; Home and
 *   PageUp leave it to the stop before, End and PageDown to the stop after (Rust plans the stop);
 * - in a general-range editor, Shift+Left/Right at the text edge next to such an atom extends the focus past it
 *   to the edge of the next text block, so the atom is inside the range (natively the selection would skip
 *   the non-editable atom or stop inside its caption). Left/Right follow the focus block's direction.
 * Shift+Up/Down: see `atomShiftVerticalPlan`.
 */
export function atomKeyCommands(surface:HTMLElement,model:RichPresentationModel,key:string,shift:boolean,general=generalRanges(model)):RichCommand[]|null{
 const s=model.view.selection;
 if(!shift&&["Home","End","PageUp","PageDown"].includes(key)){
  if(s?.kind!=="node")return null;const node=model.nodes.get(s.block);if(!node||!FLOW_ATOMS.includes(node.type))return null;
  return [{kind:"navigateFlow",data:{movement:key==="Home"||key==="PageUp"?"before":"after"}}];
 }
 if(shift&&s?.kind==="node"&&["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(key)&&general)
  return atomShiftFromNode(surface,model,s.block,key);
 if(!shift||(key!=="ArrowLeft"&&key!=="ArrowRight")||s?.kind!=="text"||!general)return null;
 const node=model.nodes.get(s.focus.block);if(!node||!isText(node))return null;
 const element=textElements(surface).find(candidate=>candidate.dataset["richText"]===id(node));if(!element)return null;
 const forward=(key==="ArrowRight")!==isRightToLeft(element),offset=Number(s.focus.offset);
 if(offset!==(forward?text(node).length:0))return null;
 const atom=adjacentFlowStop(model,id(node),forward);if(!atom||!CARET_ATOMS.includes(atom.type))return null;
 // The text beyond the atom (skipping further adjacent atoms); none means the selection stays put.
 let beyond=adjacentFlowStop(model,id(atom),forward);
 while(beyond&&CARET_ATOMS.includes(beyond.type))beyond=adjacentFlowStop(model,id(beyond),forward);
 if(!beyond||!isText(beyond))return null;
 const focus={block:id(beyond),offset:String(forward?0:text(beyond).length),affinity:forward?"after" as const:"before" as const};
 return [{kind:"setSelection",selection:{kind:"text",anchor:{...s.anchor},focus}}];
}
/**
 * Shift+Up/Down in a general-range editor whose focus is in a text block next to an image, rule or page break
 * (in the key's direction), or `null` to keep native handling. The native extension runs first, since a vertical
 * move cannot be measured (module notes). The plan is applied only if the native focus then stopped short:
 * it did not move, left every text block, or landed inside the atom (an image caption). The focus then moves to the
 * near edge of the text block beyond the atom (its start going down, its end going up), so the atom is inside the
 * range, as with Shift+Left/Right. When the native focus reached a text block past the atom, it is kept, with its
 * column.
 */
export function atomShiftVerticalPlan(surface:HTMLElement,model:RichPresentationModel,key:string,general=generalRanges(model)):AtomArrowPlan|null{
 const s=model.view.selection;
 if((key!=="ArrowUp"&&key!=="ArrowDown")||s?.kind!=="text"||!general)return null;
 const forward=key==="ArrowDown",node=model.nodes.get(s.focus.block);if(!node||!isText(node))return null;
 const element=textElements(surface).find(candidate=>candidate.dataset["richText"]===id(node));if(!element)return null;
 const atom=adjacentFlowStop(model,id(node),forward);if(!atom||!CARET_ATOMS.includes(atom.type))return null;
 let beyond=adjacentFlowStop(model,id(atom),forward);
 while(beyond&&CARET_ATOMS.includes(beyond.type))beyond=adjacentFlowStop(model,id(beyond),forward);
 if(!beyond||!isText(beyond))return null;
 const focus={block:id(beyond),offset:String(forward?0:text(beyond).length),affinity:forward?"after" as const:"before" as const};
 const probe=probeVerticalMove(element);
 const settled=():boolean=>{
  const selection=element.ownerDocument.getSelection(),now=selection?.focusNode;
  if(!selection||selection.rangeCount===0||!now)return true;
  if(element.contains(now))return now===probe.node&&selection.focusOffset===probe.offset;
  const landed=(now.nodeType===1?now as Element:now.parentElement)?.closest<HTMLElement>("[data-rich-text]");
  if(!landed||!surface.contains(landed))return true;
  // Inside an atom (an image caption) the extension stopped short of the text beyond it.
  const atomElement=blockElement(surface,id(atom));
  return atomElement!==undefined&&atomElement.contains(landed);
 };
 return {commands:[{kind:"setSelection",selection:{kind:"text",anchor:{...s.anchor},focus}}],probe,settled};
}
/** The text blocks inside `node` in document order (captions, cells and their nested text). */
function textsWithin(node:ElementNode,skip?:(child:ElementNode)=>boolean):ElementNode[]{
 const out:ElementNode[]=[];
 const walk=(n:ElementNode):void=>{if(isText(n)){out.push(n);return;}for(const child of n.children)if(child.kind==="element"&&!skip?.(child))walk(child);};
 for(const child of node.children)if(child.kind==="element"&&!skip?.(child))walk(child);
 return out;
}
/** What F2 enters from a selected image or table: its caption, or its cells. */
export type AtomEditEntry={readonly kind:"caption"|"cell";readonly commands:readonly RichCommand[]};
/**
 * F2 (and the `edit-inside` control) on a selected image or table (docs/RICH_FLOW_NAVIGATION.md, "Editing inside an
 * atom"): an image puts the caret at the end of its caption text, a table at the start of its first cell's text.
 * `null` for any other selection, or an image without a caption block.
 */
export function atomEditEntry(model:RichPresentationModel):AtomEditEntry|null{
 const s=model.view.selection;if(s?.kind!=="node")return null;
 const node=model.nodes.get(s.block);
 if(node?.type==="breditor/image"){
  const last=textsWithin(node).at(-1);if(!last)return null;
  return {kind:"caption",commands:[caretAt(id(last),text(last).length,"before")]};
 }
 if(node?.type==="breditor/table"){
  const first=textsWithin(node,child=>child.type==="breditor/table-caption")[0];if(!first)return null;
  return {kind:"cell",commands:[caretAt(id(first),0,"after")]};
 }
 return null;
}
/** The nearest image or table holding `block`, below the document. */
export function enclosingEditableAtom(model:RichPresentationModel,block:string):ElementNode|undefined{
 let node=model.parents.get(block);
 while(node){if(node.type==="breditor/image"||node.type==="breditor/table")return node;node=model.parents.get(id(node));}
 return undefined;
}
/**
 * Escape in an image caption or a table cell or caption: selects that image or table again (the reverse of F2).
 * Both ends of a text selection must be inside the same image/table; `null` otherwise (Escape stays native).
 */
export function atomEditExit(model:RichPresentationModel):RichCommand[]|null{
 const s=model.view.selection;if(s?.kind!=="text")return null;
 const atom=enclosingEditableAtom(model,s.focus.block);if(!atom||enclosingEditableAtom(model,s.anchor.block)!==atom)return null;
 return [{kind:"setSelection",selection:{kind:"node",block:id(atom)}}];
}
/** The text block beyond `from` in one direction, skipping adjacent images, rules and page breaks; else undefined. */
function textBeyond(model:RichPresentationModel,from:string,forward:boolean):ElementNode|undefined{
 let next=adjacentFlowStop(model,from,forward);
 while(next&&CARET_ATOMS.includes(next.type))next=adjacentFlowStop(model,id(next),forward);
 return next&&isText(next)?next:undefined;
}
/**
 * Shift+arrow on a selected image, rule or page break in a general-range editor. A node selection has no DOM range for
 * the browser to extend, so the key would do nothing; instead it becomes a text range holding the atom, anchored at
 * the near edge of the text on the opposite side and focused at the near edge of the text in the key's direction
 * (Right/Down forward, Left/Up backward; Left/Right follow the atom's computed direction). `null` when either side has
 * no text block next to the atom (a table, a domain or document edge): the node selection is kept.
 */
function atomShiftFromNode(surface:HTMLElement,model:RichPresentationModel,block:string,key:string):RichCommand[]|null{
 const atom=model.nodes.get(block);if(!atom||!CARET_ATOMS.includes(atom.type))return null;
 const element=blockElement(surface,block)??surface;
 const forward=key==="ArrowDown"||key==="ArrowUp"?key==="ArrowDown":(key==="ArrowRight")!==isRightToLeft(element);
 const ahead=textBeyond(model,block,forward),behind=textBeyond(model,block,!forward);if(!ahead||!behind)return null;
 const edge=(node:ElementNode,start:boolean)=>({block:id(node),offset:String(start?0:text(node).length),affinity:start?"after" as const:"before" as const});
 return [{kind:"setSelection",selection:{kind:"text",anchor:edge(behind,!forward),focus:edge(ahead,forward)}}];
}
