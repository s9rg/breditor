import {describe,it,expect} from "vitest";
import {createRichInterchange,htmlImportLimitBounds,importHtmlPage,interchangeLimits,type InterchangeOptions,type InterchangeOwner} from "../src/index.js";
/** Parser-unit staging stub only: these fixtures exercise the bounds before native admission. */
function staging(options?:InterchangeOptions){
  let calls=0;const owner:InterchangeOwner={supportsClipboardInterchange:()=>true,admitClipboardRoot(kind,root){calls++;return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:"flow",structuredJson:source,plainText:""};}};
  return{owner,get calls(){return calls;},adapter:createRichInterchange(owner,options)};
}
/** Generous wall-clock bound: every fixture below finishes in well under a second on a laptop. */
const bounded=5000;
function timed<T>(work:()=>T):T{const start=performance.now(),value=work();expect(performance.now()-start).toBeLessThan(bounded);return value;}
function texts(value:{ok:boolean;value?:{structuredJson:string}}):string{
  if(!value.ok||!value.value)throw Error("expected success");
  const walk=(n:any):string=>n.kind==="text"?n.text:(n.children??[]).map(walk).join("");
  return walk(JSON.parse(value.value.structuredJson).document.root);
}
const lossCount=(value:{losses:readonly {code:string;count:number}[]},code:string)=>value.losses.find(l=>l.code===code)?.count;

describe("HTML import resource limits: refusing limits",()=>{
  it("refuses an oversized source by its UTF-16 length before counting bytes",()=>{
    const t=staging(),r=timed(()=>t.adapter.importHtml("<div>".repeat(1_000_000)));
    expect(r).toEqual({ok:false,error:"resource-limit",limit:"sourceBytes",losses:[]});expect(t.calls).toBe(0);
    const style=staging(),big=timed(()=>style.adapter.importHtml(`<style>${"p{color:red}".repeat(5_000_000)}</style><p>x</p>`));
    expect(big).toMatchObject({ok:false,error:"resource-limit",limit:"sourceBytes"});
  });
  it("refuses hostile nesting at the first element past the depth bound",()=>{
    for(const tag of ["div","b","span","blockquote","ul><li","table><tr><td"]){
      const open=`<${tag}>`,source=open.repeat(Math.floor(interchangeLimits.sourceBytes/open.length)-1)+"x";
      const t=staging(),r=timed(()=>t.adapter.importHtml(source));
      expect(r).toMatchObject({ok:false,error:"resource-limit"});expect(t.calls).toBe(0);
      if(tag!=="table><tr><td")expect(r).toMatchObject({limit:"depth"});
    }
  });
  it("refuses very wide input at the node bound",()=>{
    for(const source of ["<p>x</p>".repeat(130_000),"<br>".repeat(200_000),"<span>a</span>".repeat(70_000),"x"+"</p>".repeat(200_000),"<li>".repeat(200_000)]){
      const t=staging(),r=timed(()=>t.adapter.importHtml(source));
      expect(r).toMatchObject({ok:false,error:"resource-limit",limit:"nodes"});expect(t.calls).toBe(0);
    }
  });
  it("refuses text past textBytes, counting decoded characters but not style text",()=>{
    // The default equals the source ceiling: text that fits the source imports (962 KB of Japanese),
    // and only entity references that decode longer than they are written can pass it.
    expect(htmlImportLimitBounds.textBytes.default).toBe(interchangeLimits.sourceBytes);
    const japanese=timed(()=>staging().adapter.importHtml("<p>"+"日本語の文章。".repeat(45_800)+"</p>"));
    expect(japanese.ok).toBe(true);
    const t=staging(),r=timed(()=>t.adapter.importHtml("<p>"+"&nGt;".repeat(200_000)+"</p>"));
    expect(r).toMatchObject({ok:false,error:"resource-limit",limit:"textBytes"});expect(t.calls).toBe(0);
    const host=staging({htmlImportLimits:{textBytes:100}});
    expect(host.adapter.importHtml("<p>"+"é".repeat(51)+"</p>")).toMatchObject({ok:false,error:"resource-limit",limit:"textBytes"});
    expect(host.adapter.importHtml("<p>"+"é".repeat(40)+"</p>").ok).toBe(true);
    expect(host.adapter.importHtml(`<style>${"/* comment */".repeat(20)}</style><p>short</p>`).ok).toBe(true);
    // Entity references count as the characters they decode to.
    expect(host.adapter.importHtml("<p>"+"&amp;".repeat(60)+"</p>").ok).toBe(true);
    expect(host.adapter.importHtml("<p>"+"&amp;".repeat(101)+"</p>")).toMatchObject({ok:false,limit:"textBytes"});
  });
  it("applies host-lowered node and depth limits to HTML, Markdown and page import",()=>{
    const t=staging({htmlImportLimits:{depth:8,nodes:64}});
    expect(t.adapter.importHtml("<div>".repeat(8)+"x")).toMatchObject({ok:false,error:"resource-limit",limit:"depth"});
    expect(t.adapter.importHtml("<div>".repeat(3)+"x").ok).toBe(true);
    expect(t.adapter.importHtml("<p>x</p>".repeat(40))).toMatchObject({ok:false,error:"resource-limit",limit:"nodes"});
    expect(t.adapter.importMarkdown("> ".repeat(10)+"deep")).toMatchObject({ok:false,error:"resource-limit",limit:"depth"});
    expect(importHtmlPage(t.owner,"<p>x</p>".repeat(40),{htmlImportLimits:{nodes:64}})).toMatchObject({ok:false,error:"resource-limit",limit:"nodes"});
    const source=staging({htmlImportLimits:{sourceBytes:16}});
    expect(source.adapter.importHtml("<p>seventeen b</p>")).toMatchObject({ok:false,limit:"sourceBytes"});
    expect(source.adapter.importMarkdown("seventeen bytes!!")).toMatchObject({ok:false,limit:"sourceBytes"});
    // The limit applies to the Markdown source, not to the longer HTML it renders.
    expect(source.adapter.importMarkdown("**fifteen b**").ok).toBe(true);
  });
});

