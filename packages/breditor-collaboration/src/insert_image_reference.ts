import {randomUuid} from "@breditor/experimental-rich-content/rendering";
/**
 * Shared rich V6 reference images (docs/RICH_LANGUAGE_V6.md slice 6b): one guarded `insert_blocks` batch whose
 * image node stores a canonical public `https:` URL (`breditor/image-src`) instead of a host asset. No bytes are
 * fetched or ingested; whether editors load the URL is each host's `imageReferencePolicy`.
 */
import {canonicalRichImageReferenceUrl,type RichImageReferenceRequest} from "@breditor/experimental-rich-content/rendering";
import type {SharedRichEditor} from "./core.js";
import {imageNode} from "./actions.js";
import type {SharedSelectionPolicy} from "./types.js";

/**
 * Insert one reference image at `position` (retained block identities read at `revision`) in one Undo step.
 * Throws TypeError for a non-V6 owner, a URL that is not a canonical public `https:` URL, or blank alternative
 * text; a stale revision or read-only editor is refused by the guarded dispatch. Returns the stored URL.
 */
export function insertSharedImageReference<P extends SharedSelectionPolicy>(core:SharedRichEditor<P>,request:RichImageReferenceRequest,
 position:{parent:string|null;before:string|null},revision=core.view().revision):string{
 if(core.supportsImageReferences?.()!==true)throw new TypeError("Reference images need an explicitly selected shared rich V6 owner");
 const {url:input,alt,size}={...request},url=canonicalRichImageReferenceUrl(input);
 if(url===null)throw new TypeError("A reference image needs a public https URL");
 if(alt?.kind!=="decorative"&&!(alt?.kind==="description"&&typeof alt.text==="string"&&alt.text.trim()&&new TextEncoder().encode(alt.text).length<=4096))throw new TypeError("Expected a nonblank image description within 4096 UTF-8 bytes, or a decorative image");
 const prefix=`ref:${randomUuid()}`,node=imageNode(`${prefix}:b`,`${prefix}:i`,"","",alt.kind==="description"?alt.text:"",undefined,size?{width:size.width,height:size.height}:undefined);
 const properties:Record<string,unknown>={...node.properties,"breditor/image-src":url,"breditor/decorative":alt.kind==="decorative"};
 delete properties["breditor/asset-id"];delete properties["breditor/asset-generation"];
 core.dispatch({commands:[{kind:"insert_blocks",data:{parent:position.parent,before:position.before,nodes:[{...node,properties}]}}]},revision);
 return url;
}
