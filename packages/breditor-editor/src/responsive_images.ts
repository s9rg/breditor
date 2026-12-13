// Mirrored in the standalone interchange package so both publishing routes share the same admission.
/** Rendered candidates describe existing resources. The host retains ownership of the bytes. */
export interface ImageRendition {
  readonly url:string;
  /** Intrinsic width of the rendition in image pixels. */
  readonly width:number;
}

export interface ImageRenditionPolicy<Binding> {
  /** Look up at most 16 renditions for this saved asset. */
  readonly resolve:(binding:Binding)=>Readonly<{
    candidates:readonly ImageRendition[];
    /** Maximum rendered width in CSS pixels. Defaults to the image width when stored. */
    displayWidth?:number;
  }>|undefined;
  /** Approve each canonical candidate for this exact asset generation. */
  readonly allowUrl:(url:string,binding:Binding)=>boolean;
}

const dimension=(value:unknown):value is number=>typeof value==="number"&&Number.isInteger(value)&&value>=1&&value<=16384;

interface ResponsiveImageSourceSet {readonly srcset:string;readonly sizes:string}

export function responsiveImageSourceSet<Binding>(policy:ImageRenditionPolicy<Binding>|undefined,binding:Binding,width:unknown,
  canonicalize:(url:string)=>string|null|undefined):ResponsiveImageSourceSet|undefined {
  if(!policy)return undefined;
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
      const url=canonicalize(raw);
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
