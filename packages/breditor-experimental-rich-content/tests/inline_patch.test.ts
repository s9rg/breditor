// @vitest-environment jsdom
import {afterEach,describe,expect,it} from "vitest";
import {render,renderTextRun,type RenderOptions} from "../src/render.js";
import {presentationModel,type RichPresentationModel,type TextNode} from "../src/model.js";
import {PlainTextRender} from "../src/plain_text_render.js";
import {restoreNative} from "../src/selection.js";
import {createStandardRichInlinePresentationV1} from "../src/standard_inline_v1.js";
import type {FormatLiteral,RichView} from "../src/core.js";
import {staticInlineCatalogV4,staticMentionFormatV4} from "../../breditor-editor/src/static_document.js";

// A publication that changes one paragraph of a large document replaces only that paragraph's changed runs.
// Every patched surface must equal a full render of the same model.
const fingerprint=`sha256:${"ef".repeat(32)}`;
const strong:FormatLiteral={type:"breditor/strong",properties:{}},em:FormatLiteral={type:"breditor-inline/italic",properties:{}};
const link=(href:string):FormatLiteral=>({type:"breditor-inline/link",properties:{"breditor-inline/href":href,"breditor-inline/new-window":false}});
const ann:FormatLiteral={type:"breditor/mention",properties:{"breditor/mention-id":"u-1","breditor/mention-kind":"user","breditor/mention-label":"Ann"}};
type Run={kind:"text";text:string;formats:FormatLiteral[]};
const run=(text:string,formats:FormatLiteral[]=[]):Run=>({kind:"text",text,formats});
const paragraph=(block:string,children:unknown[],properties:Record<string,unknown>={})=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":block,...properties},children});
const filler=Array.from({length:300},(_,index)=>paragraph(`f${index}`,[run(`Filler paragraph ${index} `.repeat(12))]));
const catalog=JSON.stringify({format:"breditor/inline-format-catalog",formatVersion:1,schema:{name:"breditor/rich-test",version:1,fingerprint},formats:[...staticInlineCatalogV4,staticMentionFormatV4].sort((a,b)=>a.kind<b.kind?-1:1)});
const options:RenderOptions={inlinePresentation:createStandardRichInlinePresentationV1(catalog)};
const caret=(block:string,offset=0)=>({kind:"text",anchor:{block,offset:String(offset),affinity:"after"},focus:{block,offset:String(offset),affinity:"after"}});

function model(target:unknown,{revision="1",selection=caret("p")}:{revision?:string;selection?:unknown}={}):RichPresentationModel{
 const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children:[...filler.slice(0,150),target,...filler.slice(150)]};
 return presentationModel({format:"breditor/rich-view",formatVersion:1,revision,documentJson:JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"breditor/rich-test",version:1},schemaFingerprint:fingerprint,root}),readOnly:false,selection,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:"100",tables:[]} as unknown as RichView,"original");
}
const renderRun=(run:TextNode)=>renderTextRun(document,run,options,undefined,new Set());
function full(value:RichPresentationModel):string{
 const surface=document.createElement("div");render(surface,value,options);return surface.innerHTML;
}
function mounted(value:RichPresentationModel):{surface:HTMLElement;patch:PlainTextRender}{
 const surface=document.createElement("div");document.body.append(surface);render(surface,value,options);
 const patch=new PlainTextRender(surface);patch.observe(value,options);return {surface,patch};
}
afterEach(()=>{document.body.replaceChildren();document.getSelection()?.removeAllRanges();});

