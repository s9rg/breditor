import {describe,it,expect} from "vitest";
import {createRichInterchange,exportEmailHtml,type InterchangeOwner} from "../src/index.js";
import {exportDocx} from "../src/docx.js";
import {importDocx} from "../src/docx_import.js";
import {exportOdt} from "../src/odt.js";
import {exportEpub} from "../src/epub.js";
import {unzip} from "./docx_support.js";
import {docx,para,rootOf,run} from "./docx_import_support.js";

/** Rich V6 footnotes and endnotes (docs/RICH_LANGUAGE_V6.md slice 18) through HTML, Markdown, DOCX, ODT, EPUB and email
 * export, and HTML (native, Word, Google Docs), Markdown and DOCX import. Parser-unit staging owners; the byte-identical
 * Rust HTML/Markdown output is pinned by the `v6-notes` goldens and native admission by `rich_notes_v6`. */
function owner(notes=true,footnotes=false):InterchangeOwner{
 return {supportsClipboardInterchange:()=>true,...(notes?{supportsNotes:()=>true}:{}),...(footnotes?{supportsFootnotes:()=>true}:{}),
  admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
  validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}};
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J=any;
const codes=(r:{losses:readonly {code:string;count:number}[]})=>Object.fromEntries(r.losses.map(l=>[l.code,l.count]));
const el=(type:string,id:string,children:J[]=[],extra:Record<string,unknown>={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id,...extra},children});
const t=(text:string,formats:J[]=[])=>({kind:"text",text,formats});
const ref=(id:string,kind:1|2)=>({type:"breditor/note-reference",properties:{"breditor/note-id":id,"breditor/note-kind":kind}});
const p=(id:string,...children:J[])=>el("paragraph",id,children);
const note=(id:string,kind:1|2,...body:J[])=>el("note",`note-${id}`,body,{"breditor/note-id":id,"breditor/note-kind":kind});
const notes=(...children:J[])=>el("notes","breditor-notes",children);
const doc=(children:J[])=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children});
const flow=(children:J[])=>JSON.stringify({kind:"flow",document:{root:doc(children)}});
const body=[
 p("p1",t("Claim"),t(".",[ref("a",1)]),t(" again"),t("!",[ref("a",1)])),
 p("p2",t("Later"),t("?",[ref("b",2)]),t(" gone"),t(";",[ref("x",1)])),
 notes(note("a",1,p("ap",t("Source "),t("A",[{type:"breditor/strong",properties:{}}]))),note("b",2,p("bp",t("End B"))),note("u",1,p("up",t("Unused")))),
];
const source=flow(body);
/** Notes and their references as `[text, id, kind]` runs and `[id, kind, text]` bodies (ids as imported). */
const shape=(root:J)=>{
 const runs:J[]=[],bodies:J[]=[];
 const text=(n:J):string=>n.kind==="text"?n.text:n.children.map(text).join("|");
 const walk=(n:J)=>{if(n.kind==="text"){const r=n.formats.find((f:J)=>f.type==="breditor/note-reference");if(r)runs.push([n.text,r.properties["breditor/note-id"],r.properties["breditor/note-kind"]]);return;}
  if(n.type==="breditor/note")bodies.push([n.properties["breditor/note-id"],n.properties["breditor/note-kind"],n.children.map(text).join("/")]);n.children.forEach(walk);};
 walk(root);return {runs,bodies};
};

