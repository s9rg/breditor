// @vitest-environment jsdom
// Versions panel and client against a fake document server (docs/DOCUMENT_SERVER_API.md#versions).
import {afterEach,describe,expect,it,vi} from "vitest";
import {createDocumentVersionsClient,DocumentServerError} from "../src/document_versions_client.js";
import {mountDocumentVersionsPanel,type DocumentVersionsPanelOptions} from "../src/document_versions_panel.js";

const ID=`sha256:${"a".repeat(64)}`,ID2=`sha256:${"b".repeat(64)}`;
const version=(id:string,name:string,sequence:string)=>({id,sequence,name,author:"alice",createdAtMs:"1792200000000"});
interface Call{method:string;url:string;headers:Record<string,string>;body:unknown}
/** A minimal fake server for one room: routes by method and path, records every call. */
function server(options:{enabled?:boolean;publish?:boolean;restore?:boolean;revision?:string}={}){
 const state={enabled:options.enabled??true,versions:[version(ID,"Draft","3")],revision:options.revision??"r1",calls:[] as Call[]};
 const json=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json"}});
 const fetch=vi.fn(async(url:string,init:RequestInit)=>{
  const method=init.method??"GET",body=init.body?JSON.parse(String(init.body)) as Record<string,unknown>:undefined;
  state.calls.push({method,url,headers:{...(init.headers as Record<string,string>)},body});
  const path=new URL(url).pathname.replace("/documents/v1/rooms/notes%2F1/versions","");
  if(method==="GET"&&path==="")return json(200,{kind:"versions",room:"notes/1",enabled:state.enabled,versions:state.enabled?state.versions:[],nextCursor:null});
  if(method==="POST"&&path==="/catalog"){
   if(options.publish===false)return json(404,{kind:"error",code:"version_publish_disabled"});
   state.enabled=true;return json(201,{kind:"versionCatalog",room:"notes/1",enabled:true});
  }
  if(method==="POST"&&path===""){
   if(options.publish===false)return json(404,{kind:"error",code:"version_publish_disabled"});
   if(!state.enabled)return json(409,{kind:"error",code:"versions_not_enabled"});
   const saved=version(ID2,String(body?.["name"]),"9");state.versions.push(saved);
   return json(201,{kind:"published",room:"notes/1",...saved,revision:state.revision,duplicate:false});
  }
  if(method==="GET"&&path===`/${encodeURIComponent(ID)}/restore-preview`)return json(200,{kind:"restorePreview",room:"notes/1",version:ID,revision:state.revision,
   outcome:"restore",restoreEnabled:options.restore??true,identical:false,versionAssets:[],currentAssets:[],
   changes:[{target:{kind:"document"},beforeKind:"breditor/document",afterKind:"breditor/document",aspects:["children"],propertiesChanged:[]},
    {target:{kind:"block",id:"added"},beforeKind:null,afterKind:"breditor/paragraph",aspects:[],propertiesChanged:[]},
    {target:{kind:"block",id:"gone"},beforeKind:"breditor/paragraph",afterKind:null,aspects:[],propertiesChanged:[]}]});
  if(method==="POST"&&path===`/${encodeURIComponent(ID)}/restore`){
   if(body?.["baseRevision"]!==state.revision)return json(409,{kind:"error",code:"stale_revision",revision:state.revision});
   state.revision="r2";return json(200,{kind:"restored",room:"notes/1",version:ID,revision:"r2"});
  }
  return json(404,{kind:"error",code:"not_found"});
 });
 const client=createDocumentVersionsClient({baseUrl:"https://docs.example/",room:"notes/1",headers:()=>({authorization:"Bearer t"}),fetch});
 return {state,fetch,client};
}
const flush=async()=>{for(let i=0;i<5;i++)await new Promise(resolve=>setTimeout(resolve,0));};
let host:HTMLElement;
afterEach(()=>{host?.remove();});
async function mount(options:Omit<DocumentVersionsPanelOptions,"formatTime">){
 host=document.createElement("div");document.body.append(host);
 const panel=mountDocumentVersionsPanel(host,{formatTime:ms=>`t${ms}`,...options});await flush();return panel;
}
const status=()=>host.querySelector('[role="status"]')!.textContent;
const rows=()=>[...host.querySelectorAll("tbody tr")].map(row=>[...row.querySelectorAll("th,td")].slice(0,3).map(cell=>cell.textContent));
const buttonNamed=(name:string)=>[...host.querySelectorAll("button")].find(button=>(button.getAttribute("aria-label")??button.textContent)===name&&!button.hidden)!;

