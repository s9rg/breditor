// @vitest-environment jsdom
import {describe,expect,it} from "vitest";
import {renderStaticDocument,StaticDocumentError} from "../src/static_document.js";
import {envelope,f,p,text,type Json} from "./static_document_fixture.js";

const anchor=(name:unknown)=>f("breditor/bookmark-anchor",{"breditor/name":name});
const link=(href:string)=>f("breditor-inline/link",{"breditor-inline/href":href,"breditor-inline/new-window":false});
const html=(children:Json[])=>renderStaticDocument(envelope(children),{fragment:true});
const code=(run:()=>unknown):string=>{try{run();}catch(error){expect(error).toBeInstanceOf(StaticDocumentError);return (error as StaticDocumentError).code;}throw new Error("expected a StaticDocumentError");};

describe("static renderer: rich V6 inline bookmarks",()=>{
 it("wraps anchored runs in structural spans; only the first carries the id, and links resolve to it",()=>{
  const out=html([p("p",[text("See ",[]),text("the clause",[anchor("terms")]),text(" and ",[]),text("again",[anchor("terms")])]),p("q",[text("it",[link("#terms")])])]);
  expect(out).toContain('<span data-rich-bookmark-anchor="terms" id="bm-terms" data-rich-bookmark="terms">the clause</span>');
  expect(out).toContain('<span data-rich-bookmark-anchor="terms">again</span>');
  expect(out.match(/id="bm-terms"/gu)).toHaveLength(1);
  expect(out).toContain('href="#bm-terms"');expect(out).not.toContain("data-rich-link-broken");
 });
 it("checks the name grammar and refuses a name a block bookmark already carries",()=>{
  for(const bad of ["1bad","",7,"a b"])expect(code(()=>html([p("p",[text("x",[anchor(bad)])])]))).toBe("format");
  expect(code(()=>html([p("b",[text("x",[])],{bookmark:"terms"}),p("p",[text("y",[anchor("terms")])])]))).toBe("format");
  expect(code(()=>html([p("p",[text("y",[anchor("terms")])]),p("b",[text("x",[])],{bookmark:"terms"})]))).toBe("property");
 });
});
