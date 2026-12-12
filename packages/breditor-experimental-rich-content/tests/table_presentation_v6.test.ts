// @vitest-environment jsdom
// Rich V6 table and cell presentation (docs/RICH_LANGUAGE_V6.md slice 4): closed tokens render as data
// attributes styled by one stylesheet (no inline style), the controls read native mixed state and emit
// closed intents, and the wrapper refuses anything but known tokens or null before Rust.
import {describe,expect,it} from "vitest";
import {render} from "../src/render.js";
import {presentationModel} from "../src/model.js";
import type {ActionContext} from "../src/actions.js";
import type {RichCoreEditor,RichView} from "../src/core.js";
import {encodeCellPresentationIntent,encodeTablePresentationIntent,parseTablePresentationState,presentationDeclarations,richTablePresentationStyles,tablePresentationToolbarControls,type RichTablePresentationState} from "../src/table_presentation.js";

const fingerprint=`sha256:${"ab".repeat(32)}`;
const el=(type:string,properties:Record<string,unknown>,children:unknown[]=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:Object.fromEntries(Object.entries(properties).map(([k,v])=>[`breditor/${k}`,v])),children});
const p=(id:string,text:string)=>el("paragraph",{"block-id":id},text?[{kind:"text",text,formats:[]}]:[]);
const columns=[{id:"a",width:120},{id:"b",width:120}];
const cell=(c:string,look:Record<string,number>={})=>el("table-cell",{"block-id":`cell-${c}`,"column-id":c,header:false,...look},[p(`p-${c}`,c)]);
const documentJson=(look:Record<string,number>)=>JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"breditor/rich-test",version:1},schemaFingerprint:fingerprint,
 root:el("document",{"document-id":"doc"},[el("table",{"block-id":"tbl","table-id":"t",columns,merges:[],"retracted-merges":[],...look},[el("table-row",{"block-id":"row","row-id":"r"},[cell("a",{"cell-vertical-align":3,"cell-fill":6,"cell-padding":1}),cell("b")]),p("cap","Legend")])])});
const cells=columns.map(c=>{const base={table:"t",row:"r",column:c.id};return {base,master:base,rowSpan:1,columnSpan:1,sources:[base]};});
const view=(look:Record<string,number>):RichView=>({format:"breditor/rich-view",formatVersion:1,revision:"1",documentJson:documentJson(look),readOnly:false,selection:null,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:100,grid:null,tables:[{id:"t",hidden:false,rows:["r"],columns,cells}]} as unknown as RichView);

describe("rich V6 table presentation rendering",()=>{
 it("renders closed data attributes and a top caption, never inline presentation",()=>{
  const surface=document.createElement("div");
  render(surface,presentationModel(view({"caption-side":1,"table-border":2,"table-background":3,"table-width":2}),"original"),{});
  const table=surface.querySelector("table")!,first=surface.querySelector("td[data-rich-cell]")!;
  expect([table.getAttribute("data-rich-table-border"),table.getAttribute("data-rich-table-background"),table.getAttribute("data-rich-table-width")]).toEqual(["light","orange","full"]);
  expect(table.hasAttribute("data-rich-table-caption-side")).toBe(false);
  expect(surface.querySelector("caption")!.style.captionSide).toBe("top");
  expect([first.getAttribute("data-rich-cell-valign"),first.getAttribute("data-rich-cell-fill"),first.getAttribute("data-rich-cell-padding")]).toEqual(["bottom","blue","compact"]);
  expect(surface.querySelectorAll("td")[1]!.getAttributeNames().some(name=>name.startsWith("data-rich-cell-v")||name.startsWith("data-rich-cell-f"))).toBe(false);
  expect(first.getAttribute("style")??"").not.toContain("background");
 });
 it("keeps the caption below by default and scopes the stylesheet with light and dark fills",()=>{
  const surface=document.createElement("div");
  render(surface,presentationModel(view({}),"original"),{});
  expect(surface.querySelector("caption")!.style.captionSide).toBe("bottom");
  expect(surface.querySelector("table")!.getAttributeNames().filter(name=>name.startsWith("data-rich-table-")&&name!=="data-rich-table")).toEqual([]);
  expect(richTablePresentationStyles).toContain("--breditor-cell-fill-blue:#dbe8fb");
  expect(richTablePresentationStyles).toContain("prefers-color-scheme:dark");
  expect(richTablePresentationStyles).toContain('[data-breditor-rich] [data-rich-cell-fill="blue"]');
 });
 it("exports the same declarations as the native exporter",()=>{
  expect(presentationDeclarations({"breditor/cell-vertical-align":2,"breditor/cell-fill":5,"breditor/cell-padding":3},true)).toEqual(["vertical-align:middle","background-color:#dcf0dc","padding:8px 12px"]);
  expect(presentationDeclarations({"breditor/cell-vertical-align":1,"breditor/cell-padding":2},true)).toEqual([]);
  expect(presentationDeclarations({"breditor/table-border":1,"breditor/table-width":2},false)).toEqual(["border:none","width:100%"]);
 });
});

