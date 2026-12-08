import {describe,expect,it} from "vitest";
import {createDocumentServerAgentTools,documentServerAgentHost,type DocumentServerAgentRequest} from "../../breditor-collaboration/src/document_server_agent.js";
import type {RichAgentToolResult} from "../../breditor-experimental-rich-content/src/ai_agent_tools.js";

/**
 * Agent tools over a fake document server transport. The real endpoint (authority checks, native capture at the
 * exact base, audit records) is covered by experiments/relay/src/server/documents/agent_api_tests.rs; here the
 * adapter's request shapes, its validation of untrusted answers and its proposal-only behavior are checked.
 */
const ok=(result:RichAgentToolResult)=>{if(!result.ok)throw Error(`${result.error.code}: ${result.error.message}`);return result.result as Record<string,any>;};
const failed=(result:RichAgentToolResult)=>{if(result.ok)throw Error("expected a refusal");return result.error.code;};
function document(text:string){
 return {format:"breditor/document",formatVersion:2,schema:{name:"test/server-agent",version:4},schemaFingerprint:"fixture",
  root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"notes"},
   children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"a"},children:[{kind:"text",text,formats:[]}]}]}};
}
function server(options:{proposal?:(body:any)=>{status:number;body:unknown};snapshot?:()=>{status:number;body:unknown}}={}){
 const calls:{method:string;path:string;body?:unknown}[]=[];let revision="r1",text="Hello world";
 const request:DocumentServerAgentRequest=async(method,path,body)=>{
  calls.push({method,path,...(body===undefined?{}:{body})});
  if(method==="GET"&&path==="/documents/v1/rooms/notes")return options.snapshot?.()??{status:200,body:{format:"breditor/relay-document-snapshot",formatVersion:1,room:"notes",documentId:"notes",revision,writerTransportVersion:2,document:document(text)}};
  if(method==="POST"&&path==="/documents/v1/rooms/notes/suggestions/proposals"){
   if(options.proposal)return options.proposal(body);
   const b=body as {baseRevision:string};
   if(b.baseRevision!==revision)return {status:409,body:{kind:"error",code:"stale_revision",revision}};
   return {status:201,body:{kind:"proposed",room:"notes",revision,duplicate:false,suggestion:{sequence:"9",suggestion:{id:"sha256:p1",title:"x",author:"agent"}}}};
  }
  return {status:404,body:{kind:"error",code:"not_found"}};
 };
 return {calls,request,edit(next:string){text=next;revision=`r${Number(revision.slice(1))+1}`;}};
}

describe("agent tools over the document server",()=>{
 it("reads the Reader snapshot and files every edit as one exact-base proposal",async()=>{
  const s=server(),{tools,host}=createDocumentServerAgentTools({room:"notes",request:s.request});
  expect(failed(await tools.call("get_document",{}))).toBe("busy");
  await host.refresh();
  const read=ok(await tools.call("get_document",{}));
  expect(read["revision"]).toBe("r1");
  expect(read["blocks"][0]).toMatchObject({id:"a",text:"Hello world"});
  const filed=ok(await tools.call("replace_range",{revision:"r1",block:"a",start:6,end:11,text:"there"}));
  expect(filed).toMatchObject({status:"proposed",proposal:"sha256:p1"});
  const post=s.calls.at(-1)!;
  expect(post.path).toBe("/documents/v1/rooms/notes/suggestions/proposals");
  expect(post.body).toEqual({baseRevision:"r1",title:expect.any(String),commands:[
   {kind:"delete_text",data:{block:"a",offset:6,length:5}},{kind:"insert_text",data:{block:"a",offset:6,text:"there"}}]});
  // Only reads and proposals are ever sent: never injections, never credentials.
  expect(s.calls.every(c=>c.path==="/documents/v1/rooms/notes"||c.path.endsWith("/suggestions/proposals"))).toBe(true);
  expect(JSON.stringify(s.calls)).not.toMatch(/token|authorization|bearer/i);
 });

 it("maps stale, forbidden and malformed server answers to structured errors",async()=>{
  const s=server(),{tools,host}=createDocumentServerAgentTools({room:"notes",request:s.request});
  await host.refresh();
  s.edit("Changed elsewhere");
  // The tools' own read is still r1; the server refuses the old base.
  expect(failed(await tools.call("replace_range",{revision:"r1",block:"a",start:0,end:5,text:"Hi"}))).toBe("stale_revision");
  await host.refresh();
  expect(ok(await tools.call("get_document",{}))["revision"]).toBe("r2");
  for(const [answer,code] of [
   [{status:403,body:{kind:"error",code:"permission_denied"}},"read_only"],
   [{status:201,body:{kind:"proposed",suggestion:{suggestion:{id:42}}}},"native_refused"],
   [{status:400,body:{kind:"error",code:"<script>"}},"native_refused"],
  ] as const){
   const t=createDocumentServerAgentTools({room:"notes",request:server({proposal:()=>answer}).request});
   await t.host.refresh();
   const result=await t.tools.call("replace_range",{revision:"r1",block:"a",start:0,end:5,text:"Hi"});
   expect(failed(result)).toBe(code);
   if(!result.ok)expect(result.error.message).not.toContain("<script>");
  }
 });

 it("refuses untrusted snapshots, invalid rooms, direct application and use after disposal",async()=>{
  for(const body of [{format:"other"},{format:"breditor/relay-document-snapshot",formatVersion:1,room:"elsewhere",revision:"r1",document:document("x")},
   {format:"breditor/relay-document-snapshot",formatVersion:1,room:"notes",revision:"",document:document("x")},
   {format:"breditor/relay-document-snapshot",formatVersion:1,room:"notes",revision:"r1",document:{root:null}}]){
   const host=documentServerAgentHost({room:"notes",request:server({snapshot:()=>({status:200,body})}).request});
   await expect(host.refresh()).rejects.toMatchObject({code:"native_refused"});
  }
  const denied=documentServerAgentHost({room:"notes",request:server({snapshot:()=>({status:403,body:{code:"permission_denied"}})}).request});
  await expect(denied.refresh()).rejects.toMatchObject({code:"read_only"});
  for(const room of ["","../x","a/b","x".repeat(65)])expect(()=>documentServerAgentHost({room,request:server().request})).toThrow(TypeError);
  const s=server(),host=documentServerAgentHost({room:"notes",request:s.request});
  await host.refresh();
  expect(()=>host.applyAgentPlan({steps:[]},"r1")).toThrow(/proposals/);
  host.dispose();
  expect(host.agentState().closed).toBe(true);
  await expect(host.refresh()).rejects.toMatchObject({code:"disposed"});
 });
});
