import {afterEach,describe,expect,it,vi} from "vitest";
import {checkRichImageUrl,checkRichImageUrlPolicy,loadRichImageUrl,richImageUrlAnchorHolds,sniffRichRasterMime,RichImageUrlError,type RichImageUrlFetchPolicy} from "../../breditor-experimental-rich-content/src/assets/image_url.js";
import {insertImageFromUrl} from "../../breditor-experimental-rich-content/src/assets/insert_image_url.js";
import {richLocalImageUrlControl,richImageUrlFormRequest,type RichImageUrlPicker} from "../../breditor-experimental-rich-content/src/image_url_control.js";
import {RichDomEditor} from "../../breditor-experimental-rich-content/src/controller.js";
import {createRichSlashCommands,standardRichSlashPicks} from "../../breditor-experimental-rich-content/src/slash_command_items.js";
import {mountRichSlashCommands} from "../../breditor-experimental-rich-content/src/slash_command_session.js";
import {resolveRichUi,defaultRichUi,type RichUiOptions} from "../../breditor-experimental-rich-content/src/ui_locale.js";
import type {RichCommand,RichCoreEditor,RichSelection,RichView} from "../../breditor-experimental-rich-content/src/core.js";
import {SharedRichEditor} from "../../breditor-collaboration/src/core.js";
import {insertSharedImageFromUrl,sharedImageUrlControl} from "../../breditor-collaboration/src/insert_image_url.js";
import {createSharedSlashCommands} from "../../breditor-collaboration/src/slash_commands.js";
import type {SharedRustOwner} from "../../breditor-collaboration/src/types.js";
import {checkImageUrlOptions} from "../src/image_url_options.js";
import {arabicUi} from "./ui_locale_ar.js";
import {animatedGif} from "../../breditor-experimental-rich-content/tests/gif_fixture.js";

const png=new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,13,0x49,0x48,0x44,0x52,0,0,0,1,0,0,0,1,8,6,0,0,0]);
const jpeg=new Uint8Array([0xff,0xd8,0xff,0xe0,0,16,0x4a,0x46,0x49,0x46,0]);
const gif=animatedGif();
const URL_OK="https://images.example.com/photos/cat.png";
type Loaded={url:string;blob:Blob};
function policy(overrides:Partial<RichImageUrlFetchPolicy>={},response?:(url:string)=>Loaded|Promise<Loaded>){
 const load=vi.fn((request:{url:string})=>response?response(request.url):{url:request.url,blob:new Blob([png],{type:"image/png"})});
 const allowUrl=vi.fn((url:string)=>new URL(url).hostname==="images.example.com");
 return {load,allowUrl,checked:checkRichImageUrlPolicy({mode:"fetch",allowUrl,load,...overrides})};
}
/** By name and code: the collaboration package imports the refusal class from the built rich-content entry. */
const typed=(error:unknown)=>error instanceof Error&&error.name==="RichImageUrlError"&&(error as RichImageUrlError).code===`breditor_rich.image_url.${(error as RichImageUrlError).reason}`?(error as RichImageUrlError).reason:`untyped: ${String(error)}`;
const reason=(work:()=>unknown)=>{try{work();}catch(error){return typed(error);}return "accepted";};
const rejection=async(work:Promise<unknown>)=>{try{await work;}catch(error){return typed(error);}return "accepted";};

