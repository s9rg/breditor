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
export const embedHtmlElements:ReadonlySet<string>=new Set(["a","abbr","article","aside","b","blockquote","br","button","caption","cite","code","dd","del","div","dl","dt","em","figcaption","figure","footer","h1","h2","h3","h4","h5","h6","header","hr","i","ins","kbd","li","mark","ol","p","pre","q","s","samp","section","small","span","strong","sub","sup","table","tbody","td","tfoot","th","thead","tr","u","ul","var"]);
/** Containers dropped with their content by every policy (they can never be stored). */
const dropped:ReadonlySet<string>=new Set(["script","style","template","iframe","object","embed","noscript","svg","math","link","meta","base","form","input","textarea","select","frame","frameset","title","head"]);
const encoder=new TextEncoder();
const positive=(value:string,max:number):boolean=>/^[1-9][0-9]{0,3}$/.test(value)&&Number(value)<=max;
// --- Embed layout extension (owner decision 2026-12-11; Rust `html_policy::embed_style_admitted`) -----------------
/** Most bytes of one embed `style` attribute and most declarations in it. */
export const embedStyleLimits=Object.freeze({bytes:1024,declarations:32,valueBytes:256});
/** Layout and presentation properties an embed `style` may set (Rust `EMBED_STYLE_PROPERTIES`). */
export const embedStyleProperties:ReadonlySet<string>=new Set(["align-content","align-items","align-self","background-color","border","border-bottom","border-collapse","border-color","border-left","border-radius","border-right","border-spacing","border-style","border-top","border-width","bottom","box-sizing","clear","color","column-gap","display","flex","flex-basis","flex-direction","flex-flow","flex-grow","flex-shrink","flex-wrap","float","font-size","font-style","font-weight","gap","grid-auto-columns","grid-auto-flow","grid-auto-rows","grid-column","grid-column-end","grid-column-start","grid-row","grid-row-end","grid-row-start","grid-template-columns","grid-template-rows","height","justify-content","justify-items","justify-self","left","letter-spacing","line-height","list-style-type","margin","margin-bottom","margin-left","margin-right","margin-top","max-height","max-width","min-height","min-width","opacity","order","overflow","overflow-wrap","overflow-x","overflow-y","padding","padding-bottom","padding-left","padding-right","padding-top","place-content","place-items","place-self","position","right","row-gap","table-layout","text-align","text-decoration","text-indent","text-transform","top","vertical-align","white-space","width","word-break"]);
const embedStyleFunctions:ReadonlySet<string>=new Set(["calc","clamp","hsl","hsla","max","min","minmax","repeat","rgb","rgba"]);
/** One canonical declaration (`name` lowercase, `value` lowercase with single inner spaces). */
export function embedStyleDeclarationAdmitted(name:string,value:string):boolean{
 if(!embedStyleProperties.has(name)||value===""||encoder.encode(value).length>embedStyleLimits.valueBytes||value!==value.trim()||value.includes("  ")||!/^[a-z0-9#%.,()+\-/ ]+$/.test(value))return false;
 for(let at=value.indexOf("(");at>=0;at=value.indexOf("(",at+1)){const ident=/[a-z-]*$/.exec(value.slice(0,at))![0];if(!embedStyleFunctions.has(ident))return false;}
 return name!=="position"||value==="static"||value==="relative";
}
/** Rust `embed_style_admitted`: a canonical declaration list (`name:value` joined by `;`, each property once). */
export function embedStyleAdmitted(style:string):boolean{
 if(style===""||encoder.encode(style).length>embedStyleLimits.bytes)return false;
 const parts=style.split(";");if(parts.length>embedStyleLimits.declarations)return false;
 const seen=new Set<string>();
 return parts.every(part=>{const colon=part.indexOf(":");if(colon<0)return false;const name=part.slice(0,colon),value=part.slice(colon+1);if(seen.has(name))return false;seen.add(name);return embedStyleDeclarationAdmitted(name,value);});
}
/** The canonical form of an author `style`: allow-listed declarations only (a later one replaces an earlier one of
 * the same property), lowercase, single spaces. Undefined when nothing admitted remains or the result is over bound. */
export function canonicalEmbedStyle(raw:string):string|undefined{
 const declarations=new Map<string,string>();
 for(const part of raw.split(";")){
  const colon=part.indexOf(":");if(colon<0)continue;
  const name=part.slice(0,colon).trim().toLowerCase(),value=part.slice(colon+1).trim().toLowerCase().replace(/\s+/g," ");
  if(!embedStyleDeclarationAdmitted(name,value))continue;
  declarations.delete(name);declarations.set(name,value);
 }
 const style=[...declarations].map(([name,value])=>`${name}:${value}`).join(";");
 return style!==""&&embedStyleAdmitted(style)?style:undefined;
}
/** Rust `html_snippet::attribute_admitted`. */
export function embedHtmlAttributeAdmitted(element:string,attribute:string,value:string):boolean{
 switch(attribute){
  case "title":return encoder.encode(value).length<=1024;
  case "lang":return canonicalLanguageTagV1(value)===value;
  case "dir":return value==="ltr"||value==="rtl"||value==="auto";
  case "href":return element==="a"&&isImageLinkHrefFor(value,1);
  case "colspan":case "rowspan":return (element==="td"||element==="th")&&positive(value,1000);
  case "start":return element==="ol"&&positive(value,9999);
  // Layout extension: an inert `<button type="button">` and canonical `style` declarations.
  case "type":return element==="button"&&value==="button";
  case "style":return embedStyleAdmitted(value);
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
 /** `[element, attribute, value]`: such an element must carry exactly that value, else it is unwrapped (Rust
  * `RichHtmlPolicy::required`). */
 readonly required?:readonly (readonly [string,string,string])[];
 /** The canonical form of an author attribute value before the law checks it (undefined drops the attribute). */
 readonly canonicalize?:(element:string,attribute:string,value:string)=>string|undefined;
 readonly maxDepth:number;
}
/** The V6 HTML snippet embed policy (Rust `RICH_EMBED_HTML_POLICY`). */
export const embedHtmlPolicy:HtmlPolicy=Object.freeze({elements:embedHtmlElements,voidElements:new Set(["br","hr"]),attribute:embedHtmlAttributeAdmitted,maxDepth:64,required:[["button","type","button"] as const],canonicalize:(_element:string,attribute:string,value:string)=>attribute==="style"?canonicalEmbedStyle(value):value});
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
    const canonical=attributeName.test(name)?(policy.canonicalize?policy.canonicalize(tag,name,value):value):undefined;
    if(canonical!==undefined&&policy.attribute(tag,name,canonical)&&!attributes.has(name))attributes.set(name,canonical);else removed++;
   }
   // A required attribute that is missing (a `<button>` that is not `type="button"`) unwraps the element.
   if(policy.required?.some(([element,name,value])=>element===tag&&attributes.get(name)!==value)){removed++;out+=walk(adapter.children(node),depth);continue;}
   const open=`<${tag}${[...attributes].sort(([x],[y])=>x<y?-1:x>y?1:0).map(([name,value])=>` ${name}="${escapeAttribute(value)}"`).join("")}>`;
   out+=policy.voidElements.has(tag)?open:`${open}${walk(adapter.children(node),depth+1)}</${tag}>`;
  }
  return out;
 };
 return Object.freeze({html:walk(nodes,0),removed});
}

