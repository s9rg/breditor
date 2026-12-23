import {randomUuid} from "../random_uuid.js";
import type {FlowDraft,FlowPosition} from "../core.js";
import type {RichDomEditor} from "../controller.js";
import {insertedImageDisplaySize} from "./display_size.js";
import {richImageUrlIngestRefusal,checkImageUrlSignal,checkRichImageUrl,checkRichImageUrlAlt,loadRichImageUrl,richImageUrlAnchorHolds,RichImageUrlError,type RichCheckedImageUrlPolicy,type RichImageUrlRequest} from "./image_url.js";

/** The local asset port: `RichAssetStore` satisfies it. Ingestion admits (decodes) and durably stores the bytes. */
export interface RichImageUrlAssetStore {ingest(file:Blob):Promise<{readonly asset:string;readonly width:number;readonly height:number}>}
type LocalImageUrlEditor=Pick<RichDomEditor,"view"|"execute">;

/** The retained anchor of a local flow position: its container (`"any"` for a table cell) and `before` block. */
function anchorOf(position:FlowPosition):[string|null|"any",string|null]{
 const parent=position.parent;
 return [parent.kind==="document"?null:parent.kind==="cell"?"any":parent.block,position.before];
}
/**
 * Insert one image from a URL under an explicit fetch policy: check the URL, load the bytes through the
 * host loader, verify them, ingest them as a host asset, then run one `insertBlocks` command (one Undo step)
 * at the *current* revision. The document stores the asset reference, never the URL.
 *
 * The intent is the position's retained block identities, not a revision: typing or other edits during the
 * load do not refuse it. Only an anchor that was deleted or moved out (or a read-only change) refuses it,
 * before anything is published. Bytes already ingested stay exportable like any other admitted asset.
 */
export async function insertImageFromUrl(editor:LocalImageUrlEditor,store:RichImageUrlAssetStore,policy:RichCheckedImageUrlPolicy|undefined,
 request:RichImageUrlRequest,position:FlowPosition):Promise<{readonly asset:string;readonly width:number;readonly height:number;readonly url:string}>{
 const {url:source,alt:input,signal}={...request},url=checkRichImageUrl(source,policy),alt=checkRichImageUrlAlt(input),checked=policy!;
 const before=editor.view();
 if(before.readOnly===true)throw new RichImageUrlError("read_only","The rich editor is read-only");
 // Clone the target before asynchronous work; callers cannot mutate prepared intent.
 const target=structuredClone(position),[parent,anchor]=anchorOf(target);
 if(!richImageUrlAnchorHolds(before.documentJson,parent,anchor))throw new RichImageUrlError("stale","The image insertion point no longer exists");
 const blob=await loadRichImageUrl(url,checked,signal);
 let stored:{readonly asset:string;readonly width:number;readonly height:number};
 try{stored=await store.ingest(blob);}
 catch(error){checkImageUrlSignal(signal);throw new RichImageUrlError(richImageUrlIngestRefusal(error),"The image failed admission or storage",{cause:error});}
 checkImageUrlSignal(signal);
 const now=editor.view();
 if(now.readOnly===true||now.readOnlyRevision!==before.readOnlyRevision)throw new RichImageUrlError("read_only","Editing policy changed before image insertion");
 if(!richImageUrlAnchorHolds(now.documentJson,parent,anchor))throw new RichImageUrlError("stale","The image insertion point was deleted or moved while the image loaded");
 const prefix=`url:${randomUuid()}`,block:FlowDraft={kind:"image",block:`${prefix}:block`,image:`${prefix}:image`,asset:stored.asset,
  generation:`${prefix}:generation`,alt,size:insertedImageDisplaySize(stored.width,stored.height),caption:null};
 // Guarded at the revision just observed; Rust revalidates the stable position atomically.
 editor.execute({kind:"insertBlocks",data:{position:target,blocks:[block]}},false,now.revision);
 return Object.freeze({asset:stored.asset,width:stored.width,height:stored.height,url});
}
