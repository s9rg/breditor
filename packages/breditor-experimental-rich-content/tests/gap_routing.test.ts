// @vitest-environment jsdom
import {describe,expect,it} from "vitest";
import {gapInputIntent,gapKeyPlan,gapPlainTextBlocks} from "../src/gap_routing.js";
import {gapInputAttribute,readNative,restoreNative} from "../src/selection.js";
import {id,type ElementNode,type RichPresentationModel} from "../src/model.js";

const image:ElementNode={kind:"element",type:"breditor/image",properties:{"breditor/block-id":"i"},children:[]};
const para:ElementNode={kind:"element",type:"breditor/paragraph",properties:{"breditor/block-id":"p"},children:[]};
function model(selection:unknown):RichPresentationModel{
 const root:ElementNode={kind:"element",type:"breditor/document",properties:{},children:[image,para]};
 return {root,nodes:new Map([[id(image),image],[id(para),para]]),parents:new Map([[id(image),root],[id(para),root]]),textBlocks:[],view:{selection,tables:[]} as unknown as RichPresentationModel["view"],schema:{name:"t",version:4,fingerprint:"f"}};
}
const atGap=model({kind:"gap",parent:{kind:"document"},before:"i"});
const onAtom=model({kind:"node",block:"i"});
const inText=model({kind:"text",anchor:{block:"p",offset:"0",affinity:"after"},focus:{block:"p",offset:"0",affinity:"after"}});
const key=(k:string,extra:Partial<KeyboardEvent>={})=>({key:k,shiftKey:false,altKey:false,ctrlKey:false,metaKey:false,keyCode:0,...extra});
const surface=document.createElement("div");document.body.append(surface);

describe("gap key routing",()=>{
 it("moves through gap stops from an atom or a gap with the arrow keys",()=>{
  expect(gapKeyPlan(surface,onAtom,key("ArrowDown"))?.intent).toEqual({kind:"navigate",movement:"after"});
  expect(gapKeyPlan(surface,atGap,key("ArrowLeft"))?.intent).toEqual({kind:"navigate",movement:"before"});
  surface.dir="rtl";
  expect(gapKeyPlan(surface,atGap,key("ArrowLeft"))?.intent).toEqual({kind:"navigate",movement:"after"});
  surface.dir="";
  expect(gapKeyPlan(surface,atGap,key("ArrowDown",{shiftKey:true}))).toBeNull();
 });
 it("leaves text carets and atom typing to the existing routes",()=>{
  expect(gapKeyPlan(surface,inText,key("ArrowDown"))).toBeNull();
  expect(gapKeyPlan(surface,onAtom,key("x"))).toBeNull();
  expect(gapKeyPlan(surface,onAtom,key("Enter"))).toBeNull();
 });
 it("uses the vertical arrow route for paging keys on atoms and gaps",()=>{
  for(const selection of [onAtom,atGap]){
   for(const [page,arrow] of [["Home","ArrowUp"],["PageUp","ArrowUp"],["End","ArrowDown"],["PageDown","ArrowDown"]] as const){
    expect(gapKeyPlan(surface,selection,key(page))).toEqual(gapKeyPlan(surface,selection,key(arrow)));
   }
  }
  expect(gapKeyPlan(surface,inText,key("Home"))).toBeNull();
  expect(gapKeyPlan(surface,onAtom,key("PageUp",{altKey:true}))).toBeNull();
 });
 it("creates a paragraph for Enter and printable keys, and selects neighbours for Backspace and Delete",()=>{
  expect(gapKeyPlan(surface,atGap,key("Enter",{shiftKey:true}))).toEqual({intent:{kind:"insert",text:""},keepDefault:false});
  expect(gapKeyPlan(surface,atGap,key("é"))).toEqual({intent:{kind:"insert",text:"é"},keepDefault:false});
  expect(gapKeyPlan(surface,atGap,key("Backspace"))?.intent).toEqual({kind:"select",movement:"before"});
  expect(gapKeyPlan(surface,atGap,key("Delete"))?.intent).toEqual({kind:"select",movement:"after"});
  expect(gapKeyPlan(surface,atGap,key("z",{ctrlKey:true}))).toBeNull();
  expect(gapKeyPlan(surface,atGap,key("Tab"))).toBeNull();
 });
 it("leaves IME, dictation and dead keys to the browser (they compose in the provisional input)",()=>{
  expect(gapKeyPlan(surface,atGap,key("Process",{keyCode:229}))).toBeNull();
  expect(gapKeyPlan(surface,atGap,key("Dead"))).toBeNull();
 });
});

