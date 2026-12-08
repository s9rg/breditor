// @vitest-environment jsdom
import {describe,expect,it,vi} from "vitest";
import {type RichAgentPlan,type RichAgentStep,type RichAgentToolsHost} from "../src/ai_agent_tools.js";
import {createRichExternalChangeSetReview} from "../src/external_change_set.js";
import type {RichCommand,RichSelection} from "../src/core.js";

/**
 * Deterministic stand-in for a native owner behind the agent port: root-level paragraphs/headings with per-character
 * formats, an exact revision guard (every publication bumps the revision), one undo snapshot per applied plan and
 * all-or-nothing plan application. The real Wasm owner is exercised by experiments/rich-browser/ai-agent-tools.spec.mjs.
 */
type Char={ch:string;formats:readonly string[]};
interface Block {id:string;type:"breditor/paragraph"|"breditor/heading";level?:number;chars:Char[]}
function fakeHost(initial:readonly (readonly [string,string])[],options:{proposals?:boolean}={}){
 let blocks:Block[]=initial.map(([id,text])=>({id,type:"breditor/paragraph",chars:[...text].flatMap(ch=>ch.length===2?[{ch,formats:[]}]:[{ch,formats:[]}])}));
 let revision=1,selection:RichSelection|null=null,readOnly=false,busy=false,counter=0;
 const listeners=new Set<()=>void>(),plans:RichAgentPlan[]=[],undo:Block[][]=[],proposals:{plan:RichAgentPlan;title:string;revision:string}[]=[];
 const clone=(value:Block[])=>value.map(b=>({...b,chars:b.chars.map(c=>({...c}))}));
 const text=(b:Block)=>b.chars.map(c=>c.ch).join("");
 const runs=(b:Block)=>{const out:{kind:"text";text:string;formats:{type:string;properties:{}}[]}[]=[];for(const c of b.chars){const last=out[out.length-1],key=c.formats.join(",");if(last&&last.formats.map(f=>f.type).join(",")===key)last.text+=c.ch;else out.push({kind:"text",text:c.ch,formats:c.formats.map(type=>({type,properties:{}}))});}return out;};
 const documentJson=()=>JSON.stringify({format:"breditor/document",formatVersion:2,root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children:blocks.map(b=>({kind:"element",type:b.type,entityId:null,properties:{"breditor/block-id":b.id,...(b.type==="breditor/heading"?{"breditor/level":b.level}:{})},children:runs(b)}))}});
 const notify=()=>{for(const l of [...listeners])l();};
 const find=(id:string)=>{const b=blocks.find(b=>b.id===id);if(!b)throw Error(`unknown block ${id}`);return b;};
 // Character offsets: the fixture uses BMP text only for edits, so UTF-16 units equal array indices.
 const apply=(step:RichAgentStep)=>{
  switch(step.kind){
   case "replaceText":{const b=find(step.block),formats=(step.start===step.end?b.chars[step.start-1]??b.chars[step.start]:b.chars[step.start])?.formats??[];b.chars.splice(step.start,step.end-step.start,...[...step.text].map(ch=>({ch,formats})));break;}
   case "setFormat":{const b=find(step.block);for(let i=step.start;i<step.end;i++){const c=b.chars[i]!;const without=c.formats.filter(f=>f!==step.format);c.formats=step.enabled?[...without,step.format].sort():without;}break;}
   case "setHeading":{const b=find(step.block);if(step.level===null&&b.type==="breditor/paragraph")throw Error("unchanged");b.type=step.level===null?"breditor/paragraph":"breditor/heading";if(step.level===null)delete b.level;else b.level=step.level;break;}
   case "insertBlocks":{const at=step.before===null?blocks.length:blocks.findIndex(b=>b.id===step.before);if(at<0)throw Error("unknown before");blocks.splice(at,0,...step.blocks.map(n=>({id:n.block,type:n.level===null?"breditor/paragraph" as const:"breditor/heading" as const,...(n.level===null?{}:{level:n.level}),chars:[...n.text].map(ch=>({ch,formats:[] as string[]}))})));break;}
   case "deleteBlock":{find(step.block);blocks=blocks.filter(b=>b.id!==step.block);if(!blocks.length)throw Error("empty document");break;}
  }
 };
 const host:RichAgentToolsHost={
  agentKind:"local",
  agentState:()=>({revision:String(revision),closed:false,busy,composing:false,readOnly}),
  subscribeAgent:l=>{listeners.add(l);return()=>listeners.delete(l);},
  agentView:()=>({revision:String(revision),documentJson:documentJson(),selection,readOnly}),
  applyAgentPlan:vi.fn((plan:RichAgentPlan,expected:string)=>{
   if(expected!==String(revision))throw Object.assign(Error("The command was prepared from an older rich view"),{code:"breditor_rich.stale_observation"});
   const before=clone(blocks);
   try{for(const step of plan.steps)apply(step);}catch(error){blocks=before;throw error;}
   plans.push(plan);undo.push(before);revision++;notify();return "content" as const;
  }),
  allocateAgentBlock:()=>`agent-${counter++}`,
  ...(options.proposals?{proposeAgentPlan:(plan:RichAgentPlan,title:string,rev:string)=>{proposals.push({plan,title,revision:rev});return `s${proposals.length}`;}}:{}),
 };
 return {host,plans,proposals,text:(id:string)=>text(find(id)),ids:()=>blocks.map(b=>b.id),block:find,
  revision:()=>String(revision),
  undo(){const prev=undo.pop();if(!prev)return;blocks=prev;revision++;notify();},
  peerEdit(id:string,value:string){const b=find(id);b.chars=[...value].map(ch=>({ch,formats:[]}));revision++;notify();},
  moveCaret(id:string,offset:number){selection={kind:"text",anchor:{block:id,offset:String(offset),affinity:"after"},focus:{block:id,offset:String(offset),affinity:"after"}};revision++;notify();},
  select(id:string,start:number,end:number){selection={kind:"text",anchor:{block:id,offset:String(start),affinity:"after"},focus:{block:id,offset:String(end),affinity:"after"}};revision++;notify();},
  setReadOnly(value:boolean){readOnly=value;revision++;notify();},
  setBusy(value:boolean){busy=value;}};
}
const ok=(result:RichAgentToolResult)=>{if(!result.ok)throw Error(`${result.error.code}: ${result.error.message}`);return result.result as Record<string,any>;};
const fail=(result:RichAgentToolResult)=>{if(result.ok)throw Error(`expected failure, got ${JSON.stringify(result.result)}`);return result.error;};

