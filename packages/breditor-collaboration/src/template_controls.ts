import {templateControlDefinitions} from "@breditor/experimental-rich-content/rendering";
import type {SharedToolbarControl} from "./actions.js";
import type {SharedRichEditor} from "./core.js";
import type {SharedSelectionPolicy} from "./types.js";

export function sharedTemplateToolbarControls<P extends SharedSelectionPolicy>(core:SharedRichEditor<P>):readonly SharedToolbarControl<P>[] {
 if(!core.supportsTemplates())return [];
 return templateControlDefinitions().map(definition=>({
  id:definition.id,label:definition.label,owner:core,
  ...(definition.fields?{fields:definition.fields}:{}),
  ...(definition.read?{read:context=>definition.read!(context.model)}:{}),
  enabled:context=>context.core===core&&definition.enabled(context.model),
  run(context,_value,values={}){
   if(context.core!==core)throw new Error("Template toolbar belongs to a different Rust owner");
   const command=definition.command(context.model,values,context.allocate);
   if(!command)return;
   const {revision}=context;
   switch(command.kind){
    case "insertMergeField":{
     const {selection,name,label,default:fallback}=command.data;
     core.insertMergeField(selection,name,label,fallback,revision);
     break;
    }
    case "setMergeField":{
     const {selection,name,label,default:fallback}=command.data;
     core.setMergeField(selection,name,label,fallback,revision);
     break;
    }
    case "wrapTemplateSlot":{
     const {first,last,wrapper,name,label,required}=command.data;
     core.wrapTemplateSlot(first,last,wrapper,name,label,required,revision);
     break;
    }
    case "setTemplateSlot":{
     const {slot,name,label,required}=command.data;
     core.setTemplateSlot(slot,name,label,required,revision);
     break;
    }
    case "unwrapTemplateSlot":
     core.unwrapTemplateSlot(command.data.slot,revision);
   }
  },
 }));
}
