/**
 * Live image-provider qualification (docs/LIVE_IMAGE_PROVIDER_QUALIFICATION.md).
 *
 * Runs Breditor's CKBox, CKFinder 3 and Uploadcare adapters against real provider services:
 * upload a run-tagged PNG and animated GIF, find them by browsing the provider, hand the provider's
 * selection payload to the editor's picker adapter, resolve the chosen URL through the editor's own
 * URL check and loader verification, admit the bytes like an Apply, and delete the test assets.
 *
 * Credentials come only from the `env` argument; nothing here stores or prints them. `fetch` is injected
 * so tests drive the same code against local fakes.
 */
import {createCKBoxImagePicker,createCKFinderImagePicker} from "../../packages/breditor-editor/src/ckeditor_image_pickers.js";
import {createUploadcareImagePicker} from "../../packages/breditor-editor/src/uploadcare_image_picker.js";
import {createUploadcareAssetUploader} from "../../packages/breditor-editor/src/uploadcare.js";
import {checkRichImageUrl,checkRichImageUrlPolicy,inspectRichRaster,loadRichImageUrl,type RichImageUrlPicker} from "./rich_content_source.js";

export type ProviderId="ckbox"|"ckfinder"|"uploadcare";
export const providerIds:readonly ProviderId[]=Object.freeze(["ckbox","ckfinder","uploadcare"]);
export type StepStatus="pass"|"fail"|"skip";
export interface StepResult {readonly step:string;readonly status:StepStatus;readonly detail?:string;readonly data?:Readonly<Record<string,unknown>>}
export interface ProviderReport {
 readonly provider:ProviderId;
 readonly status:"pass"|"fail"|"skipped";
 /** Missing environment variable names when skipped. Never values. */
 readonly missing?:readonly string[];
 readonly steps:readonly StepResult[];
 /** Test assets the harness created and could not confirm deleted; remove them by hand. */
 readonly leftovers:readonly string[];
}
export interface LiveReport {
 readonly format:"breditor/live-image-provider-qualification";
 readonly formatVersion:1;
 readonly runId:string;
 readonly startedAt:string;
 readonly providers:readonly ProviderReport[];
}
export interface Fixture {readonly name:string;readonly mime:"image/png"|"image/gif";readonly bytes:Uint8Array;readonly width:number;readonly height:number}
export interface LiveOptions {
 readonly env:Readonly<Record<string,string|undefined>>;
 readonly fetch:typeof fetch;
 readonly providers?:readonly ProviderId[];
 readonly runId:string;
 readonly fixtures:{readonly png:Fixture;readonly gif:Fixture};
 readonly now?:()=>Date;
 /** Per request timeout. */
 readonly timeoutMs?:number;
}

/** Environment variables per provider. One `requiredAnyOf` group must be complete; the rest are optional. Values are never reported. */
export const providerEnvironment:Readonly<Record<ProviderId,{readonly requiredAnyOf:readonly (readonly string[])[];readonly optional:readonly string[];readonly secret:readonly string[]}>>=Object.freeze({
 ckbox:{requiredAnyOf:[["CKBOX_ENVIRONMENT_ID","CKBOX_ACCESS_KEY"],["CKBOX_TOKEN_URL"]],optional:["CKBOX_TOKEN_AUTHORIZATION","CKBOX_SERVICE_ORIGIN","CKBOX_CATEGORY_ID"],secret:["CKBOX_ACCESS_KEY","CKBOX_TOKEN_URL","CKBOX_TOKEN_AUTHORIZATION"]},
 ckfinder:{requiredAnyOf:[["CKFINDER_CONNECTOR_URL"]],optional:["CKFINDER_RESOURCE_TYPE","CKFINDER_FOLDER","CKFINDER_BASE_URL","CKFINDER_COOKIE"],secret:["CKFINDER_COOKIE"]},
 uploadcare:{requiredAnyOf:[["UPLOADCARE_PUBLIC_KEY","UPLOADCARE_SECRET_KEY"]],optional:["UPLOADCARE_CDN_BASE","UPLOADCARE_SIGNED_UPLOADS"],secret:["UPLOADCARE_SECRET_KEY"]},
});
export const providerVariables=(id:ProviderId):string[]=>[...new Set([...providerEnvironment[id].requiredAnyOf.flat(),...providerEnvironment[id].optional])];
/** `[]` when one group is complete; otherwise one entry per group, naming its missing variables joined by " + ". */
export function missingVariables(id:ProviderId,env:Readonly<Record<string,string|undefined>>):string[]{
 const gaps=providerEnvironment[id].requiredAnyOf.map(group=>group.filter(name=>!env[name]));
 return gaps.some(gap=>gap.length===0)?[]:gaps.map(gap=>gap.join(" + "));
}

