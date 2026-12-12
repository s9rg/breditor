import {describe,expect,it} from "vitest";
import {renderStaticDocument,StaticDocumentError} from "../src/static_document.js";
import {el,envelope,p,text,type Json} from "./static_document_fixture.js";

// Rich V6 table and cell presentation (docs/RICH_LANGUAGE_V6.md slice 4) in the static renderer: the live
// renderer's data attributes plus one `<style data-breditor-table-presentation>` in full documents.
const columns=[{id:"a",width:120},{id:"b",width:120}];
const cell=(c:string,look:Json={})=>el("table-cell",{"block-id":`c${c}`,"column-id":c,header:false,...look},[p(`p${c}`,[text(c)])]);
const table=(look:Json,cellLook:Json,caption=true)=>el("table",{"block-id":"t","table-id":"tt",columns,merges:[],"retracted-merges":[],...look},[el("table-row",{"block-id":"r","row-id":"rr"},[cell("a",cellLook),cell("b")]),...(caption?[p("cap",[text("Legend")])]:[])]);
const code=(run:()=>unknown):string=>{try{run();}catch(error){expect(error).toBeInstanceOf(StaticDocumentError);return (error as StaticDocumentError).code;}throw new Error("expected a StaticDocumentError");};

describe("static renderer: rich V6 table presentation",()=>{
 it("writes the live data attributes and a top caption; the full document carries the stylesheet",()=>{
  const out=renderStaticDocument(envelope([table({"caption-side":1,"table-border":4,"table-width":2},{"cell-vertical-align":2,"cell-fill":8})]),{blockIds:false});
  expect(out).toContain('data-rich-table-border="strong" data-rich-table-width="full"><caption data-rich-table-caption="tt" style="caption-side:top">');
  expect(out).toContain('data-rich-cell-valign="middle" data-rich-cell-fill="red"');
  expect(out).toContain("<style data-breditor-table-presentation");
  expect(out).toContain("--breditor-cell-fill-red:#fbdcdc");
  const fragment=renderStaticDocument(envelope([table({},{"cell-padding":3},false)]),{fragment:true,blockIds:false});
  expect(fragment).toContain('data-rich-cell-padding="relaxed"');expect(fragment).not.toContain("<style");
 });
 it("adds no stylesheet without presentation and refuses codes outside the closed tokens",()=>{
  expect(renderStaticDocument(envelope([table({},{})]),{blockIds:false})).not.toContain("data-breditor-table-presentation");
  expect(code(()=>renderStaticDocument(envelope([table({"table-border":5},{})])))).toBe("property");
  expect(code(()=>renderStaticDocument(envelope([table({},{"cell-fill":0})])))).toBe("property");
 });
});
