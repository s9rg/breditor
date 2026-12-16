import {describe,expect,it} from "vitest";
import {existsSync,readFileSync,writeFileSync} from "node:fs";
import MarkdownIt from "markdown-it";
import {createRichInterchange,interchangeContractV1,type InterchangeOwner,type InterchangeResult} from "../src/index.js";
/**
 * Differential goldens for the native Rust exporters (`breditor_core::rich_content::export`,
 * docs/RICH_INTERCHANGE.md#native-rust-export). Every case is a document root; this file runs the
 * TypeScript `exportHtml`/`exportMarkdown` (default options, whole-document `flow` export) over it,
 * plus, for documents with images, the same exports under a fixed `exportImage` URL policy,
 * and the Rust test `crates/breditor-core/tests/rich_export_goldens.rs` asserts that native
 * admission accepts the document and that the Rust output (value, losses or error) is byte-identical.
 *
 * The test fails when the committed goldens differ from what the TypeScript exporters produce now
 * (a stale golden means the two implementations may have drifted). Regenerate with
 * `node scripts/update-rust-export-goldens.mjs`, then run the Rust test.
 */
const goldenUrl=new URL("../../../crates/breditor-core/tests/fixtures/rich_export_goldens.json",import.meta.url);
const update=process.env["BREDITOR_RUST_EXPORT_GOLDENS"]==="update";

type Json=Record<string,unknown>;
interface Literal {type:string;properties:Json}
interface Text {kind:"text";text:string;formats:Literal[]}
interface Element {kind:"element";type:string;entityId:null;properties:Json;children:Node[]}
type Node=Text|Element;
/** `v4`: standard@4 (bookmark-capable). `v4-notes`: standard@4 plus footnote and ruby V1. `v3`: standard@3.
 * `v5`: standard@5 (V4 plus the safeLinkV2 link policy: mailto/tel/sms links). `v6`: standard@6 (V5 plus the
 * V1 parity grammar slices, docs/RICH_LANGUAGE_V6.md). */
type Profile="v4"|"v4-notes"|"v3"|"v5"|"v6"|"v6-xref"|"v6-xref-targets";
interface Case {name:string;profile:Profile;root:Element}

// ---- canonical document builders -------------------------------------------------------------
let ids=0;
const sortKeys=(value:Json):Json=>Object.fromEntries(Object.entries(value).sort(([a],[b])=>a<b?-1:a>b?1:0));
function el(type:string,properties:Json,children:Node[]=[]):Element {
  return {kind:"element",type:`breditor/${type}`,entityId:null,properties:sortKeys({"breditor/block-id":`b${++ids}`,...Object.fromEntries(Object.entries(properties).map(([k,v])=>[`breditor/${k}`,v]))}),children};
}
function t(text:string,...formats:Literal[]):Text {return {kind:"text",text,formats:[...formats].sort((a,b)=>a.type<b.type?-1:a.type>b.type?1:0)};}
const f=(type:string,properties:Json={}):Literal=>({type,properties:sortKeys(properties)});
const strong=f("breditor/strong"),em=f("breditor-inline/italic"),u=f("breditor-inline/underline"),s=f("breditor-inline/strike");
const code=f("breditor-inline/code"),sub=f("breditor-inline/subscript"),sup=f("breditor-inline/superscript");
const link=(href:string,newWindow=false)=>f("breditor-inline/link",{"breditor-inline/href":href,"breditor-inline/new-window":newWindow});
const color=(rgb:number)=>f("breditor-inline/text-color",{"breditor-inline/rgb24":rgb});
const highlight=(rgb:number)=>f("breditor-inline/background-color",{"breditor-inline/rgb24":rgb});
const size=(pixels:number)=>f("breditor-inline/text-size",{"breditor-inline/pixels":pixels});
const family=(preset:number)=>f("breditor-inline/font-family",{"breditor-inline/family":preset});
const lang=(tag:string)=>f("breditor/text-language",{"breditor/language-tag":tag});
const mention=(kind:string,id:string,label:string)=>f("breditor/mention",{"breditor/mention-id":id,"breditor/mention-kind":kind,"breditor/mention-label":label});
const prefixed=(kind:string,id:string,label:string,prefix:string)=>f("breditor/mention",{"breditor/mention-id":id,"breditor/mention-kind":kind,"breditor/mention-label":label,"breditor/mention-prefix":prefix});
const note=(id:string,text:string)=>f("breditor-footnote/footnote",{"breditor-footnote/id":id,"breditor-footnote/text":text});
const ruby=(annotation:string)=>f("breditor-ruby/ruby",{"breditor-ruby/annotation":annotation});
/** Adjacent runs with equal formats merge; empty runs disappear (the native canonical text form). */
function runs(nodes:readonly Text[]):Text[] {
  const out:Text[]=[];
  for(const n of nodes){if(!n.text)continue;const last=out.at(-1);if(last&&JSON.stringify(last.formats)===JSON.stringify(n.formats))last.text+=n.text;else out.push({...n,formats:[...n.formats]});}
  return out;
}
const p=(children:Text[]|string,properties:Json={})=>el("paragraph",properties,typeof children==="string"?runs([t(children)]):runs(children));
const h=(level:number,children:Text[]|string,properties:Json={})=>el("heading",{level,...properties},typeof children==="string"?runs([t(children)]):runs(children));
const li=(...children:Element[])=>el("list-item",{},children);
const ul=(...items:Element[])=>el("bullet-list",{},items);
const ol=(items:Element[],properties:Json={start:1})=>el("ordered-list",properties,items);
const task=(checked:boolean,...children:Element[])=>el("task-item",{checked},children);
const tasks=(...items:Element[])=>el("task-list",{},items);
const quote=(...children:Element[])=>el("blockquote",{},children);
const pre=(text:string,properties:Json={})=>el("code-block",properties,text?[t(text)]:[]);
const hr=()=>el("horizontal-rule",{});
const pageBreak=()=>el("page-break",{});
const details=(summary:Text[]|string,body:Element[],open=false)=>el("details",open?{"details-open":true}:{},[el("details-summary",{},typeof summary==="string"?runs([t(summary)]):runs(summary)),...body]);
function image(properties:Json,caption:Element[]=[]):Element {
  return el("image",{"image-id":`img${++ids}`,"asset-id":"asset","asset-generation":"gen","alt-text":"","decorative":true,...properties},caption);
}
interface CellSpec {blocks:Element[];header?:boolean;look?:Json;attributes?:string}
/** A table from rows of cells (`string` cells are one paragraph); merges are `[firstRow,firstColumn,lastRow,lastColumn]`. */
function table(rows:(string|CellSpec)[][],options:{widths?:number[];merges?:[number,number,number,number][];caption?:Element;headerRow?:boolean;look?:Json}={}):Element {
  const tableId=`t${++ids}`,columns=rows[0]!.map((_,i)=>({id:`${tableId}c${i}`,width:options.widths?.[i]??120})),rowIds=rows.map((_,i)=>`${tableId}r${i}`);
  const body=rows.map((row,r)=>el("table-row",{"row-id":rowIds[r]},row.map((cell,c)=>{
    const spec=typeof cell==="string"?{blocks:[p(cell)]}:cell;
    return el("table-cell",{"column-id":columns[c]!.id,header:spec.header??(options.headerRow===true&&r===0),...("look" in spec?spec.look as object:{})},spec.blocks);
  })));
  const merges=(options.merges??[]).map(([r0,c0,r1,c1],i)=>sortKeys({columns:columns.slice(c0,c1+1).map(c=>c.id),counter:String(i+1),"first-column":columns[c0]!.id,"first-row":rowIds[r0]!,id:`${tableId}m${i}`,lamport:String(i+1),"last-column":columns[c1]!.id,"last-row":rowIds[r1]!,rows:rowIds.slice(r0,r1+1),writer:"1"}));
  return el("table",{"table-id":tableId,columns,merges,"retracted-merges":[],...(options.look as object|undefined)},[...body,...(options.caption?[options.caption]:[])]);
}
const doc=(...children:Element[]):Element=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"doc"},children});

