// Read-only semantic block-move planning shared by the local and shared rich editors. The native
// move (local `moveBlock`, shared `move_block`) remains the final grammar authority and applies one
// retained-ID placement as one history group; this module never copies, deletes or edits DOM. It
// only rejects targets early so pointer/keyboard UI never offers a known-bad drop.
import {id,type ElementNode,type RichPresentationModel} from "./model.js";

/** Retained-ID placement: move `block` into `parent` (null = document root) before `before` (null = append). */
export interface RichBlockMove {readonly block:string;readonly parent:string|null;readonly before:string|null}
/** `sibling-v1` reorders within the source container only. `flow-v1` also admits grammar-legal
 * moves between flow containers (document, blockquote, list/task item bodies, table cells). */
export type RichBlockMovePolicy="sibling-v1"|"flow-v1";
export type RichBlockDropSide="before"|"after";
export interface RichBlockDropTarget {readonly anchor:string;readonly side:RichBlockDropSide}
export type RichBlockMoveRejection=
 |"read_only"|"unknown_block"|"not_movable"|"invalid_target"|"cyclic"|"cross_container"
 |"grammar"|"empties_source"|"item_lead"|"boundary"|"too_many";
export type RichBlockMoveResolution=
 |{readonly kind:"move";readonly move:RichBlockMove;readonly parent:string|null;readonly before:string|null}
 |{readonly kind:"unchanged"}
 |{readonly kind:"rejected";readonly reason:RichBlockMoveRejection};

const FLOW=["breditor/paragraph","breditor/heading","breditor/bullet-list","breditor/ordered-list","breditor/image","breditor/blockquote","breditor/code-block","breditor/horizontal-rule","breditor/html-comment","breditor/task-list","breditor/details","breditor/embed","breditor/html-block","breditor/custom-block"];
const FLOW_WITH_TABLES=[...FLOW,"breditor/table"];
/** Mirrors the closed V1/V2/V4 child grammars. Older documents contain only their own subset,
 * whose admissions are identical, so one table serves every rich language. A V4
 * section's body admits flow; its summary is not a movable block (the section moves whole). */
const ADMITS:Readonly<Record<string,readonly string[]>>={
 // V4 page breaks are admitted only by the document root.
 "breditor/document":[...FLOW_WITH_TABLES,"breditor/page-break","breditor/table-of-contents"],"breditor/blockquote":FLOW_WITH_TABLES,"breditor/html-block":FLOW_WITH_TABLES,
 "breditor/list-item":FLOW_WITH_TABLES,"breditor/task-item":FLOW_WITH_TABLES,
 "breditor/table-cell":FLOW,"breditor/details":FLOW_WITH_TABLES,
 "breditor/bullet-list":["breditor/list-item"],"breditor/ordered-list":["breditor/list-item"],
 "breditor/task-list":["breditor/task-item"],
};
/** Items whose first child must stay a prose line. */
const LEAD_ITEMS=new Set(["breditor/list-item","breditor/task-item"]);
const isLead=(node:ElementNode|undefined):boolean=>node?.type==="breditor/paragraph"||node?.type==="breditor/heading";
const elements=(node:ElementNode):ElementNode[]=>node.children.filter((child):child is ElementNode=>child.kind==="element");

function parentOf(model:RichPresentationModel,block:string):ElementNode|undefined{return model.parents.get(block)??(model.nodes.has(block)?model.root:undefined);}
const parentId=(model:RichPresentationModel,parent:ElementNode):string|null=>parent===model.root?null:id(parent);

/** A block is movable when its container is a grammar container this planner understands. Table
 * rows/cells (axis moves) and image captions are deliberately excluded. */
export function isMovableBlock(model:RichPresentationModel,block:string):boolean{
 const node=model.nodes.get(block),parent=node&&parentOf(model,block);
 return !!node&&!!parent&&(ADMITS[parent.type]?.includes(node.type)??false);
}
function inside(model:RichPresentationModel,block:string,ancestor:string):boolean{
 for(let current:string|undefined=block;current!==undefined;){if(current===ancestor)return true;const parent=model.parents.get(current);current=parent&&parent!==model.root?id(parent):undefined;}
 return false;
}

