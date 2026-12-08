import {describe,it,expect} from "vitest";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
import {elementDisposition,htmlElementPolicy} from "../src/html_element_policy.js";
/**
 * Every element of the WHATWG HTML element index (2026-12) plus the obsolete elements of its
 * "Non-conforming features" section has exactly one declared import disposition, and import follows it.
 */
const current=["a","abbr","address","area","article","aside","audio","b","base","bdi","bdo","blockquote","body","br","button","canvas","caption","cite","code","col","colgroup",
  "data","datalist","dd","del","details","dfn","dialog","div","dl","dt","em","embed","fieldset","figcaption","figure","footer","form","h1","h2","h3","h4","h5","h6","head","header",
  "hgroup","hr","html","i","iframe","img","input","ins","kbd","label","legend","li","link","main","map","mark","math","menu","meta","meter","nav","noscript","object","ol",
  "optgroup","option","output","p","picture","pre","progress","q","rp","rt","ruby","s","samp","script","search","section","select","selectedcontent","slot","small","source","span",
  "strong","style","sub","summary","sup","svg","table","tbody","td","template","textarea","tfoot","th","thead","time","title","tr","track","u","ul","var","video","wbr"];
const obsolete=["acronym","applet","basefont","bgsound","big","blink","center","dir","font","frame","frameset","isindex","keygen","listing","marquee","menuitem","multicol",
  "nextid","nobr","noembed","noframes","param","plaintext","rb","rtc","spacer","strike","tt","xmp"];
