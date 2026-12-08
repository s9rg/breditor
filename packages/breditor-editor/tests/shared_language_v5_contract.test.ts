import {describe,it,expect,vi} from "vitest";
import {compileRichSharedProfileV5,compileStandardRichSharedProfileV5,compileStandardRichSharedProfileV4,type SharedRustProfile,type SharedProfileModule} from "../../breditor-collaboration/src/profile.js";
import {SharedRichEditor} from "../../breditor-collaboration/src/core.js";
import type {SharedRustOwner} from "../../breditor-collaboration/src/types.js";
import {sharedProtocolLanguage,sharedModelVersion,sharedJournalVersion,isSharedRichLanguage,sharedV4SliceVersions} from "../../breditor-collaboration/src/protocol.js";
import {checkCheckpoint} from "../../breditor-collaboration/src/persistence/session_database.js";
import {createRichSharedToolbarV4,createRichSharedToolbarV5} from "../../breditor-collaboration/src/rich_toolbar_v4.js";
import {checkSharedRichLanguage} from "../src/shared_language.js";

// Shared rich V5: V4's slices and conflict policies with the safeLinkV2 link policy, model 15 and journal 16.
const slices=Object.fromEntries(sharedV4SliceVersions.map(name=>[name,1]));
const v4={abiVersion:1,modelVersion:14,journalVersion:15,richLanguageVersion:4,blockLayoutVersion:1,...slices};
const v5={abiVersion:1,modelVersion:15,journalVersion:16,richLanguageVersion:5,blockLayoutVersion:1,linkPolicyVersion:2,...slices};
const config={format:"breditor/shared-rich-profile" as const,formatVersion:5 as const,schema:{name:"test/v5",version:1},extensions:[]};
function nativeProfile(binding:object){return {descriptor_json:()=>JSON.stringify({format:"breditor/shared-rich-profile-descriptor",formatVersion:1,...binding}),free:vi.fn()} as unknown as SharedRustProfile;}
const sliceMethods=["list_numbering_version","text_language_version","image_link_version","details_version","mention_version","table_caption_version","page_break_version","bookmark_version"];
function owner(binding:object=v5,language="5",link:string|null="2"){
 const raw:Record<string,unknown>={descriptor_json:()=>JSON.stringify({format:"breditor/shared-rich-owner",...binding}),observe:vi.fn(()=>({view_json:()=>JSON.stringify({format:"breditor/shared-rich-view",formatVersion:1,revision:"1"}),free:vi.fn()})),
  block_layout_version:()=>"1",block_layout_state_json:vi.fn(()=>"{}"),change_selection_layout:vi.fn(()=>true),rich_language_version:()=>language,free:vi.fn()};
 if(link!==null)raw["link_policy_version"]=()=>link;
 for(const name of sliceMethods)raw[name]=()=>"1";
 return raw;
}

