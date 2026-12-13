// Mirrors the static editor publisher without requiring that package in standalone interchange.
import {safeUrl} from "./safe_url.js";
import type {ImageRenditionPolicy,ImportedAsset} from "./types.js";

const dimension=(value:unknown):value is number=>typeof value==="number"&&Number.isInteger(value)&&value>=1&&value<=16384;

export interface ResponsiveImageSourceSet {readonly srcset:string;readonly sizes:string}

export function responsiveImageSourceSet(policy:ImageRenditionPolicy,binding:ImportedAsset,width:unknown):ResponsiveImageSourceSet|undefined {
  try{
    const renditions=policy.resolve(binding);
    if(!renditions)return undefined;
    const {candidates,displayWidth=width}=renditions;
    if(!Array.isArray(candidates))return undefined;
    const count=candidates.length;
    if(!Number.isInteger(count)||count<1||count>16)return undefined;
    const sources=new Map<number,string>(),urls=new Set<string>();
    for(let index=0;index<count;index++){
      const candidate=candidates[index];
      if(!candidate)continue;
      const {url:raw,width:intrinsicWidth}=candidate;
      if(!dimension(intrinsicWidth)||typeof raw!=="string"||/[\s,]/u.test(raw))continue;
      const url=safeUrl(raw);
      if(!url||!/^https?:\/\//u.test(url)||/[\s,]/u.test(url)||sources.has(intrinsicWidth)||urls.has(url))continue;
      if(policy.allowUrl(url,binding)!==true)continue;
      sources.set(intrinsicWidth,url);urls.add(url);
    }
    if(!sources.size)return undefined;
    const sizes=dimension(displayWidth)?`(max-width: ${displayWidth}px) 100vw, ${displayWidth}px`:"100vw";
    const srcset=[...sources].sort(([left],[right])=>left-right).map(([w,url])=>`${url} ${w}w`).join(", ");
    return {srcset,sizes};
  }catch{
    // A failed optional lookup or approval leaves the already resolved src usable.
    return undefined;
  }
}