// ---- hand-built cases -------------------------------------------------------------------------
function curated():Case[] {
  const c=(name:string,root:Element,profile:Profile="v4"):Case=>({name,profile,root});
  return [
    c("empty-paragraph",doc(p(""))),
    c("headings",doc(h(1,"Title"),h(2,[t("Bold ",strong),t("and "),t("italic",em)]),h(3,"Three"),h(4,"Four"),h(5,"Five"),h(6,"Six"),p("Body"))),
    c("heading-layout",doc(h(2,"Centered",{"block-align":2}),h(3,"Right to left",{"block-direction":2}),p("Indented",{"block-indent":3,"line-height-percent":150}))),
    c("paragraph-layout-all",doc(...[1,2,3,4,5,6].map(align=>p(`align ${align}`,{"block-align":align})),p("ltr",{"block-direction":1}),p("auto",{"block-direction":3}),p("tall",{"line-height-percent":300}),p("max indent",{"block-indent":12}))),
    c("inline-formats",doc(p([t("strong",strong),t(" "),t("em",em),t(" "),t("under",u),t(" "),t("strike",s),t(" "),t("code",code),t(" H"),t("2",sub),t("O x"),t("2",sup)]))),
    c("nested-formats",doc(p([t("a"),t("bc",strong,em),t("d",strong),t("e",strong,s),t("f")]))),
    c("sub-and-sup-together",doc(p([t("x"),t("both",sub,sup)]))),
    c("colors-sizes-fonts",doc(p([t("red",color(0xff0000)),t(" "),t("mark",highlight(0xffff00)),t(" "),t("both",color(0x00ff00),highlight(0x000000)),t(" "),t("big",size(24)),t(" "),t("tiny",size(8)),t(" "),t("sys",family(1)),t(" "),t("sans",family(2)),t(" "),t("serif",family(3)),t(" "),t("mono",family(4))]))),
    c("links",doc(p([t("Visit "),t("example",link("https://example.com/")),t(" or "),t("new tab",link("https://example.com/path?q=1&r=2#frag",true)),t(".")]),p([t("https://example.com/",link("https://example.com/"))]),p([t("http://a.example:8080/x",link("http://a.example:8080/x"))]),p([t("bold link",link("https://example.com/b"),strong)]))),
    c("link-edge-targets",doc(p([t("https://example.com/a%20b",link("https://example.com/a%20b"))]),p([t("https://example.com/a%2Fb",link("https://example.com/a%2Fb"))]),p([t("https://example.com/a%2fb",link("https://example.com/a%2fb"))]),p([t("https://xn--bcher-kva.example/",link("https://xn--bcher-kva.example/"))]),p([t("https://xn--zz.example/",link("https://xn--zz.example/"))]),p([t(`https://${"a".repeat(70)}.example/`,link(`https://${"a".repeat(70)}.example/`))]),p([t(`https://${"a".repeat(70)}.example:8443/`,link(`https://${"a".repeat(70)}.example:8443/`))]),p([t(`https://${Array.from({length:6},()=>"b".repeat(50)).join(".")}/`,link(`https://${Array.from({length:6},()=>"b".repeat(50)).join(".")}/`))]),p([t("https://example.com/?a=1&amp;b",link("https://example.com/?a=1&amp;b"))]),p([t("text",link("https://example.com/(paren)"))]),p([t("https://1.2.3.4/",link("https://1.2.3.4/"))]),p([t("https://example.com/~user/it's",link("https://example.com/~user/it's"))]))),
    c("escaping-text",doc(p("Specials: \\ ` * _ [ ] { } ( ) # + . ! < > ~ | & \" ' : / - = 1. 2) <b>tags</b> &amp; &#169; http://not-a-link.example/"),p("- leading dash"),p("= leading equals"),p(": leading colon"),p("+ plus"),p("# hash"),p("1. one"),p("    four spaces inside"))),
    c("whitespace",doc(p("two  spaces"),p(" leading"),p("trailing "),p("tab\there"),p("line\nbreak"),p("line\n indented"),p("nbsp\u00a0inside"),p("\u00a0nbsp leading"),p("ideographic\u3000space"),p("\u3000leading ideographic"),p("em\u2003space"),p("zero\u200bwidth"),p("\ufeffbom"))),
    c("hard-breaks",doc(p([t("one\ntwo\nthree")]),p([t("bold\nbreak",strong)]),p([t("end\n")]),p([t("\nstart")]))),
    c("emphasis-flanking",doc(p([t("a"),t(" b",strong),t("c")]),p([t("a"),t("b ",strong),t("c")]),p([t("x"),t("*",em),t("y")]),p([t("snake"),t("_case",em)]),p([t("“"),t("quoted",strong),t("”")]),p([t("("),t("paren",em),t(")")]),p([t("word"),t("inside",strong),t("word")]),p([t("a"),t("b",strong),t("c",strong,em),t("d",em)]),p([t("x"),t("y",s),t("z")]),p([t("é"),t("é",strong),t("é")]),p([t("!"),t("!",strong),t("!")]),p([t("😀"),t("😀",em),t("😀")]),p([t("—"),t("dash",strong),t("—")]))),
    c("code-spans",doc(p([t("use "),t("a`b",code),t(" and "),t("``",code),t(" and "),t(" padded ",code),t(" and "),t("   ",code),t(" and "),t("*not em*",code),t(" and "),t("x\ny",code)]),p([t("<html>&amp;",code)]),p([t("`lead",code)]),p([t("trail`",code)]))),
    c("code-blocks",doc(pre("let x = 1;\n",{language:"rust"}),pre("no trailing newline"),pre(""),pre("has ``` fence\n"),pre("with\r\ncrlf\n"),pre("<script>alert('x')</script>\n",{language:"html"}),pre("tabs\tand  spaces\n"))),
    c("bullet-lists",doc(ul(li(p("one")),li(p("two"),ul(li(p("nested")),li(p("nested two"),ul(li(p("deeper"),ul(li(p("depth three"),ul(li(p("depth four"))))))))))),ul(li(p("adjacent list"))),ul(li(p("third adjacent"))))),
    c("ordered-lists",doc(ol([li(p("a")),li(p("b"))]),ol([li(p("c"))]),ol([li(p("from five"))],{start:5}),ol([li(p("alpha"))],{start:1,"list-style":2}),ol([li(p("ALPHA"))],{start:3,"list-style":3}),ol([li(p("roman"))],{start:1,"list-style":4}),ol([li(p("ROMAN"))],{start:1,"list-style":5}),ol([li(p("decimal style"))],{start:2,"list-style":1}),ol([li(p("reversed")),li(p("r2"))],{start:9,"list-reversed":true}),ol([li(p("huge"))],{start:999999999}))),
    c("list-item-blocks",doc(ul(li(p("first"),p("second paragraph")),li(h(3,"heading item")),li(p("code next"),pre("code in item\n"))),ol([li(p("item"),quote(p("quoted in item")))]))),
    c("task-lists",doc(tasks(task(true,p("done")),task(false,p("todo")),task(false,p("with nested"),ul(li(p("child"))))),tasks(task(true,h(2,"Heading task")),task(false,h(3,"heading then"),p("more"))),tasks(task(false,p("aligned",{"block-align":2}))))),
    c("blockquotes",doc(quote(p("quoted")),quote(p("first"),p("second")),quote(quote(p("nested"))),quote(ul(li(p("list in quote")))),quote(p("")))),
    c("tables-simple",doc(table([["Head A","Head B"],["a1","b1"],["a2","b2"]],{headerRow:true}))),
    c("tables-aligned",doc(table([[{blocks:[p("L",{"block-align":5})],header:true},{blocks:[p("C",{"block-align":2})],header:true},{blocks:[p("R",{"block-align":6})],header:true}],[{blocks:[p("l",{"block-align":5})]},{blocks:[p("c",{"block-align":2})]},{blocks:[p("r",{"block-align":6})]}]]),table([[{blocks:[p("mixed",{"block-align":2})],header:true}],[{blocks:[p("other")]}]]),table([[{blocks:[p("start",{"block-align":1})],header:true}],[{blocks:[p("start",{"block-align":1})]}]]))),
    c("tables-not-gfm",doc(table([["no header row"],["x"]]),table([["Head"],["pipe | inside"]],{headerRow:true}),table([["Head","H2"],["wide","w"]],{headerRow:true,widths:[200,120]}),table([["Head"],["two\nlines"]],{headerRow:true}),table([[{blocks:[p("H"),p("two blocks")],header:true}],[{blocks:[p("x")]}]]))),
    c("tables-merged",doc(table([["A","B","C"],["D","E","F"],["G","H","I"]],{headerRow:true,merges:[[0,0,0,1],[1,2,2,2]]}),table([["1","2"],["3","4"]],{merges:[[0,0,1,1]]}))),
    c("tables-captioned",doc(table([["Head"],["cell"]],{headerRow:true,caption:p("A caption")}),table([["Head","H"],["c",{blocks:[p("j",{"block-align":4})]}]],{headerRow:true,caption:p([t("Styled ",strong),t("caption")])}))),
    c("tables-widths",doc(table([["a","b"]],{widths:[32,4096]}))),
    c("images",doc(image({"alt-text":"A chart","decorative":false}),image({}),image({"alt-text":"Captioned","decorative":false},[p("The caption")]),image({"alt-text":"Linked","decorative":false,"image-href":"https://example.com/target"}),image({"alt-text":"New window","decorative":false,"image-href":"https://example.com/t2","image-link-new-window":true},[p("cap")]),image({"alt-text":"Sized","decorative":false,"width":640,"height":480}))),
    c("details",doc(details("Closed",[p("hidden body")]),details([t("Open ",strong),t("summary")],[p("visible"),ul(li(p("list")))],true),details(" spaced  summary ",[p("x")]),details("Nested",[details("inner",[p("deep")])]))),
    c("rules-and-breaks",doc(p("before"),hr(),p("middle"),pageBreak(),p("after"))),
    c("mentions",doc(p([t("Hi "),t("@Ann",mention("user","u-1","Ann")),t(", see "),t("@Roadmap",mention("page","page:42","Roadmap")),t(" "),t("@urgent",mention("tag","urgent","urgent"))]),p([t("@B",mention("user","u2","Bob"),strong),t("ob",mention("user","u2","Bob"))]),p([t("@Ann",mention("user","u1","Ann")),t("@Ann",mention("user","u1","Ann"),em)]))),
    c("text-language",doc(p([t("English",lang("en")),t(" "),t("עברית",lang("he")),t(" "),t("العربية",lang("ar-EG")),t(" "),t("Српски",lang("sr-Cyrl")),t(" "),t("unknown",lang("und")),t(" "),t("پنجابی",lang("pa-PK")),t(" "),t("zh",lang("zh-Hant-TW")),t(" "),t("az",lang("az")),t(" "),t("special",lang("en-Zyyy"))]),p("ltr paragraph",{"block-direction":1}),p("rtl paragraph",{"block-direction":2}),h(2,[t("Bold arabic",strong,lang("ar"))]))),
    c("bookmarks-and-internal-links",doc(h(1,"Introduction",{bookmark:"intro"}),p([t("Jump to "),t("intro",link("#intro")),t(" or "),t("code",link("#snippet"))]),pre("fn main() {}\n",{bookmark:"snippet",language:"rust"}),p("Anchored paragraph",{bookmark:"para_1"}),h(2,"Plain heading"))),
    c("frozen-checkpoint-base",(JSON.parse(readFileSync(new URL("../../../crates/breditor-core/tests/fixtures/rich-v4-frozen-checkpoint.json",import.meta.url),"utf8")) as {baseDocument:{root:Element}}).baseDocument.root),
    c("footnotes",doc(p([t("Claim"),t("1",note("n1","First note & <source>")),t(" and "),t("another",note("n2","Second note")),t(".")]),h(2,[t("Heading"),t("*",note("n3","Heading note"))]),table([["Head"],[{blocks:[p([t("cell"),t("ref",note("n4","Cell note"))])]}]],{headerRow:true}),p([t("split",note("n5","Same")),t("bold",note("n5","Same"),strong)]),ul(li(p([t("item"),t("n",note("n6","List note"))])))),"v4-notes"),
    c("footnotes-in-fallback",doc(p([t("lang",lang("fr")),t("x",note("n1","Fallback note"))]),p([t("after"),t("y",note("n2","Markdown note"))])),"v4-notes"),
    c("ruby",doc(p([t("漢字",ruby("かんじ")),t(" and "),t("東",ruby("ひがし"),strong),t("京",ruby("きょう")),t(" plain")]),p([t("a",ruby("x")),t("b",ruby("y"))])),"v4-notes"),
    c("v5-contact-links",doc(p([t("Write "),t("Jane",link("mailto:jane@example.com?subject=Hello%20there")),t(", call "),t("us",link("tel:+1-555-555-0100",true)),t(" or "),t("text",link("sms:+15555550100?body=On%20my%20way")),t(".")]),p([t("mailto:jane@example.com",link("mailto:jane@example.com"))]),p([t("web",link("https://example.com/",true)),t(" "),t("cc",link("mailto:a@example.com,b@example.org?cc=c@example.net&body=a/b?c:d@e!$'()*+,;"))]),image({"alt-text":"Phone","decorative":false,"image-href":"tel:+15555550100","image-link-new-window":true}),image({"alt-text":"Mail","decorative":false,"image-href":"mailto:jane@example.com"})),"v5"),
    c("v3-bookmarkless",doc(h(1,"Title"),p([t("link",link("https://example.com/"))]),ul(li(p("one"))),table([["A"],["b"]],{headerRow:true})),"v3"),
    c("unicode-and-astral",doc(p("emoji 😀 👩‍👩‍👧 flags 🇳🇱 math 𝔸 cjk 漢字 rtl שלום"),p([t("😀",strong),t("𝔸",em)]),h(2,"Emoji 🎉 heading"))),
    c("html-specials-everywhere",doc(h(2,"<h2> & \"quotes\" 'single'"),p([t("<a href=\"x\">",strong)]),pre("</code></pre><p>\n"),table([["<td>"],["&nbsp;"]],{headerRow:true}),details("<summary>",[p("&lt;")]))),
    // Rich V6 list markers: a stored bullet marker at two depths, decimal-leading-zero (also reversed and with
    // item ordinals), an explicit item ordinal in an ordered list and one inside a bullet list (never shown), and
    // a stored legal numbering chain.
    c("v6-list-markers",doc(ul(li(p("disc stays"),el("bullet-list",{"bullet-style":3},[li(p("square child"))]))),el("bullet-list",{"bullet-style":2},[li(p("circle top"))]),ol([li(p("one")),li(p("two")),li(p("three"))],{start:8,"list-style":6}),ol([li(p("down")),el("list-item",{"list-item-value":3},[p("jump")])],{start:9,"list-style":6,"list-reversed":true}),ol([li(p("a")),el("list-item",{"list-item-value":10},[p("ten")]),li(p("eleven"))],{start:4}),ul(el("list-item",{"list-item-value":7},[p("hidden ordinal")])),ol([li(p("legal"),ol([li(p("nested"))]))],{start:1,"list-legal":true})),"v6"),
  ];
}

