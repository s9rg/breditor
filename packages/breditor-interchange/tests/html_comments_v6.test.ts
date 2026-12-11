import {describe,it,expect} from "vitest";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
import {exportDocx} from "../src/docx.js";
import {exportOdt} from "../src/odt.js";
import {exportEpub} from "../src/epub.js";
import {unzip} from "./docx_support.js";
import {rootOf} from "./docx_import_support.js";
import {isHtmlCommentText} from "../src/html_comment.js";

/** Rich V6 HTML comments (docs/RICH_LANGUAGE_V6.md slice 16) through HTML, Markdown, DOCX, ODT and EPUB.
 * Parser-unit staging owners: V6 (`supportsHtmlComments`) and an older owner; native admission is
 * covered by the Rust tests and the rich-browser spec. */
function owner(comments:boolean):InterchangeOwner{
 return {supportsClipboardInterchange:()=>true,...(comments?{supportsHtmlComments:()=>true}:{}),
  admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
  validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}};
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J=any;
const el=(type:string,id:string,children:J[]=[],extra:Record<string,unknown>={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id,...extra},children});
const comment=(id:string,text:string)=>el("html-comment",id,[],{"breditor/comment-text":text});
const anchor=(id:string,placement:1|2,text:string)=>({type:"breditor/html-comment-anchor",properties:{"breditor/comment-id":id,"breditor/comment-placement":placement,"breditor/comment-text":text}});
const run=(text:string,formats:J[]=[])=>({kind:"text",text,formats});
const doc=(children:J[])=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children});
const body=[
 comment("c1"," header "),
 el("paragraph","p",[run("O",[anchor("a1",2,"lead")]),run("ne tw"),run("o",[anchor("a2",1,"x--><!--y")]),run(" three")]),
 el("blockquote","q",[el("paragraph","qp",[run("Quote")]),comment("c2","in quote")]),
 comment("c3",""),
];
const clipboard=JSON.stringify({kind:"flow",document:{root:doc(body)}});
const codes=(r:{losses:readonly {code:string;count:number}[]})=>Object.fromEntries(r.losses.map(l=>[l.code,l.count]));
/** Block kinds with their comment data, and runs with their inline comments. */
const shape=(nodes:J[]):J[]=>nodes.map((node:J)=>node.kind==="text"
 ?[node.text,...node.formats.filter((f:J)=>f.type==="breditor/html-comment-anchor").map((f:J)=>[f.properties["breditor/comment-placement"],f.properties["breditor/comment-text"]])]
 :node.type==="breditor/html-comment"?["comment",node.properties["breditor/comment-text"]]:[node.type.slice(9),shape(node.children)]);

describe("rich V6 HTML comments: data law",()=>{
 it("admits HTML comment data and refuses what would end or reopen a comment",()=>{
  for(const ok of [""," x ","a-b","a--b","a\nb\tc","x--><!--y","<!","x>"])expect(isHtmlCommentText(ok)).toBe(true);
  for(const bad of [">x","->x","a-->b","a<!--b","a--!>b","x<!-","a\u0000b","a\rb","\u007f","x".repeat(4097),"x--><!-->y"])expect(isHtmlCommentText(bad)).toBe(false);
 });
});

