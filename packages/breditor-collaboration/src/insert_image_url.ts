import {randomUuid} from "@breditor/experimental-rich-content/rendering";
/**
 * Shared "Image from URL" (docs/IMAGE_URL_INSERTION.md): the same host fetch policy and verification as the
 * local editor, then one guarded `insert_blocks` batch at the revision current when the bytes are ready. No new
 * replicated command: the document receives an ordinary image node with a host asset reference.
 */
import {richImageUrlIngestRefusal,checkRichImageUrl,checkRichImageUrlAlt,loadRichImageUrl,richImageUrlAnchorHolds,richImageUrlControlSpec,RichImageUrlError,defaultRichUi,type RichCheckedImageUrlPolicy,type RichImageUrlRequest,type RichImageUrlControlSpec,type RichImageUrlPicker,type RichUiLocale} from "@breditor/experimental-rich-content";
import type {SharedRichEditor} from "./core.js";
import {imageNode,positionAfter,type ActionContext,type SharedToolbarControl} from "./actions.js";
import {SharedEditorError} from "./shared_editor_error.js";
import {insertedImageDisplaySize,type SharedAssetStore} from "./insert_image_files.js";
import type {SharedSelectionPolicy} from "./types.js";

const signalAborted=(signal:AbortSignal|undefined)=>{if(signal?.aborted)throw new DOMException("Image URL insertion was cancelled","AbortError");};
/**
 * Check, load, verify and ingest one image URL, then publish one guarded batch (one Undo step).
 *
 * The intent is the position's retained block identities (`positionAfter` ids), read at `revision`: an intent
 * already stale when called is refused before loading. Loading and storage hold nothing, so remote publications
 * keep arriving and local typing continues. When the bytes are stored, the anchor is re-resolved in the current
 * document and the batch is dispatched synchronously, guarded at the current revision. A deleted or moved-out
 * anchor is refused as `stale` and publishes nothing. Ingested bytes are never deleted.
 */
export async function insertSharedImageFromUrl<P extends SharedSelectionPolicy>(core:SharedRichEditor<P>,store:SharedAssetStore,policy:RichCheckedImageUrlPolicy|undefined,
 request:RichImageUrlRequest,position:{parent:string|null;before:string|null},revision=core.view().revision):Promise<{readonly asset:string;readonly width:number;readonly height:number;readonly url:string}>{
 const {url:source,alt:input,signal}={...request},url=checkRichImageUrl(source,policy),alt=checkRichImageUrlAlt(input),checked=policy!,target=structuredClone(position);
 if(core.view().revision!==revision)throw new RichImageUrlError("stale","The image request was prepared from an older shared publication");
 if(core.view().readOnly===true)throw new RichImageUrlError("read_only","The shared editor is read-only");
 const blob=await loadRichImageUrl(url,checked,signal);
 let stored:{asset:string;width:number;height:number};
 try{stored=await store.ingest(blob);}
 catch(error){signalAborted(signal);throw new RichImageUrlError(richImageUrlIngestRefusal(error),"The image failed admission or storage",{cause:error});}
 signalAborted(signal);
 const now=core.view();
 if(now.readOnly===true)throw new RichImageUrlError("read_only","The shared editor became read-only");
 if(!richImageUrlAnchorHolds(now.documentJson,target.parent,target.before))throw new RichImageUrlError("stale","The image insertion point was deleted or moved while the image loaded");
 const prefix=`url:${randomUuid()}`,described=imageNode(`${prefix}:b`,`${prefix}:i`,stored.asset,`${prefix}:g`,alt.kind==="description"?alt.text:"",undefined,insertedImageDisplaySize(stored.width,stored.height));
 const node=alt.kind==="decorative"?{...described,properties:{...described.properties,"breditor/decorative":true}}:described;
 // Synchronous: nothing can publish between this observation and the guarded dispatch.
 try{core.dispatch({commands:[{kind:"insert_blocks",data:{...target,nodes:[node]}}]},now.revision);}
 catch(error){
  if(error instanceof SharedEditorError&&error.code==="stale_observation"||!richImageUrlAnchorHolds(core.view().documentJson,target.parent,target.before))throw new RichImageUrlError("stale","The image insertion point no longer accepts the image",{cause:error});
  throw error;
 }
 return Object.freeze({asset:stored.asset,width:stored.width,height:stored.height,url});
}
/** What a shared session lends its "Image from URL" control; the intent itself always uses the context's own core. */
export interface SharedImageUrlHost<P extends SharedSelectionPolicy> {
 readonly store:SharedAssetStore;
 readonly policy:RichCheckedImageUrlPolicy;
 readonly picker?:RichImageUrlPicker;
 /** The editor status line and its catalog, once mounted. */
 chrome():{readonly status:HTMLElement;uiLocale():RichUiLocale}|undefined;
 onError?(error:unknown):void;
}
/** The shared toolbar control: the intent's position and revision are captured when the form is submitted. */
export function sharedImageUrlControl<P extends SharedSelectionPolicy="original">(host:SharedImageUrlHost<P>):{readonly control:SharedToolbarControl<P>;readonly spec:RichImageUrlControlSpec<ActionContext<P>>}{
 const spec=richImageUrlControlSpec<ActionContext<P>>({
  check(request){checkRichImageUrl(request.url,host.policy);checkRichImageUrlAlt(request.alt);},
  insert(context,request){return insertSharedImageFromUrl(context.core,host.store,host.policy,request,positionAfter(context),context.revision);},
  announce(message){const chrome=host.chrome();if(chrome)chrome.status.textContent=message;},
  report(error){const chrome=host.chrome();if(chrome){const ui=chrome.uiLocale();chrome.status.textContent=ui.describe(error,String(error));}try{host.onError?.(error);}catch{/* A callback cannot rewind committed state. */}},
  ui:()=>host.chrome()?.uiLocale()??defaultRichUi,
 },host);
 const control:SharedToolbarControl<P>=Object.freeze({id:spec.id,label:spec.label,fields:spec.fields,read:(context:ActionContext<P>)=>spec.read(context),
  enabled:(context:ActionContext<P>)=>context.model.view.readOnly!==true&&context.model.view.selection?.kind!=="document",
  attach:(port:Parameters<RichImageUrlControlSpec<ActionContext<P>>["attach"]>[0])=>spec.attach(port),open:()=>spec.open(),...(spec.assist?{assist:spec.assist}:{}),
  run:(context:ActionContext<P>,_value?:string,fields:Readonly<Record<string,string>>={})=>spec.start(context,fields)});
 return Object.freeze({control,spec});
}
