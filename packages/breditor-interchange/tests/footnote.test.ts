import {fileURLToPath} from "node:url";
import {describe,it,expect} from "vitest";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
import {exportDocx} from "../src/docx.js";
import {exportEpub} from "../src/epub.js";
import {isFootnoteId,isFootnoteText} from "../src/footnote.js";
import {all,kids,parseXml,textContent,unzip} from "./docx_support.js";
// Runtime import keeps the rich-content source tree out of this package's typecheck program.
interface RichFootnotePredicates {isRichFootnoteText(value:unknown):boolean;isRichFootnoteId(value:unknown):boolean}
const richFootnoteModule=fileURLToPath(new URL("../../breditor-experimental-rich-content/src/footnote.ts",import.meta.url));
const rich=await import(/* @vite-ignore */ richFootnoteModule) as RichFootnotePredicates;
/** Parser-unit staging owner. Real native admission is covered by the Rust and rich-browser tests. */
function staging(footnotes:boolean){
 const owner:InterchangeOwner={supportsClipboardInterchange:()=>true,admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};},...(footnotes?{supportsFootnotes:()=>true}:{})};
 return createRichInterchange(owner);
}
type Result=ReturnType<ReturnType<typeof staging>["importHtml"]>;
type Run={text:string;note:string|undefined;bold:boolean};
function runs(value:Result):Run[]{
 if(!value.ok)throw Error(value.error);const out:Run[]=[];
 const walk=(node:any)=>{if(node.kind==="text")out.push({text:node.text,note:node.formats.find((f:any)=>f.type==="breditor-footnote/footnote")?.properties["breditor-footnote/text"],bold:node.formats.some((f:any)=>f.type==="breditor/strong")});else node.children.forEach(walk);};
 walk(JSON.parse(value.value.structuredJson).document.root);return out;
}
function ids(value:Result):string[]{
 if(!value.ok)throw Error(value.error);const out:string[]=[];
 const walk=(node:any)=>{if(node.kind==="text"){const id=node.formats.find((f:any)=>f.type==="breditor-footnote/footnote")?.properties["breditor-footnote/id"];if(id)out.push(id);}else node.children.forEach(walk);};
 walk(JSON.parse(value.value.structuredJson).document.root);return out;
}
const codes=(r:{readonly losses:readonly {readonly code:string;readonly count:number}[]})=>Object.fromEntries(r.losses.map(l=>[l.code,l.count]));
const doc=(children:unknown[])=>JSON.stringify({kind:"flow",document:{root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children}}});
const para=(children:unknown[],id="p")=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children});
const note=(id:string,text:string)=>({type:"breditor-footnote/footnote",properties:{"breditor-footnote/id":id,"breditor-footnote/text":text}});
const strong={type:"breditor/strong",properties:{}};
const run=(text:string,formats:unknown[]=[])=>({kind:"text",text,formats});
const source=doc([para([run("Claim"),run("s",[note("a","First source.")]),run(" and more"),run(".",[note("b","Second <note> & more.")])]),para([run("Next "),run("x",[strong,note("c","Third.")])],"q")]);

