// Rich V6 layout and nested tables (docs/RICH_LANGUAGE_V6.md slice 5) in the shared toolbar: Insert table nests
// a table inside a table cell up to the bound for a layout-tables owner, and Toggle header is off on a layout table.
import {describe,expect,it} from "vitest";
import {presentationModel,type RichView} from "@breditor/experimental-rich-content/rendering";
import {defaultSharedToolbar} from "../../breditor-collaboration/src/toolbar.js";
import type {SharedIntentContext} from "../../breditor-collaboration/src/actions.js";

const fingerprint=`sha256:${"ab".repeat(32)}`;
const el=(type:string,properties:Record<string,unknown>,children:unknown[]=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:Object.fromEntries(Object.entries(properties).map(([k,v])=>[`breditor/${k}`,v])),children});
const p=(id:string,text:string)=>el("paragraph",{"block-id":id},[{kind:"text",text,formats:[]}]);
const columns=[{id:"a",width:120}];
const table=(id:string,extra:Record<string,unknown>,inner:unknown[]=[])=>el("table",{"block-id":`tbl-${id}`,"table-id":id,columns,merges:[],"retracted-merges":[],...extra},[el("table-row",{"block-id":`row-${id}`,"row-id":"r"},[el("table-cell",{"block-id":`cell-${id}`,"column-id":"a",header:false},[p(`p-${id}`,id),...inner])])]);
const geometry=(id:string)=>({id,hidden:false,rows:["r"],columns,cells:[{base:{table:id,row:"r",column:"a"},master:{table:id,row:"r",column:"a"},rowSpan:1,columnSpan:1,sources:[{table:id,row:"r",column:"a"}]}]});
const doc=(children:unknown[])=>el("document",{"document-id":"doc"},children);
const caret=(block:string)=>({kind:"text",anchor:{block,offset:"0",affinity:"after"},focus:{block,offset:"0",affinity:"after"}});
const model=(root:unknown,tables:string[],selection:unknown,grid:unknown=null)=>presentationModel({format:"breditor/rich-view",formatVersion:1,revision:"1",documentJson:JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"breditor/rich-test",version:1},schemaFingerprint:fingerprint,root}),readOnly:false,selection,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:100,grid,tables:tables.map(geometry)} as unknown as RichView,"original");
const control=(id:string)=>defaultSharedToolbar.find(entry=>entry.id===id)!;
const context=(layout:boolean,value:ReturnType<typeof model>)=>({core:{supportsLayoutTables:()=>layout},model:value} as unknown as SharedIntentContext);

describe("shared rich V6 layout and nested tables toolbar",()=>{
 it("inserts a table inside a cell up to the nesting bound only for a layout-tables owner",()=>{
  const root=doc([p("top","Top"),table("outer",{},[table("inner",{})])]),tables=["outer","inner"];
  const enabled=(block:string,layout=true)=>control("table").enabled(context(layout,model(root,tables,caret(block))));
  expect([enabled("top"),enabled("p-outer"),enabled("p-inner"),enabled("p-outer",false)]).toEqual([true,true,false,false]);
 });
 it("turns Toggle header off on a layout table",()=>{
  const grid={cells:[{table:"t",row:"r",column:"a"}]},selection={kind:"grid",anchor:grid.cells[0],focus:grid.cells[0]};
  const enabled=(extra:Record<string,unknown>)=>control("header").enabled(context(true,model(doc([table("t",extra)]),["t"],selection,grid)));
  expect([enabled({}),enabled({"table-role":2})]).toEqual([true,false]);
 });
});
