import {crossParentListSteps} from "./range_list_kind.js";
import {isStructuralRichLanguage} from "./rich_language.js";
// Browser command preparation only. The Rust owner checks and commits each complete semantic action.
import type {FlowPosition,FormatLiteral,RichCell,RichCommand,RichCoreEditor,RichSelection,TableCellDraft,TableDraft} from "./core.js";
import {richTableNestingLimit} from "./layout_table.js";
import {formatsAt,id,isInlineText,isProse,isSkipItem,isSummary,isText,isTitle,property,selectedImage,selectedTable,selectedText,sourceCell,text,textTargets,type ElementNode,type RichModel} from "./model.js";
import type {RichToolbarField,RichToolbarReading} from "./toolbar_control_view.js";
import {exitEmptyTask} from "./task_actions_v2.js";
import {selectedFlowAtom} from "./flow_controls.js";
import {multiBlockListBackspace,multiBlockListEnter} from "./list_structure.js";
import {isMultiBlockKindRange,rangeBlockKindTargets} from "./range_block_kind.js";
import type {RichSelectionPolicy} from "./core.js";
export interface ActionContext<P extends RichSelectionPolicy="original"> {core?:RichCoreEditor<P>;model:RichModel<P>;rangeEditing?:"general-v1";allocate:(kind:string)=>string;stamp:()=>{replica:string;counter:string;lamport:string}}
type IntentContext=ActionContext<RichSelectionPolicy>;
export interface ToolbarControl<P extends RichSelectionPolicy="original"> {
 id:string;label:string;type?:"text"|"number";
 /** Optional binding for controls that read one particular owner. Not mutation authority. */
 owner?:RichCoreEditor<P>;
 fields?:readonly RichToolbarField[];shortcut?:string;read?:(context:ActionContext<P>)=>RichToolbarReading;
 mixedHint?:string;
 /** Opt in only for controls that do not author content/history/typing state. Native policy still enforces writes. */
 readOnlySafe?:boolean;
 enabled:(context:ActionContext<P>)=>boolean;
 value?:(context:ActionContext<P>)=>string;
 command:(context:ActionContext<P>,value?:string,fields?:Readonly<Record<string,string>>)=>RichCommand|null;
 /** Optional custom panel body and surface attachment (see `RichControlPresentation`). */
 panel?:NonNullable<import("./toolbar_control_view.js").RichControlPresentation<ActionContext<P>>["panel"]>;
 attach?:NonNullable<import("./toolbar_control_view.js").RichControlPresentation<ActionContext<P>>["attach"]>;
 /** Optional live form preview (see `RichControlPresentation.preview`). */
 preview?:NonNullable<import("./toolbar_control_view.js").RichControlPresentation<ActionContext<P>>["preview"]>;
 /** Optional form input aid (see `RichControlPresentation.assist`). */
 assist?:NonNullable<import("./toolbar_control_view.js").RichControlPresentation<ActionContext<P>>["assist"]>;
 /** Optional: open this control's form (a panel control such as "Image from URL"); used by slash picks with `open: true`. */
 open?:()=>void;
}
/** V6 slice 5: how many tables enclose the insertion point (a table may nest inside one table's cell). */
function enclosingTables(context:IntentContext):number{
 const value=context.model,selection=value.view.selection;
 // A grid inserts into its focus cell, so its own table encloses the insertion point.
 let node=selection?.kind==="grid"?[...value.nodes.values()].find(candidate=>candidate.type==="breditor/table"&&property(candidate,"table-id")===selection.focus.table):selection?.kind==="node"?value.nodes.get(selection.block):selectedText(value);
 let count=selection?.kind==="grid"&&node?1:0;
 // A caption inserts after its table (see `positionAfter`), so its own table does not enclose the insertion point.
 const parent=node&&value.parents.get(id(node));if(selection?.kind!=="grid"&&parent?.type==="breditor/table")node=parent;
 for(node=node&&value.parents.get(id(node));node;node=value.parents.get(id(node)))if(node.type==="breditor/table")count++;
 return count;
}
export function positionAfter(context:IntentContext):FlowPosition {
 if(context.model.view.selection?.kind==="document")throw Error("Whole-document insertion requires an explicit replacement intent");
 const value=context.model,selection=value.view.selection;
 if(selection?.kind==="grid")return {parent:{kind:"cell",cell:selection.focus},before:null};
 // A gap is itself the insertion point (docs/RICH_GAP_CURSOR.md).
 if(selection?.kind==="gap")return {parent:selection.parent,before:selection.before};
 let node=selection?.kind==="node"?value.nodes.get(selection.block):selectedText(value);
 if(!node)return {parent:{kind:"document"},before:null};
 let parent=value.parents.get(id(node));
 // A caption is not a general flow insertion parent. Insert after its image or (V4) table.
 if(parent?.type==="breditor/image"||parent?.type==="breditor/table"){node=parent;parent=value.parents.get(id(node));}
 const index=parent?.children.findIndex(child=>child.kind==="element"&&id(child)===id(node))??-1;
 const next=parent?.children[index+1];
 let target:FlowPosition["parent"]={kind:"document"};
 if(parent?.type==="breditor/table-cell"){
  const cell=sourceCell(value,id(node));if(cell)target={kind:"cell",cell};
 }else if(parent?.type==="breditor/list-item")target={kind:"listItem",block:id(parent)};
 else if(parent?.type==="breditor/blockquote")target={kind:"blockquote",block:id(parent)};
 else if(parent?.type==="breditor/task-item")target={kind:"taskItem",block:id(parent)};
 else if(parent?.type==="breditor/details")target={kind:"details",block:id(parent)};
 else if(parent?.type==="breditor/html-block")target={kind:"htmlBlock",block:id(parent)};
 else if(parent?.type==="breditor/template-slot")target={kind:"templateSlot",block:id(parent)};
 return {parent:target,before:next?.kind==="element"?id(next):null};
}
/**
 * Recovery of a document holding only hidden tables: one empty (or `text`) plain paragraph at the document's end, one
 * Undo step, then the caret at its end. Rust validates the position and the fresh paragraph identity.
 */
