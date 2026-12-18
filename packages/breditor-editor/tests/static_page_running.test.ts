import {describe,expect,it} from "vitest";
import {renderStaticDocument,StaticDocumentError} from "../src/static_document.js";
import {envelope,p,text,type Json} from "./static_document_fixture.js";

// Rich V6 running header, footer and page fields (docs/RICH_LANGUAGE_V6.md slice 10) in the static renderer:
// the stored root content replaces the print option's header and page numbers box by box, never renders
// in the flow, and a value outside the running-text law is refused.
const stored=(properties:Json):Json=>{const value=envelope([p("a",[text("Body")])]) as {root:{properties:Json}};value.root.properties={...value.root.properties,...Object.fromEntries(Object.entries(properties).map(([k,v])=>[`breditor/${k}`,v]))};return value as unknown as Json;};
const code=(run:()=>unknown):string=>{try{run();}catch(error){expect(error).toBeInstanceOf(StaticDocumentError);return (error as StaticDocumentError).code;}throw new Error("expected a StaticDocumentError");};

describe("static renderer: rich V6 running page content",()=>{
 it("prints the stored header and footer through @page margin boxes",()=>{
  const document=stored({"page-header":"Report","page-footer":"Page {page} of {pages}","page-first-different":true,"page-first-header":"Cover"});
  const out=renderStaticDocument(document,{print:{runningHeader:"Host",pageNumbers:true}});
  expect(out).toContain('@top-center{content:"Report";');
  expect(out).toContain('@bottom-center{content:"Page " counter(page) " of " counter(pages);');
  expect(out).toContain('@page :first{@top-center{content:"Cover";');
  expect(out).not.toContain('"Host"');
  // Never in the flow, and nothing without print.
  expect(renderStaticDocument(document)).not.toContain("Report");
  // Without stored content the host options stay.
  expect(renderStaticDocument(stored({}),{print:{runningHeader:"Host"}})).toContain('@top-center{content:"Host"');
 });
 it("refuses stored values outside the running-text law",()=>{
  for(const bad of [{"page-header":"{x}"},{"page-footer":""},{"page-first-different":false},{"page-first-header":"Cover"},{"page-margin":"1in"}]){
   expect(code(()=>renderStaticDocument(stored(bad)))).toBe("property");
  }
 });
});