// ---- imported corpora ---------------------------------------------------------------------------
function stagingOwner(bookmarks:boolean,linkPolicy:1|2=1):InterchangeOwner {
  const on=()=>true;
  return {supportsClipboardInterchange:on,supportsBookmarks:()=>bookmarks,linkPolicyVersion:()=>linkPolicy,supportsListNumbering:on,supportsTextLanguage:on,supportsImageLinks:on,supportsDetails:on,supportsMentions:on,supportsTableCaptions:on,supportsPageBreaks:on,
    admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
    validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:"flow",structuredJson:source,plainText:""};}};
}
const importer=createRichInterchange(stagingOwner(true),{resolveImage:()=>({asset:"asset",generation:"gen"})});
function imported(name:string,result:InterchangeResult<{structuredJson:string}>):Case|undefined {
  if(!result.ok)return undefined;
  const root=(JSON.parse(result.value.structuredJson) as {document:{root:Element}}).document.root;
  if(!root.children.length)return undefined;
  return {name,profile:"v4",root:{...root,properties:{"breditor/document-id":"doc"}}};
}
function importedFixtures():Case[] {
  const dir=new URL("./fixtures/",import.meta.url),out:Case[]=[];
  for(const file of ["word.html","google-docs.html","excel.html","producers/word-desktop.html","producers/google-docs.html","producers/libreoffice-writer.html","producers/apple-cocoa.html","task-lists/github.html","task-lists/notion-page.html"]){
    const value=imported(`import:${file}`,importer.importHtml(readFileSync(new URL(file,dir),"utf8")));if(value)out.push(value);
  }
  const markdown=imported("import:everyday.md",importer.importMarkdown(readFileSync(new URL("everyday.md",dir),"utf8")));if(markdown)out.push(markdown);
  return out;
}
/** Every example of the vendored GFM spec, imported as Markdown: a broad corpus of Markdown-shaped documents. */
function gfmExamples():Case[] {
  const spec=readFileSync(new URL("./fixtures/gfm/spec.txt",import.meta.url),"utf8"),fence="`".repeat(32),out:Case[]=[];
  let state=0,markdown:string[]=[],number=0;
  for(const line of spec.split("\n")){
    if(state===0){if(line.startsWith(`${fence} example`)){state=1;markdown=[];}}
    else if(line===fence){number++;state=0;const value=imported(`gfm:${number}`,importer.importMarkdown(markdown.join("").replace(/→/g,"\t"),{autolinks:true}));if(value)out.push(value);}
    else if(state===1&&line===".")state=2;
    else if(state===1)markdown.push(line+"\n");
  }
  return out;
}