describe("HTML import resource limits: truncating limits",()=>{
  it("drops a giant attribute value and imports the element",()=>{
    const t=staging(),r=timed(()=>t.adapter.importHtml(`<p title="${"a".repeat(900_000)}">kept</p>`));
    expect(texts(r)).toBe("kept");expect(lossCount(r,"resource-limit-attribute-bytes")).toBe(1);
    // The dropped attribute is never seen again, so it is not also an unknown attribute.
    expect(lossCount(r,"unsupported-attribute")).toBeUndefined();
  });
  it("keeps at most `attributes` attributes per element",()=>{
    const attrs=Array.from({length:500},(_,i)=>`data-a${i}=""`).join(" ");
    const r=timed(()=>staging().adapter.importHtml(`<p ${attrs}>kept</p>`));
    expect(texts(r)).toBe("kept");expect(lossCount(r,"resource-limit-attributes")).toBe(436);expect(lossCount(r,"unsupported-attribute")).toBe(64);
    const host=staging({htmlImportLimits:{attributes:1}}).adapter.importHtml('<a href="https://example.org/" title="t" class="c">link</a>');
    expect(lossCount(host,"resource-limit-attributes")).toBe(2);
    expect(JSON.stringify(host.ok&&JSON.parse(host.value.structuredJson))).toContain("https://example.org/");
  });
  it("applies the attribute limits to html/body attributes merged by the parser",()=>{
    const r=staging({htmlImportLimits:{attributes:2}}).adapter.importHtml('<p>x</p><body a="1" b="2" c="3"><p>y</p>');
    expect(texts(r)).toBe("xy");expect(lossCount(r,"resource-limit-attributes")).toBe(1);
  });
  it("drops oversized and excess style attributes without hiding or refusing content",()=>{
    const r=staging({htmlImportLimits:{styleAttributes:2}}).adapter.importHtml('<p style="color:red">a</p><p style="color:red">b</p><p style="display:none">c</p><p style="display:none">d</p>');
    expect(texts(r)).toBe("abcd");expect(lossCount(r,"resource-limit-style-attributes")).toBe(2);
    const big=staging().adapter.importHtml(`<p style="display:none;${"color:red;".repeat(1000)}">shown</p>`);
    expect(texts(big)).toBe("shown");expect(lossCount(big,"resource-limit-style-attribute-bytes")).toBe(1);
  });
  it("drops style elements past styleElements and stylesheetBytes",()=>{
    const many=timed(()=>staging().adapter.importHtml("<style>p{font-weight:bold}</style>".repeat(100)+"<p>x</p>"));
    expect(texts(many)).toBe("x");expect(lossCount(many,"resource-limit-style-elements")).toBe(100-htmlImportLimitBounds.styleElements.default);
    const huge=timed(()=>staging().adapter.importHtml(`<style>${"p{color:red}".repeat(80_000)}</style><p>x</p>`));
    expect(texts(huge)).toBe("x");expect(lossCount(huge,"resource-limit-stylesheet-bytes")).toBe(1);
    // A later block that still fits the total is read.
    const later=staging({htmlImportLimits:{stylesheetBytes:64}}).adapter.importHtml(`<style>${"x".repeat(100)}</style><style>p{font-weight:bold}</style><p>x</p>`);
    expect(lossCount(later,"resource-limit-stylesheet-bytes")).toBe(1);
    expect(later.ok&&later.value.structuredJson).toContain("breditor/strong");
  });
  it("stops reading rules and declarations past cssRules and cssDeclarations",()=>{
    const rules=timed(()=>staging().adapter.importHtml(`<style>${Array.from({length:3000},(_,i)=>`.c${i}{color:red}`).join("")}</style><p class="c1">x</p>`));
    expect(texts(rules)).toBe("x");expect(lossCount(rules,"resource-limit-css-rules")).toBe(3000-256);
    const list=timed(()=>staging().adapter.importHtml(`<style>${Array(5000).fill("p").join(",")}{color:red}</style><p>x</p>`));
    expect(lossCount(list,"resource-limit-css-rules")).toBe(5000-256);
    const declarations=staging({htmlImportLimits:{stylesheetBytes:256*1024}}).adapter.importHtml(`<style>p{${"color:red;".repeat(9000)}}</style><p>x</p>`);
    expect(texts(declarations)).toBe("x");expect(lossCount(declarations,"resource-limit-css-declarations")).toBe(9000-8192);
  });
  it("bounds pathological CSS by the stylesheet budget",()=>{
    const sources=["{".repeat(60_000),"(".repeat(60_000),"p{color:"+"(".repeat(30_000)+"}","@media screen{".repeat(4000)+"p{color:red}","/*".repeat(30_000),"p{background:url("+"a".repeat(60_000)+")}",`p:not(${":not(".repeat(10_000)}a${")".repeat(10_000)}){}`];
    for(const css of sources){const r=timed(()=>staging().adapter.importHtml(`<style>${css}</style><p>x</p>`));expect(texts(r)).toBe("x");}
  });
  it("drops an over-long link URL with a resource-limit notice, not an unsafe-link one",()=>{
    const r=staging().adapter.importHtml(`<a href="https://example.org/${"a".repeat(3000)}">text</a>`);
    expect(texts(r)).toBe("text");expect(lossCount(r,"resource-limit-url-bytes")).toBe(1);expect(lossCount(r,"unsafe-link")).toBeUndefined();
    const host=staging({htmlImportLimits:{urlBytes:24}});
    const short=host.adapter.importHtml('<a href="https://example.org/">a</a>'),long=host.adapter.importHtml('<a href="https://example.org/long/path">b</a>');
    expect(short.ok&&short.value.structuredJson).toContain("https://example.org/");expect(lossCount(short,"resource-limit-url-bytes")).toBeUndefined();
    expect(long.ok&&long.value.structuredJson).not.toContain("example.org");expect(lossCount(long,"resource-limit-url-bytes")).toBe(1);
    // Scheme policy is unchanged: a short unsafe URL is still `unsafe-link`.
    expect(lossCount(host.adapter.importHtml('<a href="javascript:x">c</a>'),"unsafe-link")).toBe(1);
  });
});

