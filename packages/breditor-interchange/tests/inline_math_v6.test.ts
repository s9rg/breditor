import {describe,it,expect} from "vitest";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
import {rootOf} from "./docx_import_support.js";

/** Rich V6 inline math (docs/RICH_LANGUAGE_V6.md slice 12c) through HTML: the exported span carries its source, import
 * reads it (and Pandoc's unambiguous `\(…\)` form) back, and anything ambiguous stays plain text. Native admission
 * and the byte-identical Rust export are covered by the Rust tests and the `v6-inline-math` golden. */
function owner(embeds:boolean):InterchangeOwner{
 return {supportsClipboardInterchange:()=>true,...(embeds?{supportsEmbeds:()=>true}:{}),
  admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
  validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}};
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J=any;
const math=(source:string)=>({type:"breditor/inline-math",properties:{"breditor/math-source":source}});
const strong={type:"breditor/strong",properties:{}};
const paragraph=(children:J[])=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"p"},children});
const clipboard=(children:J[])=>JSON.stringify({kind:"flow",document:{root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children:[paragraph(children)]}}});
const runs=(html:string,embeds=true)=>{const root=rootOf(createRichInterchange(owner(embeds)).importHtml(html));return root.children[0].children.map((r:J)=>[r.text,r.formats.map((f:J)=>f.type==="breditor/inline-math"?`math:${f.properties["breditor/math-source"]}`:f.type.split("/")[1]).sort()]);};

describe("rich V6 inline math: HTML",()=>{
 it("exports each formula as one span carrying its source, without loss",()=>{
  const html=createRichInterchange(owner(true)).exportHtml(clipboard([
   {kind:"text",text:"Area ",formats:[]},{kind:"text",text:"\\pi r^2 < x",formats:[math("\\pi r^2 < x")]},
   {kind:"text",text:" and ",formats:[]},{kind:"text",text:"y",formats:[math("y"),strong]}]));
  if(!html.ok)throw Error(html.error);
  expect(html.losses).toEqual([]);
  expect(html.value).toContain('<span class="math-inline" data-breditor-math="\\pi r^2 &lt; x">\\pi r^2 &lt; x</span>');
  expect(html.value).toContain('<span class="math-inline" data-breditor-math="y"><strong>y</strong></span>');
  // Import reads every formula back with the styles inside it, without loss.
  expect(createRichInterchange(owner(true)).importHtml(html.value).losses).toEqual([]);
  expect(runs(html.value)).toEqual([["Area ",[]],["\\pi r^2 < x",["math:\\pi r^2 < x"]],[" and ",[]],["y",["math:y","strong"]]]);
 });
 it("reads Pandoc's and the bare class's delimited form as the bare source",()=>{
  expect(runs('<p>See <span class="math inline">\\(e^{i\\pi}\\)</span> now</p>')).toEqual([["See ",[]],["e^{i\\pi}",["math:e^{i\\pi}"]],[" now",[]]]);
  expect(runs('<p><span class="math-inline">\\(x_1\\)</span></p>')).toEqual([["x_1",["math:x_1"]]]);
 });
 it("keeps ambiguous or invalid forms as plain text and never runs markup",()=>{
  for(const html of [
   '<p><span class="math-inline" data-breditor-math="x">y</span></p>',// attribute and text disagree
   '<p><span class="math-inline" data-breditor-math="a\nb">a\nb</span></p>',// a control character
   '<p><span class="math-inline" data-breditor-math=" "> </span></p>',// blank
   '<p><span class="math inline">\\(a\\) and \\(b\\)</span></p>',// two formulas in one span
   '<p><span class="math inline">x^2</span></p>',// no delimiters
   '<p>Plain \\(x\\) text stays text</p>',
  ]){
   const all=runs(html);
   expect(all.every(([,formats]:[string,string[]])=>!formats.some(f=>f.startsWith("math:"))),html).toBe(true);
  }
  // Script inside a formula span is never kept: it is not text of the formula.
  const hostile=runs('<p><span class="math-inline" data-breditor-math="x">x<script>alert(1)</script></span></p>');
  expect(JSON.stringify(hostile)).not.toContain("alert");
 });
 it("judges a blank source by Unicode White_Space, as the Rust law does",()=>{
  // U+FEFF is not White_Space (Rust admits it) although JavaScript trim() strips it.
  const html=createRichInterchange(owner(true)).exportHtml(clipboard([{kind:"text",text:"\uFEFF",formats:[math("\uFEFF")]}]));
  if(!html.ok)throw Error(html.error);
  expect(html.value).toContain('data-breditor-math="\uFEFF"');
  expect(createRichInterchange(owner(true)).exportHtml(clipboard([{kind:"text",text:"\u2003",formats:[math("\u2003")]}])).losses.map(l=>l.code)).toContain("unsupported-style");
 });
 it("an older owner imports a formula as its text",()=>{
  expect(runs('<p><span class="math-inline" data-breditor-math="x">x</span></p>',false)).toEqual([["x",[]]]);
 });
});
