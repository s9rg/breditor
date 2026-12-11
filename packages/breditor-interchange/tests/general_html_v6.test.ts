import {describe,it,expect} from "vitest";
import {createEmailProfile,createRichInterchange,exportEmailHtml,type InterchangeOwner} from "../src/index.js";
import {exportDocx} from "../src/docx.js";
import {exportOdt} from "../src/odt.js";
import {exportEpub} from "../src/epub.js";
import {unzip} from "./docx_support.js";
import {rootOf} from "./docx_import_support.js";
import {generalAttributeAdmitted,htmlStackClose,htmlStackEntries,isCanonicalStyle,isValidHtmlAttributes,isValidHtmlStack,mergeStartTag} from "../src/general_html.js";

/** Rich V6 General HTML Support (docs/RICH_LANGUAGE_V6.md slice 17) through the laws, HTML import and export,
 * Markdown, DOCX, ODT, EPUB and email. Parser-unit staging owners; native admission is covered by the Rust tests
 * (`rich_general_html_v6`, the `v6-general-html` goldens) and the rich-browser spec. */
const everything={elements:["abbr","acronym","article","aside","big","cite","details","div","font","kbd","section","small","span","summary","time"],attributes:["aria-*","class","data-*","datetime","id","lang","open","role","style","title"]};
type Policy={readonly elements:readonly string[];readonly attributes:readonly string[]}|null;
function owner(policy:Policy,supports=true):InterchangeOwner{
 return {supportsClipboardInterchange:()=>true,supportsTextLanguage:()=>true,supportsDetails:()=>true,
  ...(supports?{supportsGeneralHtml:()=>true,generalHtmlPolicy:()=>policy}:{}),
  admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
  validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}};
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J=any;
const codes=(r:{losses:readonly {code:string;count:number}[]})=>Object.fromEntries(r.losses.map(l=>[l.code,l.count]));
const el=(type:string,id:string,children:J[]=[],extra:Record<string,unknown>={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id,...extra},children});
const run=(text:string,formats:J[]=[])=>({kind:"text",text,formats});
const stack=(value:string)=>({type:"breditor/html-inline",properties:{"breditor/html-stack":value}});
const doc=(children:J[])=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children});
/** Kinds with their stored General HTML: blocks as `[kind, name?, attributes?, children]`, runs as `[text, stack?]`. */
const shape=(nodes:J[]):J[]=>nodes.map((node:J)=>{
 if(node.kind==="text"){const f=node.formats.find((x:J)=>x.type==="breditor/html-inline");return f?[node.text,f.properties["breditor/html-stack"]]:[node.text];}
 const p=node.properties,extra=[p["breditor/html-name"],p["breditor/html-attributes"]].filter(v=>v!==undefined);
 return [node.type.slice(9),...extra,shape(node.children)];
});
const body=[
 el("paragraph","p",[run("ab",[stack('<span class="k">')]),run("c")],{"breditor/html-attributes":'class="lead" style="margin-left: 2em"'}),
 el("html-block","s",[el("paragraph","sp",[run("Inside")]),el("html-block","a",[el("paragraph","ap",[run("Deep",[stack('<abbr title="T">')])])],{"breditor/html-name":"aside"})],{"breditor/html-name":"section","breditor/html-attributes":'data-x="1" role="note"'}),
 el("html-block","c",[el("paragraph","cp",[run("Old",[stack('<font class="f">')])])],{"breditor/html-name":"div"}),
 el("bullet-list","l",[el("list-item","li",[el("paragraph","lp",[run("Item")])],{"breditor/html-attributes":'data-i="1"'})],{"breditor/html-attributes":'class="l"'}),
];
const flow=JSON.stringify({kind:"flow",document:{root:doc(body)}});