/** Every configured secret value, for redaction of anything the harness writes. */
export function secretValues(env:Readonly<Record<string,string|undefined>>):string[]{
 const values=new Set<string>();
 for(const id of providerIds)for(const name of providerEnvironment[id].secret){const value=env[name];if(value&&value.length>=4)values.add(value);}
 // A token-URL query may carry a key; redact the whole URL above and its query part too.
 const token=env["CKBOX_TOKEN_URL"];
 if(token){try{const query=new URL(token).search;if(query.length>4)values.add(query);}catch{/* reported as a configuration failure */}}
 return [...values].sort((a,b)=>b.length-a.length);
}
export function redact(text:string,secrets:readonly string[]):string{let out=text;for(const secret of secrets)out=out.split(secret).join("[redacted]");return out;}

class StepFailure extends Error {}
const hex=(bytes:ArrayBuffer|Uint8Array)=>[...new Uint8Array(bytes)].map(value=>value.toString(16).padStart(2,"0")).join("");
async function sha256(bytes:Uint8Array|ArrayBuffer):Promise<string>{return hex(await crypto.subtle.digest("SHA-256",bytes as BufferSource));}
const trimSlash=(value:string)=>value.replace(/\/+$/u,"");

interface Context {
 readonly options:LiveOptions;
 readonly steps:StepResult[];
 readonly leftovers:Map<string,string>;
 request(input:string,init?:RequestInit):Promise<Response>;
}
async function step<T>(context:Context,name:string,work:()=>Promise<{value:T;detail?:string;data?:Record<string,unknown>}>):Promise<T|undefined>{
 try{
  const {value,detail,data}=await work();
  context.steps.push(Object.freeze({step:name,status:"pass",...(detail===undefined?{}:{detail}),...(data===undefined?{}:{data})}));
  return value;
 }catch(error){
  context.steps.push(Object.freeze({step:name,status:"fail",detail:error instanceof Error?`${error.name}: ${error.message}${error.cause instanceof Error?` (cause: ${error.cause.message})`:""}`:String(error)}));
  return undefined;
 }
}
function skipped(context:Context,name:string,reason:string):void{context.steps.push(Object.freeze({step:name,status:"skip",detail:reason}));}
async function json(response:Response,what:string):Promise<unknown>{
 const text=await response.text();
 if(!response.ok)throw new StepFailure(`${what}: HTTP ${response.status} ${text.slice(0,300)}`);
 try{return text?JSON.parse(text):null;}catch{throw new StepFailure(`${what}: expected JSON, got ${text.slice(0,120)}`);}
}
const field=(value:unknown,key:string):unknown=>value!==null&&typeof value==="object"?(value as Record<string,unknown>)[key]:undefined;
const text=(value:unknown,what:string):string=>{if(typeof value!=="string"||!value)throw new StepFailure(`Expected ${what}`);return value;};

