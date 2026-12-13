import {describe,it,expect,vi} from "vitest";
import {compileRichSharedProfileV6,compileStandardRichSharedProfileV6,compileStandardRichSharedProfileV5,type SharedRustProfile,type SharedProfileModule} from "../../breditor-collaboration/src/profile.js";
import {SharedRichEditor} from "../../breditor-collaboration/src/core.js";
import type {SharedRustOwner} from "../../breditor-collaboration/src/types.js";
import {sharedProtocolLanguage,sharedModelVersion,sharedJournalVersion,sharedV4SliceVersions} from "../../breditor-collaboration/src/protocol.js";
import {checkCheckpoint} from "../../breditor-collaboration/src/persistence/session_database.js";
import {createRichSharedToolbarV5,createRichSharedToolbarV6} from "../../breditor-collaboration/src/rich_toolbar_v4.js";
import {checkSharedRichLanguage} from "../src/shared_language.js";

// Shared rich V6: V5 plus the V1 parity grammar slices, model 16 and journal 17.
const slices=Object.fromEntries(sharedV4SliceVersions.map(name=>[name,1]));
const v5={abiVersion:1,modelVersion:15,journalVersion:16,richLanguageVersion:5,blockLayoutVersion:1,linkPolicyVersion:2,...slices};
const v6={abiVersion:1,modelVersion:16,journalVersion:17,richLanguageVersion:6,blockLayoutVersion:1,linkPolicyVersion:2,listMarkerVersion:1,mentionKindVersion:1,documentTitleVersion:1,textDirectionVersion:1,tablePresentationVersion:1,imageLayoutVersion:1,layoutTablesVersion:1,tableOfContentsVersion:1,embedVersion:1,customBlockVersion:1,skipItemVersion:1,htmlCommentVersion:1,generalHtmlVersion:1,editableRangeVersion:1,inlineBookmarkVersion:1,...slices};
const config={format:"breditor/shared-rich-profile" as const,formatVersion:6 as const,schema:{name:"test/v6",version:1},extensions:[]};
function nativeProfile(binding:object){return {descriptor_json:()=>JSON.stringify({format:"breditor/shared-rich-profile-descriptor",formatVersion:1,...binding}),free:vi.fn()} as unknown as SharedRustProfile;}
const sliceMethods=["list_numbering_version","text_language_version","image_link_version","details_version","mention_version","table_caption_version","page_break_version","bookmark_version"];
function owner(binding:object=v6,language="6"){
 const raw:Record<string,unknown>={descriptor_json:()=>JSON.stringify({format:"breditor/shared-rich-owner",...binding}),observe:vi.fn(()=>({view_json:()=>JSON.stringify({format:"breditor/shared-rich-view",formatVersion:1,revision:"1",documentJson:"{}",selection:null,pendingFormatsJson:null,causalVersion:"v",selectionOutcome:{kind:"preserved"}}),free:vi.fn()})),
  block_layout_version:()=>"1",block_layout_state_json:vi.fn(()=>"{}"),change_selection_layout:vi.fn(()=>true),rich_language_version:()=>language,link_policy_version:()=>"2",free:vi.fn()};
 for(const name of sliceMethods)raw[name]=()=>"1";
 return raw;
}

