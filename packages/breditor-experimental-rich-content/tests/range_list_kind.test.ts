import {describe,expect,it} from "vitest";
import {presentationModel} from "../src/model.js";
import {crossParentListSteps} from "../src/range_list_kind.js";

const el=(type:string,id:string,children:unknown[]=[],extra:Record<string,unknown>={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id,...extra},children});
const p=(id:string,text=id)=>el("paragraph",id,[{kind:"text",text,formats:[]}]);
const item=(id:string,...children:unknown[])=>el("list-item",id,children);
function model(children:unknown[],anchor:string,focus:string){
 const documentJson=JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"t",version:4},schemaFingerprint:"f",root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children}});
 const point=(block:string)=>({block,offset:"0",affinity:"after" as const});
 return presentationModel({format:"breditor/rich-view",formatVersion:1,revision:"1",documentJson,selection:{kind:"text",anchor:point(anchor),focus:point(focus)},pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:100,grid:null,tables:[]} as never,"original");
}

describe("cross-parent list conversion plan",()=>{
 it("wraps runs of prose outside lists and converts the lists the range touches",()=>{
  const doc=[p("a"),p("b"),el("ordered-list","numbers",[item("i1",p("x")),item("i2",p("y"))]),p("c"),el("blockquote","q",[p("d")])];
  expect(crossParentListSteps(model(doc,"a","d"),false)).toEqual([
   {kind:"wrap",first:"a",last:"b",items:2},{kind:"setKind",list:"numbers"},{kind:"wrap",first:"c",last:"c",items:1},{kind:"wrap",first:"d",last:"d",items:1}]);
  // Backward ranges plan the same steps; a list that already has the kind is left alone.
  expect(crossParentListSteps(model(doc,"d","a"),true)).toEqual([
   {kind:"wrap",first:"a",last:"b",items:2},{kind:"wrap",first:"c",last:"c",items:1},{kind:"wrap",first:"d",last:"d",items:1}]);
 });
 it("is not a cross-parent conversion inside one parent, and refuses non-prose blocks whole",()=>{
  expect(crossParentListSteps(model([p("a"),p("b")],"a","b"),false)).toBeNull();
  expect(crossParentListSteps(model([p("a"),el("code-block","code",[{kind:"text",text:"x",formats:[]}]),el("blockquote","q",[p("d")])],"a","d"),false)).toBeNull();
  expect(crossParentListSteps(model([p("a"),el("task-list","t",[el("task-item","ti",[p("h")],{"breditor/checked":false})])],"a","h"),false)).toBeNull();
 });
 it("does not join prose separated by a non-prose sibling into one run",()=>{
  const doc=[p("a"),el("horizontal-rule","rule"),p("b"),el("blockquote","q",[p("c")])];
  expect(crossParentListSteps(model(doc,"a","c"),false)).toEqual([
   {kind:"wrap",first:"a",last:"a",items:1},{kind:"wrap",first:"b",last:"b",items:1},{kind:"wrap",first:"c",last:"c",items:1}]);
 });
});
