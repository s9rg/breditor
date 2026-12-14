// Rich V6 embeds (docs/RICH_LANGUAGE_V6.md slice 12): stored fields, provider URL recognition, the canonical HTML
// snippet sanitizer, live presentation and owner-bound controls. Rust owns grammar (the value law in `embed.rs`),
// identities and history. Rendering is host-opt-in per kind: without a host renderer an embed shows its title, link
// or source, and nothing is fetched or executed.
import type {RichCoreEditor,RichSelectionPolicy} from "./core.js";
import {positionAfter,type ActionContext,type ToolbarControl} from "./actions.js";
import type {RichControlAttachPort,RichToolbarField,RichToolbarReading} from "./toolbar_control_view.js";
import {id,type ElementNode} from "./model.js";
import {isImageLinkHrefV1} from "@breditor/browser/presentation";
import {canonicalTextLanguage} from "./text_language.js";
import {requireCustomBlockRenderers,type RichCustomBlockRenderer} from "./custom_block.js";
import {chemistryBody,chemistryToLatex,expandChemistry} from "./chemistry.js";
import {mountInkCapture,type RichHandwritingRecognizer} from "./handwriting.js";

/** Rich V6 inline math (Rust `inline_math.rs`): an atomic valued inline format over the exact text of its LaTeX
 * source. Slice 12a stores and renders it as source text; authoring and host rendering are slice 12c. */
export const richInlineMathFormat="breditor/inline-math";
export const richInlineMathSourceProperty="breditor/math-source";
/** Group runs into stretches of one equal inline math literal (`math`, its pieces without the literal) and others. */
export function groupInlineMathRuns<R extends {readonly text:string;readonly formats:readonly {readonly type:string;readonly properties:Readonly<Record<string,unknown>>}[]}>(runs:readonly R[],rebuild:(run:R,text:string,formats:R["formats"])=>R):({kind:"run";run:R}|{kind:"math";source:string;pieces:R[]})[]{
 const items:({kind:"run";run:R}|{kind:"math";source:string;pieces:R[]})[]=[];
 // Each item is one unit: a stretch of equal literals is whole copies of the source, split at every copy's end.
 let open:{kind:"math";source:string;pieces:R[]}|undefined,filled=0;
 for(const run of runs){
  const source=inlineMathSourceOf(run);
  if(source===undefined){items.push({kind:"run",run});open=undefined;continue;}
  if(open?.source!==source){open=undefined;}
  const formats=run.formats.filter(format=>format.type!==richInlineMathFormat);
  let rest=run.text;
  while(rest){
   if(!open){open={kind:"math",source,pieces:[]};items.push(open);filled=0;}
   const take=Math.min(rest.length,Math.max(1,source.length-filled));
   open.pieces.push(rebuild(run,rest.slice(0,take),formats));rest=rest.slice(take);filled+=take;
   if(filled>=source.length)open=undefined;
  }
 }
 return items;
}
/** The source of a run's inline math literal, if any. */
export function inlineMathSourceOf(run:{readonly formats:readonly {readonly type:string;readonly properties:Readonly<Record<string,unknown>>}[]}):string|undefined{
 const value=run.formats.find(format=>format.type===richInlineMathFormat)?.properties[richInlineMathSourceProperty];return typeof value==="string"?value:undefined;
}

/** Atomic, content-free embed kind, admitted wherever a horizontal rule is. */
export const richEmbedKind="breditor/embed";
/** Class shared by the live and static embeds. */
export const richEmbedClass="breditor-embed";
/** Bounds identical to Rust `RICH_EMBED_*`. */
export const richEmbedLimits=Object.freeze({mathBytes:8*1024,sourceBytes:24*1024,titleBytes:256,urlBytes:2048,maxStart:359_999});
export type RichEmbedKindName="video"|"audio"|"iframe"|"math"|"mermaid"|"html";
/** Built-in block alignments an embed may store in `align` (Rust `RICH_EMBED_ALIGNMENTS`); absent is the default
 * flow placement. */
export const richEmbedAlignments:readonly ("start"|"center"|"end"|"full")[]=Object.freeze(["start","center","end","full"]);
/** The maximum byte length of a host style token in `style` (Rust `RICH_EMBED_STYLE_TOKEN_BYTES`). */
export const richEmbedStyleTokenBytes=32;
/** A host style token: a lowercase letter, then lowercase letters, digits and single inner hyphens (Rust
 * `rich_embed_style_token_admitted`). The document stores only the token; the host declares which exist. */
export function embedStyleTokenAdmitted(token:unknown):token is string{return typeof token==="string"&&token.length<=richEmbedStyleTokenBytes&&/^[a-z](?:[a-z0-9]|-(?=[a-z0-9]))*$/.test(token);}
export const richEmbedKinds:readonly RichEmbedKindName[]=Object.freeze(["video","audio","iframe","math","mermaid","html"]);
/** An embed's stored fields by local name, without `block-id` (the `insertEmbed`/`setEmbed` wire form). */
export type RichEmbedFields=Readonly<Record<string,string|number|boolean>>;
export type RichEmbedProvider="youtube"|"vimeo"|"twitch";
export interface RichProviderReference {readonly provider:RichEmbedProvider;readonly media:"video"|"clip"|"channel";readonly id:string;readonly start?:number;readonly privacy?:boolean}

export const isEmbed=(node:ElementNode|undefined):boolean=>node?.type===richEmbedKind;
/** The stored fields of an embed element. */
export function embedFields(node:ElementNode):RichEmbedFields{
 const fields:Record<string,string|number|boolean>={};
 for(const [name,value]of Object.entries(node.properties)){
  if(name==="breditor/block-id"||!name.startsWith("breditor/"))continue;
  if(typeof value==="string"||typeof value==="number"||typeof value==="boolean")fields[name.slice(9)]=value;
 }
 return Object.freeze(fields);
}
const isCanonicalTextLanguage=(value:string):boolean=>canonicalTextLanguage(value)===value;
const encoder=new TextEncoder(),bytes=(value:string):number=>encoder.encode(value).length;
const word=/^[A-Za-z0-9_-]+$/,digits=/^[1-9][0-9]{0,11}$/;
/** Rust `provider_id_admitted`. */
export function providerIdAdmitted(provider:string,media:string,value:string):boolean{
 if(provider==="youtube"&&media==="video")return value.length===11&&word.test(value);
 if((provider==="vimeo"||provider==="twitch")&&media==="video")return digits.test(value);
 if(provider==="twitch"&&media==="clip")return value.length<=100&&word.test(value);
 if(provider==="twitch"&&media==="channel")return /^[a-z0-9_]{3,25}$/.test(value);
 return false;
}
const twitchTime=(seconds:number):string=>`${Math.floor(seconds/3600)}h${Math.floor(seconds/60)%60}m${seconds%60}s`;
/** Rust `provider_url`: the public page of a provider reference. */
export function providerUrl(provider:string,media:string,value:string,start?:number):string|undefined{
 const t=start!==undefined&&start>0?start:undefined;
 if(provider==="youtube"&&media==="video")return `https://www.youtube.com/watch?v=${value}${t?`&t=${t}s`:""}`;
 if(provider==="vimeo"&&media==="video")return `https://vimeo.com/${value}${t?`#t=${t}s`:""}`;
 if(provider==="twitch"&&media==="video")return `https://www.twitch.tv/videos/${value}${t?`?t=${twitchTime(t)}`:""}`;
 if(provider==="twitch"&&media==="clip")return `https://clips.twitch.tv/${value}`;
 if(provider==="twitch"&&media==="channel")return `https://www.twitch.tv/${value}`;
 return undefined;
}
/** `90`, `90s`, `1m30s`, `1h2m3s` → seconds (undefined when malformed or out of range). */
function seconds(value:string|null):number|undefined{
 if(value===null||value==="")return undefined;
 const match=/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(value);if(!match||!match[0])return undefined;
 const total=Number(match[1]??0)*3600+Number(match[2]??0)*60+Number(match[3]??0);
 return Number.isSafeInteger(total)&&total>=1&&total<=richEmbedLimits.maxStart?total:undefined;
}
/**
 * Recognize the documented URL forms of a provider video, clip or channel (YouTube watch/short/embed/youtu.be and
 * the privacy-enhanced `youtube-nocookie.com` host, Vimeo pages and players, Twitch VODs, clips and channels).
 * Returns the canonical reference, or undefined for any other URL. Never fetches.
 */