describe("image URL policy",()=>{
 it("refuses when no policy is configured, and only admits an explicit fetch policy",()=>{
  expect(reason(()=>checkRichImageUrl(URL_OK,undefined))).toBe("policy");
  expect(()=>checkRichImageUrlPolicy(undefined)).toThrow(TypeError);
  expect(()=>checkRichImageUrlPolicy({mode:"reference",allowUrl:()=>true,load:()=>{throw Error();}})).toThrow(/reference|fetch/);
  expect(()=>checkRichImageUrlPolicy({mode:"fetch",allowUrl:()=>true})).toThrow(TypeError);
  expect(()=>checkRichImageUrlPolicy({mode:"fetch",allowUrl:()=>true,load:()=>{throw Error();},extra:1})).toThrow(/Unknown/);
  expect(()=>checkRichImageUrlPolicy({mode:"fetch",allowUrl:()=>true,load:()=>{throw Error();},limits:{maxFileBytes:Number.MAX_SAFE_INTEGER}})).toThrow(/tighten/);
  expect(checkImageUrlOptions(undefined)).toBeUndefined();
  expect(()=>checkImageUrlOptions({policy:policy().checked,store:{}})).toThrow(/ingest/);
  expect(()=>checkImageUrlOptions({policy:policy().checked,store:{ingest(){}},picker:true})).toThrow(/picker/);
 });
 it("admits only canonical allowlisted https URLs and types every refusal",()=>{
  const {checked,allowUrl}=policy();
  expect(checkRichImageUrl("  https://IMAGES.example.com/photos/cat.png ",checked)).toBe(URL_OK);
  expect(allowUrl).toHaveBeenLastCalledWith(URL_OK);
  const cases:[string,string][]=[
   ["http://images.example.com/a.png","scheme"],["data:image/png;base64,iVBORw0KGgo=","scheme"],["blob:https://images.example.com/1","scheme"],
   ["javascript:alert(1)","scheme"],["JaVaScRiPt:alert(1)","scheme"],["ftp://images.example.com/a.png","scheme"],
   ["https://user:secret@images.example.com/a.png","credentials"],["https://user@images.example.com/a.png","credentials"],
   ["https://203.0.113.7/a.png","ip_literal"],["https://0x7f.1/a.png","ip_literal"],["https://[2001:db8::1]/a.png","ip_literal"],
   ["https://other.example.org/a.png","host"],["https://images.example.com/a.png#x","url"],["images.example.com/a.png","url"],
   ["https://images.example.com/a b.png","url"],["","url"],[`https://images.example.com/${"a".repeat(2100)}`,"url"],
  ];
  for(const [input,expected] of cases)expect([input,reason(()=>checkRichImageUrl(input,checked))]).toEqual([input,expected]);
  expect(reason(()=>checkRichImageUrl(42,checked))).toBe("url");
 });
 it("asks the allowlist about IP literals only when the policy lists them exactly",()=>{
  const allowUrl=vi.fn(()=>true),checked=checkRichImageUrlPolicy({mode:"fetch",allowUrl,load:()=>{throw Error();},ipLiterals:["203.0.113.7","[2001:db8::1]"]});
  expect(checkRichImageUrl("https://203.0.113.7/a.png",checked)).toBe("https://203.0.113.7/a.png");
  expect(checkRichImageUrl("https://[2001:db8::1]/a.png",checked)).toBe("https://[2001:db8::1]/a.png");
  expect(reason(()=>checkRichImageUrl("https://198.51.100.1/a.png",checked))).toBe("ip_literal");
  const throwing=checkRichImageUrlPolicy({mode:"fetch",allowUrl:()=>{throw Error("boom");},load:()=>{throw Error();}});
  expect(reason(()=>checkRichImageUrl(URL_OK,throwing))).toBe("host");
  const truthy=checkRichImageUrlPolicy({mode:"fetch",allowUrl:(()=>"yes") as never,load:()=>{throw Error();}});
  expect(reason(()=>checkRichImageUrl(URL_OK,truthy))).toBe("host");
 });
 it("localizes refusals through the catalog and exposes stable codes",()=>{
  let error:unknown;try{checkRichImageUrl("http://images.example.com/a.png",policy().checked);}catch(caught){error=caught;}
  expect(error).toBeInstanceOf(RichImageUrlError);expect((error as RichImageUrlError).code).toBe("breditor_rich.image_url.scheme");
  expect(defaultRichUi.describe(error,"x")).toBe("Only secure https:// image addresses can be inserted.");
  expect(resolveRichUi(arabicUi).describe(error,"x")).toBe("لا يمكن إدراج إلا عناوين الصور الآمنة https://.");
  expect(resolveRichUi({strings:{imageUrlRefusedScheme:"Nur HTTPS."}}).describe(error,"x")).toBe("Nur HTTPS.");
 });
});

describe("image URL loading",()=>{
 it("passes a bounded no-redirect request and returns typed verified bytes",async()=>{
  const {checked,load}=policy({limits:{maxFileBytes:4096}}),blob=await loadRichImageUrl(URL_OK,checked);
  expect(load).toHaveBeenCalledWith({url:URL_OK,maxBytes:4096,redirect:"error"});
  expect(blob.type).toBe("image/png");expect(new Uint8Array(await blob.arrayBuffer())).toEqual(png);
  expect(sniffRichRasterMime(jpeg)).toBe("image/jpeg");expect(sniffRichRasterMime(gif)).toBe("image/gif");
  expect(sniffRichRasterMime(new TextEncoder().encode("GIF90a\x01\x00\x01\x00"))).toBeNull();
 });
 it("refuses redirects, undeclared, unsupported or mismatched types, size overruns and loader failures",async()=>{
  const at=(response:(url:string)=>Loaded|Promise<Loaded>,limits?:{maxFileBytes:number})=>loadRichImageUrl(URL_OK,policy(limits?{limits}:{},response).checked);
  expect(await rejection(at(()=>({url:"https://images.example.com/elsewhere.png",blob:new Blob([png],{type:"image/png"})})))).toBe("redirect");
  expect(await rejection(at(url=>({url,blob:new Blob([png])})))).toBe("type");
  expect(await rejection(at(url=>({url,blob:new Blob([gif],{type:"image/png"})})))).toBe("type");
  expect(await rejection(at(url=>({url,blob:new Blob([png],{type:"image/gif"})})))).toBe("type");
  expect(await rejection(at(url=>({url,blob:new Blob([gif],{type:"image/gif"})}),{maxFileBytes:gif.length-1}))).toBe("size");
  expect(await rejection(at(url=>({url,blob:new Blob(["<svg/>"],{type:"image/svg+xml"})})))).toBe("type");
  expect(await rejection(at(url=>({url,blob:new Blob([jpeg],{type:"image/png"})})))).toBe("type");
  expect(await rejection(at(url=>({url,blob:new Blob([png],{type:"image/png"})}),{maxFileBytes:16}))).toBe("size");
  expect(await rejection(at(url=>({url,blob:new Blob([],{type:"image/png"})})))).toBe("size");
  expect(await rejection(at(()=>{throw Error("network");}))).toBe("load");
  expect(await rejection(at(()=>Promise.reject(Error("network"))))).toBe("load");
  expect(await rejection(at(url=>({url,blob:"bytes" as unknown as Blob})))).toBe("load");
 });
 it("loads declared GIF bytes unchanged, keeping their animation for the asset store",async()=>{
  const {checked}=policy({},url=>({url,blob:new Blob([gif],{type:"IMAGE/GIF"})})),blob=await loadRichImageUrl("https://images.example.com/party.gif",checked);
  expect(blob.type).toBe("image/gif");expect(new Uint8Array(await blob.arrayBuffer())).toEqual(gif);
 });
 it("cancels with an AbortError, not a refusal",async()=>{
  const controller=new AbortController();let finish!:(value:Loaded)=>void;
  const {checked}=policy({},()=>new Promise<Loaded>(resolve=>{finish=resolve;})),pending=loadRichImageUrl(URL_OK,checked,controller.signal);
  controller.abort();await expect(pending).rejects.toMatchObject({name:"AbortError"});finish({url:URL_OK,blob:new Blob([png],{type:"image/png"})});
 });
});

