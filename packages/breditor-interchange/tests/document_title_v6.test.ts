import {describe,it,expect} from "vitest";
import {createRichInterchange,exportHtmlPage,type InterchangeOwner} from "../src/index.js";
import {exportDocx} from "../src/docx.js";
import {importDocx} from "../src/docx_import.js";
import {parseXml,unzip} from "./docx_support.js";
import {rootOf,stagingOwner} from "./docx_import_support.js";

/** Rich V6 document title through HTML, Markdown, page export and DOCX. Parser-unit staging owners:
 * V6 (`supportsDocumentTitle`) and an older owner; native admission is covered by the Rust tests. */
function owner(title:boolean):InterchangeOwner{
 return {supportsClipboardInterchange:()=>true,...(title?{supportsDocumentTitle:()=>true}:{}),
  admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
  validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}};
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J=any;
const run=(text:string)=>({kind:"text",text,formats:[]});
const el=(type:string,id:string,children:J[],extra:Record<string,unknown>={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id,...extra},children});
const titled={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children:[el("document-title","t",[run("Plan <A>")]),el("paragraph","p",[run("Body")])]};
const clipboard=JSON.stringify({kind:"flow",document:{root:titled}});
const codes=(r:{losses:readonly {code:string;count:number}[]})=>Object.fromEntries(r.losses.map(l=>[l.code,l.count]));
const shape=(root:J)=>root.children.map((node:J)=>[node.type.slice(9),node.children.map((r:J)=>r.text).join(""),node.properties["breditor/level"]??null]);

describe("rich V6 document title: HTML and Markdown",()=>{
 it("exports a marked level-1 heading and re-imports it as the title on a V6 owner",()=>{
  const html=createRichInterchange(owner(true)).exportHtml(clipboard);
  if(!html.ok)throw Error(html.error);
  expect(html.value.startsWith('<h1 data-breditor-document-title>Plan &lt;A&gt;</h1><p')).toBe(true);
  const back=createRichInterchange(owner(true)).importHtml(html.value);
  expect(codes(back)).toEqual({});
  expect(shape(rootOf(back))).toEqual([["document-title","Plan <A>",null],["paragraph","Body",null]]);
  // An older owner keeps a level-1 heading; a marked heading that is not first stays a heading.
  expect(shape(rootOf(createRichInterchange(owner(false)).importHtml(html.value)))).toEqual([["heading","Plan <A>",1],["paragraph","Body",null]]);
  expect(shape(rootOf(createRichInterchange(owner(true)).importHtml(`<p>Lead</p>${html.value}`)))[1]).toEqual(["heading","Plan <A>",1]);
  // Formats and line breaks are not title content: plain text with a notice.
  const formatted=createRichInterchange(owner(true)).importHtml('<h1 data-breditor-document-title>A <b>bold</b><br>plan</h1>');
  expect(shape(rootOf(formatted))).toEqual([["document-title","A bold plan",null],["paragraph","",null]]);
  expect(codes(formatted)).toMatchObject({"block-structure":1});
 });
 it("writes the title as a leading # line with a markdown-feature notice",()=>{
  const markdown=createRichInterchange(owner(true)).exportMarkdown(clipboard);
  if(!markdown.ok)throw Error(markdown.error);
  expect(markdown.value).toBe("# Plan \\<A\\>\n\nBody");
  expect(codes(markdown)).toEqual({"markdown-feature":1});
  // It re-imports as an ordinary level-1 heading.
  expect(shape(rootOf(createRichInterchange(owner(true)).importMarkdown(markdown.value)))[0]).toEqual(["heading","Plan <A>",1]);
 });
 it("fills an empty page title from the document title",()=>{
  const page=exportHtmlPage(owner(true),clipboard,{title:""});
  if(!page.ok)throw Error(page.error);
  expect(page.value).toContain("<title>Plan &lt;A&gt;</title>");
  const host=exportHtmlPage(owner(true),clipboard,{title:"Host"});
  expect(host.ok&&host.value.includes("<title>Host</title>")).toBe(true);
 });
});

describe("rich V6 document title: DOCX",()=>{
 it("writes a Title-style first paragraph and dc:title, and imports it back",async()=>{
  const word=exportDocx(JSON.stringify({format:"breditor/document",formatVersion:2,root:titled}));
  if(!word.ok)throw Error(word.error);
  const files=(bytes:Uint8Array)=>new Map(unzip(bytes).map(file=>[file.name,file.data]));
  const parts=files(word.value),text=(name:string)=>new TextDecoder().decode(parts.get(name));
  expect(text("word/document.xml")).toContain('<w:pStyle w:val="Title"/>');
  expect(text("word/styles.xml")).toContain('w:styleId="Title"');
  expect(text("docProps/core.xml")).toContain("<dc:title>Plan &lt;A&gt;</dc:title>");
  parseXml(text("word/styles.xml"));
  const staged=stagingOwner();(staged.owner as {supportsDocumentTitle?:()=>boolean}).supportsDocumentTitle=()=>true;
  const back=await importDocx(staged.owner,word.value);
  expect(shape(rootOf(back)).slice(0,2)).toEqual([["document-title","Plan <A>",null],["paragraph","Body",null]]);
  expect(codes(back)).toEqual({});
  // An older owner keeps a level-1 heading with a style-approximation notice.
  const old=await importDocx(stagingOwner().owner,word.value);
  expect(shape(rootOf(old))[0]).toEqual(["heading","Plan <A>",1]);
  expect(codes(old)).toMatchObject({"style-approximation":1});
  // Documents without a title keep their exact styles part.
  const plain=exportDocx(JSON.stringify({format:"breditor/document",formatVersion:2,root:{...titled,children:[titled.children[1]]}}));
  if(!plain.ok)throw Error(plain.error);
  expect(new TextDecoder().decode(files(plain.value).get("word/styles.xml"))).not.toContain('w:styleId="Title"');
 });
});