describe("opt-in footnote extension interchange",()=>{
 it("keeps the authoring policy identical to the rich-content copy (and Rust footnote_v1.rs)",()=>{
  for(const value of ["","a","Source."," a","a ","a\nb","a\u0007","\u202Ex","x\u2066","\u3000x","x".repeat(4096),"x".repeat(4097),"あ".repeat(1365),"あ".repeat(1366),"a\uD800",5,null])
   expect(isFootnoteText(value)).toBe(rich.isRichFootnoteText(value));
  for(const value of ["","a","n1","fn-1","a:b.c_d-e","-a",".a","a b","é","a".repeat(64),"a".repeat(65),5])
   expect(isFootnoteId(value)).toBe(rich.isRichFootnoteId(value));
 });
 it("exports a numbered sup/a marker after each anchor and one notes section with back-links",()=>{
  const html=staging(true).exportHtml(source);if(!html.ok)throw Error(html.error);
  expect(html.value).toBe('<p style="white-space:pre-wrap">Claims<sup id="fnref-1"><a href="#fn-1" role="doc-noteref">1</a></sup> and more.<sup id="fnref-2"><a href="#fn-2" role="doc-noteref">2</a></sup></p>'
   +'<p style="white-space:pre-wrap">Next <strong>x</strong><sup id="fnref-3"><a href="#fn-3" role="doc-noteref">3</a></sup></p>'
   +'<section class="footnotes" role="doc-endnotes"><ol><li id="fn-1"><p>First source. <a href="#fnref-1" role="doc-backlink">↩</a></p></li><li id="fn-2"><p>Second &lt;note&gt; &amp; more. <a href="#fnref-2" role="doc-backlink">↩</a></p></li><li id="fn-3"><p>Third. <a href="#fnref-3" role="doc-backlink">↩</a></p></li></ol></section>');
  expect(html.losses).toEqual([]);
 });
 it("round trips its own HTML: each note lands on the grapheme before its marker",()=>{
  const html=staging(true).exportHtml(source);if(!html.ok)throw Error(html.error);
  const back=staging(true).importHtml(html.value);
  expect(runs(back)).toEqual([{text:"Claim",note:undefined,bold:false},{text:"s",note:"First source.",bold:false},{text:" and more",note:undefined,bold:false},{text:".",note:"Second <note> & more.",bold:false},{text:"Next ",note:undefined,bold:false},{text:"x",note:"Third.",bold:true}]);
  expect(new Set(ids(back)).size).toBe(3);
  expect(back.losses).toEqual([]);
 });
 it("imports Pandoc, markdown-it-footnote and GitHub footnote markup",()=>{
  const pandoc='<p>Text<a href="#fn1" class="footnote-ref" id="fnref1" role="doc-noteref"><sup>1</sup></a> end.</p><section class="footnotes footnotes-end-of-document" role="doc-endnotes"><hr /><ol><li id="fn1"><p>Pandoc note.<a href="#fnref1" class="footnote-back" role="doc-backlink">↩︎</a></p></li></ol></section>';
  expect(runs(staging(true).importHtml(pandoc))).toEqual([{text:"Tex",note:undefined,bold:false},{text:"t",note:"Pandoc note.",bold:false},{text:" end.",note:undefined,bold:false}]);
  const markdownIt='<p>Here<sup class="footnote-ref"><a href="#fn1" id="fnref1">[1]</a></sup>.</p><hr class="footnotes-sep"><section class="footnotes"><ol class="footnotes-list"><li id="fn1" class="footnote-item"><p>markdown-it note. <a href="#fnref1" class="footnote-backref">↩︎</a></p></li></ol></section>';
  expect(runs(staging(true).importHtml(markdownIt))).toEqual([{text:"Her",note:undefined,bold:false},{text:"e",note:"markdown-it note.",bold:false},{text:".",note:undefined,bold:false}]);
  const github='<p>Gist<sup><a href="#user-content-fn-1" id="user-content-fnref-1" data-footnote-ref="" aria-describedby="footnote-label">1</a></sup></p><section data-footnotes="" class="footnotes"><h2 id="footnote-label" class="sr-only">Footnotes</h2><ol><li id="user-content-fn-1"><p>GitHub <strong>note</strong>. <a href="#user-content-fnref-1" data-footnote-backref="" class="data-footnote-backref" aria-label="Back to reference 1">↩</a></p></li></ol></section>';
  expect(runs(staging(true).importHtml(github))).toEqual([{text:"Gis",note:undefined,bold:false},{text:"t",note:"GitHub note.",bold:false}]);
 });
 it("reports markers without preceding text, notes outside the policy and unreferenced notes",()=>{
  const value=staging(true).importHtml(`<p><sup><a href="#n1">1</a></sup>start, ok<sup><a href="#n2">2</a></sup></p><section class="footnotes"><ol><li id="n1">orphan marker</li><li id="n2">${"x".repeat(4097)}</li><li id="n3">never referenced</li></ol></section>`);
  expect(runs(value)).toEqual([{text:"start, ok",note:undefined,bold:false}]);
  expect(codes(value)).toEqual({"removed-content":3});
 });
 it("keeps other owners exact: footnote markup imports as before",()=>{
  const html='<p>Claims<sup id="fnref-1"><a href="#fn-1" role="doc-noteref">1</a></sup></p><section class="footnotes" role="doc-endnotes"><ol><li id="fn-1"><p>Note.</p></li></ol></section>';
  const value=staging(false).importHtml(html);
  expect(runs(value).map(r=>r.note)).toEqual(runs(value).map(()=>undefined));
  expect(runs(value).map(r=>r.text).join("")).toContain("Note.");
 });
 it("exports GFM [^N] references and definitions and reimports them for footnote-capable owners",()=>{
  const md=staging(true).exportMarkdown(source);if(!md.ok)throw Error(md.error);
  expect(md.value).toBe("Claims[^1] and more\\.[^2]\n\nNext **x**[^3]\n\n[^1]: First source\\.\n[^2]: Second \\<note\\> \\& more\\.\n[^3]: Third\\.");
  expect(md.losses).toEqual([]);
  expect(runs(staging(true).importMarkdown(md.value))).toEqual([{text:"Claim",note:undefined,bold:false},{text:"s",note:"First source.",bold:false},{text:" and more",note:undefined,bold:false},{text:".",note:"Second <note> & more.",bold:false},{text:"Next ",note:undefined,bold:false},{text:"x",note:"Third.",bold:true}]);
  // Without the capability `[^1]` is literal text and the definition is an ordinary paragraph.
  const plain=runs(staging(false).importMarkdown("A[^1]\n\n[^1]: Note."));
  expect(plain.every(r=>r.note===undefined)).toBe(true);
  // An undefined label stays literal text.
  expect(runs(staging(true).importMarkdown("A[^x] b")).map(r=>r.text).join("")).toBe("A[^x] b");
 });
 it("keeps one numbering when a block falls back to HTML in Markdown",()=>{
  const mixed=doc([para([run("a"),run("b",[note("a","One.")])]),para([run("c",[{type:"breditor-inline/underline",properties:{}},note("b","Two.")])],"q")]);
  const md=staging(true).exportMarkdown(mixed);if(!md.ok)throw Error(md.error);
  expect(md.value).toBe('ab[^1]\n\n<p style="white-space:pre-wrap"><u>c</u><sup id="fnref-2"><a href="#fn-2" role="doc-noteref">2</a></sup></p>\n\n[^1]: One\\.\n[^2]: Two\\.');
  expect(runs(staging(true).importMarkdown(md.value)).map(r=>[r.text,r.note])).toEqual([["a",undefined],["b","One."],["c","Two."]]);
 });
 it("writes DOCX footnote references and word/footnotes.xml with separators, rels and content type",()=>{
  const body=JSON.stringify({format:"breditor/document",formatVersion:2,root:JSON.parse(source).document.root});
  const result=exportDocx(body);if(!result.ok)throw Error(result.error);expect(result.losses).toEqual([]);
  const files=unzip(result.value),read=(name:string)=>new TextDecoder().decode(files.find(file=>file.name===name)!.data);
  const xml=parseXml(read("word/document.xml"));
  const references=all(xml,"w:footnoteReference");expect(references.map(r=>r.attributes["w:id"])).toEqual(["1","2","3"]);
  expect(textContent(all(xml,"w:p")[0]!)).toBe("Claims and more.");
  const notes=parseXml(read("word/footnotes.xml")),entries=all(notes,"w:footnote");
  expect(entries.map(n=>[n.attributes["w:type"],n.attributes["w:id"]])).toEqual([["separator","-1"],["continuationSeparator","0"],[undefined,"1"],[undefined,"2"],[undefined,"3"]]);
  expect(entries.slice(2).map(n=>textContent(kids(n,"w:p")[0]!).trim())).toEqual(["First source.","Second <note> & more.","Third."]);
  expect(all(entries[2]!,"w:footnoteRef")).toHaveLength(1);
  expect(read("[Content_Types].xml")).toContain('PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"');
  expect(read("word/_rels/document.xml.rels")).toContain('Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"');
  expect(read("word/settings.xml")).toContain('<w:footnotePr><w:footnote w:id="-1"/><w:footnote w:id="0"/></w:footnotePr>');
  // A document without footnotes has no footnotes part.
  const plain=exportDocx(JSON.stringify({format:"breditor/document",formatVersion:2,root:JSON.parse(doc([para([run("x")])])).document.root}));if(!plain.ok)throw Error(plain.error);
  expect(unzip(plain.value).some(file=>file.name==="word/footnotes.xml")).toBe(false);
 });
 it("lists each EPUB content document's notes after its content",()=>{
  const body=JSON.stringify({format:"breditor/document",formatVersion:2,root:JSON.parse(source).document.root});
  const result=exportEpub(body,{title:"T",language:"en",identifier:"urn:uuid:5e1f3c2a-0000-4000-8000-000000000002",modified:"2026-11-29T12:00:00Z"});if(!result.ok)throw Error(result.error);
  const chapter=unzip(result.value).filter(file=>file.name.endsWith(".xhtml")).map(file=>new TextDecoder().decode(file.data)).find(text=>text.includes("doc-noteref"))!;
  expect(chapter).toContain('<sup id="fnref-1"><a href="#fn-1" role="doc-noteref">1</a></sup>');
  expect(chapter).toContain('<section class="footnotes" role="doc-endnotes"><ol><li id="fn-1">');
  parseXml(chapter);
 });
});