describe("document versions client",()=>{
 it("addresses the room's version endpoints with the host's headers and decodes answers",async()=>{
  const {client,state}=server();
  expect((await client.list()).versions).toEqual([version(ID,"Draft","3")]);
  expect(state.calls[0]).toMatchObject({method:"GET",url:"https://docs.example/documents/v1/rooms/notes%2F1/versions",headers:{authorization:"Bearer t"}});
  const preview=await client.preview(ID);
  expect([preview.revision,preview.outcome,preview.changes.length]).toEqual(["r1","restore",3]);
  expect(preview.changes[1]).toEqual({target:{kind:"block",id:"added"},beforeKind:null,afterKind:"breditor/paragraph",aspects:[],propertiesChanged:[]});
  await expect(client.restore(ID,"old")).rejects.toMatchObject({status:409,code:"stale_revision",revision:"r1"});
  expect(state.calls.at(-1)).toMatchObject({method:"POST",body:{baseRevision:"old"},headers:{"content-type":"application/json"}});
  expect(await client.restore(ID,"r1")).toEqual({kind:"restored",revision:"r2"});
  const saved=await client.publish("Weekly","r2");
  expect(state.calls.at(-1)!.body).toEqual({name:"Weekly",baseRevision:"r2"});
  expect([saved.version.name,saved.duplicate]).toEqual(["Weekly",false]);
 });
 it("turns refusals and unreadable answers into DocumentServerError",async()=>{
  const {client}=server({publish:false});
  const refused=await client.publish("x").catch((error:unknown)=>error);
  expect(refused).toBeInstanceOf(DocumentServerError);expect(refused).toMatchObject({status:404,code:"version_publish_disabled"});
  const broken=createDocumentVersionsClient({baseUrl:"https://x",room:"r",fetch:async()=>new Response("<html>",{status:502})});
  await expect(broken.list()).rejects.toMatchObject({status:502,code:"http_error"});
  const odd=createDocumentVersionsClient({baseUrl:"https://x",room:"r",fetch:async()=>new Response("[]",{status:200})});
  await expect(odd.list()).rejects.toMatchObject({code:"invalid_response"});
 });
});

