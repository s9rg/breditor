import {describe,it,expect} from "vitest";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
import {exportDocx} from "../src/docx.js";
import {unzip} from "./docx_support.js";
import {rootOf} from "./docx_import_support.js";

/** Rich V6 contents block (docs/RICH_LANGUAGE_V6.md slice 11) through HTML, Markdown and DOCX. Parser-unit staging
 * owners: V6 (`supportsTableOfContents`) and an older owner; native admission is covered by the Rust tests. */
function owner(contents:boolean):InterchangeOwner{
 return {supportsClipboardInterchange:()=>true,supportsPageBreaks:()=>true,...(contents?{supportsTableOfContents:()=>true}:{}),
  admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
  validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}};
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J=any;
const el=(type:string,id:string,children:J[]=[],extra:Record<string,unknown>={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id,...extra},children});
const run=(text:string)=>({kind:"text",text,formats:[]});
const heading=(id:string,level:number,text:string)=>el("heading",id,[run(text)],{"breditor/level":level});
const doc=(children:J[])=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children});
const body=[el("table-of-contents","toc",[],{"breditor/max-level":2}),heading("h1",1,"Intro <A>"),el("paragraph","p",[run("Text")]),heading("h2",2,"Details"),heading("h3",3,"Deep")];
const clipboard=JSON.stringify({kind:"flow",document:{root:doc(body)}});
const codes=(r:{losses:readonly {code:string;count:number}[]})=>Object.fromEntries(r.losses.map(l=>[l.code,l.count]));
const shape=(root:J)=>root.children.map((node:J)=>[node.type.slice(9),node.properties["breditor/max-level"]??node.children.map((r:J)=>r.text).join("")]);

describe("rich V6 contents block: HTML and Markdown",()=>{
 it("exports the derived entries with heading ids and re-imports one block on a V6 owner",()=>{
  const html=createRichInterchange(owner(true)).exportHtml(clipboard);
  if(!html.ok)throw Error(html.error);
  expect(html.value.startsWith('<nav data-breditor-table-of-contents data-max-level="2"><ol><li data-level="1"><a href="#toc-h1">Intro &lt;A&gt;</a></li><li data-level="2"><a href="#toc-h2">Details</a></li></ol></nav>')).toBe(true);
  expect(html.value).toContain('<h1 id="toc-h1"');expect(html.value).toContain('<h3 id="toc-h3"');
  const back=createRichInterchange(owner(true)).importHtml(html.value);
  expect(codes(back)).toEqual({});
  expect(shape(rootOf(back))).toEqual([["table-of-contents",2],["heading","Intro <A>"],["paragraph","Text"],["heading","Details"],["heading","Deep"]]);
  // An older owner imports the nav's list as ordinary content.
  expect(shape(rootOf(createRichInterchange(owner(false)).importHtml(html.value)))[0]![0]).not.toBe("table-of-contents");
  // A contents block found inside a quote is not root content: removed with a notice.
  const nested=createRichInterchange(owner(true)).importHtml('<blockquote><nav data-breditor-table-of-contents></nav><p>x</p></blockquote>');
  expect(codes(nested)).toMatchObject({"block-structure":1});
  expect(JSON.stringify(rootOf(nested))).not.toContain("table-of-contents");
 });
 it("drops the block from Markdown with a markdown-feature notice",()=>{
  const md=createRichInterchange(owner(true)).exportMarkdown(clipboard);
  if(!md.ok)throw Error(md.error);
  expect(md.value.startsWith("# Intro")).toBe(true);
  expect(codes(md)).toMatchObject({"markdown-feature":1});
 });
});

describe("rich V6 contents block: DOCX",()=>{
 it("writes a TOC field at the block's position with _Toc bookmarks on the listed headings",()=>{
  const word=exportDocx(JSON.stringify({format:"breditor/document",formatVersion:2,root:doc(body)}));
  if(!word.ok)throw Error(word.error);
  const parts=new Map(unzip(word.value).map(file=>[file.name,file.data])),xml=new TextDecoder().decode(parts.get("word/document.xml"));
  const field=xml.indexOf('TOC \\o "1-2"'),firstHeading=xml.indexOf('w:val="Heading1"');
  expect(field).toBeGreaterThan(0);expect(field).toBeLessThan(firstHeading);
  expect(xml.match(/<w:hyperlink w:anchor="_Toc/g)).toHaveLength(2);
  expect(xml.match(/<w:bookmarkStart w:id="\d+" w:name="_Toc/g)).toHaveLength(3);
  expect(new TextDecoder().decode(parts.get("word/styles.xml"))).toContain('w:styleId="TOC1"');
  // Without a contents block the body has no field.
  const plain=exportDocx(JSON.stringify({format:"breditor/document",formatVersion:2,root:doc(body.slice(1))}));
  if(!plain.ok)throw Error(plain.error);
  expect(new TextDecoder().decode(new Map(unzip(plain.value).map(file=>[file.name,file.data])).get("word/document.xml"))).not.toContain("TOC");
 });
});
