/** UI eligibility only. Rust derives every destination, scope, insertion and history recipe. */
import type {RichCommand,RichCoreEditor,RichSelectionPolicy} from "./core.js";
import {atomEditEntry} from "./atom_arrow_navigation.js";
import {text,type RichPresentationModel} from "./model.js";
import type {ToolbarControl} from "./actions.js";
export function selectedFlowAtom(value:RichPresentationModel):boolean{
 const s=value.view.selection,n=s?.kind==="node"?value.nodes.get(s.block):undefined;
 return !!n&&["breditor/image","breditor/table","breditor/horizontal-rule","breditor/page-break","breditor/table-of-contents","breditor/html-comment","breditor/embed","breditor/custom-block"].includes(n.type);
}
/**
 * Whether the document holds only hidden tables (tables with no visible row or column, rendered as placeholders). Rust
 * refuses to select a hidden table and every flow-navigation command needs a visible stop, so such a document has no
 * caret, selection or arrow route back to text; the controllers recover it by inserting a paragraph at its end.
 */
export function hiddenOnlyDocument(value:RichPresentationModel):boolean{
 const children=value.root.children;
 return children.length>0&&children.every(child=>child.kind==="element"&&isHiddenTable(value,String(child.properties["breditor/block-id"])));
}
/** Whether `block` is a table with no visible row or column (rendered as a placeholder; Rust never selects it). */
export function isHiddenTable(value:RichPresentationModel,block:string):boolean{
 const node=value.nodes.get(block);if(node?.type!=="breditor/table")return false;
 const table=String(node.properties["breditor/table-id"]),geometry=value.view.tables.find(candidate=>candidate.id===table);
 return !geometry||geometry.hidden;
}
/** A ranged/grid/interior selection belongs to another command; never silently collapse it. */
export function flowEdgeEligible(value:RichPresentationModel,movement:"before"|"after"):boolean{
 const s=value.view.selection;if(s?.kind==="node")return true;
 if(s?.kind!=="text"||s.anchor.block!==s.focus.block||s.anchor.offset!==s.focus.offset)return false;
 const n=value.nodes.get(s.focus.block);return !!n&&s.focus.offset===String(movement==="before"?0:text(n).length);
}
/** Optional explicit controls, also usable by V1 hosts without changing its stock toolbar. */
export function createFlowNavigationControls<P extends RichSelectionPolicy="original">(core:RichCoreEditor<P>):readonly ToolbarControl<P>[]{
 const controls:ToolbarControl<P>[]=[];
 for(const movement of ["before","after"] as const){
  controls.push({id:`flow-${movement}`,label:movement==="before"?"Previous block":"Next block",owner:core,readOnlySafe:true,
   enabled:c=>core.supportsFlowNavigation?.()===true&&flowEdgeEligible(c.model,movement),command:()=>({kind:"navigateFlow",data:{movement}})});
  controls.push({id:`paragraph-${movement}`,label:`Paragraph ${movement}`,owner:core,
   enabled:c=>core.supportsFlowNavigation?.()===true&&selectedFlowAtom(c.model),command:c=>({kind:"insertParagraphAdjacent",data:{paragraph:c.allocate("p"),side:movement}})});
 }
 // F2's pointer and menu route (Mac laptops need Fn for F2): enter the selected image's caption or table's cells.
 controls.push({id:"edit-inside",label:"Edit caption or cells",owner:core,readOnlySafe:true,
  enabled:c=>core.supportsFlowNavigation?.()===true&&atomEditEntry(c.model)!==null,command:c=>(atomEditEntry(c.model)?.commands[0] as RichCommand|undefined)??null});
 return Object.freeze(controls);
}
