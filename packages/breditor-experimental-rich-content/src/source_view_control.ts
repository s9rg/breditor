/**
 * Toolbar toggle for the opt-in HTML source view (docs/HTML_SOURCE_VIEW.md). The control's panel hosts the
 * borrowed {@link mountRichSourceView} panel: opening the toolbar panel exports the current document, Apply or
 * Cancel closes it, and Escape closes it like any toolbar panel. It authors nothing itself; the source host's
 * guarded whole-document paste is the only write. Editors mounted with `toolbar: none` use the same host through
 * `mountRichSourceView` directly.
 */
import type {ActionContext,ToolbarControl} from "./actions.js";
import type {RichSelectionPolicy} from "./core.js";
import {mountRichSourceView,type RichSourceViewOptions} from "./source_view.js";
import type {RichDocumentSourceHost} from "./source_view_types.js";
import type {RichControlPanelPort} from "./toolbar_control_view.js";

export interface RichSourceViewControlOptions extends Omit<RichSourceViewOptions,"onClose"> {
 /** Toolbar button and panel label (default "HTML source"). */
 label?:string;
 /** Called after the panel closes (Apply, Cancel or Escape). */
 onClose?:()=>void;
}
export const richSourceViewControlId="breditor-source-view";
/**
 * The control panel body shared by the local and shared controls. `source` is read lazily, after the editor
 * that owns the control is mounted.
 */
export function richSourceViewPanel(source:()=>RichDocumentSourceHost,options:RichSourceViewControlOptions={}):(body:HTMLElement,port:RichControlPanelPort)=>void{
 return (body,port)=>{
  let view:ReturnType<typeof mountRichSourceView>|undefined;
  const details=body.closest("details");
  const close=()=>{port.close();options.onClose?.();};
  const mount=()=>view??=mountRichSourceView(body,source(),{label:options.label??"HTML source",
   ...(options.onError?{onError:options.onError}:{}),
   // The panel closes itself (and so calls onClose) after a successful apply, before onApply.
   ...(options.onApply?{onApply:options.onApply}:{}),
   ...(options.editorAids!==undefined?{editorAids:options.editorAids}:{}),
   ...(options.oneStepApply!==undefined?{oneStepApply:options.oneStepApply}:{}),
   onClose:close});
  const toggle=()=>{
   if(port.signal.aborted)return;
   try{
    if(details?.open){const panel=mount();if(!panel.state().open)panel.open();}
    else if(view?.state().open)view.cancel();
   }catch(error){
    // An export refusal (busy, composing, closed) closes the panel and is reported, never thrown from the event.
    port.close();try{options.onError?.(error);}catch{/* Reporting cannot change editor state. */}
   }
  };
  details?.addEventListener("toggle",toggle,{signal:port.signal});
  port.signal.addEventListener("abort",()=>{view?.dispose();view=undefined;},{once:true});
 };
}
/**
 * Whether the control is usable. The source is resolved lazily: before the owning editor finishes mounting it
 * cannot be read yet, so the control stays enabled and the panel reads it on first open.
 */
export function richSourceViewAvailable(source:()=>RichDocumentSourceHost):boolean{
 let host:RichDocumentSourceHost;
 try{host=source();}catch{return true;}
 if(!host)return true;
 return host.sourceState().available;
}
/**
 * Local editors mounted with `clipboardInterchange`: document-selection editors (`selectionEditing: "document-v1"`,
 * the default type parameter) and ordinary editors (`createRichSourceViewControl<"original">(…)`).
 */
export function createRichSourceViewControl<P extends RichSelectionPolicy="document-v1">(source:()=>RichDocumentSourceHost,options:RichSourceViewControlOptions={}):ToolbarControl<P>{
 return Object.freeze({id:richSourceViewControlId,label:options.label??"HTML source",readOnlySafe:true,
  enabled:(_context:ActionContext<P>)=>richSourceViewAvailable(source),
  command:()=>null,panel:richSourceViewPanel(source,options)});
}
