// Rich V6 General HTML Support (docs/RICH_LANGUAGE_V6.md slice 17): the TypeScript ports of the sealed laws, the
// start-tag merge shared with HTML export, and the static renderer, which validates and writes stored markup.
import {describe,it,expect} from "vitest";
import {canonicalHtmlAttributes,isRichCanonicalStyle,isRichGeneralHtmlAttributes,isRichHtmlStack,mergeHtmlStartTag,richGeneralAttributeAdmitted} from "../rendering.js";
import {renderStaticDocument,StaticDocumentError} from "../../breditor-editor/src/static_document.js";

const fingerprint=`sha256:${"cd".repeat(32)}`;
type J=Record<string,unknown>;
const el=(type:string,id:string,children:unknown[]=[],extra:J={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id,...extra},children});
const text=(value:string,formats:unknown[]=[])=>({kind:"text",text:value,formats});
const stack=(value:string)=>({type:"breditor/html-inline",properties:{"breditor/html-stack":value}});
const envelope=(children:unknown[])=>({format:"breditor/document",formatVersion:2,schema:{name:"breditor/rich-test",version:1},schemaFingerprint:fingerprint,
 root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children}});
const html=(children:unknown[])=>renderStaticDocument(envelope(children),{fragment:true});
const code=(run:()=>unknown):string=>{try{run();}catch(error){expect(error).toBeInstanceOf(StaticDocumentError);return (error as StaticDocumentError).code;}throw new Error("expected a StaticDocumentError");};

describe("rich V6 General HTML laws (ports of Rust general_html.rs)",()=>{
 it("admits the sealed attributes and canonical style only",()=>{
  expect(richGeneralAttributeAdmitted("span","data-id","1")).toBe(true);
  expect(richGeneralAttributeAdmitted("span","data-breditor-id","1")).toBe(false);
  expect(richGeneralAttributeAdmitted("span","aria-controls","x")).toBe(false);
  expect(richGeneralAttributeAdmitted("q","cite","https://example.com/")).toBe(true);
  expect(richGeneralAttributeAdmitted("q","cite","javascript:x")).toBe(false);
  expect(richGeneralAttributeAdmitted("span","onclick","x")).toBe(false);
  expect(richGeneralAttributeAdmitted("p","id","intro")).toBe(true);
  for(const reserved of ["bm-intro","toc-1","fn-a","fnref-a"])expect(richGeneralAttributeAdmitted("p","id",reserved)).toBe(false);
  expect(isRichCanonicalStyle("padding: 1px 2px; width: calc(100% - 2em)")).toBe(true);
  expect(isRichCanonicalStyle("color: red")).toBe(false);
  expect(isRichCanonicalStyle("width: url(a)")).toBe(false);
 });
 it("checks lists and stacks, and the canonical form a user list becomes",()=>{
  const list=canonicalHtmlAttributes(' title="a & b"  class=x ')!;
  expect(list).toBe('class="x" title="a &amp; b"');
  expect(isRichGeneralHtmlAttributes("p",list)).toBe(true);
  expect(isRichGeneralHtmlAttributes("p",'title="a" class="x"')).toBe(false);
  expect(isRichGeneralHtmlAttributes("p",'datetime="2026"')).toBe(false);
  expect(isRichHtmlStack('<span class="a"><abbr title="t">')).toBe(true);
  expect(isRichHtmlStack('<span onclick="x">')).toBe(false);
  expect(isRichHtmlStack("<div>")).toBe(false);
 });
 it("merges stored attributes after the native ones",()=>{
  expect(mergeHtmlStartTag('<p data-rich-block="b" style="text-align:center">x</p>',"p",'class="c" data-rich-block="no" style="margin: 0"'))
   .toEqual(['<p data-rich-block="b" style="text-align:center;margin: 0" class="c">x</p>',1]);
 });
});

describe("static renderer: rich V6 General HTML",()=>{
 it("writes HTML blocks, carrier attributes, cell attributes and inline stacks",()=>{
  const table=el("table","t",[el("table-row","r",[el("table-cell","c1",[el("paragraph","cp",[text("Cell")])],{"breditor/column-id":"k","breditor/header":false,"breditor/html-attributes":'class="cell"'})],{"breditor/row-id":"r1"})],
   {"breditor/table-id":"t1","breditor/columns":[{id:"k",width:120}],"breditor/merges":[],"breditor/retracted-merges":[],"breditor/html-attributes":'class="grid"'});
  const out=html([
   el("html-block","s",[el("paragraph","p",[text("a",[stack('<span class="k"><kbd>')]),text("b")],{"breditor/html-attributes":'class="lead" title="T"'})],{"breditor/html-name":"section","breditor/html-attributes":'data-x="1"'}),
   el("bullet-list","l",[el("list-item","i",[el("paragraph","ip",[text("Item")])],{"breditor/html-attributes":'data-i="2"'})],{"breditor/html-attributes":'class="l"'}),
   table,
  ]);
  expect(out).toMatch(/^<section[^>]* data-x="1">/u);
  expect(out).toMatch(/<p[^>]* class="lead" title="T">/u);
  expect(out).toContain('<span class="k"><kbd>a</kbd></span>b');
  expect(out).toMatch(/<ul[^>]* class="l">/u);
  expect(out).toMatch(/<li[^>]* data-i="2">/u);
  expect(out).toMatch(/<table[^>]* class="grid">/u);
  expect(out).toMatch(/<td rowspan="1" colspan="1"[^>]* class="cell">/u);
  expect(out).toContain("</section>");
 });
 it("refuses names, lists and stacks outside the sealed laws",()=>{
  expect(code(()=>html([el("html-block","s",[el("paragraph","p")],{"breditor/html-name":"script"})]))).toBe("property");
  expect(code(()=>html([el("html-block","s",[el("paragraph","p")])]))).toBe("property");
  expect(code(()=>html([el("paragraph","p",[],{"breditor/html-attributes":'onclick="x"'})]))).toBe("property");
  expect(code(()=>html([el("paragraph","p",[],{"breditor/html-attributes":'title="b" class="a"'})]))).toBe("property");
  expect(code(()=>html([el("horizontal-rule","h",[],{"breditor/html-attributes":'class="a"'})]))).toBe("property");
  expect(code(()=>html([el("paragraph","p",[text("x",[stack("<script>")])])]))).toBe("format");
  expect(code(()=>html([el("html-block","f",[el("image","im",[],{"breditor/image-id":"i","breditor/asset-id":"a","breditor/asset-generation":"g","breditor/alt-text":"","breditor/decorative":true})],{"breditor/html-name":"figure"})]))).toBe("grammar");
 });
});