/** Rust `html_policy::admitted`: whether `fragment` is already canonical under `policy` (used to re-check a stored
 * snippet before export, so a foreign or tampered document can never widen what is written). */
export function embedHtmlAdmitted(fragment:string,policy:HtmlPolicy=embedHtmlPolicy):boolean{
 const stack:string[]=[];let rest=fragment;
 const unescape=(value:string):string=>value.replace(/&quot;/g,'"').replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&nbsp;/g,"\u00a0").replace(/&amp;/g,"&");
 const escaped=(text:string,attribute:boolean):boolean=>{
  const entities=attribute?["&amp;","&quot;","&lt;","&gt;","&nbsp;"]:["&amp;","&lt;","&gt;","&nbsp;"];
  for(let index=0;index<text.length;){
   const c=text[index]!;
   if(c==="&"){const entity=entities.find(e=>text.startsWith(e,index));if(!entity)return false;index+=entity.length;continue;}
   if(c==="<"||c===">"||c==="\u00a0"||c==="\0"||c==="\r"||attribute&&c==='"')return false;
   index++;
  }
  return true;
 };
 while(rest!==""){
  if(rest.startsWith("</")){const end=rest.indexOf(">");if(end<0||stack.pop()!==rest.slice(2,end))return false;rest=rest.slice(end+1);continue;}
  if(rest.startsWith("<")){
   const end=rest.search(/[ >]/);if(end<0)return false;
   const name=rest.slice(1,end);if(!policy.elements.has(name))return false;
   rest=rest.slice(end);let previous="";const values=new Map<string,string>();
   for(;;){
    if(rest.startsWith(">")){rest=rest.slice(1);break;}
    if(!rest.startsWith(" "))return false;
    const equals=rest.indexOf('="');if(equals<0)return false;
    const attribute=rest.slice(1,equals);
    if(attribute<=previous||!attributeName.test(attribute))return false;
    const close=rest.indexOf('"',equals+2);if(close<0)return false;
    const raw=rest.slice(equals+2,close),value=unescape(raw);
    if(!escaped(raw,true)||!policy.attribute(name,attribute,value))return false;
    values.set(attribute,value);previous=attribute;rest=rest.slice(close+1);
   }
   if(policy.required?.some(([element,attribute,value])=>element===name&&values.get(attribute)!==value))return false;
   if(!policy.voidElements.has(name)){if(stack.length===policy.maxDepth)return false;stack.push(name);}
   continue;
  }
  const end=rest.indexOf("<"),text=end<0?rest:rest.slice(0,end);
  if(!escaped(text,false))return false;rest=rest.slice(text.length);
 }
 return stack.length===0;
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
/** Built-in embed alignments (Rust `RICH_EMBED_ALIGNMENTS`). */
export const embedAlignments:readonly string[]=Object.freeze(["start","center","end","full"]);
/** A host style token (Rust `rich_embed_style_token_admitted`): lowercase letter, then lowercase letters, digits and
 * single inner hyphens, at most 32 bytes. */
export function embedStyleTokenAdmitted(token:unknown):token is string{return typeof token==="string"&&token.length<=32&&/^[a-z](?:[a-z0-9]|-(?=[a-z0-9]))*$/.test(token);}
/** Whether `fields` satisfy the embed value law; HTML sources must already be canonical (`canonicalHtml`). */
export function embedFieldsAdmitted(fields:EmbedFields,canonicalHtml:(html:string)=>boolean):boolean{
 const kind=fields["embed-kind"];if(typeof kind!=="string"||!embedKinds.includes(kind))return false;
 if(fields["title"]!==undefined&&!label(fields["title"],embedLimits.titleBytes))return false;
 if(fields["align"]!==undefined&&!embedAlignments.includes(fields["align"] as string))return false;
 if(fields["style"]!==undefined&&!embedStyleTokenAdmitted(fields["style"]))return false;
 const group=kind==="video"?(fields["provider"]!==undefined?"provider":"asset"):kind==="audio"?"audio":kind==="iframe"?"iframe":"source";
 if(Object.keys(fields).some(name=>name!=="embed-kind"&&name!=="title"&&name!=="align"&&name!=="style"&&!allowed[group]!.includes(name)))return false;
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