/** Void elements, and elements the tree builder rewrites or relocates in body content. */
const voids=new Set(["area","base","br","col","embed","hr","img","input","link","meta","source","track","wbr","param","keygen","basefont","bgsound","spacer","frame","isindex","nextid"]);
const parserSpecial=new Set(["html","head","body","frameset","frame","plaintext","table","caption","colgroup","col","tbody","thead","tfoot","tr","td","th","li","svg","math","template","select","option","optgroup","selectedcontent"]);
function adapter(){
  const owner:InterchangeOwner={supportsClipboardInterchange:()=>true,admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:"flow",structuredJson:source,plainText:""};}};
  return createRichInterchange(owner);
}
const text=(n:any):string=>n.kind==="text"?n.text:(n.children??[]).map(text).join("");
const runs=(n:any):any[]=>n.kind==="text"?[n]:(n.children??[]).flatMap(runs);
function convert(html:string){
  const result=adapter().importHtml(html,{kind:"flow"});if(!result.ok)throw Error(`${html}: ${result.error}`);
  const root=JSON.parse(result.value.structuredJson).document.root;
  return {blocks:root.children.map((b:any)=>[b.type.split("/")[1],text(b)]),runs:runs(root),codes:Object.fromEntries(result.losses.map(l=>[l.code,l.count]))};
}
describe("HTML element policy",()=>{
  it("declares every current and obsolete HTML element exactly once",()=>{
    const all=[...current,...obsolete];
    expect(new Set(all).size).toBe(all.length);
    expect(all.filter(name=>!Object.hasOwn(htmlElementPolicy,name))).toEqual([]);
    expect(Object.keys(htmlElementPolicy).filter(name=>!all.includes(name))).toEqual([]);
    for(const name of obsolete)expect(htmlElementPolicy[name]!.obsolete??["dir","listing","xmp","plaintext","acronym"].includes(name),name).toBeTruthy();
  });
  it("defaults unknown and custom elements to inline-unsupported",()=>{
    expect(elementDisposition("x-widget")).toBe("inline-unsupported");expect(elementDisposition("foo")).toBe("inline-unsupported");
    expect(elementDisposition("constructor")).toBe("inline-unsupported");
    expect(convert("<p>a <x-widget>b</x-widget></p>")).toEqual({blocks:[["paragraph","a b"]],runs:[{kind:"text",text:"a b",formats:[]}],codes:{"unsupported-element":1}});
    expect(convert("<p>before</p><x-card><p>inside</p></x-card><p>after</p>").blocks).toEqual([["paragraph","before"],["paragraph","inside"],["paragraph","after"]]);
  });
  for(const name of [...current,...obsolete]){
    const rule=htmlElementPolicy[name]!;
    if(parserSpecial.has(name)||rule.disposition==="mapped")continue;
    it(`${name}: ${rule.disposition}`,()=>{
      const markup=voids.has(name)?`<${name}>`:`<${name}>content</${name}>`;
      switch(rule.disposition){
        case "container":case "semantic-container":case "paragraph":{
          // A block never merges with neighboring inline text.
          const result=convert(`lead<p>before</p>${markup}tail`);
          expect(result.blocks).toEqual([["paragraph","lead"],["paragraph","before"],["paragraph","content"],["paragraph","tail"]]);
          expect(result.codes["unsupported-element"]??0).toBe(rule.disposition==="semantic-container"?1:0);
          break;
        }
        case "alias":{
          const expected=rule.as==="ul"?[]:rule.as==="pre"?[["paragraph","before"],["code-block","content"]]:[["paragraph","beforecontent"]];
          if(rule.as==="ul")expect(convert(`<p>before</p><${name}><li>content</li></${name}>`).blocks).toEqual([["paragraph","before"],["bullet-list","content"]]);
          else expect(rule.as==="abbr"?convert(`<p>before<${name}>content</${name}></p>`).blocks:convert(`<p>before</p>${markup}`).blocks).toEqual(expected);
          break;
        }
        case "inline-format":{
          const result=convert(`<p>a ${markup}</p>`),run=result.runs.find(r=>r.text==="content");
          expect(run?.formats.map((f:any)=>f.type.split("/")[1])).toEqual([rule.format==="code"?"code":rule.format]);
          expect(result.codes).toEqual(rule.approximate?{"style-approximation":1}:{});
          break;
        }
        case "quotation":expect(convert(`<p>a ${markup} <q>x<q>y</q></q></p>`)).toEqual({blocks:[["paragraph","a “content” “x‘y’”"]],runs:[{kind:"text",text:"a “content” “x‘y’”",formats:[]}],codes:{}});break;
        case "inline-text":{
          const result=convert(`<p>a ${markup}</p>`);
          expect(result.blocks).toEqual([["paragraph",voids.has(name)?"a":"a content"]]);expect(result.codes).toEqual({});
          break;
        }
        case "inline-unsupported":{
          const result=convert(`<p>a ${markup}</p>`);
          expect(result.blocks).toEqual([["paragraph","a content"]]);expect(result.codes).toEqual({"unsupported-element":1});
          break;
        }
        case "removed":{
          const result=convert(`<p>a ${markup}</p>`);
          expect(JSON.stringify(result.blocks)).not.toContain("content");expect(result.codes["removed-content"]).toBeGreaterThan(0);
          break;
        }
        case "metadata":{
          const result=convert(`<p>a ${name==="style"?"<style>.unused{color:red}</style>":markup}</p>`);
          expect(JSON.stringify(result.blocks)).not.toContain("content");expect(result.codes).toEqual({});
          break;
        }
      }
    });
  }
  it("rewrites plaintext, which swallows the rest of the source, as one code block",()=>{
    expect(convert("<p>before</p><plaintext>a <b>not markup</b>").blocks).toEqual([["paragraph","before"],["code-block","a <b>not markup</b>"]]);
  });
  it("starts a block for inline elements with a block CSS display, never for replaced elements",()=>{
    const result=convert('<p>a<span style="display:block">b</span>c<a href="https://example.org/" style="display:flex">d</a><img alt="e" src="x" style="display:block"></p>');
    expect(result.blocks).toEqual([["paragraph","a"],["paragraph","b"],["paragraph","c"],["paragraph","d"],["paragraph","e"]]);
    expect(convert('<style>.row{display:block}</style><p><span class="row">one</span><span class="row">two</span></p>').blocks).toEqual([["paragraph","one"],["paragraph","two"]]);
    expect(convert('<p><span style="display:inline">x</span>y</p>').blocks).toEqual([["paragraph","xy"]]);
    expect(convert('<p><span style="display:ruby">x</span></p>').codes).toEqual({"unsupported-style":1});
  });
});
describe("author-CSS blocks inside single-block text",()=>{
  it("puts a display:block run of a heading on its own line",()=>{
    const result=convert('<style>.kicker{display:block}</style><h1><span class="kicker">Field notes</span>River survey</h1><h2>A<span style="display:block">B</span></h2>');
    expect(result.blocks).toEqual([["heading","Field notes\nRiver survey"],["heading","A\nB"]]);
  });
});
describe("browser converted spaces",()=>{
  it("reads WebKit's Apple-converted-space and Chromium's bare boundary span as the original space",()=>{
    expect(convert('<p>a<span class="Apple-converted-space"> </span><b>b</b></p>').runs.map(r=>r.text)).toEqual(["a ","b"]);
    expect(convert('<p>a<span> </span><b>b</b></p>').runs.map(r=>r.text)).toEqual(["a ","b"]);
  });
  it("keeps deliberate no-break spaces",()=>{
    // Several characters, a styled span, or a bare span at the end of its parent.
    expect(convert('<p>a<span class="Apple-converted-space">   </span>b</p>').runs.map(r=>r.text)).toEqual(["a   b"]);
    expect(convert('<p>a<span style="color:red"> </span>b</p>').runs.map(r=>r.text)).toEqual(["a"," ","b"]);
    expect(convert('<p>a<span> </span></p>').runs.map(r=>r.text)).toEqual(["a "]);
    expect(convert('<p>a&nbsp;b</p>').runs.map(r=>r.text)).toEqual(["a b"]);
  });
});
describe("converted spaces next to whitespace",()=>{
  it("keeps a trailing no-break space followed only by whitespace or comments",()=>{
    expect(convert('<p>B<span> </span>\n</p>').runs.map(r=>r.text)).toEqual(["B "]);
    expect(convert('<p>B<span> </span><!-- c --></p>').runs.map(r=>r.text)).toEqual(["B "]);
    expect(convert('<p>\n<span> </span>B</p>').runs.map(r=>r.text)).toEqual([" B"]);
  });
});
