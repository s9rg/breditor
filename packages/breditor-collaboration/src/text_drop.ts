// Lower one planned same-editor inline drop to ONE guarded shared batch. The batch deletes the source
// range (move only) and inserts its exact runs (text, formats and mentions) at the target with the
// existing `replace_text_range` command; Rust stages the commands in order against the planned
// revision and adopts the group only if every part is admitted, so it is one writer-local Undo step.
// Like the local native `dropText`, source endpoints inside a mention expand outward and a target
// inside one moves to its nearest edge; the target offset is then mapped through the deletion.
import {richTextDropRuns,snapRichTextDropSource,snapRichTextDropTarget,type RichPresentationModel,type RichTextDrop} from "@breditor/experimental-rich-content/rendering";
import type {RichPoint} from "@breditor/experimental-rich-content/rendering";
import type {SharedCommand,SharedDispatch} from "./types.js";

/** One planned drop as a `replace_text_range` batch that selects the dropped runs. */
export function sharedTextDrop(model:RichPresentationModel,drop:RichTextDrop):SharedDispatch{
 const source=snapRichTextDropSource(model,drop.source),target=snapRichTextDropTarget(model,drop.target),effect=drop.effect;
 const block=source.anchor.block,a=Number(source.anchor.offset),f=Number(source.focus.offset);
 const start=Math.min(a,f),end=Math.max(a,f),same=target.block===block;let at=Number(target.offset);
 if(same&&at>start&&at<end)throw new RangeError("A text drop target cannot lie inside its own source range");
 const runs=richTextDropRuns(model,source).map(run=>({text:run.text,formats:run.formats}));
 const length=runs.reduce((sum,run)=>sum+run.text.length,0),point=(id:string,offset:number):RichPoint=>({block:id,offset:String(offset),affinity:"after"});
 const commands:SharedCommand[]=[];
 if(effect==="move"){
  commands.push({kind:"replace_text_range",data:{anchor:point(block,start),focus:point(block,end),runs:[]}});
  if(same&&at>=end)at-=end-start;
 }
 commands.push({kind:"replace_text_range",data:{anchor:point(target.block,at),focus:point(target.block,at),runs}});
 return {commands,selectionUpdate:{kind:"set",value:{kind:"text",anchor:point(target.block,at),focus:point(target.block,at+length)}}};
}