describe("rich V6 table presentation intents and controls",()=>{
 it("snapshots only known keys with known tokens or null",()=>{
  expect(encodeCellPresentationIntent({fill:"red",padding:null})).toEqual({fill:"red",padding:null});
  expect(encodeTablePresentationIntent({captionSide:"top",width:"full"})).toEqual({captionSide:"top",width:"full"});
  for(const bad of [{fill:"pink"},{fill:1},{border:"light"},null,[]])expect(()=>encodeCellPresentationIntent(bad)).toThrow(TypeError);
  for(const bad of [{border:"heavy"},{fill:"red"},"x"])expect(()=>encodeTablePresentationIntent(bad)).toThrow(TypeError);
 });
 it("parses native state strictly",()=>{
  expect(parseTablePresentationState('{"cell":{"verticalAlign":"mixed","fill":null,"padding":"compact"},"table":null}')).toEqual({cell:{verticalAlign:"mixed",fill:null,padding:"compact"},table:null});
  expect(()=>parseTablePresentationState('{"cell":{"fill":"pink"},"table":null}')).toThrow(TypeError);
 });
 it("reads mixed state, emits one command per control, and Keep or no change emits nothing",()=>{
  let state:RichTablePresentationState={cell:{verticalAlign:"mixed",fill:"blue",padding:null},table:null};
  const core={supportsTablePresentation:()=>true,tablePresentationState:()=>state} as unknown as RichCoreEditor;
  const [cellControl,tableControl]=tablePresentationToolbarControls(core);
  const c={core} as unknown as ActionContext;
  expect(cellControl!.read()).toEqual({kind:"mixed",values:{verticalAlign:"",fill:"blue",padding:"default"}});
  expect(cellControl!.enabled()).toBe(true);expect(tableControl!.enabled()).toBe(false);
  expect(tableControl!.read()).toEqual({kind:"unavailable"});
  expect(cellControl!.command(c,undefined,{verticalAlign:"middle",fill:"",padding:"default"})).toEqual({kind:"setTableCellPresentation",data:{verticalAlign:"middle",padding:null}});
  expect(cellControl!.command(c,undefined,{})).toBeNull();
  state={cell:null,table:{captionSide:"top",border:null,background:null,width:"auto"}};
  expect(tableControl!.read()).toEqual({kind:"uniform",values:{captionSide:"top",border:"default",background:"default",width:"default"}});
  expect(tableControl!.command(c,undefined,{border:"strong"})).toEqual({kind:"setTablePresentation",data:{border:"strong"}});
  expect(()=>cellControl!.command({core:{}} as unknown as ActionContext,undefined,{fill:"red"})).toThrow("different Rust owner");
  expect(tablePresentationToolbarControls({supportsTablePresentation:()=>false} as unknown as RichCoreEditor)).toEqual([]);
 });
});
