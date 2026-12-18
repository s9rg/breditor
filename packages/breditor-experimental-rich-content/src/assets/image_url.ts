/**
 * Image insertion by URL: the explicit host policy, the URL check and the host-owned fetch
 * (docs/IMAGE_URL_INSERTION.md). Nothing here touches a document; the editors' insert functions
 * ingest the verified bytes through the existing asset path and insert one host asset reference.
 * The remote URL itself is never stored in the document.
 */
import type {ImageAlt} from "../commands.js";
import {tagRichUiError,type RichUiStringKey} from "../ui_locale.js";
import {checkedAssetLimits} from "./limits.js";
import type {RichRasterUrlLoadRequest,RichRasterUrlLoadResponse} from "./prepare_raster_url.js";
import type {AssetLimits,RasterMime} from "./types.js";

/** Why an image URL insertion was refused. Each reason has a stable code and a catalog string. */
export type RichImageUrlRefusal="policy"|"url"|"scheme"|"credentials"|"ip_literal"|"host"|"load"|"redirect"|"type"|"size"|"raster"|"alt"|"read_only"|"stale"|"busy";
const keys:Readonly<Record<RichImageUrlRefusal,RichUiStringKey>>=Object.freeze({
 policy:"imageUrlRefusedPolicy",url:"imageUrlRefusedUrl",scheme:"imageUrlRefusedScheme",credentials:"imageUrlRefusedCredentials",
 ip_literal:"imageUrlRefusedIpLiteral",host:"imageUrlRefusedHost",load:"imageUrlRefusedLoad",redirect:"imageUrlRefusedRedirect",
 type:"imageUrlRefusedType",size:"imageUrlRefusedSize",raster:"imageUrlRefusedRaster",alt:"imageUrlRefusedAlt",
 read_only:"imageUrlRefusedReadOnly",stale:"imageUrlRefusedStale",busy:"imageUrlRefusedBusy",
});
/**
 * A typed, localized refusal. `code` is `breditor_rich.image_url.<reason>` (also usable as a `ui.refusals` key);
 * status lines show the catalog's `imageUrlRefused*` string through `RichUiLocale.describe`.
 */
export class RichImageUrlError extends Error {
 readonly code:`breditor_rich.image_url.${RichImageUrlRefusal}`;
 constructor(readonly reason:RichImageUrlRefusal,message:string,options?:{cause?:unknown}){
  super(message,options);this.name="RichImageUrlError";this.code=`breditor_rich.image_url.${reason}`;
  tagRichUiError(this,keys[reason]);
 }
}

/**
 * The URL refusal for a failed asset-store ingest: a typed `RichImageIngestError` size or type refusal keeps its
 * meaning (`size`, `type`); anything else, including decode, dimension and storage failures, is `raster`.
 */
export function richImageUrlIngestRefusal(error:unknown):"size"|"type"|"raster"{
 let code:unknown;try{code=error!==null&&typeof error==="object"?(error as {code?:unknown}).code:undefined;}catch{code=undefined;}
 return code==="breditor_rich.image_ingest.size"?"size":code==="breditor_rich.image_ingest.type"?"type":"raster";
}

/**
 * The only admitted policy today: the host loader fetches the bytes, which are validated and ingested
 * as a host asset. A policy that stores the remote URL in the document ("reference") is not offered:
 * the frozen V4 image grammar only admits an opaque asset identity (see the docs page).
 */
export interface RichImageUrlFetchPolicy {
 readonly mode:"fetch";
 /** Allowlist over the canonical `https:` URL. Anything but `true` refuses it. */
 allowUrl(url:string):boolean;
 /** Host-owned network access: limits, timeouts, redirects (must not follow) and authentication. */
 load(request:RichRasterUrlLoadRequest):RichRasterUrlLoadResponse|Promise<RichRasterUrlLoadResponse>;
 /** Exact IP-literal hosts (`URL.hostname`, e.g. `"203.0.113.7"` or `"[2001:db8::1]"`) that may still be asked of `allowUrl`. */
 readonly ipLiterals?:readonly string[];
 /** Tighter asset limits; `maxFileBytes` bounds the loaded bytes before any decode. */
 readonly limits?:Partial<AssetLimits>;
}
export type RichImageUrlPolicy=RichImageUrlFetchPolicy;
/** One user request: the typed address and the alternative text captured in the same form. */
export interface RichImageUrlRequest {readonly url:string;readonly alt:ImageAlt;readonly signal?:AbortSignal}
/** A checked, frozen policy. */
export interface RichCheckedImageUrlPolicy extends RichImageUrlFetchPolicy {readonly limits:Readonly<AssetLimits>;readonly ipLiterals:readonly string[]}