describe("rich V6 notes: HTML and Markdown export",()=>{
 it("writes markers, note sections with back-links and reports dangling and unreferenced notes",()=>{
  const html=createRichInterchange(owner()).exportHtml(source);if(!html.ok)throw Error(html.error);
  expect(html.value).toContain('Claim.<sup id="fnref-note-1"><a href="#fn-note-1" role="doc-noteref">1</a></sup> again!<sup id="fnref-note-1-2"><a href="#fn-note-1" role="doc-noteref">1</a></sup>');
  expect(html.value).toContain('gone;<sup><a role="doc-noteref">?</a></sup>');
  expect(html.value).toContain('<section role="doc-footnotes"><ol><li id="fn-note-1"><p style="white-space:pre-wrap">Source <strong>A</strong></p><p><a href="#fnref-note-1" role="doc-backlink">↩</a> <a href="#fnref-note-1-2" role="doc-backlink">↩</a></p></li></ol></section><section role="doc-endnotes"><ol><li id="fn-endnote-1">');
  expect(html.value).not.toContain("Unused");
  expect(codes(html)).toEqual({"note-dangling":1,"note-unreferenced":1});
 });
 it("writes GFM footnotes when every footnote body is one simple paragraph, HTML otherwise",()=>{
  const md=createRichInterchange(owner()).exportMarkdown(source);if(!md.ok)throw Error(md.error);
  expect(md.value).toContain("Claim\\.[^note-1] again\\![^note-1]");
  expect(md.value).toContain('[^note-1]: Source **A**');
  expect(md.value).toContain('<section role="doc-endnotes">');
  const multi=flow([p("p",t("One"),t("1",[ref("m",1)])),notes(note("m",1,p("m1",t("First")),p("m2",t("Second"))))]);
  const fallback=createRichInterchange(owner()).exportMarkdown(multi);if(!fallback.ok)throw Error(fallback.error);
  expect(fallback.value).toContain('One1<sup id="fnref-note-1"><a href="#fn-note-1" role="doc-noteref">1</a></sup>');
  expect(fallback.value).toContain('<section role="doc-footnotes">');expect(fallback.value).not.toContain("[^");
  expect(codes(fallback)["markdown-feature"]).toBe(2);
 });
 it("keeps markers and note sections in email HTML with the fixed decoration",()=>{
  const mail=exportEmailHtml(owner(),source);if(!mail.ok)throw Error(mail.error);
  expect(mail.value).toMatch(/<sup id="fnref-note-1"><a style="[^"]+" href="#fn-note-1" role="doc-noteref">1<\/a><\/sup>/);
  expect(mail.value).toMatch(/<div role="doc-footnotes" style="[^"]*"><ol style="[^"]*"><li style="[^"]*" id="fn-note-1">/);
  expect(mail.value).toContain('role="doc-endnotes"');
  expect(codes(mail)).toEqual({"note-dangling":1,"note-unreferenced":1});
 });
});