/** The editor's own Apply path, without the DOM: URL check, host load verification, ordinary raster admission. */
async function resolveAndAdmit(context:Context,name:string,url:string,expected:{fixture?:Fixture;width?:number;height?:number;mime?:string}):Promise<void>{
 await step(context,name,async()=>{
  const origin=new URL(url).origin;
  const policy=checkRichImageUrlPolicy({mode:"fetch",
   // The harness host approves exactly the delivery origin the provider handed back; the report records it.
   allowUrl:(candidate:string)=>new URL(candidate).origin===origin,
   async load({url:approved,maxBytes,signal}:{url:string;maxBytes:number;signal?:AbortSignal}){
    const response=await context.request(approved,{redirect:"manual",...(signal?{signal}:{})});
    if(response.status>=300&&response.status<400)throw new StepFailure(`The delivery URL redirects (HTTP ${response.status} to ${response.headers.get("location")??"?"}); the editor's loader contract refuses redirects`);
    if(!response.ok)throw new StepFailure(`Delivery HTTP ${response.status}`);
    const bytes=new Uint8Array(await response.arrayBuffer());
    if(bytes.byteLength>maxBytes)throw new StepFailure("Delivery exceeds the admitted size");
    const type=(response.headers.get("content-type")??"").split(";")[0]!.trim().toLowerCase();
    return {url:approved,blob:new Blob([bytes],{type})};
   }});
  const checked=checkRichImageUrl(url,policy);
  const blob=await loadRichImageUrl(checked,policy);
  const raster=await inspectRichRaster(blob);
  const delivered=await sha256(new Uint8Array(await blob.arrayBuffer()));
  const data={origin,mime:raster.mime,width:raster.width,height:raster.height,bytes:raster.bytes,sha256:delivered,asset:raster.asset};
  if(expected.fixture){
   const original=await sha256(expected.fixture.bytes);
   if(delivered!==original)throw new StepFailure(`Delivered bytes differ from the uploaded ${expected.fixture.name} (sha256 ${delivered} != ${original})`);
   if(raster.asset!==`sha256:${original}`)throw new StepFailure("Admitted asset digest differs from the uploaded bytes");
  }
  if(expected.mime!==undefined&&raster.mime!==expected.mime)throw new StepFailure(`Expected ${expected.mime}, admitted ${raster.mime}`);
  if(expected.width!==undefined&&(raster.width!==expected.width||raster.height!==expected.height))throw new StepFailure(`Expected ${expected.width}x${expected.height}, admitted ${raster.width}x${raster.height}`);
  return {value:undefined,detail:expected.fixture?"byte-identical to the upload":"admitted",data};
 });
}
async function pick(picker:RichImageUrlPicker):Promise<{url:string;alt?:string}>{
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(new StepFailure("The picker adapter did not settle")),5000);
 try{const choice=await picker(controller.signal);if(choice===null)throw new StepFailure("The picker adapter reported a dismissal");return choice;}
 finally{clearTimeout(timer);}
}

// ---------------------------------------------------------------- CKBox

