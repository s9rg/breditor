// @vitest-environment jsdom
// The live editor renders a table's leading header rows in <thead>, as static output does, so printing
// repeats them on every page; navigation that reads row order keeps working.
import {describe,expect,it} from "vitest";
import {render} from "../src/render.js";
import {presentationModel} from "../src/model.js";
import {captionArrowCommands} from "../src/table_caption_navigation.js";
import {atomArrowPlan} from "../src/atom_arrow_navigation.js";
import type {RichView} from "../src/core.js";

const fingerprint=`sha256:${"ef".repeat(32)}`;
const el=(type:string,properties:Record<string,unknown>,children:unknown[]=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:Object.fromEntries(Object.entries(properties).map(([k,v])=>[`breditor/${k}`,v])),children});
const p=(id:string,text:string)=>el("paragraph",{"block-id":id},text?[{kind:"text",text,formats:[]}]:[]);
const columns=[{id:"a",width:120},{id:"b",width:120}];
const caret=(block:string,offset:number):RichView["selection"]=>({kind:"text",anchor:{block,offset:String(offset),affinity:"after"},focus:{block,offset:String(offset),affinity:"after"}});
function renderTable(rows:readonly string[],headers:readonly string[],caption=false,selection:RichView["selection"]=null){
 const row=(r:string)=>el("table-row",{"block-id":`row-${r}`,"row-id":r},columns.map(c=>el("table-cell",{"block-id":`cell-${r}-${c.id}`,"column-id":c.id,header:headers.includes(r)},[p(`p-${r}-${c.id}`,`${r}${c.id}`)])));
 const table=el("table",{"block-id":"tbl","table-id":"t",columns,merges:[],"retracted-merges":[]},[...rows.map(row),...(caption?[p("cap","Legend")]:[])]);
 const documentJson=JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"breditor/rich-test",version:1},schemaFingerprint:fingerprint,root:el("document",{"document-id":"doc"},[p("p","Before"),table,p("q","After")])});
 const cells=rows.flatMap(r=>columns.map(c=>{const base={table:"t",row:r,column:c.id};return {base,master:base,rowSpan:1,columnSpan:1,sources:[base]};}));
 const view={format:"breditor/rich-view",formatVersion:1,revision:"1",documentJson,readOnly:false,selection,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:100,grid:null,tables:[{id:"t",hidden:false,rows,columns,cells}]} as unknown as RichView;
 const surface=document.createElement("div");surface.contentEditable="true";document.body.replaceChildren(surface);const model=presentationModel(view,"original");render(surface,model,{});
 return {surface,model};
}
const surfaceFor=(rows:readonly string[],headers:readonly string[])=>renderTable(rows,headers).surface;
const texts=(section:Element|null|undefined)=>[...(section?.querySelectorAll("[data-rich-text]")??[])].map(e=>(e as HTMLElement).dataset["richText"]);

describe("live table header rows",()=>{
 it("puts the leading header rows in <thead> and the rest in <tbody>",()=>{
  const table=surfaceFor(["r1","r2","r3"],["r1","r2"]).querySelector("table")!;
  expect(table.tHead?.rows.length).toBe(2);expect(texts(table.tHead)).toEqual(["p-r1-a","p-r1-b","p-r2-a","p-r2-b"]);
  expect(table.tBodies[0]?.rows.length).toBe(1);expect([...table.rows].map(r=>r.cells[0]?.tagName)).toEqual(["TH","TH","TD"]);
 });
 it("keeps tables without a leading header row and all-header tables' last row in <tbody>",()=>{
  expect(surfaceFor(["r1","r2"],["r2"]).querySelector("thead")).toBeNull();
  expect(surfaceFor(["r1","r2"],[]).querySelector("thead")).toBeNull();
  const all=surfaceFor(["r1","r2"],["r1","r2"]).querySelector("table")!;
  expect(all.tHead?.rows.length).toBe(1);expect(all.tBodies[0]?.rows.length).toBe(1);
  expect(surfaceFor(["r1"],["r1"]).querySelector("thead")).toBeNull();
 });
 it("navigates by the table's true row order with a <thead>",()=>{
  const caretIn=(block:string)=>{const r=renderTable(["r1","r2"],["r1"],true,caret(block,block.endsWith("b")?3:0));expect(r.surface.querySelector("thead")).not.toBeNull();return r;};
  // ArrowDown from the last (body) row of a captioned table reaches the caption; the header row is not last.
  const last=caretIn("p-r2-b");expect(captionArrowCommands(last.surface,last.model,"ArrowDown")).toEqual([expect.objectContaining({kind:"setSelection"})]);
  const header=caretIn("p-r1-b");expect(captionArrowCommands(header.surface,header.model,"ArrowDown")).toBeNull();
  // Leaving the last row downwards (no caption) goes beyond the table; the header row stays inside.
  const plain=renderTable(["r1","r2"],["r1"],false,caret("p-r2-a",0));
  expect(atomArrowPlan(plain.surface,plain.model,"ArrowDown")?.commands[0]).toEqual({kind:"setSelection",selection:{kind:"node",block:"tbl"}});
  const top=renderTable(["r1","r2"],["r1"],false,caret("p-r1-a",0));
  expect(atomArrowPlan(top.surface,top.model,"ArrowUp")?.commands[0]).toEqual({kind:"setSelection",selection:{kind:"node",block:"tbl"}});
  expect(atomArrowPlan(top.surface,top.model,"ArrowDown")).toBeNull();
 });
});
