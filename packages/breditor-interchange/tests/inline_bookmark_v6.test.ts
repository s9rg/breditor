import {describe,it,expect} from "vitest";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
import {exportDocx} from "../src/docx.js";
import {importDocx} from "../src/docx_import.js";
import {unzip} from "./docx_support.js";
import {docx,para as wp,rootOf,run as wr,stagingOwner} from "./docx_import_support.js";

/** Rich V6 inline bookmarks (`breditor/bookmark-anchor`) through HTML, Markdown and DOCX. Parser-unit staging
 * owners; native admission is covered by the Rust tests. */
function owner(inline:boolean):InterchangeOwner{
 return {supportsClipboardInterchange:()=>true,supportsBookmarks:()=>true,...(inline?{supportsInlineBookmarks:()=>true}:{}),
  admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
  validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}};
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J=any;
const anchor=(name:string)=>({type:"breditor/bookmark-anchor",properties:{"breditor/name":name}});
const strong={type:"breditor/strong",properties:{}};
const link={type:"breditor-inline/link",properties:{"breditor-inline/href":"#terms","breditor-inline/new-window":false}};
const t=(text:string,...formats:unknown[])=>({kind:"text",text,formats});
const para=(id:string,children:unknown[])=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children});
const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children:[
 para("p",[t("See "),t("the ",anchor("terms")),t("clause",anchor("terms"),strong),t(" and "),t("again",anchor("terms"))]),
 para("q",[t("Read "),t("it",link)])]};
const clipboard=JSON.stringify({kind:"flow",document:{root}});
/** Runs as `text` or `{text,anchor}` (other formats dropped). */
const runs=(node:J):unknown[]=>node.children.map((r:J)=>{const name=r.formats.find((f:J)=>f.type==="breditor/bookmark-anchor")?.properties["breditor/name"];return name===undefined?r.text:{text:r.text,anchor:name};});

describe("rich V6 inline bookmarks: HTML and Markdown",()=>{
 it("writes one id span around the first stretch, links to it, and re-imports the anchor into V6",()=>{
  const html=createRichInterchange(owner(true)).exportHtml(clipboard);
  if(!html.ok)throw Error(html.error);
  expect(html.value).toContain('See <span id="bm-terms">the <strong>clause</strong></span> and again</p>');
  expect(html.value).toContain('<a href="#bm-terms">it</a>');
  expect(html.losses).toEqual([]);
  const back=createRichInterchange(owner(true)).importHtml(html.value);
  if(!back.ok)throw Error(back.error);
  const blocks=JSON.parse(back.value.structuredJson).document.root.children;
  expect(runs(blocks[0])).toEqual(["See ",{text:"the ",anchor:"terms"},{text:"clause",anchor:"terms"}," and again"]);
  expect(blocks[1].children[1].formats).toEqual([link]);
  expect(back.losses).toEqual([]);
 });
 it("an older owner keeps the text only; a name a block bookmark took stays text",()=>{
  const old=createRichInterchange(owner(false)).importHtml('<p>See <span id="bm-terms">the clause</span></p>');
  if(!old.ok)throw Error(old.error);
  expect(runs(JSON.parse(old.value.structuredJson).document.root.children[0])).toEqual(["See the clause"]);
  // Only this exporter's `bm-` ids: a page's own span ids stay plain text.
  const page=createRichInterchange(owner(true)).importHtml('<p>Our <span id="History">history</span></p>');
  if(!page.ok)throw Error(page.error);
  expect(runs(JSON.parse(page.value.structuredJson).document.root.children[0])).toEqual(["Our history"]);
  const taken=createRichInterchange(owner(true)).importHtml('<p id="bm-x">A</p><p>B <span id="bm-x">c</span></p>');
  if(!taken.ok)throw Error(taken.error);
  const blocks=JSON.parse(taken.value.structuredJson).document.root.children;
  expect(blocks[0].properties["breditor/bookmark"]).toBe("x");expect(runs(blocks[1])).toEqual(["B c"]);
 });
 it("Markdown keeps a paragraph with an anchor as HTML",()=>{
  const markdown=createRichInterchange(owner(true)).exportMarkdown(clipboard);
  if(!markdown.ok)throw Error(markdown.error);
  expect(markdown.value).toContain('<span id="bm-terms">');
 });
});

