// @vitest-environment jsdom
import {describe,expect,it} from "vitest";
import {presentationModel} from "../src/model.js";
import {boundaryDelete,enter,type ActionContext} from "../src/actions.js";
import {codeExitFromBlankLine} from "../src/code_exit.js";
import type {RichCoreEditor,RichView} from "../src/core.js";

const fingerprint=`sha256:${"ab".repeat(32)}`;
const el=(type:string,properties:Record<string,unknown>,children:unknown[]=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:Object.fromEntries(Object.entries(properties).map(([k,v])=>[`breditor/${k}`,v])),children});
const p=(id:string,text="")=>el("paragraph",{"block-id":id},text?[{kind:"text",text,formats:[]}]:[]);
const code=(id:string,text="")=>el("code-block",{"block-id":id},text?[{kind:"text",text,formats:[]}]:[]);
const quote=(id:string,...children:unknown[])=>el("blockquote",{"block-id":id},children);
const json=(...children:unknown[])=>JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"breditor/rich-test",version:1},schemaFingerprint:fingerprint,root:el("document",{"document-id":"doc"},children)});
const caret=(block:string,offset=0)=>({kind:"text" as const,anchor:{block,offset:String(offset),affinity:"after" as const},focus:{block,offset:String(offset),affinity:"after" as const}});
function view(documentJson:string,selection:RichView["selection"]):RichView{
 return {format:"breditor/rich-view",formatVersion:1,revision:"1",documentJson,readOnly:false,selection,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:100,grid:null,tables:[]} as unknown as RichView;
}
const context=(documentJson:string,selection:RichView["selection"],blankLineExit=true):ActionContext=>{let n=0;return {model:presentationModel(view(documentJson,selection),"original"),allocate:kind=>`${kind}-${++n}`,stamp:()=>({replica:"1",counter:"0",lamport:"0"}),core:{supportsCodeExitFromBlankLine:()=>blankLineExit} as unknown as RichCoreEditor};};

describe("double-Enter code exit",()=>{
 it("recognises only a caret at the end of code whose last line is blank",()=>{
  expect(codeExitFromBlankLine("a\n",2)).toBe(true);
  expect(codeExitFromBlankLine("\n",1)).toBe(true);
  expect(codeExitFromBlankLine("a\n",1)).toBe(false);
  expect(codeExitFromBlankLine("a",1)).toBe(false);
  expect(codeExitFromBlankLine("",0)).toBe(false);
  expect(codeExitFromBlankLine("a\nb",3)).toBe(false);
 });
 it("maps the second Enter to the native blank-line exit and the first to a hard break",()=>{
  const blank=json(code("c","let x\n"),p("after","x"));
  expect(enter(context(blank,caret("c",6)))).toEqual({kind:"exitCodeBlock",data:{paragraph:"p-1",fromBlankLine:true}});
  expect(enter(context(json(code("c","let x")),caret("c",5)))).toEqual({kind:"insertHardBreak"});
  // Mid-block blank lines and older owners keep inserting LF.
  expect(enter(context(json(code("c","a\n\nb")),caret("c",2)))).toEqual({kind:"insertHardBreak"});
  expect(enter(context(blank,caret("c",6),false))).toEqual({kind:"insertHardBreak"});
 });
});

describe("Backspace at the start of a quote",()=>{
 it("lifts the first block out before the quote, keeping the rest quoted",()=>{
  const doc=json(p("intro","x"),quote("q",p("first","one"),p("second","two")));
  expect(boundaryDelete(context(doc,caret("first")),true)).toEqual({kind:"moveBlock",data:{block:"first",parent:null,before:"q"}});
 });
 it("lifts into the quote's own parent when quotes are nested",()=>{
  const doc=json(quote("outer",quote("inner",p("first","one"),p("second","two"))));
  expect(boundaryDelete(context(doc,caret("first")),true)).toEqual({kind:"moveBlock",data:{block:"first",parent:"outer",before:"inner"}});
 });
 it("unwraps a quote holding a single block",()=>{
  const doc=json(quote("q",p("only","one")));
  expect(boundaryDelete(context(doc,caret("only")),true)).toEqual({kind:"unwrapBlockquote",data:{wrapper:"q"}});
 });
 it("still joins later quote paragraphs and ignores Delete and mid-text carets",()=>{
  const doc=json(quote("q",p("first","one"),p("second","two")));
  expect(boundaryDelete(context(doc,caret("second")),true)).toEqual({kind:"joinTextBlocks",data:{left:"first",right:"second"}});
  expect(boundaryDelete(context(doc,caret("first",1)),true)).toBeNull();
  expect(boundaryDelete(context(doc,caret("second",3)),false)).toBeNull();
 });
});