describe("gap input routing",()=>{
 it("maps input that still reaches a gap",()=>{
  expect(gapInputIntent(atGap,"insertText","🙂")).toEqual({kind:"insert",text:"🙂"});
  expect(gapInputIntent(atGap,"insertReplacementText","a\nb")).toEqual({kind:"insert",text:"a b"});
  expect(gapInputIntent(atGap,"insertFromPaste","a")).toBeNull();
  expect(gapInputIntent(atGap,"insertParagraph",null)).toEqual({kind:"insert",text:""});
  expect(gapInputIntent(atGap,"deleteContentForward",null)).toEqual({kind:"select",movement:"after"});
  expect(gapInputIntent(atGap,"deleteWordBackward",null)).toEqual({kind:"select",movement:"before"});
  expect(gapInputIntent(onAtom,"insertText","x")).toBeNull();
  expect(gapInputIntent(atGap,"formatBold",null)).toBeNull();
 });
});

describe("paste and composition at a gap",()=>{
 it("turns plain text into one paragraph per line at the gap, with the caret at the end of the last",()=>{
  let n=0;const gap={kind:"gap" as const,parent:{kind:"document" as const},before:"i"};
  const planned=gapPlainTextBlocks(gap,"one\r\ntwo\nthree",()=>`p${n++}`);
  expect(planned.insert).toEqual({kind:"insertBlocks",data:{position:{parent:{kind:"document"},before:"i"},blocks:[
   {kind:"paragraph",block:"p0",text:"one",formatsJson:"[]"},{kind:"paragraph",block:"p1",text:"two",formatsJson:"[]"},{kind:"paragraph",block:"p2",text:"three",formatsJson:"[]"}]}});
  expect(planned.caret).toEqual({kind:"setSelection",selection:{kind:"text",anchor:{block:"p2",offset:"5",affinity:"after"},focus:{block:"p2",offset:"5",affinity:"after"}}});
 });
 it("puts the native caret in a provisional input at the gap, which readNative never reports and a text selection removes",()=>{
  const host=document.createElement("div");document.body.append(host);host.contentEditable="true";
  const figure=document.createElement("figure");figure.dataset["richBlock"]="i";
  const paragraph=document.createElement("p");paragraph.dataset["richBlock"]="p";paragraph.dataset["richText"]="p";paragraph.textContent="x";
  host.append(figure,paragraph);
  restoreNative(host,{kind:"gap",parent:{kind:"document"},before:"i"},atGap);
  const input=host.querySelector(`[${gapInputAttribute}]`)!;
  expect(input.nextElementSibling).toBe(figure);
  expect(document.getSelection()!.anchorNode).toBe(input);
  expect(readNative(host,atGap)).toBeNull();
  // The gap at the end of the flow (no `before`) sits after the last block.
  const end=model({kind:"gap",parent:{kind:"document"},before:null});
  restoreNative(host,{kind:"gap",parent:{kind:"document"},before:null},end);
  expect(host.querySelectorAll(`[${gapInputAttribute}]`)).toHaveLength(1);
  expect(host.lastElementChild?.hasAttribute(gapInputAttribute)).toBe(true);
  const caret={block:"p",offset:"1",affinity:"after" as const};
  restoreNative(host,{kind:"text",anchor:caret,focus:caret},inText);
  expect(host.querySelector(`[${gapInputAttribute}]`)).toBeNull();
  host.remove();
 });
});