export function recognizeProviderUrl(value:string):RichProviderReference|undefined{
 let url:URL;try{url=new URL(value.trim());}catch{return undefined;}
 if(url.protocol!=="https:"&&url.protocol!=="http:")return undefined;
 const host=url.hostname.toLowerCase().replace(/^(www|m)\./,""),path=url.pathname.split("/").filter(Boolean);
 const done=(provider:RichEmbedProvider,media:RichProviderReference["media"],value:string|undefined,start?:number,privacy?:boolean):RichProviderReference|undefined=>
  value!==undefined&&providerIdAdmitted(provider,media,value)?Object.freeze({provider,media,id:value,...(start!==undefined&&media==="video"?{start}:{}),...(privacy?{privacy:true}:{})}):undefined;
 const hash=new URLSearchParams(url.hash.slice(1));
 if(host==="youtube.com"||host==="youtube-nocookie.com"||host==="youtu.be"){
  const start=seconds(url.searchParams.get("t")??url.searchParams.get("start")??hash.get("t"));
  const privacy=host==="youtube-nocookie.com";
  if(host==="youtu.be")return done("youtube","video",path[0],start);
  if(path[0]==="watch")return done("youtube","video",url.searchParams.get("v")??undefined,start,privacy);
  if(path[0]==="embed"||path[0]==="shorts"||path[0]==="live"||path[0]==="v")return done("youtube","video",path[1],start,privacy);
  return undefined;
 }
 if(host==="vimeo.com"||host==="player.vimeo.com"){
  const start=seconds(hash.get("t")??url.searchParams.get("t"));
  return done("vimeo","video",host==="player.vimeo.com"?(path[0]==="video"?path[1]:undefined):path.find(part=>/^\d+$/.test(part)),start);
 }
 if(host==="clips.twitch.tv")return done("twitch","clip",path[0]==="embed"?url.searchParams.get("clip")??undefined:path[0]);
 if(host==="twitch.tv"||host==="player.twitch.tv"){
  if(host==="player.twitch.tv"){
   const video=url.searchParams.get("video")?.replace(/^v/,""),channel=url.searchParams.get("channel")?.toLowerCase();
   return video?done("twitch","video",video,seconds(url.searchParams.get("time"))):done("twitch","channel",channel);
  }
  if(path[0]==="videos")return done("twitch","video",path[1],seconds(url.searchParams.get("t")));
  if(path[1]==="clip")return done("twitch","clip",path[2]);
  if(path.length===1)return done("twitch","channel",path[0]!.toLowerCase());
 }
 return undefined;
}
/** Canonical `https:` iframe URL (Rust `iframe_url_admitted`). */
export function iframeUrlAdmitted(value:string):boolean{return value.length<=richEmbedLimits.urlBytes&&value.startsWith("https://")&&isImageLinkHrefV1(value);}
/**
 * Fields for a pasted or typed URL: a recognized provider reference becomes a provider video; any other canonical
 * `https:` URL becomes a generic iframe (it needs an accessible title, by default the URL's host). Undefined for
 * anything else, so the caller keeps the text as ordinary input.
 */
export function embedFieldsFromUrl(value:string,title?:string):RichEmbedFields|undefined{
 const provider=recognizeProviderUrl(value),label=title?.trim()?title:undefined;
 if(provider)return Object.freeze({"embed-kind":"video",provider:provider.provider,"provider-media":provider.media,"provider-id":provider.id,...(provider.start!==undefined?{start:provider.start}:{}),...(provider.privacy?{privacy:true}:{}),...(label?{title:label}:{})});
 let url:URL;try{url=new URL(value.trim());}catch{return undefined;}
 const canonical=url.href;
 return iframeUrlAdmitted(canonical)?Object.freeze({"embed-kind":"iframe",url:canonical,title:label??url.hostname}):undefined;
}

// --- Canonical HTML snippet subset (Rust `embed::html_snippet`) -------------------------------------------------
export const richEmbedHtmlElements:readonly string[]=Object.freeze(["a","abbr","article","aside","b","blockquote","br","button","caption","cite","code","dd","del","div","dl","dt","em","figcaption","figure","footer","h1","h2","h3","h4","h5","h6","header","hr","i","ins","kbd","li","mark","ol","p","pre","q","s","samp","section","small","span","strong","sub","sup","table","tbody","td","tfoot","th","thead","tr","u","ul","var"]);
/** Containers dropped with their content by every policy (they can never be stored). */
const dropped:ReadonlySet<string>=new Set(["script","style","template","iframe","object","embed","noscript","svg","math","link","meta","base","form","input","textarea","select","frame","frameset","title","head"]);
const positive=(value:string,max:number):boolean=>/^[1-9][0-9]{0,3}$/.test(value)&&Number(value)<=max;
/**
 * One HTML allowlist (Rust `html_policy::RichHtmlPolicy`): the elements, the void elements written without a
 * closing tag, the attribute law, the nesting bound and the stored byte bound. Every policy shares the canonical
 * form and drops `script`, `style` and the other resource containers with their content. The embed snippet uses
 * `richEmbedHtmlPolicy`; another feature (V6 slice 17 General HTML Support) passes its own.
 */
export interface RichHtmlPolicy {
 readonly elements:ReadonlySet<string>;
 readonly voidElements:ReadonlySet<string>;
 readonly attribute:(element:string,attribute:string,value:string)=>boolean;
 /** `[element, attribute, value]`: such an element must carry exactly that value, else it is unwrapped (Rust
  * `RichHtmlPolicy::required`). */
 readonly required?:readonly (readonly [string,string,string])[];
 /** The canonical form of an author attribute value before the law checks it (undefined drops the attribute). */
 readonly canonicalize?:(element:string,attribute:string,value:string)=>string|undefined;
 readonly maxDepth:number;
 readonly maxBytes:number;
}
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
/** Rust `html_policy::embed_attribute_admitted`. */
export function htmlSnippetAttributeAdmitted(element:string,attribute:string,value:string):boolean{
 switch(attribute){
  case "title":return bytes(value)<=1024;
  case "lang":return isCanonicalTextLanguage(value);
  case "dir":return value==="ltr"||value==="rtl"||value==="auto";
  case "href":return element==="a"&&isImageLinkHrefV1(value);
  case "colspan":case "rowspan":return (element==="td"||element==="th")&&positive(value,1000);
  case "start":return element==="ol"&&positive(value,9999);
  // Layout extension: an inert `<button type="button">` and canonical `style` declarations.
  case "type":return element==="button"&&value==="button";
  case "style":return embedStyleAdmitted(value);
  default:return false;
 }
}
/** The V6 HTML snippet embed policy (Rust `RICH_EMBED_HTML_POLICY`). */
export const richEmbedHtmlPolicy:RichHtmlPolicy=Object.freeze({elements:new Set(richEmbedHtmlElements),voidElements:new Set(["br","hr"]),attribute:htmlSnippetAttributeAdmitted,maxDepth:64,required:[["button","type","button"] as const],canonicalize:(_element:string,attribute:string,value:string)=>attribute==="style"?canonicalEmbedStyle(value):value,maxBytes:richEmbedLimits.sourceBytes});
/** Canonical attribute names under every policy (Rust `html_policy::attribute_name`). */
const attributeName=/^[a-z][a-z0-9-]{0,63}$/;
const escapeText=(value:string):string=>value.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/ /g,"&nbsp;");
const escapeAttribute=(value:string):string=>escapeText(value).replace(/"/g,"&quot;");
/** A minimal tree view so the DOM (here) and the interchange HTML tree share one serializer. */
export interface RichEmbedHtmlAdapter<N> {kind(node:N):"element"|"text"|"other";tag(node:N):string;attributes(node:N):readonly (readonly [string,string])[];children(node:N):readonly N[];text(node:N):string}
/**
 * Serialize `nodes` into the canonical sanitized subset: allow-listed elements and attributes only (sorted by name;
 * dropped containers such as `script` lose their content, other unknown elements keep their children), canonical
 * escapes, `\r` removed, at most `policy.maxDepth` levels (default: the embed policy). Returns `{html, removed}`
 * where `removed` counts dropped markup.
 */
export function serializeEmbedHtml<N>(nodes:readonly N[],adapter:RichEmbedHtmlAdapter<N>,policy:RichHtmlPolicy=richEmbedHtmlPolicy):{readonly html:string;readonly removed:number}{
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
   const open=`<${tag}${[...attributes].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([name,value])=>` ${name}="${escapeAttribute(value)}"`).join("")}>`;
   out+=policy.voidElements.has(tag)?open:`${open}${walk(adapter.children(node),depth+1)}</${tag}>`;
  }
  return out;
 };
 return Object.freeze({html:walk(nodes,0),removed});
}
const domAdapter:RichEmbedHtmlAdapter<Node>={
 kind:node=>node.nodeType===1?"element":node.nodeType===3?"text":"other",
 tag:node=>(node as Element).localName,
 attributes:node=>[...(node as Element).attributes].map(attribute=>[attribute.name,attribute.value] as const),
 children:node=>[...((node as Element).localName==="template"?(node as HTMLTemplateElement).content.childNodes:node.childNodes)],
 text:node=>node.textContent??"",
};
/**
 * Sanitize author HTML into the canonical stored subset with an inert `template` parse (no script runs and no
 * resource loads) under `policy` (default: the embed policy). Returns undefined when nothing but whitespace remains
 * or the result exceeds the policy's byte bound.
 */