// ---- seeded random documents --------------------------------------------------------------------
function mulberry32(seed:number):()=>number {
  return ()=>{seed|=0;seed=seed+0x6d2b79f5|0;let r=Math.imul(seed^seed>>>15,1|seed);r=r+Math.imul(r^r>>>7,61|r)^r;return ((r^r>>>14)>>>0)/4294967296;};
}
const pieces=["\u2000","\u1680","\u202f","\u0085","\ufeff","𝄞","𐄀","¦","§","×","–","‘","’","†","‽","₠","←","✓","「","」","＊","～","a","word","Ab","x y"," ","  ","*","**","_","__","~","~~","`","``","[","]","(",")","<",">","&","&amp;","\\","#","+","-","=",":","://",".","!","|","{","}","'","\"","é","—","“","”","…","\u00a0","\u3000","😀","Ω","1.","2)","\n","x_y","a*b","http://e.example/","www.example.com","@","^","$","%","?","/",",",";","ü","ß","İ","ǅ","\u0301","‿","¡","¿","«","»","€","©","°","→"];
const hrefs=["https://example.com/","http://example.com/a?b=c","https://example.com/a%20b","https://example.com/a%2Fb","https://example.com/(x)","https://xn--bcher-kva.example/","https://e.example:8080/p#f","http://1.2.3.4/","https://example.com/~a!$&'()*+,;=:@"];
function randomDocuments(count:number):Case[] {
  const random=mulberry32(0x5eed),pick=<T,>(list:readonly T[]):T=>list[Math.floor(random()*list.length)]!,chance=(p:number)=>random()<p;
  const text=()=>{let value="";const n=1+Math.floor(random()*4);for(let i=0;i<n;i++)value+=pick(pieces);return value;};
  const formatSets:(()=>Literal[])[]=[()=>[],()=>[],()=>[strong],()=>[em],()=>[s],()=>[strong,em],()=>[code],()=>[strong,s],()=>[em,s],()=>[link(pick(hrefs))],()=>[link(pick(hrefs)),strong],()=>[link(pick(hrefs),true)],()=>[u],()=>[sub],()=>[color(0x123456)]];
  const inline=(breaks:boolean):Text[]=>{
    const out:Text[]=[],n=1+Math.floor(random()*4);
    for(let i=0;i<n;i++){
      const formats=pick(formatSets)();
      const linkFormat=formats.find(format=>format.type==="breditor-inline/link");
      let value=linkFormat&&chance(0.3)?String(linkFormat.properties["breditor-inline/href"]):text();
      if(!breaks)value=value.replace(/\n/g," ");
      out.push(t(value,...formats));
    }
    return runs(out);
  };
  const block=(depth:number):Element=>{
    const roll=random();
    if(roll<0.45||depth>2)return p(inline(true));
    if(roll<0.6)return h(1+Math.floor(random()*6),inline(false));
    const item=()=>li(chance(0.2)?h(1+Math.floor(random()*6),inline(false)):p(inline(true)),...(chance(0.3)?[block(depth+1)]:[]));
    if(roll<0.7)return ul(...Array.from({length:1+Math.floor(random()*2)},item));
    if(roll<0.78)return ol(Array.from({length:1+Math.floor(random()*2)},item),{start:1+Math.floor(random()*3)});
    if(roll<0.84)return tasks(...Array.from({length:1+Math.floor(random()*2)},()=>task(chance(0.5),p(inline(true)))));
    if(roll<0.9)return quote(block(depth+1));
    if(roll<0.95)return pre(text()+(chance(0.7)?"\n":""));
    const columns=1+Math.floor(random()*2);
    return table(Array.from({length:2+Math.floor(random()*2)},()=>Array.from({length:columns},()=>({blocks:[p(inline(false))]}))),{headerRow:true});
  };
  return Array.from({length:count},(_,i)=>({name:`random:${i}`,profile:"v4" as const,root:doc(...Array.from({length:1+Math.floor(random()*3)},()=>block(0)))}));
}

/** Cases added after the random corpus, so their block ids never renumber the earlier goldens. */
function appended():Case[] {
  const c=(name:string,root:Element,profile:Profile="v4"):Case=>({name,profile,root});
  return [
    // V6 mention kinds and prefixes: open kinds, 1-4 scalar prefixes, an escaped label and a styled piece.
    c("v6-mention-kinds",doc(p([t("Fix "),t("#T-7",prefixed("ticket","t-7","T-7","#")),t(" for "),t("+Ann",prefixed("user","u-1","Ann","+")),t(" & "),t("::a<b>",prefixed("x-ref","r.1","a<b>","::"))]),p([t("$B",prefixed("stock","b","BB","$"),strong),t("B",prefixed("stock","b","BB","$"))])),"v6"),
  ];
}

/** Image URL policy cases (exported with and without `exportImage`), after every earlier case. */
function imagePolicy():Case[] {
  const c=(name:string,root:Element,profile:Profile="v4"):Case=>({name,profile,root});
  return [
    c("image-url-policy",doc(image({"alt-text":"Plain","decorative":false}),image({}),image({"alt-text":"a*b [c] <d> & e","decorative":false}),image({"alt-text":"Missing URL","decorative":false,"asset-id":"missing"}),image({"alt-text":"Linked","decorative":false,"image-href":"https://example.com/t?a=1&b=2"}),image({"alt-text":"New window","decorative":false,"image-href":"https://example.com/n","image-link-new-window":true}),image({"alt-text":"Sized","decorative":false,"width":640,"height":480}),image({"alt-text":"Wide","decorative":false,"width":4096,"height":1}),image({"alt-text":"Captioned","decorative":false},[p("The caption")]),image({"alt-text":"Reference","decorative":false,"image-href":"https://example.com/?x=&amp;"}),image({"alt-text":"a\\b `c` *d* _e_","decorative":false}),ul(li(p("item"),image({"alt-text":"In a list","decorative":false}))),table([["Head"],[{blocks:[image({"alt-text":"In a cell","decorative":false})]}]],{headerRow:true}))),
    c("image-url-policy-v5",doc(image({"alt-text":"Phone","decorative":false,"image-href":"tel:+15555550100","image-link-new-window":true}),image({"alt-text":"Mail","decorative":false,"image-href":"mailto:jane@example.com"})),"v5"),
  ];
}
/** V6 image layout (slice 6), appended last: wrapped at the start and end, inline, and a captioned block (no attribute). */
function imageLayouts():Case[] {
  const shown=(alt:string,layout?:number,caption:Element[]=[])=>image({"alt-text":alt,"decorative":false,...(layout?{"image-layout":layout}:{})},caption);
  return [{name:"v6-image-layout",profile:"v6",root:doc(shown("Start",2),p("Wraps beside the image."),shown("End",3,[p("Floated right")]),shown("Inline",4),shown("Block",undefined,[p("Default")]))}];
}

