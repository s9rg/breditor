import {expect,it} from "vitest";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
import {rootOf} from "./docx_import_support.js";

const owner=(enabled=true):InterchangeOwner=>({
 supportsClipboardInterchange:()=>true,supportsBookmarks:()=>true,supportsTableOfContents:()=>true,supportsDocumentTitle:()=>true,supportsNotes:()=>true,
 ...(enabled?{supportsCrossReferences:()=>true}:{}),
 admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
 validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:"flow",structuredJson:source,plainText:""};},
});
const field=(text:string,block:string,display=1)=>({type:"breditor/cross-reference",properties:{"breditor/xref-cached":text,"breditor/xref-display":display,"breditor/xref-target":`heading:${block}`}});
const strong={type:"breditor/strong",properties:{}};
const run=(text:string,formats:unknown[]=[])=>({kind:"text",text,formats});
const node=(type:string,id:string,children:unknown[],properties={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id,...properties},children});
const transfer=(children:unknown[])=>JSON.stringify({document:{root:{children}}});
const markup=(label:string,anchor="#xref-source",block="source")=>`<a href="${anchor}" data-xref="heading:${block}" data-xref-display="1">${label}</a>`;
const heading='<h2 id="xref-source" data-breditor-xref-heading="source">Live</h2>';

it("exports stale text and ordinals as live labels and rebinds a forward reference to its converted heading",()=>{
 const html=createRichInterchange(owner()).exportHtml(transfer([
  node("heading","first",[run("Introduction")],{"breditor/level":1}),
  node("paragraph","p",[run("See "),run("Old",[strong,field("Old","source")]),run("9",[field("9","source",2)])]),
  node("heading","source",[run("Live <&> 🙂")],{"breditor/level":2,"breditor/bookmark":"section"}),
  node("table-of-contents","toc",[]),
 ]));
 if(!html.ok)throw Error(html.error);
 expect(html.losses).toEqual([]);
 expect(html.value).toContain('<a href="#bm-section" data-xref="heading:source" data-xref-display="1"><strong>Live &lt;&amp;&gt; 🙂</strong></a>');
 expect(html.value).toContain('<a href="#bm-section" data-xref="heading:source" data-xref-display="2">2</a>');
 expect(html.value).toContain('<h2 id="bm-section" data-breditor-xref-heading="source"');
 const receipt=createRichInterchange(owner()).importHtml(html.value);
 expect(receipt.losses).toEqual([]);
 const imported=rootOf(receipt);
 const block=imported.children[2].properties["breditor/block-id"];
 expect(block).not.toBe("source");
 expect(imported.children[2].properties["breditor/bookmark"]).toBe("section");
 expect(imported.children[1].children).toEqual([
  run("See "),run("Live <&> 🙂",[field("Live <&> 🙂",block),strong]),run("2",[field("2",block,2)]),
 ]);
});

it("imports its private navigation fragment without a link notice and preserves fallback whitespace",()=>{
 const interchange=createRichInterchange(owner());
 const canonical=interchange.importHtml(`<p>See ${markup("Cached")} after</p>${heading}`);
 expect(canonical.losses).toEqual([]);
 const imported=rootOf(canonical);
 expect(imported.children[0].children).toEqual([
  run("See "),run("Cached",[field("Cached",imported.children[1].properties["breditor/block-id"])]),run(" after"),
 ]);
 for(const [prefix,link] of [["See",markup(" Cached","#wrong")],["See ",markup(" Cached")],["See",markup(" Cached")]]){
  const fallback=interchange.importHtml(`<p>${prefix}${link}after</p>${heading}`);
  expect(rootOf(fallback).children[0].children).toEqual([run("See Cachedafter")]);
  expect(fallback.losses.map(loss=>loss.code)).toContain("unsupported-attribute");
 }
 const unsafe=interchange.importHtml(`<p>${markup("Cached","javascript:alert(1)")}</p>${heading}`);
 expect(unsafe.losses.map(loss=>loss.code)).toContain("unsafe-link");
});

it("preserves escaped cached text as a fallback when the export omits the heading",()=>{
 const source=transfer([node("paragraph","p",[run("Old <&>",[field("Old <&>","source"),{type:"breditor-inline/link",properties:{"breditor-inline/href":"https://example.com/","breditor-inline/new-window":false}}])])]);
 const html=createRichInterchange(owner()).exportHtml(source);
 if(!html.ok)throw Error(html.error);
 expect(html.value).toContain("Old &lt;&amp;&gt;");
 expect(html.value).not.toMatch(/<a |data-xref/);
 expect(html.losses.map(loss=>loss.code)).toEqual(expect.arrayContaining(["removed-content","style-approximation"]));
});