const base64url=(bytes:Uint8Array)=>btoa(String.fromCharCode(...bytes)).replace(/=+$/u,"").replace(/\+/gu,"-").replace(/\//gu,"_");
/** The CKBox token contract: HS256 over {aud: environment id, sub, iat, auth.ckbox.role}, keyed by the access key. */
export async function signCKBoxToken(environment:string,accessKey:string,now:Date):Promise<string>{
 const encode=(value:unknown)=>base64url(new TextEncoder().encode(JSON.stringify(value)));
 const unsigned=`${encode({alg:"HS256",typ:"JWT"})}.${encode({aud:environment,sub:"breditor-live-qualification",iat:Math.floor(now.getTime()/1000),auth:{ckbox:{role:"admin"}}})}`;
 const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(accessKey),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 return `${unsigned}.${base64url(new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(unsigned))))}`;
}

async function runCKBox(context:Context):Promise<void>{
 const {env,fixtures,runId}=context.options;
 const origin=trimSlash(env["CKBOX_SERVICE_ORIGIN"]||"https://api.ckbox.io");
 const token=await step(context,"token",async()=>{
  const environment=env["CKBOX_ENVIRONMENT_ID"],key=env["CKBOX_ACCESS_KEY"];
  if(environment&&key)return {value:await signCKBoxToken(environment,key,context.options.now?.()??new Date()),detail:"JWT signed locally from the access key (not recorded)"};
  const headers:Record<string,string>={};
  if(env["CKBOX_TOKEN_AUTHORIZATION"])headers["authorization"]=env["CKBOX_TOKEN_AUTHORIZATION"];
  const response=await context.request(text(env["CKBOX_TOKEN_URL"],"CKBOX_TOKEN_URL"),{headers});
  const body=(await response.text()).trim();
  if(!response.ok)throw new StepFailure(`Token URL: HTTP ${response.status}`);
  if(!/^[\w-]+\.[\w-]+\.[\w-]+$/u.test(body))throw new StepFailure("The token URL did not return a JWT as plain text");
  return {value:body,detail:"JWT received from the token URL (not recorded)"};
 });
 if(token===undefined)return;
 const api=(path:string,init:RequestInit={})=>context.request(`${origin}${path}`,{...init,headers:{authorization:token,...(init.headers as Record<string,string>|undefined)}});
 const category=await step(context,"category",async()=>{
  const listed=await json(await api("/categories"),"GET /categories");
  const items=field(listed,"items");
  if(!Array.isArray(items))throw new StepFailure("GET /categories returned no items");
  const wanted=env["CKBOX_CATEGORY_ID"];
  const found=wanted?items.find(item=>field(item,"id")===wanted):items.find(item=>{const extensions=field(item,"extensions");return Array.isArray(extensions)&&extensions.includes("png")&&extensions.includes("gif");});
  if(!found)throw new StepFailure(wanted?`Category ${wanted} not found`:"No category admits both png and gif; set CKBOX_CATEGORY_ID");
  return {value:text(field(found,"id"),"a category id"),data:{category:field(found,"name")}};
 });
 if(category===undefined)return;
 const uploaded:{fixture:Fixture;id:string}[]=[];
 for(const fixture of [fixtures.png,fixtures.gif]){
  const id=await step(context,`upload ${fixture.name}`,async()=>{
   const form=new FormData();
   form.set("categoryId",category);
   form.set("file",new Blob([fixture.bytes as BlobPart],{type:fixture.mime}),fixture.name);
   const created=await json(await api("/assets",{method:"POST",body:form}),"POST /assets");
   const assetId=text(field(created,"id"),"an asset id in the upload response");
   context.leftovers.set(`ckbox:${assetId}`,`CKBox asset ${fixture.name} (${assetId})`);
   return {value:assetId,data:{asset:assetId}};
  });
  if(id!==undefined)uploaded.push({fixture,id});
 }
 for(const {fixture,id} of uploaded){
  const asset=await step(context,`browse ${fixture.name}`,async()=>{
   const listed=await json(await api(`/assets?categoryId=${encodeURIComponent(category)}&limit=50&sortBy=uploadedAt&order=desc`),"GET /assets");
   const items=field(listed,"items");
   if(!Array.isArray(items)||!items.some(item=>field(item,"id")===id))throw new StepFailure("The uploaded asset is not listed in its category");
   const record=await json(await api(`/assets/${encodeURIComponent(id)}`),"GET /assets/{id}");
   text(field(record,"url"),"the asset's original url");
   return {value:record};
  });
  if(asset===undefined)continue;
  const choice=await step(context,`pick ${fixture.name}`,async()=>{
   // The CKBox dialog calls assets.onChoose with the chosen assets; each carries the REST record as `data`.
   const picker=createCKBoxImagePicker({mount:configuration=>{queueMicrotask(()=>configuration.assets.onChoose([{data:asset}]));return {unmount(){}};},
    getAlt:()=>`${fixture.name} (${runId})`});
   const chosen=await pick(picker);
   return {value:chosen,data:{url:chosen.url}};
  });
  if(choice)await resolveAndAdmit(context,`resolve ${fixture.name}`,choice.url,{fixture});
 }
 for(const {fixture,id} of uploaded){
  await step(context,`delete ${fixture.name}`,async()=>{
   const response=await api(`/assets/${encodeURIComponent(id)}`,{method:"DELETE"});
   if(!response.ok)throw new StepFailure(`DELETE /assets/{id}: HTTP ${response.status}`);
   context.leftovers.delete(`ckbox:${id}`);
   const after=await api(`/assets/${encodeURIComponent(id)}`);
   return {value:undefined,detail:after.status===404?"asset gone (HTTP 404)":`deleted; GET still answers HTTP ${after.status} (check the CKBox trash)`};
  });
 }
}

// ---------------------------------------------------------------- CKFinder 3

function csrfToken():string{const bytes=new Uint8Array(24);crypto.getRandomValues(bytes);return hex(bytes);}
async function runCKFinder(context:Context):Promise<void>{
 const {env,fixtures,runId}=context.options;
 const connector=text(env["CKFINDER_CONNECTOR_URL"],"CKFINDER_CONNECTOR_URL");
 const type=env["CKFINDER_RESOURCE_TYPE"]||"Images",folder=env["CKFINDER_FOLDER"]||"/";
 const token=csrfToken();
 const cookie=[`ckCsrfToken=${token}`,...(env["CKFINDER_COOKIE"]?[env["CKFINDER_COOKIE"]]:[])].join("; ");
 const command=(name:string,extra:Record<string,string>={},init:RequestInit={})=>{
  const url=new URL(connector);
  url.searchParams.set("command",name);
  if(name!=="Init"){url.searchParams.set("type",type);url.searchParams.set("currentFolder",folder);}
  for(const [key,value] of Object.entries(extra))url.searchParams.set(key,value);
  return context.request(url.href,{...init,headers:{cookie,...(init.headers as Record<string,string>|undefined)}});
 };
 const resource=await step(context,"init",async()=>{
  const init=await json(await command("Init"),"Init");
  const types=field(init,"resourceTypes");
  const found=Array.isArray(types)?types.find(item=>field(item,"name")===type):undefined;
  if(!found)throw new StepFailure(`Resource type ${type} is not offered; set CKFINDER_RESOURCE_TYPE`);
  return {value:{url:field(found,"url")}};
 });
 if(resource===undefined)return;
 const base=env["CKFINDER_BASE_URL"];
 const uploaded:{fixture:Fixture;name:string}[]=[];
 for(const fixture of [fixtures.png,fixtures.gif]){
  const name=await step(context,`upload ${fixture.name}`,async()=>{
   const form=new FormData();
   form.set("ckCsrfToken",token);
   form.set("upload",new Blob([fixture.bytes as BlobPart],{type:fixture.mime}),fixture.name);
   const result=await json(await command("FileUpload",{},{method:"POST",body:form}),"FileUpload");
   if(field(result,"uploaded")!==1)throw new StepFailure(`FileUpload did not report uploaded: ${JSON.stringify(field(result,"error")??result).slice(0,200)}`);
   const stored=text(field(result,"fileName"),"fileName in the FileUpload response");
   context.leftovers.set(`ckfinder:${stored}`,`CKFinder file ${type}:${folder}${stored}`);
   return {value:stored,data:{fileName:stored}};
  });
  if(name!==undefined)uploaded.push({fixture,name});
 }
 for(const {fixture,name} of uploaded){
  const url=await step(context,`browse ${fixture.name}`,async()=>{
   const listed=await json(await command("GetFiles"),"GetFiles");
   const files=field(listed,"files");
   if(!Array.isArray(files)||!files.some(file=>field(file,"name")===name))throw new StepFailure("The uploaded file is not listed by GetFiles");
   const answer=await command("GetFileUrl",{fileName:name});
   let fileUrl:string;
   if(answer.ok)fileUrl=text(field(await json(answer,"GetFileUrl"),"url"),"a GetFileUrl url");
   else{
    // Older connectors: resource type URL + folder + name, as the file browser builds it.
    const root=text(resource.url,"the resource type url");
    fileUrl=`${trimSlash(root)}${folder.endsWith("/")?folder:`${folder}/`}${encodeURIComponent(name)}`;
   }
   return {value:fileUrl,data:{fileUrl}};
  });
  if(url===undefined)continue;
  const choice=await step(context,`pick ${fixture.name}`,async()=>{
   // CKFinder 3 emits files:choose with a Backbone collection of File models exposing getUrl().
   const model={getUrl:()=>url,get:(key:string)=>key==="name"?name:undefined};
   const picker=createCKFinderImagePicker({...(base?{baseUrl:base}:{}),getAlt:()=>`${fixture.name} (${runId})`,mount(configuration){
    const listeners=new Map<string,(event:unknown)=>void>();
    configuration.onInit({on:(event,listener)=>{listeners.set(event,listener);},off:event=>{listeners.delete(event);}});
    queueMicrotask(()=>listeners.get("files:choose")?.({data:{files:{length:1,toArray:()=>[model]}}}));
    return ()=>{};
   }});
   const chosen=await pick(picker);
   return {value:chosen,data:{url:chosen.url}};
  });
  if(choice)await resolveAndAdmit(context,`resolve ${fixture.name}`,choice.url,{fixture});
 }
 for(const {fixture,name} of uploaded){
  await step(context,`delete ${fixture.name}`,async()=>{
   const body=new URLSearchParams({ckCsrfToken:token,"files[0][name]":name,"files[0][type]":type,"files[0][folder]":folder});
   const result=await json(await command("DeleteFiles",{},{method:"POST",body,headers:{"content-type":"application/x-www-form-urlencoded"}}),"DeleteFiles");
   if(field(result,"deleted")!==1)throw new StepFailure(`DeleteFiles reported ${JSON.stringify(field(result,"deleted"))}`);
   const listed=await json(await command("GetFiles"),"GetFiles");
   const files=field(listed,"files");
   if(Array.isArray(files)&&files.some(file=>field(file,"name")===name))throw new StepFailure("The deleted file is still listed");
   context.leftovers.delete(`ckfinder:${name}`);
   return {value:undefined};
  });
 }
}

// ---------------------------------------------------------------- Uploadcare

async function uploadcareSignature(secret:string,expire:string):Promise<string>{
 const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 return hex(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(expire)));
}
async function runUploadcare(context:Context):Promise<void>{
 const {env,fixtures}=context.options;
 const publicKey=text(env["UPLOADCARE_PUBLIC_KEY"],"UPLOADCARE_PUBLIC_KEY"),secret=text(env["UPLOADCARE_SECRET_KEY"],"UPLOADCARE_SECRET_KEY");
 const rest=(path:string,init:RequestInit={})=>context.request(`https://api.uploadcare.com${path}`,{...init,headers:{
  accept:"application/vnd.uploadcare-v0.7+json",authorization:`Uploadcare.Simple ${publicKey}:${secret}`,...(init.headers as Record<string,string>|undefined)}});
 const uploaded:{fixture:Fixture;uuid:string}[]=[];
 for(const fixture of [fixtures.png,fixtures.gif]){
  const uuid=await step(context,`upload ${fixture.name}`,async()=>{
   const blob=new Blob([fixture.bytes as BlobPart],{type:fixture.mime});
   const raster=await inspectRichRaster(blob);
   // Breditor's opt-in uploader builds the multipart body; this host transport adds the project key and sends it.
   const uploader=createUploadcareAssetUploader(async({asset,formData,signal})=>{
    formData.set("UPLOADCARE_PUB_KEY",publicKey);
    if(env["UPLOADCARE_SIGNED_UPLOADS"]==="1"){
     const expire=String(Math.floor((context.options.now?.()??new Date()).getTime()/1000)+600);
     formData.set("expire",expire);formData.set("signature",await uploadcareSignature(secret,expire));
    }
    const response=await context.request("https://upload.uploadcare.com/base/",{method:"POST",body:formData,signal});
    return {asset,response:await json(response,"POST upload.uploadcare.com/base/")};
   });
   const receipt=await uploader({asset:raster.asset,mime:raster.mime,bytes:raster.bytes,width:raster.width,height:raster.height,status:"pending",attempts:0,storageRef:null,failure:null},blob,new AbortController().signal);
   const id=receipt.slice("uploadcare:".length);
   context.leftovers.set(`uploadcare:${id}`,`Uploadcare file ${fixture.name} (${id})`);
   return {value:id,data:{receipt}};
  });
  if(uuid!==undefined)uploaded.push({fixture,uuid});
 }
 for(const {fixture,uuid} of uploaded){
  const cdn=await step(context,`browse ${fixture.name}`,async()=>{
   const listed=await json(await rest("/files/?ordering=-datetime_uploaded&limit=50"),"GET /files/");
   const results=field(listed,"results");
   if(!Array.isArray(results)||!results.some(item=>field(item,"uuid")===uuid))throw new StepFailure("The uploaded file is not listed");
   const info=await json(await rest(`/files/${uuid}/`),"GET /files/{uuid}/");
   if(field(info,"is_image")!==true)throw new StepFailure("Uploadcare does not report the file as an image");
   if(field(info,"size")!==fixture.bytes.byteLength)throw new StepFailure(`Uploadcare stored ${String(field(info,"size"))} bytes, uploaded ${fixture.bytes.byteLength}`);
   if(!field(info,"datetime_stored"))throw new StepFailure("The file is not permanently stored (UPLOADCARE_STORE=1 was sent)");
   // New projects deliver from a per-project *.ucarecd.net subdomain; original_file_url carries it.
   const base=env["UPLOADCARE_CDN_BASE"]?`${trimSlash(env["UPLOADCARE_CDN_BASE"])}/${uuid}/`:text(field(info,"original_file_url"),"original_file_url").replace(new RegExp(`(/${uuid}/).*$`,"u"),"$1");
   if(!base.endsWith(`/${uuid}/`))throw new StepFailure("Cannot derive the CDN base URL; set UPLOADCARE_CDN_BASE");
   return {value:base,data:{cdn:new URL(base).origin}};
  });
  if(cdn===undefined)continue;
  // A cropped PNG exercises the picker's "final CDN URL including edits" contract.
  const crop=fixture.mime==="image/png"?{width:Math.max(1,fixture.width>>1),height:Math.max(1,fixture.height>>1)}:undefined;
  const cdnUrl=crop?`${cdn}-/crop/${crop.width}x${crop.height}/0,0/`:cdn;
  const choice=await step(context,`pick ${fixture.name}`,async()=>{
   const uploaderContext=new EventTarget();
   const picker=createUploadcareImagePicker({context:uploaderContext,open:()=>{
    uploaderContext.dispatchEvent(new CustomEvent("done-click",{detail:{status:"success",allEntries:[{status:"success",isImage:true,uuid,cdnUrl}]}}));
   }});
   const chosen=await pick(picker);
   return {value:chosen,data:{url:chosen.url}};
  });
  if(choice===undefined)continue;
  await resolveAndAdmit(context,`resolve ${fixture.name} original`,cdn,{fixture});
  if(crop)await resolveAndAdmit(context,`resolve ${fixture.name} crop`,choice.url,{mime:fixture.mime,width:crop.width,height:crop.height});
 }
 for(const {fixture,uuid} of uploaded){
  await step(context,`delete ${fixture.name}`,async()=>{
   const removed=await json(await rest(`/files/${uuid}/storage/`,{method:"DELETE"}),"DELETE /files/{uuid}/storage/");
   if(!field(removed,"datetime_removed"))throw new StepFailure("Uploadcare did not report the file removed");
   context.leftovers.delete(`uploadcare:${uuid}`);
   return {value:undefined};
  });
 }
}