/** V6 slice 6b reference images: the stored URL is written unchanged, with or without an image policy. */
function imageReferences():Case[] {
  const reference=(alt:string,src:string,extra:Json={},caption:Element[]=[])=>{
    const node=image({"alt-text":alt,"decorative":alt==="","image-src":src,...extra},caption);
    delete node.properties["breditor/asset-id"];delete node.properties["breditor/asset-generation"];return node;
  };
  return [{name:"v6-image-reference",profile:"v6",root:doc(reference("Chart","https://images.example.com/chart.png?w=640&h=480"),
    reference("","https://cdn.example.org/a%20b.svg#x",{"image-layout":3},[p("Captioned")]),reference("Linked","https://images.example.com/l.png",{"image-href":"https://example.com/"}))}];
}

/** The golden host image URL policy (`exportImage`); the Rust test passes the same function. */
const imageUrl=({asset,generation}:{asset:string;generation:string}):string|undefined=>asset==="missing"?undefined:`https://assets.example/${asset}/${generation}?size=full&v=1`;
const hasEquation=(n:Node):boolean=>n.kind==="element"&&(n.type==="breditor/embed"&&n.properties["breditor/embed-kind"]==="math"||n.children.some(hasEquation));
const hasImage=(n:Node):boolean=>n.kind==="element"&&(n.type==="breditor/image"||n.type==="breditor/embed"&&n.properties["breditor/asset-id"]!==undefined||n.children.some(hasImage));

/** V6 document title cases, after every earlier case so no earlier block id renumbers. */
function documentTitle():Case[] {
  const c=(name:string,root:Element):Case=>({name,profile:"v6",root});
  return [
    // V6 document title: an escaped plain-text title before the body, and an empty title.
    c("v6-document-title",doc(el("document-title",{},runs([t("Plan <A> & \"B\"")])),p("Body"),el("heading",{level:1},runs([t("Ordinary heading")])))),
    c("v6-document-title-empty",doc(el("document-title",{},[]),p("Body"))),
  ];
}

/** V6 explicit run direction cases (slice 7), after every earlier case so no earlier block id renumbers. */
function textDirection():Case[] {
  const dir=(code:1|2)=>f("breditor/text-direction",{"breditor/direction":code});
  return [
    // Alone, overriding a derived rtl (ar) and an auto (und) language, and restating a derived ltr (fr).
    {name:"v6-text-direction",profile:"v6",root:doc(p([t("plain ",dir(2)),t("العربية ",lang("ar"),dir(1)),t("unknown ",lang("und"),dir(2)),t("français",lang("fr"),dir(1))]))},
  ];
}

/** V6 skip-level list items, after every earlier case so no earlier block id renumbers. */
function skipItems():Case[] {
  const c=(name:string,root:Element):Case=>({name,profile:"v6",root});
  const skip=(list:Element)=>el("list-item",{},[list]);
  return [
    c("v6-skip-items",doc(ol([skip(ol([li(p("deep"))])),li(p("two"))]),ul(skip(ul(skip(ul(li(p("third level")))))),li(p("top"))))),
  ];
}

/** V6 contents block cases (slice 11), after every earlier case so no earlier block id renumbers. */
function tableOfContents():Case[] {
  const c=(name:string,root:Element):Case=>({name,profile:"v6",root});
  return [
    // A level-limited block before the headings it lists (escaped labels, one deeper heading left out),
    // and an unlimited one after them.
    c("v6-table-of-contents",doc(el("table-of-contents",{"max-level":2},[]),el("heading",{level:1},runs([t("Intro <A> & \"B\"")])),p("Body"),el("heading",{level:2},runs([t("Details")])),el("heading",{level:3},runs([t("Deep")])),el("table-of-contents",{},[]))),
    // No headings: an empty list.
    c("v6-table-of-contents-empty",doc(el("table-of-contents",{},[]),p("Only text"))),
  ];
}

/** V6 embed cases (slice 12), after every earlier case so no earlier block id renumbers. */
function embeds():Case[] {
  const c=(name:string,root:Element):Case=>({name,profile:"v6",root});
  const e=(fields:Json)=>el("embed",fields,[]);
  return [
    // Provider videos (start, privacy, size, an escaped title, a clip, a channel) and a sized iframe.
    c("v6-embed-providers",doc(e({"embed-kind":"video",provider:"youtube","provider-media":"video","provider-id":"dQw4w9WgXcQ",start:90,privacy:true,width:640,height:360,title:"Talk <A> & \"B\""}),
      e({"embed-kind":"video",provider:"vimeo","provider-media":"video","provider-id":"76979871",start:30}),e({"embed-kind":"video",provider:"twitch","provider-media":"video","provider-id":"1234567",start:3723}),
      e({"embed-kind":"video",provider:"twitch","provider-media":"clip","provider-id":"AwkwardHelplessSalamander"}),e({"embed-kind":"video",provider:"twitch","provider-media":"channel","provider-id":"some_channel"}),
      e({"embed-kind":"iframe",url:"https://maps.example/embed?q=a&b=c",title:"Map",width:600,height:450}))),
    // Asset media with poster and captions (exported with and without the image URL policy), one unresolved.
    c("v6-embed-media",doc(e({"embed-kind":"video","asset-id":"clip","asset-generation":"g1","poster-asset-id":"still","poster-asset-generation":"g1","captions-asset-id":"vtt","captions-asset-generation":"g1","captions-language":"en",width:1280,height:720,title:"Clip"}),
      e({"embed-kind":"audio","asset-id":"song","asset-generation":"g2"}),e({"embed-kind":"audio","asset-id":"missing","asset-generation":"g3","title":"Gone"}))),
    // Sources: untitled math/Mermaid fence in Markdown (one needs a longer fence), titled ones and HTML stay HTML.
    c("v6-embed-sources",doc(e({"embed-kind":"math",source:"\\frac{a}{b} < c & d"}),e({"embed-kind":"mermaid",source:"graph TD\n  A-->B\n```"}),e({"embed-kind":"math",source:"x^2",title:"Square"}),
      e({"embed-kind":"html",source:'<p dir="ltr" title="a &quot;b&quot;">Hi &amp; <b>bold</b><br><a href="https://example.com/">link</a></p><ol start="3"><li>three</li></ol>'}),p("After"))),
    // Inline math (grammar only in 12a): the exporters keep its source text with `unsupported-style`.
    c("v6-inline-math",doc(p([t("Area "),t("\\pi r^2 < x",f("breditor/inline-math",{"breditor/math-source":"\\pi r^2 < x"})),t(" and "),t("y",strong,f("breditor/inline-math",{"breditor/math-source":"y"}))]))),
  ];
}

