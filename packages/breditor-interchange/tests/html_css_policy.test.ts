import {describe,it,expect} from "vitest";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
import {referenceMedium} from "../src/html_stylesheet.js";
/** Author CSS policy (docs/HTML_CSS_POLICY.md) through the parser-unit staging owner. */
function adapter(){
  const owner:InterchangeOwner={supportsClipboardInterchange:()=>true,admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:"flow",structuredJson:source,plainText:""};}};
  return createRichInterchange(owner);
}
type Result=ReturnType<ReturnType<typeof adapter>["importHtml"]>;
function root(value:Result){if(!value.ok)throw Error(value.error);return JSON.parse(value.value.structuredJson).document.root;}
function texts(node:any):any[]{return node.kind==="text"?[node]:(node.children??[]).flatMap(texts);}
/** Each text run with its text colour (or null), in order. */
function colors(html:string){const result=adapter().importHtml(html);return {runs:texts(root(result)).map(run=>[run.text,run.formats.find((f:any)=>f.type==="breditor-inline/text-color")?.properties["breditor-inline/rgb24"]??null]),losses:result.losses};}
function marks(html:string){return texts(root(adapter().importHtml(html))).map(run=>[run.text,run.formats.map((f:any)=>f.type.split("/")[1]).sort()]);}
describe("author stylesheet selectors",()=>{
  it("matches attribute selectors with every matcher and the i flag",()=>{
    const {runs,losses}=colors('<style>[data-x]{color:#000001} [data-x="a b"]{color:#000002} [data-y~="b"]{color:#000003} [lang|=en]{color:#000004}'+
      '[data-z^="pre"]{color:#000005} [data-z$="post"]{color:#000006} [data-z*="mid"]{color:#000007} [data-w="ABC" i]{color:#000008} [data-v^=""]{color:#000009}</style>'+
      '<p><span data-x="q">A</span><span data-x="a b">B</span><span data-y="a b c">C</span><span lang="en-GB">D</span>'+
      '<span data-z="prefix">E</span><span data-z="a-post">F</span><span data-z="amidb">G</span><span data-w="abc">H</span><span data-v="x">I</span><span data-y="ab">J</span></p>');
    expect(runs).toEqual([["A",1],["B",2],["C",3],["D",4],["E",5],["F",6],["G",7],["H",8],["IJ",null]]);
    // The data attributes themselves are reported by the element policy, never by the selector engine.
    expect(losses).toEqual([{code:"unsupported-attribute",count:9,effect:"loss"}]);
  });
  it("matches next-sibling and subsequent-sibling combinators over elements only",()=>{
    const {runs}=colors('<style>.a + .b{color:#000002}</style><p><span class="a">x</span>text<span class="b">Y</span><span class="b">Z</span></p>');
    expect(runs).toEqual([["xtext",null],["Y",2],["Z",null]]);
    const table=marks('<style>h2 + p{color:#000001} h2 ~ p{font-weight:bold}</style><h2>H</h2><p>First</p><p>Second</p>');
    expect(table).toEqual([["H",[]],["First",["strong","text-color"]],["Second",["strong"]]]);
  });
  it("matches structural pseudo-classes, :not, :is and :where with CSS specificity",()=>{
    const {runs}=colors('<style>li:first-child{color:#000001} li:last-child{color:#000002} li:nth-child(2n+3){color:#000003}'+
      'li:nth-last-child(2){color:#000004} span:only-child{color:#000005} b:first-of-type{color:#000006} b:nth-of-type(2){color:#000007}'+
      'p:empty{color:#000008} i:not(.skip){color:#000009} :is(.k, .m) u{color:#00000a} :where(#w) s{color:#00000b} s{color:#00000c}</style>'+
      '<ul><li>1</li><li>2</li><li>3</li><li>4</li><li>5</li></ul>'+
      '<p><span>only</span></p><p><b>b1</b><i>i1</i><b>b2</b><i class="skip">i2</i></p><p class="m"><u>u</u></p><p id="w"><s>s</s></p>');
    // 5 is both :last-child and :nth-child(2n+3): equal specificity, so the later rule wins.
    expect(runs).toEqual([["1",1],["2",null],["3",3],["4",4],["5",3],["only",5],["b1",6],["i1",9],["b2",7],["i2",null],["u",10],["s",12]]);
  });
  it("supports nth-child(An+B of S), odd/even and negative steps",()=>{
    const {runs}=colors('<style>li:nth-child(odd){color:#000001} li:nth-child(even){color:#000002} li:nth-child(-n+2){font-style:italic}'+
      'li:nth-child(1 of .x){font-weight:bold}</style><ul><li>a</li><li class="x">b</li><li class="x">c</li></ul>');
    expect(runs).toEqual([["a",1],["b",2],["c",1]]);
    expect(marks('<style>li:nth-child(-n+2){font-style:italic} li:nth-child(1 of .x){font-weight:bold}</style><ul><li>a</li><li class="x">b</li><li class="x">c</li></ul>'))
      .toEqual([["a",["italic"]],["b",["italic","strong"]],["c",[]]]);
  });
  it("never matches state pseudo-classes or link states, silently",()=>{
    const {runs,losses}=colors('<style>a:link{color:#000001} a:visited{color:#000002} p:hover{color:#000003} p:focus-within{color:#000004} ::selection{color:#000005} ::-webkit-scrollbar{width:1px}</style>'+
      '<p><a href="https://example.org/">L</a></p>');
    expect(runs).toEqual([["L",null]]);expect(losses).toEqual([]);
  });
  it("drops generated content, namespaces and unknown pseudo-classes with one notice each",()=>{
    const {runs,losses}=colors('<style>p::before{content:"x";color:red} svg|a{color:red} p:frobnicate{color:red} p{color:#000001}</style><p>A</p>');
    expect(runs).toEqual([["A",1]]);expect(losses).toEqual([{code:"unsupported-style",count:3,effect:"loss"}]);
  });
  it("still bounds sibling matching work with the selectorMatching limit",()=>{
    const rules=Array.from({length:256},(_,i)=>`.s${i} ~ span{color:red}`).join("");
    const result=adapter().importHtml(`<style>${rules}</style><p>${"<span>a</span>".repeat(300)}</p>`);
    expect(result).toEqual({ok:false,error:"resource-limit",limit:"selectorMatching",losses:[]});
  });
});
describe("author at-rules",()=>{
  it("evaluates @media against the fixed desktop reference medium",()=>{
    expect(referenceMedium.width).toBe(1280);
    const {runs,losses}=colors('<style>p{color:#000001}'+
      '@media screen and (min-width:800px){.a{color:#000002}} @media only screen and (max-width:600px){.b{color:#000003}}'+
      '@media print{.c{color:#000004}} @media not print{.d{color:#000005}} @media (prefers-color-scheme:dark){.e{color:#000006}}'+
      '@media (width >= 1000px){.f{color:#000007}} @media (400px <= width <= 700px){.g{color:#000008}} @media (orientation:landscape), print{.h{color:#000009}}'+
      '@media (scripting:none){.i{color:#00000a}}</style>'+
      '<p class="a">a</p><p class="b">b</p><p class="c">c</p><p class="d">d</p><p class="e">e</p><p class="f">f</p><p class="g">g</p><p class="h">h</p><p class="i">i</p>');
    expect(runs).toEqual([["a",2],["b",1],["c",1],["d",5],["e",1],["f",7],["g",1],["h",9],["i",1]]);
    // Only the query with an unknown feature is reported.
    expect(losses).toEqual([{code:"unsupported-style",count:1,effect:"loss"}]);
  });
  it("applies style elements by their media attribute",()=>{
    const {runs}=colors('<style media="screen and (max-width: 480px)">p{color:#000001}</style><style media="all">p{font-weight:bold}</style><style media="print">p{font-style:italic}</style><p>A</p>');
    expect(runs).toEqual([["A",null]]);
    expect(marks('<style media="screen and (max-width: 480px)">p{color:#000001}</style><style media="all">p{font-weight:bold}</style><style media="print">p{font-style:italic}</style><p>A</p>')).toEqual([["A",["strong"]]]);
  });
  it("skips content-free at-rules silently and reports the rest without fetching",()=>{
    const {runs,losses}=colors('<style>@charset "utf-8"; @font-face{font-family:X;src:url(https://fonts.example/x.woff)} @page{margin:1in} @keyframes k{from{opacity:0}}'+
      '@import url(https://evil.example/x.css); @supports (display:grid){p{color:red}} p{color:#000001}</style><p>A</p>');
    expect(runs).toEqual([["A",1]]);expect(losses).toEqual([{code:"unsupported-style",count:2,effect:"loss"}]);
    expect(JSON.stringify(adapter().importHtml('<style>@import url(https://evil.example/x.css);</style><p>A</p>'))).not.toContain("evil.example");
  });
});
describe("custom properties",()=>{
  it("cascades, inherits and substitutes var() with fallbacks",()=>{
    const {runs,losses}=colors('<style>:root{--accent:#000001} .card{--accent:#000002;--text:var(--accent)} .x{color:var(--accent)} .y{color:var(--text)} .z{color:var(--missing, #000003)} .w{color:var(--missing)}</style>'+
      '<div><p class="x">root</p><div class="card"><p class="x">card</p><p class="y">text</p><p class="z">fallback</p><p class="w">invalid</p></div></div>');
    expect(runs).toEqual([["root",1],["card",2],["text",2],["fallback",3],["invalid",null]]);
    expect(losses).toEqual([{code:"unsupported-style",count:1,effect:"loss"}]);
  });
  it("keeps custom property names case-sensitive and resolves inline custom properties",()=>{
    const {runs}=colors('<div style="--Main:#000001;--main:#000002"><p style="color:var(--Main)">A</p><p style="color:var(--main)">B</p></div>');
    expect(runs).toEqual([["A",1],["B",2]]);
  });
  it("treats reference cycles as invalid, even with fallbacks",()=>{
    const {runs,losses}=colors('<style>p{--a:var(--b, #000001);--b:var(--a, #000002);color:var(--a, #000003)}</style><p>A</p>');
    expect(runs).toEqual([["A",3]]);expect(losses).toEqual([]);
  });
  it("re-expands shorthands whose value came from var()",()=>{
    expect(marks('<style>p{--f:italic bold 12px Arial;font:var(--f)}</style><p>A</p>')).toEqual([["A",["font-family","italic","strong","text-size"]]]);
  });
  it("bounds substitution depth and size",()=>{
    const chain=Array.from({length:40},(_,i)=>`--v${i}:var(--v${i+1});`).join("")+"--v40:#000001;";
    const deep=colors(`<style>p{${chain}color:var(--v0)}</style><p>A</p>`);
    expect(deep.runs).toEqual([["A",null]]);expect(deep.losses).toEqual([{code:"unsupported-style",count:1,effect:"loss"}]);
    const big=colors(`<style>p{--a:${"x".repeat(1500)};--b:var(--a) var(--a) var(--a);color:var(--b)}</style><p>A</p>`);
    expect(big.runs).toEqual([["A",null]]);expect(big.losses).toEqual([{code:"unsupported-style",count:1,effect:"loss"}]);
  });
});
describe("review fixes",()=>{
  it("does not refuse ordinary pages whose rules only test the subject element",()=>{
    const rules=Array.from({length:150},(_,i)=>`.c${i}{color:red}`).join("");
    expect(adapter().importHtml(`<style>${rules}</style>`+"<p>a <b>b</b> <i>c</i></p>".repeat(700)).ok).toBe(true);
  });
  it("keeps structural pseudo-classes linear over many siblings",()=>{
    const result=adapter().importHtml("<style>li:nth-child(2n+1){color:#000001} li:last-of-type{color:#000002}</style><ul>"+"<li>x</li>".repeat(2500)+"</ul>");
    expect(result.ok?"ok":result.error+":"+(result as {limit?:string}).limit).toBe("ok");
  });
  it("treats prototype-named declarations as ordinary unsupported styles",()=>{
    for(const name of ["constructor","__proto__","hasownproperty"]){
      const result=adapter().importHtml(`<p style="${name}:1;font-size:constructor">x</p>`);
      expect(result.ok,name).toBe(true);
    }
  });
  it("gives nth-child(An+B of S) the specificity of S",()=>{
    expect(colors('<style>li:nth-child(1 of #x){color:#000001} li.a.b.c{color:#000002}</style><ul><li id="x" class="a b c">A</li></ul>').runs).toEqual([["A",1]]);
  });
  it("decides -webkit device pixel ratio queries against the reference medium",()=>{
    const {runs,losses}=colors('<style>@media (-webkit-min-device-pixel-ratio:2){p{color:#000001}} @media (-webkit-max-device-pixel-ratio:1){p{font-weight:bold}}</style><p>A</p>');
    expect(runs).toEqual([["A",null]]);expect(losses).toEqual([]);
  });
  it("matches author selectors written for alias elements",()=>{
    expect(colors('<style>acronym{color:#000001} menu li{color:#000002}</style><p><acronym>NASA</acronym></p><menu><li>m</li></menu>').runs).toEqual([["NASA",1],["m",2]]);
  });
  it("substitutes var() after non-ASCII text whose lowercase changes length",()=>{
    expect(marks('<style>p{--s:16px;font:İtalic var(--s) Arial}</style><p>A</p>').length).toBe(1);
    expect(colors('<style>p{--c:#000001;color:var(--C, var(--c))}</style><p data-x="İ">A</p>').runs).toEqual([["A",1]]);
  });
});
