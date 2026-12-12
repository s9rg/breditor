// @vitest-environment jsdom
// Rich V6 layout and nested tables (docs/RICH_LANGUAGE_V6.md slice 5): a layout table renders
// role="presentation" with editor-only dashed guides and no announced scroll region, a nested table renders
// inside its cell, the role control reads native state and emits one closed intent, and Insert table is
// disabled where a table would nest a third level.
import {describe,expect,it} from "vitest";
import {render} from "../src/render.js";
import {presentationModel} from "../src/model.js";
import {defaultToolbar,type ActionContext} from "../src/actions.js";
import type {RichCoreEditor,RichView} from "../src/core.js";
import {encodeTableRoleIntent,parseTableRoleState,richLayoutTableStyles,tableRoleToolbarControls,type RichTableRole} from "../src/layout_table.js";

const fingerprint=`sha256:${"ab".repeat(32)}`;
const el=(type:string,properties:Record<string,unknown>,children:unknown[]=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:Object.fromEntries(Object.entries(properties).map(([k,v])=>[`breditor/${k}`,v])),children});
const p=(id:string,text:string)=>el("paragraph",{"block-id":id},text?[{kind:"text",text,formats:[]}]:[]);
const columns=[{id:"a",width:120}];
const table=(id:string,extra:Record<string,unknown>,inner:unknown[]=[])=>el("table",{"block-id":`tbl-${id}`,"table-id":id,columns,merges:[],"retracted-merges":[],...extra},[el("table-row",{"block-id":`row-${id}`,"row-id":"r"},[el("table-cell",{"block-id":`cell-${id}`,"column-id":"a",header:false},[p(`p-${id}`,id),...inner])])]);
const geometry=(id:string)=>({id,hidden:false,rows:["r"],columns,cells:[{base:{table:id,row:"r",column:"a"},master:{table:id,row:"r",column:"a"},rowSpan:1,columnSpan:1,sources:[{table:id,row:"r",column:"a"}]}]});
const view=(root:unknown,tables:string[],selection:unknown=null):RichView=>({format:"breditor/rich-view",formatVersion:1,revision:"1",documentJson:JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"breditor/rich-test",version:1},schemaFingerprint:fingerprint,root}),readOnly:false,selection,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:100,grid:null,tables:tables.map(geometry)} as unknown as RichView);
const doc=(children:unknown[])=>el("document",{"document-id":"doc"},children);
const caret=(block:string)=>({kind:"text",anchor:{block,offset:"0",affinity:"after"},focus:{block,offset:"0",affinity:"after"}});

describe("rich V6 layout and nested table rendering",()=>{
 it("marks a layout table presentational and leaves a data table alone",()=>{
  const surface=document.createElement("div");
  render(surface,presentationModel(view(doc([table("l",{"table-role":2}),table("d",{})]),["l","d"]),"original"),{scrollableTables:true});
  const [layout,data]=[...surface.querySelectorAll("table")];
  expect([layout!.getAttribute("role"),layout!.dataset["richTableRole"]]).toEqual(["presentation","layout"]);
  expect([data!.hasAttribute("role"),data!.hasAttribute("data-rich-table-role")]).toEqual([false,false]);
  const regions=[...surface.querySelectorAll("[data-rich-table-scroll]")];
  expect(regions.map(region=>region.getAttribute("role"))).toEqual([null,"region"]);
  expect(richLayoutTableStyles).toContain("table[data-rich-table-role=layout]");
 });
 it("renders a nested table inside its outer cell",()=>{
  const surface=document.createElement("div");
  render(surface,presentationModel(view(doc([table("outer",{},[table("inner",{})])]),["outer","inner"]),"original"),{});
  const inner=surface.querySelector('table[data-rich-table="inner"]')!;
  expect(inner.parentElement!.closest("td")!.closest("table")!.dataset["richTable"]).toBe("outer");
  expect(inner.querySelector("td")!.dataset["richCell"]).toContain("inner");
 });
});

describe("rich V6 table role intent and control",()=>{
 it("snapshots only the closed role and parses native state strictly",()=>{
  expect(encodeTableRoleIntent({role:"layout"})).toEqual({role:"layout"});
  for(const bad of [{role:"grid"},{role:2},{},{role:"data",x:1},null,[]])expect(()=>encodeTableRoleIntent(bad)).toThrow(TypeError);
  expect([parseTableRoleState(""),parseTableRoleState("data"),parseTableRoleState("layout")]).toEqual([null,"data","layout"]);
  expect(()=>parseTableRoleState("grid")).toThrow(TypeError);
 });
 it("reads the native role and emits one setTableRole",()=>{
  let role:RichTableRole|null="data";
  const core={supportsLayoutTables:()=>true,tableRoleState:()=>role} as unknown as RichCoreEditor;
  const [control]=tableRoleToolbarControls(core),c={core} as unknown as ActionContext;
  expect(control!.read()).toEqual({kind:"uniform",values:{role:"data"}});
  expect(control!.command(c,undefined,{role:"layout"})).toEqual({kind:"setTableRole",data:{role:"layout"}});
  expect(control!.command(c,undefined,{})).toBeNull();
  role=null;
  expect([control!.enabled(),control!.read()]).toEqual([false,{kind:"unavailable"}]);
  expect(()=>control!.command({core:{}} as unknown as ActionContext,undefined,{role:"data"})).toThrow("different Rust owner");
  expect(tableRoleToolbarControls({supportsLayoutTables:()=>false} as unknown as RichCoreEditor)).toEqual([]);
 });
 it("disables Insert table where a table would nest a third level",()=>{
  const insert=defaultToolbar.find(action=>action.id==="table")!;
  const enabled=(selection:unknown,layout=true)=>insert.enabled({core:{supportsLayoutTables:()=>layout},model:presentationModel(view(doc([p("top","Top"),table("outer",{},[table("inner",{})])]),["outer","inner"],selection),"original")} as unknown as ActionContext);
  expect(enabled(caret("top"))).toBe(true);
  expect(enabled(caret("p-outer"))).toBe(true);
  expect(enabled(caret("p-inner"))).toBe(false);
  expect(enabled({kind:"node",block:"tbl-outer"})).toBe(false);
  // Without layout tables, a table never nests.
  expect(enabled(caret("p-outer"),false)).toBe(false);
 });
 it("lets a nested table's caption insert after its table, inside the outer cell",()=>{
  const insert=defaultToolbar.find(action=>action.id==="table")!;
  const captioned={...table("inner",{}),children:[...table("inner",{}).children,p("cap","Caption")]};
  const model=presentationModel(view(doc([table("outer",{},[captioned])]),["outer","inner"],caret("cap")),"original");
  expect(insert.enabled({core:{supportsLayoutTables:()=>true},model} as unknown as ActionContext)).toBe(true);
 });
 it("disables Header cells on a layout table",()=>{
  const header=defaultToolbar.find(action=>action.id==="header")!;
  const grid={kind:"grid",anchor:{table:"outer",row:"r",column:"a"},focus:{table:"outer",row:"r",column:"a"}};
  const enabled=(role:RichTableRole|null)=>header.enabled({core:{supportsLayoutTables:()=>true,tableRoleState:()=>role},model:presentationModel(view(doc([table("outer",{})]),["outer"],grid),"original")} as unknown as ActionContext);
  expect([enabled("data"),enabled("layout")]).toEqual([true,false]);
 });
});