describe("document versions panel",()=>{
 it("lists versions in an accessible table with a polite status region",async()=>{
  const {client}=server();await mount({client});
  expect(host.querySelector("section")!.getAttribute("aria-label")).toBe("Versions");
  expect(rows()).toEqual([["Draft","alice","t1792200000000"]]);
  expect(host.querySelector('[role="status"]')!.getAttribute("aria-live")).toBe("polite");
  expect(status()).toBe("");
  expect(host.querySelector("form")!.hidden).toBe(true);
  expect(buttonNamed("Preview restoring Draft").tagName).toBe("BUTTON");
 });
 it("previews a restore, restores at the previewed revision and refreshes",async()=>{
  const {client,state}=server();await mount({client,canRestore:true});
  buttonNamed("Preview restoring Draft").click();await flush();
  expect(host.querySelector(".breditor-document-versions-preview")!.textContent).toContain("Restoring Draft changes 3 items: 1 added, 1 removed, 1 changed.");
  buttonNamed("Restore Draft").click();await flush();
  expect(state.calls.find(call=>call.url.endsWith("/restore"))!.body).toEqual({baseRevision:"r1"});
  expect(status()).toBe("Restored Draft.");
  expect(host.querySelector<HTMLElement>(".breditor-document-versions-preview")!.hidden).toBe(true);
  expect(state.calls.filter(call=>call.method==="GET"&&call.url.endsWith("/versions"))).toHaveLength(2);
 });
 it("explains a stale preview and drops it so the next attempt previews again",async()=>{
  const {client,state}=server();await mount({client,canRestore:true});
  buttonNamed("Preview restoring Draft").click();await flush();
  state.revision="moved";
  buttonNamed("Restore Draft").click();await flush();
  expect(status()).toBe("The document changed after the preview. Preview again before restoring.");
  expect(host.querySelector<HTMLElement>(".breditor-document-versions-preview")!.hidden).toBe(true);
  expect(state.revision).toBe("moved");
 });
 it("hides Restore without permission or when the server has restore off",async()=>{
  let {client}=server();await mount({client});
  buttonNamed("Preview restoring Draft").click();await flush();
  expect(host.querySelector<HTMLElement>(".breditor-document-versions-preview button")!.hidden).toBe(true);
  host.remove();({client}=server({restore:false}));await mount({client,canRestore:true});
  buttonNamed("Preview restoring Draft").click();await flush();
  expect(host.querySelector<HTMLElement>(".breditor-document-versions-preview button")!.hidden).toBe(true);
 });
 it("saves a named version when publishing is enabled",async()=>{
  const {client,state}=server();await mount({client,canPublish:true});
  const form=host.querySelector("form")!,input=form.querySelector("input")!;
  expect(form.hidden).toBe(false);expect(form.querySelector("label")!.htmlFor).toBe(input.id);
  form.requestSubmit();await flush();
  expect(status()).toBe("Enter a version name.");expect(state.calls.some(call=>call.method==="POST")).toBe(false);
  input.value="  Weekly ";form.requestSubmit();await flush();
  expect(state.calls.find(call=>call.method==="POST")!.body).toEqual({name:"Weekly"});
  expect(status()).toBe("Saved version Weekly.");expect(input.value).toBe("");
  expect(rows().map(row=>row[0])).toEqual(["Draft","Weekly"]);
 });
 it("reports a server with publishing disabled",async()=>{
  const {client}=server({publish:false});await mount({client,canPublish:true});
  const form=host.querySelector("form")!;form.querySelector("input")!.value="Weekly";form.requestSubmit();await flush();
  expect(status()).toBe("Saving versions is not enabled on this server.");
 });
 it("offers catalog enabling to the owner on a room without versions",async()=>{
  const {client,state}=server({enabled:false});await mount({client,canEnable:true,canPublish:true});
  expect(host.querySelector(".breditor-document-versions-notice")!.textContent).toBe("Versions are not enabled for this document.");
  expect(host.querySelector("table")!.hidden).toBe(true);expect(host.querySelector("form")!.hidden).toBe(true);
  buttonNamed("Enable versions").click();await flush();
  expect(state.calls.some(call=>call.url.endsWith("/versions/catalog"))).toBe(true);
  expect(rows()).toEqual([["Draft","alice","t1792200000000"]]);
  expect(host.querySelector("form")!.hidden).toBe(false);
  host.remove();await mount({client:server({enabled:false}).client});
  expect(buttonNamed("Enable versions")).toBeUndefined();
 });
 it("shows request failures in the status region and keeps controls usable",async()=>{
  const failing={...server().client,list:vi.fn(async()=>{throw new DocumentServerError(503,"storage_unavailable");})};
  await mount({client:failing});
  expect(status()).toBe("Could not complete the request: storage_unavailable");
  expect(host.querySelector("section")!.getAttribute("aria-busy")).toBe("false");
  const denied={...server().client,preview:vi.fn(async()=>{throw new DocumentServerError(403,"permission_denied");})};
  host.remove();await mount({client:denied});
  buttonNamed("Preview restoring Draft").click();await flush();
  expect(status()).toBe("You do not have permission to do that.");
  expect(buttonNamed("Preview restoring Draft").disabled).toBe(false);
 });
 it("accepts host strings and returns focus to the row after a restore",async()=>{
  const {client}=server();await mount({client,canRestore:true,ui:{label:"Versionen",preview:"Vorschau",previewVersion:"Vorschau für {name}"}});
  expect(host.querySelector("section")!.getAttribute("aria-label")).toBe("Versionen");
  const show=buttonNamed("Vorschau für Draft");show.focus();show.click();await flush();
  const restore=host.querySelector<HTMLButtonElement>(".breditor-document-versions-preview button")!;
  expect(document.activeElement).toBe(restore);
  restore.click();await flush();
  expect(document.activeElement).toBe(buttonNamed("Vorschau für Draft"));
 });
});
