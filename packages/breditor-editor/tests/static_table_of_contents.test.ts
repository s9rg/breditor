// @vitest-environment jsdom
// Static output of the rich V6 contents block (docs/RICH_LANGUAGE_V6.md slice 11): the block lists the current
// headings at its position with the static contents ids, labels are host-configurable, and document text can never
// be mistaken for the block's internal placeholder.
import {describe,expect,it} from "vitest";
import {renderStaticDocument} from "../src/static_document.js";
import {el,envelope,p,text,type Json} from "./static_document_fixture.js";

const heading=(id:string,level:number,value:string):Json=>el("heading",{"block-id":id,level},[text(value)]);
const contents=(id:string,extra:Json={}):Json=>el("table-of-contents",{"block-id":id,...extra});
const html=(children:Json[],options={})=>renderStaticDocument(envelope(children),{fragment:true,...options});

describe("static renderer: rich V6 contents block",()=>{
 it("lists headings up to max-level at the block's position and gives them ids",()=>{
  const out=html([contents("toc",{"max-level":2}),heading("h1",1,"Intro"),p("p",[text("Text")]),heading("h2",2,"Details"),heading("h3",3,"Deep")]);
  const host=document.createElement("div");host.innerHTML=out;
  const nav=host.querySelector("nav.breditor-table-of-contents")!;
  expect(host.firstElementChild).toBe(nav);expect(nav.getAttribute("aria-label")).toBe("Contents");
  expect([...nav.querySelectorAll("a")].map(a=>[a.textContent,a.getAttribute("href")])).toEqual([["Intro",`#${host.querySelector("h1")!.id}`],["Details",`#${host.querySelector("h2")!.id}`]]);
  expect(host.querySelector("h3")!.id).not.toBe("");
  expect(out).not.toContain("breditor-contents-block");
 });
 it("shows the localized empty state and accepts host labels",()=>{
  const out=html([contents("toc"),p("p",[text("Only text")])],{tableOfContentsLabel:"Inhaltsverzeichnis",tableOfContentsEmptyLabel:"Noch keine Überschriften"});
  expect(out).toContain('aria-label="Inhaltsverzeichnis"');expect(out).toContain(">Noch keine Überschriften</p>");
  expect(()=>html([contents("toc"),p("p")],{tableOfContentsLabel:" "})).toThrow(TypeError);
  expect(()=>html([contents("toc",{"max-level":7}),p("p")])).toThrow();
 });
 it("never turns document text into a contents list",()=>{
  const out=html([contents("toc"),heading("h1",1,"Intro"),p("p",[text('<breditor-contents-block data-level="1"></breditor-contents-block>')])]);
  expect(out.match(/breditor-table-of-contents"/g)).toHaveLength(1);
  expect(out).toContain("&lt;breditor-contents-block");
 });
});
