// Rich V6 embeds (docs/RICH_LANGUAGE_V6.md slice 12) for interchange: provider URLs (Rust `embed::provider_url`) and
// the canonical HTML snippet subset (Rust `embed::html_snippet`), so export, import and the static renderer agree
// byte for byte with the native owner. Kept dependency-free: `@breditor/experimental-rich-content` is optional here.
import {isImageLinkHrefFor} from "./image_link_href.js";
import {canonicalLanguageTagV1} from "./language_tag.js";

export const embedKind="breditor/embed";
export const embedMaxStart=359_999;
const twitchTime=(seconds:number):string=>`${Math.floor(seconds/3600)}h${Math.floor(seconds/60)%60}m${seconds%60}s`;
/** Rust `provider_url`. */
export function embedProviderUrl(provider:string,media:string,value:string,start?:number):string|undefined{
 const t=start!==undefined&&start>0?start:undefined;
 if(provider==="youtube"&&media==="video")return `https://www.youtube.com/watch?v=${value}${t?`&t=${t}s`:""}`;
 if(provider==="vimeo"&&media==="video")return `https://vimeo.com/${value}${t?`#t=${t}s`:""}`;
 if(provider==="twitch"&&media==="video")return `https://www.twitch.tv/videos/${value}${t?`?t=${twitchTime(t)}`:""}`;
 if(provider==="twitch"&&media==="clip")return `https://clips.twitch.tv/${value}`;
 if(provider==="twitch"&&media==="channel")return `https://www.twitch.tv/${value}`;
 return undefined;
}
export const embedHtmlElements:ReadonlySet<string>=new Set(["a","abbr","article","aside","b","blockquote","br","caption","cite","code","dd","del","div","dl","dt","em","figcaption","figure","footer","h1","h2","h3","h4","h5","h6","header","hr","i","ins","kbd","li","mark","ol","p","pre","q","s","samp","section","small","span","strong","sub","sup","table","tbody","td","tfoot","th","thead","tr","u","ul","var"]);
/** Containers dropped with their content by every policy (they can never be stored). */
const dropped:ReadonlySet<string>=new Set(["script","style","template","iframe","object","embed","noscript","svg","math","link","meta","base","form","input","textarea","select","button","frame","frameset","title","head"]);
const encoder=new TextEncoder();
const positive=(value:string,max:number):boolean=>/^[1-9][0-9]{0,3}$/.test(value)&&Number(value)<=max;
/** Rust `html_snippet::attribute_admitted`. */
export function embedHtmlAttributeAdmitted(element:string,attribute:string,value:string):boolean{
 switch(attribute){
  case "title":return encoder.encode(value).length<=1024;
  case "lang":return canonicalLanguageTagV1(value)===value;
  case "dir":return value==="ltr"||value==="rtl"||value==="auto";
  case "href":return element==="a"&&isImageLinkHrefFor(value,1);
  case "colspan":case "rowspan":return (element==="td"||element==="th")&&positive(value,1000);
  case "start":return element==="ol"&&positive(value,9999);
  default:return false;
 }
}
/**
 * One HTML allowlist (Rust `html_policy::RichHtmlPolicy`, rich-content `RichHtmlPolicy`): elements, void elements,
 * the attribute law and the nesting bound; the canonical form is shared. The embed snippet uses `embedHtmlPolicy`;
 * V6 slice 17 (General HTML Support) passes its own instead of forking the serializer.
 */