describe("rich V6 HTML comments: HTML and Markdown",()=>{
 it("writes block and inline comments back as comments and re-imports them exactly on a V6 owner",()=>{
  const html=createRichInterchange(owner(true)).exportHtml(clipboard);
  if(!html.ok)throw Error(html.error);
  expect(html.value).toBe('<!-- header --><p style="white-space:pre-wrap"><!--lead-->One two<!--x--><!--y--> three</p><blockquote><p style="white-space:pre-wrap">Quote</p><!--in quote--></blockquote><!---->');
  const back=createRichInterchange(owner(true)).importHtml(html.value);
  expect(codes(back)).toEqual({});
  expect(shape(rootOf(back).children)).toEqual(shape(body));
 });
 it("drops comments on an older owner, as before",()=>{
  const back=createRichInterchange(owner(false)).importHtml("<!--a--><p>x<!--b-->y</p>");
  expect(codes(back)).toEqual({});
  expect(shape(rootOf(back).children)).toEqual([["paragraph",[["xy"]]]]);
 });
 it("anchors comments around text and between blocks the way a browser parses them",()=>{
  const back=createRichInterchange(owner(true)).importHtml("<p>a<!--1--><!--2--></p><p><!--3--></p><p><b>bold</b><!--4--> tail</p>");
  expect(codes(back)).toEqual({"removed-content":1});
  // Two comments after one grapheme join; a text block with a comment and no text keeps none (reported).
  expect(shape(rootOf(back).children)).toEqual([["paragraph",[["a",[1,"1--><!--2"]]]],["paragraph",[]],["paragraph",[["bol"],["d",[1,"4"]],[" tail"]]]]);
  // Clipboard plumbing is not content.
  const word=createRichInterchange(owner(true)).importHtml("<html><body><!--StartFragment--><p>x<!--[if !supportLists]-->y<!--[endif]--></p><!--EndFragment--></body></html>");
  expect(codes(word)).toEqual({});
  expect(shape(rootOf(word).children)).toEqual([["paragraph",[["xy"]]]]);
 });
 it("keeps block comments in Markdown and routes text with inline comments through HTML",()=>{
  const md=createRichInterchange(owner(true)).exportMarkdown(clipboard);
  if(!md.ok)throw Error(md.error);
  expect(md.value).toBe('<!-- header -->\n\n<p style="white-space:pre-wrap"><!--lead-->One two<!--x--><!--y--> three</p>\n\n> Quote\n>\n> <!--in quote-->\n\n<!---->');
  expect(md.value).toContain("> <!--in quote-->");
  expect(codes(md)).toMatchObject({"markdown-feature":1});
  const back=createRichInterchange(owner(true)).importMarkdown(md.value);
  expect(codes(back)).toEqual({});
  expect(shape(rootOf(back).children)).toEqual(shape(body));
  // An older owner still reports the comments it cannot keep.
  expect(codes(createRichInterchange(owner(false)).importMarkdown("<!-- x -->\n\ntext"))).toMatchObject({"removed-content":1});
 });
 it("keeps a blank line in a Markdown block comment and drops an inline one it cannot keep exact (reported)",()=>{
  const source=JSON.stringify({kind:"flow",document:{root:doc([comment("c1","a\n\nb"),el("paragraph","p",[run("x",[anchor("a1",1,"c\n \nd")]),run("y")])])}});
  const md=createRichInterchange(owner(true)).exportMarkdown(source);
  if(!md.ok)throw Error(md.error);
  // A fallback HTML block ends at a blank line and comments decode no references, so the inline comment goes.
  expect(md.value).toBe('<!--a\n\nb-->\n\n<p style="white-space:pre-wrap">xy</p>');
  expect(codes(md)).toMatchObject({"markdown-feature":1,"html-comment":1});
  const back=createRichInterchange(owner(true)).importMarkdown(md.value);
  expect(codes(back)).toEqual({});
  expect(shape(rootOf(back).children)).toEqual([["comment","a\n\nb"],["paragraph",[["xy"]]]]);
 });
});

describe("rich V6 HTML comments: DOCX, ODT and EPUB",()=>{
 const native=JSON.stringify({format:"breditor/document",formatVersion:2,root:doc(body)});
 it("drops comments from DOCX and ODT with html-comment losses",()=>{
  const word=exportDocx(native);if(!word.ok)throw Error(word.error);
  expect(codes(word)).toMatchObject({"html-comment":5});
  const xml=new TextDecoder().decode(new Map(unzip(word.value).map(file=>[file.name,file.data])).get("word/document.xml"));
  expect(xml.replace(/<[^>]+>/g,"")).toContain("One two three");expect(xml).not.toContain("in quote");
  const odt=exportOdt(native);if(!odt.ok)throw Error(odt.error);
  expect(codes(odt)).toMatchObject({"html-comment":5});
 });
 it("drops comments from EPUB XHTML, which forbids -- inside comments",async()=>{
  const book=await exportEpub(native,{title:"T",language:"en",identifier:"urn:uuid:00000000-0000-4000-8000-000000000000",modified:"2026-01-01T00:00:00Z"});
  if(!book.ok)throw Error(book.error);
  expect(codes(book)).toMatchObject({"html-comment":5});
 });
});