it("keeps visible text and reports metadata loss for a clipped field",()=>{
 const source=transfer([
  node("paragraph","p",[run("Cached",[field("Cached heading","source")])]),
  node("heading","source",[run("Live")],{"breditor/level":2}),
 ]);
 const html=createRichInterchange(owner()).exportHtml(source);
 if(!html.ok)throw Error(html.error);
 expect(html.value).toMatch(/<p(?: [^>]*)?>Cached<\/p>/u);
 expect(html.value).not.toMatch(/<a /);
 expect(html.losses.map(loss=>loss.code)).toContain("removed-content");
});

it("refuses ambiguous anchors, malformed links and the cross-reference literal on stock V6",()=>{
 const optIn=createRichInterchange(owner());
 for(const source of [
  `<p>${markup("Cached")}</p>${heading}<span id="xref-source">Duplicate</span>`,
  `<p>${markup("Cached","#wrong")}</p>${heading}`,
  `<p>${markup("Cached","javascript:alert(1)")}</p>${heading}`,
  `<p>${markup("Cached")}</p><h2 id="xref-source">Ordinary heading</h2>`,
  `<p>${markup("Cached ")}</p>${heading}`,
 ]){
  const imported=rootOf(optIn.importHtml(source));
  expect(JSON.stringify(imported)).not.toContain("breditor/cross-reference");
  expect(imported.children[0].children[0]).toEqual(run("Cached"));
 }
 const title=optIn.importHtml(`<h1 id="xref-source" data-breditor-xref-heading="source" data-breditor-document-title="1">Title</h1><p>${markup("Cached")}</p>`);
 expect(rootOf(title).children[0].type).toBe("breditor/document-title");
 expect(rootOf(title).children[1].children[0]).toEqual(run("Cached"));
 expect(title.losses.map(loss=>loss.code)).toContain("removed-content");
 const stock=rootOf(createRichInterchange(owner(false)).importHtml(`<p>${markup("Cached")}</p>${heading}`));
 expect(JSON.stringify(stock)).not.toContain("breditor/cross-reference");
 expect(stock.children[0].children[0].text).toBe("Cached");
});

it("refuses an ambiguous source marker shared by the main flow and an imported note",()=>{
 const optIn=createRichInterchange(owner());
 const source=`<p>Body ${markup("Body cached")}.<sup id="fnref-note-1"><a href="#fn-note-1" role="doc-noteref">1</a></sup></p>
 ${heading}<section role="doc-footnotes"><ol><li id="fn-note-1">
 <h3 id="bm-note-duplicate" data-breditor-xref-heading="source">Note heading</h3>
 <p>${markup("Note cached")}</p><p><a href="#fnref-note-1" role="doc-backlink">↩</a></p></li></ol></section>`;
 const result=optIn.importHtml(source);
 const imported=rootOf(result);
 expect(JSON.stringify(imported)).not.toContain("breditor/cross-reference");
 expect(imported.children[0].children[0].text).toContain("Body cached");
 expect(imported.children.at(-1).children[0].children[1].children).toEqual([run("Note cached")]);
 expect(result.losses).toContainEqual({code:"removed-content",count:2,effect:"loss"});
});

it("keeps marked links as cached text when their anchor also names a note",()=>{
 const optIn=createRichInterchange(owner());
 const source=`${heading}<p>Keep ${markup("Bare cached")} and <sup>${markup("Superscript cached")}</sup>.</p>
 <p>Normal note.<sup><a href="#xref-source" role="doc-noteref">1</a></sup></p>
 <section role="doc-footnotes"><ol><li id="xref-source"><p>Note body</p></li></ol></section>`;
 const result=optIn.importHtml(source);
 const imported=rootOf(result);
 const serialized=JSON.stringify(imported);
 expect(serialized).not.toContain("breditor/cross-reference");
 expect(serialized.match(/breditor\/note-reference/gu)).toHaveLength(1);
 expect(imported.children[1].children.map((piece:{text:string})=>piece.text).join("")).toBe("Keep Bare cached and Superscript cached.");
 expect(result.losses).toContainEqual({code:"removed-content",count:2,effect:"loss"});
});

it("keeps a leading nonbreaking space in the cached label of a note-body field",()=>{
 const optIn=createRichInterchange(owner()),cached="\u00a0Live";
 const source=`<p>Body.<sup id="fnref-note-1"><a href="#fn-note-1" role="doc-noteref">1</a></sup></p>${heading}
 <section role="doc-footnotes"><ol><li id="fn-note-1"><p>${markup("&nbsp;Live")}</p><p>${markup("↩")}</p></li></ol></section>`;
 const result=optIn.importHtml(source);
 const imported=rootOf(result);
 const block=imported.children[1].properties["breditor/block-id"];
 const noteParagraphs=imported.children.at(-1).children[0].children;
 expect(noteParagraphs.map((paragraph:{children:unknown[]})=>paragraph.children)).toEqual([
  [run(cached,[field(cached,block)])],[run("↩",[field("↩",block)])],
 ]);
});
