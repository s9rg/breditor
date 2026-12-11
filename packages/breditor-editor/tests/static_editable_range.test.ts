// @vitest-environment jsdom
import {describe,expect,it} from "vitest";
import {renderStaticDocument,StaticDocumentError} from "../src/static_document.js";
import {envelope,f,p,text,type Json} from "./static_document_fixture.js";

const range=(id:unknown)=>f("breditor/editable-range",{"breditor/range-id":id});
const html=(children:Json[])=>renderStaticDocument(envelope(children),{fragment:true});
const code=(run:()=>unknown):string=>{try{run();}catch(error){expect(error).toBeInstanceOf(StaticDocumentError);return (error as StaticDocumentError).code;}throw new Error("expected a StaticDocumentError");};

describe("static renderer: rich V6 inline editable exceptions",()=>{
 it("omits the permission mark and merges the runs it separated",()=>{
  const strong=f("breditor/strong",{});
  expect(html([p("p",[text("Dear ",[strong]),text("name",[range("r1"),strong]),text(", welcome.",[])])]))
   .toBe(html([p("p",[text("Dear name",[strong]),text(", welcome.",[])])]));
  expect(html([p("p",[text("Dear name",[range("r1")])])])).not.toContain("range");
 });
 it("still checks the range identity",()=>{
  for(const bad of ["bad id!","",7])expect(code(()=>html([p("p",[text("x",[range(bad)])])]))).toBe("format");
 });
});