describe("HTML import resource limits: parser work stays linear",()=>{
  // Tight bounds: each of these took tens of seconds before the fix and takes well under 1 s now.
  const fast=2000;
  function quick<T>(work:()=>T):T{const start=performance.now(),value=work();expect(performance.now()-start).toBeLessThan(fast);return value;}
  it("measures a reconstructed formatting element's attributes once",()=>{
    // parse5 re-creates `<b>` in every later `<p>` from the same token attributes.
    const big=quick(()=>staging().adapter.importHtml(`<p><b title="${"t".repeat(250_000)}">x`+"<p>y".repeat(10_000)));
    expect(big.losses).toEqual(expect.any(Array));
    const t=staging({htmlImportLimits:{attributes:2}}),r=quick(()=>t.adapter.importHtml('<p><b a1="1" a2="2" a3="3" a4="4" a5="5" a6="6">x'+"<p>y".repeat(100)));
    expect(texts(r)).toBe("x"+"y".repeat(100));
    expect(lossCount(r,"resource-limit-attributes")).toBe(4);
    const bytes=staging({htmlImportLimits:{attributeBytes:4}}).adapter.importHtml('<p><b title="too long">x'+"<p>y".repeat(100));
    expect(lossCount(bytes,"resource-limit-attribute-bytes")).toBe(1);
    const style=staging({htmlImportLimits:{styleAttributeBytes:4}}).adapter.importHtml('<p><b style="color:red">x'+"<p>y".repeat(100));
    expect(lossCount(style,"resource-limit-style-attribute-bytes")).toBe(1);
  });
  it("tokenizes a tag with very many attributes in linear time",()=>{
    for(const count of [50_000,140_000]){
      const source="<p "+Array.from({length:count},(_,i)=>`a${i.toString(36)}`).join(" ")+">x</p>";
      expect(source.length).toBeLessThan(interchangeLimits.sourceBytes);
      const r=quick(()=>staging().adapter.importHtml(source));
      expect(texts(r)).toBe("x");expect(lossCount(r,"resource-limit-attributes")).toBe(count-htmlImportLimitBounds.attributes.default);
    }
    // Duplicate names keep first-wins semantics and their parse error.
    const dup=staging().adapter.importHtml('<a href="https://example.org/" href="https://example.com/">x</a>');
    expect(dup.ok&&dup.value.structuredJson).toContain("example.org");expect(dup.ok&&dup.value.structuredJson).not.toContain("example.com");
    expect(lossCount(dup,"html-repaired")).toBe(1);
    expect(quick(()=>staging().adapter.importHtml("<p "+"a ".repeat(400_000)+">x</p>"))).toMatchObject({ok:false,limit:"nodes"});
  });
  it("does not count prose text runs as repair work",()=>{
    const prose=quick(()=>staging().adapter.importHtml("<p>"+"word ".repeat(150_000)+"</p>"));
    expect(prose.ok).toBe(true);
    // Real repair work past its bound has its own name.
    expect(staging({htmlImportLimits:{nodes:16}}).adapter.importHtml("<b><p>x</b>".repeat(20))).toMatchObject({ok:false,error:"resource-limit"});
  });
});

