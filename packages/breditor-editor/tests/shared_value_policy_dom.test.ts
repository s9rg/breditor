// @vitest-environment jsdom
// Host font/size/color policy at the SharedDomEditor boundary (docs/FONT_AND_COLOR_POLICY.md): API `execute`
// dispatches and native clipboard fragments. Synthetic DOM events over a recording raw shared owner; the policy
// is the shared Rust fixture's `narrow` policy (reject background palette, sizes 10-40 step 2 clamp,
// sans/serif/mono with unlisted -> default).
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {afterEach,describe,expect,it,vi} from "vitest";
import {SharedDomEditor} from "../../breditor-collaboration/src/controller.js";
import {SharedRichEditor} from "../../breditor-collaboration/src/core.js";
import type {SharedDispatch,SharedRustOwner} from "../../breditor-collaboration/src/types.js";
import type {RichSelection} from "../../breditor-experimental-rich-content/src/core.js";
import {createStandardInlineValuePolicyV1,StandardInlineValueRejectedError,type StandardInlineValueNotice} from "@breditor/experimental-rich-content";

const fixture=JSON.parse(readFileSync(join(process.cwd(),"../../crates/breditor-core/tests/fixtures/standard-inline-value-policy-v1.json"),"utf8"));
const narrow=createStandardInlineValuePolicyV1(fixture.policies.narrow);
const family=(value:number)=>({type:"breditor-inline/font-family",properties:{"breditor-inline/family":value}});
const size=(value:number)=>({type:"breditor-inline/text-size",properties:{"breditor-inline/pixels":value}});
const highlight=(value:number)=>({type:"breditor-inline/background-color",properties:{"breditor-inline/rgb24":value}});
const fingerprint=`sha256:${"ab".repeat(32)}`;
// p = "abc" (family 1, off-policy) + "def" (yellow highlight, refused by the policy); q = "xyz".
const documentJson=JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"test/shared-policy",version:1},schemaFingerprint:fingerprint,root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[
 {kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"p"},children:[{kind:"text",text:"abc",formats:[family(1)]},{kind:"text",text:"def",formats:[highlight(0xffff00)]}]},
 {kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"q"},children:[{kind:"text",text:"xyz",formats:[]}]}]}});
const point=(block:string,offset:number)=>({block,offset:String(offset),affinity:"after" as const});
const range=(block:string,from:number,to:number):RichSelection=>({kind:"text",anchor:point(block,from),focus:point(block,to)});

function mount(selection:RichSelection=range("p",1,1),caretFormats:object[]=[family(1)]){
 let revision=1;const dispatched:SharedDispatch[]=[],pasted:string[]=[],notices:(readonly StandardInlineValueNotice[])[]=[];
 const view=()=>({format:"breditor/shared-rich-view",formatVersion:1,revision:String(revision),documentJson,selection,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:100,grid:null,tables:[],richLanguageVersion:2});
 const raw={descriptor_json:()=>JSON.stringify({format:"breditor/shared-rich-owner",abiVersion:1,modelVersion:12,journalVersion:13,richLanguageVersion:2}),
  observe:()=>{const frozen=JSON.stringify(view());return {view_json:()=>frozen,free:()=>{}};},free:vi.fn(),
  set_selection:()=>true,caret_formats_json:()=>JSON.stringify(caretFormats),
  dispatch:vi.fn((_o:unknown,json:string)=>{dispatched.push(JSON.parse(json) as SharedDispatch);revision++;return true;}),
  paste_clipboard_namespace:vi.fn((_o:unknown,fragment:string)=>{pasted.push(fragment);revision++;return true;}),
 };
 const core=new SharedRichEditor(raw as unknown as SharedRustOwner);
 const host=document.createElement("div");document.body.append(host);
 const dom=new SharedDomEditor(host,{core,toolbar:[],valuePolicy:narrow,onValuePolicy:n=>notices.push(n)} as never);
 return {dom,dispatched,pasted,notices};
}
const setFormat=(block:string,offset:number,length:number,format:object,enabled=true)=>({kind:"set_format",data:{block,offset,length,format,enabled}});
afterEach(()=>{document.getSelection()?.removeAllRanges();document.body.replaceChildren();vi.restoreAllMocks();});