/** V6 inline editable exceptions: exports omit the permission mark, after every earlier case. */
function editableRanges():Case[] {
  const range:Literal={type:"breditor/editable-range",properties:{"breditor/range-id":"r1"}};
  return [{name:"v6-editable-range",profile:"v6",root:doc(p([t("Dear "),t("name",range),t(", welcome.")]))},
    // Formatting that crosses the span's edge exports as one run once the mark is dropped.
    {name:"v6-editable-range-merged",profile:"v6",root:doc(p([t("Dear ",strong),t("name",strong,range),t(", welcome.")]))}];
}
function inlineBookmarks():Case[] {
  const anchor=(name:string):Literal=>({type:"breditor/bookmark-anchor",properties:{"breditor/name":name}});
  // One id span around the first stretch (styled pieces inside); a later stretch is text; a same-window link resolves.
  return [{name:"v6-inline-bookmark",profile:"v6",root:doc(p([t("See "),t("the ",anchor("terms")),t("clause",anchor("terms"),strong),t(" and "),t("again",anchor("terms"))]),p([t("Read "),t("it",link("#terms"))]))},
    // Adjacent stretches of two names are two spans.
    {name:"v6-inline-bookmark-adjacent",profile:"v6",root:doc(p([t("a",anchor("one")),t("b",anchor("two")),t("c")]))}];
}

/** V6 table and cell presentation (slice 4): every token family, a merged region, and a top caption. */
function tablePresentation():Case[] {
  const cell=(text:string,look:Json):CellSpec=>({blocks:[p(text)],look});
  return [{name:"v6-table-presentation",profile:"v6",root:doc(table([[cell("Top",{"cell-vertical-align":3,"cell-fill":1,"cell-padding":1}),{blocks:[p("Plain")]},cell("Mid",{"cell-vertical-align":2,"cell-fill":8,"cell-padding":2})],["a","b",cell("Merged",{"cell-fill":4})]],{merges:[[1,0,1,1]],caption:p("Above"),look:{"caption-side":1,"table-border":1,"table-background":2,"table-width":2}}))},
    // Default tokens export nothing; a captioned bottom table keeps its caption below.
    {name:"v6-table-presentation-defaults",profile:"v6",root:doc(table([[cell("A",{"cell-vertical-align":1,"cell-padding":2}),"B"]],{caption:p("Below"),look:{"caption-side":2,"table-border":3,"table-width":1}}))},
    // With slice 17: presentation declarations come first, then the stored General HTML attributes.
    {name:"v6-table-presentation-general-html",profile:"v6",root:doc(table([[cell("Both",{"cell-vertical-align":3,"cell-padding":3,"html-attributes":'class="k" style="border-top: 1px solid"'}),"B"]],{look:{"table-border":2,"html-attributes":'style="margin-left: 8px"'}}))},
    // Native meaning wins: a stored declaration of a property the token sets is dropped (and reported).
    {name:"v6-table-presentation-stored-overlap",profile:"v6",root:doc(table([[cell("Token",{"cell-vertical-align":3,"html-attributes":'style="vertical-align: top; border-top: 1px solid"'}),"B"]],{look:{"table-border":2,"html-attributes":'style="border: 3px dashed #888888; margin-left: 8px"'}}))}];
}

/** V6 layout and nested tables (slice 5), appended last: a layout table and a table inside a cell. */
function layoutTables():Case[] {
  return [{name:"v6-layout-table",profile:"v6",root:doc(table([["Logo","Address"]],{look:{"table-role":2,"table-border":1}}))},
    {name:"v6-nested-table",profile:"v6",root:doc(table([[{blocks:[p("Outer"),table([["In","Side"]])]},"B"]],{headerRow:true}))}];
}

/** V6 whiteboard cases (slice 21), after every earlier case so no earlier block id renumbers. */
function whiteboards():Case[] {
  const c=(name:string,root:Element):Case=>({name,profile:"v6",root});
  const o=(fields:Json,text?:string)=>el("whiteboard-object",fields,text?[t(text)]:[]);
  const board=(title:string,height:number,objects:Element[])=>el("whiteboard",{title,"board-height":height},objects);
  return [
    // Every kind and shape; rotated boxes; arrows attached to a box, a rotated shape and a stroke, a free arrow,
    // both/none heads and a dashed line; equal stacking keys (drawn in object-id order); escaped text and titles.
    c("v6-whiteboard",doc(board("Plan & <\"review\">",480,[
      o({"object-id":"idea","object-kind":"sticky",z:"h",color:"pink",geometry:[0,0,160,120,0]},"Idea\n<first> & \"best\""),
      o({"object-id":"plan","object-kind":"shape",z:"i",shape:"diamond",geometry:[320,40,120,80,15]},"Plan"),
      o({"object-id":"tri","object-kind":"shape",z:"i",shape:"triangle",color:"orange",geometry:[-200,-150,90,70,90]}),
      o({"object-id":"pill","object-kind":"shape",z:"i",shape:"rounded",color:"purple",geometry:[600,0,100,50,0]},"Rounded"),
      o({"object-id":"box","object-kind":"shape",z:"g",shape:"rectangle",color:"gray",geometry:[600,100,100,50,359]}),
      o({"object-id":"oval","object-kind":"shape",z:"j",shape:"ellipse",color:"teal",geometry:[500,300,81,41,0]}),
      o({"object-id":"note","object-kind":"text",z:"k",geometry:[-40,200,200,40,0]},"A note  with   spaces"),
      o({"object-id":"pen","object-kind":"stroke",z:"m",geometry:[10,400],path:[0,0,20,5,40,-3,55,12],"stroke-width":5,label:"Signature"}),
      o({"object-id":"ink","object-kind":"stroke",z:"m",color:"red",geometry:[300,300],path:[0,0,-10,-10]}),
      o({"object-id":"link","object-kind":"arrow",z:"n","arrow-start":{x:160,y:60,object:"idea",anchor:"right"},"arrow-end":{x:320,y:80,object:"plan",anchor:"left"},"arrow-head":"both",line:"dashed"},"then"),
      o({"object-id":"down","object-kind":"arrow",z:"o",color:"blue","arrow-start":{x:0,y:0,object:"plan",anchor:"bottom"},"arrow-end":{x:0,y:0,object:"pen",anchor:"center"}}),
      o({"object-id":"free","object-kind":"arrow",z:"p","arrow-start":{x:0,y:300},"arrow-end":{x:100,y:250},"arrow-head":"none"},"two\nlines"),
      o({"object-id":"top","object-kind":"arrow",z:"q","arrow-start":{x:5,y:5,object:"tri",anchor:"top"},"arrow-end":{x:9,y:9}}),
    ]),p("After"))),
    // Clipped text (`whiteboard-text-wrap`), a board in a quote and an empty board.
    c("v6-whiteboard-clipped",doc(el("blockquote",{},[board("Long",120,[
      o({"object-id":"s","object-kind":"sticky",z:"h",geometry:[0,0,160,40,0]},"word ".repeat(30).trim()),
      o({"object-id":"t","object-kind":"text",z:"i",geometry:[0,100,40,20,0]},"a\nb\nc"),
    ])]),board("Empty",120,[]))),
  ];
}

/** V6 HTML comment cases (slice 16), after every earlier case so no earlier block id renumbers. */
function htmlComments():Case[] {
  const c=(name:string,root:Element):Case=>({name,profile:"v6",root});
  const comment=(text:string)=>el("html-comment",{"comment-text":text},[]);
  const anchor=(id:string,placement:1|2,text:string)=>f("breditor/html-comment-anchor",{"breditor/comment-id":id,"breditor/comment-placement":placement,"breditor/comment-text":text});
  return [
    // Block comments at the root, in a quote and empty; inline comments before and after their anchors (one
    // holding two joined comments) inside formatted text; unescaped data that is valid comment text.
    c("v6-html-comments",doc(comment(" <b>&amp; \"x\" "),p([t("O",anchor("a1",2,"lead")),t("ne ",strong),t("t",strong,anchor("a2",1,"one--><!--two")),t("wo & <three>")]),el("blockquote",{},[p("Quoted"),comment("in quote")]),comment(""))),
  ];
}

