import type {ClipboardInput} from "./clipboard_interchange.js";
import type {RichClipboardTransfer} from "./core.js";
import type {RichPresentationModel} from "./model.js";
import type {RichToolbarField} from "./toolbar_control_view.js";

/** A host-named starter in the mounted owner's native rich flow clipboard format. */
export interface RichStarterTemplate {
 readonly id:string;
 readonly label:string;
 readonly clipboardJson:string;
}

type ClipboardOwner={supportsClipboardInterchange?():boolean;validateClipboard?(clipboardJson:string):RichClipboardTransfer};

export function canInsertStarterTemplate({view}:RichPresentationModel):boolean {
 const selection=view.selection?.kind;
 return view.readOnly!==true&&view.restricted?.selectionEditable!==false&&selection!=="document"&&selection!=="grid";
}

/** Snapshots native-admitted flow records for the mounted toolbar. */
export function prepareRichStarterTemplates(entries:readonly RichStarterTemplate[]|undefined,owner:ClipboardOwner){
 if(entries===undefined)return;
 if(!Array.isArray(entries))throw new TypeError("Starter templates must be an array");
 if(!entries.length)return;
 if(owner.supportsClipboardInterchange?.()!==true||!owner.validateClipboard)throw new Error("Starter templates require matching native clipboard admission");
 const inputs=new Map<string,ClipboardInput>(),options:{value:string;label:string}[]=[];
 for(const entry of entries){
  if(!entry||typeof entry.id!=="string"||!entry.id.trim()||typeof entry.label!=="string"||!entry.label.trim()||typeof entry.clipboardJson!=="string")throw new TypeError("Each starter template needs an ID, label, and native clipboard JSON");
  if(inputs.has(entry.id))throw new TypeError("Starter template IDs must be unique");
  const transfer=owner.validateClipboard(entry.clipboardJson);
  if(transfer.kind!=="flow")throw new TypeError("Starter templates require rich flow clipboard records");
  inputs.set(entry.id,{fragment:transfer.structuredJson,plain:transfer.plainText,formats:[]});
  options.push({value:entry.id,label:entry.label});
 }
 const fields:readonly RichToolbarField[]=[{id:"template",label:"Template",type:"select",options}];
 return {
  control:{id:"insert-template",label:"Insert template",fields,enabled:({model}:{model:RichPresentationModel})=>canInsertStarterTemplate(model)},
  input:(id:string|undefined)=>id===undefined?undefined:inputs.get(id),
 };
}