/** A document of top-level paragraphs, as the owners' views serialize it. */
const docJson=(blocks:readonly string[])=>JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"test/image-url",version:1},schemaFingerprint:"fixture",root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"doc"},children:blocks.map(block=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":block},children:[]}))}});
const view=(revision:number,extra:Partial<RichView>={})=>({format:"breditor/rich-view",formatVersion:1,revision:String(revision),documentJson:docJson(["a","b"]),selection:null,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:100,grid:null,tables:[],...extra}) as RichView;
describe("insertion anchors",()=>{
 it("re-resolve retained block ids: deleted or moved-out anchors fail, edits elsewhere do not",()=>{
  const nested=JSON.stringify({root:{kind:"element",properties:{},children:[{kind:"element",properties:{"breditor/block-id":"q"},children:[{kind:"element",properties:{"breditor/block-id":"x"},children:[]}]},{kind:"element",properties:{"breditor/block-id":"y"},children:[]}]}});
  expect(richImageUrlAnchorHolds(docJson(["a","b"]),null,"b")).toBe(true);expect(richImageUrlAnchorHolds(docJson(["a","b"]),null,null)).toBe(true);
  expect(richImageUrlAnchorHolds(docJson(["a"]),null,"b")).toBe(false);
  expect(richImageUrlAnchorHolds(nested,"q","x")).toBe(true);expect(richImageUrlAnchorHolds(nested,null,"x")).toBe(false);expect(richImageUrlAnchorHolds(nested,"q","y")).toBe(false);
  expect(richImageUrlAnchorHolds(nested,"gone",null)).toBe(false);expect(richImageUrlAnchorHolds(nested,"any","x")).toBe(true);expect(richImageUrlAnchorHolds("{}",null,null)).toBe(false);
 });
});
describe("local insertion",()=>{
 const position={parent:{kind:"document" as const},before:null};
 it("inserts a GIF by URL through the asset store, and maps a refused GIF to the raster refusal",async()=>{
  const gifUrl="https://images.example.com/party.gif",{checked}=policy({},url=>({url,blob:new Blob([gif],{type:"image/gif"})}));
  const execute=vi.fn(()=>"content" as const),editor={view:()=>view(3),execute};
  const store={ingest:vi.fn(async(blob:Blob)=>{expect(blob.type).toBe("image/gif");expect(new Uint8Array(await blob.arrayBuffer())).toEqual(gif);return {asset:"sha256:"+"d".repeat(64),width:2,height:2};})};
  await insertImageFromUrl(editor as never,store,checked,{url:gifUrl,alt:{kind:"description",text:"Dancing"}},position);
  expect(execute).toHaveBeenCalledOnce();
  const refusing={ingest:vi.fn(async()=>{throw Error("Image exceeds the decoded dimension budget");})};
  expect(await rejection(insertImageFromUrl(editor as never,refusing,checked,{url:gifUrl,alt:{kind:"decorative"}},position))).toBe("raster");
  expect(execute).toHaveBeenCalledOnce();
 });
 it("ingests the verified bytes and runs exactly one insertBlocks, guarded at the current revision, that stores the asset, never the URL",async()=>{
  const {checked}=policy(),execute=vi.fn(()=>"content" as const),editor={view:()=>view(3),execute};
  const store={ingest:vi.fn(async(blob:Blob)=>{expect(blob.type).toBe("image/png");return {asset:"sha256:"+"a".repeat(64),width:640,height:480};})};
  const result=await insertImageFromUrl(editor as never,store,checked,{url:URL_OK,alt:{kind:"description",text:"A cat"}},position);
  expect(result).toMatchObject({asset:"sha256:"+"a".repeat(64),url:URL_OK});expect(store.ingest).toHaveBeenCalledOnce();expect(execute).toHaveBeenCalledOnce();
  const [command,focus,revision]=execute.mock.calls[0] as unknown as [RichCommand,boolean,string|undefined];
  expect(focus).toBe(false);expect(revision).toBe("3");
  expect(command).toMatchObject({kind:"insertBlocks",data:{position,blocks:[{kind:"image",asset:"sha256:"+"a".repeat(64),alt:{kind:"description",text:"A cat"},size:{width:640,height:480},caption:null}]}});
  expect(JSON.stringify(command)).not.toContain("images.example.com");
 });
 it("inserts at the latest revision when other edits published during the load",async()=>{
  let finish!:(value:Loaded)=>void,revision=1;const {checked}=policy({},()=>new Promise<Loaded>(resolve=>{finish=resolve;}));
  const execute=vi.fn(()=>"content" as const),store={ingest:vi.fn(async()=>({asset:"a1",width:1,height:1}))};
  const inserting=insertImageFromUrl({view:()=>view(revision),execute} as never,store,checked,{url:URL_OK,alt:{kind:"decorative"}},{parent:{kind:"document"},before:"b"});
  revision=7;finish({url:URL_OK,blob:new Blob([png],{type:"image/png"})});await inserting;
  expect(execute).toHaveBeenCalledOnce();expect((execute.mock.calls[0] as unknown as [RichCommand,boolean,string])[2]).toBe("7");
 });
 it("supports decorative images and refuses blank descriptions before loading",async()=>{
  const {checked,load}=policy(),execute=vi.fn(()=>"content" as const),store={ingest:vi.fn(async()=>({asset:"a1",width:1,height:1}))};
  await insertImageFromUrl({view:()=>view(1),execute} as never,store,checked,{url:URL_OK,alt:{kind:"decorative"}},position);
  expect((execute.mock.calls[0] as unknown as [RichCommand])[0]).toMatchObject({data:{blocks:[{alt:{kind:"decorative"}}]}});
  load.mockClear();
  expect(await rejection(insertImageFromUrl({view:()=>view(1),execute} as never,store,checked,{url:URL_OK,alt:{kind:"description",text:"  "}},position))).toBe("alt");
  expect(load).not.toHaveBeenCalled();
 });
 it("refuses read-only, policy changes, a deleted anchor and failed admission without editing",async()=>{
  const {checked}=policy(),execute=vi.fn(),store={ingest:vi.fn(async()=>({asset:"a1",width:1,height:1}))},request={url:URL_OK,alt:{kind:"description" as const,text:"x"}};
  expect(await rejection(insertImageFromUrl({view:()=>view(1,{readOnly:true,readOnlyRevision:"1"}),execute} as never,store,checked,request,position))).toBe("read_only");
  let n=0;const flipping={view:()=>view(1,n++?{readOnly:true,readOnlyRevision:"2"}:{}),execute};
  expect(await rejection(insertImageFromUrl(flipping as never,store,checked,request,position))).toBe("read_only");
  let m=0;const deleting={view:()=>view(1+m,m++?{documentJson:docJson(["a"])}:{}),execute};
  expect(await rejection(insertImageFromUrl(deleting as never,store,checked,request,{parent:{kind:"document"},before:"b"}))).toBe("stale");
  expect(await rejection(insertImageFromUrl({view:()=>view(1),execute} as never,store,checked,request,{parent:{kind:"blockquote",block:"gone"},before:null}))).toBe("stale");
  const failing={ingest:vi.fn(async()=>{throw Error("quota");})};
  expect(await rejection(insertImageFromUrl({view:()=>view(1),execute} as never,failing,checked,request,position))).toBe("raster");
  expect(execute).not.toHaveBeenCalled();
 });
});

/** A shared owner stub with a revision guard, a top-level block list, local typing and remote frames that edit it. */
function sharedSetup(){
 let revision=0,blocks=["a","b"];const events:string[]=[];
 const raw={descriptor_json:()=>JSON.stringify({format:"breditor/shared-rich-owner",abiVersion:1,modelVersion:11,journalVersion:12}),observe:()=>{const frozen=JSON.stringify({format:"breditor/shared-rich-view",formatVersion:1,revision:String(revision),documentJson:docJson(blocks)});return {view_json:()=>frozen,free:()=>{}};},
  dispatch:vi.fn((_o:unknown,json:string)=>{const request=JSON.parse(json) as {commands:{kind:string;data:{block?:string}}[]};events.push(request.commands[0]!.kind);if(request.commands[0]!.kind==="delete_block")blocks=blocks.filter(block=>block!==request.commands[0]!.data.block);revision++;return true;}),
  insert_plain_text:vi.fn(()=>{events.push("typed");revision++;return true;}),
  set_selection:()=>{revision++;return true;},receive_frame:vi.fn((frame:string)=>{events.push(`remote ${frame}`);if(frame.startsWith("delete:"))blocks=blocks.filter(block=>block!==frame.slice(7));revision++;}),free:()=>{}};
 const core=new SharedRichEditor(raw as unknown as SharedRustOwner);
 const store={ingest:vi.fn(async()=>{events.push("ingest");return {asset:"sha256:"+"b".repeat(64),width:2,height:3};})};
 return {core,raw,events,store,images:()=>raw.dispatch.mock.calls.filter(call=>(call[1] as string).includes("insert_blocks"))};
}
const gate=()=>{let finish!:(value:Loaded)=>void;const {checked,load}=policy({},()=>new Promise<Loaded>(resolve=>{finish=resolve;}));return {checked,load,release:()=>finish({url:URL_OK,blob:new Blob([png],{type:"image/png"})})};};
describe("shared insertion",()=>{
 it("delivers remote publications during the load and still publishes one guarded insert_blocks batch with a host asset",async()=>{
  const g=gate(),t=sharedSetup(),inserting=insertSharedImageFromUrl(t.core,t.store,g.checked,{url:URL_OK,alt:{kind:"description",text:"Chart"}},{parent:null,before:"b"});
  await t.core.receiveFrame("remote-edit");
  expect(t.raw.receive_frame).toHaveBeenCalledOnce();expect(t.core.pendingRemote().frames).toBe(0);
  g.release();await inserting;
  expect(t.events).toEqual(["remote remote-edit","ingest","insert_blocks"]);expect(t.raw.dispatch).toHaveBeenCalledOnce();
  const request=JSON.parse(t.raw.dispatch.mock.calls[0]![1]) as {commands:{kind:string;data:{parent:string|null;before:string|null;nodes:{properties:Record<string,unknown>}[]}}[]};
  expect(request.commands).toHaveLength(1);expect(request.commands[0]!.data).toMatchObject({parent:null,before:"b"});
  expect(request.commands[0]!.data.nodes[0]!.properties).toMatchObject({"breditor/asset-id":"sha256:"+"b".repeat(64),"breditor/alt-text":"Chart","breditor/decorative":false,"breditor/width":2,"breditor/height":3});
  expect(JSON.stringify(request)).not.toContain("images.example.com");t.core.dispose();
 });
 it("publishes one guarded insert_blocks batch for a GIF by URL",async()=>{
  const t=sharedSetup(),{checked}=policy({},url=>({url,blob:new Blob([gif],{type:"image/gif"})}));
  t.store.ingest.mockImplementationOnce(async(blob?:Blob)=>{t.events.push("ingest");expect(blob?.type).toBe("image/gif");return {asset:"sha256:"+"e".repeat(64),width:2,height:2};});
  await insertSharedImageFromUrl(t.core,t.store,checked,{url:"https://images.example.com/party.gif",alt:{kind:"description",text:"Dancing"}},{parent:null,before:null});
  expect(t.events).toEqual(["ingest","insert_blocks"]);
  const request=JSON.parse(t.raw.dispatch.mock.calls[0]![1]) as {commands:{data:{nodes:{properties:Record<string,unknown>}[]}}[]};
  expect(request.commands[0]!.data.nodes[0]!.properties).toMatchObject({"breditor/asset-id":"sha256:"+"e".repeat(64),"breditor/width":2,"breditor/height":2});
  t.core.dispose();
 });
 it("keeps the insertion when the user types during the load",async()=>{
  const g=gate(),t=sharedSetup(),inserting=insertSharedImageFromUrl(t.core,t.store,g.checked,{url:URL_OK,alt:{kind:"decorative"}},{parent:null,before:null});
  t.core.type("x");t.core.type("y");g.release();await inserting;
  expect(t.events).toEqual(["typed","typed","ingest","insert_blocks"]);expect(t.images()).toHaveLength(1);t.core.dispose();
 });
 it("refuses as stale, publishing nothing, when the anchor block was deleted remotely or locally during the load",async()=>{
  const g=gate(),t=sharedSetup(),inserting=insertSharedImageFromUrl(t.core,t.store,g.checked,{url:URL_OK,alt:{kind:"decorative"}},{parent:null,before:"b"});
  await t.core.receiveFrame("delete:b");g.release();
  expect(await rejection(inserting)).toBe("stale");expect(t.raw.dispatch).not.toHaveBeenCalled();
  const h=gate(),later=insertSharedImageFromUrl(t.core,t.store,h.checked,{url:URL_OK,alt:{kind:"decorative"}},{parent:null,before:"a"});
  t.core.dispatch({commands:[{kind:"delete_block",data:{block:"a"}}]} as never);h.release();
  expect(await rejection(later)).toBe("stale");expect(t.images()).toHaveLength(0);t.core.dispose();
 });
 it("refuses intent already stale when called, before loading",async()=>{
  const t=sharedSetup(),{checked,load}=policy();
  expect(await rejection(insertSharedImageFromUrl(t.core,t.store,checked,{url:URL_OK,alt:{kind:"decorative"}},{parent:null,before:null},"old"))).toBe("stale");
  expect(load).not.toHaveBeenCalled();expect(t.raw.dispatch).not.toHaveBeenCalled();t.core.dispose();
 });
 it("publishes decorative images with empty alt text, and refuses without a policy",async()=>{
  const t=sharedSetup(),{checked}=policy();
  await insertSharedImageFromUrl(t.core,t.store,checked,{url:URL_OK,alt:{kind:"decorative"}},{parent:null,before:null});
  const request=JSON.parse(t.raw.dispatch.mock.calls[0]![1]) as {commands:{data:{nodes:{properties:Record<string,unknown>}[]}}[]};
  expect(request.commands[0]!.data.nodes[0]!.properties).toMatchObject({"breditor/alt-text":"","breditor/decorative":true});
  expect(await rejection(insertSharedImageFromUrl(t.core,t.store,undefined,{url:URL_OK,alt:{kind:"decorative"}},{parent:null,before:null}))).toBe("policy");t.core.dispose();
 });
});

const caret=(block:string,offset:number):Extract<RichSelection,{kind:"text"}>=>({kind:"text",anchor:{block,offset:String(offset),affinity:"after"},focus:{block,offset:String(offset),affinity:"after"}});
/** A minimal local owner: one paragraph, a revision guard, and a log of commands. */
function localSetup(options:{ui?:RichUiOptions;response?:(url:string)=>Loaded|Promise<Loaded>;picker?:RichImageUrlPicker}={}){
 let revision=1,text="",readOnly=false,selection:RichSelection|null=caret("a",0);const log:RichCommand[]=[];
 const documentJson=()=>JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"test/image-url",version:1},schemaFingerprint:"fixture",root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/block-id":"root"},children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"a"},children:text?[{kind:"text",text,formats:[]}]:[]}]}});
 const core={view:()=>({...view(revision),documentJson:documentJson(),selection,readOnly}),supportsReadOnly:()=>true,
 setReadOnly(value:boolean){if(value===readOnly)return false;readOnly=value;revision++;return true;},
 execute:vi.fn((command:RichCommand,expected?:string)=>{
  if(expected!==undefined&&expected!==String(revision))throw Error("stale publication");log.push(command);
  if(command.kind==="setSelection"){selection=command.selection;revision++;return "selection";}
  if(command.kind==="insertPlainText"){text+=command.text;selection=caret("a",text.length);revision++;return "content";}
  if(command.kind==="replaceTextRange"){const start=Number(command.data.selection.anchor.offset),end=Number(command.data.selection.focus.offset);text=text.slice(0,start)+command.data.text+text.slice(end);selection=caret("a",start);revision++;return "content";}
  if(command.kind==="insertBlocks"){revision++;return "content";}
  throw Error(`fixture does not implement ${command.kind}`);
 }),dispose:vi.fn()} as unknown as RichCoreEditor;
 const {checked,load}=policy({},options.response),store={ingest:vi.fn(async()=>({asset:"sha256:"+"c".repeat(64),width:4,height:4}))},onError=vi.fn();
 let dom:RichDomEditor|undefined;
 const url=richLocalImageUrlControl({policy:checked,store,editor:()=>dom,onError,...(options.picker?{picker:options.picker}:{})});
 const host=document.createElement("div");document.body.append(host);
 dom=new RichDomEditor(host,{core,toolbar:[url.control],...(options.ui?{ui:options.ui}:{})});
 const field=(id:string)=>dom!.toolbar.querySelector<HTMLInputElement|HTMLSelectElement>(`[data-rich-field="image-url-${id}"]`)!;
 const panel=()=>dom!.toolbar.querySelector<HTMLDetailsElement>('[data-rich-control="image-url"]')!;
 const fill=(values:Record<string,string>)=>{for(const [id,value] of Object.entries(values)){const input=field(id);input.value=value;input.dispatchEvent(new Event("input",{bubbles:true}));}};
 const apply=()=>dom!.toolbar.querySelector<HTMLButtonElement>('[data-rich-action="image-url"]')!.click();
 const choice=()=>{panel().open=true;panel().dispatchEvent(new Event("toggle"));return panel().querySelector<HTMLButtonElement>('[data-rich-assist="image-url"] button')!;};
 return {dom,core,log,store,load,onError,url,field,panel,fill,apply,choice,text:()=>text};
}
const settle=async()=>{for(let i=0;i<10;i++)await new Promise(resolve=>setTimeout(resolve,0));};
afterEach(()=>{document.body.replaceChildren();});

