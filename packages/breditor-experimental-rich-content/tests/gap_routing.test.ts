// @vitest-environment jsdom
import {describe,expect,it} from "vitest";
import {gapInputIntent,gapKeyPlan} from "../src/gap_routing.js";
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
 it("creates a paragraph for Enter and printable keys, and selects neighbours for Backspace and Delete",()=>{
  expect(gapKeyPlan(surface,atGap,key("Enter",{shiftKey:true}))).toEqual({intent:{kind:"insert",text:""},keepDefault:false});
  expect(gapKeyPlan(surface,atGap,key("é"))).toEqual({intent:{kind:"insert",text:"é"},keepDefault:false});
  expect(gapKeyPlan(surface,atGap,key("Backspace"))?.intent).toEqual({kind:"select",movement:"before"});
  expect(gapKeyPlan(surface,atGap,key("Delete"))?.intent).toEqual({kind:"select",movement:"after"});
  expect(gapKeyPlan(surface,atGap,key("z",{ctrlKey:true}))).toBeNull();
  expect(gapKeyPlan(surface,atGap,key("Tab"))).toBeNull();
 });
 it("lets an IME compose in a fresh empty paragraph",()=>{
  expect(gapKeyPlan(surface,atGap,key("Process",{keyCode:229}))).toEqual({intent:{kind:"insert",text:""},keepDefault:true});
  expect(gapKeyPlan(surface,atGap,key("Dead"))?.keepDefault).toBe(true);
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