const MAX_URL=2048,MAX_ALT_BYTES=4096,MAX_IP_LITERALS=64;
/** Validate a host policy once, when an editor is opened. Malformed configuration is a TypeError, not a refusal. */
export function checkRichImageUrlPolicy(input:unknown):RichCheckedImageUrlPolicy{
 if(input===null||typeof input!=="object"||Array.isArray(input))throw new TypeError("Expected an image URL policy object");
 const policy=input as Partial<RichImageUrlFetchPolicy>&Record<string,unknown>;
 for(const key of Object.keys(policy))if(!["mode","allowUrl","load","ipLiterals","limits"].includes(key))throw new TypeError(`Unknown image URL policy key ${JSON.stringify(key)}`);
 if(policy.mode!=="fetch")throw new TypeError("Expected image URL policy mode \"fetch\"; storing remote references is not supported");
 if(typeof policy.allowUrl!=="function"||typeof policy.load!=="function")throw new TypeError("An image URL policy needs allowUrl and load functions");
 const literals=policy.ipLiterals??[];
 if(!Array.isArray(literals)||literals.length>MAX_IP_LITERALS||literals.some(host=>typeof host!=="string"||!host))throw new TypeError(`Expected at most ${MAX_IP_LITERALS} IP-literal host strings`);
 const allowUrl=policy.allowUrl,load=policy.load;
 return Object.freeze({mode:"fetch" as const,allowUrl:(url:string)=>allowUrl.call(input,url),load:(request:RichRasterUrlLoadRequest)=>load.call(input,request),
  ipLiterals:Object.freeze([...literals]),limits:checkedAssetLimits(policy.limits)});
}
const ipv4=/^(?:\d{1,3}\.){3}\d{1,3}$/;
/** Exact alternative text intent; Rust admission stays authoritative. */
export function checkRichImageUrlAlt(alt:unknown):ImageAlt{
 if(alt!==null&&typeof alt==="object"){
  const value=alt as {kind?:unknown;text?:unknown};
  if(value.kind==="decorative")return Object.freeze({kind:"decorative"});
  if(value.kind==="description"&&typeof value.text==="string"&&value.text.trim()&&new TextEncoder().encode(value.text).length<=MAX_ALT_BYTES)return Object.freeze({kind:"description",text:value.text});
 }
 throw new RichImageUrlError("alt","Expected a nonblank image description within 4096 UTF-8 bytes, or a decorative image");
}
/**
 * The canonical `https:` URL the policy admits, or a typed refusal. Refuses a missing policy, other schemes
 * (including `data:`, `blob:` and `javascript:`), credentials, fragments, whitespace, IP literals the
 * policy does not list, and anything `allowUrl` does not approve.
 */