/** The most blocks one range move may carry: the local `commandGroup` and shared batch ceiling. */
export const RICH_BLOCK_RANGE_MAX=64;
/** A contiguous sibling range moved as one unit: one retained-ID move per block, applied in order
 * against the evolving document and published as ONE native group (one Undo step). */
export type RichBlockRangeMoveResolution=
 |{readonly kind:"move";readonly blocks:readonly string[];readonly moves:readonly RichBlockMove[];readonly parent:string|null;readonly before:string|null}
 |{readonly kind:"unchanged"}
 |{readonly kind:"rejected";readonly reason:RichBlockMoveRejection};

/** Source container, nodes and start index when `blocks` are existing, movable, contiguous siblings in order. */
function rangeSource(model:RichPresentationModel,blocks:readonly string[]):{source:ElementNode;nodes:ElementNode[];start:number}|RichBlockMoveRejection{
 const nodes:ElementNode[]=[];for(const block of blocks){const node=model.nodes.get(block);if(!node)return "unknown_block";nodes.push(node);}
 if(nodes.length===0)return "unknown_block";
 for(const block of blocks)if(!isMovableBlock(model,block))return "not_movable";
 if(blocks.length>RICH_BLOCK_RANGE_MAX)return "too_many";
 const source=parentOf(model,blocks[0]!)!,current=elements(source),start=current.indexOf(nodes[0]!);
 for(let index=0;index<nodes.length;index++)if(current[start+index]!==nodes[index])return "not_movable";
 return {source,nodes,start};
}
/** Order the per-block moves so every intermediate document is grammar-legal too, because each native
 * step is admitted on its own: forward keeps the destination's lead line, reverse keeps the source's. */
function orderedMoves(model:RichPresentationModel,source:ElementNode,destination:ElementNode,blocks:readonly string[],parent:string|null,before:string|null):RichBlockMove[]|null{
 const forward=blocks.map(block=>({block,parent,before}));
 if(blocks.length===1)return forward;
 const reverse:RichBlockMove[]=[];
 for(let index=blocks.length-1;index>=0;index--)reverse.push({block:blocks[index]!,parent,before:index===blocks.length-1?before:blocks[index+1]!});
 const legal=(moves:readonly RichBlockMove[]):boolean=>{
  const lists=new Map<ElementNode,string[]>([[source,elements(source).map(id)],[destination,elements(destination).map(id)]]);
  for(const move of moves){
   const from=lists.get(source)!,to=lists.get(destination)!;from.splice(from.indexOf(move.block),1);
   to.splice(move.before===null?to.length:to.indexOf(move.before),0,move.block);
   for(const [container,children] of lists){
    if(children.length===0||container.type==="breditor/details"&&children.length===1)return false;
    if(LEAD_ITEMS.has(container.type)&&!isLead(model.nodes.get(children[0]!)))return false;
   }
  }
  return true;
 };
 return legal(forward)?forward:legal(reverse)?reverse:null;
}

/** Resolve one semantic drop target for a contiguous sibling range (see `richHandleBlocks`). Every
 * rule of `resolveRichBlockMove` applies to the range as a whole; a one-block range resolves exactly
 * like `resolveRichBlockMove`. */
