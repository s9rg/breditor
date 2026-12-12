import {describe,it,expect} from "vitest";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
import {isXrefCached,parseXrefTarget,xrefAnchors,xrefFromAnchor,xrefOf} from "../src/xrefs.js";
import * as rich from "../../breditor-experimental-rich-content/src/xrefs.js";
import {rootOf} from "./docx_import_support.js";

/** Rich V6 cross-references (docs/RICH_LANGUAGE_V6.md slice 20) through HTML and Markdown. Parser-unit staging owners:
 * V6 (`supportsCrossReferences`, with bookmarks) and an older owner; native admission is covered by the Rust tests. */
function owner(xrefs:boolean):InterchangeOwner{
 return {supportsClipboardInterchange:()=>true,supportsBookmarks:()=>true,supportsInlineBookmarks:()=>true,...(xrefs?{supportsCrossReferences:()=>true}:{}),
  admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
  validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}};
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J=any;
const xref=(target:string,display:number,cached:string)=>({type:"breditor/cross-reference",properties:{"breditor/xref-target":target,"breditor/xref-display":display,"breditor/xref-cached":cached}});
const strong={type:"breditor/strong",properties:{}};
const run=(text:string,formats:J[]=[])=>({kind:"text",text,formats});
const block=(type:string,id:string,children:J[],extra:Record<string,unknown>={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id,...extra},children});
const doc=(children:J[])=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children});
const report=doc([
 block("heading","h",[run("Results")],{"breditor/level":1}),
 block("paragraph","p",[run("See "),run("Results",[xref("heading:h",1,"Results"),strong]),run(", "),run("here",[xref("bookmark:spot",1,"here")]),run(" and "),run("Gone",[xref("heading:gone",1,"Gone")]),run(".")]),
 block("paragraph","q",[run("Anchor ",[]),run("here",[{type:"breditor/bookmark-anchor",properties:{"breditor/name":"spot"}}])]),
]);
const clipboard=(root:J)=>JSON.stringify({kind:"flow",document:{root}});
const strip=(node:J):J=>node.kind==="text"?node:{type:node.type,properties:Object.fromEntries(Object.entries(node.properties).filter(([k])=>k!=="breditor/block-id")),children:node.children.map(strip)};

describe("rich V6 cross-references",()=>{
 it("keeps the reference laws identical to the rich-content package",()=>{
  const samples=["heading:h","bookmark:spot","bookmark:1x","note:n-1","note:N","caption:t.1","page:1","heading:",":x","x".repeat(1025),"","a\nb","\ud800"];
  for(const value of samples){
   expect(parseXrefTarget(value),value).toEqual(rich.parseRichXrefTarget(value));
   expect(isXrefCached(value),value).toBe(rich.isRichXrefCached(value));
  }
  const literal=xref("heading:h",2,"1");
  expect(xrefOf(literal)).toEqual({target:"heading:h",display:2,cached:"1"});
  expect(rich.crossReferenceOf(literal)).toEqual({target:{kind:"heading",id:"h"},display:2,cached:"1"});
  expect(xrefOf({...literal,properties:{...literal.properties,"breditor/xref-display":0}})).toBeUndefined();
 });
 it("exports anchors to the targets, reports a dangling one, and round-trips on a V6 owner",()=>{
  const html=createRichInterchange(owner(true)).exportHtml(clipboard(report));if(!html.ok)throw Error(html.error);
  expect(html.losses.map(loss=>loss.code)).toEqual(["cross-reference-dangling"]);
  expect(html.value).toContain('<h1 id="toc-h"');
  expect(html.value).toContain('<a href="#toc-h" data-xref="heading:h" data-xref-display="1"><strong>Results</strong></a>');
  expect(html.value).toContain('<a href="#bm-spot" data-xref="bookmark:spot" data-xref-display="1">here</a>');
  expect(html.value).toContain('<a data-xref="heading:gone" data-xref-display="1">Gone</a>');
  const imported=createRichInterchange(owner(true)).importHtml(html.value);
  expect(imported.ok&&imported.losses).toEqual([]);
  const back=rootOf(imported);
  // The heading target follows the imported heading identity; the derived `toc-` id is not a bookmark.
  const heading=back.children[0];
  expect(heading.properties["breditor/bookmark"]).toBeUndefined();
  const retarget=(node:J):J=>node.kind==="text"?{...node,formats:node.formats.map((f:J)=>f.properties["breditor/xref-target"]==="heading:h"?{...f,properties:{...f.properties,"breditor/xref-target":`heading:${heading.properties["breditor/block-id"]}`}}:f)}:{...node,children:node.children.map(retarget)};
  expect(back.children.map(strip)).toEqual(report.children.map(retarget).map(strip));
 });
 it("keeps cached text as ordinary text on an older owner and outside the law",()=>{
  const html=createRichInterchange(owner(true)).exportHtml(clipboard(report));if(!html.ok)throw Error(html.error);
  const text=JSON.stringify(rootOf(createRichInterchange(owner(false)).importHtml(html.value)));
  expect(text).not.toContain("cross-reference");expect(text).toContain("Results");expect(text).toContain("Gone");
  expect(xrefFromAnchor("a",n=>({"data-xref":"page:1","data-xref-display":"1"} as Record<string,string>)[n],"x")).toBeUndefined();
  expect(xrefFromAnchor("a",n=>({"data-xref":"heading:h","data-xref-display":"5"} as Record<string,string>)[n],"x")).toBeUndefined();
  expect(xrefFromAnchor("span",n=>({"data-xref":"heading:h","data-xref-display":"1"} as Record<string,string>)[n],"x")).toBeUndefined();
 });
 it("anchors captioned tables and figures only when a reference names them",()=>{
  const table=block("table","t",[block("paragraph","c",[run("Totals")])],{"breditor/table-id":"tbl"});
  const bare=block("table","u",[],{"breditor/table-id":"bare"});
  const figure=block("image","i",[block("paragraph","ic",[run("Map")])],{"breditor/image-id":"img"});
  const refs=block("paragraph","r",[run("T",[xref("caption:tbl",2,"T")]),run("B",[xref("caption:bare",2,"B")]),run("M",[xref("caption:img",1,"M")])]);
  const {anchors,captions}=xrefAnchors([refs,table,bare,figure],true);
  expect([...captions]).toEqual(["tbl","img"]);
  expect(anchors.get("caption:tbl")).toBe("xref-tbl");expect(anchors.has("caption:bare")).toBe(false);
 });
 it("writes Markdown with cached text and a bookmark link",()=>{
  const md=createRichInterchange(owner(true)).exportMarkdown(clipboard(report));if(!md.ok)throw Error(md.error);
  // A bookmark reference becomes the internal link `#bm-spot`, which Markdown already writes as an HTML paragraph.
  expect(md.value).toContain('See <strong>Results</strong>, <a href="#bm-spot">here</a> and Gone.');
  expect(md.value).not.toContain("data-xref");
  const plain=createRichInterchange(owner(true)).exportMarkdown(clipboard(doc([block("paragraph","p",[run("See "),run("1.2",[xref("heading:h",2,"1.2")]),run(".")])])));
  if(!plain.ok)throw Error(plain.error);
  expect(plain.value.trim()).toBe("See 1\\.2\\.");
  expect(md.losses.filter(loss=>loss.code==="markdown-feature").length).toBeGreaterThan(0);
 });
});
