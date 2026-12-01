import {describe,it,expect} from "vitest";
import MarkdownIt from "markdown-it";
import {createRichInterchange,markdownContentsLimits,type InterchangeOwner,type MarkdownExportOptions} from "../src/index.js";
import {GithubSlugger,markdownContentsLabel,markdownContentsLimits as limits,resolveMarkdownExport} from "../src/markdown_contents.js";
import {recordFallbackHeadings,type GithubHeadings} from "../src/markdown.js";
import {contentsLabel,docxContentsLimits,resolveContents} from "../src/docx/contents.js";

/** Parser-unit staging owner (the same shape as the other interchange unit tests). */
function staging(bookmarks=false){
  const owner:InterchangeOwner={supportsClipboardInterchange:()=>true,admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};},...(bookmarks?{supportsBookmarks:()=>true}:{})};
  return createRichInterchange(owner);
}
const el=(type:string,properties:Record<string,unknown>,children:unknown[]=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:Object.fromEntries(Object.entries(properties).map(([k,v])=>[`breditor/${k}`,v])),children});
const t=(text:string,...formats:unknown[])=>({kind:"text",text,formats});
let ids=0;
const h=(level:number,...children:unknown[])=>el("heading",{"block-id":`h${ids++}`,level},children);
const p=(text:string)=>el("paragraph",{"block-id":`p${ids++}`},[t(text)]);
const doc=(...children:unknown[])=>JSON.stringify({kind:"flow",document:{root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children}}});
const codes=(r:{readonly losses:readonly {readonly code:string;readonly count:number}[]})=>Object.fromEntries(r.losses.map(l=>[l.code,l.count]));
const strong={type:"breditor/strong",properties:{}},italic={type:"breditor-inline/italic",properties:{}},code={type:"breditor-inline/code",properties:{}};
const link=(href:string)=>({type:"breditor-inline/link",properties:{"breditor-inline/href":href,"breditor-inline/new-window":false}});
function md(json:string,options:MarkdownExportOptions={contents:true},bookmarks=false){const r=staging(bookmarks).exportMarkdown(json,options);if(!r.ok)throw Error(r.error);return r;}
/** The contents section: everything before the first blank line after the list. */
const section=(value:string)=>value.split("\n\n").slice(0,2).join("\n\n");
/** `[label](#id)` targets of the contents list, as markdown-it parses them. */
function targets(value:string):(string|null)[] {
  const tokens=new MarkdownIt().parse(section(value),{}),out:(string|null)[]=[];
  for(const token of tokens)if(token.type==="inline"&&tokens[tokens.indexOf(token)-1]?.type==="paragraph_open"&&token.map&&token.map[0]>0){
    const open=token.children?.find(c=>c.type==="link_open");out.push(open?decodeURIComponent(String(open.attrGet("href"))):null);
  }
  return out;
}

describe("GitHub-compatible heading slugs",()=>{
  it("lowercases, strips punctuation and symbols, keeps Unicode letters and turns each space into a hyphen",()=>{
    const cases:[string,string][]=[
      ["Hello World!","hello-world"],["A & B","a--b"],["1.2.3 Release","123-release"],["C++ and C#","c-and-c"],
      ["snake_case-name","snake_case-name"],["Café déjà vu","café-déjà-vu"],["Привет мир","привет-мир"],["日本語の見出し","日本語の見出し"],
      ["🎉 Party time!","-party-time"],["Ünïcödé — dash","ünïcödé--dash"],["x.y() returns `z`","xy-returns-z"],["Tab\there","tabhere"],["²nd","nd"],
      // Onigmo's \p{Word} is Alphabetic, not just L: letter numbers (Nl), Other_Alphabetic symbols and join controls stay.
      ["Ⅻ Chapter","ⅻ-chapter"],["Ⓐ list","ⓐ-list"],["क्‍ष","क्‍ष"],["a‌b","a‌b"],["½ ⅓","-"],
    ];
    for(const [text,slug] of cases)expect(new GithubSlugger().slug(text),text).toBe(slug);
  });
  it("de-duplicates with -1, -2 … and skips suffixes another heading produced",()=>{
    const s=new GithubSlugger();
    expect(["Intro","Intro","Intro-1","Intro","🎉","✨"].map(x=>s.slug(x))).toEqual(["intro","intro-1","intro-1-1","intro-2","","-1"]);
  });
});

