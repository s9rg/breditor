import {crossReferenceControlDefinitions} from "@breditor/experimental-rich-content/rendering";
import type {SharedToolbarControl} from "./actions.js";
import type {SharedRichEditor} from "./core.js";
import type {SharedSelectionPolicy} from "./types.js";

/** The stock local cross-reference forms, run as shared commands on the opt-in V6 owner. */
export function sharedCrossReferenceToolbarControls<P extends SharedSelectionPolicy>(core:SharedRichEditor<P>):readonly SharedToolbarControl<P>[] {
 if(!core.supportsCrossReferences())return [];
 return crossReferenceControlDefinitions(core.crossReferenceVersion?.()===2?2:1).map(definition=>({
  id:definition.id,label:definition.label,owner:core,
  ...(definition.fields?{fields:definition.fields}:{}),
  ...(definition.read?{read:context=>definition.read!(context.model)}:{}),
  enabled:context=>context.core===core&&definition.enabled(context.model),
  run(context,_value,values={}){
   if(context.core!==core)throw new Error("Cross-reference toolbar belongs to a different Rust owner");
   const command=definition.command(context.model,values);
   if(!command)return;
   const {revision}=context;
   switch(command.kind){
    case "insertCrossReference":
     core.insertCrossReference(command.data.selection,"target" in command.data?{target:command.data.target}:command.data.heading,command.data.display,revision);
     break;
    case "setCrossReference":
     core.setCrossReference(command.data.selection,"target" in command.data?{target:command.data.target}:command.data.heading,command.data.display,revision);
     break;
    case "updateCrossReferences":
     core.updateCrossReferences(revision);
   }
  },
 }));
}