describe("Image from URL form",()=>{
 it("uses the existing field widgets and inserts one image after the load",async()=>{
  const t=localSetup(),panel=t.panel();
  expect(panel.tagName).toBe("DETAILS");expect(t.field("url").getAttribute("aria-label")).toBe("Image address");
  expect(t.field("presentation").value).toBe("description");expect(t.field("alt").disabled).toBe(false);
  t.fill({url:URL_OK,alt:"A cat on a mat"});t.apply();
  expect(t.dom.status.textContent).toBe("Loading image…");await settle();
  const inserts=t.log.filter(command=>command.kind==="insertBlocks");expect(inserts).toHaveLength(1);
  expect(inserts[0]).toMatchObject({data:{blocks:[{asset:"sha256:"+"c".repeat(64),alt:{kind:"description",text:"A cat on a mat"}}]}});
  expect(t.dom.status.textContent).toBe("Image inserted.");expect(t.onError).not.toHaveBeenCalled();
 });
 it("keeps typing during the load and still inserts exactly one image afterwards",async()=>{
  let finish!:(value:Loaded)=>void;
  const t=localSetup({response:()=>new Promise<Loaded>(resolve=>{finish=resolve;})});
  t.fill({url:URL_OK,presentation:"decorative"});t.apply();
  t.dom.execute({kind:"insertPlainText",text:"typed while loading"});
  finish({url:URL_OK,blob:new Blob([png],{type:"image/png"})});await settle();
  expect(t.text()).toBe("typed while loading");
  expect(t.log.map(command=>command.kind).filter(kind=>kind!=="setSelection")).toEqual(["insertPlainText","insertBlocks"]);
  expect(t.dom.status.textContent).toBe("Image inserted.");expect(t.onError).not.toHaveBeenCalled();
 });
 it("keeps the form open with its values on a synchronous refusal, shown in the catalog language",()=>{
  const t=localSetup({ui:arabicUi});t.panel().open=true;t.fill({url:"http://images.example.com/a.png",alt:"x"});t.apply();
  expect(t.dom.status.textContent).toBe("لا يمكن إدراج إلا عناوين الصور الآمنة https://.");expect(t.panel().open).toBe(true);expect(t.field("url").value).toBe("http://images.example.com/a.png");
  expect(t.load).not.toHaveBeenCalled();expect(t.log.some(command=>command.kind==="insertBlocks")).toBe(false);
  t.fill({url:URL_OK,alt:""});t.apply();expect(t.dom.status.textContent).toBe("صِف الصورة، أو اجعلها زخرفية.");
 });
 it("reports asynchronous refusals through the status line and onError, and allows one load at a time",async()=>{
  let finish!:(value:Loaded)=>void;
  const t=localSetup({response:()=>new Promise<Loaded>(resolve=>{finish=resolve;})});
  t.fill({url:URL_OK,presentation:"decorative"});t.apply();t.panel().open=true;t.fill({url:URL_OK,presentation:"decorative"});t.apply();
  expect(t.dom.status.textContent).toBe("Another image is still loading.");
  finish({url:"https://images.example.com/redirected.png",blob:new Blob([png],{type:"image/png"})});await settle();
  expect(t.dom.status.textContent).toBe("The image address redirected somewhere else, so it was not inserted.");
  expect(t.onError).toHaveBeenCalledWith(expect.objectContaining({code:"breditor_rich.image_url.redirect"}));
  expect(t.log.some(command=>command.kind==="insertBlocks")).toBe(false);
 });
 it("parses form values into one primitive request",()=>{
  expect(richImageUrlFormRequest({url:` ${URL_OK} `,presentation:"description",alt:"Hi"})).toEqual({url:URL_OK,alt:{kind:"description",text:"Hi"}});
  expect(richImageUrlFormRequest({url:URL_OK,presentation:"decorative",alt:"ignored"})).toEqual({url:URL_OK,alt:{kind:"decorative"}});
  expect(reason(()=>richImageUrlFormRequest({url:"",alt:"x"}))).toBe("url");
 });
 it("is reachable from the standard slash menu, which removes the trigger and opens the form",()=>{
  const t=localSetup(),items=createRichSlashCommands([t.url.control],standardRichSlashPicks);
  expect(items.map(item=>item.id)).toEqual(["image-url"]);expect(items[0]!.label).toBe("Image from URL");
  const slash=mountRichSlashCommands(t.dom,{items});
  t.dom.surface.dispatchEvent(new InputEvent("beforeinput",{inputType:"insertText",data:"/",bubbles:true,cancelable:true}));
  for(const data of "image")t.dom.surface.dispatchEvent(new InputEvent("beforeinput",{inputType:"insertText",data,bubbles:true,cancelable:true}));
  expect(slash.state().items.map(item=>item.id)).toEqual(["image-url"]);
  slash.choose();
  expect(t.text()).toBe("");expect(t.panel().open).toBe(true);expect(document.activeElement).toBe(t.field("url"));
  expect(t.log.some(command=>command.kind==="insertBlocks")).toBe(false);slash.dispose();
 });
 it("omits the slash item and the control when no policy is configured",()=>{
  expect(createRichSlashCommands([],standardRichSlashPicks).some(item=>item.id==="image-url")).toBe(false);
 });
 it("offers the configured chooser and waits for Apply before loading or inserting",async()=>{
  const picker=vi.fn<RichImageUrlPicker>(async()=>({url:URL_OK,alt:"A cat on a mat"}));
  const t=localSetup({picker}),button=t.choice();
  expect(button.textContent).toBe("Choose image");
  expect(button.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true}))).toBe(true);
  expect(t.onError).not.toHaveBeenCalled();
  button.click();button.click();
  await settle();
  expect(picker).toHaveBeenCalledOnce();
  expect(t.field("url").value).toBe(URL_OK);
  expect(t.field("alt").value).toBe("A cat on a mat");
  expect(t.load).not.toHaveBeenCalled();
  t.apply();await settle();
  expect(t.store.ingest).toHaveBeenCalledOnce();
  expect(t.log.filter(command=>command.kind==="insertBlocks")).toHaveLength(1);
  t.dom.dispose();
 });
 it("loads a GIF chosen in a provider picker only after Apply",async()=>{
  const gifUrl="https://images.example.com/party.gif",picker=vi.fn<RichImageUrlPicker>(async()=>({url:gifUrl,alt:"Dancing"}));
  const t=localSetup({picker,response:url=>({url,blob:new Blob([gif],{type:"image/gif"})})});
  t.choice().click();await settle();
  expect(t.field("url").value).toBe(gifUrl);expect(t.load).not.toHaveBeenCalled();
  t.apply();await settle();
  expect(t.load).toHaveBeenCalledOnce();expect(t.store.ingest).toHaveBeenCalledOnce();
  const [ingested]=t.store.ingest.mock.calls[0] as unknown as [Blob];
  expect(ingested.type).toBe("image/gif");expect(new Uint8Array(await ingested.arrayBuffer())).toEqual(gif);
  expect(t.log.filter(command=>command.kind==="insertBlocks")).toHaveLength(1);
  t.dom.dispose();
 });
 it("refuses a disallowed provider URL and ignores a late choice after dismissal",async()=>{
  let finish!:(choice:Awaited<ReturnType<RichImageUrlPicker>>)=>void;
  const picker=vi.fn<RichImageUrlPicker>().mockResolvedValueOnce({url:"https://elsewhere.example/a.png"})
   .mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
  const t=localSetup({picker}),button=t.choice();
  t.fill({url:URL_OK,alt:"Draft"});
  button.click();await settle();
  expect(t.onError).toHaveBeenCalledWith(expect.objectContaining({code:"breditor_rich.image_url.host"}));
  expect(t.field("url").value).toBe(URL_OK);
  button.click();
  const signal=picker.mock.calls[1]![0];
  t.panel().open=false;t.panel().dispatchEvent(new Event("toggle"));
  expect(signal.aborted).toBe(true);
  finish({url:"https://images.example.com/late.png",alt:"Late"});await settle();
  expect(t.field("alt").value).toBe("Draft");
  expect(t.load).not.toHaveBeenCalled();
  t.dom.dispose();
 });
 it("cancels and removes the chooser when the open form loses editing permission",async()=>{
  let finish!:(choice:Awaited<ReturnType<RichImageUrlPicker>>)=>void;
  const picker=vi.fn<RichImageUrlPicker>(()=>new Promise(resolve=>{finish=resolve;}));
  const t=localSetup({picker}),button=t.choice();button.click();
  const signal=picker.mock.calls[0]![0];
  t.dom.setReadOnly(true);
  expect(signal.aborted).toBe(true);
  expect(t.panel().querySelector('[data-rich-assist="image-url"] button')).toBeNull();
  finish({url:URL_OK,alt:"Late"});await settle();
  expect(t.field("url").value).toBe("");
  expect(t.load).not.toHaveBeenCalled();
  t.dom.setReadOnly(false);
  expect(t.choice()).toBeInstanceOf(HTMLButtonElement);
  t.dom.dispose();
 });
 it("cancels the previous picker when Escape and reopening happen in the same task",async()=>{
  let finish!:(choice:Awaited<ReturnType<RichImageUrlPicker>>)=>void;
  const picker=vi.fn<RichImageUrlPicker>(()=>new Promise(resolve=>{finish=resolve;}));
  const t=localSetup({picker}),button=t.choice();button.click();
  const signal=picker.mock.calls[0]![0];
  button.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));
  t.url.spec.open();
  expect(t.panel().open).toBe(true);
  expect(signal.aborted).toBe(true);
  expect(t.choice()).not.toBe(button);
  finish({url:URL_OK,alt:"Late"});await settle();
  expect(t.field("url").value).toBe("");
  expect(t.load).not.toHaveBeenCalled();
  t.dom.dispose();
 });
});

