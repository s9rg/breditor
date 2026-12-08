import {describe,it,expect} from "vitest";
import {createRichInterchange,interchangeContractV1,type InterchangeOwner} from "../src/index.js";
import {markdownHtml} from "../src/markdown.js";
import {gfmAutolinks} from "../src/gfm_autolink.js";
import {Budget} from "../src/budget.js";
/** Opt-in `gfm: true` Markdown (docs/GFM_CONFORMANCE.md) through the parser-unit staging owner. */
function adapter(){
  const owner:InterchangeOwner={supportsClipboardInterchange:()=>true,admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:"flow",structuredJson:source,plainText:""};}};
  return createRichInterchange(owner);
}
const gfm=(source:string)=>markdownHtml(source,new Budget(),false,false,true).trim();
const plain=(source:string)=>markdownHtml(source,new Budget()).trim();
const links=(text:string,startOk=true)=>gfmAutolinks(text,startOk).map(l=>[text.slice(l.start,l.end),l.href]);
describe("GFM extended autolinks",()=>{
  it("links www, http(s), ftp and email literals with GitHub's targets",()=>{
    expect(links("see www.commonmark.org and https://a.example/x?y=1 or ftp://b.example. mail foo.bar+baz@x-y.example.org.")).toEqual([
      ["www.commonmark.org","http://www.commonmark.org"],["https://a.example/x?y=1","https://a.example/x?y=1"],["ftp://b.example","ftp://b.example"],
      ["foo.bar+baz@x-y.example.org","mailto:foo.bar+baz@x-y.example.org"]]);
  });
  it("applies the left boundary, trailing punctuation, parentheses and entity rules",()=>{
    expect(links("xwww.a.example (www.a.example/b_(c)) *www.b.example/?!.,:*_~")).toEqual([["www.a.example/b_(c)","http://www.a.example/b_(c)"],["www.b.example/","http://www.b.example/"]]);
    expect(links("www.a.example/q&amp; www.b.example/q&hl;")).toEqual([["www.a.example/q","http://www.a.example/q"],["www.b.example/q","http://www.b.example/q"]]);
    expect(links("www.a.example/he<lp")).toEqual([["www.a.example/he","http://www.a.example/he"]]);
    expect(links("www.a.example",false)).toEqual([]);
  });
  it("rejects invalid domains and emails",()=>{
    expect(links("www.example")).toEqual([["www.example","http://www.example"]]);
    expect(links("www.a_b.example www.a.b_c http://x a@b a@b.c_ a@b.c- @b.c")).toEqual([]);
    expect(links("www.x_y.a.example")).toEqual([["www.x_y.a.example","http://www.x_y.a.example"]]);
  });
  it("never links inside code, links or raw anchor HTML",()=>{
    expect(gfm("`www.a.example` [www.b.example](https://c.example/) <a href=\"https://d.example/\">www.e.example</a> <https://f.example>"))
      .toBe('<p><code>www.a.example</code> <a href="https://c.example/">www.b.example</a> <a href="https://d.example/">www.e.example</a> <a href="https://f.example">https://f.example</a></p>');
  });
  it("leaves the default dialect and the autolink-v1 opt-in unchanged",()=>{
    expect(plain("www.a.example ~x~")).toBe("<p>www.a.example ~x~</p>");
    expect(markdownHtml("www.a.example",new Budget(),true).trim()).toBe('<p><a href="https://www.a.example/">www.a.example</a></p>');
    expect(gfm("www.a.example")).toBe('<p><a href="http://www.a.example">www.a.example</a></p>');
  });
  it("still applies the HTML link policy to every target",()=>{
    const result=adapter().importMarkdown("ftp://a.example/x and a@b.example and www.c.example",{gfm:true});
    if(!result.ok)throw Error(result.error);
    expect(result.losses).toEqual([{code:"unsafe-link",count:2,effect:"loss"}]);
    expect(result.value.structuredJson).toContain("http://www.c.example/");
    expect(result.value.structuredJson).not.toMatch(/"breditor-inline\/href":"(?:ftp|mailto):/);
  });
});
describe("GFM single-tilde strikethrough",()=>{
  it("strikes ~text~ beside ~~text~~ under flanking rules",()=>{
    expect(gfm("~one~ and ~~two~~ and ~a *b* c~")).toBe("<p><del>one</del> and <del>two</del> and <del>a <em>b</em> c</del></p>");
    expect(gfm("a ~ b ~ c, x~y, ~unclosed")).toBe("<p>a ~ b ~ c, x~y, ~unclosed</p>");
    // An escaped tilde is never a delimiter, but a later one can still close (as in cmark-gfm).
    expect(gfm("\\~a~ ~b, \\~c~")).toBe("<p>~a~ <del>b, ~c</del></p>");
    expect(gfm("`~code~` ~*mixed~*")).toBe("<p><code>~code~</code> ~<em>mixed~</em></p>");
  });
  it("imports as the strikethrough format",()=>{
    const result=adapter().importMarkdown("~gone~ kept",{gfm:true});if(!result.ok)throw Error(result.error);
    const runs=JSON.parse(result.value.structuredJson).document.root.children[0].children;
    expect(runs.map((r:any)=>[r.text,r.formats.map((f:any)=>f.type)])).toEqual([["gone",["breditor-inline/strike"]],[" kept",[]]]);
  });
});
describe("GFM option and contract",()=>{
  it("rejects non-boolean values and names the dialect",()=>{
    expect(adapter().importMarkdown("x",{gfm:"yes" as unknown as boolean})).toMatchObject({ok:false,error:"unsupported-content"});
    expect(interchangeContractV1.markdownGfm).toBe("opt-in-gfm-0.29-extensions");
  });
});
describe("0.29-gfm spellings",()=>{
  it("writes table alignment attributes, del, task marker spaces and one strong for nested bold",()=>{
    expect(plain("| a | b |\n|:-:|--:|\n| c | d |")).toContain('<th align="center">a</th>');
    expect(plain("~~x~~")).toBe("<p><del>x</del></p>");
    expect(plain("- [x] done")).toContain('<input type="checkbox" disabled checked> done');
    expect(plain("____foo____ **a *b **c** d* e**")).toBe("<p><strong>foo</strong> <strong>a <em>b <strong>c</strong> d</em> e</strong></p>");
  });
});
describe("raw <template> in Markdown",()=>{
  it("closes an unclosed template at the end of its block so later blocks survive",()=>{
    const result=adapter().importMarkdown("<template>\n\nhidden\n\n# Later\n\npara <template>x\n\nLast");
    if(!result.ok)throw Error(result.error);
    const texts=JSON.parse(result.value.structuredJson).document.root.children.map((b:any)=>b.children.map((r:any)=>r.text??"").join(""));
    expect(texts).toEqual(["hidden","Later","para","Last"]);
  });
});
describe("GFM mode stays linear on hostile input",()=>{
  for(const [name,source] of [["trailing parentheses","www.a.com/"+")".repeat(200000)],["entity suffixes","www.a.com/"+"&a;".repeat(60000)],
    ["single tildes","~a~ ".repeat(7000)],["unpaired tildes","~a ".repeat(150000)],["tildes across depths","*"+"~a ".repeat(30000)+"* "+"b~ ".repeat(30000)]] as const){
    // Either a result or a named resource limit, but never quadratic work.
    it(name,()=>{const started=performance.now();try{markdownHtml(source,new Budget(),false,false,true);}catch(error){expect(String(error)).toMatch(/resource-limit/);}expect(performance.now()-started).toBeLessThan(5000);});
  }
  it("matches www. and schemes case-sensitively",()=>{expect(links("WWW.a.example HTTP://b.example")).toEqual([]);});
});