describe("one-paragraph inline patch",()=>{
 const runs=()=>Array.from({length:40},(_,index)=>run(`run ${index} `,index%3===1?[strong]:index%3===2?[em,link("https://example.com/")]:[]));
 const edits:[string,(runs:Run[])=>Run[]][]=[
  ["types into the first run",runs=>[run("x"+runs[0]!.text),...runs.slice(1)]],
  ["types into a styled run",runs=>runs.map((value,index)=>index===7?run(value.text+"y",value.formats):value)],
  ["pastes a new styled run in the middle",runs=>[...runs.slice(0,20),run("pasted",[strong]),...runs.slice(20)]],
  ["deletes runs",runs=>[...runs.slice(0,5),...runs.slice(9)]],
  ["changes one run's formats",runs=>runs.map((value,index)=>index===11?run(value.text,[em]):value)],
  ["replaces the last run",runs=>[...runs.slice(0,-1),run("end",[link("https://example.org/")])]],
  ["keeps a trailing line break",runs=>[...runs.slice(0,-1),run("last\n")]],
 ];
 for(const [name,edit] of edits)it(`${name} like a full render and keeps every other node`,()=>{
  const start=name==="keeps a trailing line break"?[...runs().slice(0,-1),run("before\n")]:runs();
  const before=model(paragraph("p",start)),after=model(paragraph("p",edit(start)),{revision:"2"});
  const {surface,patch}=mounted(before);
  const others=[...surface.children].filter(element=>element.getAttribute("data-rich-text")!=="p");
  const target=surface.querySelector('[data-rich-text="p"]')!,first=target.firstChild,last=target.lastChild;
  expect(patch.update(before,after,renderRun)).toBe(true);
  expect(surface.innerHTML).toBe(full(after));
  expect([...surface.children].filter(element=>element.getAttribute("data-rich-text")!=="p")).toEqual(others);
  expect(surface.querySelector('[data-rich-text="p"]')).toBe(target);
  if(name!=="types into the first run")expect(target.firstChild).toBe(first);
  if(!["replaces the last run","keeps a trailing line break"].includes(name))expect(target.lastChild).toBe(last);
  // The next publication patches from the recorded frame, and Undo returns to the first render.
  expect(patch.update(after,before,renderRun)).toBe(true);
  expect(surface.innerHTML).toBe(full(before));
 });
 it("updates a single plain run in place and its long-token attribute",()=>{
  const token="a".repeat(64*1024);
  const before=model(paragraph("p",[run(token)])),after=model(paragraph("p",[run("b"+token)]),{revision:"2"});
  const {surface,patch}=mounted(before);
  const text=surface.querySelector('[data-rich-text="p"]')!.firstChild;
  expect(patch.update(before,after,renderRun)).toBe(true);
  expect(surface.querySelector('[data-rich-text="p"]')!.firstChild).toBe(text);
  expect(surface.innerHTML).toBe(full(after));
  const spaced=model(paragraph("p",[run("b "+token)]),{revision:"3"});
  expect(patch.update(after,spaced,renderRun)).toBe(true);
  expect(surface.innerHTML).toBe(full(spaced));
 });
 it("turns writing suggestions off only while a paragraph holds at least 64 Ki UTF-16 units of text",()=>{
  const limit=64*1024,half=run("x ".repeat(limit/4)),rest=(units:number)=>run("y".repeat(units-half.text.length),[strong]);
  const below=model(paragraph("p",[half,rest(limit-1)])),at=model(paragraph("p",[half,rest(limit)]),{revision:"2"});
  const suggestions=(surface:HTMLElement)=>surface.querySelector('[data-rich-text="p"]')!.getAttribute("writingsuggestions");
  const {surface,patch}=mounted(below);
  expect(suggestions(surface)).toBeNull();
  expect(patch.update(below,at,renderRun)).toBe(true);
  expect(suggestions(surface)).toBe("false");
  expect(surface.innerHTML).toBe(full(at));
  expect(patch.update(at,below,renderRun)).toBe(true);
  expect(suggestions(surface)).toBeNull();
  expect(surface.innerHTML).toBe(full(below));
  // Only the large block opts out; the surface and every other block keep the browser default.
  expect(surface.querySelectorAll("[writingsuggestions]")).toHaveLength(0);
  const heading={kind:"element",type:"breditor/heading",entityId:null,properties:{"breditor/block-id":"p","breditor/level":2},children:[run("h".repeat(limit))]};
  const rendered=document.createElement("div");render(rendered,model(heading),options);
  expect([...rendered.querySelectorAll("[writingsuggestions]")].map(element=>[element.tagName,element.getAttribute("writingsuggestions")])).toEqual([["H2","false"]]);
 });
 it("leaves grouped literals, other blocks, outside DOM changes and structural edits to the full renderer",()=>{
  const plain=model(paragraph("p",[run("Hi "),run("there",[strong])]));
  const cases:[RichPresentationModel,RichPresentationModel,((surface:HTMLElement)=>void)?][]=[
   [plain,model(paragraph("p",[run("Hi "),run("@Ann",[ann])]),{revision:"2"})],
   [model(paragraph("p",[run("Hi "),run("@Ann",[ann]),run("!")])),model(paragraph("p",[run("Hi "),run("@Ann",[ann]),run("!?")]),{revision:"2"})],
   [plain,model(paragraph("p",[run("Hi "),run("there",[strong])],{"breditor/text-align":2}),{revision:"2"})],
   [plain,model(paragraph("p",[run("Hi "),run("there\n",[strong])]),{revision:"2"})],
   [plain,model(paragraph("p",[]),{revision:"2"})],
   [plain,model(paragraph("p",[run("Hi! "),run("there",[strong])]),{revision:"2",selection:caret("f0")})],
   [plain,model(paragraph("p",[run("Hi! "),run("there",[strong])]),{revision:"2"}),surface=>surface.querySelector('[data-rich-text="f3"]')!.append("x")],
   [plain,plain],
  ];
  for(const [before,after,touch] of cases){
   const {surface,patch}=mounted(before);touch?.(surface);
   const html=surface.innerHTML;
   expect(patch.update(before,after,renderRun)).toBe(false);
   expect(surface.innerHTML).toBe(html);
  }
 });
 it("patches after image asset resolution but not after another attribute change",()=>{
  const before=model(paragraph("p",[run("Hi "),run("there",[strong])])),after=model(paragraph("p",[run("Hi! "),run("there",[strong])]),{revision:"2"});
  for(const [touch,patched] of [
   [(figure:HTMLElement)=>{figure.dataset["assetState"]="ready";figure.querySelector("img")!.setAttribute("src","blob:resolved");},true],
   [(figure:HTMLElement)=>figure.querySelector("img")!.setAttribute("alt","changed"),false],
   [(figure:HTMLElement)=>figure.parentElement!.querySelector('[data-rich-text="f2"]')!.setAttribute("data-asset-state","ready"),false],
  ] as const){
   const surface=document.createElement("div");document.body.append(surface);render(surface,before,options);
   // A figure the image renderer resolves later: only its src and data-asset-state change.
   const figure=document.createElement("figure");figure.setAttribute("data-rich-image","");figure.append(document.createElement("img"));
   surface.querySelector('[data-rich-text="f1"]')!.after(figure);
   const patch=new PlainTextRender(surface);patch.observe(before,options);
   touch(figure);
   const html=surface.querySelector('[data-rich-text="p"]')!.outerHTML;
   expect(patch.update(before,after,renderRun)).toBe(patched);
   const expected=document.createElement("div");render(expected,after,options);
   expect(surface.querySelector('[data-rich-text="p"]')!.outerHTML).toBe(patched?expected.querySelector('[data-rich-text="p"]')!.outerHTML:html);
   surface.remove();
  }
 });
});

