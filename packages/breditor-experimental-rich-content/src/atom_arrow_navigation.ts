// Plain arrow keys around atom blocks (docs/RICH_FLOW_NAVIGATION.md, "Arrow keys and atoms").
// Images, horizontal rules and page breaks are contenteditable=false, so native caret movement
// skips them (or, for images, drops into the caption), and a logical node selection has no DOM
// range for the browser to move. These keys are therefore routed to native `navigateFlow`:
// - a selected atom (image, visible table, rule or page break) leaves to the previous/next stop;
//   at a document or domain edge the selection is kept (Enter/Shift+Enter add a paragraph);
// - a collapsed caret on the edge line/offset of a text block whose adjacent flow stop is an
//   image, rule or page break selects that atom. Rust plans the destination; this module only
//   decides which keys to route.
// Tables are containers for the caret: from adjacent text the key enters the first/last cell text
// (native movement skips or mis-enters them in some engines). From the first/last cell text of a
// table, the key enters an adjacent table or moves to the stop beyond the table; with no stop
// beyond the table it selects the whole table so Enter/Shift+Enter can add a paragraph after/before it.
// Other cell, caption and text-to-text movement stays native.
import type {RichCommand} from "./core.js";
import {id,isText,property,text,type ElementNode,type RichPresentationModel} from "./model.js";
import {onEdgeLine} from "./table_caption_navigation.js";

type Key="ArrowUp"|"ArrowDown"|"ArrowLeft"|"ArrowRight";
const FLOW_ATOMS=["breditor/image","breditor/table","breditor/horizontal-rule","breditor/page-break"];
/** Atoms selected from adjacent text. Tables are entered natively, cell by cell, instead. */
const CARET_ATOMS=["breditor/image","breditor/horizontal-rule","breditor/page-break"];
const CONTAINERS=["breditor/bullet-list","breditor/ordered-list","breditor/list-item","breditor/blockquote","breditor/task-list","breditor/task-item","breditor/details"];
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
function tableExit(surface:HTMLElement,model:RichPresentationModel,element:HTMLElement,key:Key,offset:number,length:number):RichCommand[]|null{
 const cell=element.closest<HTMLTableCellElement>("td,th"),table=cell?.closest<HTMLTableElement>("table[data-rich-table]");
 if(!cell||!table||!surface.contains(table))return null;
 const block=table.dataset["richBlock"],texts=cellTexts(table),own=textElements(cell).filter(candidate=>candidate.closest("td,th")===cell);
 const rows=table.tBodies[0]?.rows,forward=key==="ArrowDown"||key==="ArrowRight";
 if(!block||!rows?.length||!model.nodes.has(block))return null;
 const leaving=key==="ArrowLeft"?element===texts[0]&&offset===0
  :key==="ArrowRight"?element===texts.at(-1)&&offset===length&&!table.caption
  :key==="ArrowUp"?cell.parentElement===rows[0]&&own[0]===element&&onEdgeLine(element,"first",offset,length)
  :cell.parentElement===rows[rows.length-1]&&own.at(-1)===element&&!table.caption&&onEdgeLine(element,"last",offset,length);
 if(!leaving)return null;
 const next=adjacentFlowStop(model,block,forward);
 if(!next)return [{kind:"setSelection",selection:{kind:"node",block}}];
 if(next.type==="breditor/table")return enterTable(surface,model,next,forward);
 // Text or another atom: Rust plans the stop beyond the whole table.
 return [{kind:"setSelection",selection:{kind:"node",block}},{kind:"navigateFlow",data:{movement:forward?"after":"before"}}];
}
/** Enter a visible table at its first (forward) or last cell text; a hidden table keeps native movement. */
function enterTable(surface:HTMLElement,model:RichPresentationModel,target:ElementNode,forward:boolean):RichCommand[]|null{
 const table=tableElement(surface,id(target)),texts=table?cellTexts(table):[],entry=forward?texts[0]:texts.at(-1),entryNode=entry?model.nodes.get(entry.dataset["richText"]??""):undefined;
 return entry&&entryNode?[caretAt(id(entryNode),forward?0:text(entryNode).length,forward?"after":"before")]:null;
}
/** Commands for one unmodified arrow key next to/on an atom, or `null` to keep native movement. */
export function atomArrowCommands(surface:HTMLElement,model:RichPresentationModel,key:Key):RichCommand[]|null{
 const s=model.view.selection,forward=key==="ArrowDown"||key==="ArrowRight",movement=forward?"after":"before";
 if(s?.kind==="node"){
  const node=model.nodes.get(s.block);
  return node&&FLOW_ATOMS.includes(node.type)?[{kind:"navigateFlow",data:{movement}}]:null;
 }
 if(s?.kind!=="text"||s.anchor.block!==s.focus.block||s.anchor.offset!==s.focus.offset)return null;
 const node=model.nodes.get(s.focus.block);if(!node||!isText(node))return null;
 const offset=Number(s.focus.offset),length=text(node).length,edgeOffset=forward?length:0;
 const element=textElements(surface).find(candidate=>candidate.dataset["richText"]===id(node));if(!element)return null;
 const atEdge=key==="ArrowLeft"||key==="ArrowRight"?offset===edgeOffset:onEdgeLine(element,forward?"last":"first",offset,length);
 if(!atEdge)return null;
 const exit=tableExit(surface,model,element,key,offset,length);if(exit)return exit;
 const target=adjacentFlowStop(model,id(node),forward);if(!target)return null;
 if(target.type==="breditor/table")return enterTable(surface,model,target,forward);
 if(!CARET_ATOMS.includes(target.type))return null;
 const commands:RichCommand[]=[];
 if(offset!==edgeOffset)commands.push(caretAt(id(node),edgeOffset,forward?"before":"after"));
 commands.push({kind:"navigateFlow",data:{movement}});
 return commands;
}