export function sanitizeEmbedHtml(document:Document,html:string,policy:RichHtmlPolicy=richEmbedHtmlPolicy):{readonly html:string;readonly removed:number}|undefined{
 const template=document.createElement("template");template.innerHTML=html;
 const result=serializeEmbedHtml([...template.content.childNodes],domAdapter,policy);
 return result.html.trim()&&bytes(result.html)<=policy.maxBytes?result:undefined;
}

// --- Field checks (Rust `embed::check`), so controls refuse before a native call -----------------------------------
const label=(value:unknown,max:number):boolean=>typeof value==="string"&&value.trim()!==""&&bytes(value)<=max&&!/[\u0000-\u0008\u000a-\u001f\u007f-\u009f]/.test(value);
const source=(value:unknown,max:number):boolean=>typeof value==="string"&&value.trim()!==""&&bytes(value)<=max&&!/[\0\r]/.test(value);
const integer=(value:unknown,min:number,max:number):boolean=>typeof value==="number"&&Number.isSafeInteger(value)&&value>=min&&value<=max;
const assetPair=(fields:RichEmbedFields,prefix:string):boolean|undefined=>{
 const a=fields[`${prefix}asset-id`],g=fields[`${prefix}asset-generation`];
 if(a===undefined&&g===undefined)return false;
 return typeof a==="string"&&typeof g==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(a)&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(g)?true:undefined;
};
const allowed:Readonly<Record<string,readonly string[]>>={
 provider:["provider","provider-media","provider-id","start","privacy","width","height"],
 asset:["asset-id","asset-generation","poster-asset-id","poster-asset-generation","captions-asset-id","captions-asset-generation","captions-language","width","height"],
 audio:["asset-id","asset-generation"],iframe:["url","width","height"],source:["source"],
};
/** Whether `fields` satisfy the embed value law (the native owner checks again). An HTML source must be canonical:
 * `options.html` decides, else the DOM sanitizer when a `document` exists; without either it is refused. */
export function embedFieldsAdmitted(fields:RichEmbedFields,options:{readonly html?:(source:string)=>boolean}={}):boolean{
 const kind=fields["embed-kind"];if(typeof kind!=="string"||!richEmbedKinds.includes(kind as RichEmbedKindName))return false;
 if(fields["title"]!==undefined&&!label(fields["title"],richEmbedLimits.titleBytes))return false;
 if(fields["align"]!==undefined&&!richEmbedAlignments.includes(fields["align"] as "start"))return false;
 if(fields["style"]!==undefined&&!embedStyleTokenAdmitted(fields["style"]))return false;
 const group=kind==="video"?(fields["provider"]!==undefined?"provider":"asset"):kind==="audio"?"audio":kind==="iframe"?"iframe":"source";
 if(Object.keys(fields).some(name=>name!=="embed-kind"&&name!=="title"&&name!=="align"&&name!=="style"&&!allowed[group]!.includes(name)))return false;
 const size=(fields["width"]===undefined)===(fields["height"]===undefined)&&(fields["width"]===undefined||integer(fields["width"],1,4096)&&integer(fields["height"],1,4096));
 switch(group){
  case "provider":{
   const provider=fields["provider"],media=fields["provider-media"],value=fields["provider-id"];
   if(typeof provider!=="string"||typeof media!=="string"||typeof value!=="string"||!providerIdAdmitted(provider,media,value))return false;
   if(fields["start"]!==undefined&&(!integer(fields["start"],1,richEmbedLimits.maxStart)||media!=="video"))return false;
   if(fields["privacy"]!==undefined&&(fields["privacy"]!==true||provider!=="youtube"))return false;
   return size;
  }
  case "asset":{
   if(assetPair(fields,"")!==true||assetPair(fields,"poster-")===undefined)return false;
   const captions=assetPair(fields,"captions-");if(captions===undefined)return false;
   const language=fields["captions-language"];
   if(captions?typeof language!=="string"||!isCanonicalTextLanguage(language):language!==undefined)return false;
   return size;
  }
  case "audio":return assetPair(fields,"")===true;
  case "iframe":return typeof fields["url"]==="string"&&iframeUrlAdmitted(fields["url"])&&fields["title"]!==undefined&&size;
  default:{
   const text=fields["source"];
   if(!source(text,kind==="math"?richEmbedLimits.mathBytes:richEmbedLimits.sourceBytes))return false;
   if(kind!=="html")return true;
   if(options.html)return options.html(text as string);
   return typeof document!=="undefined"&&sanitizeEmbedHtml(document,text as string)?.html===text;
  }
 }
}

// --- Presentation ----------------------------------------------------------------------------------------------------
/**
 * Host opt-in per kind. Without an entry an embed renders as an inert placeholder (title and link, or its source).
 * - `video`/`iframe`: allow-listed providers / exact iframe origins render a sandboxed `iframe` (fixed `sandbox`,
 *   `referrerpolicy="strict-origin-when-cross-origin"`, `loading="lazy"`); YouTube privacy uses youtube-nocookie.com.
 * - `media`: resolve an audio/video/poster/caption asset binding to a URL (as images do).
 * - `math`/`mermaid`: render `source` into `target` (return or resolve false to keep the source fallback). Core never
 *   runs Mermaid or a math engine; a host Mermaid renderer must use `securityLevel: "strict"`.
 * - `html`: render the stored sanitized snippet (it is inert; still opt-in).
 * - `inlineMath` (slice 12c): render an inline formula's source into `target`, which lives in a shadow root of a
 *   non-editable island (so its text never enters the editable text flow); for example
 *   `createKatexMathRenderer(katex, {displayMode: false, stylesheet})`. Without it inline math shows its source.
 */