export interface HtmlPolicy {
 readonly elements:ReadonlySet<string>;
 readonly voidElements:ReadonlySet<string>;
 readonly attribute:(element:string,attribute:string,value:string)=>boolean;
 readonly maxDepth:number;
}
/** The V6 HTML snippet embed policy (Rust `RICH_EMBED_HTML_POLICY`). */
export const embedHtmlPolicy:HtmlPolicy=Object.freeze({elements:embedHtmlElements,voidElements:new Set(["br","hr"]),attribute:embedHtmlAttributeAdmitted,maxDepth:64});
/** Canonical attribute names under every policy (Rust `html_policy::attribute_name`). */
const attributeName=/^[a-z][a-z0-9-]{0,63}$/;
const escapeText=(value:string):string=>value.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/ /g,"&nbsp;");
const escapeAttribute=(value:string):string=>escapeText(value).replace(/"/g,"&quot;");
export interface EmbedHtmlAdapter<N> {kind(node:N):"element"|"text"|"other";tag(node:N):string;attributes(node:N):readonly (readonly [string,string])[];children(node:N):readonly N[];text(node:N):string}
/** The canonical sanitized serialization under `policy` (identical to the rich-content `serializeEmbedHtml`). */
export function serializeEmbedHtml<N>(nodes:readonly N[],adapter:EmbedHtmlAdapter<N>,policy:HtmlPolicy=embedHtmlPolicy):{readonly html:string;readonly removed:number}{
 let removed=0;
 const walk=(list:readonly N[],depth:number):string=>{
  let out="";
  for(const node of list){
   const kind=adapter.kind(node);
   if(kind==="text"){out+=escapeText(adapter.text(node).replace(/\r\n?/g,"\n").replace(/\0/g,""));continue;}
   if(kind!=="element"){removed++;continue;}
   const tag=adapter.tag(node).toLowerCase();
   if(dropped.has(tag)){removed++;continue;}
   if(!policy.elements.has(tag)||depth>=policy.maxDepth){removed++;out+=walk(adapter.children(node),depth);continue;}
   const attributes=new Map<string,string>();
   for(const [raw,value]of adapter.attributes(node)){
    const name=raw.toLowerCase();
    if(attributeName.test(name)&&policy.attribute(tag,name,value)&&!attributes.has(name))attributes.set(name,value);else removed++;
   }
   const open=`<${tag}${[...attributes].sort(([x],[y])=>x<y?-1:x>y?1:0).map(([name,value])=>` ${name}="${escapeAttribute(value)}"`).join("")}>`;
   out+=policy.voidElements.has(tag)?open:`${open}${walk(adapter.children(node),depth+1)}</${tag}>`;
  }
  return out;
 };
 return Object.freeze({html:walk(nodes,0),removed});
}

// --- Value law and provider recognition (ports of the rich-content `embed.ts` checks, Rust `embed::check`) --------
export type EmbedFields=Readonly<Record<string,string|number|boolean>>;
export const embedLimits=Object.freeze({mathBytes:8*1024,sourceBytes:24*1024,titleBytes:256,urlBytes:2048});
const embedKinds:readonly string[]=["video","audio","iframe","math","mermaid","html"];
const bytes=(value:string):number=>encoder.encode(value).length;
const word=/^[A-Za-z0-9_-]+$/,digits=/^[1-9][0-9]{0,11}$/;
export function embedProviderIdAdmitted(provider:string,media:string,value:string):boolean{
 if(provider==="youtube"&&media==="video")return value.length===11&&word.test(value);
 if((provider==="vimeo"||provider==="twitch")&&media==="video")return digits.test(value);
 if(provider==="twitch"&&media==="clip")return value.length<=100&&word.test(value);
 if(provider==="twitch"&&media==="channel")return /^[a-z0-9_]{3,25}$/.test(value);
 return false;
}
function seconds(value:string|null):number|undefined{
 if(value===null||value==="")return undefined;
 const match=/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(value);if(!match||!match[0])return undefined;
 const total=Number(match[1]??0)*3600+Number(match[2]??0)*60+Number(match[3]??0);
 return Number.isSafeInteger(total)&&total>=1&&total<=embedMaxStart?total:undefined;
}
export interface EmbedProviderReference {readonly provider:string;readonly media:string;readonly id:string;readonly start?:number;readonly privacy?:true}
/** The documented YouTube, Vimeo and Twitch page and player URL forms (identical to rich-content `recognizeProviderUrl`). */
export function recognizeEmbedProviderUrl(value:string):EmbedProviderReference|undefined{
 let url:URL;try{url=new URL(value.trim());}catch{return undefined;}
 if(url.protocol!=="https:"&&url.protocol!=="http:")return undefined;
 const host=url.hostname.toLowerCase().replace(/^(www|m)\./,""),path=url.pathname.split("/").filter(Boolean);
 const done=(provider:string,media:string,id:string|undefined,start?:number,privacy?:boolean):EmbedProviderReference|undefined=>
  id!==undefined&&embedProviderIdAdmitted(provider,media,id)?Object.freeze({provider,media,id,...(start!==undefined&&media==="video"?{start}:{}),...(privacy?{privacy:true as const}:{})}):undefined;
 const hash=new URLSearchParams(url.hash.slice(1));
 if(host==="youtube.com"||host==="youtube-nocookie.com"||host==="youtu.be"){
  const start=seconds(url.searchParams.get("t")??url.searchParams.get("start")??hash.get("t")),privacy=host==="youtube-nocookie.com";
  if(host==="youtu.be")return done("youtube","video",path[0],start);
  if(path[0]==="watch")return done("youtube","video",url.searchParams.get("v")??undefined,start,privacy);
  if(path[0]==="embed"||path[0]==="shorts"||path[0]==="live"||path[0]==="v")return done("youtube","video",path[1],start,privacy);
  return undefined;
 }
 if(host==="vimeo.com"||host==="player.vimeo.com")return done("vimeo","video",host==="player.vimeo.com"?(path[0]==="video"?path[1]:undefined):path.find(part=>/^\d+$/.test(part)),seconds(hash.get("t")??url.searchParams.get("t")));
 if(host==="clips.twitch.tv")return done("twitch","clip",path[0]==="embed"?url.searchParams.get("clip")??undefined:path[0]);
 if(host==="twitch.tv"||host==="player.twitch.tv"){
  if(host==="player.twitch.tv"){const video=url.searchParams.get("video")?.replace(/^v/,""),channel=url.searchParams.get("channel")?.toLowerCase();return video?done("twitch","video",video,seconds(url.searchParams.get("time"))):done("twitch","channel",channel);}
  if(path[0]==="videos")return done("twitch","video",path[1],seconds(url.searchParams.get("t")));
  if(path[1]==="clip")return done("twitch","clip",path[2]);
  if(path.length===1)return done("twitch","channel",path[0]!.toLowerCase());
 }
 return undefined;
}
export function embedIframeUrlAdmitted(value:string):boolean{return value.length<=embedLimits.urlBytes&&value.startsWith("https://")&&isImageLinkHrefFor(value,1);}
const label=(value:unknown,max:number):boolean=>typeof value==="string"&&value.trim()!==""&&bytes(value)<=max&&!/[\u0000-\u0008\u000a-\u001f\u007f-\u009f]/.test(value);
const source=(value:unknown,max:number):boolean=>typeof value==="string"&&value.trim()!==""&&bytes(value)<=max&&!/[\0\r]/.test(value);
const integer=(value:unknown,min:number,max:number):boolean=>typeof value==="number"&&Number.isSafeInteger(value)&&value>=min&&value<=max;
const assetPair=(fields:EmbedFields,prefix:string):boolean|undefined=>{
 const asset=fields[`${prefix}asset-id`],generation=fields[`${prefix}asset-generation`];
 if(asset===undefined&&generation===undefined)return false;
 return typeof asset==="string"&&typeof generation==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(asset)&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(generation)?true:undefined;
};
const allowed:Readonly<Record<string,readonly string[]>>={
 provider:["provider","provider-media","provider-id","start","privacy","width","height"],
 asset:["asset-id","asset-generation","poster-asset-id","poster-asset-generation","captions-asset-id","captions-asset-generation","captions-language","width","height"],
 audio:["asset-id","asset-generation"],iframe:["url","width","height"],source:["source"],
};
/** Whether `fields` satisfy the embed value law; HTML sources must already be canonical (`canonicalHtml`). */
export function embedFieldsAdmitted(fields:EmbedFields,canonicalHtml:(html:string)=>boolean):boolean{
 const kind=fields["embed-kind"];if(typeof kind!=="string"||!embedKinds.includes(kind))return false;
 if(fields["title"]!==undefined&&!label(fields["title"],embedLimits.titleBytes))return false;
 const group=kind==="video"?(fields["provider"]!==undefined?"provider":"asset"):kind==="audio"?"audio":kind==="iframe"?"iframe":"source";
 if(Object.keys(fields).some(name=>name!=="embed-kind"&&name!=="title"&&!allowed[group]!.includes(name)))return false;
 const size=(fields["width"]===undefined)===(fields["height"]===undefined)&&(fields["width"]===undefined||integer(fields["width"],1,4096)&&integer(fields["height"],1,4096));
 switch(group){
  case "provider":{
   const provider=fields["provider"],media=fields["provider-media"],id=fields["provider-id"];
   if(typeof provider!=="string"||typeof media!=="string"||typeof id!=="string"||!embedProviderIdAdmitted(provider,media,id))return false;
   if(fields["start"]!==undefined&&(!integer(fields["start"],1,embedMaxStart)||media!=="video"))return false;
   if(fields["privacy"]!==undefined&&(fields["privacy"]!==true||provider!=="youtube"))return false;
   return size;
  }
  case "asset":{
   if(assetPair(fields,"")!==true||assetPair(fields,"poster-")===undefined)return false;
   const captions=assetPair(fields,"captions-");if(captions===undefined)return false;
   const language=fields["captions-language"];
   if(captions?typeof language!=="string"||canonicalLanguageTagV1(language)!==language:language!==undefined)return false;
   return size;
  }
  case "audio":return assetPair(fields,"")===true;
  case "iframe":return typeof fields["url"]==="string"&&embedIframeUrlAdmitted(fields["url"])&&fields["title"]!==undefined&&size;
  default:{
   const text=fields["source"];
   if(!source(text,kind==="math"?embedLimits.mathBytes:embedLimits.sourceBytes))return false;
   return kind!=="html"||canonicalHtml(text as string);
  }
 }
}

/** The plain-text stand-in of an embed for formats without one (DOCX, ODT): math and Mermaid keep their source as a
 * code paragraph; media keeps its title or public address. */
export function embedFallbackText(properties:Readonly<Record<string,unknown>>):{readonly code:boolean;readonly text:string}{
 const value=(name:string):unknown=>properties[`breditor/${name}`];
 const kind=value("embed-kind"),title=typeof value("title")==="string"?value("title") as string:undefined;
 if(kind==="math"||kind==="mermaid"||kind==="html")return {code:kind!=="html",text:kind==="html"?title??"":String(value("source")??"")};
 const start=value("start");
 const url=typeof value("provider")==="string"?embedProviderUrl(String(value("provider")),String(value("provider-media")),String(value("provider-id")),typeof start==="number"?start:undefined):typeof value("url")==="string"?value("url") as string:undefined;
 return {code:false,text:title&&url?`${title} (${url})`:title??url??""};
}