const runners:Readonly<Record<ProviderId,(context:Context)=>Promise<void>>>={ckbox:runCKBox,ckfinder:runCKFinder,uploadcare:runUploadcare};

/** Run the selected providers. A provider without its required variables is skipped, never failed. */
export async function runLiveImageProviders(options:LiveOptions):Promise<LiveReport>{
 const startedAt=(options.now?.()??new Date()).toISOString();
 const reports:ProviderReport[]=[];
 const timeout=options.timeoutMs??30000;
 for(const provider of options.providers??providerIds){
  const missing=missingVariables(provider,options.env);
  if(missing.length){reports.push(Object.freeze({provider,status:"skipped",missing:Object.freeze(missing),steps:Object.freeze([]),leftovers:Object.freeze([])}));continue;}
  const steps:StepResult[]=[],leftovers=new Map<string,string>();
  const context:Context={options,steps,leftovers,request:(input,init={})=>{
   const signal=init.signal?AbortSignal.any([init.signal,AbortSignal.timeout(timeout)]):AbortSignal.timeout(timeout);
   return options.fetch(input,{...init,signal});
  }};
  try{await runners[provider](context);}
  catch(error){steps.push({step:"configuration",status:"fail",detail:error instanceof Error?error.message:String(error)});}
  const failed=steps.some(result=>result.status==="fail")||steps.length===0;
  reports.push(Object.freeze({provider,status:failed?"fail":"pass",steps:Object.freeze(steps),leftovers:Object.freeze([...leftovers.values()])}));
 }
 return Object.freeze({format:"breditor/live-image-provider-qualification",formatVersion:1,runId:options.runId,startedAt,providers:Object.freeze(reports)});
}