export function resolveRichBlockRangeMove(model:RichPresentationModel,blocks:readonly string[],target:RichBlockDropTarget,policy:RichBlockMovePolicy="sibling-v1"):RichBlockRangeMoveResolution{
 const reject=(reason:RichBlockMoveRejection):RichBlockRangeMoveResolution=>({kind:"rejected",reason});
 if(model.view.readOnly===true)return reject("read_only");
 if(blocks.length===0||!blocks.every(block=>model.nodes.has(block))||!model.nodes.has(target.anchor))return reject("unknown_block");
 const range=rangeSource(model,blocks);if(typeof range==="string")return reject(range);
 const {source,nodes,start}=range;
 if(blocks.includes(target.anchor))return {kind:"unchanged"};
 if(blocks.some(block=>inside(model,target.anchor,block)))return reject("cyclic");
 if(!isMovableBlock(model,target.anchor))return reject("invalid_target");
 const destination=parentOf(model,target.anchor)!;
 if(source!==destination&&policy!=="flow-v1")return reject("cross_container");
 if(nodes.some(node=>!(ADMITS[destination.type]?.includes(node.type)??false)))return reject("grammar");
 // Final sibling order, computed without the moved range, decides lead and no-op rules.
 const moved=new Set(nodes),siblings=elements(destination).filter(child=>!moved.has(child)),anchorIndex=siblings.findIndex(child=>id(child)===target.anchor);
 const index=target.side==="before"?anchorIndex:anchorIndex+1,before=siblings[index],parent=parentId(model,destination);
 if(source===destination&&start===index)return {kind:"unchanged"};
 if(LEAD_ITEMS.has(destination.type)&&!isLead([...siblings.slice(0,index),...nodes,...siblings.slice(index)][0]))return reject("item_lead");
 if(source!==destination){
  const remaining=elements(source).filter(child=>!moved.has(child));
  if(remaining.length===0||source.type==="breditor/details"&&remaining.length===1)return reject("empties_source");
  if(LEAD_ITEMS.has(source.type)&&!isLead(remaining[0]))return reject("item_lead");
 }
 const beforeId=before?id(before):null,moves=orderedMoves(model,source,destination,blocks,parent,beforeId);
 if(!moves)return reject("item_lead");
 return {kind:"move",blocks:[...blocks],moves,parent,before:beforeId};
}

/** Resolve one semantic drop target to one retained-ID block move. */
export function resolveRichBlockMove(model:RichPresentationModel,block:string,target:RichBlockDropTarget,policy:RichBlockMovePolicy="sibling-v1"):RichBlockMoveResolution{
 const resolved=resolveRichBlockRangeMove(model,[block],target,policy);
 return resolved.kind==="move"?{kind:"move",parent:resolved.parent,before:resolved.before,move:resolved.moves[0]!}:resolved;
}

/** Keyboard sibling step for a contiguous range: one slot earlier (-1) or later (+1) inside its container. */
export function resolveRichBlockRangeStep(model:RichPresentationModel,blocks:readonly string[],direction:-1|1):RichBlockRangeMoveResolution{
 if(model.view.readOnly===true)return {kind:"rejected",reason:"read_only"};
 const range=rangeSource(model,blocks);if(typeof range==="string")return {kind:"rejected",reason:range};
 const other=elements(range.source)[direction<0?range.start-1:range.start+blocks.length];
 if(!other)return {kind:"rejected",reason:"boundary"};
 return resolveRichBlockRangeMove(model,blocks,{anchor:id(other),side:direction<0?"before":"after"},"sibling-v1");
}
/** Keyboard sibling swap: one slot earlier (-1) or later (+1) inside the same container. */
export function resolveRichBlockStep(model:RichPresentationModel,block:string,direction:-1|1):RichBlockMoveResolution{
 const resolved=resolveRichBlockRangeStep(model,[block],direction);
 return resolved.kind==="move"?{kind:"move",parent:resolved.parent,before:resolved.before,move:resolved.moves[0]!}:resolved;
}

export type RichLocatedBlockDropTarget=RichBlockDropTarget&{readonly parent:string|null;readonly before:string|null};
/** Every distinct admitted destination in document order; the keyboard "move mode" cycles these. */
export function richBlockDropTargets(model:RichPresentationModel,block:string,policy:RichBlockMovePolicy="sibling-v1"):readonly RichLocatedBlockDropTarget[]{
 return richBlockRangeDropTargets(model,[block],policy);
}
/** Every distinct admitted destination for a contiguous sibling range, in document order. */
export function richBlockRangeDropTargets(model:RichPresentationModel,blocks:readonly string[],policy:RichBlockMovePolicy="sibling-v1"):readonly RichLocatedBlockDropTarget[]{
 const result:RichLocatedBlockDropTarget[]=[],seen=new Set<string>();
 const walk=(parent:ElementNode):void=>{for(const child of elements(parent)){
  const anchor=id(child);
  for(const side of ["before","after"] as const){const resolved=resolveRichBlockRangeMove(model,blocks,{anchor,side},policy);if(resolved.kind!=="move")continue;const key=JSON.stringify([resolved.parent,resolved.before]);if(seen.has(key))continue;seen.add(key);result.push({anchor,side,parent:resolved.parent,before:resolved.before});}
  if(!blocks.includes(anchor))walk(child);
 }};
 walk(model.root);return result;
}