describe("parity with the DOCX contents rules (separate copies keep the entry graphs apart)",()=>{
  it("uses the same bounds and labels",()=>{
    expect(limits).toEqual(docxContentsLimits);
    const runs:string[][]=[[],["   "],["  Intro  "],["Scope ","and goals"],["Tab\there"],["L".repeat(600)],["x".repeat(511),"😀"],["  ","  lead"," tail "]];
    for(const texts of runs){
      const node={kind:"element",type:"breditor/heading",entityId:null,properties:{},children:texts.map(text=>({kind:"text",text,formats:[]}))};
      expect(markdownContentsLabel(texts),JSON.stringify(texts)).toBe(contentsLabel(node as never).label);
    }
  });
  it("accepts and rejects the same contents values (error codes differ by API)",()=>{
    const values:unknown[]=[true,false,undefined,{},{title:" T "},{minLevel:2,maxLevel:3},{position:"start"},null,1,"yes",[],{maxLevel:7},{minLevel:0},{minLevel:4,maxLevel:2},{maxLevel:2.5},{position:"end"},{title:""},{title:"   "},{title:"a\nb"},{title:"x".repeat(257)},{title:"\uD800"},{unknown:1}];
    const outcome=(work:()=>unknown)=>{try{const r=work() as {minLevel:number;maxLevel:number;title:string}|undefined;return r&&{minLevel:r.minLevel,maxLevel:r.maxLevel,title:r.title.trim()};}catch{return "rejected";}};
    for(const value of values)expect(outcome(()=>resolveMarkdownExport({contents:value})),JSON.stringify(value)).toEqual(outcome(()=>resolveContents(value)));
  });
});

