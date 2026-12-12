import {describe,expect,it} from "vitest";
import {renderStaticDocument,StaticDocumentError} from "../src/static_document.js";
import {el,envelope,p,text,type Json} from "./static_document_fixture.js";

// Rich V6 layout and nested tables (docs/RICH_LANGUAGE_V6.md slice 5) in the static renderer: a layout table
// renders role="presentation" and has no header cells, and a table nests inside one table's cell, no deeper.
const columns=[{id:"a",width:120}];
const table=(id:string,look:Json={},inner:Json[]=[],header=false)=>el("table",{"block-id":`t-${id}`,"table-id":id,columns,merges:[],"retracted-merges":[],...look},[el("table-row",{"block-id":`r-${id}`,"row-id":"r"},[el("table-cell",{"block-id":`c-${id}`,"column-id":"a",header},[p(`p-${id}`,[text(id)]),...inner])])]);
const code=(run:()=>unknown):string=>{try{run();}catch(error){expect(error).toBeInstanceOf(StaticDocumentError);return (error as StaticDocumentError).code;}throw new Error("expected a StaticDocumentError");};

describe("static renderer: rich V6 layout and nested tables",()=>{
 it("marks a layout table presentational and refuses a header cell or an unknown role",()=>{
  expect(renderStaticDocument(envelope([table("l",{"table-role":2})]),{fragment:true,blockIds:false})).toContain('<table data-rich-table="l" role="presentation">');
  expect(renderStaticDocument(envelope([table("d",{"table-role":1})]),{fragment:true,blockIds:false})).not.toContain("role=");
  expect(code(()=>renderStaticDocument(envelope([table("l",{"table-role":2},[],true)])))).toBe("grammar");
  expect(code(()=>renderStaticDocument(envelope([table("l",{"table-role":3})])))).toBe("property");
 });
 it("renders a table inside a cell and refuses a third level",()=>{
  const out=renderStaticDocument(envelope([table("outer",{},[table("inner")])]),{fragment:true,blockIds:false});
  const inner=out.indexOf('<table data-rich-table="inner">');
  expect(inner).toBeGreaterThan(out.indexOf(">outer</p>"));
  expect(out.lastIndexOf("</table>",inner)).toBe(-1);
  expect(code(()=>renderStaticDocument(envelope([table("a",{},[table("b",{},[table("c")])])])))).toBe("grammar");
 });
});