export function checkRichImageUrl(source:unknown,policy:RichCheckedImageUrlPolicy|undefined):string{
 if(policy===undefined)throw new RichImageUrlError("policy","No image URL policy is configured");
 if(typeof source!=="string")throw new RichImageUrlError("url","Expected an image URL string");
 const input=source.trim();
 if(!input||input.length>MAX_URL||/[\s\u0000-\u001F\u007F]/.test(input))throw new RichImageUrlError("url","Expected one bounded image URL without whitespace");
 const scheme=/^([A-Za-z][A-Za-z0-9+.-]*):/.exec(input)?.[1]?.toLowerCase();
 if(scheme===undefined)throw new RichImageUrlError("url","Expected an absolute image URL");
 if(scheme!=="https")throw new RichImageUrlError("scheme",`Refused the ${scheme}: scheme; only https: images are admitted`);
 let url:URL;try{url=new URL(input);}catch{throw new RichImageUrlError("url","The image URL does not parse");}
 if(url.protocol!=="https:")throw new RichImageUrlError("scheme","Only https: images are admitted");
 if(url.username||url.password||/^https:\/\/[^/?#]*@/i.test(input))throw new RichImageUrlError("credentials","Image URLs cannot carry credentials");
 if(url.hash||input.includes("#"))throw new RichImageUrlError("url","Image URLs cannot carry a fragment");
 const host=url.hostname;
 if(!host)throw new RichImageUrlError("url","Expected an image URL host");
 if((host.startsWith("[")||ipv4.test(host))&&!policy.ipLiterals.includes(host))throw new RichImageUrlError("ip_literal","IP-literal image hosts must be listed by the policy");
 const href=url.href;
 let approved:unknown;
 try{approved=policy.allowUrl(href);}catch(error){throw new RichImageUrlError("host","The host refused the image URL",{cause:error});}
 if(approved!==true)throw new RichImageUrlError("host","The host refused the image URL");
 return href;
}
/** Cancellation is an `AbortError`, never a refusal. */
export function checkImageUrlSignal(signal?:AbortSignal):void{if(signal?.aborted)throw new DOMException("Image URL insertion was cancelled","AbortError");}
/** Start host work now; if `signal` aborts first, reject at once and only observe the late result. */
function raceImageUrlSignal<T>(start:()=>T|Promise<T>,signal?:AbortSignal):Promise<T>{
 let pending:Promise<T>;try{pending=Promise.resolve(start());}catch(error){return Promise.reject(error);}
 if(signal===undefined)return pending;
 return new Promise<T>((resolve,reject)=>{
  const abort=()=>reject(new DOMException("Image URL insertion was cancelled","AbortError"));
  if(signal.aborted){abort();void pending.catch(()=>{});return;}
  signal.addEventListener("abort",abort,{once:true});
  pending.then(value=>{signal.removeEventListener("abort",abort);if(signal.aborted)abort();else resolve(value);},error=>{signal.removeEventListener("abort",abort);reject(error);});
 });
}
const admitted:ReadonlySet<string>=new Set<RasterMime>(["image/png","image/jpeg","image/gif","image/webp"]);
/** Signature sniffing of the admitted raster types; full admission still decodes the bytes later. */
export function sniffRichRasterMime(bytes:Uint8Array):RasterMime|null{
 const at=(index:number)=>bytes[index]??-1,ascii=(start:number,text:string)=>[...text].every((char,index)=>at(start+index)===char.charCodeAt(0));
 if(at(0)===0x89&&ascii(1,"PNG\r\n\x1a\n"))return "image/png";
 if(at(0)===0xff&&at(1)===0xd8&&at(2)===0xff)return "image/jpeg";
 if(ascii(0,"GIF87a")||ascii(0,"GIF89a"))return "image/gif";
 if(ascii(0,"RIFF")&&ascii(8,"WEBP"))return "image/webp";
 return null;
}
/**
 * Ask the host loader for an already checked URL and verify what it returned: the exact approved final URL
 * (no redirects), a declared admitted image type that matches the bytes' signature, and the size bound.
 * The returned Blob is an immutable snapshot typed by its verified MIME.
 */
export async function loadRichImageUrl(url:string,policy:RichCheckedImageUrlPolicy,signal?:AbortSignal):Promise<Blob>{
 checkImageUrlSignal(signal);
 const maxBytes=policy.limits.maxFileBytes,request=Object.freeze({url,maxBytes,redirect:"error" as const,...(signal===undefined?{}:{signal})});
 let response:RichRasterUrlLoadResponse;
 try{response=await raceImageUrlSignal(()=>policy.load(request),signal);}
 catch(error){checkImageUrlSignal(signal);throw new RichImageUrlError("load","The host could not load the image URL",{cause:error});}
 checkImageUrlSignal(signal);
 let finalUrl:unknown,blob:unknown;
 try{({url:finalUrl,blob}=response);}catch(error){throw new RichImageUrlError("load","The host returned an unreadable image response",{cause:error});}
 if(finalUrl!==url)throw new RichImageUrlError("redirect","The loaded image URL differs from the approved URL");
 if(!(blob instanceof Blob))throw new RichImageUrlError("load","The host returned no image bytes");
 const declared=blob.type.toLowerCase();
 if(!admitted.has(declared))throw new RichImageUrlError("type","Expected a declared PNG, JPEG, GIF or WebP image type");
 if(blob.size<1||blob.size>maxBytes)throw new RichImageUrlError("size","The image bytes are empty or exceed the admitted size");
 let bytes:ArrayBuffer;
 try{bytes=await raceImageUrlSignal(()=>blob.arrayBuffer(),signal);}
 catch(error){checkImageUrlSignal(signal);throw new RichImageUrlError("load","The image bytes could not be read",{cause:error});}
 checkImageUrlSignal(signal);
 if(bytes.byteLength<1||bytes.byteLength>maxBytes)throw new RichImageUrlError("size","The image bytes are empty or exceed the admitted size");
 if(sniffRichRasterMime(new Uint8Array(bytes))!==declared)throw new RichImageUrlError("type","The image bytes do not match their declared type");
 return new Blob([bytes],{type:declared});
}
/**
 * Re-resolve a retained insertion anchor in the current document, after the asynchronous load:
 * `before` (when given) must still exist and, unless `parent` is `"any"`, still be a direct child of `parent`
 * (`null` is the document root); a block `parent` must still exist. Edits elsewhere, local or remote, never
 * invalidate it. A `false` result is refused as `stale` before anything is published; Rust stays authoritative.
 */
export function richImageUrlAnchorHolds(documentJson:string,parent:string|null|"any",before:string|null):boolean{
 type Node={kind?:string;properties?:Record<string,unknown>;children?:Node[]};
 let root:Node|undefined;try{root=(JSON.parse(documentJson) as {root?:Node}).root;}catch{return false;}
 if(!root||typeof root!=="object")return false;
 const parents=new Map<string,Node>(),blocks=new Map<string,Node>();
 const walk=(node:Node)=>{for(const child of node.children??[]){if(child?.kind!=="element")continue;const id=child.properties?.["breditor/block-id"];if(typeof id==="string"){blocks.set(id,child);parents.set(id,node);}walk(child);}};
 walk(root);
 const container=parent===null?root:parent==="any"?undefined:blocks.get(parent);
 if(parent!=="any"&&!container)return false;
 if(before===null)return true;
 if(!blocks.has(before))return false;
 return container===undefined||parents.get(before)===container;
}