describe("explicit shared rich language V5 boundary",()=>{
 it("binds language 5 only to the exact model 15/journal 16 tuple with safeLinkV2",()=>{
  expect(sharedProtocolLanguage(v5)).toBe(5);expect(sharedProtocolLanguage(v4)).toBe(4);
  expect([4,5].map(l=>sharedModelVersion(l as 4))).toEqual([14,15]);expect([4,5].map(l=>sharedJournalVersion(l as 4))).toEqual([15,16]);
  expect(isSharedRichLanguage(5)).toBe(true);expect(isSharedRichLanguage(6)).toBe(true);expect(isSharedRichLanguage(7)).toBe(false);
  for(const value of [{...v5,linkPolicyVersion:undefined},{...v5,linkPolicyVersion:1},{...v5,modelVersion:14},{...v5,journalVersion:15},{...v5,richLanguageVersion:4},{...v4,linkPolicyVersion:2},{...v5,mentionVersion:undefined}])
   expect(sharedProtocolLanguage(value)).toBeUndefined();
 });
 it("compiles only through the explicit V5 factories and refuses crossed descriptors",()=>{
  const plain=vi.fn(()=>nativeProfile(v5)),standard=vi.fn(()=>nativeProfile(v5));
  const wasm={SharedRichProfile:{from_configuration_json:vi.fn(),from_configuration_json_v5:plain,from_standard_configuration_json_v5:standard,from_standard_configuration_json_v4:vi.fn(()=>nativeProfile(v5))}} as unknown as SharedProfileModule;
  compileRichSharedProfileV5(wasm,config);compileStandardRichSharedProfileV5(wasm,config);
  expect(plain).toHaveBeenCalledWith(JSON.stringify(config));expect(standard).toHaveBeenCalledOnce();
  expect(()=>compileStandardRichSharedProfileV4(wasm,{...config,formatVersion:4})).toThrow("Unsupported shared profile");
  const crossed=nativeProfile(v4);
  expect(()=>compileRichSharedProfileV5({SharedRichProfile:{from_configuration_json:vi.fn(),from_configuration_json_v5:()=>crossed}} as unknown as SharedProfileModule,config)).toThrow("Unsupported shared profile");expect(crossed.free).toHaveBeenCalledOnce();
  expect(()=>compileRichSharedProfileV5({SharedRichProfile:{from_configuration_json:vi.fn()}} as unknown as SharedProfileModule,config)).toThrow("rich-language V5");
 });
 it("a V5 owner reports every V4 slice and link policy 2; a V4 owner keeps link policy 1",()=>{
  const core=new SharedRichEditor(owner() as unknown as SharedRustOwner);
  expect(core.richLanguageVersion()).toBe(5);expect(core.linkPolicyVersion()).toBe(2);expect(core.supportsRichLanguageV4()).toBe(true);expect(core.supportsBlockLayout()).toBe(true);
  expect(()=>createRichSharedToolbarV4(core,{} as never)).toThrow("Shared V4 controls require an explicitly selected V4 owner");
  core.dispose();
  // A native V5 owner without the link policy capability is refused like a missing slice.
  expect(()=>new SharedRichEditor(owner(v5,"5",null) as unknown as SharedRustOwner)).toThrow("frozen V4 slice");
  const old=new SharedRichEditor(owner(v4,"4",null) as unknown as SharedRustOwner);
  expect(old.richLanguageVersion()).toBe(4);expect(old.linkPolicyVersion()).toBe(1);
  expect(()=>createRichSharedToolbarV5(old,{} as never)).toThrow("Shared V5 controls require an explicitly selected V5 owner");
  old.dispose();
 });
 it("binds durable V5 journals to model 15/journal 16 and SDK openings accept exactly 1–5",()=>{
  const journal=JSON.stringify({format:"breditor/rich-replica-journal",version:16,document:"room",writer:"101"});
  expect(()=>checkCheckpoint(journal,"room","101",5)).not.toThrow();
  for(const language of [1,2,3,4] as const)expect(()=>checkCheckpoint(journal,"room","101",language)).toThrow("leased room/writer/model");
  const v4Journal=JSON.stringify({format:"breditor/rich-replica-journal",version:15,document:"room",writer:"101"});
  expect(()=>checkCheckpoint(v4Journal,"room","101",5)).toThrow("leased room/writer/model");
  const typing=JSON.stringify({format:"breditor/shared-typing-session",formatVersion:1,modelVersion:15,journalVersion:16,journal:{format:"breditor/rich-replica-typing-journal",version:1,document:"room",writer:"101"}});
  expect(()=>checkCheckpoint(typing,"room","101",5,"typing-v1")).not.toThrow();expect(()=>checkCheckpoint(typing,"room","101",4,"typing-v1")).toThrow();
  for(const value of [undefined,1,2,3,4,5])expect(()=>checkSharedRichLanguage(value)).not.toThrow();
  for(const value of [0,7,"5"])expect(()=>checkSharedRichLanguage(value)).toThrow("richLanguage 1, 2, 3, 4, 5 or 6");
 });
});
