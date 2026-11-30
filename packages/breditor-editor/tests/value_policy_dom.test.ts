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
 {kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"p"},children:[{kind:"text",text:"abc",formats:[family(1)]},{kind:"text",text:"def",formats:[highlight(0xffff00)]}]},
 {kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"q"},children:[{kind:"text",text:"xyz",formats:[]}]}]}});
const caret:RichSelection={kind:"text",anchor:{block:"p",offset:"1",affinity:"after"},focus:{block:"p",offset:"1",affinity:"after"}};
const range=(block:string,from:number,to:number):RichSelection=>({kind:"text",anchor:{block,offset:String(from),affinity:"after"},focus:{block,offset:String(to),affinity:"after"}});
function mount(selection:RichSelection=caret,caretFormats=[family(1)]){
 let revision=1;const commands:{kind:string;[key:string]:unknown}[]=[],notices:(readonly StandardInlineValueNotice[])[]=[];
 const view=()=>({format:"breditor/rich-view",formatVersion:1,revision:String(revision),documentJson:source,selection,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:100,grid:null,tables:[],richLanguageVersion:2} as RichView);
 const core={view,richLanguageVersion:()=>2,caretFormats:()=>caretFormats,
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
 it("admits clipboardJson carried by execute paste commands",()=>{
  const f=mount();
  const clipboardJson=JSON.stringify({kind:"text",runs:[{kind:"text",text:"x",formats:[highlight(0xffff00),size(1e9)]}]});
  for(const command of [{kind:"pasteInlineClipboard",data:{clipboardJson}},{kind:"pasteFlowAtText",data:{clipboardJson,allocation:{prefix:"a",replica:"1",counter:"0",lamport:"1"},right:"r"}}] as const){
   f.dom.execute(command as never);
   const sent=f.commands.at(-1) as {kind:string;data:{clipboardJson:string}};
   expect(sent.kind).toBe(command.kind);
   expect(JSON.parse(sent.data.clipboardJson).runs).toEqual([{kind:"text",text:"x",formats:[size(40)]}]);
  }
  expect(f.notices.at(-1)).toEqual([
   {code:"style-approximation",count:1,effect:"loss",kind:"text-size",value:1e9,admitted:40},
   {code:"unsupported-style",count:1,effect:"loss",kind:"background-color",value:0xffff00,admitted:null}]);
  f.dom.dispose();
 });
 it("exempts only values in the targeted range: painting an off-policy value elsewhere is refused",()=>{
  const paint=(formats:object[])=>({kind:"changeSelectionFormats",data:{changes:[{kind:"set",formatsJson:JSON.stringify(formats)}]}}) as never;
  // Re-applying the yellow already on p[3..6] to that same range carries it.
  const same=mount(range("p",3,6),[]);
  expect(same.dom.execute(paint([highlight(0xffff00)]))).toBe("content");same.dom.dispose();
  // Painting it onto q, where it does not occur, is admitted like a new value and refused.
  const other=mount(range("q",0,3),[]);
  expect(()=>other.dom.execute(paint([highlight(0xffff00)]))).toThrow(StandardInlineValueRejectedError);
  expect(other.commands.some(c=>c.kind==="changeSelectionFormats")).toBe(false);
  // Explicit targets count as the acted-on range too.
  expect(other.dom.execute({kind:"setInlineFormat",data:{change:{kind:"set",formatsJson:JSON.stringify([highlight(0xffff00)])},targets:[{block:"p",start:"3",end:"6"}]}} as never)).toBe("content");
  other.dom.dispose();
 });
 it("skips the guard for commands without standard values and fails closed past the depth bound",()=>{
  const f=mount();
  expect(f.dom.execute({kind:"insertPlainText",text:"x"})).toBe("content");
  // ~20 nested list drafts stay well inside the bound and are admitted.
  let draft:Record<string,unknown>={kind:"paragraph",block:"leaf",text:"t",formatsJson:JSON.stringify([size(11)])};
  for(let i=0;i<20;i++)draft={kind:"list",block:`l${i}`,items:[{block:`i${i}`,children:[draft]}]};
  f.dom.execute({kind:"insertBlocks",data:{blocks:[draft]}} as never);
  expect(JSON.stringify(f.commands.at(-1))).toContain(JSON.stringify(JSON.stringify([size(12)])).slice(1,-1));
  let deep:Record<string,unknown>={formatsJson:JSON.stringify([size(12)])};for(let i=0;i<600;i++)deep={child:deep};
  expect(()=>f.dom.execute({kind:"insertBlocks",data:deep} as never)).toThrow(/nests deeper/);
  f.dom.dispose();
 });
});

describe("RichDomEditor document-v1 valuePolicy",()=>{
 it("admits pasteDocumentClipboard fragments (the HTML source view applies through it)",()=>{
  let revision=1;const calls:unknown[][]=[],notices:(readonly StandardInlineValueNotice[])[]=[];
  const view=()=>({format:"breditor/rich-document-view",formatVersion:1,revision:String(revision),documentJson:source,selection:{kind:"document"},pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:100,grid:null,tables:[],richLanguageVersion:2} as unknown as RichView);
  const yes=()=>true;
  const core={view,richLanguageVersion:()=>2,selectionPolicy:()=>"document-v1",supportsDocumentSelection:yes,supportsDocumentClipboard:yes,supportsDocumentNavigation:yes,supportsGeneralRanges:yes,supportsGeneralCopy:yes,supportsGeneralInlinePaste:yes,supportsGeneralFlowPaste:yes,supportsGeneralParagraph:yes,
   selectDocument:vi.fn(),copyDocument:vi.fn(),replaceDocumentPlainText:vi.fn(),replaceDocumentTypingText:vi.fn(),collapseDocumentSelection:vi.fn(),
   pasteDocumentClipboard:vi.fn((json:string,prefix:string)=>{calls.push([json,prefix]);revision++;return "content";}),execute:vi.fn(()=>"content"),dispose:vi.fn()} as unknown as RichCoreEditor<"document-v1">;
  const host=document.createElement("div");document.body.append(host);
  const dom=new RichDomEditor<"document-v1">(host,{core,selectionEditing:"document-v1",rangeEditing:"general-v1",toolbar:[],valuePolicy:narrow,onValuePolicy:n=>notices.push(n)} as never);
  const fragment=JSON.stringify({kind:"flow",document:{root:{kind:"element",children:[{kind:"text",text:"red",formats:[{type:"breditor-inline/text-color",properties:{"breditor-inline/rgb24":0xff0000}},size(96)]}]}}});
  dom.pasteDocumentClipboard(fragment);
  expect(calls).toHaveLength(1);
  expect(JSON.parse(calls[0]![0] as string).document.root.children[0].formats).toEqual([{type:"breditor-inline/text-color",properties:{"breditor-inline/rgb24":0xd92d20}},size(40)]);
  expect(notices).toHaveLength(1);expect(notices[0]!.map(n=>n.kind)).toEqual(["text-color","text-size"]);
  dom.dispose();
 });
});

