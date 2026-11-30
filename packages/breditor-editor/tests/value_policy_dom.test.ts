// Host font/size/color policy at the RichDomEditor boundary (docs/FONT_AND_COLOR_POLICY.md): API execute,
// internal actions over existing off-policy text, and native clipboard fragments. Synthetic DOM events over a
// recording stub core; the policy is the shared Rust fixture's `narrow` policy (reject background palette,
// sizes 10-40 step 2 clamp, sans/serif/mono with unlisted -> default).
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {afterEach,describe,expect,it,vi} from "vitest";
import {RichDomEditor} from "../../breditor-experimental-rich-content/src/controller.js";
import type {RichCoreEditor,RichView,RichSelection} from "../../breditor-experimental-rich-content/src/core.js";
import {createStandardInlineValuePolicyV1,StandardInlineValueError,StandardInlineValueRejectedError,type StandardInlineValueNotice} from "../../breditor-experimental-rich-content/src/standard_inline_value_policy.js";

const fixture=JSON.parse(readFileSync(join(process.cwd(),"../../crates/breditor-core/tests/fixtures/standard-inline-value-policy-v1.json"),"utf8"));
const narrow=createStandardInlineValuePolicyV1(fixture.policies.narrow);
const family=(value:number)=>({type:"breditor-inline/font-family",properties:{"breditor-inline/family":value}});
const size=(value:number)=>({type:"breditor-inline/text-size",properties:{"breditor-inline/pixels":value}});
const highlight=(value:number)=>({type:"breditor-inline/background-color",properties:{"breditor-inline/rgb24":value}});
// Existing text uses family 1 (system), which the narrow policy does not list.
const source=JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"test/dom",version:1},schemaFingerprint:"native fixture",root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/block-id":"root"},children:[
 {kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"p"},children:[{kind:"text",text:"abc",formats:[family(1)]}]}]}});
const caret:RichSelection={kind:"text",anchor:{block:"p",offset:"1",affinity:"after"},focus:{block:"p",offset:"1",affinity:"after"}};
function mount(){
 let revision=1;const commands:{kind:string;[key:string]:unknown}[]=[],notices:(readonly StandardInlineValueNotice[])[]=[];
 const view=()=>({format:"breditor/rich-view",formatVersion:1,revision:String(revision),documentJson:source,selection:caret,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:100,grid:null,tables:[],richLanguageVersion:2} as RichView);
 const core={view,richLanguageVersion:()=>2,caretFormats:()=>[family(1)],
  execute:vi.fn((command:{kind:string})=>{commands.push(JSON.parse(JSON.stringify(command)));if(command.kind==="setSelection")return "selection";revision++;return "content";}),dispose:vi.fn()} as unknown as RichCoreEditor;
 const host=document.createElement("div");document.body.append(host);
 const dom=new RichDomEditor(host,{core,toolbar:[],valuePolicy:narrow,onValuePolicy:n=>notices.push(n)});
 return {dom,commands,notices};
}
afterEach(()=>{document.getSelection()?.removeAllRanges();document.body.replaceChildren();vi.restoreAllMocks();});

describe("RichDomEditor valuePolicy",()=>{
 it("Ctrl+B at a caret inside existing off-policy text keeps the carried family and does not throw",()=>{
  const f=mount();
  const event=new KeyboardEvent("keydown",{key:"b",ctrlKey:true,bubbles:true,cancelable:true});
  f.dom.surface.dispatchEvent(event);
  const pending=f.commands.find(c=>c.kind==="setPendingFormats");
  expect(pending?.["formats"]).toEqual([{type:"breditor/strong",properties:{}},family(1)].sort((a,b)=>a.type<b.type?-1:1));
  expect(f.notices).toEqual([]);f.dom.dispose();
 });
 it("API execute clamps a new size after it is applied and refuses a new rejected highlight",()=>{
  const f=mount();
  expect(f.dom.execute({kind:"changeSelectionFormats",data:{changes:[{kind:"set",formatsJson:JSON.stringify([size(1e9)])}]}})).toBe("content");
  const applied=f.commands.find(c=>c.kind==="changeSelectionFormats") as {data:{changes:{formatsJson:string}[]}};
  expect(JSON.parse(applied.data.changes[0]!.formatsJson)).toEqual([size(40)]);
  expect(f.notices).toEqual([[{code:"style-approximation",count:1,effect:"loss",kind:"text-size",value:1e9,admitted:40}]]);
  const before=f.commands.length;
  let error:unknown;try{f.dom.execute({kind:"setPendingFormats",formats:[family(1),highlight(0xffff00)]});}catch(e){error=e;}
  expect(error).toBeInstanceOf(StandardInlineValueRejectedError);expect(error).toBeInstanceOf(StandardInlineValueError);
  expect((error as StandardInlineValueRejectedError).kind).toBe("background-color");
  expect(f.commands.length).toBe(before);
  // An existing value (family 1 is in the document) is carried, not admitted; a new family is adjusted.
  f.dom.execute({kind:"setPendingFormats",formats:[family(1)]});
  expect(f.commands.at(-1)).toEqual({kind:"setPendingFormats",formats:[family(1)]});
  f.dom.dispose();
 });
 it("admits native clipboard fragments: rewrites adjusted values, drops rejected ones, reports after apply",()=>{
  const f=mount();
  const fragment=JSON.stringify({kind:"text",runs:[{kind:"text",text:"x",formats:[highlight(0xffff00),size(11)]},{kind:"text",text:"y",formats:[family(3)]}]});
  const data={types:["application/x-breditor-rich+json"],files:[],getData:(type:string)=>type==="application/x-breditor-rich+json"?fragment:""};
  const event=new Event("paste",{bubbles:true,cancelable:true});Object.defineProperty(event,"clipboardData",{value:data});
  f.dom.surface.dispatchEvent(event);
  const paste=f.commands.find(c=>c.kind==="pasteInlineClipboard") as {data:{clipboardJson:string}}|undefined;
  expect(paste).toBeDefined();
  expect(JSON.parse(paste!.data.clipboardJson).runs).toEqual([{kind:"text",text:"x",formats:[size(12)]},{kind:"text",text:"y",formats:[family(3)]}]);
  expect(f.notices).toEqual([[
   {code:"style-approximation",count:1,effect:"loss",kind:"text-size",value:11,admitted:12},
   {code:"unsupported-style",count:1,effect:"loss",kind:"background-color",value:0xffff00,admitted:null}]]);
  f.dom.dispose();
 });
});
