// Rich V6 image layout (docs/RICH_LANGUAGE_V6.md slice 6) in the shared toolbar: the Image layout control reads the
// selected image's layout and publishes one native `setImageLayout`; it is absent without the capability.
import {describe,expect,it} from "vitest";
import {presentationModel} from "@breditor/experimental-rich-content/rendering";
import {sharedInlineControlsV4} from "../../breditor-collaboration/src/inline_v4.js";
import type {ActionContext} from "../../breditor-collaboration/src/actions.js";
import type {SharedRichEditor} from "../../breditor-collaboration/src/core.js";

const fingerprint=`sha256:${"ab".repeat(32)}`;
const el=(type:string,properties:Record<string,unknown>,children:unknown[]=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:Object.fromEntries(Object.entries(properties).map(([k,v])=>[`breditor/${k}`,v])),children});
const image=el("image",{"block-id":"fig","image-id":"img","asset-id":"a","asset-generation":"g","decorative":false,"alt-text":"Chart","image-layout":3});
const root=el("document",{"document-id":"doc"},[el("paragraph",{"block-id":"p"},[{kind:"text",text:"Text",formats:[]}]),image]);
const model=(selection:unknown)=>presentationModel({format:"breditor/rich-view",formatVersion:1,revision:"1",documentJson:JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"breditor/rich-test",version:1},schemaFingerprint:fingerprint,root}),readOnly:false,selection,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:100,grid:null,tables:[]} as never,"original");
const owner=(layout:boolean)=>{
 const calls:unknown[]=[];
 const core={supportsInlineCommandsV4:()=>true,supportsTextLanguage:()=>false,richLanguageVersion:()=>6,supportsImageLinks:()=>true,linkPolicyVersion:()=>2,supportsImageLayout:()=>layout,setImageLayout:(intent:unknown,revision:string)=>{calls.push([intent,revision]);return true;}} as unknown as SharedRichEditor;
 return {core,calls};
};

describe("shared rich V6 image layout toolbar",()=>{
 it("reads the selected image and publishes one setImageLayout",()=>{
  const {core,calls}=owner(true),control=sharedInlineControlsV4(core).find(entry=>entry.id==="image-layout")!;
  const selected={core,model:model({kind:"node",block:"fig"}),revision:"7"} as unknown as ActionContext;
  expect(control.read!(selected)).toEqual({kind:"uniform",values:{layout:"wrap-end"}});
  control.run(selected,undefined,{layout:"wrap-start"});
  control.run(selected,undefined,{layout:"wrap-end"});
  expect(calls).toEqual([[{image:"img",layout:"wrap-start"},"7"]]);
  const prose={core,model:model({kind:"text",anchor:{block:"p",offset:"0",affinity:"after"},focus:{block:"p",offset:"0",affinity:"after"}}),revision:"7"} as unknown as ActionContext;
  expect(control.enabled!(prose)).toBe(false);
 });
 it("is absent without the native capability",()=>{
  expect(sharedInlineControlsV4(owner(false).core).some(entry=>entry.id==="image-layout")).toBe(false);
 });
});
