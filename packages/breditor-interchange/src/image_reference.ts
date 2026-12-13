/** Rich V6 reference ("hotlinked") images (Rust `image_reference.rs`, rich-content `image_reference.ts`). */
import {canonicalSafeLinkHrefV1,isSafeLinkHrefV1} from "./safe_link_href.js";

/** The origins (`https://host[:port]`) whose image URLs import as V6 reference images. */
export interface ImageReferencePolicy {readonly origins:readonly string[]}

const privateTops=new Set(["localhost","local","internal","intranet","lan","home","corp","test","invalid","example","onion","arpa"]);
function authorityOf(url:string):string{const rest=url.slice("https://".length);const end=rest.search(/[/?#]/u);return end<0?rest:rest.slice(0,end);}
function publicHost(authority:string):boolean{
  if(authority.includes("@")||authority.startsWith("["))return false;
  const colon=authority.lastIndexOf(":"),host=(colon<0?authority:authority.slice(0,colon)).replace(/\.$/u,"");
  const dot=host.lastIndexOf(".");if(dot<0)return false;
  const top=host.slice(dot+1);return !/^[0-9]+$/u.test(top)&&!privateTops.has(top);
}
/** A stored reference URL: canonical credential-free public `https:` (no IP literal or private name). */
export function isImageReferenceUrl(value:unknown):value is string{
  return typeof value==="string"&&value.length<=2048&&value.startsWith("https://")&&isSafeLinkHrefV1(value)&&publicHost(authorityOf(value));
}
/** The stored reference URL of an image's properties, if it is a reference image. */
export function imageReferenceOf(properties:Readonly<Record<string,unknown>>):string|undefined{
  const value=properties["breditor/image-src"];return isImageReferenceUrl(value)?value:undefined;
}
/** Validate an import policy (at most 64 canonical origins). Throws TypeError otherwise. */
export function checkImageReferencePolicy(policy:unknown):ReadonlySet<string>|undefined{
  if(policy===undefined)return undefined;
  const origins=(policy as {origins?:unknown}|null)?.origins;
  if(policy===null||typeof policy!=="object"||Array.isArray(policy)||Object.keys(policy).some(key=>key!=="origins")||!Array.isArray(origins)||origins.length>64)throw new TypeError("imageReferencePolicy must be {origins} with at most 64 origins");
  for(const origin of origins)if(typeof origin!=="string"||!isImageReferenceUrl(`${origin}/`)||`https://${authorityOf(`${origin}/`)}`!==origin)throw new TypeError(`Invalid image reference origin ${JSON.stringify(origin)}: use https://host[:port]`);
  return new Set(origins as string[]);
}
/** The canonical reference URL of an imported `src` when `origins` admits it, else undefined. */
export function importedImageReference(src:string,origins:ReadonlySet<string>|undefined):string|undefined{
  if(!origins?.size)return undefined;
  const canonical=canonicalSafeLinkHrefV1(src.trim());
  return canonical!==null&&isImageReferenceUrl(canonical)&&origins.has(`https://${authorityOf(canonical)}`)?canonical:undefined;
}