describe("HTML import resource limits: failure shape",()=>{
  it("names rendered Markdown output past the output budget as outputBytes",()=>{
    const r=timed(()=>staging().adapter.importMarkdown("&".repeat(900_000)));
    expect(r).toMatchObject({ok:false,error:"resource-limit",limit:"outputBytes"});
  });
  it("puts `limit` on import failures only",()=>{
    const t=staging(),huge="x".repeat(interchangeLimits.sourceBytes+1);
    expect(t.adapter.importHtml(huge)).toMatchObject({limit:"sourceBytes"});
    for(const r of [t.adapter.exportHtml(huge),t.adapter.exportMarkdown(huge)]){expect(r).toMatchObject({ok:false,error:"resource-limit"});expect("limit" in r).toBe(false);}
  });
});

describe("HTML import resource limits: fuzz-style fixtures stay bounded",()=>{
  const fill=(unit:string)=>unit.repeat(Math.floor((interchangeLimits.sourceBytes-64)/unit.length));
  const fixtures:Record<string,string>={
    "entity bomb":fill("&amp;"),
    "numeric entities":fill("&#x1F600;"),
    "long zero-padded entities":fill("&#000000000065;"),
    "unknown entities":fill("&notanentity;"),
    "misnested formatting":fill("<b><i><u></b></i></u>"),
    "adoption agency":fill("<a><p><a>x"),
    "unterminated comment":"<p>x</p><!--"+"-".repeat(500_000),
    "bogus comments":fill("<!x>"),
    "unclosed attribute":'<p title="'+"x".repeat(900_000),
    "unclosed tags":fill("<p <b <i"),
    "stray end tags":fill("</x>"),
    "end tags before html":fill("</p>"),
    "nested tables":fill("<table><tr><td>"),
    "select soup":fill("<select><option>"),
    "foreign content":fill("<svg><math>"),
    "control characters":fill("\u0001\u0002<p>\u000b"),
    "doctype soup":fill("<!DOCTYPE html>"),
    "cdata in html":fill("<![CDATA[x]]>"),
    "style attributes":fill('<span style="color:red;font-weight:bold">x</span>'),
    "class tokens":`<p class="${Array.from({length:200},(_,i)=>`c${i}`).join(" ")}">x</p>`,
    "many images":fill('<img src="x" alt="a">'),
    "wide table":"<table><tr>"+"<td>x</td>".repeat(5000)+"</tr></table>",
    "tall table":"<table>"+"<tr><td>x</td></tr>".repeat(5000)+"</table>",
  };
  for(const [name,source] of Object.entries(fixtures)){
    it(`${name}: a bounded result with a closed error code`,()=>{
      const t=staging(),r=timed(()=>t.adapter.importHtml(source));
      if(r.ok)expect(t.calls).toBe(1);
      else{expect(["resource-limit","unsupported-content","malformed-table","empty"]).toContain(r.error);if(r.error!=="resource-limit")expect("limit" in r).toBe(false);}
      for(const loss of r.losses)expect(loss.code).toMatch(/^[a-z][a-z0-9-]{0,63}$/);
      expect(JSON.stringify(r.losses)).not.toContain("example");
    },30_000);
  }
});

