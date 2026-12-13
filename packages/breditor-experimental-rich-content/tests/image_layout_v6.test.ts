// @vitest-environment jsdom
// Rich V6 image layout (docs/RICH_LANGUAGE_V6.md slice 6): a wrapped or inline image renders its
// layout attribute (block writes none), the styles float by logical edge and fall back to block below the
// narrow breakpoint, the intent is strict and the toolbar control emits one closed setImageLayout.
import {describe,expect,it} from "vitest";
import {render} from "../src/render.js";
import {presentationModel} from "../src/model.js";
import type {ActionContext} from "../src/actions.js";
import type {RichCoreEditor,RichView} from "../src/core.js";
import {encodeImageLayoutIntent,imageLayoutToolbarControls,richImageLayoutStyles,richImageLayoutStylesFor} from "../src/image_layout.js";

const fingerprint=`sha256:${"ab".repeat(32)}`;
const el=(type:string,properties:Record<string,unknown>,children:unknown[]=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:Object.fromEntries(Object.entries(properties).map(([k,v])=>[`breditor/${k}`,v])),children});
const p=(id:string,text:string)=>el("paragraph",{"block-id":id},text?[{kind:"text",text,formats:[]}]:[]);
const image=(id:string,layout?:number)=>el("image",{"block-id":`fig-${id}`,"image-id":id,"asset-id":"asset","asset-generation":"g","decorative":false,"alt-text":id,...(layout?{"image-layout":layout}:{})},[p(`cap-${id}`,"Caption")]);
const view=(root:unknown,selection:unknown=null):RichView=>({format:"breditor/rich-view",formatVersion:1,revision:"1",documentJson:JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"breditor/rich-test",version:1},schemaFingerprint:fingerprint,root}),readOnly:false,selection,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:100,grid:null,tables:[]} as unknown as RichView);
const doc=(children:unknown[])=>el("document",{"document-id":"doc"},children);
const model=(selection:unknown=null)=>presentationModel(view(doc([image("s",2),image("e",3),image("i",4),image("b"),p("after","Text")]),selection),"original");

describe("rich V6 image layout rendering",()=>{
 it("marks wrapped and inline figures and leaves a block image unmarked",()=>{
  const surface=document.createElement("div");
  render(surface,model(),{});
  expect([...surface.querySelectorAll("figure")].map(figure=>figure.getAttribute("data-rich-image-layout"))).toEqual(["wrap-start","wrap-end","inline",null]);
 });
 it("floats by logical edge and falls back to block below the breakpoint",()=>{
  expect(richImageLayoutStyles).toContain('[data-breditor-rich] figure[data-rich-image-layout="wrap-start"]{float:inline-start;');
  expect(richImageLayoutStyles).toContain('figure[data-rich-image-layout="wrap-end"]{float:inline-end;');
  expect(richImageLayoutStyles).toContain("@media (max-width:479.98px){");
  expect(richImageLayoutStylesFor(720)).toContain("@media (max-width:719.98px){");
  expect(richImageLayoutStylesFor(0)).not.toContain("@media");
  for(const bad of [-1,1.5,10001,Number.NaN])expect(()=>richImageLayoutStylesFor(bad)).toThrow(RangeError);
 });
});

describe("rich V6 image layout intent and control",()=>{
 it("snapshots only the image and the closed layout",()=>{
  expect(encodeImageLayoutIntent({image:"i",layout:"wrap-end"})).toEqual({image:"i",layout:"wrap-end"});
  for(const bad of [{image:"i",layout:"float"},{image:"i"},{image:1,layout:"inline"},{image:"i",layout:"inline",x:1},null,[]])expect(()=>encodeImageLayoutIntent(bad)).toThrow(TypeError);
 });
 it("reads the selected image's layout and emits one setImageLayout",()=>{
  const core={supportsImageLayout:()=>true} as unknown as RichCoreEditor;
  const [control]=imageLayoutToolbarControls(core);
  const context=(selection:unknown)=>({core,model:model(selection)}) as unknown as ActionContext;
  const selected=context({kind:"node",block:"fig-s"});
  expect(control!.read(selected)).toEqual({kind:"uniform",values:{layout:"wrap-start"}});
  expect(control!.command(selected,undefined,{layout:"inline"})).toEqual({kind:"setImageLayout",data:{image:"s",layout:"inline"}});
  // The current layout is an exact no-op.
  expect(control!.command(selected,undefined,{layout:"wrap-start"})).toBeNull();
  // A caret in the caption selects its image.
  expect(control!.read(context({kind:"text",anchor:{block:"cap-b",offset:"0",affinity:"after"},focus:{block:"cap-b",offset:"0",affinity:"after"}}))).toEqual({kind:"uniform",values:{layout:"block"}});
  const prose=context({kind:"text",anchor:{block:"after",offset:"0",affinity:"after"},focus:{block:"after",offset:"0",affinity:"after"}});
  expect([control!.enabled(prose),control!.read(prose)]).toEqual([false,{kind:"unavailable"}]);
  expect(()=>control!.command({...selected,core:{}} as unknown as ActionContext,undefined,{layout:"block"})).toThrow("different Rust owner");
  expect(imageLayoutToolbarControls({supportsImageLayout:()=>false} as unknown as RichCoreEditor)).toEqual([]);
 });
});
