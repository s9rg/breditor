// @vitest-environment jsdom
import {describe,expect,it} from "vitest";
import {renderStaticDocument,StaticDocumentError} from "../src/static_document.js";
import {el,envelope,f,p,text,type Json} from "./static_document_fixture.js";

const ref=(id:unknown,kind:unknown=1)=>f("breditor/note-reference",{"breditor/note-id":id,"breditor/note-kind":kind});
const note=(block:string,id:unknown,kind:unknown,body:string)=>el("note",{"block-id":block,"note-id":id,"note-kind":kind},[p(`${block}-p`,[text(body)])]);
const notes=(...children:Json[])=>el("notes",{"block-id":"breditor-notes"},children);
const html=(children:Json[],options:Record<string,unknown>={})=>renderStaticDocument(envelope(children),{fragment:true,blockIds:false,...options});
const code=(run:()=>unknown):string=>{try{run();}catch(error){expect(error).toBeInstanceOf(StaticDocumentError);return (error as StaticDocumentError).code;}throw new Error("expected a StaticDocumentError");};

describe("static renderer: rich V6 footnotes and endnotes",()=>{
 it("numbers each kind in first-reference order and links markers and back-links like the export",()=>{
  const out=html([
   p("a",[text("One"),text("x",[ref("e",2)]),text(" two"),text("y",[ref("f")]),text(" again"),text("z",[ref("f")])]),
   notes(note("n1","e",2,"End body"),note("n2","f",1,"Foot body")),
  ]);
  expect(out).toContain(`x<sup class="breditor-note-ref" data-rich-note-ref="e" data-note-kind="2" id="fnref-endnote-1"><a href="#fn-endnote-1" role="doc-noteref" aria-label="Endnote 1">1</a></sup>`);
  expect(out).toContain(`id="fnref-note-1"><a href="#fn-note-1"`);
  expect(out).toContain(`id="fnref-note-1-2"><a href="#fn-note-1"`);
  // Footnotes list first, then endnotes; each note links back to every reference.
  expect(out.indexOf(`data-rich-notes-group="footnotes"`)).toBeLessThan(out.indexOf(`data-rich-notes-group="endnotes"`));
  expect(out).toContain(`<li id="fn-note-1" data-rich-note="f" data-note-number="1"><p>Foot body</p><p class="breditor-notes-back"><a href="#fnref-note-1" role="doc-backlink" aria-label="Back to reference 1">↩</a> <a href="#fnref-note-1-2"`);
  expect(out).not.toContain("breditor/note-reference");
 });
 it("shows a missing note as ? and lists an unreferenced note apart",()=>{
  const out=html([p("a",[text("x",[ref("gone")])]),notes(note("n1","lonely",1,"Alone"))]);
  expect(out).toContain(`data-note-dangling=""><a role="doc-noteref" aria-label="Missing note">?</a></sup>`);
  expect(out).toContain(`data-rich-notes-group="unreferenced"><li data-rich-note="lonely" data-note-number=""><p>Alone</p></li>`);
 });
 it("relabels the chrome",()=>{
  const out=html([p("a",[text("x",[ref("f")])]),notes(note("n1","f",1,"Body"))],{noteLabels:{footnote:"Fußnote {number}",footnotes:"Fußnoten"}});
  expect(out).toContain(`aria-label="Fußnote 1"`);expect(out).toContain(">Fußnoten</p>");
  expect(()=>html([p("a")],{noteLabels:{other:"x"}})).toThrow(TypeError);
 });
 it("refuses notes outside the grammar",()=>{
  expect(code(()=>html([p("a",[text("x",[ref("Bad id")])])]))).toBe("format");
  expect(code(()=>html([p("a",[text("x",[ref("f",3)])])]))).toBe("format");
  expect(code(()=>html([p("a"),notes(note("n1","f",3,"Body"))]))).toBe("property");
  expect(code(()=>html([p("a"),notes(note("n1","f",1,"A"),note("n2","f",2,"B"))]))).toBe("grammar");
  expect(code(()=>html([notes(note("n1","f",1,"A")),p("a")]))).toBe("grammar");
  expect(code(()=>html([p("a",[],{}),el("note",{"block-id":"n","note-id":"f","note-kind":1},[p("q")])]))).toBe("grammar");
 });
});