export interface RichEmbedHost {
 readonly providers?:readonly RichEmbedProvider[];
 /** Twitch requires the embedding page's host name(s) as `parent`. */
 readonly twitchParents?:readonly string[];
 readonly iframeOrigins?:readonly string[];
 readonly media?:(binding:{readonly asset:string;readonly generation:string})=>string|undefined;
 readonly math?:(source:string,target:HTMLElement)=>boolean|void|Promise<boolean|void>;
 readonly mermaid?:(source:string,target:HTMLElement)=>boolean|void|Promise<boolean|void>;
 readonly inlineMath?:(source:string,target:HTMLElement)=>boolean|void|Promise<boolean|void>;
 readonly html?:boolean;
 /** Slice 15: renderers for registered custom block kinds, keyed by kind (see `RichCustomBlockRenderer`). A kind
  * without one shows its opaque card. */
 readonly customBlocks?:Readonly<Record<string,RichCustomBlockRenderer>>;
 /** Host-declared embed styles (at most 32, unique tokens): the **Placement** control offers them, and only a
  * declared token reaches the view as `data-breditor-embed-style`; the host's stylesheet styles it. An embed whose
  * stored token is not declared renders with the default presentation and `data-embed-style-state="unavailable"`. */
 readonly styles?:readonly RichEmbedStyle[];
 /** Handwritten math: a host recognizer (see `RichHandwritingRecognizer`). The Equation control then shows an
  * ink-capture panel whose candidates fill the LaTeX field for review before Apply. No model ships with Breditor. */
 readonly handwriting?:RichHandwritingRecognizer;
 /** Number block equations (1), (2), … in document order (live: CSS counters; see the static and HTML options). */
 readonly equationNumbers?:boolean;
}
/** One host embed style: its stored token and the label the Placement control shows. */
export interface RichEmbedStyle {readonly token:string;readonly label:string}
const richEmbedMaxStyles=32;
/** The host's declared style for `token`, if any. */
export function declaredEmbedStyle(host:RichEmbedHost|undefined,token:unknown):RichEmbedStyle|undefined{return typeof token==="string"?host?.styles?.find(style=>style.token===token):undefined;}
/** Validate host embed options (`RenderOptions.embeds`); throws `TypeError`. */
export function requireRichEmbedHost(host:unknown):asserts host is RichEmbedHost|undefined{
 if(host===undefined)return;
 if(host===null||typeof host!=="object")throw new TypeError("embeds must be an object");
 const h=host as Record<string,unknown>,list=(name:string,check:(value:unknown)=>boolean)=>{const value=h[name];if(value!==undefined&&(!Array.isArray(value)||!value.every(check)))throw new TypeError(`embeds.${name} is invalid`);};
 list("providers",value=>value==="youtube"||value==="vimeo"||value==="twitch");
 list("twitchParents",value=>typeof value==="string"&&/^[a-z0-9.-]{1,253}$/.test(value));
 list("iframeOrigins",value=>{if(typeof value!=="string")return false;try{const url=new URL(value);return url.protocol==="https:"&&url.origin===value;}catch{return false;}});
 for(const name of ["media","math","mermaid","inlineMath"])if(h[name]!==undefined&&typeof h[name]!=="function")throw new TypeError(`embeds.${name} must be a function`);
 if(h["html"]!==undefined&&typeof h["html"]!=="boolean")throw new TypeError("embeds.html must be a boolean");
 const styles=h["styles"];
 if(styles!==undefined){
  if(!Array.isArray(styles)||styles.length>richEmbedMaxStyles)throw new TypeError("embeds.styles is invalid");
  const seen=new Set<string>();
  for(const style of styles as unknown[]){
   const s=style as Record<string,unknown>|null;
   if(s===null||typeof s!=="object"||!embedStyleTokenAdmitted(s["token"])||seen.has(s["token"])||!label(s["label"],richEmbedLimits.titleBytes))throw new TypeError("embeds.styles is invalid");
   seen.add(s["token"]);
  }
 }
 requireCustomBlockRenderers(h["customBlocks"]);
 if(h["handwriting"]!==undefined&&typeof h["handwriting"]!=="function")throw new TypeError("embeds.handwriting must be a function");
 if(h["equationNumbers"]!==undefined&&typeof h["equationNumbers"]!=="boolean")throw new TypeError("embeds.equationNumbers must be a boolean");
}
export const richEmbedSandbox="allow-scripts allow-same-origin allow-presentation allow-popups";
/** The player URL a provider reference renders with under `host` (undefined when not allowed). */
export function providerPlayerUrl(fields:RichEmbedFields,host:RichEmbedHost|undefined):string|undefined{
 const provider=fields["provider"],media=fields["provider-media"],value=fields["provider-id"],start=typeof fields["start"]==="number"?fields["start"]:undefined;
 if(typeof provider!=="string"||typeof value!=="string"||!host?.providers?.includes(provider as RichEmbedProvider))return undefined;
 if(provider==="youtube")return `https://www.${fields["privacy"]===true?"youtube-nocookie":"youtube"}.com/embed/${value}${start?`?start=${start}`:""}`;
 if(provider==="vimeo")return `https://player.vimeo.com/video/${value}${start?`#t=${start}s`:""}`;
 const parents=(host.twitchParents??[]).filter(parent=>/^[a-z0-9.-]+$/i.test(parent));if(!parents.length)return undefined;
 const parent=parents.map(name=>`parent=${encodeURIComponent(name)}`).join("&");
 if(media==="clip")return `https://clips.twitch.tv/embed?clip=${encodeURIComponent(value)}&${parent}`;
 if(media==="channel")return `https://player.twitch.tv/?channel=${encodeURIComponent(value)}&${parent}`;
 return `https://player.twitch.tv/?video=v${value}${start?`&time=${twitchTime(start)}`:""}&${parent}`;
}
/** A generic iframe renders only for a canonical `https:` URL whose origin the host listed and that is not the
 * embedding page's own origin (`allow-scripts allow-same-origin` on a same-origin frame would lift the sandbox). */
const iframeAllowed=(document:Document,url:string,host:RichEmbedHost|undefined):boolean=>{
 if(!iframeUrlAdmitted(url))return false;
 try{const origin=new URL(url).origin;return host?.iframeOrigins?.includes(origin)===true&&origin!==document.defaultView?.location.origin;}catch{return false;}
};
export interface RichEmbedLabels {readonly embed:string;readonly video:string;readonly audio:string;readonly iframe:string;readonly math:string;readonly mermaid:string;readonly html:string;readonly unavailable:string}
export const defaultRichEmbedLabels:RichEmbedLabels=Object.freeze({embed:"Embed",video:"Video",audio:"Audio",iframe:"Embedded page",math:"Equation",mermaid:"Diagram",html:"HTML snippet",unavailable:"Media unavailable"});
function frame(document:Document,src:string,title:string,fields:RichEmbedFields):HTMLIFrameElement{
 const element=document.createElement("iframe");element.src=src;element.title=title;element.setAttribute("sandbox",richEmbedSandbox);
 element.setAttribute("referrerpolicy","strict-origin-when-cross-origin");element.setAttribute("loading","lazy");element.setAttribute("allowfullscreen","");
 element.setAttribute("allow","fullscreen; picture-in-picture");
 if(typeof fields["width"]==="number")element.width=String(fields["width"]);if(typeof fields["height"]==="number")element.height=String(fields["height"]);
 return element;
}
/**
 * Live, non-editable embed: a `figure` that is node-selectable as one atom, with the host-rendered body or an inert
 * placeholder. `live` marks the editing surface (players render inert there unless the host allows them).
 */
