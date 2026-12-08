// @vitest-environment jsdom
import {describe,expect,it} from "vitest";
import {render} from "../src/render.js";
import {isTitle,presentationModel,textTargets} from "../src/model.js";
import {boundaryDelete,enter} from "../src/actions.js";
import type {RichSelection,RichView} from "../src/core.js";
import {renderStaticDocument} from "../../breditor-editor/src/static_document.js";

const fingerprint=`sha256:${"ef".repeat(32)}`;
const run=(text:string)=>({kind:"text",text,formats:[]});
const block=(type:string,id:string,text:string,extra:Record<string,unknown>={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id,...extra},children:text?[run(text)]:[]});
function documentJson(children:unknown[]){
 const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children};
 return {format:"breditor/document",formatVersion:2,schema:{name:"breditor/rich-test",version:1},schemaFingerprint:fingerprint,root};
}
const point=(block:string,offset:number)=>({block,offset:String(offset),affinity:"after" as const});
const view=(children:unknown[],selection:RichSelection|null=null):RichView=>({format:"breditor/rich-view",formatVersion:1,revision:"1",documentJson:JSON.stringify(documentJson(children)),readOnly:false,selection,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:"100",tables:[]} as unknown as RichView);
const titled=[block("document-title","t","Plan"),block("paragraph","p","Body")];
const context=(children:unknown[],selection:RichSelection)=>{let next=0;return {model:presentationModel(view(children,selection),"original"),allocate:(kind:string)=>`${kind}-${next++}`,stamp:()=>({replica:"1",counter:"0",lamport:"1"})};};
const caret=(id:string,offset:number):RichSelection=>({kind:"text",anchor:point(id,offset),focus:point(id,offset)});

describe("rich V6 document title (mirrors Rust document_title.rs)",()=>{
 it("is a text block of the model but never a format target",()=>{
  const model=presentationModel(view(titled,{kind:"text",anchor:point("t",0),focus:point("p",4)}),"original");
  expect(model.textBlocks.map(node=>node.type)).toEqual(["breditor/document-title","breditor/paragraph"]);
  expect(isTitle(model.textBlocks[0]!)).toBe(true);
  expect(textTargets(model)).toEqual([{block:"p",start:"0",end:"4"}]);
 });
 it("renders a marked level-1 heading with a localized placeholder while empty",()=>{
  const surface=document.createElement("div");
  render(surface,presentationModel(view([block("document-title","t",""),block("paragraph","p","")]),"original"),{});
  const title=surface.querySelector("h1[data-document-title]")!;
  expect(title.getAttribute("data-rich-text")).toBe("t");
  expect(title.getAttribute("data-document-title-placeholder")).toBe("Title");
  expect(title.hasAttribute("data-document-title-empty")).toBe(true);
  render(surface,presentationModel(view(titled),"original"),{});
  const filled=surface.querySelector("h1[data-document-title]")!;
  expect([filled.textContent,filled.hasAttribute("data-document-title-empty")]).toEqual(["Plan",false]);
 });
 it("Enter in the title moves to the body; title boundaries never merge",()=>{
  expect(enter(context(titled,caret("t",2)))).toEqual({kind:"enterDocumentBody",data:{paragraph:"p-0"}});
  expect(enter(context(titled,{kind:"text",anchor:point("t",1),focus:point("t",3)}))).toMatchObject({kind:"enterDocumentBody"});
  // Delete at the title end and Backspace at its start leave the caret where it is.
  expect(boundaryDelete(context(titled,caret("t",4)),false)).toEqual({kind:"setSelection",selection:{kind:"text",anchor:point("t",4),focus:point("t",4)}});
  expect(boundaryDelete(context(titled,caret("t",0)),true)).toEqual({kind:"setSelection",selection:{kind:"text",anchor:point("t",0),focus:point("t",0)}});
  // Backspace at the first body block's start moves to the title end instead of joining.
  const end={block:"t",offset:"4",affinity:"before"};
  expect(boundaryDelete(context(titled,caret("p",0)),true)).toEqual({kind:"setSelection",selection:{kind:"text",anchor:end,focus:end}});
 });
 it("renders the static title and refuses a misplaced or formatted one",()=>{
  expect(renderStaticDocument(documentJson(titled),{fragment:true})).toMatch(/<h1 [^>]*data-breditor-document-title="">Plan<\/h1>/u);
  for(const children of [
   [block("paragraph","p","Body"),block("document-title","t","Late")],
   [block("document-title","t","Only")],
   [block("document-title","t","a\nb"),block("paragraph","p","")],
   [block("document-title","t","x".repeat(1025)),block("paragraph","p","")],
   [{...block("document-title","t",""),children:[{kind:"text",text:"B",formats:[{type:"breditor/strong",properties:{}}]}]},block("paragraph","p","")],
  ])expect(()=>renderStaticDocument(documentJson(children),{fragment:true})).toThrow();
 });
});