describe("opt-in Markdown contents section",()=>{
  it("keeps the output byte for byte when contents is omitted or false and omits an empty section",()=>{
    const json=doc(h(1,t("Title")),p("Body"));
    const plain=staging().exportMarkdown(json);
    expect(plain).toEqual(staging().exportMarkdown(json,{contents:false}));
    expect(plain).toEqual(staging().exportMarkdown(json,{}));
    expect(plain.ok&&plain.value).toBe("# Title\n\nBody");
    expect(md(doc(p("No headings"))).value).toBe("No headings");
    expect(md(doc(h(1,t("Only level one"))),{contents:{minLevel:2}}).value).toBe("# Only level one");
  });

  it("writes a title paragraph and a nested list of links to the generated heading ids",()=>{
    const r=md(doc(h(1,t("Getting started")),p("x"),h(2,t("Install")),h(3,t("From source")),h(2,t("Configure")),h(1,t("Reference")),h(4,t("Deep jump"))));
    expect(r.value).toBe([
      "Table of contents","",
      "* [Getting started](#getting-started)",
      "  * [Install](#install)",
      "    * [From source](#from-source)",
      "  * [Configure](#configure)",
      "* [Reference](#reference)",
      // A level 4 directly under a level 1 nests one step, not three.
      "  * [Deep jump](#deep-jump)",
      "","# Getting started","","x","","## Install","","### From source","","## Configure","","# Reference","","#### Deep jump",
    ].join("\n"));
    expect(r.losses).toEqual([]);
    // The list parses as nested lists of links and stays separate from the body.
    const html=new MarkdownIt().render(r.value);
    expect(html.startsWith('<p>Table of contents</p>\n<ul>\n<li><a href="#getting-started">Getting started</a>\n<ul>\n<li><a href="#install">Install</a>')).toBe(true);
  });

  it("de-duplicates repeated headings in document order, counting unlisted ones",()=>{
    const r=md(doc(h(1,t("Overview")),h(2,t("Notes")),h(2,t("Notes")),h(3,t("Overview")),h(2,t("Notes-1")),h(2,t("Notes"))),{contents:{minLevel:2,maxLevel:2}});
    expect(targets(r.value)).toEqual(["#notes","#notes-1","#notes-1-1","#notes-2"]);
    expect(section(r.value)).toBe("Table of contents\n\n* [Notes](#notes)\n* [Notes](#notes-1)\n* [Notes-1](#notes-1-1)\n* [Notes](#notes-2)");
  });

  it("keeps Unicode letters, drops emoji and leaves an emoji-only heading unlinked",()=>{
    const r=md(doc(h(1,t("Café déjà vu")),h(1,t("日本語")),h(1,t("🎉 Party!")),h(1,t("🎉")),h(1,t("Ελληνικά & more"))));
    expect(targets(r.value)).toEqual(["#café-déjà-vu","#日本語","#-party",null,"#ελληνικά--more"]);
    expect(section(r.value)).toContain("* 🎉\n");
    // The unlinkable entry is reported once.
    expect(codes(r)).toEqual({"markdown-feature":1});
  });

  it("derives ids from the rendered text of formatted, linked and code headings and labels them with plain text",()=>{
    const r=md(doc(
      h(2,t("Use "),t("fast",strong),t(" and "),t("safe",italic),t(" APIs")),
      h(2,t("See "),t("the docs",link("https://example.com/docs"))),
      h(2,t("Call "),t("x.y()",code),t(" [now]")),
    ));
    expect(r.value.split("\n\n").slice(2).join("\n\n")).toBe("## Use **fast** and *safe* APIs\n\n## See [the docs](<https://example.com/docs>)\n\n## Call `x.y()` \\[now\\]");
    expect(targets(r.value)).toEqual(["#use-fast-and-safe-apis","#see-the-docs","#call-xy-now"]);
    // Labels are escaped plain text: the link text never nests a second link or code span.
    expect(section(r.value).split("\n").slice(2)).toEqual(["* [Use fast and safe APIs](#use-fast-and-safe-apis)","* [See the docs](#see-the-docs)","* [Call x\\.y\\(\\) \\[now\\]](#call-xy-now)"]);
    const html=new MarkdownIt().render(section(r.value));
    expect(html).toContain('<a href="#call-xy-now">Call x.y() [now]</a>');
  });

  it("includes footnote marker numbers in the id, as GFM renders them inside the heading",()=>{
    const note={type:"breditor-footnote/footnote",properties:{"breditor-footnote/id":"n","breditor-footnote/text":"Source."}};
    const r=md(doc(h(1,t("Sources",note)),p("x")));
    expect(r.value).toBe("Table of contents\n\n* [Sources](#sources1)\n\n# Sources[^1]\n\nx\n\n[^1]: Source\\.");
  });

  it("numbers footnotes as GitHub does: Markdown references only, in order of first use",()=>{
    const note=(id:string)=>({type:"breditor-footnote/footnote",properties:{"breditor-footnote/id":id,"breditor-footnote/text":"Source."}});
    // The underlined paragraph falls back to HTML, so its marker is plain HTML numbered 1 by Breditor;
    // GitHub numbers the heading's Markdown reference `[^2]` as its first footnote, so the id is `head1`.
    const r=md(doc(el("paragraph",{"block-id":"u"},[t("Early",{type:"breditor-inline/underline",properties:{}},note("a"))]),h(1,t("Head",note("b")))));
    expect(r.value).toContain("# Head[^2]");
    expect(targets(r.value)).toEqual(["#head1"]);
  });

  it("counts HTML-kept headings in de-duplication and links them by their text",()=>{
    const underline={type:"breditor-inline/underline",properties:{}};
    // An underlined heading is raw `<h2>` HTML; GitHub still slugs it (`notes`), so the Markdown one is `notes-1`.
    const r=md(doc(h(2,t("Notes",underline)),h(2,t("Notes"))));
    expect(r.value.split("\n\n")[2]).toMatch(/^<h2[^>]*><u>Notes<\/u><\/h2>$/);
    expect(section(r.value)).toBe("Table of contents\n\n* [Notes](#notes)\n* [Notes](#notes-1)");
    // A bookmark without a V4 owner has no id on the HTML heading: it is linked by its text slug too.
    const plain=md(doc(el("heading",{"block-id":"bm",level:2,bookmark:"anchor"},[t("Marked")]),h(2,t("Marked"))));
    expect(section(plain.value)).toBe("Table of contents\n\n* [Marked](#marked)\n* [Marked](#marked-1)");
  });

  it("links a V4 bookmarked HTML heading by its bookmark id while its text slug still counts",()=>{
    // GitHub: `<h2 id="bm-anchor">Marked</h2>` keeps `bm-anchor` and also takes `marked`, so `## Marked` is `marked-1`.
    const v4=md(doc(el("heading",{"block-id":"bm",level:2,bookmark:"anchor"},[t("Marked")]),h(2,t("Marked"))),{contents:true},true);
    expect(v4.value).toContain('<h2 id="bm-anchor"');
    expect(section(v4.value)).toBe("Table of contents\n\n* [Marked](#bm-anchor)\n* [Marked](#marked-1)");
    expect(codes(v4)).toEqual({"markdown-feature":1});
  });

  it("slugs whitespace-only HTML headings as GitHub does and leaves empty ones unlinked",()=>{
    // Both fall back to raw HTML. GitHub slugs `<h1>   </h1>` as `---` (one `-` per space; a tab is
    // dropped like punctuation) and de-duplicates it; an empty `<h1></h1>` has the empty id: unlinked.
    const r=md(doc(h(1),h(1,t("   ")),h(1,t(" \t  ")),h(2,t("Real"))));
    expect(r.value.split("\n\n").slice(2,5)).toEqual(['<h1 style="white-space:pre-wrap"></h1>','<h1 style="white-space:pre-wrap">   </h1>','<h1 style="white-space:pre-wrap"> \t  </h1>']);
    expect(section(r.value)).toBe("Table of contents\n\n* Untitled heading\n* [Untitled heading](#---)\n* [Untitled heading](#----1)\n  * [Real](#real)");
    // Three headings fall back to HTML, and one entry has no link.
    expect(codes(r)).toEqual({"markdown-feature":4});
  });

  it("records HTML fallback headings by their rendered text, or as unpredictable when they cannot be matched",()=>{
    type Block=Parameters<typeof recordFallbackHeadings>[0];
    const parent=(...children:unknown[])=>el("blockquote",{"block-id":`q${ids++}`},children);
    const record=(node:unknown,html:string)=>{const out:GithubHeadings=new Map();recordFallbackHeadings(node as Block,html,out);return [...out.values()];};
    // Matched in order, nested headings included; text content as written (inline markup and whitespace).
    expect(record(parent(h(2,t("A")),p("x"),parent(h(3,t("  ")))),"<blockquote><h2>A <u>one</u></h2><p>x</p><blockquote><h3>  </h3></blockquote></blockquote>"))
      .toEqual([{text:"A one",html:true},{text:"  ",html:true}]);
    // A count mismatch or an unparseable rendering cannot be predicted: every heading of the block is unlinked.
    expect(record(parent(h(2,t("A")),h(2,t("B"))),"<h2>A</h2>")).toEqual([{text:undefined,html:true},{text:undefined,html:true}]);
    expect(record(h(2,t("A")),"<h2>A</h2><h2>A</h2>")).toEqual([{text:undefined,html:true}]);
    expect(record(h(2,t("A")),"<h2>A</h2>\u0000")).toEqual([{text:undefined,html:true}]);
    // A block without native headings records nothing, whatever its HTML holds.
    expect(record(p("x"),"<h2>x</h2>")).toEqual([]);
  });

  it("links a heading kept as HTML in a task item by its text",()=>{
    const task=el("task-list",{"block-id":"tl"},[el("task-item",{"block-id":"ti",checked:true},[h(2,t("Done"))])]);
    const r=md(doc(task,h(2,t("Done"))));
    expect(r.value).toContain('<h2 style="white-space:pre-wrap"><input type="checkbox" disabled checked>Done</h2>');
    expect(section(r.value)).toBe("Table of contents\n\n* [Done](#done)\n* [Done](#done-1)");
  });

  it("lists headings nested in quotes and lists, which GFM also gives ids",()=>{
    const quote=el("blockquote",{"block-id":"q"},[h(2,t("Quoted"))]);
    const list=el("bullet-list",{"block-id":"l"},[el("list-item",{"block-id":"li"},[h(3,t("In list"))])]);
    const r=md(doc(h(1,t("Top")),quote,list));
    expect(r.value).toBe("Table of contents\n\n* [Top](#top)\n  * [Quoted](#quoted)\n    * [In list](#in-list)\n\n# Top\n\n> ## Quoted\n\n- ### In list");
  });

  it("honours the title and level range, bounds entries and validates options before reading the source",()=>{
    const r=md(doc(h(1,t("A")),h(2,t("B")),h(3,t("C")),h(4,t("D"))),{contents:{title:"  Contents #1 <x>  ",minLevel:2,maxLevel:3,position:"start"}});
    expect(section(r.value)).toBe("Contents \\#1 \\<x\\>\n\n* [B](#b)\n  * [C](#c)");
    const many=md(doc(...Array.from({length:markdownContentsLimits.entries+3},(_,i)=>h(2,t(`H${i}`)))));
    expect(section(many.value).split("\n").filter(l=>l.startsWith("* "))).toHaveLength(markdownContentsLimits.entries);
    const long=md(doc(h(1,t("L".repeat(markdownContentsLimits.labelUnits+5)))));
    expect(section(long.value)).toContain(`* [${"L".repeat(markdownContentsLimits.labelUnits)}…](#${"l".repeat(markdownContentsLimits.labelUnits+5)})`);
    const bad:unknown[]=[null,1,"yes",[],{contents:null},{contents:1},{contents:[]},{contents:{maxLevel:7}},{contents:{minLevel:0}},{contents:{minLevel:4,maxLevel:2}},{contents:{maxLevel:2.5}},{contents:{position:"end"}},{contents:{title:""}},{contents:{title:"  "}},{contents:{title:"a\nb"}},{contents:{title:"x".repeat(257)}},{contents:{title:"\uD800"}},{contents:{unknown:1}},{other:true}];
    for(const options of bad)expect(staging().exportMarkdown("not json",options as never),JSON.stringify(options)).toEqual({ok:false,error:"unsupported-content",losses:[]});
  });
});

