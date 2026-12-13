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

export function responsiveImageAttributes<Binding>(policy:ImageRenditionPolicy<Binding>|undefined,binding:Binding,width:unknown,
  canonicalize:(url:string)=>string|null|undefined,escape:(value:string)=>string):string {
  if(!policy)return "";
  try{
    const renditions=policy.resolve(binding);
    if(!renditions||!Array.isArray(renditions.candidates)||renditions.candidates.length>16)return "";
    const sources=new Map<number,string>(),urls=new Set<string>();
    for(const candidate of renditions.candidates as readonly ImageRendition[]){
      if(!candidate||!dimension(candidate.width)||typeof candidate.url!=="string"||/[\s,]/u.test(candidate.url))continue;
      const url=canonicalize(candidate.url);
      if(!url||!/^https?:\/\//u.test(url)||/[\s,]/u.test(url)||sources.has(candidate.width)||urls.has(url))continue;
      if(policy.allowUrl(url,binding)!==true)continue;
      sources.set(candidate.width,url);urls.add(url);
    }
    if(!sources.size)return "";
    const displayWidth=renditions.displayWidth??width;
    const sizes=dimension(displayWidth)?`(max-width: ${displayWidth}px) 100vw, ${displayWidth}px`:"100vw";
    const srcset=[...sources].sort(([left],[right])=>left-right).map(([w,url])=>`${url} ${w}w`).join(", ");
    return ` srcset="${escape(srcset)}" sizes="${sizes}"`;
  }catch{
    // A failed optional lookup or approval leaves the already resolved src usable.
    return "";
  }
}