export function hiddenOnlyParagraph(context:IntentContext,value=""):RichCommand[]{
 const block=context.allocate("p"),caret={block,offset:String(value.length),affinity:"before" as const};
 return [{kind:"insertBlocks",data:{position:{parent:{kind:"document"},before:null},blocks:[{kind:"paragraph",block,text:value,formatsJson:"[]"}]}},{kind:"setSelection",selection:{kind:"text",anchor:caret,focus:caret}}];
}
export function selectedCell(context:IntentContext):RichCell|undefined {
 const selection=context.model.view.selection;
 return selection?.kind==="grid"?selection.focus:selection?.kind==="text"?sourceCell(context.model,selection.focus.block):undefined;
}
export function emptyCell(context:IntentContext,column:string):TableCellDraft {
 return {block:context.allocate("cell"),column,header:false,body:[{kind:"paragraph",block:context.allocate("p"),text:"",formatsJson:"[]"}]};
}
function listContext(value:RichModel<RichSelectionPolicy>,task=false):{list:ElementNode;items:ElementNode[];first:number;last:number}|undefined {
 const selection=value.view.selection;if(selection?.kind!=="text")return undefined;
 const itemOf=(block:string):ElementNode|undefined=>{let node=value.nodes.get(block);while(node){if(node.type===(task?"breditor/task-item":"breditor/list-item"))return node;if(node.type===(task?"breditor/list-item":"breditor/task-item"))return undefined;node=value.parents.get(id(node));}return undefined;};
 const a=itemOf(selection.anchor.block),f=itemOf(selection.focus.block);if(!a||!f)return undefined;
 const list=value.parents.get(id(a));if(!list||value.parents.get(id(f))!==list)return undefined;
 const items=list.children.filter((node):node is ElementNode=>node.kind==="element");
 const first=items.indexOf(a),last=items.indexOf(f);return {list,items,first:Math.min(first,last),last:Math.max(first,last)};
}
function formats(context:IntentContext):readonly FormatLiteral[] {
 const selection=context.model.view.selection;if(selection?.kind!=="text")return [];
 return context.model.view.pendingFormatsJson!==null?JSON.parse(context.model.view.pendingFormatsJson) as FormatLiteral[]:formatsAt(context.model,selection.focus);
}
export function bold(context:IntentContext):RichCommand|null {
 if(!textEnabled(context))return null;
 const selection=context.model.view.selection;if(selection?.kind!=="text")return null;
 if(selection.anchor.block===selection.focus.block&&selection.anchor.offset===selection.focus.offset){
  const current=formats(context),active=current.some(value=>value.type==="breditor/strong");
  const next=current.filter(value=>value.type!=="breditor/strong");
  return {kind:"setPendingFormats",formats:active?next:[...next,{type:"breditor/strong",properties:{}}].sort((a,b)=>a.type<b.type?-1:1)};
 }
 const targets=textTargets(context.model);if(!targets.length)return null;
 const active=targets.every(target=>{
  const node=context.model.nodes.get(target.block);if(!node)return false;let offset=0;
  return node.children.every(run=>{if(run.kind!=="text")return true;const start=offset;offset+=run.text.length;return offset<=Number(target.start)||start>=Number(target.end)||run.formats.some(format=>format.type==="breditor/strong");});
 });
 return {kind:"setInlineFormat",data:{targets,change:active?{kind:"remove",format:"breditor/strong"}:{kind:"set",formatsJson:'[{"type":"breditor/strong","properties":{}}]'}}};
}
export function enter(context:IntentContext,general=false,target?:Extract<RichSelection,{kind:"text"}>):RichCommand|null {
 const selection=target??context.model.view.selection;if(selection?.kind!=="text")return null;
 const cross=selection.anchor.block!==selection.focus.block;
 const exit=target?null:exitEmptyTask(context);if(exit)return exit;
 // Multi-block item: Enter in an empty later paragraph moves it (and what follows) to a new item.
 const lift=target?undefined:multiBlockListEnter(context.model);if(lift)return {kind:"splitListItemBlock",data:{block:lift.block,newItem:context.allocate("item")}};
 const value=context.model,a=value.textBlocks.findIndex(node=>id(node)===selection.anchor.block),f=value.textBlocks.findIndex(node=>id(node)===selection.focus.block);
 const point=a<f||(a===f&&BigInt(selection.anchor.offset)<=BigInt(selection.focus.offset))?selection.anchor:selection.focus;
 const parent=value.parents.get(point.block),summary=value.nodes.get(point.block);
 // V6: Enter in the document title never splits it: the caret moves to the body start
 // (selected title text is deleted; a body that does not start with text gets a paragraph).
 const title=value.nodes.get(selection.anchor.block);
 if(title&&isTitle(title)&&!cross)return {kind:"enterDocumentBody",data:{paragraph:context.allocate("p")}};
 // V4: Enter in a summary never splits it. A caret opens a fresh first body paragraph
 // (expanding a collapsed section); a range inside a summary is left unchanged.
 if(summary&&isSummary(summary)&&!cross)return selection.anchor.offset===selection.focus.offset?{kind:"enterDetailsBody",data:{paragraph:context.allocate("p")}}:null;
 // Image and (V4) table captions keep one paragraph: Enter inserts a line break.
 if(parent?.type==="breditor/image"||parent?.type==="breditor/table"||value.nodes.get(point.block)?.type==="breditor/code-block")return general&&cross?{kind:"replaceGeneralRangePlainText",data:{selection,text:"\n",prefix:context.allocate("range")}}:{kind:"insertHardBreak"};
 if(general&&cross){if(context.core?.supportsGeneralParagraph?.()!==true)throw Error("Use matching native general paragraph editing");return {kind:"insertGeneralParagraph",data:{selection,prefix:context.allocate("range")}};}
 const right=context.allocate("p");
 if((parent?.type==="breditor/list-item"||parent?.type==="breditor/task-item")&&parent.children[0]?.kind==="element"&&id(parent.children[0])===point.block)
  return {kind:"insertParagraph",data:{right,newItem:context.allocate("item")}};
 return {kind:"insertParagraph",data:{right,newItem:null}};
}
export function boundaryDelete(context:IntentContext,backward:boolean):RichCommand|null {
 const value=context.model,selection=value.view.selection;if(selection?.kind!=="text"||selection.anchor.block!==selection.focus.block||selection.anchor.offset!==selection.focus.offset)return null;
 const node=value.nodes.get(selection.focus.block),parent=node?value.parents.get(id(node)):undefined;if(!node||!parent)return null;
 const offset=Number(selection.focus.offset);if(backward?offset!==0:offset!==text(node).length)return null;
 // Multi-block item: Backspace in an empty leading block keeps it as a later block of the previous item.
 const merge=backward?multiBlockListBackspace(value):undefined;if(merge)return {kind:"joinListItems",data:{...merge,blocks:true}};
 const list=listContext(value)??listContext(value,true);
 if(list&&(parent.type==="breditor/list-item"||parent.type==="breditor/task-item")&&parent.children[0]===node){
  // V6: Backspace at the start of the first item inside a skip item outdents it (no join upward).
  const outer=value.parents.get(id(list.list));
  if(backward&&list.first===0&&list.list.type!=="breditor/task-list"&&outer&&isSkipItem(outer))return commonToolbar.find(control=>control.id==="outdent")!.command(context);
  // A previous skip item has no head to join: Backspace moves to the end of its last text instead.
  const prior=backward?list.items[list.first-1]:undefined;
  if(prior&&isSkipItem(prior)){const end=lastTextBlock(prior);return end?caretAt(id(end),text(end).length,"before"):null;}
  const current=list.first,other=backward?current-1:current+1;
  const a=list.items[Math.min(current,other)],b=list.items[Math.max(current,other)];
  return a&&b?{kind:list.list.type==="breditor/task-list"?"joinTaskItems":"joinListItems",data:{container:id(list.list),left:id(a),right:id(b)}}:null;
 }
 // A V4 table caption never merges with a cell or the next block. Backspace at the start
 // of an empty caption removes it; other caption boundaries do nothing.
 if(parent.type==="breditor/table")return backward&&text(node)===""?{kind:"removeTableCaption",data:{table:String(property(parent,"table-id"))}}:null;
 // Backspace at the start of a quote's (or a V6 HTML block's) first block lifts that block out, before it.
 // A container holding only that block is unwrapped instead (moving it out would leave it empty).
 if(backward&&(parent.type==="breditor/blockquote"||parent.type==="breditor/html-block")&&parent.children[0]===node){
  const outer=value.parents.get(id(parent));if(!outer)return null;
  if(parent.children.length===1)return parent.type==="breditor/html-block"?{kind:"unwrapHtmlBlock",data:{wrapper:id(parent)}}:{kind:"unwrapBlockquote",data:{wrapper:id(parent)}};
  return {kind:"moveBlock",data:{block:id(node),parent:outer===value.root?null:id(outer),before:id(parent)}};
 }
 const position=parent.children.indexOf(node),other=parent.children[position+(backward?-1:1)];
 // V6 title boundaries never merge: Backspace at the first body block's start moves to
 // the title end, and Delete at the title end (or Backspace at its start) does nothing.
 if(isTitle(node))return caretAt(id(node),offset);
 if(backward&&other?.kind==="element"&&isTitle(other))return caretAt(id(other),text(other).length,"before");
 // V4 section boundaries never merge summary and body text. Backspace at a summary start
 // removes the section (its summary becomes a paragraph); the other boundaries only move the caret.
 if(isSummary(node)){
  if(backward)return {kind:"unwrapDetails",data:{wrapper:id(parent)}};
  return other?.kind==="element"&&isText(other)&&property(parent,"details-open")===true?caretAt(id(other),0):caretAt(id(node),offset);
 }
 if(backward&&other?.kind==="element"&&isSummary(other))return caretAt(id(other),text(other).length,"before");
 if(other?.kind!=="element")return null;
 if(isProse(other)&&isProse(node))return {kind:"joinTextBlocks",data:{left:id(backward?other:node),right:id(backward?node:other)}};
 return {kind:"setSelection",selection:{kind:"node",block:id(other)}};
}
const caretAt=(block:string,offset:number,affinity:"before"|"after"="after"):RichCommand=>{const point={block,offset:String(offset),affinity};return {kind:"setSelection",selection:{kind:"text",anchor:point,focus:{...point}}};};
export function deleteSelection(context:IntentContext,movement:"before"|"after"="after"):RichCommand|null {
 const value=context.model,selection=value.view.selection;
 if(selection?.kind==="text")return {kind:"deleteSelection"};
 if(selection?.kind==="grid")return {kind:"clearTableCells",data:{emptyBlocks:(value.view.grid?.cells??[]).map(()=>context.allocate("p"))}};
 if(selection?.kind!=="node")return null;
 if(isStructuralRichLanguage(context.core?.richLanguageVersion?.())&&context.core.supportsAtomEditing?.()===true&&selectedFlowAtom(value))return {kind:"deleteAtom",data:{paragraph:context.allocate("p"),movement}};
 const node=value.nodes.get(selection.block),parent=node?value.parents.get(id(node)):undefined;if(!node||!parent)return null;
 const replacement=parent.children.length===1?{kind:"paragraph" as const,block:context.allocate("p"),text:"",formatsJson:"[]"}:null;
 if(node.type==="breditor/image")return {kind:"deleteImage",data:{image:String(property(node,"image-id")),replacement}};
 if(node.type==="breditor/table")return {kind:"deleteTable",data:{table:String(property(node,"table-id")),replacement}};
 if(node.type==="breditor/horizontal-rule")return {kind:"deleteHorizontalRule",data:{block:id(node),replacement}};
 if(node.type==="breditor/page-break")return {kind:"deletePageBreak",data:{block:id(node),paragraph:context.allocate("p")}};
 if(node.type==="breditor/html-comment")return {kind:"deleteHtmlComment",data:{block:id(node),paragraph:context.allocate("p")}};
 if(node.type==="breditor/table-of-contents")return {kind:"deleteTableOfContents",data:{block:id(node),paragraph:context.allocate("p")}};
 if(node.type==="breditor/embed")return {kind:"deleteEmbed",data:{block:id(node),paragraph:context.allocate("p")}};
 if(node.type==="breditor/custom-block")return {kind:"deleteCustomBlock",data:{block:id(node),paragraph:context.allocate("p")}};
 return {kind:"replaceBlocks",data:{first:id(node),last:id(node),blocks:replacement?[replacement]:[]}};
}
function listCommand(context:IntentContext,start:number|null):RichCommand|null {
 const list=listContext(context.model);if(list)return {kind:"setListKind",data:{list:id(list.list),start}};
 const selection=context.model.view.selection;if(selection?.kind!=="text")return null;
 const value=context.model,aIndex=value.textBlocks.findIndex(node=>id(node)===selection.anchor.block),fIndex=value.textBlocks.findIndex(node=>id(node)===selection.focus.block);
 const first=aIndex<=fIndex?selection.anchor.block:selection.focus.block,last=aIndex<=fIndex?selection.focus.block:selection.anchor.block,parent=value.parents.get(first);
 if(!parent)return null;
 // Endpoints in different parents: every covered prose block joins a list of this kind, as one native group.
 if(parent!==value.parents.get(last)){
  const steps=crossParentListSteps(value,start!==null);
  if(!steps||steps.length>1&&context.core?.supportsCommandGroupLists?.()!==true)return null;
  const commands=steps.map(step=>step.kind==="setKind"?{kind:"setListKind" as const,data:{list:step.list,start}}
   :{kind:"wrapList" as const,data:{first:step.first,last:step.last,container:context.allocate("list"),items:Array.from({length:step.items},()=>context.allocate("item")),start}});
  return commands.length===1?commands[0]!:{kind:"commandGroup",data:{commands}};
 }
 const begin=parent.children.findIndex(node=>node.kind==="element"&&id(node)===first),end=parent.children.findIndex(node=>node.kind==="element"&&id(node)===last);
 const heads=parent.children.slice(begin,end+1).filter((node):node is ElementNode=>node.kind==="element"&&isProse(node));
 return {kind:"wrapList",data:{first,last,container:context.allocate("list"),items:heads.map(()=>context.allocate("item")),start}};
}
const textEnabled=(context:IntentContext):boolean=>{
 const value=context.model,s=value.view.selection;if(s?.kind!=="text")return false;
 const a=value.textBlocks.findIndex(n=>id(n)===s.anchor.block),f=value.textBlocks.findIndex(n=>id(n)===s.focus.block);
 return a>=0&&f>=0&&value.textBlocks.slice(Math.min(a,f),Math.max(a,f)+1).every(isInlineText);
};
const flowTextEnabled=(context:IntentContext):boolean=>{
 if(!textEnabled(context))return false;
 const value=context.model,selection=value.view.selection;if(selection?.kind!=="text")return false;
 // Task heads are mandatory prose. Ordinary-list wrapping cannot replace them
 // without an explicit policy for the task's completion state and rich tail.
 for(const point of [selection.anchor,selection.focus]){
  const node=value.nodes.get(point.block),parent=value.parents.get(point.block);
  if(parent?.type==="breditor/image"||parent?.type==="breditor/table"||parent?.type==="breditor/task-item"&&parent.children[0]===node||node&&(isSummary(node)||isTitle(node)))return false;
 }
 return true;
};
/** List controls: a cross-parent range is available only when it plans and the runtime can run the plan. */
const listEnabled=(context:IntentContext,ordered:boolean):boolean=>{
 if(!flowTextEnabled(context))return false;
 const value=context.model,selection=value.view.selection;if(selection?.kind!=="text")return false;
 if(value.parents.get(selection.anchor.block)===value.parents.get(selection.focus.block))return true;
 if(listContext(value))return true;
 const steps=crossParentListSteps(value,ordered);
 return !!steps&&(steps.length===1||context.core?.supportsCommandGroupLists?.()===true);
};
const anyTextEnabled=(context:IntentContext):boolean=>context.model.view.selection?.kind==="text";
// A V4 section summary keeps its kind: heading/paragraph conversion is unavailable there.
// A V6 document title keeps its kind too.
const blockKindEnabled=(context:IntentContext):boolean=>{const node=selectedText(context.model);return anyTextEnabled(context)&&!(node&&(isSummary(node)||isTitle(node)));};
const headingEnabled=(context:IntentContext):boolean=>blockKindEnabled(context)&&!["breditor/image","breditor/table"].includes(context.model.parents.get(selectedText(context.model)?id(selectedText(context.model)!):"")?.type??"");
function blockKindCommand(context:IntentContext,level:number|null):RichCommand|null {
 if(!isMultiBlockKindRange(context.model,context.rangeEditing==="general-v1")){
  const node=selectedText(context.model);
  return node?{kind:"setHeading",block:id(node),level}:null;
 }
 if(context.core?.supportsCommandGroup?.()!==true)return null;
 const commands=rangeBlockKindTargets(context.model,context.core,level).map(block=>({kind:"setHeading" as const,block,level}));
 if(commands.length<2)return commands[0]??null;
 return {kind:"commandGroup",data:{commands}};
}
const gridEnabled=(context:IntentContext):boolean=>context.model.view.selection?.kind==="grid";
const tableEnabled=(context:IntentContext):boolean=>selectedTable(context.model)!==undefined;
const imageEnabled=(context:IntentContext):boolean=>selectedImage(context.model)!==undefined;
const data=(kind:RichCommand["kind"],value:unknown):RichCommand=>({kind,data:value}) as RichCommand;
function tableAxis(context:IntentContext):{table:string;view:RichModel["view"]["tables"][number];cell:RichCell|undefined}|undefined {
 const node=selectedTable(context.model);if(!node)return undefined;const table=String(property(node,"table-id")),view=context.model.view.tables.find(value=>value.id===table);return view?{table,view,cell:selectedCell(context)}:undefined;
}
function moveAxis(context:IntentContext,row:boolean,direction:-1|1):RichCommand|null {
 const axis=tableAxis(context);if(!axis?.cell)return null;
 const order=row?axis.view.rows:axis.view.columns.map(column=>column.id),key=row?axis.cell.row:axis.cell.column,index=order.indexOf(key);
 if(index<0||index+direction<0||index+direction>=order.length)return null;
 const before=direction<0?order[index-1]??null:order[index+2]??null;
 return row?{kind:"moveTableRow",data:{table:axis.table,row:key,before}}:{kind:"moveTableColumn",data:{table:axis.table,column:key,before}};
}
function headerIntent(context:IntentContext):boolean {
 const table=selectedTable(context.model),selected=new Set(context.model.view.grid?.cells.map(cell=>JSON.stringify([cell.row,cell.column]))??[]);
 if(!table)return true;
 const values=table.children.flatMap(row=>row.kind!=="element"?[]:row.children.flatMap(cell=>cell.kind!=="element"||!selected.has(JSON.stringify([property(row,"row-id"),property(cell,"column-id")]))?[]:[property(cell,"header")]));
 return !values.every(value=>value===true);
}
function dimension(input:string|undefined):number|undefined {if(!input||!/^\d+$/.test(input))return undefined;const value=Number(input);return Number.isSafeInteger(value)&&value>=1&&value<=4096?value:undefined;}
const commonToolbar:readonly Omit<ToolbarControl<RichSelectionPolicy>,"owner">[]=[
 {id:"undo",label:"Undo",enabled:c=>c.model.view.undoDepth>0,command:()=>({kind:"undo"})},
 {id:"redo",label:"Redo",enabled:c=>c.model.view.redoDepth>0,command:()=>({kind:"redo"})},
 {id:"bold",label:"Bold",enabled:textEnabled,command:bold},
 {id:"heading",label:"Heading 2",enabled:c=>isMultiBlockKindRange(c.model,c.rangeEditing==="general-v1")?blockKindCommand(c,2)!==null:headingEnabled(c),command:c=>blockKindCommand(c,2)},
 {id:"paragraph",label:"Paragraph",enabled:c=>isMultiBlockKindRange(c.model,c.rangeEditing==="general-v1")?blockKindCommand(c,null)!==null:blockKindEnabled(c),command:c=>blockKindCommand(c,null)},
 {id:"bullet",label:"Bullet list",enabled:c=>listEnabled(c,false),command:c=>listCommand(c,null)},
 {id:"numbered",label:"Numbered list",enabled:c=>listEnabled(c,true),command:c=>listCommand(c,1)},
 {id:"unlist",label:"Remove list",enabled:c=>listContext(c.model)!==undefined,command:c=>{const list=listContext(c.model);return list?{kind:"unwrapList",data:{list:id(list.list)}}:null;}},
 // V6: the first item of a list indents into a fresh skip item (a level with no item of its own).
 {id:"indent",label:"Indent",enabled:c=>{const list=listContext(c.model);return list!==undefined&&(list.first>0||c.core?.supportsSkipItems?.()===true);},command:c=>{const list=listContext(c.model);if(!list)return null;const kind=list.list.type,start=kind==="breditor/ordered-list"?Number(property(list.list,"start"))+list.first:null,range={container:id(list.list),first:id(list.items[list.first]!),last:id(list.items[list.last]!)};
  if(list.first===0)return c.core?.supportsSkipItems?.()===true?{kind:"indentListItems",data:{...range,nested:{block:c.allocate("list"),start},skipItem:c.allocate("skip")}}:null;
  const previous=list.items[list.first-1],last=previous?.children[previous.children.length-1];return {kind:"indentListItems",data:{...range,nested:last?.kind==="element"&&last.type===kind?null:{block:c.allocate("list"),start}}};}},
 {id:"outdent",label:"Outdent",enabled:c=>listContext(c.model)!==undefined,command:c=>{const list=listContext(c.model);return list?{kind:"outdentListItems",data:{container:id(list.list),first:id(list.items[list.first]!),last:id(list.items[list.last]!),tail:list.first>0&&list.last<list.items.length-1?c.allocate("list"):null}}:null;}},
 {id:"table",label:"Insert table",enabled:c=>c.model.view.selection?.kind!=="document"&&(c.core?.supportsLayoutTables?.()===true?!(c.model.view.selection?.kind==="node"&&c.model.nodes.get(c.model.view.selection.block)?.type==="breditor/table")&&enclosingTables(c)<richTableNestingLimit:!selectedTable(c.model)),command:c=>{const columns=[{id:c.allocate("col"),width:160},{id:c.allocate("col"),width:160}],table:TableDraft={block:c.allocate("table-block"),table:c.allocate("table"),columns,rows:[0,1].map(()=>({block:c.allocate("row-block"),id:c.allocate("row"),cells:columns.map(column=>emptyCell(c,column.id))}))};return {kind:"insertTable",data:{position:positionAfter(c),table}};}},
 {id:"row",label:"Add row",enabled:tableEnabled,command:c=>{const axis=tableAxis(c);return axis?{kind:"insertTableRow",data:{table:axis.table,before:null,row:{block:c.allocate("row-block"),id:c.allocate("row"),cells:axis.view.columns.map(column=>emptyCell(c,column.id))}}}:null;}},
 {id:"column",label:"Add column",enabled:tableEnabled,command:c=>{const axis=tableAxis(c),column={id:c.allocate("col"),width:160};return axis?{kind:"insertTableColumn",data:{table:axis.table,before:null,column,cells:axis.view.rows.map(row=>({row,cell:emptyCell(c,column.id)}))}}:null;}},
 {id:"delete-row",label:"Delete row",enabled:c=>selectedCell(c)!==undefined,command:c=>{const cell=selectedCell(c);return cell?{kind:"deleteTableRow",data:{table:cell.table,row:cell.row}}:null;}},
 {id:"delete-column",label:"Delete column",enabled:c=>selectedCell(c)!==undefined,command:c=>{const cell=selectedCell(c);return cell?{kind:"deleteTableColumn",data:{table:cell.table,column:cell.column}}:null;}},
 {id:"row-up",label:"Move row up",enabled:c=>moveAxis(c,true,-1)!==null,command:c=>moveAxis(c,true,-1)},
 {id:"row-down",label:"Move row down",enabled:c=>moveAxis(c,true,1)!==null,command:c=>moveAxis(c,true,1)},
 {id:"column-left",label:"Move column left",enabled:c=>moveAxis(c,false,-1)!==null,command:c=>moveAxis(c,false,-1)},
 {id:"column-right",label:"Move column right",enabled:c=>moveAxis(c,false,1)!==null,command:c=>moveAxis(c,false,1)},
 {id:"merge",label:"Merge cells",enabled:c=>gridEnabled(c)&&(c.model.view.grid?.cells.length??0)>1,command:c=>({kind:"mergeTableCells",data:{merge:c.allocate("merge"),...c.stamp()}})},
 {id:"split",label:"Split cell",enabled:gridEnabled,command:c=>{const cell=selectedCell(c);return cell?{kind:"splitTableCell",data:{cell}}:null;}},
 {id:"header",label:"Header cells",enabled:c=>gridEnabled(c)&&!(c.core?.supportsLayoutTables?.()===true&&c.core.tableRoleState?.()==="layout"),command:c=>({kind:"setTableHeader",data:{header:headerIntent(c)}})},
 {id:"clear",label:"Clear cells",enabled:gridEnabled,command:c=>deleteSelection(c)},
 {id:"column-width",label:"Column width",type:"number",enabled:c=>selectedCell(c)!==undefined,value:c=>{const axis=tableAxis(c);return String(axis?.view.columns.find(column=>column.id===axis.cell?.column)?.width??160);},command:(c,input)=>{const cell=selectedCell(c),width=dimension(input);return cell&&width?{kind:"resizeTableColumn",data:{table:cell.table,column:cell.column,width}}:null;}},
 {id:"delete-node",label:"Delete selected node",enabled:c=>c.model.view.selection?.kind==="node",command:c=>deleteSelection(c)},
 {id:"alt",label:"Image alt",type:"text",enabled:imageEnabled,value:c=>String(property(selectedImage(c.model)!,"alt-text")),command:(c,input)=>{const image=selectedImage(c.model);return image&&input?.trim()?{kind:"setImageAlt",data:{image:String(property(image,"image-id")),alt:{kind:"description",text:input}}}:null;}},
 {id:"decorative",label:"Decorative image",enabled:imageEnabled,command:c=>{const image=selectedImage(c.model);return image?{kind:"setImageAlt",data:{image:String(property(image,"image-id")),alt:{kind:"decorative"}}}:null;}},
 {id:"caption",label:"Image caption",type:"text",enabled:imageEnabled,value:c=>{const node=selectedImage(c.model)?.children[0];return node?.kind==="element"?text(node):"";},command:(c,input)=>{const image=selectedImage(c.model);return image&&input!==undefined?{kind:"setImageCaption",data:{image:String(property(image,"image-id")),caption:input?{block:c.allocate("caption"),text:input,formatsJson:"[]"}:null}}:null;}},
 {id:"image-width",label:"Image width",type:"number",enabled:imageEnabled,value:c=>String(property(selectedImage(c.model)!,"width")??320),command:(c,input)=>{const image=selectedImage(c.model),width=dimension(input);return image&&width?{kind:"resizeImage",data:{image:String(property(image,"image-id")),size:{width,height:Number(property(image,"height")??240)}}}:null;}},
 {id:"image-height",label:"Image height",type:"number",enabled:imageEnabled,value:c=>String(property(selectedImage(c.model)!,"height")??240),command:(c,input)=>{const image=selectedImage(c.model),height=dimension(input);return image&&height?{kind:"resizeImage",data:{image:String(property(image,"image-id")),size:{height,width:Number(property(image,"width")??320)}}}:null;}},
 {id:"asset",label:"Image asset",type:"text",enabled:imageEnabled,value:c=>String(property(selectedImage(c.model)!,"asset-id")??""),command:(c,input)=>{const image=selectedImage(c.model);return image&&input?{kind:"replaceImage",data:{image:String(property(image,"image-id")),asset:input,generation:c.allocate("generation")}}:null;}},
];
export const defaultToolbar:readonly ToolbarControl[]=commonToolbar;
/**
 * Tab / Shift+Tab inside an ordinary list (any block of an item, so also a multi-block item's later
 * paragraphs): Tab indents the selected items under the previous sibling exactly like the Indent
 * control; Shift+Tab outdents only a NESTED list's items. Null (focus navigation is kept) for the
 * first item, a top-level Shift+Tab, a selection outside one list, or a task list (see `taskTab`).
 */
export function listTab(context:IntentContext,backward:boolean):RichCommand|null {
 const list=listContext(context.model);if(!list)return null;
 if(backward)return context.model.parents.get(id(list.list))?.type==="breditor/list-item"?commonToolbar.find(control=>control.id==="outdent")!.command(context):null;
 return list.first>0||context.core?.supportsSkipItems?.()===true?commonToolbar.find(control=>control.id==="indent")!.command(context):null;
}
/** Same controls with an explicit extended context; never cast an extended owner to an old view. */
export function defaultToolbarFor<P extends RichSelectionPolicy>():readonly ToolbarControl<P>[]{return commonToolbar;}

/** The last text block inside a node, in document order (for a skip item: its deepest last item's text). */
function lastTextBlock(node:ElementNode):ElementNode|undefined{
 for(let i=node.children.length-1;i>=0;i--){const child=node.children[i];if(child?.kind!=="element")continue;if(isText(child))return child;const found=lastTextBlock(child);if(found)return found;}
 return undefined;
}