/** V6 General HTML cases (slice 17), after every earlier case so no earlier block id renumbers. */
function generalHtml():Case[] {
  const c=(name:string,root:Element):Case=>({name,profile:"v6",root});
  const stack=(value:string)=>f("breditor/html-inline",{"breditor/html-stack":value});
  const block=(name:string,children:Element[],attributes?:string)=>el("html-block",{"html-name":name,...(attributes?{"html-attributes":attributes}:{})},children);
  const a=(value:string):Json=>({"html-attributes":value});
  const cell=(text:string,attributes?:string):CellSpec=>({blocks:[p(text)],...(attributes?{attributes}:{})});
  const merged=table([[cell("A",'class="x"'),cell("B",'title="covered"')],[cell("C"),cell("D",'data-k="v"')]],{merges:[[0,0,0,1]]});
  for(const [r,row] of [[cell("A",'class="x"'),cell("B",'title="covered"')],[cell("C"),cell("D",'data-k="v"')]].entries())for(const [x,spec] of row.entries())
    if(spec.attributes)((merged.children[r] as Element).children[x] as Element).properties["breditor/html-attributes"]=spec.attributes;
  return [
    // Carrier attributes merged into native start tags (style after the native style), General HTML blocks (nested),
    // grouped inline stacks (equal adjacent runs are one element; nested entries), list, item, code and table attributes,
    // and a covered merged cell whose attributes are lost (`html-feature`).
    c("v6-general-html",doc(
      p([t("ab",stack('<span class="k">')),t("c")],a('class="lead" style="margin-left: 2em"')),
      block("section",[p("Inside"),block("aside",[p([t("Deep",stack('<abbr title="Hyper &amp; &quot;Text&quot;">'))])])],'data-x="1" role="note"'),
      h(2,"Titled",a('id="t1" lang="en"')),
      p([t("A",stack('<span class="a"><kbd>')),t("B",strong,stack('<span class="a"><kbd>')),t(" C",stack('<time datetime="2026-12-11">'))]),
      el("bullet-list",a('class="l"'),[el("list-item",a('data-i="1"'),[p("Item")])]),
      pre("x = 1",a('class="language-py"')),
      merged,
      block("details",[block("summary",[p("More")]),p("Hidden")],'open=""'),
    )),
    // A paragraph holding only an inline stack: Markdown writes it as HTML.
    c("v6-general-html-inline",doc(p([t("Pre ",stack("<small>")),t("post")]))),
  ];
}

/** V6 rich footnotes and endnotes cases (slice 18), after every earlier case so no earlier block id renumbers. */
function richNotes():Case[] {
  const c=(name:string,root:Element):Case=>({name,profile:"v6",root});
  const ref=(id:string,kind:1|2)=>f("breditor/note-reference",{"breditor/note-id":id,"breditor/note-kind":kind});
  const container=(...notes:Element[])=>{const value=el("notes",{},notes);value.properties["breditor/block-id"]="breditor-notes";return value;};
  const note=(id:string,kind:1|2,...body:Element[])=>el("note",{"note-id":id,"note-kind":kind},body);
  return [
    // A footnote referenced twice, an endnote, a dangling reference, an unreferenced note, references inside a list
    // item, a table cell and a note body; every footnote body is one simple paragraph, so Markdown writes GFM footnotes.
    c("v6-notes",doc(
      p([t("Claim"),t(".",ref("a",1)),t(" again"),t("!",ref("a",1))]),
      p([t("Later"),t("?",ref("b",2)),t(" gone"),t(";",ref("x",1))]),
      ul(li(p([t("Item"),t("s",ref("c",1))]))),
      table([[{blocks:[p([t("Cel"),t("l",ref("d",2))])]},"B"],["C","D"]],{headerRow:true}),
      container(
        note("a",1,p([t("Source "),t("A",strong)])),
        note("b",2,p("End B"),p([t("Nested"),t("x",ref("c",1))])),
        note("c",1,p("Item note")),
        note("d",2,ul(li(p("Cell note")))),
        note("u",1,p("Unused")),
      ),
    )),
    // A footnote whose body has two blocks: Markdown keeps every footnote as HTML (`markdown-feature`).
    c("v6-notes-html-fallback",doc(
      p([t("One"),t("1",ref("m",1)),t(" two"),t("2",ref("s",1))]),
      container(note("m",1,h(3,"Heading"),pre("code\n")),note("s",1,p("Simple"))),
    )),
    // An empty container and a dangling endnote reference only.
    c("v6-notes-empty",doc(p([t("Dangle"),t("s",ref("zz",2))]),container())),
  ];
}

/** V6 equation numbering, after every earlier case so no earlier block id renumbers. */
function equationNumbering():Case[] {
  const c=(name:string,root:Element):Case=>({name,profile:"v6",root});
  const e=(fields:Json)=>el("embed",fields,[]);
  return [
    // Equation numbering (`numberedHtml`/`numberedMarkdown`): math in document order, inside a quote, titled and
    // placed; Mermaid is never numbered; Markdown reports one `equation-number` loss per equation.
    c("v6-embed-numbered",doc(e({"embed-kind":"math",source:"E=mc^2"}),e({"embed-kind":"mermaid",source:"graph TD"}),
      el("blockquote",{},[e({"embed-kind":"math",source:"\\ce{H2O}",title:"Water"})]),e({"embed-kind":"math",source:"a<b",align:"center"}),p("After"))),
  ];
}

/** V6 merge fields and template slots (slice 19), after every earlier case so no earlier block id renumbers. */
function templates():Case[] {
  const c=(name:string,root:Element):Case=>({name,profile:"v6",root});
  const field=(name:string,label:string,fallback?:string)=>f("breditor/merge-field",{"breditor/field-label":label,"breditor/field-name":name,...(fallback!==undefined?{"breditor/field-default":fallback}:{})});
  const slot=(name:string,label:string,required:boolean,...body:Element[])=>el("template-slot",{"slot-name":name,"slot-label":label,...(required?{"slot-required":true}:{})},body);
  return [
    // Fields with and without defaults (escaped), a field split over styles, two adjacent copies of one field, and a
    // required and an optional slot (one inside a quote); Markdown keeps labels and content with `markdown-feature`.
    c("v6-templates",doc(
      p([t("Dear "),t("First name",field("first_name","First name","friend & <co>")),t(", your order "),t("Order",strong,field("order.id","Order #")),t(" #",field("order.id","Order #")),t(".")]),
      p([t("AA",field("x","A")),t("A",strong,field("x","A"))]),
      slot("intro","Intro <text> & \"more\"",true,p("Write the introduction."),ul(li(p("Point")))),
      el("blockquote",{},[slot("closing","Closing",false,p([t("Regards, "),t("Sender",field("sender","Sender"))]))]),
    )),
  ];
}

function headingCrossReferences():Case[] {
  const first=h(1,"Introduction"),target=h(2,"Live <&> 🙂",{bookmark:"section"}),block=target.properties["breditor/block-id"];
  const xref=(heading:unknown,display:1|2,cached:string)=>f("breditor/cross-reference",{"breditor/xref-cached":cached,"breditor/xref-display":display,"breditor/xref-target":`heading:${heading}`});
  const inNote=h(3,"Note heading"),noteBlock=inNote.properties["breditor/block-id"];
  const noteRef=f("breditor/note-reference",{"breditor/note-id":"n","breditor/note-kind":2});
  const note=el("note",{"note-id":"n","note-kind":2},[inNote,p([t("Main cached <&>",xref(block,1,"Main cached <&>"))])]);
  const mainFlow:Case={name:"v6-cross-references",profile:"v6-xref",root:doc(first,
    p([t("See "),t("Old label",strong,xref(block,1,"Old label")),t(" number "),t("8",xref(block,2,"8")),t(" or "),t("Missing <&>",xref("missing",1,"Missing <&>"))]),
    target,el("table-of-contents",{}))};
  const omitted=h(4,"Unreferenced note heading"),omittedBlock=omitted.properties["breditor/block-id"];
  const omittedNote=el("note",{"note-id":"omitted","note-kind":1},[omitted]);
  const nested=h(3,"Heading in a list"),nestedBlock=nested.properties["breditor/block-id"];
  return [
    mainFlow,
    {name:"v6-cross-references-note-scope",profile:"v6-xref",root:doc(target,p([t("Note"),t(".",noteRef)]),
      p([t("Live <&> 🙂",xref(block,1,"Live <&> 🙂"))]),p([t("Note cached <&>",xref(noteBlock,1,"Note cached <&>"))]),
      p([t("9",xref(noteBlock,2,"9"))]),p([t("Omitted cached <&>",xref(omittedBlock,1,"Omitted cached <&>"))]),
      el("notes",{"block-id":"breditor-notes"},[omittedNote,note]))},
    {name:"v6-cross-references-list-target",profile:"v6-xref",root:doc(
      p([t("See "),t("Earlier heading",xref(nestedBlock,1,"Earlier heading"))]),ul(li(nested,p("List body"))))},
  ];
}

