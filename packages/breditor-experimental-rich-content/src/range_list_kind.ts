// Cross-parent list conversion (docs/SELECT_ALL.md): a text range whose endpoints have different parents.
import {id,isProse,type ElementNode,type RichPresentationModel} from "./model.js";

/** One step of a cross-parent list conversion. Hosts lower it to their own native commands. */
export type RichListConversionStep=
 |{readonly kind:"wrap";readonly first:string;readonly last:string;readonly items:number}
 |{readonly kind:"setKind";readonly list:string};
const lists=new Set(["breditor/bullet-list","breditor/ordered-list"]);
// Parents whose prose children may be wrapped in a list (list items are handled as their list).
const wrappable=new Set(["breditor/document","breditor/blockquote","breditor/details","breditor/html-block"]);
// Both local command groups and shared dispatches admit at most 64 steps.
const maxSteps=64;

/**
 * Plan one cross-parent list conversion of the current text range, or null when it is not one.
 *
 * Every covered prose block ends up in a list of the requested kind:
 * - a covered list-item body changes its list's kind (`setKind`, skipped when the list already has it);
 * - every maximal run of adjacent covered prose siblings outside a list is wrapped (`wrap`, one item per block).
 *
 * The steps are applied as ONE atomic native group (one Undo step). Separate lists stay separate. Any covered
 * block that is not prose (code, captions, cells, section summaries, titles, task heads) refuses the whole
 * conversion (null), so a partial conversion is never planned. A range inside one parent is not cross-parent.
 */
export function crossParentListSteps(model:RichPresentationModel,ordered:boolean):readonly RichListConversionStep[]|null {
 const selection=model.view.selection;if(selection?.kind!=="text")return null;
 const a=model.textBlocks.findIndex(node=>id(node)===selection.anchor.block),f=model.textBlocks.findIndex(node=>id(node)===selection.focus.block);
 if(a<0||f<0)return null;
 const covered=model.textBlocks.slice(Math.min(a,f),Math.max(a,f)+1);
 const first=covered[0],last=covered[covered.length-1];
 if(!first||!last||model.parents.get(id(first))===model.parents.get(id(last)))return null;
 const kind=ordered?"breditor/ordered-list":"breditor/bullet-list";
 const steps:RichListConversionStep[]=[],changed=new Set<string>();
 let run:{parent:ElementNode;first:string;last:string;items:number;index:number}|undefined;
 const close=()=>{if(run)steps.push({kind:"wrap",first:run.first,last:run.last,items:run.items});run=undefined;};
 for(const node of covered){
  if(!isProse(node))return null;
  const parent=model.parents.get(id(node));if(!parent)return null;
  // Any prose block of a list item (its head or a later block) is converted with its list.
  if(parent.type==="breditor/list-item"){
   close();
   const list=model.parents.get(id(parent));if(!list||!lists.has(list.type))return null;
   if(list.type!==kind&&!changed.has(id(list))){changed.add(id(list));steps.push({kind:"setKind",list:id(list)});}
   continue;
  }
  if(!wrappable.has(parent.type))return null;
  const index=parent.children.indexOf(node);
  if(run&&run.parent===parent&&run.index+1===index){run.last=id(node);run.items++;run.index=index;continue;}
  close();run={parent,first:id(node),last:id(node),items:1,index};
 }
 close();
 return steps.length&&steps.length<=maxSteps?Object.freeze(steps):null;
}
