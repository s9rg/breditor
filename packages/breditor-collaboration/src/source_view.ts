/**
 * Toolbar toggle for the opt-in HTML source view over a shared document editor (docs/HTML_SOURCE_VIEW.md).
 * The panel and every guard come from @breditor/experimental-rich-content; Apply is the shared editor's one
 * guarded whole-document paste (document-selection editors) or replacement (ordinary editors). Editors mounted with `toolbar: none` use `documentSource()` directly.
 */
import {richSourceViewPanel,richSourceViewAvailable,richSourceViewControlId,type RichSourceViewControlOptions} from "@breditor/experimental-rich-content/rendering";
import type {RichDocumentSourceHost} from "@breditor/experimental-rich-content";
import type {SharedToolbarControl} from "./actions.js";
import type {SharedSelectionPolicy} from "./types.js";
/** Document-selection editors use the default type parameter; ordinary editors `createSharedSourceViewControl<"original">(…)`. */
export function createSharedSourceViewControl<P extends SharedSelectionPolicy="document-v1">(source:()=>RichDocumentSourceHost,options:RichSourceViewControlOptions={}):SharedToolbarControl<P>{
 return Object.freeze({id:richSourceViewControlId,label:options.label??"HTML source",readOnlySafe:true,
  enabled:()=>richSourceViewAvailable(source),
  run:()=>{},panel:richSourceViewPanel(source,options)});
}