const doc=[["a","Hello world"],["b","Second paragraph"],["c","Third"]] as const;
const set=(revision:string,changes:unknown[])=>({format:"breditor/external-change-set",formatVersion:1,revision,changes});

describe("external change-set review",()=>{
 it("accepts, rejects and stages individual changes; only the accepted one changes accepted content",async()=>{
  const f=fakeHost(doc,{proposals:true});
  const review=await createRichExternalChangeSetReview(f.host,set(f.revision(),[
   {id:"one",title:"Greeting",tool:"replace_range",args:{block:"a",start:0,end:5,text:"Howdy"}},
   {id:"two",tool:"set_format",args:{block:"b",start:0,end:6,format:"bold",enabled:true}},
   {id:"three",tool:"replace_range",args:{block:"c",start:0,end:5,text:"Last"}},
  ]));
  expect(review.items().map(i=>[i.id,i.status])).toEqual([["one","pending"],["two","pending"],["three","pending"]]);
  expect(review.items()[0]!.review?.items[0]).toMatchObject({before:"Hello world",after:"Howdy world"});
  expect(f.text("a")).toBe("Hello world");
  expect(review.accept("one")).toBe("content");
  expect(f.text("a")).toBe("Howdy world");
  expect(f.plans).toHaveLength(1);
  review.reject("two");
  expect(f.block("b").chars.every(c=>c.formats.length===0)).toBe(true);
  const proposal=await review.stage("three");
  expect(proposal).toBe("s1");
  expect(f.text("c")).toBe("Third");
  expect(f.proposals).toHaveLength(1);
  expect(review.items().map(i=>[i.id,i.status,i.proposal])).toEqual([["one","accepted",null],["two","rejected",null],["three","proposed","s1"]]);
  // Decided changes cannot be decided again.
  expect(()=>review.accept("two")).toThrow(/rejected/);
  // One accepted change is one Undo step.
  f.undo();
  expect(f.text("a")).toBe("Hello world");
 });

 it("refuses a stale target before publication and keeps unaffected live content",async()=>{
  const f=fakeHost(doc);
  const review=await createRichExternalChangeSetReview(f.host,set(f.revision(),[
   {id:"a",tool:"replace_range",args:{block:"a",start:0,end:5,text:"Hi"}},
   {id:"b",tool:"replace_range",args:{block:"b",start:0,end:6,text:"First"}},
  ]));
  f.peerEdit("a","Changed by a peer");
  expect(review.items().find(i=>i.id==="a")!.status).toBe("stale");
  expect(()=>review.accept("a")).toThrow(/stale|conflict/);
  expect(f.text("a")).toBe("Changed by a peer");
  // A disjoint change still applies over the peer edit.
  expect(review.accept("b")).toBe("content");
  expect(f.text("b")).toBe("First paragraph");
  expect(f.text("a")).toBe("Changed by a peer");
 });

 it("treats the set as untrusted: extra keys, markup and out-of-range edits never reach native editing",async()=>{
  const f=fakeHost(doc);
  const review=await createRichExternalChangeSetReview(f.host,set(f.revision(),[
   {id:"extra",tool:"replace_range",args:{block:"a",start:0,end:5,text:"Hi",injected:true}},
   {id:"keys",tool:"replace_range",args:{block:"a",start:0,end:5,text:"Hi"},owner:"admin"},
   {id:"markup",tool:"replace_range",args:{block:"b",start:0,end:6,text:"<img src=x onerror=alert(1)>"}},
   {id:"range",tool:"replace_range",args:{block:"c",start:2,end:99,text:"x"}},
   {id:"block",tool:"replace_range",args:{block:"zzz",start:0,end:1,text:"x"}},
   {id:"revision",tool:"replace_range",args:{block:"a",start:0,end:1,text:"x",revision:"9"}},
   {id:"kind",tool:"get_document",args:{}},
   "not an object",
   {id:"markup",tool:"set_format",args:{block:"a",start:0,end:1,format:"bold",enabled:true}},
  ]));
  const items=Object.fromEntries(review.items().map(i=>[i.id,i]));
  expect(items.extra!.status).toBe("invalid");
  expect(items.keys!.status).toBe("invalid");
  expect(items.range!.status).toBe("invalid");
  expect(items.block!.status).toBe("invalid");
  expect(items.revision!.status).toBe("invalid");
  expect(items.kind!.status).toBe("invalid");
  expect(items["change-8"]!.status).toBe("invalid");
  expect(items["change-9"]!.status).toBe("invalid");
  // Markup-looking text is plain text: reviewable, and inert when applied.
  expect(items.markup!.status).toBe("pending");
  expect(items.markup!.review?.items[0]?.after).toBe("<img src=x onerror=alert(1)> paragraph");
  for(const id of ["extra","keys","range","block","revision","kind"])expect(()=>review.accept(id)).toThrow();
  expect(f.plans).toHaveLength(0);
  // Envelope refusals.
  await expect(createRichExternalChangeSetReview(f.host,{...set(f.revision(),[]),extra:1})).rejects.toThrow(/fields/);
  await expect(createRichExternalChangeSetReview(f.host,set(f.revision(),Array.from({length:65},()=>({}))))).rejects.toThrow(/at most/);
  await expect(createRichExternalChangeSetReview(f.host,"{not json")).rejects.toThrow(/JSON/);
 });

 it("reports every change stale when the set was generated for another revision",async()=>{
  const f=fakeHost(doc);
  const review=await createRichExternalChangeSetReview(f.host,set("0",[
   {id:"a",tool:"replace_range",args:{block:"a",start:0,end:5,text:"Hi"}}]));
  expect(review.items()[0]).toMatchObject({status:"stale",error:{code:"stale_revision"}});
  expect(()=>review.accept("a")).toThrow();
 });

 it("stages against the set's revision, refusing a target changed since then",async()=>{
  const f=fakeHost(doc,{proposals:true});
  const review=await createRichExternalChangeSetReview(f.host,set(f.revision(),[
   {id:"a",tool:"replace_range",args:{block:"a",start:0,end:5,text:"Hi"}},
   {id:"b",tool:"replace_range",args:{block:"b",start:0,end:6,text:"First"}}]));
  let notified=0;review.subscribe(()=>{notified++;});
  f.peerEdit("a","XXHello world");
  expect(notified).toBeGreaterThan(0);
  await expect(review.stage("a")).rejects.toThrow(/stale|conflict/);
  expect(f.proposals).toHaveLength(0);
  // A disjoint change still stages over the peer edit, against its unchanged target.
  expect(await review.stage("b")).toBe("s1");
  expect(f.proposals[0]!.plan.steps[0]).toMatchObject({block:"b",start:0,end:6,text:"First"});
 });

 it("needs a suggestion system to stage a change",async()=>{
  const f=fakeHost(doc);
  const review=await createRichExternalChangeSetReview(f.host,set(f.revision(),[
   {id:"a",tool:"replace_range",args:{block:"a",start:0,end:5,text:"Hi"}}]));
  await expect(review.stage("a")).rejects.toThrow(/suggestion system/);
  expect(review.items()[0]!.status).toBe("pending");
 });
});
