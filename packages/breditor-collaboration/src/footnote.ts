/**
 * Shared footnote controls for the opt-in `breditor-footnote/footnote` typed inline extension
 * (docs/FOOTNOTES.md). The same DOM-free control semantics as the local editor
 * (`footnoteControls`); each intent publishes the existing generic shared `set_format` commands in
 * one dispatch, which is one writer-local history group (one Undo step). Concurrent edits of one
 * note converge like every valued format: per character, the highest causal stamp wins, and a
 * reference is one grapheme, so peers converge on one whole note.
 */
import {footnoteControls,footnoteFormat,footnoteFormOpener,richInlinePresentationHasFootnotes,type FootnoteControlOptions,type RichInlinePresentation} from "@breditor/experimental-rich-content/rendering";
import type {SharedRichEditor} from "./core.js";
import type {ActionContext,SharedToolbarControl} from "./actions.js";
import type {SharedCommand,SharedSelectionPolicy} from "./types.js";

/** Removal literal: `set_format` with `enabled:false` needs an admitted value; removal is by kind. */
const removal=footnoteFormat({id:"removed",text:"removed"});
/** Owner-bound shared **Footnote** and **Remove footnote** controls; append them to a shared toolbar. */
export function sharedFootnoteToolbarControls<P extends SharedSelectionPolicy="original">(core:SharedRichEditor<P>,presentation:RichInlinePresentation,options:FootnoteControlOptions={}):readonly SharedToolbarControl<P>[]{
 return footnoteControls(core,richInlinePresentationHasFootnotes(presentation),options).map(spec=>{
  const form=spec.fields?footnoteFormOpener():undefined;
  return {id:spec.id,label:spec.label,owner:core,...(spec.fields?{fields:spec.fields}:{}),...(form?{attach:form.attach,open:form.open}:{}),
   read:(context:ActionContext<P>)=>spec.read(context.model as never),
   enabled:(context:ActionContext<P>)=>spec.enabled(context.model as never),
   run(context:ActionContext<P>,_value?:string,fields:Readonly<Record<string,string>>={}){
    if(context.core!==core)throw Error("Footnote control belongs to a different Rust owner");
    const intent=spec.intent(context.model as never,fields);if(!intent)return;
    const format=intent.footnote===null?removal:footnoteFormat(intent.footnote);
    const commands:SharedCommand[]=intent.targets.map(target=>({kind:"set_format" as const,data:{block:target.block,offset:Number(target.start),length:Number(target.end)-Number(target.start),format,enabled:intent.footnote!==null}}));
    core.dispatch({commands},context.revision);
   }} satisfies SharedToolbarControl<P>;
 });
}
