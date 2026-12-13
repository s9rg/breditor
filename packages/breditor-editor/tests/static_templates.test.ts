import {readFileSync} from "node:fs";
import {join} from "node:path";
import {describe,expect,it} from "vitest";
import {renderStaticDocument} from "../src/static_document.js";
import {el,envelope,f,p,text,type Json} from "./static_document_fixture.js";

const mergeField=f("breditor/merge-field",{
 "breditor/field-name":"recipient",
 "breditor/field-label":"<Name>",
 "breditor/field-default":"PRIVATE FALLBACK",
});
const slot=(id:string,name:string,children:Json[])=>el("template-slot",{
 "block-id":id,
 "slot-name":name,
 "slot-label":'Intro "draft" <1>',
 "slot-required":true,
},children);

describe("static renderer: rich V6 templates",()=>{
 it("renders styled whole units and escaped slot labels without exposing the fallback",()=>{
  const contents=p("p",[text("<Na",[mergeField,f("breditor/strong")]),text("me><Name>",[mergeField])]);
  const html=renderStaticDocument(envelope([slot("intro","intro",[contents])]),{fragment:true});
  expect(html).toContain('data-rich-template-slot="intro" data-label="Intro &quot;draft&quot; &lt;1&gt;" data-required="" role="group"');
  expect(html.match(/data-rich-merge-field="recipient"/gu)).toHaveLength(2);
  expect(html).toContain('<strong data-rich-format="breditor/strong">&lt;Na</strong>me&gt;');
  expect(html).not.toContain("PRIVATE FALLBACK");
  expect(html).not.toContain("contenteditable");
 });
 it("rejects partial field runs, duplicate names, and nested slots",()=>{
  expect(()=>renderStaticDocument(envelope([p("p",[text("<Name",[mergeField])])]))).toThrow("whole copies");
  const body=p("p",[text("Text")]);
  expect(()=>renderStaticDocument(envelope([slot("a","same",[body]),slot("b","same",[body])]))).toThrow("unique names");
  expect(()=>renderStaticDocument(envelope([
   slot("a","a",[el("blockquote",{"block-id":"quote"},[slot("b","b",[body])])]),
  ]))).toThrow("cannot nest");
 });
 it("validates known template values even if unknown formats are skipped",()=>{
  const invalidField=f("breditor/merge-field",{
   "breditor/field-name":"1invalid",
   "breditor/field-label":"Name",
  });
  expect(()=>renderStaticDocument(envelope([p("p",[text("Name",[invalidField])])]),{unknown:"skip"}))
   .toThrow("Invalid merge field literal");
  const invalidSlot=el("template-slot",{
   "block-id":"a","slot-name":"name","slot-label":" Label","slot-required":false,
  },[p("p")]);
  expect(()=>renderStaticDocument(envelope([invalidSlot]),{unknown:"skip"})).toThrow("Invalid template slot properties");
 });
 it("publishes a native template golden with labelled groups and a nonce-bearing stylesheet",()=>{
  const path=join(process.cwd(),"../../crates/breditor-core/tests/fixtures/rich_export_goldens.json");
  const fixtures=JSON.parse(readFileSync(path,"utf8")) as {cases:{name:string;root:Json}[]};
  const template=fixtures.cases.find(({name})=>name==="v6-templates");
  expect(template).toBeDefined();
  const html=renderStaticDocument(template!.root,{nonce:"draftNonce"});
  expect(html).toContain('<style data-breditor-templates="" nonce="draftNonce">');
  expect(html).not.toContain("friend &amp; &lt;co&gt;");
  const parsed=new DOMParser().parseFromString(html,"text/html");
  const groups=[...parsed.querySelectorAll("[data-rich-template-slot]")];
  expect(groups.map(group=>[
   group.getAttribute("role"),group.getAttribute("aria-label"),group.hasAttribute("data-required"),
  ])).toEqual([["group",'Intro <text> & "more"',true],["group","Closing",false]]);
  expect(groups[1]?.closest("blockquote")).not.toBeNull();
  expect([...parsed.querySelectorAll("[data-rich-merge-field]")].map(field=>[
   field.getAttribute("data-rich-merge-field"),field.textContent,
  ])).toEqual([
   ["first_name","First name"],["order.id","Order #"],["x","A"],["x","A"],["x","A"],["sender","Sender"],
  ]);
  expect(parsed.querySelector('[data-rich-merge-field="order.id"] strong')?.textContent).toBe("Order");
  expect(renderStaticDocument(template!.root,{fragment:true})).not.toContain("data-breditor-templates");
  expect(renderStaticDocument(envelope([p("plain",[text("Text")])]))).not.toContain("data-breditor-templates");
 });
});