describe("explicit shared rich language V6 boundary",()=>{
 it("binds language 6 only to the exact model 16/journal 17 tuple with its slice versions",()=>{
  expect(sharedProtocolLanguage(v6)).toBe(6);expect(sharedProtocolLanguage(v5)).toBe(5);
  expect([5,6].map(l=>sharedModelVersion(l as 5))).toEqual([15,16]);expect([5,6].map(l=>sharedJournalVersion(l as 5))).toEqual([16,17]);
  for(const value of [{...v6,listMarkerVersion:undefined},{...v6,listMarkerVersion:2},{...v6,linkPolicyVersion:undefined},{...v6,modelVersion:15},{...v6,journalVersion:16},{...v6,richLanguageVersion:5},{...v5,listMarkerVersion:1},{...v6,mentionKindVersion:undefined},{...v6,mentionKindVersion:2},{...v5,mentionKindVersion:1},{...v6,documentTitleVersion:undefined},{...v6,documentTitleVersion:2},{...v5,documentTitleVersion:1},{...v6,textDirectionVersion:undefined},{...v6,textDirectionVersion:2},{...v6,imageLayoutVersion:undefined},{...v6,imageLayoutVersion:2},{...v5,imageLayoutVersion:1},{...v5,textDirectionVersion:1,tablePresentationVersion:1,imageLayoutVersion:1,layoutTablesVersion:1,tablePresentationVersion:1,layoutTablesVersion:1},{...v6,tableOfContentsVersion:undefined},{...v6,tableOfContentsVersion:2},{...v6,embedVersion:undefined},{...v6,customBlockVersion:undefined},{...v6,customBlockVersion:2},{...v6,embedVersion:2},{...v6,customBlockVersion:undefined},{...v6,customBlockVersion:2},{...v5,embedVersion:1},{...v5,tableOfContentsVersion:1,embedVersion:1},{...v6,skipItemVersion:undefined},{...v5,skipItemVersion:1},{...v6,htmlCommentVersion:undefined},{...v6,htmlCommentVersion:2},{...v6,generalHtmlVersion:undefined},{...v6,generalHtmlVersion:2},{...v5,htmlCommentVersion:1,generalHtmlVersion:1},{...v6,editableRangeVersion:undefined},{...v5,editableRangeVersion:1},{...v6,inlineBookmarkVersion:undefined},{...v5,inlineBookmarkVersion:1}])
   expect(sharedProtocolLanguage(value)).toBeUndefined();
 });
 it("compiles only through the explicit V6 factories and refuses crossed descriptors",()=>{
  const plain=vi.fn(()=>nativeProfile(v6)),standard=vi.fn(()=>nativeProfile(v6));
  const wasm={SharedRichProfile:{from_configuration_json:vi.fn(),from_configuration_json_v6:plain,from_standard_configuration_json_v6:standard,from_standard_configuration_json_v5:vi.fn(()=>nativeProfile(v6))}} as unknown as SharedProfileModule;
  compileRichSharedProfileV6(wasm,config);compileStandardRichSharedProfileV6(wasm,config);
  expect(plain).toHaveBeenCalledWith(JSON.stringify(config));expect(standard).toHaveBeenCalledOnce();
  expect(()=>compileStandardRichSharedProfileV5(wasm,{...config,formatVersion:5})).toThrow("Unsupported shared profile");
  expect(()=>compileRichSharedProfileV6({SharedRichProfile:{from_configuration_json:vi.fn(),from_configuration_json_v6:()=>nativeProfile(v5)}} as unknown as SharedProfileModule,config)).toThrow("Unsupported shared profile");
  expect(()=>compileRichSharedProfileV6({SharedRichProfile:{from_configuration_json:vi.fn()}} as unknown as SharedProfileModule,config)).toThrow("rich-language V6");
 });
 it("a V6 owner reports every V4 slice and link policy 2; toolbars never cross languages",()=>{
  const core=new SharedRichEditor(owner() as unknown as SharedRustOwner);
  expect(core.richLanguageVersion()).toBe(6);expect(core.linkPolicyVersion()).toBe(2);expect(core.supportsRichLanguageV4()).toBe(true);
  expect(()=>createRichSharedToolbarV5(core,{} as never)).toThrow("Shared V5 controls require an explicitly selected V5 owner");
  core.dispose();
  const old=new SharedRichEditor(owner(v5,"5") as unknown as SharedRustOwner);
  expect(()=>createRichSharedToolbarV6(old,{} as never)).toThrow("Shared V6 controls require an explicitly selected V6 owner");
  old.dispose();
 });
 it("binds durable V6 journals to model 16/journal 17 and SDK openings accept exactly 1–6",()=>{
  const journal=JSON.stringify({format:"breditor/rich-replica-journal",version:17,document:"room",writer:"101"});
  expect(()=>checkCheckpoint(journal,"room","101",6)).not.toThrow();
  for(const language of [1,2,3,4,5] as const)expect(()=>checkCheckpoint(journal,"room","101",language)).toThrow("leased room/writer/model");
  const v5Journal=JSON.stringify({format:"breditor/rich-replica-journal",version:16,document:"room",writer:"101"});
  expect(()=>checkCheckpoint(v5Journal,"room","101",6)).toThrow("leased room/writer/model");
  for(const value of [undefined,1,2,3,4,5,6])expect(()=>checkSharedRichLanguage(value)).not.toThrow();
 });
});
