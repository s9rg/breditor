import {describe,it,expect,vi} from "vitest";
import {model} from "@breditor/experimental-rich-content/rendering";
import {SharedRichEditor} from "../../breditor-collaboration/src/core.js";
import {sharedV4BlockFieldControls,encodeSharedBulletStyle,encodeSharedListItemValue,sharedSelectedBulletList,sharedSelectedOrderedItem} from "../../breditor-collaboration/src/v4_block_fields.js";
import {sharedV4SliceVersions} from "../../breditor-collaboration/src/protocol.js";
import type {SharedRustOwner,SharedCommand} from "../../breditor-collaboration/src/types.js";
import type {ActionContext} from "../../breditor-collaboration/src/actions.js";

/** Shared V6 list markers and legal numbering: capability, strict intent encoding and the Bullet style / Item number controls. */
const slices=Object.fromEntries(sharedV4SliceVersions.map(name=>[name,1]));
const sliceMethods=["list_numbering_version","text_language_version","image_link_version","details_version","mention_version","table_caption_version","page_break_version","bookmark_version"];
const el=(type:string,block:string,children:unknown[]=[],extra:Record<string,unknown>={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":block,...extra},children});
const t=(text:string)=>({kind:"text",text,formats:[]});
const item=(id:string,extra:Record<string,unknown>={},children:unknown[]=[])=>el("list-item",id,[el("paragraph",`${id}-text`,[t(id)]),...children],extra);
const doc={format:"breditor/document",formatVersion:2,schema:{name:"test/v6",version:1},schemaFingerprint:"sha256:x",root:{...el("document","root",[
 el("ordered-list","num",[item("a"),item("b",{"breditor/list-item-value":10})],{"breditor/start":3,"breditor/list-style":6}),
 el("bullet-list","bul",[item("x",{},[el("bullet-list","inner",[item("y")],{"breditor/bullet-style":3})])]),
]),properties:{"breditor/document-id":"room"}}};
function caret(block:string){return {kind:"text",anchor:{block,offset:"0",affinity:"after"},focus:{block,offset:"0",affinity:"after"}};}
function raw(language:4|5|6,markers=language===6){
 const view={format:"breditor/shared-rich-view",formatVersion:1,revision:"1",documentJson:JSON.stringify(doc),selection:null,pendingFormatsJson:null,causalVersion:"v",selectionOutcome:{kind:"preserved"}};
 const descriptor={format:"breditor/shared-rich-owner",abiVersion:1,modelVersion:language===6?16:language===5?15:14,journalVersion:language===6?17:language===5?16:15,richLanguageVersion:language,blockLayoutVersion:1,...slices,...(language>=5?{linkPolicyVersion:2}:{}),...(language===6?{listMarkerVersion:1,mentionKindVersion:1,documentTitleVersion:1,textDirectionVersion:1,tablePresentationVersion:1,imageLayoutVersion:1,layoutTablesVersion:1,tableOfContentsVersion:1,embedVersion:1,customBlockVersion:1,skipItemVersion:1,htmlCommentVersion:1,generalHtmlVersion:1,editableRangeVersion:1,inlineBookmarkVersion:1}:{})};
 const owner:Record<string,unknown>={descriptor_json:()=>JSON.stringify(descriptor),observe:vi.fn(()=>({view_json:()=>JSON.stringify(view),free:vi.fn()})),
  block_layout_version:()=>"1",block_layout_state_json:vi.fn(()=>"{}"),change_selection_layout:vi.fn(()=>true),rich_language_version:()=>String(language),free:vi.fn(),
  dispatch:vi.fn(()=>true),export_frame:vi.fn(()=>""),updates:vi.fn(()=>new Uint8Array()),
  v4_block_fields_version:()=>"1",set_details_open:vi.fn(()=>true),bookmark_index_json:vi.fn(()=>JSON.stringify({bookmarks:[],links:[],brokenLinks:[]}))};
 if(language>=5)owner["link_policy_version"]=()=>"2";
 if(markers)owner["list_marker_version"]=()=>"1";
 for(const name of sliceMethods)owner[name]=()=>"1";
 return owner;
}
function context(core:SharedRichEditor,selection:unknown):ActionContext{
 const view={format:"breditor/rich-view",formatVersion:1,revision:"1",documentJson:JSON.stringify(doc),selection,pendingFormatsJson:null} as never;
 return {core,model:model(view),revision:core.view().revision,allocate:(kind:string)=>`${kind}-new`};
}
function commands(owner:Record<string,unknown>,call=0):SharedCommand[]{
 const json=(owner["dispatch"] as ReturnType<typeof vi.fn>).mock.calls[call]![1] as string;return (JSON.parse(json) as {commands:SharedCommand[]}).commands;
}

describe("shared V6 list markers",()=>{
 it("reports the capability only on a V6 owner with the native marker commands",()=>{
  const v6=new SharedRichEditor(raw(6) as unknown as SharedRustOwner);expect(v6.supportsListMarkers()).toBe(true);v6.dispose();
  const old=new SharedRichEditor(raw(6,false) as unknown as SharedRustOwner);expect(old.supportsListMarkers()).toBe(false);
  expect(()=>old.setBulletStyle({list:"bul",style:"disc"})).toThrow("list-marker commands");old.dispose();
  const v5=new SharedRichEditor(raw(5) as unknown as SharedRustOwner);expect(v5.supportsListMarkers()).toBe(false);v5.dispose();
  const v4=new SharedRichEditor(raw(4) as unknown as SharedRustOwner);expect(v4.supportsListMarkers()).toBe(false);
  expect(()=>v4.setListItemValue({item:"a",value:2})).toThrow("list-marker commands");
  expect(sharedV4BlockFieldControls(v4).some(c=>c.id==="bullet-style"||c.id==="list-item-value")).toBe(false);
  expect(sharedV4BlockFieldControls(v4)[0]!.fields![0]!.options!.map(o=>o.value)).not.toContain("decimal-leading-zero");
  v4.dispose();
 });
 it("snapshots marker intent to closed primitives",()=>{
  expect(encodeSharedBulletStyle({list:"l",style:"circle"})).toEqual({kind:"set_bullet_style",data:{list:"l",style:"circle"}});
  expect(encodeSharedBulletStyle({list:"l",style:null})).toEqual({kind:"set_bullet_style",data:{list:"l",style:null}});
  expect(encodeSharedListItemValue({item:"i",value:9})).toEqual({kind:"set_list_item_value",data:{item:"i",value:9}});
  for(const bad of [{list:"l"},{list:"l",style:"decimal"},{list:1,style:null},{list:"l",style:"disc",x:1}])expect(()=>encodeSharedBulletStyle(bad)).toThrow(TypeError);
  for(const bad of [{item:"i"},{item:"i",value:0},{item:"i",value:1.5},{item:"i",value:2**31},{item:"i",value:"2"}])expect(()=>encodeSharedListItemValue(bad)).toThrow(TypeError);
 });
 it("targets lists and items like the local controls and dispatches one group per change",()=>{
  const owner=raw(6),core=new SharedRichEditor(owner as unknown as SharedRustOwner),controls=sharedV4BlockFieldControls(core);
  const bullet=controls.find(c=>c.id==="bullet-style")!,ordinal=controls.find(c=>c.id==="list-item-value")!,numbering=controls.find(c=>c.id==="list-numbering")!;
  expect(sharedSelectedBulletList(context(core,caret("y-text")).model as never)?.properties["breditor/block-id"]).toBe("inner");
  expect(sharedSelectedOrderedItem(context(core,caret("b-text")).model as never)?.properties["breditor/block-id"]).toBe("b");
  expect(bullet.read!(context(core,caret("y-text")))).toEqual({kind:"uniform",values:{style:"square"}});
  expect(ordinal.read!(context(core,caret("b-text")))).toEqual({kind:"uniform",values:{value:"10"}});
  expect(numbering.read!(context(core,caret("a-text")))).toMatchObject({values:{style:"decimal-leading-zero"}});
  bullet.run(context(core,caret("y-text")),undefined,{style:"square"});
  expect((owner["dispatch"] as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0);
  bullet.run(context(core,caret("y-text")),undefined,{style:"default"});
  ordinal.run(context(core,caret("a-text")),undefined,{value:"5"});
  ordinal.run(context(core,caret("b-text")),undefined,{value:""});
  expect([commands(owner,0),commands(owner,1),commands(owner,2)]).toEqual([
   [{kind:"set_bullet_style",data:{list:"inner",style:null}}],
   [{kind:"set_list_item_value",data:{item:"a",value:5}}],
   [{kind:"set_list_item_value",data:{item:"b",value:null}}],
  ]);
  expect(()=>ordinal.run(context(core,caret("a-text")),undefined,{value:"0"})).toThrow(TypeError);
  // Multi-level numbers targets the chain's outermost ordered list (here the list itself).
  const legal=controls.find(c=>c.id==="list-legal")!;
  expect(legal.read!(context(core,caret("a-text")))).toEqual({kind:"uniform",values:{legal:"off"}});
  legal.run(context(core,caret("b-text")),undefined,{legal:"on"});
  expect(commands(owner,3)).toEqual([{kind:"set_list_numbering",data:{list:"num",style:"keep",reversed:null,legal:true}}]);
  core.dispose();
 });
});

describe("shared V6 mention kinds and prefixes",()=>{
 const inline=(owner:Record<string,unknown>,kinds:boolean)=>{
  Object.assign(owner,{inline_commands_v4_version:()=>"1",set_text_language:vi.fn(()=>true),insert_mention:vi.fn(()=>true),set_image_link:vi.fn(()=>true)});
  if(kinds)owner["mention_kind_version"]=()=>"1";return owner;
 };
 it("reports the capability only on a V6 owner with the native slice and passes the prefix to Rust",()=>{
  const owner=inline(raw(6),true),v6=new SharedRichEditor(owner as unknown as SharedRustOwner);
  expect([v6.supportsMentions(),v6.supportsMentionKinds()]).toEqual([true,true]);
  v6.insertMention(caret("p") as never,{kind:"ticket",id:"t-7",label:"T-7",prefix:"#"});
  const input=JSON.parse((owner["insert_mention"] as ReturnType<typeof vi.fn>).mock.calls[0]![1] as string);
  expect(input.mention).toEqual({kind:"ticket",id:"t-7",label:"T-7",prefix:"#"});
  expect(()=>v6.insertMention(caret("p") as never,{kind:"ticket",id:"t-7",label:"T-7",prefix:1 as never})).toThrow("optional prefix");
  v6.dispose();
  for(const [language,kinds] of [[6,false],[5,true],[4,true]] as const){
   const old=new SharedRichEditor(inline(raw(language),kinds) as unknown as SharedRustOwner);expect(old.supportsMentionKinds()).toBe(false);old.dispose();
  }
 });
});

describe("local SDK mention host",()=>{
 it("forwards the V6 mention-kind probe so mention feeds are prefixed",async()=>{
  const {slashCommandHost}=await import("../src/slash_commands.js");
  const editor={surface:{},search:()=>({searchState:()=>null,subscribeSearch:()=>()=>{}}),view:()=>null,execute:()=>"applied",focus:()=>{},supportsMentionKinds:()=>true};
  expect(slashCommandHost(editor as never).supportsMentionKinds?.()).toBe(true);
  const {supportsMentionKinds:_,...older}=editor;
  expect(slashCommandHost(older as never).supportsMentionKinds).toBeUndefined();
 });
});