export function createEmbedElement(document:Document,node:ElementNode,host:RichEmbedHost|undefined,labels:RichEmbedLabels=defaultRichEmbedLabels):HTMLElement{
 const block=id(node),fields=embedFields(node),kind=String(fields["embed-kind"]??""),figure=document.createElement("figure");
 figure.className=richEmbedClass;figure.dataset["richBlock"]=block;figure.dataset["richEmbed"]=kind;figure.dataset["selectNode"]=block;
 figure.setAttribute("contenteditable","false");
 // Placement: the built-in alignment, and the host style only when the host declares its token.
 if(richEmbedAlignments.includes(fields["align"] as "start"))figure.dataset["breditorEmbedAlign"]=String(fields["align"]);
 if(fields["style"]!==undefined){
  if(declaredEmbedStyle(host,fields["style"])){figure.dataset["breditorEmbedStyle"]=String(fields["style"]);figure.dataset["embedStyleState"]="ready";}
  else figure.dataset["embedStyleState"]="unavailable";
 }
 const title=typeof fields["title"]==="string"?fields["title"]:undefined,name=labels[kind as keyof RichEmbedLabels]??labels.embed;
 figure.setAttribute("aria-label",title?`${name}: ${title}`:name);
 const caption=(text:string):void=>{const element=document.createElement("figcaption");element.textContent=text;figure.append(element);};
 const fallbackLink=(href:string,text:string):void=>{if(!iframeUrlAdmitted(href)){caption(text);return;}const link=document.createElement("a");link.href=href;link.textContent=text;link.rel="noopener noreferrer";link.target="_blank";link.dataset["richEmbedLink"]="";link.tabIndex=-1;
  // Inert while editing (a click selects the embed); a read-only surface follows it.
  link.addEventListener("click",event=>{if(link.closest('[contenteditable="true"]'))event.preventDefault();});const p=document.createElement("p");p.append(link);figure.append(p);};
 const sourceBlock=(language:string):HTMLElement=>{const pre=document.createElement("pre"),code=document.createElement("code");code.className=`language-${language}`;code.textContent=String(fields["source"]??"");pre.append(code);figure.append(pre);return pre;};
 const resolve=(prefix:string):string|undefined=>{
  const asset=fields[`${prefix}asset-id`],generation=fields[`${prefix}asset-generation`];
  if(typeof asset!=="string"||typeof generation!=="string")return undefined;
  // Like image assets, a host may resolve to an object URL or a relative path; media `src` never runs script, but
  // only network and object URLs are kept (no `javascript:`, `data:` or other schemes).
  try{const url=host?.media?.({asset,generation});if(typeof url!=="string"||!url)return undefined;const protocol=new URL(url,document.baseURI).protocol;return protocol==="https:"||protocol==="http:"||protocol==="blob:"?url:undefined;}catch{return undefined;}
 };
 if(kind==="video"&&typeof fields["provider"]==="string"){
  figure.dataset["embedProvider"]=String(fields["provider"]);
  const page=providerUrl(String(fields["provider"]),String(fields["provider-media"]),String(fields["provider-id"]),typeof fields["start"]==="number"?fields["start"]:undefined)??"";
  const player=providerPlayerUrl(fields,host);
  if(player){figure.append(frame(document,player,title??name,fields));figure.dataset["embedState"]="ready";}
  else{fallbackLink(page,title??page);figure.dataset["embedState"]="placeholder";}
 }else if(kind==="video"||kind==="audio"){
  const src=resolve("");
  if(src){
   const media=document.createElement(kind);media.controls=true;media.src=src;media.preload="metadata";
   if(title)media.title=title;
   if(media instanceof HTMLVideoElement){
    const poster=resolve("poster-");if(poster)media.poster=poster;
    if(typeof fields["width"]==="number")media.width=fields["width"];if(typeof fields["height"]==="number")media.height=fields["height"];
    const track=resolve("captions-");
    if(track&&typeof fields["captions-language"]==="string"){const element=document.createElement("track");element.kind="captions";element.srclang=fields["captions-language"];element.src=track;element.default=true;media.append(element);}
   }
   figure.append(media);figure.dataset["embedState"]="ready";
  }else{caption(`${labels.unavailable}${title?`: ${title}`:""}`);figure.dataset["embedState"]="unresolved";}
 }else if(kind==="iframe"){
  const url=String(fields["url"]??"");
  if(iframeAllowed(document,url,host)){figure.append(frame(document,url,title??url,fields));figure.dataset["embedState"]="ready";}
  else{fallbackLink(url,title??url);figure.dataset["embedState"]="placeholder";}
 }else if(kind==="math"||kind==="mermaid"){
  const renderer=kind==="math"?host?.math:host?.mermaid,fallback=sourceBlock(kind==="math"?"latex":"mermaid");
  // Equation numbering: a counter-driven label (the number is not part of the document).
  if(kind==="math"&&host?.equationNumbers===true){figure.dataset["equationNumbered"]="";const number=document.createElement("span");number.className="breditor-equation-number";number.setAttribute("aria-hidden","true");figure.append(number);}
  figure.dataset["embedState"]="source";
  if(renderer){
   const target=document.createElement("div");target.className=`${richEmbedClass}-rendered`;
   // A rendered image that later fails to load (for example a diagram) brings the source back. Image errors do not
   // bubble, so listen in the capture phase.
   target.addEventListener("error",event=>{if(!(event.target instanceof HTMLImageElement))return;target.remove();fallback.hidden=false;figure.dataset["embedState"]="error";},{capture:true});
   const settle=(ok:boolean|void):void=>{if(ok===false)return;fallback.hidden=true;figure.insertBefore(target,fallback);figure.dataset["embedState"]="ready";};
   try{const result=renderer(kind==="math"?expandChemistry(String(fields["source"])):String(fields["source"]),target);if(result instanceof Promise)void result.then(settle,()=>{figure.dataset["embedState"]="error";});else settle(result);}
   catch{figure.dataset["embedState"]="error";}
  }
 }else if(kind==="html"){
  if(host?.html===true){
   const body=document.createElement("div");body.className=`${richEmbedClass}-html`;
   // The stored snippet is in the canonical inert subset; sanitize again so a foreign document cannot widen it.
   body.innerHTML=sanitizeEmbedHtml(document,String(fields["source"]??""))?.html??"";
   // Links and inert buttons stay out of the editor's tab order; a button has no action of its own.
   for(const control of body.querySelectorAll("a, button"))(control as HTMLElement).tabIndex=-1;
   figure.append(body);figure.dataset["embedState"]="ready";
  }else{sourceBlock("html");figure.dataset["embedState"]="source";}
 }
 if(title&&kind!=="iframe"&&!(kind==="video"&&typeof fields["provider"]==="string"&&figure.dataset["embedState"]==="placeholder"))caption(title);
 return figure;
}
export const richEmbedStyles=`:is([data-breditor-rich],[data-breditor-shared]) .${richEmbedClass}{margin:12px 0;padding:8px;border:1px solid #cbd5e1;border-radius:4px;cursor:default;user-select:none;-webkit-user-select:none}:is([data-breditor-rich],[data-breditor-shared]) [data-inline-math-rendered]{display:inline-block;cursor:default;user-select:all}:is([data-breditor-rich],[data-breditor-shared]) [data-inline-math-state=ready]>.breditor-inline-math-source{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}:is([data-breditor-rich],[data-breditor-shared]) [data-inline-math-state=source]>.breditor-inline-math-island,:is([data-breditor-rich],[data-breditor-shared]) [data-inline-math-state=error]>.breditor-inline-math-island{display:none}`+
 `:is([data-breditor-rich],[data-breditor-shared]) .${richEmbedClass} :is(iframe,video){display:block;max-width:100%;border:0}`+
 `:is([data-breditor-rich],[data-breditor-shared]) .${richEmbedClass} audio{display:block;width:100%}`+
 `:is([data-breditor-rich],[data-breditor-shared]) .${richEmbedClass}:is([data-breditor-embed-align=start],[data-breditor-embed-align=center],[data-breditor-embed-align=end]){width:fit-content;max-width:100%;box-sizing:border-box}`+
 `:is([data-breditor-rich],[data-breditor-shared]) .${richEmbedClass}[data-breditor-embed-align=start]{margin-inline:0 auto}`+
 `:is([data-breditor-rich],[data-breditor-shared]){counter-reset:breditor-equation}`+
 `:is([data-breditor-rich],[data-breditor-shared]) .${richEmbedClass}[data-equation-numbered]{counter-increment:breditor-equation;position:relative;padding-inline-end:4em}`+
 `:is([data-breditor-rich],[data-breditor-shared]) .breditor-equation-number{position:absolute;inset-inline-end:8px;top:50%;transform:translateY(-50%)}`+
 `:is([data-breditor-rich],[data-breditor-shared]) .breditor-equation-number::before{content:"(" counter(breditor-equation) ")"}`+
 `:is([data-breditor-rich],[data-breditor-shared]) .${richEmbedClass}[data-breditor-embed-align=center]{margin-inline:auto}`+
 `:is([data-breditor-rich],[data-breditor-shared]) .${richEmbedClass}[data-breditor-embed-align=end]{margin-inline:auto 0}`+
 `:is([data-breditor-rich],[data-breditor-shared]) .${richEmbedClass}[data-breditor-embed-align=full]{width:auto}`+
 `:is([data-breditor-rich],[data-breditor-shared]) .${richEmbedClass}[data-breditor-embed-align=full] :is(iframe,video){width:100%;height:auto;aspect-ratio:16/9}`+
 `:is([data-breditor-rich],[data-breditor-shared]) .${richEmbedClass} pre{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}`+
 `:is([data-breditor-rich],[data-breditor-shared]) .${richEmbedClass} figcaption{margin-top:4px;color:GrayText;font-size:.9em}:is([data-breditor-rich],[data-breditor-shared]) .${richEmbedClass}-html{position:relative;overflow:hidden;contain:paint;isolation:isolate}`;