describe("SharedDomEditor valuePolicy",()=>{
 it("execute clamps a new size after it is applied and refuses a new rejected highlight without dispatching",()=>{
  const f=mount();
  f.dom.execute({commands:[setFormat("q",0,3,size(1e9))]} as never);
  expect(f.dispatched).toHaveLength(1);
  expect((f.dispatched[0]!.commands[0] as {data:{format:object}}).data.format).toEqual(size(40));
  expect(f.notices).toEqual([[{code:"style-approximation",count:1,effect:"loss",kind:"text-size",value:1e9,admitted:40}]]);
  expect(()=>f.dom.execute({commands:[setFormat("q",0,3,highlight(0xffff00))]} as never)).toThrow(StandardInlineValueRejectedError);
  expect(f.dispatched).toHaveLength(1);
  f.dom.dispose();
 });
 it("exempts only values the acted-on range already carries",()=>{
  const f=mount();
  // Re-applying the yellow already on p[3..6] to that same range carries it; painting it onto q is refused.
  f.dom.execute({commands:[setFormat("p",3,3,highlight(0xffff00))]} as never);
  expect(f.dispatched).toHaveLength(1);
  expect(()=>f.dom.execute({commands:[setFormat("q",0,3,highlight(0xffff00))]} as never)).toThrow(StandardInlineValueRejectedError);
  // Removal is never inspected.
  f.dom.execute({commands:[setFormat("q",0,3,highlight(0xffff00),false)]} as never);
  expect(f.dispatched).toHaveLength(2);
  // replace_text_range runs are scoped to its own anchor/focus.
  const runs=[{text:"x",formats:[highlight(0xffff00)]}];
  f.dom.execute({commands:[{kind:"replace_text_range",data:{anchor:point("p",3),focus:point("p",6),runs}}]} as never);
  expect(()=>f.dom.execute({commands:[{kind:"replace_text_range",data:{anchor:point("q",0),focus:point("q",3),runs}}]} as never)).toThrow(StandardInlineValueRejectedError);
  expect(f.dispatched).toHaveLength(3);
  f.dom.dispose();
 });
 it("admits positional text runs and pending formats",()=>{
  const f=mount();
  const node={kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"n"},children:[{kind:"text",text:"n",formats:[size(11),family(2)]}]};
  f.dom.execute({commands:[{kind:"insert_blocks",data:{parent:null,before:null,nodes:[node]}}]} as never);
  const sent=f.dispatched.at(-1)!.commands[0] as {data:{nodes:{children:{formats:object[]}[]}[]}};
  expect(sent.data.nodes[0]!.children[0]!.formats).toEqual([size(12),family(2)]);
  // Family 1 at the caret is carried; positional content never is (family 1 → default sans).
  const off={...node,children:[{kind:"text",text:"n",formats:[highlight(0xffff00)]}]};
  expect(()=>f.dom.execute({commands:[{kind:"insert_blocks",data:{parent:null,before:null,nodes:[off]}}]} as never)).toThrow(StandardInlineValueRejectedError);
  f.dom.execute({commands:[],pendingFormatsUpdate:{kind:"set",value:[family(1),size(9)]}} as never);
  expect(f.dispatched.at(-1)!.pendingFormatsUpdate).toEqual({kind:"set",value:[family(1),size(10)]});
  f.dom.dispose();
 });
 it("admits native clipboard fragments: rewrites adjusted values, drops rejected ones, reports after apply",()=>{
  const f=mount();
  const fragment=JSON.stringify({kind:"text",runs:[{kind:"text",text:"x",formats:[highlight(0xffff00),size(11)]},{kind:"text",text:"y",formats:[family(3)]}]});
  const data={types:["application/x-breditor-rich+json"],files:[],getData:(type:string)=>type==="application/x-breditor-rich+json"?fragment:""};
  const event=new Event("paste",{bubbles:true,cancelable:true});Object.defineProperty(event,"clipboardData",{value:data});
  f.dom.surface.dispatchEvent(event);
  expect(f.pasted).toHaveLength(1);
  expect(JSON.parse(f.pasted[0]!).runs).toEqual([{kind:"text",text:"x",formats:[size(12)]},{kind:"text",text:"y",formats:[family(3)]}]);
  expect(f.notices).toEqual([[
   {code:"style-approximation",count:1,effect:"loss",kind:"text-size",value:11,admitted:12},
   {code:"unsupported-style",count:1,effect:"loss",kind:"background-color",value:0xffff00,admitted:null}]]);
  f.dom.dispose();
 });
});