describe("shared Image from URL control",()=>{
 it("captures the submitted revision and position, and maps to the standard shared slash menu",async()=>{
  const t=sharedSetup(),{checked}=policy(),status=document.createElement("p");
  const url=sharedImageUrlControl({policy:checked,store:t.store,chrome:()=>({status,uiLocale:()=>defaultRichUi})});
  const items=createSharedSlashCommands([url.control]);expect(items.map(item=>item.id)).toEqual(["image-url"]);expect(typeof items[0]!.open).toBe("function");
  const model={view:{revision:t.core.view().revision,selection:null}} as never;
  url.control.run({core:t.core,model,revision:t.core.view().revision,allocate:(kind:string)=>kind} as never,undefined,{url:URL_OK,presentation:"description",alt:"Diagram"});
  expect(status.textContent).toBe("Loading image…");await settle();
  expect(t.raw.dispatch).toHaveBeenCalledOnce();expect(status.textContent).toBe("Image inserted.");t.core.dispose();
 });
 it("uses the same picker review path in the shared control",async()=>{
  const t=sharedSetup(),{checked,load}=policy(),picker=vi.fn<RichImageUrlPicker>(async()=>({url:URL_OK}));
  const host=sharedImageUrlControl({policy:checked,store:t.store,chrome:()=>undefined,picker});
  const container=document.createElement("div"),set=vi.fn(),controller=new AbortController();
  host.control.assist!(container,{signal:controller.signal,ui:defaultRichUi,set});
  container.querySelector("button")!.click();await settle();
  expect(set).toHaveBeenCalledExactlyOnceWith("url",URL_OK);
  expect(load).not.toHaveBeenCalled();expect(t.raw.dispatch).not.toHaveBeenCalled();
  controller.abort();t.core.dispose();
 });
});