// --- Controls ----------------------------------------------------------------------------------------------------------
type EmbedOwner={richLanguageVersion?():number;supportsEmbeds?():boolean;supportsInlineMath?():boolean};
type ModelLike={readonly view:{readonly selection:unknown};readonly nodes:ReadonlyMap<string,ElementNode>};
/** The node-selected embed of `model`, if any. */
export function selectedEmbed(model:ModelLike):ElementNode|undefined{
 const selection=model.view.selection as {kind?:string;block?:string}|null;if(selection?.kind!=="node"||selection.block===undefined)return undefined;
 const node=model.nodes.get(selection.block);return isEmbed(node)?node:undefined;
}
/**
 * One editor-independent embed control: its form, its reading of a selected embed, and the checked fields an apply
 * produces with the embed it edits (`edit`, when the selection is an embed of the control's kind) or none (insert).
 */
export interface RichEmbedControlDefinition {
 readonly id:"media-embed"|"math"|"diagram"|"html-embed"|"embed-placement";readonly label:string;readonly fields:readonly RichToolbarField[];
 /** When the control can apply (default: any selection but the whole document). */
 enabled?(model:ModelLike):boolean;
 /** Optional form input aid (the Equation control's handwriting panel when the host has a recognizer). */
 assist?(container:HTMLElement,port:{readonly signal:AbortSignal;readonly ui?:{text(key:"inkArea"|"inkRecognize"|"inkClear"|"inkUndo"|"inkCandidates"|"inkWorking"|"inkNone"|"inkFailed"|"inkEmpty"):string};set(field:string,value:string):void}):void;
 read(model:ModelLike):RichToolbarReading;
 apply(model:ModelLike,values:Readonly<Record<string,string>>):{readonly fields:RichEmbedFields;readonly edit?:string};
 /** Live form preview (slice 12b): the formula or diagram through the host renderer, the sanitized snippet, or the
  * recognized media. It never changes the document. */
 preview(values:Readonly<Record<string,string>>,target:HTMLElement):void;
 /** Opens this control when an embed of its kind is double-clicked, or selected and Enter is pressed. */
 attach(port:RichControlAttachPort):void;
}
const sourceKinds={math:"math",diagram:"mermaid","html-embed":"html"} as const;
const providerNames:Readonly<Record<string,string>>={youtube:"YouTube",vimeo:"Vimeo",twitch:"Twitch"};
/**
 * The V6 embed controls, shared by the local and collaborative editors. **Media embed** inserts (or, on a selected
 * provider/iframe embed, edits) from a URL: a recognized YouTube, Vimeo or Twitch URL becomes a provider video with
 * its start time (keeping a selected embed's privacy mode and size), anything else canonical `https:` a titled
 * iframe; other input is refused. **Equation**, **Diagram** and **HTML snippet** insert or edit LaTeX, Mermaid and
 * sanitized HTML sources. `apply` throws `TypeError` for input the embed law refuses.
 */
