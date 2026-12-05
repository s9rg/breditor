import type {RichCoreEditor,RichSelectionPolicy} from "./core.js";
import {id,isProse,property,type ElementNode,type RichPresentationModel} from "./model.js";

type CoverageReader=Pick<RichCoreEditor<RichSelectionPolicy>,"supportsSelectionFormatting"|"selectionCoverage">;
// Both local command groups and shared dispatches admit at most 64 steps.
const maxSteps=64;
const proseByView=new WeakMap<RichPresentationModel,readonly ElementNode[]>();

export function isMultiBlockKindRange(model:RichPresentationModel,general=model.view.rangeEditing==="general-v1"):boolean {
 const selection=model.view.selection;
 return general&&selection?.kind==="text"&&selection.anchor.block!==selection.focus.block;
}

/** Use the native range's document ordering and membership, including enclosed empty paragraphs. */
export function rangeBlockKindTargets(model:RichPresentationModel,core:CoverageReader|undefined,level:number|null):readonly string[] {
 const selection=model.view.selection;
 if(!isMultiBlockKindRange(model,true)||selection?.kind!=="text"||core?.supportsSelectionFormatting?.()!==true||!core.selectionCoverage)return [];
 let prose=proseByView.get(model);
 if(prose===undefined){
  let coverage;
  try{coverage=core.selectionCoverage("selection");}
  catch(error){
   // An over-budget coverage read disables only these controls. Unexpected native failures still propagate.
   const code=typeof error==="object"&&error!==null&&"code" in error?error.code:undefined;
   if(code!=="breditor_rich.coverage_read"&&error!=="contract violation: selection coverage encoding"&&
    error!=="contract violation: document coverage encoding")throw error;
  }
  if(coverage?.scope!=="text"){
   proseByView.set(model,[]);
   return [];
  }
  prose=coverage.text.flatMap(({block,start,end})=>{
   if(start===end&&(block===selection.anchor.block||block===selection.focus.block))return [];
   const node=model.nodes.get(block);
   return node&&isProse(node)?[node]:[];
  });
  proseByView.set(model,prose);
 }
 const changed=prose.flatMap(node=>{
  const block=id(node);
  if(level===null)return node.type==="breditor/heading"?[block]:[];
  const parent=model.parents.get(block)?.type;
  if(parent==="breditor/image"||parent==="breditor/table"||property(node,"level")===level)return [];
  return [block];
 });
 return changed.length<=maxSteps?changed:[];
}