describe("rich V6 General HTML: laws",()=>{
 it("admits the sealed attributes with their value laws",()=>{
  expect(generalAttributeAdmitted("span","class","a b-c")).toBe(true);
  expect(generalAttributeAdmitted("span","class","a  b")).toBe(false);
  expect(generalAttributeAdmitted("span","data-breditor-x","1")).toBe(false);
  expect(generalAttributeAdmitted("p","id","intro")).toBe(true);
  for(const reserved of ["bm-intro","toc-1","fn-a","fnref-a"])expect(generalAttributeAdmitted("p","id",reserved)).toBe(false);
  expect(generalAttributeAdmitted("span","data-rich","1")).toBe(false);
  expect(generalAttributeAdmitted("span","aria-labelledby","x")).toBe(false);
  expect(generalAttributeAdmitted("span","aria-label","x")).toBe(true);
  expect(generalAttributeAdmitted("span","datetime","2026")).toBe(false);
  expect(generalAttributeAdmitted("time","datetime","2026-12-11")).toBe(true);
  expect(generalAttributeAdmitted("q","cite","https://example.com/")).toBe(true);
  expect(generalAttributeAdmitted("q","cite","javascript:alert(1)")).toBe(false);
  expect(generalAttributeAdmitted("details","open","")).toBe(true);
  expect(generalAttributeAdmitted("span","onclick","x")).toBe(false);
  expect(generalAttributeAdmitted("td","colspan","1001")).toBe(false);
 });
 it("keeps only canonical style from the property and function lists",()=>{
  expect(isCanonicalStyle("margin-left: 2em; border: 1px solid rgb(1, 2, 3)")).toBe(true);
  for(const bad of ["margin-left:2em","color: red","margin: 1em; margin: 2em","width: url(x)","width: expression(1)","width: 1em;"])expect(isCanonicalStyle(bad)).toBe(false);
 });
 it("checks canonical attribute lists and inline stacks",()=>{
  expect(isValidHtmlAttributes("p",'class="a" id="b"')).toBe(true);
  expect(isValidHtmlAttributes("p",'id="b" class="a"')).toBe(false);
  expect(isValidHtmlAttributes("p",'class="a"  id="b"')).toBe(false);
  expect(isValidHtmlAttributes("p",'title="a &amp; b"')).toBe(true);
  expect(isValidHtmlAttributes("p",'title="a & b"')).toBe(false);
  expect(isValidHtmlStack('<span class="a"><kbd>')).toBe(true);
  expect(htmlStackEntries('<span class="a"><kbd>')).toEqual([["span",'class="a"'],["kbd",""]]);
  expect(htmlStackClose('<span class="a"><kbd>')).toBe("</kbd></span>");
  for(const bad of ["<div>","<span >","<b>","<span><span><span><span><span>","span"])expect(isValidHtmlStack(bad)).toBe(false);
 });
 it("merges stored attributes after the native ones, skipping same-name attributes",()=>{
  expect(mergeStartTag('<p style="a:b">x</p>',"p",'class="c" style="margin: 0"')).toEqual(['<p style="a:b;margin: 0" class="c">x</p>',0]);
  expect(mergeStartTag('<p>x</p>',"p",'style="margin: 0"')).toEqual(['<p style="margin: 0">x</p>',0]);
  expect(mergeStartTag('<td colspan="2">x</td>',"td",'colspan="3" title="t"')).toEqual(['<td colspan="2" title="t">x</td>',1]);
  expect(mergeStartTag('<pre><code>x</code></pre>',"p",'class="c"')).toEqual(['<pre><code>x</code></pre>',0]);
 });
});

describe("rich V6 General HTML: HTML",()=>{
 it("exports stored elements and attributes and imports them back under the host policy",()=>{
  const adapter=createRichInterchange(owner(everything));
  const html=adapter.exportHtml(flow);if(!html.ok)throw Error(html.error);
  expect(html.value).toBe('<p style="white-space:pre-wrap;margin-left: 2em" class="lead"><span class="k">ab</span>c</p>'
   +'<section data-x="1" role="note"><p style="white-space:pre-wrap">Inside</p><aside><p style="white-space:pre-wrap"><abbr title="T">Deep</abbr></p></aside></section>'
   +'<div><p style="white-space:pre-wrap"><font class="f">Old</font></p></div>'
   +'<ul class="l"><li data-i="1"><p style="white-space:pre-wrap">Item</p></li></ul>');
  expect(codes(html)).toEqual({});
  const back=adapter.importHtml(html.value);if(!back.ok)throw Error(back.error);
  expect(codes(back)).toEqual({});
  expect(shape(rootOf(back).children)).toEqual(shape(body));
 });
 it("imports nothing General HTML without a policy, and reports what the policy refuses",()=>{
  const source='<section class="s" onclick="x"><p class="p" title="t">a<span class="k" data-breditor-x="1">b</span><kbd>c</kbd></p></section>';
  for(const plain of [createRichInterchange(owner(null)),createRichInterchange(owner(everything,false))]){
   const back=plain.importHtml(source);if(!back.ok)throw Error(back.error);
   expect(shape(rootOf(back).children)).toEqual([["paragraph",[["ab"],["c"]]]]);
  }
  const narrow=createRichInterchange(owner({elements:["section","span"],attributes:["class"]}));
  const back=narrow.importHtml(source);if(!back.ok)throw Error(back.error);
  expect(shape(rootOf(back).children)).toEqual([["html-block","section",'class="s"',[["paragraph",'class="p"',[["a"],["b",'<span class="k">'],["c"]]]]]]);
  // `onclick`, `title` and the editor's own `data-breditor-*` stay unsupported attributes.
  expect(codes(back)["unsupported-attribute"]).toBe(3);
 });
 it("keeps native meaning first: underline, strike, text language and table geometry",()=>{
  const adapter=createRichInterchange(owner({elements:["span","u","s","del"],attributes:["class","lang","style"]}));
  const back=adapter.importHtml('<p lang="de" style="line-height:150%;margin-top: 1em"><u>u</u><s>s</s><span>plain</span><del>d</del></p>');if(!back.ok)throw Error(back.error);
  const paragraph=rootOf(back).children[0];
  expect(paragraph.properties["breditor/html-attributes"]).toBe('style="margin-top: 1em"');
  expect(paragraph.properties["breditor/line-height-percent"]).toBe(150);
  expect(shape(paragraph.children)).toEqual([["u"],["s"],["plain"],["d"]]);
  expect(paragraph.children[3].formats.map((f:J)=>f.type)).toContain("breditor-inline/strike");
  expect(paragraph.children[3].formats.some((f:J)=>f.type==="breditor/html-inline")).toBe(false);
  expect(paragraph.children[0].formats.map((f:J)=>f.type)).toContain("breditor-inline/underline");
  expect(paragraph.children[0].formats.map((f:J)=>f.type)).toContain("breditor/text-language");
 });
 it("keeps a General HTML details whose summary holds blocks; a native one stays native",()=>{
  const adapter=createRichInterchange(owner(everything));
  const back=adapter.importHtml('<details open=""><summary><p>More</p></summary><p>Hidden</p></details><details><summary>Native</summary><p>Body</p></details>');if(!back.ok)throw Error(back.error);
  expect(shape(rootOf(back).children)).toEqual([
   ["html-block","details",'open=""',[["html-block","summary",[["paragraph",[["More"]]]]],["paragraph",[["Hidden"]]]]],
   ["details",[["details-summary",[["Native"]]],["paragraph",[["Body"]]]]]]);
 });
 it("drops an inline element past the stack depth with its attributes reported",()=>{
  const adapter=createRichInterchange(owner(everything));
  const back=adapter.importHtml('<p><span class="a"><abbr><kbd><small><cite>deep</cite></small></kbd></abbr></span></p>');if(!back.ok)throw Error(back.error);
  expect(shape(rootOf(back).children)).toEqual([["paragraph",[["deep",'<span class="a"><abbr><kbd><small>']]]]);
  expect(codes(back)["unsupported-element"]).toBe(1);
 });
});

