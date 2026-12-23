import {randomUuid} from "./random_uuid.js";
/** Rich V6 reference ("hotlinked") images (`docs/RICH_LANGUAGE_V6.md` slice 6, Rust `image_reference.rs`). */
import {canonicalImageLinkHrefV1,isImageLinkHrefV1} from "@breditor/browser/presentation";
import {property,type ElementNode} from "./model.js";
import type {FlowDraft,FlowPosition,ImageAlt,RichCommandOutcome} from "./core.js";

/** Native AST property of a reference image's URL (in place of `asset-id`/`asset-generation`). */
export const richImageSrcProperty="breditor/image-src";

/**
 * Host opt-in for reference images: the exact origins (`https://host[:port]`) the editor may load
 * from. Without a policy, or for an origin outside it, a reference image renders as a placeholder.
 */
export interface RichImageReferencePolicy {readonly origins:readonly string[]}
/** A validated policy. */
export interface RichCheckedImageReferencePolicy {readonly origins:ReadonlySet<string>}

const privateTops=new Set(["localhost","local","internal","intranet","lan","home","corp","test","invalid","example","onion","arpa"]);
function authorityOf(url:string):string{const rest=url.slice("https://".length);const end=rest.search(/[/?#]/u);return end<0?rest:rest.slice(0,end);}
function publicHost(authority:string):boolean{
 if(authority.includes("@")||authority.startsWith("["))return false;
 const colon=authority.lastIndexOf(":"),host=(colon<0?authority:authority.slice(0,colon)).replace(/\.$/u,"");
 const dot=host.lastIndexOf(".");if(dot<0)return false;
 const top=host.slice(dot+1);return !/^[0-9]+$/u.test(top)&&!privateTops.has(top);
}
/** Whether `value` is an admissible stored reference URL: a canonical credential-free public `https:` URL
 * (the stored `safeLinkV1` form, no IP literal, `localhost`, single-label or private-network name). */
export function isRichImageReferenceUrl(value:unknown):value is string{
 return typeof value==="string"&&value.length<=2048&&value.startsWith("https://")&&isImageLinkHrefV1(value)&&publicHost(authorityOf(value));
}
/** The canonical reference URL for user or imported input, or `null`. */
export function canonicalRichImageReferenceUrl(value:unknown):string|null{
 const canonical=canonicalImageLinkHrefV1(value);
 return canonical!==null&&isRichImageReferenceUrl(canonical)?canonical:null;
}
/** The origin (`https://host[:port]`) of an admitted reference URL. */
export function richImageReferenceOrigin(url:string):string{return `https://${authorityOf(url)}`;}
/** Validate a host policy: at most 64 distinct canonical public `https:` origins. Throws TypeError otherwise. */
export function resolveRichImageReferencePolicy(policy:RichImageReferencePolicy|undefined):RichCheckedImageReferencePolicy|undefined{
 if(policy===undefined)return undefined;
 if(policy===null||typeof policy!=="object"||Array.isArray(policy)||Object.keys(policy).some(key=>key!=="origins"))throw new TypeError("imageReferencePolicy must be {origins}");
 const origins=(policy as {origins:unknown}).origins;
 if(!Array.isArray(origins)||origins.length>64)throw new TypeError("imageReferencePolicy.origins must be an array of at most 64 origins");
 for(const origin of origins){
  if(typeof origin!=="string"||!isRichImageReferenceUrl(`${origin}/`)||richImageReferenceOrigin(`${origin}/`)!==origin)throw new TypeError(`Invalid image reference origin ${JSON.stringify(origin)}: use https://host[:port]`);
 }
 return Object.freeze({origins:new Set(origins as string[])});
}
const checkedPolicies=new WeakMap<object,RichCheckedImageReferencePolicy>();
/** {@link resolveRichImageReferencePolicy}, cached per policy object (render calls it per image). */
export function checkedImageReferencePolicy(policy:RichImageReferencePolicy|undefined):RichCheckedImageReferencePolicy|undefined{
 if(policy===undefined||policy===null||typeof policy!=="object")return resolveRichImageReferencePolicy(policy);
 let checked=checkedPolicies.get(policy);
 if(!checked){checked=resolveRichImageReferencePolicy(policy)!;checkedPolicies.set(policy,checked);}
 return checked;
}
/** The stored reference URL of an image node, if it is a reference image. */
export function imageReferenceOf(node:ElementNode):string|undefined{
 const value=property(node,"image-src");return isRichImageReferenceUrl(value)?value:undefined;
}
/** Whether `policy` admits loading `url`. */
export function richImageReferenceAdmitted(url:string,policy:RichCheckedImageReferencePolicy|undefined):boolean{
 return policy!==undefined&&policy.origins.has(richImageReferenceOrigin(url));
}
/**
 * Render one reference image: an admitted origin loads with `referrerpolicy="no-referrer"`, lazy loading
 * and no `crossorigin`; any other origin leaves the image unloaded and marks the figure
 * `data-rich-image-reference="blocked"` (a placeholder, styled by {@link richImageReferenceStyles}).
 */
export function applyImageReference(figure:HTMLElement,bitmap:HTMLImageElement,url:string,policy:RichCheckedImageReferencePolicy|undefined):void{
 bitmap.setAttribute("referrerpolicy","no-referrer");bitmap.setAttribute("loading","lazy");bitmap.removeAttribute("crossorigin");
 if(richImageReferenceAdmitted(url,policy)){figure.dataset["richImageReference"]="loaded";bitmap.src=url;figure.dataset["assetState"]="ready";}
 else{figure.dataset["richImageReference"]="blocked";bitmap.removeAttribute("src");figure.dataset["assetState"]="blocked";bitmap.title=url;}
}
/** Placeholder styles for a reference image whose origin the host did not admit. */
export const richImageReferenceStyles="[data-breditor-rich] figure[data-rich-image-reference=blocked] img{display:inline-block;min-inline-size:120px;min-block-size:64px;border:1px dashed GrayText;color:GrayText;font-size:.875em;padding:8px;box-sizing:border-box}";

/** One reference image insertion request. */
export interface RichImageReferenceRequest {
 /** The image URL; canonicalized, and refused unless it is a public `https:` URL. */
 readonly url:string;
 /** A nonblank description, or `{kind:"decorative"}`. */
 readonly alt:ImageAlt;
 /** Optional display size (1–4096 each). */
 readonly size?:{readonly width:number;readonly height:number};
}
interface ReferenceEditor {
 view():{readonly revision:string};
 execute(command:{kind:"insertBlocks";data:{position:FlowPosition;blocks:readonly FlowDraft[]}},record?:boolean,revision?:string):RichCommandOutcome;
 supportsImageReferences():boolean;
}
/**
 * Insert one rich V6 reference image (one Undo step): the document stores the canonical URL, nothing is
 * downloaded, and the editor shows it only when `imageReferencePolicy` admits its origin. Throws TypeError
 * for a non-V6 owner, an inadmissible URL or alt text.
 */
export function insertImageReference(editor:ReferenceEditor,request:RichImageReferenceRequest,position:FlowPosition):RichCommandOutcome{
 if(!editor.supportsImageReferences())throw new TypeError("Reference images need an explicitly selected rich V6 owner");
 const {url:input,alt,size}={...request},url=canonicalRichImageReferenceUrl(input);
 if(url===null)throw new TypeError("A reference image needs a public https URL");
 if(alt?.kind!=="decorative"&&!(alt?.kind==="description"&&typeof alt.text==="string"&&alt.text.trim()&&new TextEncoder().encode(alt.text).length<=4096))throw new TypeError("Expected a nonblank image description within 4096 UTF-8 bytes, or a decorative image");
 const prefix=`ref:${randomUuid()}`;
 const block:FlowDraft={kind:"image",block:`${prefix}:block`,image:`${prefix}:image`,src:url,
  alt:alt.kind==="decorative"?{kind:"decorative"}:{kind:"description",text:alt.text},size:size?{width:size.width,height:size.height}:null,caption:null};
 return editor.execute({kind:"insertBlocks",data:{position:structuredClone(position),blocks:[block]}},false,editor.view().revision);
}