/** `targets-v1`: bookmark, note and caption targets and page and relative displays, after every earlier case. */
function crossReferenceTargets():Case[] {
  const xref=(target:string,display:1|2|3|4,cached:string)=>f("breditor/cross-reference",{"breditor/xref-cached":cached,"breditor/xref-display":display,"breditor/xref-target":target});
  const r=(target:string,display:1|2|3|4,cached:string,...formats:Literal[])=>t(cached,...formats,xref(target,display,cached));
  const anchor=f("breditor/bookmark-anchor",{"breditor/name":"spot"});
  const noteRef=(id:string,kind:1|2)=>f("breditor/note-reference",{"breditor/note-id":id,"breditor/note-kind":kind});
  const intro=h(1,"Intro <&>"),introId=intro.properties["breditor/block-id"];
  const grid=table([["Head"],["cell"]],{headerRow:true,caption:p("Sales <&>")}),gridId=grid.properties["breditor/block-id"];
  const picture=image({"alt-text":"Chart","decorative":false},[p("A chart")]),pictureId=picture.properties["breditor/block-id"];
  const notes=el("notes",{"block-id":"breditor-notes"},[el("note",{"note-id":"fn","note-kind":1},[p("Footnote body")]),el("note",{"note-id":"en","note-kind":2},[p("Endnote body")])]);
  const root=doc(intro,
    p([t("Heading "),r(`heading:${introId}`,1,"Old <&>"),t(" "),r(`heading:${introId}`,2,"9"),t(" "),r(`heading:${introId}`,3,"?"),t(" "),r(`heading:${introId}`,4,"above")]),
    p("Bookmarked paragraph",{bookmark:"para"}),
    p([t("An "),t("inline spot",anchor),t(" here"),t(".",noteRef("fn",1)),t(" More"),t(".",noteRef("en",2))]),
    p([t("Bookmarks "),r("bookmark:para",1,"Bookmarked paragraph",strong),t(" "),r("bookmark:spot",2,"1"),t(" "),r("bookmark:para",3,"?"),t(" "),r("bookmark:spot",4,"above"),t(" "),r("bookmark:gone",1,"Gone <&>")]),
    p([t("Notes "),r("note:fn",2,"1"),t(" "),r("note:en",1,"Endnote body"),t(" "),r("note:fn",3,"?"),t(" "),r("note:en",4,"above"),t(" "),r("note:zz",2,"7")]),
    p([t("Captions "),r(`caption:${gridId}`,1,"Sales <&>"),t(" "),r(`caption:${gridId}`,2,"1"),t(" "),r(`caption:${pictureId}`,3,"?"),t(" "),r(`caption:${pictureId}`,4,"below")]),
    grid,picture,notes);
  return [{name:"v6-cross-reference-targets",profile:"v6-xref-targets",root}];
}

// ---- export and compare -------------------------------------------------------------------------
type Outcome={ok:true;value:string;losses:unknown[]}|{ok:false;error:string;losses:unknown[]};
const outcome=(result:InterchangeResult<string>):Outcome=>result.ok?{ok:true,value:result.value,losses:[...result.losses]}:{ok:false,error:result.error,losses:[...result.losses]};
function goldens():string {
  ids=0;
  const cases=[...curated(),...importedFixtures(),...gfmExamples(),...randomDocuments(250),...appended(),...imagePolicy(),...documentTitle(),...textDirection(),...tableOfContents(),...embeds(),...skipItems(),...editableRanges(),...htmlComments(),...generalHtml(),...inlineBookmarks(),...richNotes(),...tablePresentation(),...imageLayouts(),...layoutTables(),...imageReferences(),...equationNumbering(),...whiteboards(),...templates(),...headingCrossReferences(),...crossReferenceTargets()];
  const lines=cases.map(c=>{
    const owner=stagingOwner(c.profile!=="v3",["v5","v6","v6-xref","v6-xref-targets"].includes(c.profile)?2:1);
    if(c.profile==="v6-xref"||c.profile==="v6-xref-targets")owner.supportsCrossReferences=()=>true;
    const exporter=createRichInterchange(owner),source=JSON.stringify({document:{root:c.root}});
    // Documents with images are also exported under the golden image URL policy (`imagedHtml`/`imagedMarkdown`).
    const imaged=hasImage(c.root)?createRichInterchange(owner,{exportImage:imageUrl}):undefined;
    // Documents with block equations are also exported with `equationNumbers` (`numberedHtml`/`numberedMarkdown`).
    const numbered=hasEquation(c.root)?createRichInterchange(owner,{equationNumbers:true}):undefined;
    return JSON.stringify({name:c.name,profile:c.profile,root:c.root,html:outcome(exporter.exportHtml(source)),markdown:outcome(exporter.exportMarkdown(source)),
      ...(imaged?{imagedHtml:outcome(imaged.exportHtml(source)),imagedMarkdown:outcome(imaged.exportMarkdown(source))}:{}),
      ...(numbered?{numberedHtml:outcome(numbered.exportHtml(source)),numberedMarkdown:outcome(numbered.exportMarkdown(source))}:{})});
  });
  const header=JSON.stringify({format:"breditor/rich-export-goldens",formatVersion:1,html:interchangeContractV1.html,markdown:interchangeContractV1.markdown,generator:"packages/breditor-interchange/tests/rust_export_goldens.test.ts"});
  return `{"header":${header},\n"cases":[\n${lines.join(",\n")}\n]}\n`;
}

/** markdown-it's emphasis punctuation class (`isPunctCharCode`) as inclusive code point ranges. */
function punctuationRanges():[number,number][] {
  const utils=new MarkdownIt().utils,ranges:[number,number][]=[];let start=-1;
  for(let code=0;code<=0x110000;code++){
    const punct=code<=0x10ffff&&!(code>=0xd800&&code<=0xdfff)&&utils.isPunctCharCode(code);
    if(punct&&start<0)start=code;
    if(!punct&&start>=0){ranges.push([start,code-1]);start=-1;}
  }
  return ranges;
}

describe("native Rust exporter goldens",()=>{
  it("ports markdown-it's Unicode punctuation table exactly",()=>{
    const source=readFileSync(new URL("../../../crates/breditor-core/src/rich_content/export/punctuation.rs",import.meta.url),"utf8");
    const ported=[...source.matchAll(/\((0x[0-9A-F]+), (0x[0-9A-F]+)\)/g)].map(m=>[Number(m[1]),Number(m[2])]);
    expect(ported).toEqual(punctuationRanges());
  });
  it(update?"regenerates the goldens":"match the committed goldens (run scripts/update-rust-export-goldens.mjs when this fails)",()=>{
    const current=goldens();
    if(update){writeFileSync(goldenUrl,current);return;}
    expect(existsSync(goldenUrl),"goldens are missing").toBe(true);
    const committed=readFileSync(goldenUrl,"utf8");
    if(committed!==current){
      const a=committed.split("\n"),b=current.split("\n"),line=a.findIndex((value,i)=>value!==b[i]);
      expect.fail(`stale Rust export goldens (first difference on line ${line+1}); run node scripts/update-rust-export-goldens.mjs and the Rust test rich_export_goldens`);
    }
  });
});