describe("rich V6 notes: HTML and Markdown import",()=>{
 it("imports the native sections as rich notes and round-trips the export",()=>{
  const x=createRichInterchange(owner()),html=x.exportHtml(source);if(!html.ok)throw Error(html.error);
  const back=x.importHtml(html.value);
  const {runs,bodies}=shape(rootOf(back));
  // The dangling reference stays dangling (a fresh id with no note).
  expect(runs).toEqual([[".","n1",1],["!","n1",1],["?","n2",2],[";","n3",1]]);
  expect(bodies).toEqual([["n1",1,"Source |A"],["n2",2,"End B"]]);
  const root=rootOf(back);expect(root.children.at(-1).properties["breditor/block-id"]).toBe("breditor-notes");
  expect(JSON.stringify(root)).not.toContain("breditor-inline/superscript");expect(codes(back)).toEqual({});
 });
 it("imports Word HTML footnotes and endnotes",()=>{
  const word=`<p class=MsoNormal>Text<a style='mso-footnote-id:ftn1' href="#_ftn1" name="_ftnref1" title=""><span class=MsoFootnoteReference><span style='mso-special-character:footnote'><![if !supportFootnotes]><span class=MsoFootnoteReference>[1]</span><![endif]></span></span></a> and end<a style='mso-endnote-id:edn1' href="#_edn1" name="_ednref1" title=""><span class=MsoEndnoteReference>[i]</span></a>.</p>
<div style='mso-element:footnote-list'><![if !supportFootnotes]><br clear=all><hr align=left size=1 width="33%"><![endif]>
<div style='mso-element:footnote' id=ftn1><p class=MsoFootnoteText><a style='mso-footnote-id:ftn1' href="#_ftnref1" name="_ftn1" title=""><span class=MsoFootnoteReference>[1]</span></a> Word <b>note</b>.</p></div></div>
<div style='mso-element:endnote-list'><div style='mso-element:endnote' id=edn1><p class=MsoEndnoteText><a style='mso-endnote-id:edn1' href="#_ednref1" name="_edn1" title=""><span class=MsoEndnoteReference>[i]</span></a> End note.</p></div></div>`;
  const {runs,bodies}=shape(rootOf(createRichInterchange(owner()).importHtml(word)));
  expect(runs).toEqual([["t","n1",1],["d","n2",2]]);
  expect(bodies).toEqual([["n1",1,"Word |note|."],["n2",2,"End note."]]);
 });
 it("imports Google Docs footnotes, a reference with no text before it, and Markdown footnotes",()=>{
  const google='<p><span>Doc text</span><sup><a href="#ftnt1" id="ftnt_ref1">[1]</a></sup><span> more</span></p><p><sup><a href="#ftnt2" id="ftnt_ref2">[2]</a></sup>Lead</p><hr><div><p><a href="#ftnt_ref1" id="ftnt1">[1]</a><span>&nbsp;Google note</span></p></div><div><p><a href="#ftnt_ref2" id="ftnt2">[2]</a><span>&nbsp;Second</span></p></div>';
  const {runs,bodies}=shape(rootOf(createRichInterchange(owner()).importHtml(google)));
  expect(runs).toEqual([["t","n1",1],["L","n2",1]]);
  expect(bodies).toEqual([["n1",1,"Google note"],["n2",1,"Second"]]);
  const md=shape(rootOf(createRichInterchange(owner()).importMarkdown("Claim[^1].\n\n[^1]: The *note*")));
  expect(md.runs).toEqual([["m","n1",1]]);expect(md.bodies).toEqual([["n1",1,"The |note"]]);
 });
 it("drops an anchorless reference and an unreferenced note with removed-content",()=>{
  const result=createRichInterchange(owner()).importHtml('<p><sup><a href="#fn-1" role="doc-noteref">1</a></sup></p><section role="doc-footnotes"><ol><li id="fn-1"><p>One</p></li><li id="fn-2"><p>Two</p></li></ol></section>');
  expect(shape(rootOf(result))).toEqual({runs:[],bodies:[]});
  expect(codes(result)["removed-content"]).toBe(3);
 });
 it("keeps today's behaviour for owners without rich notes",()=>{
  const html=createRichInterchange(owner()).exportHtml(source);if(!html.ok)throw Error(html.error);
  const plain=rootOf(createRichInterchange(owner(false,true)).importHtml(html.value));
  expect(JSON.stringify(plain)).not.toContain("breditor/note");
  expect(JSON.stringify(plain)).toContain('"breditor-footnote/text":"Source A"');
  const none=rootOf(createRichInterchange(owner(false)).importHtml(html.value));
  expect(JSON.stringify(none)).not.toContain("note");
 });
});