export function embedControlDefinitions(options:{readonly document?:Document;readonly embeds?:RichEmbedHost}={}):readonly RichEmbedControlDefinition[]{
 requireRichEmbedHost(options.embeds);
 const host=options.embeds;
 // Activate the control for an embed of `kinds` (double-click, or Enter on the node-selected embed). The capture
 // listener runs before the editor's own Enter handling, and only for a selected embed of this control's kind.
 const attachFor=(matches:(element:HTMLElement)=>boolean)=>(port:RichControlAttachPort):void=>{
  const embedOf=(target:EventTarget|null):HTMLElement|undefined=>{const element=(target as Element|null)?.closest?.<HTMLElement>(`.${richEmbedClass}`);return element&&port.surface.contains(element)&&matches(element)?element:undefined;};
  port.surface.addEventListener("dblclick",event=>{if(embedOf(event.target)){event.preventDefault();port.activate();}},{signal:port.signal});
  port.surface.addEventListener("keydown",event=>{
   if(event.key!=="Enter"||event.isComposing||event.shiftKey||event.altKey||event.ctrlKey||event.metaKey)return;
   if(port.surface.getAttribute("aria-readonly")==="true")return;
   const selected=port.surface.querySelector<HTMLElement>(`.${richEmbedClass}[data-node-selected]`);
   if(!selected||!matches(selected))return;
   event.preventDefault();event.stopImmediatePropagation();port.activate();
  },{signal:port.signal,capture:true});
 };
 const kindOf=(element:HTMLElement):string=>element.dataset["richEmbed"]??"";
 const sourcePreview=(kind:"math"|"mermaid"|"html",values:Readonly<Record<string,string>>,target:HTMLElement):void=>{
  const text=(values["source"]??"").replace(/\r\n?/g,"\n");if(!text.trim())return;
  const doc=target.ownerDocument;
  if(kind==="html"){const body=doc.createElement("div");body.className=`${richEmbedClass}-html`;body.innerHTML=sanitizeEmbedHtml(doc,text)?.html??"";for(const link of body.querySelectorAll("a"))link.tabIndex=-1;target.append(body);return;}
  const renderer=kind==="math"?host?.math:host?.mermaid;if(!renderer)return;
  const body=doc.createElement("div");body.className=`${richEmbedClass}-rendered`;target.append(body);
  // A stale asynchronous render (the author kept typing) never writes into the current preview.
  const settle=(ok:boolean|void):void=>{if(ok===false&&body.isConnected)body.textContent="";};
  try{const result=renderer(kind==="math"?expandChemistry(text):text,body);if(result instanceof Promise)void result.then(settle,()=>settle(false));else settle(result);}catch{settle(false);}
 };
 const checked=(fields:RichEmbedFields):RichEmbedFields=>{if(!embedFieldsAdmitted(fields))throw new TypeError("These embed details are not admitted");return fields;};
 // Editing an embed's content keeps its placement (alignment and style token).
 const placementOf=(fields:RichEmbedFields|undefined):RichEmbedFields=>Object.freeze({...(fields?.["align"]!==undefined?{align:fields["align"]}:{}),...(fields?.["style"]!==undefined?{style:fields["style"]}:{})});
 const media:RichEmbedControlDefinition={id:"media-embed",label:"Media embed",
  fields:Object.freeze([{id:"url",label:"Address",type:"text",placeholder:"https://"},{id:"title",label:"Title",type:"text",maxLength:richEmbedLimits.titleBytes}] satisfies RichToolbarField[]),
  read:model=>{const node=selectedEmbed(model),fields=node?embedFields(node):undefined;
   if(!fields||(fields["embed-kind"]!=="iframe"&&typeof fields["provider"]!=="string"))return {kind:"unset"};
   const url=fields["embed-kind"]==="iframe"?String(fields["url"]):providerUrl(String(fields["provider"]),String(fields["provider-media"]),String(fields["provider-id"]),typeof fields["start"]==="number"?fields["start"]:undefined)??"";
   return {kind:"uniform",values:{url,title:typeof fields["title"]==="string"?fields["title"]:""}};},
  apply:(model,values)=>{const node=selectedEmbed(model),previous=node?embedFields(node):undefined;
   const fields=embedFieldsFromUrl(values["url"]??"",values["title"]);if(!fields)throw new TypeError("Enter a supported video address or an https address");
   const kept=previous&&fields["embed-kind"]==="video"&&previous["provider"]===fields["provider"]?{...(previous["privacy"]===true&&fields["provider"]==="youtube"?{privacy:true}:{}),...(typeof previous["width"]==="number"?{width:previous["width"],height:previous["height"]!}:{})}:{};
   const editable=node!==undefined&&(previous?.["embed-kind"]==="iframe"||typeof previous?.["provider"]==="string");
   return {fields:checked(Object.freeze({...fields,...kept,...(editable?placementOf(previous):{})})),...(editable?{edit:id(node!)}:{})};},
  preview:(values,target)=>{
   const value=(values["url"]??"").trim();if(!value)return;
   const fields=embedFieldsFromUrl(value),note=target.ownerDocument.createElement("p");
   note.textContent=!fields?"—":fields["embed-kind"]==="video"?`${providerNames[String(fields["provider"])]??"Video"} · ${String(fields["provider-media"])}${typeof fields["start"]==="number"?` · ${fields["start"]}s`:""}`:`${new URL(String(fields["url"])).host}`;
   note.dataset["embedPreview"]=fields?String(fields["embed-kind"]):"invalid";target.append(note);},
  attach:attachFor(element=>element.dataset["richEmbed"]==="iframe"||element.dataset["embedProvider"]!==undefined)};
 const sources=(["math","diagram","html-embed"] as const).map((control):RichEmbedControlDefinition=>{
  const kind=sourceKinds[control];
  return {id:control,label:control==="math"?"Equation":control==="diagram"?"Diagram":"HTML snippet",
   // The Equation control also has a notation mode: LaTeX, or chemistry (an mhchem-style formula stored as `\ce{…}`).
   fields:Object.freeze([{id:"source",label:control==="math"?"LaTeX":control==="diagram"?"Mermaid source":"HTML",type:"textarea"},...(control==="math"?[{id:"mode",label:"Notation",type:"select" as const,options:[{value:"latex",label:"LaTeX"},{value:"chemistry",label:"Chemistry"}]}]:[]),{id:"title",label:"Title",type:"text",maxLength:richEmbedLimits.titleBytes}] satisfies RichToolbarField[]),
   read:model=>{const node=selectedEmbed(model),fields=node?embedFields(node):undefined;
    if(fields?.["embed-kind"]!==kind)return control==="math"?{kind:"unset",values:{mode:"latex"}}:{kind:"unset"};
    const stored=String(fields["source"]??""),body=control==="math"?chemistryBody(stored):undefined;
    return {kind:"uniform",values:{source:body??stored,...(control==="math"?{mode:body!==undefined?"chemistry":"latex"}:{}),title:typeof fields["title"]==="string"?fields["title"]:""}};},
   apply:(model,values)=>{const node=selectedEmbed(model);
    let text=(values["source"]??"").replace(/\r\n?/g,"\n");
    if(control==="math"&&values["mode"]==="chemistry"){
     const formula=text.trim();if(/[{}]/.test(formula)||chemistryToLatex(formula)===undefined)throw new TypeError("This chemistry formula is outside the supported notation");
     text=`\\ce{${formula}}`;
    }
    if(kind==="html"){const doc=options.document??(typeof document==="undefined"?undefined:document);if(!doc)throw new TypeError("HTML snippets need a document to sanitize");text=sanitizeEmbedHtml(doc,text)?.html??"";}
    const title=values["title"]?.trim()?values["title"]:undefined;
    const editable=node!==undefined&&embedFields(node)["embed-kind"]===kind;
    return {fields:checked(Object.freeze({"embed-kind":kind,source:text,...(title?{title}:{}),...(editable?placementOf(embedFields(node!)):{})})),...(editable?{edit:id(node!)}:{})};},
   preview:(values,target)=>sourcePreview(kind,control==="math"&&values["mode"]==="chemistry"?{...values,source:`\\ce{${(values["source"]??"").trim()}}`}:values,target),
   ...(control==="math"&&host?.handwriting?{assist:(container:HTMLElement,port:{readonly signal:AbortSignal;readonly ui?:{text(key:"inkArea"|"inkRecognize"|"inkClear"|"inkUndo"|"inkCandidates"|"inkWorking"|"inkNone"|"inkFailed"|"inkEmpty"):string};set(field:string,value:string):void})=>{
    const t=port.ui?(key:Parameters<NonNullable<typeof port.ui>["text"]>[0])=>port.ui!.text(key):undefined;
    mountInkCapture(container,port,host.handwriting!,t?{labels:{area:t("inkArea"),recognize:t("inkRecognize"),clear:t("inkClear"),undo:t("inkUndo"),candidates:t("inkCandidates"),working:t("inkWorking"),none:t("inkNone"),failed:t("inkFailed"),empty:t("inkEmpty")}}:{});}}:{}),
   attach:attachFor(element=>kindOf(element)===kind)};
 });
 // **Placement**: the selected embed's alignment and (when the host declares styles) its style token, replacing the
 // whole field set in one `setEmbed` (one Undo step). A stored token the host does not declare reads as "None" and
 // is kept until the author picks a declared style, so changing the alignment never drops another host's style.
 const styles=host?.styles??[];
 const placement:RichEmbedControlDefinition={id:"embed-placement",label:"Placement",
  fields:Object.freeze([
   {id:"align",label:"Alignment",type:"select",options:[{value:"",label:"Default"},{value:"start",label:"Start"},{value:"center",label:"Center"},{value:"end",label:"End"},{value:"full",label:"Full width"}]},
   ...(styles.length?[{id:"style",label:"Style",type:"select" as const,options:[{value:"",label:"None"},...styles.map(style=>({value:style.token,label:style.label}))]}]:[]),
  ] satisfies RichToolbarField[]),
  enabled:model=>selectedEmbed(model)!==undefined,
  read:model=>{const node=selectedEmbed(model);if(!node)return {kind:"unset"};const fields=embedFields(node);
   return {kind:"uniform",values:{align:typeof fields["align"]==="string"?fields["align"]:"",...(styles.length?{style:typeof fields["style"]==="string"?fields["style"]:""}:{})}};},
  apply:(model,values)=>{const node=selectedEmbed(model);if(!node)throw new TypeError("Select an embed to change its placement");
   const {align:_align,style:stored,...rest}=embedFields(node) as Record<string,RichEmbedFields[string]>;
   const align=values["align"]??"";if(align!==""&&!richEmbedAlignments.includes(align as "start"))throw new TypeError("Choose a listed alignment");
   // Without declared styles there is no style field: the stored token stays as it is.
   const chosen=values["style"]??"",requested=styles.length&&(chosen!==""||declaredEmbedStyle(host,stored))?chosen:stored;
   if(styles.length&&requested!==""&&requested!==stored&&!declaredEmbedStyle(host,requested))throw new TypeError("Choose a listed style");
   return {fields:checked(Object.freeze({...rest,...(align?{align}:{}),...(requested?{style:requested}:{})}) as RichEmbedFields),edit:id(node)};},
  preview:()=>{},attach:()=>{}};
 return Object.freeze([media,...sources,placement]);
}
const inlineMathCache=new WeakMap<object,Map<string,string>>();
/**
 * Rich V6 slice 12c: turn one inline math span (its source text pieces as children) into a non-editable island. The
 * source text stays in the light DOM (visually hidden once rendered) so text offsets, copy and search are exact; the
 * rendered formula lives in an open shadow root, outside the editable text flow. The first output for one source is
 * cached per renderer and shown at once on later re-renders while the renderer runs again. A failed render shows the
 * source.
 */
export function renderInlineMathIsland(document:Document,span:HTMLElement,source:string,renderer:NonNullable<RichEmbedHost["inlineMath"]>):void{
 const text=document.createElement("span");text.className="breditor-inline-math-source";text.append(...span.childNodes);
 const island=document.createElement("span");island.className="breditor-inline-math-island";island.setAttribute("aria-hidden","true");
 const shadow=island.attachShadow({mode:"open"}),shown=document.createElement("span");shadow.append(shown);
 span.contentEditable="false";span.dataset["inlineMathRendered"]="";span.dataset["inlineMathState"]="source";span.title=source;
 span.append(text,island);
 let cache=inlineMathCache.get(renderer);if(!cache){cache=new Map();inlineMathCache.set(renderer,cache);}
 const cached=cache.get(source);
 if(cached!==undefined){shown.innerHTML=cached;span.dataset["inlineMathState"]="ready";}
 // The renderer always draws into a fresh hidden target in the same shadow root (so adopted styles apply), which
 // replaces the shown one only once it succeeded: a cached rendering is never drawn over twice.
 const target=document.createElement("span");target.hidden=true;shadow.append(target);
 const ready=():void=>{if(!target.innerHTML){failed();return;}shown.remove();target.hidden=false;span.dataset["inlineMathState"]="ready";
  if(!cache.has(source)){if(cache.size>=256)cache.delete(cache.keys().next().value!);cache.set(source,target.innerHTML);}};
 const failed=():void=>{island.remove();span.dataset["inlineMathState"]="error";};
 try{const result=renderer(expandChemistry(source),target);if(result instanceof Promise)void result.then(ok=>ok===false?failed():ready(),failed);else if(result===false)failed();else ready();}catch{failed();}
}
/** Rich V6 slice 12c: the Inline math control, shared by the local and collaborative editors. It reads the formula
 * the selection covers (or touches from inside), and `apply` returns the source to insert over the selection: a
 * collapsed caret inserts, a selected formula is replaced whole (selections snap to its edges). */
