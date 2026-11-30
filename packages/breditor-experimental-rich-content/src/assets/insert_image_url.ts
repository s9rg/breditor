import type {FlowDraft,FlowPosition} from "../core.js";
import type {RichDomEditor} from "../controller.js";
import {checkImageUrlSignal,checkRichImageUrl,checkRichImageUrlAlt,loadRichImageUrl,RichImageUrlError,type RichCheckedImageUrlPolicy,type RichImageUrlRequest} from "./image_url.js";

/** The local asset port: `RichAssetStore` satisfies it. Ingestion admits (decodes) and durably stores the bytes. */
export interface RichImageUrlAssetStore {ingest(file:Blob):Promise<{readonly asset:string;readonly width:number;readonly height:number}>}
type LocalImageUrlEditor=Pick<RichDomEditor,"view"|"execute">;

/**
 * Insert one image from a URL under an explicit fetch policy: check the URL, load the bytes through the
 * host loader, verify them, ingest them as a host asset, then run one guarded `insertBlocks` command
 * (one Undo step). The document stores the asset reference, never the URL. A refusal at any step leaves
 * the document unchanged; bytes already ingested stay exportable like any other admitted asset.
 *
 * `revision`, when given, also refuses the insertion if any other edit published while the image loaded.
 */
export async function insertImageFromUrl(editor:LocalImageUrlEditor,store:RichImageUrlAssetStore,policy:RichCheckedImageUrlPolicy|undefined,
 request:RichImageUrlRequest,position:FlowPosition,revision?:string):Promise<{readonly asset:string;readonly width:number;readonly height:number;readonly url:string}>{
 const {url:source,alt:input,signal}={...request},url=checkRichImageUrl(source,policy),alt=checkRichImageUrlAlt(input),checked=policy!;
 const before=editor.view();
 if(before.readOnly===true)throw new RichImageUrlError("read_only","The rich editor is read-only");
 if(revision!==undefined&&before.revision!==revision)throw new RichImageUrlError("stale","The image request was prepared from an older revision");
 // Clone the target before asynchronous work; callers cannot mutate prepared intent.
 const target=structuredClone(position),blob=await loadRichImageUrl(url,checked,signal);
 let stored:{readonly asset:string;readonly width:number;readonly height:number};
 try{stored=await store.ingest(blob);}
 catch(error){checkImageUrlSignal(signal);throw new RichImageUrlError("raster","The image failed admission or storage",{cause:error});}
 checkImageUrlSignal(signal);
 const now=editor.view();
 if(now.readOnly===true||now.readOnlyRevision!==before.readOnlyRevision)throw new RichImageUrlError("read_only","Editing policy changed before image insertion");
 if(revision!==undefined&&now.revision!==revision)throw new RichImageUrlError("stale","The document changed while the image loaded");
 const prefix=`url:${crypto.randomUUID()}`,block:FlowDraft={kind:"image",block:`${prefix}:block`,image:`${prefix}:image`,asset:stored.asset,
  generation:`${prefix}:generation`,alt,size:{width:stored.width,height:stored.height},caption:null};
 // Rust revalidates the stable position (and, with `revision`, the exact observed revision) atomically.
 editor.execute({kind:"insertBlocks",data:{position:target,blocks:[block]}},false,revision);
 return Object.freeze({asset:stored.asset,width:stored.width,height:stored.height,url});
}