describe("rich V6 notes: DOCX, ODT and EPUB",()=>{
 const listed=flow([
  p("p1",t("Claim"),t(".",[ref("a",1)]),t(" again"),t("!",[ref("a",1)])),
  el("bullet-list","l",[el("list-item","li",[p("lp",t("Item"),t("s",[ref("b",2)]),t(" gone"),t(";",[ref("x",1)]))])]),
  notes(note("a",1,p("ap",t("Source "),t("link",[{type:"breditor-inline/link",properties:{"breditor-inline/href":"https://example.com/","breditor-inline/new-window":false}}]))),note("b",2,p("bp",t("End B")),el("bullet-list","bl",[el("list-item","bli",[p("blp",t("Point"))])])),note("u",1,p("up",t("Unused")))),
 ]);
 it("writes Word footnotes and endnotes with their own parts and round-trips them on V6",async()=>{
  const word=exportDocx(listed);if(!word.ok)throw Error(word.error);
  expect(codes(word)).toMatchObject({"note-dangling":1,"note-unreferenced":1,"style-approximation":1});
  const files=new Map(unzip(word.value).map(file=>[file.name,new TextDecoder().decode(file.data)]));
  const document=files.get("word/document.xml")!;
  expect(document).toContain('<w:footnoteReference w:id="1"/>');expect(document).toContain('<w:endnoteReference w:id="1"/>');
  expect(document).toContain('<w:t xml:space="preserve">1</w:t>');expect(document).toContain('<w:t xml:space="preserve">?</w:t>');
  expect(files.get("word/footnotes.xml")).toContain('<w:footnote w:id="1"><w:p><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteRef/></w:r>');
  expect(files.get("word/footnotes.xml")).toContain('<w:hyperlink r:id="rId1"');
  expect(files.get("word/_rels/footnotes.xml.rels")).toContain('Target="https://example.com/"');
  expect(files.get("word/endnotes.xml")).toContain('<w:endnote w:type="separator" w:id="-1">');
  expect(files.get("word/endnotes.xml")).toContain("Point");
  expect(files.get("[Content_Types].xml")).toContain("/word/endnotes.xml");
  expect(files.get("word/_rels/document.xml.rels")).toContain('Target="endnotes.xml"');
  expect(files.get("word/settings.xml")).toContain('<w:endnotePr><w:numFmt w:val="decimal"/>');
  // Word numbers endnotes from the section: without this it showed and referenced them as "i" (Word 16.118).
  expect(document).toMatch(/<w:sectPr><w:endnotePr><w:numFmt w:val="decimal"\/><\/w:endnotePr><w:pgSz /u);
  const back=await importDocx(owner(),word.value);
  const {runs,bodies}=shape(rootOf(back));
  expect(runs).toEqual([[".","n1",1],["s","n2",2]]);
  expect(bodies).toEqual([["n1",1,"Source |link"],["n2",2,"End B/Point"]]);
  const plain=await importDocx(owner(false),word.value);
  expect(JSON.stringify(rootOf(plain))).not.toContain("breditor/note");expect(codes(plain)["note"]).toBe(2);
 });
 it("imports a Word note whose reference opens its paragraph",async()=>{
  const W='xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const bytes=docx({body:para(`<w:r><w:footnoteReference w:id="1"/></w:r>${run("Lead")}`),rels:[["rIdNotes","footnotes","footnotes.xml"]],
   extraParts:{"word/footnotes.xml":`<?xml version="1.0" encoding="UTF-8"?><w:footnotes ${W}><w:footnote w:type="separator" w:id="-1"><w:p/></w:footnote><w:footnote w:id="1"><w:p><w:r><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> Body</w:t></w:r></w:p></w:footnote></w:footnotes>`}});
  const {runs,bodies}=shape(rootOf(await importDocx(owner(),bytes)));
  expect(runs).toEqual([["L","n1",1]]);expect(bodies).toEqual([["n1",1,"Body"]]);
 });
 it("writes ODF notes with their bodies and note references",()=>{
  const odt=exportOdt(listed);if(!odt.ok)throw Error(odt.error);
  expect(codes(odt)).toMatchObject({"note-dangling":1,"note-unreferenced":1});
  const files=new Map(unzip(odt.value).map(file=>[file.name,new TextDecoder().decode(file.data)]));
  const content=files.get("content.xml")!;
  expect(content).toContain('<text:note text:id="ftn1" text:note-class="footnote"><text:note-citation>1</text:note-citation><text:note-body><text:p');
  expect(content).toContain('<text:note-ref text:note-class="footnote" text:reference-format="text" text:ref-name="ftn1">1</text:note-ref>');
  expect(content).toContain('text:note-class="endnote"><text:note-citation>1</text:note-citation><text:note-body>');
  expect(content).not.toContain("Unused");
  expect(files.get("styles.xml")).toContain('<text:notes-configuration text:note-class="endnote" style:num-format="1"');
 });
 it("writes EPUB note references with footnote and endnote asides",async()=>{
  const book=await exportEpub(listed,{title:"T",language:"en",identifier:"urn:uuid:00000000-0000-4000-8000-000000000000",modified:"2026-01-01T00:00:00Z"});
  if(!book.ok)throw Error(book.error);
  expect(codes(book)).toMatchObject({"note-dangling":1,"note-unreferenced":1});
  const chapter=new TextDecoder().decode(unzip(book.value).find(file=>file.name.endsWith("chapter-1.xhtml"))!.data);
  expect(chapter).toContain('xmlns:epub="http://www.idpf.org/2007/ops"');
  expect(chapter).toContain('<sup id="fnref-note-1"><a epub:type="noteref" href="#fn-note-1" role="doc-noteref">1</a></sup>');
  expect(chapter).toContain('<aside epub:type="footnote" id="fn-note-1"><p style="white-space:pre-wrap">Source ');
  expect(chapter).toContain('<section epub:type="endnotes" role="doc-endnotes"><aside epub:type="endnote" id="fn-endnote-1">');
 });
});
