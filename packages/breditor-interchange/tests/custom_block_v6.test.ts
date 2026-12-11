import {describe,it,expect} from "vitest";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
import {exportDocx} from "../src/docx.js";
import {exportOdt} from "../src/odt.js";
import {canonicalCustomAttributes,customAttributesAdmitted} from "../src/custom_block.js";
import {unzip} from "./docx_support.js";
import {rootOf} from "./docx_import_support.js";

/** Rich V6 custom blocks (docs/RICH_LANGUAGE_V6.md slice 15) through HTML, Markdown, DOCX and ODT. Parser-unit
 * staging owners: V6 (`supportsCustomBlocks`) and an older owner; native admission and the Rust export are covered by
 * the Rust tests. */
function owner(custom:boolean):InterchangeOwner{
 return {supportsClipboardInterchange:()=>true,...(custom?{supportsCustomBlocks:()=>true}:{}),
  admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
  validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}};
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J=any;
const custom=(id:string,kind:string,revision:number,attributes:string,fallback?:string)=>({kind:"element",type:"breditor/custom-block",entityId:null,properties:{"breditor/block-id":id,"breditor/custom-kind":kind,"breditor/custom-revision":revision,"breditor/custom-attributes":attributes,...(fallback!==undefined?{"breditor/custom-fallback":fallback}:{})},children:[]});
const paragraph=(id:string,text:string)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:[{kind:"text",text,formats:[]}]});
const doc=(children:J[])=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children});
const body=[
 custom("c","acme/callout",2,'{"title":"<b>&\\"q\\"","tone":"info"}',"Line <1>\nLine 2"),
 custom("d","vendor/chart",1,"{}"),
 paragraph("p","After"),
];
const clipboard=JSON.stringify({kind:"flow",document:{root:doc(body)}});
const values=(root:J)=>root.children.filter((n:J)=>n.type==="breditor/custom-block").map((n:J)=>Object.fromEntries(Object.entries(n.properties).filter(([k])=>k!=="breditor/block-id")));

describe("rich V6 custom blocks",()=>{
 it("canonicalizes attributes exactly as Rust",()=>{
  expect(canonicalCustomAttributes({z:"tab\there",b:{c:{d:-5}},a:[1,true,null,"x\ny"]})).toBe('{"a":[1,true,null,"x\\ny"],"b":{"c":{"d":-5}},"z":"tab\\there"}');
  expect(customAttributesAdmitted('{"a":{"b":{"c":{"d":1}}}}')).toBe(true);
  for(const text of ['{"b":1,"a":2}','{ "a":1}','{"a":1.5}','{"a":9007199254740992}','{"a":1,"a":2}','{"1a":1}',"[]",'{"a":{"b":{"c":{"d":{"e":1}}}}}','{"a":"\\u0007"}','{"a":-0}','{"a":1e2}'])
   expect(customAttributesAdmitted(text),text).toBe(false);
  expect(canonicalCustomAttributes({a:"\ud800"})).toBeUndefined();
 });
 it("exports the byte-exact opaque form and round-trips any kind on a V6 owner",()=>{
  const html=createRichInterchange(owner(true)).exportHtml(clipboard);if(!html.ok)throw Error(html.error);
  expect(html.losses).toEqual([]);
  expect(html.value).toContain('<div class="breditor-custom-block" data-custom-kind="acme/callout" data-custom-revision="2" data-custom-attributes="{&quot;title&quot;:&quot;&lt;b&gt;&amp;\\&quot;q\\&quot;&quot;,&quot;tone&quot;:&quot;info&quot;}" style="white-space:pre-wrap">Line &lt;1&gt;\nLine 2</div>');
  expect(html.value).toContain('<div class="breditor-custom-block" data-custom-kind="vendor/chart" data-custom-revision="1" data-custom-attributes="{}" style="white-space:pre-wrap"></div>');
  const back=rootOf(createRichInterchange(owner(true)).importHtml(html.value));
  expect(values(back)).toEqual(values(doc(body)));
  expect(back.children.at(-1).children[0].text).toBe("After");
 });
 it("keeps the fallback text on an older owner and refuses values outside the law",()=>{
  const html=createRichInterchange(owner(true)).exportHtml(clipboard);if(!html.ok)throw Error(html.error);
  const old=rootOf(createRichInterchange(owner(false)).importHtml(html.value));
  expect(old.children.some((n:J)=>n.type==="breditor/custom-block")).toBe(false);
  expect(JSON.stringify(old)).toContain("Line <1>");
  for(const div of ['<div class="breditor-custom-block" data-custom-kind="breditor/x" data-custom-revision="1" data-custom-attributes="{}">x</div>',
   '<div class="breditor-custom-block" data-custom-kind="a/b" data-custom-revision="0" data-custom-attributes="{}">x</div>',
   '<div class="breditor-custom-block" data-custom-kind="a/b" data-custom-revision="1" data-custom-attributes="{&quot;b&quot;:1,&quot;a&quot;:2}">x</div>']){
   const root=rootOf(createRichInterchange(owner(true)).importHtml(div));
   expect(root.children.some((n:J)=>n.type==="breditor/custom-block"),div).toBe(false);
  }
 });
 it("falls back to HTML in Markdown and to the fallback text in DOCX and ODT",()=>{
  const md=createRichInterchange(owner(true)).exportMarkdown(clipboard);if(!md.ok)throw Error(md.error);
  expect(md.value).toContain('data-custom-kind="vendor/chart"');
  expect(md.losses.some(loss=>loss.code==="markdown-feature")).toBe(true);
  const source=JSON.stringify({format:"breditor/document",formatVersion:2,root:doc(body)});
  const word=exportDocx(source);if(!word.ok)throw Error(word.error);
  const xml=new TextDecoder().decode(new Map(unzip(word.value).map(file=>[file.name,file.data])).get("word/document.xml"));
  expect(xml).toContain("Line &lt;1&gt;");
  expect(word.losses.some(loss=>loss.code==="unsupported-element")).toBe(true);
  const odf=exportOdt(source);if(!odf.ok)throw Error(odf.error);
  const content=new TextDecoder().decode(new Map(unzip(odf.value).map(file=>[file.name,file.data])).get("content.xml"));
  expect(content).toContain("Line &lt;1&gt;<text:line-break/>Line 2");
  expect(odf.losses.some(loss=>loss.code==="unsupported-element")).toBe(true);
 });
});