describe("selection restoration",()=>{
 it("keeps a native range that already has the model endpoints",()=>{
  const value=model(paragraph("p",[run("Hello "),run("world",[strong])]),{selection:{kind:"text",anchor:{block:"p",offset:"2",affinity:"after"},focus:{block:"p",offset:"8",affinity:"after"}}});
  const {surface}=mounted(value);
  restoreNative(surface,value.view.selection);
  const native=document.getSelection()!,range=native.getRangeAt(0);
  expect([native.anchorOffset,native.focusOffset,native.toString()]).toEqual([2,2,"llo wo"]);
  restoreNative(surface,value.view.selection);
  expect(native.getRangeAt(0)).toBe(range);
  restoreNative(surface,caret("p",1) as never);
  expect([native.isCollapsed,native.anchorOffset]).toEqual([true,1]);
 });
 it("finds a block whose id needs escaping in a selector",()=>{
  const block='q"\\]x';
  const value=model(paragraph(block,[run("Hello")]),{selection:caret(block,3)});
  const {surface}=mounted(value);
  restoreNative(surface,value.view.selection);
  const native=document.getSelection()!;
  expect([native.anchorNode?.parentElement?.getAttribute("data-rich-text")??native.anchorNode?.parentElement?.closest("[data-rich-text]")?.getAttribute("data-rich-text"),native.anchorOffset,native.isCollapsed]).toEqual([block,3,true]);
 });
});