describe("rich V6 inline bookmarks: DOCX",()=>{
 it("wraps the first stretch in w:bookmarkStart/End, links with w:anchor, and imports the range back as an anchor",async()=>{
  const word=exportDocx(JSON.stringify({format:"breditor/document",formatVersion:2,root}));
  if(!word.ok)throw Error(word.error);
  const xml=new TextDecoder().decode(unzip(word.value).find(file=>file.name==="word/document.xml")!.data);
  expect(xml).toMatch(/<w:bookmarkStart w:id="\d+" w:name="terms"\/><w:r><w:t xml:space="preserve">the <\/w:t><\/w:r><w:r>.*?clause.*?<\/w:r><w:bookmarkEnd w:id="\d+"\/>/u);
  expect(xml.match(/w:name="terms"/gu)).toHaveLength(1);
  expect(xml).toContain('w:anchor="terms"');
  expect(word.losses).toEqual([]);
  const staged=stagingOwner();(staged.owner as {supportsInlineBookmarks?:()=>boolean}).supportsInlineBookmarks=()=>true;
  const back=rootOf(await importDocx(staged.owner,word.value));
  expect(runs(back.children[0])).toEqual(["See ",{text:"the ",anchor:"terms"},{text:"clause",anchor:"terms"}," and again"]);
  expect(back.children[0].properties["breditor/bookmark"]).toBeUndefined();
  expect(back.children[1].children[1].formats).toEqual([link]);
  // An older owner makes the partial range a block bookmark (the V4 behaviour).
  const old=rootOf(await importDocx(stagingOwner().owner,word.value));
  expect(old.children[0].properties["breditor/bookmark"]).toBe("terms");
 });
});

describe("rich V6 inline bookmarks: DOCX edges",()=>{
 const inlineOwner=()=>{const staged=stagingOwner();(staged.owner as {supportsInlineBookmarks?:()=>boolean}).supportsInlineBookmarks=()=>true;return staged.owner;};
 it("opens the bookmark at the first written piece when an empty piece leads the stretch",()=>{
  const lead={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children:[para("p",[t("See "),t("",anchor("terms")),t("clause",anchor("terms"))])]};
  const word=exportDocx(JSON.stringify({format:"breditor/document",formatVersion:2,root:lead}));
  if(!word.ok)throw Error(word.error);
  const xml=new TextDecoder().decode(unzip(word.value).find(file=>file.name==="word/document.xml")!.data);
  expect(xml).toMatch(/<w:bookmarkStart w:id="\d+" w:name="terms"\/><w:r>.*?clause.*?<\/w:r><w:bookmarkEnd w:id="\d+"\/>/u);
 });
 it("a range ending inside a ruby base stays a block bookmark",async()=>{
  const body=wp(`<w:bookmarkStart w:id="1" w:name="x"/>${wr("ab")}<w:r><w:ruby><w:rubyPr/><w:rt><w:r><w:t>k</w:t></w:r></w:rt><w:rubyBase>${wr("c")}<w:bookmarkEnd w:id="1"/>${wr("d")}</w:rubyBase></w:ruby></w:r>${wr("ef")}`);
  const back=rootOf(await importDocx(inlineOwner(),docx({body})));
  expect(JSON.stringify(back)).not.toContain("breditor/bookmark-anchor");
  expect(back.children[0].properties["breditor/bookmark"]).toBe("x");
 });
 it("a partial range in a code paragraph stays a block bookmark",async()=>{
  const body=wp(`${wr("a")}<w:bookmarkStart w:id="1" w:name="snippet"/>${wr("b")}<w:bookmarkEnd w:id="1"/>${wr("c")}`,'<w:pStyle w:val="BreditorCodeBlock"/>');
  const back=rootOf(await importDocx(inlineOwner(),docx({body})));
  expect(back.children[0].type).toBe("breditor/code-block");
  expect(back.children[0].properties["breditor/bookmark"]).toBe("snippet");
 });
});