describe("rich V6 General HTML: Markdown, DOCX, ODT, EPUB and email",()=>{
 const native=JSON.stringify({format:"breditor/document",formatVersion:2,root:doc(body)});
 it("writes General HTML blocks as HTML in Markdown",()=>{
  const md=createRichInterchange(owner(everything)).exportMarkdown(flow);if(!md.ok)throw Error(md.error);
  expect(md.value.split("\n\n")[0]).toBe('<p style="white-space:pre-wrap;margin-left: 2em" class="lead"><span class="k">ab</span>c</p>');
  expect(codes(md)["markdown-feature"]).toBe(4);
 });
 it("keeps the text and drops the markup in DOCX and ODT with html-feature",()=>{
  const word=exportDocx(native);if(!word.ok)throw Error(word.error);
  expect(codes(word)["html-feature"]).toBeGreaterThanOrEqual(5);
  const xml=new TextDecoder().decode(new Map(unzip(word.value).map(file=>[file.name,file.data])).get("word/document.xml"));
  expect(xml.replace(/<[^>]+>/g,"")).toContain("Deep");
  const odt=exportOdt(native);if(!odt.ok)throw Error(odt.error);
  expect(codes(odt)["html-feature"]).toBeGreaterThanOrEqual(5);
 });
 it("keeps XHTML elements in EPUB and drops the obsolete ones",async()=>{
  const book=await exportEpub(native,{title:"T",language:"en",identifier:"urn:uuid:00000000-0000-4000-8000-000000000000",modified:"2026-01-01T00:00:00Z"});
  if(!book.ok)throw Error(book.error);
  expect(codes(book)).toMatchObject({"html-feature":1});
  const chapter=new TextDecoder().decode(unzip(book.value).find(file=>file.name.endsWith(".xhtml")&&!file.name.endsWith("nav.xhtml"))!.data);
  expect(chapter).toContain('<section data-x="1" role="note">');
  expect(chapter).not.toContain("<font");expect(chapter).toContain("Old");
 });
 it("drops General HTML from email unless the profile enables it",()=>{
  const plain=exportEmailHtml(owner(everything),flow);if(!plain.ok)throw Error(plain.error);
  expect(plain.value).not.toContain("<section");expect(plain.value).not.toContain('class="');expect(plain.value).toContain("Deep");
  expect(codes(plain)["html-feature"]).toBeGreaterThanOrEqual(6);
  const kept=exportEmailHtml(owner(everything),flow,{generalHtml:true});if(!kept.ok)throw Error(kept.error);
  expect(kept.value).toContain('<section data-x="1" role="note">');expect(codes(kept)["html-feature"]).toBeUndefined();
  const profile=createEmailProfile({features:{generalHtml:true}});if(!profile.ok)throw Error("profile");
  expect(profile.profile.controls).toContain("html-block");
  const fromProfile=profile.profile.exportHtml(owner(everything),flow);if(!fromProfile.ok)throw Error(fromProfile.error);
  expect(fromProfile.value).toContain("<abbr");
  expect(createEmailProfile().ok&&(createEmailProfile() as J).profile.features.generalHtml).toBe(false);
 });
});