/** The block a caret or node selection "means" for whole-block moves: the lead line of a list or
 * task item stands for the item; a grid selection stands for its table. */
export function richSelectionBlock(model:RichPresentationModel):string|null{
 const s=model.view.selection;let block:string|undefined;
 if(s?.kind==="text")block=s.focus.block;else if(s?.kind==="node")block=s.block;
 else if(s?.kind==="grid"){for(const node of model.nodes.values())if(node.type==="breditor/table"&&node.properties["breditor/table-id"]===s.focus.table){block=id(node);break;}}
 return block===undefined?null:richHandleBlock(model,block);
}
/** Climb from any rendered block to the nearest movable block, preferring an item over its lead. */
export function richHandleBlock(model:RichPresentationModel,block:string):string|null{
 for(let current:string|undefined=block;current!==undefined;){
  const node=model.nodes.get(current),parent=model.parents.get(current);
  if(node&&isMovableBlock(model,current)){
   if(parent&&LEAD_ITEMS.has(parent.type)&&elements(parent)[0]===node&&isMovableBlock(model,id(parent)))return id(parent);
   return current;
  }
  current=parent&&parent!==model.root?id(parent):undefined;
 }
 return null;
}

/** `[child, container]` pairs from a block up to the document root. */
function climb(model:RichPresentationModel,block:string):{child:ElementNode;container:ElementNode}[]{
 const result:{child:ElementNode;container:ElementNode}[]=[];
 for(let node=model.nodes.get(block);node&&node!==model.root;){const container=parentOf(model,id(node));if(!container)break;result.push({child:node,container});node=container;}
 return result;
}
/** The contiguous sibling range a text selection across several blocks stands for, in document order:
 * the children of the lowest common container that hold the anchor and the focus, and every sibling
 * between them. Children that are not movable (table rows or cells) stand for their nearest movable
 * container. A selection inside one block, a caret, a node or a grid selection stands for
 * `richSelectionBlock` alone; an empty array means no movable block. A range longer than
 * `RICH_BLOCK_RANGE_MAX` is still returned so the planner can refuse it as `too_many`. */
export function richSelectionBlocks(model:RichPresentationModel):readonly string[]{
 const s=model.view.selection,single=():readonly string[]=>{const block=richSelectionBlock(model);return block===null?[]:[block];};
 if(s?.kind!=="text"||s.anchor.block===s.focus.block)return single();
 const anchor=climb(model,s.anchor.block),focus=climb(model,s.focus.block);
 for(const step of anchor){
  const other=focus.find(candidate=>candidate.container===step.container);if(!other)continue;
  const children=elements(step.container),from=children.indexOf(step.child),to=children.indexOf(other.child);
  const range=children.slice(Math.min(from,to),Math.max(from,to)+1).map(id);
  if(range.length===1){const block=richHandleBlock(model,range[0]!);return block===null?[]:[block];}
  // As with the caret, an item's lead line stands for the item: a range starting there moves the item.
  if(LEAD_ITEMS.has(step.container.type)&&Math.min(from,to)===0&&isMovableBlock(model,id(step.container)))return [id(step.container)];
  if(range.every(block=>isMovableBlock(model,block)))return range;
 }
 return single();
}
/** The blocks the handle on `block` carries: the selected range when `block` or one of its ancestors is
 * in it, otherwise `block` alone. */
export function richHandleBlocks(model:RichPresentationModel,block:string):readonly string[]{
 const range=richSelectionBlocks(model);
 if(range.length>1)for(let current:string|undefined=block;current!==undefined;){if(range.includes(current))return range;const parent=model.parents.get(current);current=parent&&parent!==model.root?id(parent):undefined;}
 return [block];
}
