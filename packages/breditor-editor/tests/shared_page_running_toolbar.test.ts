// Rich V6 running header, footer and page fields (docs/RICH_LANGUAGE_V6.md slice 10) in the shared toolbar: the
// Header and footer control reads the root and publishes one native `setPageRunningContent`; it is absent without
// the capability.
import {describe,expect,it} from "vitest";
import {presentationModel} from "@breditor/experimental-rich-content/rendering";
import {sharedInlineControlsV4} from "../../breditor-collaboration/src/inline_v4.js";
import type {ActionContext} from "../../breditor-collaboration/src/actions.js";
import type {SharedRichEditor} from "../../breditor-collaboration/src/core.js";

const fingerprint=`sha256:${"ab".repeat(32)}`;
const el=(type:string,properties:Record<string,unknown>,children:unknown[]=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:Object.fromEntries(Object.entries(properties).map(([k,v])=>[`breditor/${k}`,v])),children});
const root=el("document",{"document-id":"doc","page-footer":"Page {page}"},[el("paragraph",{"block-id":"p"},[{kind:"text",text:"Text",formats:[]}])]);
const model=()=>presentationModel({format:"breditor/rich-view",formatVersion:1,revision:"1",documentJson:JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"breditor/rich-test",version:1},schemaFingerprint:fingerprint,root}),readOnly:false,selection:null,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:100,grid:null,tables:[]} as never,"original");
const owner=(supported:boolean)=>{
 const calls:unknown[]=[];
 const core={supportsInlineCommandsV4:()=>true,supportsTextLanguage:()=>false,richLanguageVersion:()=>6,supportsImageLinks:()=>true,linkPolicyVersion:()=>2,supportsPageRunning:()=>supported,setPageRunningContent:(intent:unknown,revision:string)=>{calls.push([intent,revision]);return true;}} as unknown as SharedRichEditor;
 return {core,calls};
};

describe("shared rich V6 Header and footer toolbar",()=>{
 it("reads the root and publishes one setPageRunningContent",()=>{
  const {core,calls}=owner(true),control=sharedInlineControlsV4(core).find(entry=>entry.id==="page-running")!;
  const context={core,model:model(),revision:"7"} as unknown as ActionContext;
  expect(control.read!(context)).toEqual({kind:"uniform",values:{header:"",footer:"Page {page}",firstPage:"same",firstHeader:"",firstFooter:""}});
  control.run(context,undefined,{header:"",footer:"Page {page}",firstPage:"same"});
  control.run(context,undefined,{header:"Report",footer:"Page {page}",firstPage:"different",firstHeader:"",firstFooter:""});
  expect(calls).toEqual([[{header:"Report",footer:"Page {page}",firstPageDifferent:true},"7"]]);
  expect(()=>control.run(context,undefined,{header:"{x}",firstPage:"same"})).toThrow(TypeError);
 });
 it("is absent without the native capability",()=>{
  expect(sharedInlineControlsV4(owner(false).core).some(entry=>entry.id==="page-running")).toBe(false);
 });
});