describe("HTML import resource limits: host configuration",()=>{
  it("documents each limit's default and maximum",()=>{
    for(const bound of Object.values(htmlImportLimitBounds)){expect(Number.isSafeInteger(bound.default)).toBe(true);expect(bound.default).toBeGreaterThan(0);expect(bound.max).toBeGreaterThanOrEqual(bound.default);}
    expect(htmlImportLimitBounds.depth.max).toBe(interchangeLimits.depth);expect(htmlImportLimitBounds.sourceBytes.max).toBe(interchangeLimits.sourceBytes);expect(htmlImportLimitBounds.urlBytes.max).toBe(2048);
  });
  it("throws at creation for an unknown name or an out-of-range value",()=>{
    const {owner}=staging();
    expect(()=>createRichInterchange(owner,{htmlImportLimits:{bogus:1} as never})).toThrow(TypeError);
    expect(()=>createRichInterchange(owner,{htmlImportLimits:[] as never})).toThrow(TypeError);
    for(const value of [0,-1,1.5,Number.NaN,"8" as never,interchangeLimits.depth+1])expect(()=>createRichInterchange(owner,{htmlImportLimits:{depth:value}})).toThrow(RangeError);
    expect(()=>createRichInterchange(owner,{htmlImportLimits:{nodes:htmlImportLimitBounds.nodes.max}})).not.toThrow();
    expect(()=>importHtmlPage(owner,"<p>x</p>",{htmlImportLimits:{urlBytes:4096}})).toThrow(RangeError);
  });
  it("lets a host raise a limit within its maximum",()=>{
    const source="<p>x</p>".repeat(20_000);
    expect(staging().adapter.importHtml(source)).toMatchObject({ok:false,limit:"nodes"});
    const raised=staging({htmlImportLimits:{nodes:htmlImportLimitBounds.nodes.max}}).adapter.importHtml(source);
    // More parsed nodes are accepted; the fixed output bound still applies to what is produced.
    expect(raised).toMatchObject({ok:false,limit:"outputNodes"});
  });
});