export interface RichInlineMathControlDefinition {
 readonly id:"inline-math";readonly label:string;readonly fields:readonly RichToolbarField[];
 read(model:ModelLike):RichToolbarReading;
 apply(values:Readonly<Record<string,string>>):string;
 preview(values:Readonly<Record<string,string>>,target:HTMLElement):void;
 /** Double-click on a rendered or source formula opens the control. */
 attach(port:RichControlAttachPort):void;
}
/** The source of the inline formula a text selection covers or sits strictly inside, if any. */
export function selectedInlineMath(model:ModelLike):string|undefined{
 const selection=model.view.selection as {readonly kind?:string;readonly anchor?:{readonly block:string;readonly offset:string};readonly focus?:{readonly block:string;readonly offset:string}}|null;
 if(selection?.kind!=="text"||!selection.anchor||!selection.focus||selection.anchor.block!==selection.focus.block)return undefined;
 const node=model.nodes.get(selection.anchor.block);if(!node)return undefined;
 const a=Number(selection.anchor.offset),f=Number(selection.focus.offset),start=Math.min(a,f),end=Math.max(a,f);
 let offset=0,found:string|undefined;
 for(const child of node.children){
  if(child.kind!=="text")continue;
  const from=offset,to=offset+child.text.length;offset=to;
  const source=inlineMathSourceOf(child);if(source===undefined)continue;
  // A caret strictly inside, or a range overlapping the unit; a caret at an edge is beside it.
  if(start===end?start>from&&start<to:start<to&&end>from){if(found!==undefined&&found!==source)return undefined;found=source;}
 }
 return found;
}
// Nonblank by Unicode White_Space, exactly as Rust `str::trim` (JavaScript `trim` also strips U+FEFF).
const inlineMathSourceValid=(source:string):boolean=>!/^\p{White_Space}*$/u.test(source)&&new TextEncoder().encode(source).length<=richInlineMathSourceBytes&&!/\p{Cc}/u.test(source);
/** Inclusive UTF-8 byte maximum of an inline formula source. */
export const richInlineMathSourceBytes=1024;
export function inlineMathControlDefinition(options:{readonly embeds?:RichEmbedHost}={}):RichInlineMathControlDefinition{
 requireRichEmbedHost(options.embeds);
 const host=options.embeds;
 return Object.freeze({id:"inline-math" as const,label:"Inline math",
  fields:Object.freeze([{id:"source",label:"LaTeX",type:"text",maxLength:richInlineMathSourceBytes,placeholder:"x^2"}] satisfies RichToolbarField[]),
  read(model:ModelLike):RichToolbarReading{const source=selectedInlineMath(model);return source===undefined?{kind:"unset"}:{kind:"uniform",values:{source}};},
  apply(values:Readonly<Record<string,string>>):string{const source=values["source"]??"";if(!inlineMathSourceValid(source))throw new TypeError("Enter a one-line formula of at most 1024 bytes");return source;},
  preview(values:Readonly<Record<string,string>>,target:HTMLElement):void{
   const source=values["source"]??"";if(!inlineMathSourceValid(source)||!host?.inlineMath)return;
   const body=target.ownerDocument.createElement("span");body.className="breditor-inline-math-rendered";target.append(body);
   const settle=(ok:boolean|void):void=>{if(ok===false&&body.isConnected)body.textContent="";};
   try{const result=host.inlineMath(source,body);if(result instanceof Promise)void result.then(settle,()=>settle(false));else settle(result);}catch{settle(false);}
  },
  attach(port:RichControlAttachPort):void{
   // A caret snaps to a formula's edge, so double-click selects the whole formula (from just before to just after its
   // island, in the editable text flow) and opens the control, which syncs that selection first.
   port.surface.addEventListener("dblclick",event=>{const element=(event.target as Element|null)?.closest?.(".breditor-inline-math");if(!element||!port.surface.contains(element))return;
    event.preventDefault();
    const selection=element.ownerDocument.getSelection();
    if(selection){const range=element.ownerDocument.createRange();range.setStartBefore(element);range.setEndAfter(element);selection.removeAllRanges();selection.addRange(range);}
    port.activate();},{signal:port.signal});
  }});
}
/** The local V6 embed toolbar controls (see `embedControlDefinitions`); each apply is one Undo step, inserted after
 * the selected block in its own flow (as a rule). */
export function embedToolbarControls<P extends RichSelectionPolicy>(core:RichCoreEditor<P>&EmbedOwner,options:{readonly document?:Document;readonly embeds?:RichEmbedHost}={}):readonly ToolbarControl<P>[]{
 if(core.richLanguageVersion?.()!==6||core.supportsEmbeds?.()!==true)return Object.freeze([]);
 const bound=(c:ActionContext<P>):void=>{if(c.core!==core)throw Error("Embed control belongs to a different Rust owner");};
 return Object.freeze(embedControlDefinitions(options).map((definition):ToolbarControl<P>=>({id:definition.id,label:definition.label,owner:core,fields:definition.fields,preview:definition.preview,attach:definition.attach,...(definition.assist?{assist:definition.assist}:{}),
  enabled:c=>{const s=c.model.view.selection;return definition.enabled?definition.enabled(c.model):s!==null&&s?.kind!=="document";},
  read:c=>definition.read(c.model),
  command:(c,_value,values={})=>{bound(c);const result=definition.apply(c.model,values);
   return result.edit!==undefined?{kind:"setEmbed",data:{block:result.edit,fields:result.fields}}:{kind:"insertEmbed",data:{position:positionAfter(c),block:c.allocate("embed"),fields:result.fields}};}})).concat(core.supportsInlineMath?.()===true?[inlineMathToolbarControl(core,options)]:[]));
}
/** The local V6 Inline math control (slice 12c): one `insertInlineMath` over the text selection, one Undo step. */
function inlineMathToolbarControl<P extends RichSelectionPolicy>(core:RichCoreEditor<P>,options:{readonly embeds?:RichEmbedHost}):ToolbarControl<P>{
 const definition=inlineMathControlDefinition(options);
 return {id:definition.id,label:definition.label,owner:core,fields:definition.fields,preview:definition.preview,attach:definition.attach,
  enabled:c=>c.model.view.selection?.kind==="text"&&c.model.view.selection.anchor.block===c.model.view.selection.focus.block,
  read:c=>definition.read(c.model),
  command:(c,_value,values={})=>{if(c.core!==core)throw Error("Inline math control belongs to a different Rust owner");const selection=c.model.view.selection;
   if(selection?.kind!=="text")throw new TypeError("Place the caret in text to insert inline math");
   return {kind:"insertInlineMath",data:{selection,source:definition.apply(values)}};}};
}
/**
 * Paste recognition: a pasted plain-text URL that `embedFieldsFromUrl` recognizes as a provider video becomes an
 * embed when the host enables it; otherwise (or when disabled) the URL stays ordinary text.
 */
export function embedFieldsFromPastedText(text:string,enabled:boolean):RichEmbedFields|undefined{
 if(!enabled)return undefined;const value=text.trim();
 if(!value||/\s/.test(value))return undefined;
 const fields=embedFieldsFromUrl(value);return fields?.["embed-kind"]==="video"?fields:undefined;
}