describe("Markdown import of a generated contents list",()=>{
  const shape=(node:{kind:string;type?:string;text?:string;formats?:{properties:Record<string,unknown>}[];children?:unknown[]}):unknown=>node.kind==="text"?(node.formats!.length?{text:node.text,href:node.formats![0]!.properties["breditor-inline/href"]}:node.text):{type:node.type!.slice(9),children:(node.children as never[]).map(shape)};
  const blocks=(r:ReturnType<ReturnType<typeof staging>["importMarkdown"]>)=>{if(!r.ok)throw Error(r.error);return (JSON.parse(r.value.structuredJson).document.root.children as never[]).map(shape);};
  const exported=()=>md(doc(h(1,t("Intro")),h(2,t("Café")),p("Body"))).value;

  it("stays an ordinary paragraph and nested list: no contents block is detected",()=>{
    // A V4 owner keeps `#…` targets in the bookmark grammar as internal links (unresolved ones stay links);
    // a non-ASCII id is outside that grammar and is reported like any other fragment link.
    const v4result=staging(true).importMarkdown(exported()),v4=blocks(v4result);
    expect(v4.slice(0,2)).toEqual([
      {type:"paragraph",children:["Table of contents"]},
      {type:"bullet-list",children:[{type:"list-item",children:[{type:"paragraph",children:[{text:"Intro",href:"#intro"}]},{type:"bullet-list",children:[{type:"list-item",children:[{type:"paragraph",children:["Café"]}]}]}]}]},
    ]);
    expect(codes(v4result)).toEqual({"unsafe-link":1});
    expect(v4.slice(2)).toEqual([{type:"heading",children:["Intro"]},{type:"heading",children:["Café"]},{type:"paragraph",children:["Body"]}]);
    // Without bookmarks, fragment links are not admitted: the list keeps its text and reports them.
    const v1=staging().importMarkdown(exported());
    expect(blocks(v1).slice(0,2)).toEqual([
      {type:"paragraph",children:["Table of contents"]},
      {type:"bullet-list",children:[{type:"list-item",children:[{type:"paragraph",children:["Intro"]},{type:"bullet-list",children:[{type:"list-item",children:[{type:"paragraph",children:["Café"]}]}]}]}]},
    ]);
    expect(codes(v1)).toEqual({"unsafe-link":2});
  });
});
