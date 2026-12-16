// @vitest-environment jsdom
import {describe,expect,it,vi} from "vitest";
import {presentationModel} from "../../breditor-experimental-rich-content/src/model.js";
import type {RichSelection,RichView} from "../../breditor-experimental-rich-content/src/core.js";
import {sharedCrossReferenceToolbarControls} from "../../breditor-collaboration/src/cross_reference_controls.js";
import {headingCrossReferenceSharedProfileConfigurationV6,richSharedProfileConfigurationV6} from "../src/shared_profile.js";

const fingerprint=`sha256:${"ef".repeat(32)}`;
const run=(text:string,formats:unknown[]=[])=>({kind:"text",text,formats});
const block=(type:string,id:string,runs:unknown[],extra:Record<string,unknown>={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id,...extra},children:runs});
const xref=(heading:string,display:1|2,cached:string)=>run(cached,[{type:"breditor/cross-reference",properties:{"breditor/xref-cached":cached,"breditor/xref-display":display,"breditor/xref-target":`heading:${heading}`}}]);
function documentJson(children:unknown[]){
 const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children};
 return {format:"breditor/document",formatVersion:2,schema:{name:"breditor/rich-test",version:1},schemaFingerprint:fingerprint,root};
}
const point=(id:string,offset:number)=>({block:id,offset:String(offset),affinity:"after" as const});
const view=(children:unknown[],selection:RichSelection|null):RichView=>({format:"breditor/rich-view",formatVersion:1,revision:"1",documentJson:JSON.stringify(documentJson(children)),readOnly:false,selection,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:"100",tables:[]} as unknown as RichView);
const range=(id:string,start:number,end:number):Extract<RichSelection,{kind:"text"}>=>({kind:"text",anchor:point(id,start),focus:point(id,end)});
const fakeCore=(supported=true)=>({supportsCrossReferences:()=>supported,insertCrossReference:vi.fn(()=>true),setCrossReference:vi.fn(()=>true),updateCrossReferences:vi.fn(()=>true)});
function context(core:object,children:unknown[],selection:RichSelection|null){
 return {core,revision:"r1",model:presentationModel(view(children,selection),"original"),allocate:(kind:string)=>`${kind}-0`} as never;
}

describe("shared V6 cross-references",()=>{
 const headings=[block("heading","h1",[run("Intro")],{"breditor/level":1}),block("heading","h2",[run("Method")],{"breditor/level":1})];
 it("offers no controls without the opt-in owner",()=>{
  expect(sharedCrossReferenceToolbarControls(fakeCore(false) as never)).toEqual([]);
 });
 it("inserts, retargets and refreshes through the shared commands",()=>{
  const core=fakeCore();
  const [insert,update]=sharedCrossReferenceToolbarControls(core as never);
  expect(insert?.id).toBe("cross-reference");
  expect(update?.id).toBe("update-cross-references");
  const plain=[...headings,block("paragraph","p",[run("See X.")])];
  const caret=context(core,plain,range("p",4,5));
  expect(insert!.enabled(caret)).toBe(true);
  const reading=insert!.read!(caret) as {kind:string;options:{heading:{value:string;label:string}[]}};
  expect(reading.kind).toBe("unset");
  expect(reading.options.heading).toEqual([{value:"h1",label:"1. Intro"},{value:"h2",label:"2. Method"}]);
  insert!.run!(caret,undefined,{heading:"h2",display:"ordinal"});
  expect(core.insertCrossReference).toHaveBeenCalledWith(range("p",4,5),"h2","ordinal","r1");
  // Selecting one whole unit sets it instead of inserting another.
  const linked=[...headings,block("paragraph","p",[run("See "),xref("h1",1,"Intro"),run(".")])];
  const whole=context(core,linked,range("p",4,9));
  expect((insert!.read!(whole) as {kind:string;values:Record<string,string>})).toMatchObject({kind:"uniform",values:{heading:"h1",display:"text"}});
  insert!.run!(whole,undefined,{heading:"h2",display:"text"});
  expect(core.setCrossReference).toHaveBeenCalledWith(range("p",4,9),"h2","text","r1");
  // A heading never references itself; nothing stale disables the update.
  insert!.run!(context(core,linked,range("h1",0,0)),undefined,{heading:"h1",display:"text"});
  expect(core.insertCrossReference).toHaveBeenCalledTimes(1);
  expect(update!.enabled(whole)).toBe(false);
  const stale=[...headings,block("paragraph","p",[run("See "),xref("h1",1,"Old"),run(".")])];
  const read=context(core,stale,null);
  expect(update!.enabled(read)).toBe(true);
  update!.run!(read,undefined,{});
  expect(core.updateCrossReferences).toHaveBeenCalledWith("r1");
  // A control of another owner refuses to run.
  expect(()=>update!.run!(context(fakeCore(),stale,null),undefined,{})).toThrow(/different Rust owner/);
 });
 it("names a separate opt-in profile configuration",()=>{
  expect(headingCrossReferenceSharedProfileConfigurationV6).toEqual({...richSharedProfileConfigurationV6,crossReferences:"headings-v1"});
  expect(Object.isFrozen(headingCrossReferenceSharedProfileConfigurationV6)).toBe(true);
  expect("crossReferences" in richSharedProfileConfigurationV6).toBe(false);
 });
});
