// Host font/size/color policy on import (docs/FONT_AND_COLOR_POLICY.md). Policies come from the shared Rust
// fixture; the CSS subset fixture lists in-range, out-of-range and malformed values with their exact losses.
import {readFileSync} from "node:fs";
import {describe,expect,it} from "vitest";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
import {importDocx} from "../src/docx_import.js";
import {createStandardInlineValuePolicyV1} from "@breditor/experimental-rich-content";
import {cssColor,cssFontNames,cssPixels} from "../src/value_policy.js";
import {docx,para,rootOf,run,stagingOwner} from "./docx_import_support.js";

const shared=JSON.parse(readFileSync(new URL("../../../crates/breditor-core/tests/fixtures/standard-inline-value-policy-v1.json",import.meta.url),"utf8"));
const css=JSON.parse(readFileSync(new URL("./fixtures/font-color-policy-css.json",import.meta.url),"utf8"));
const policy=(name:string)=>createStandardInlineValuePolicyV1(shared.policies[name]);
const owner:InterchangeOwner={supportsClipboardInterchange:()=>true,
  admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
  validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:"flow",structuredJson:source,plainText:""};}};
type Format={type:string;properties:Record<string,number>};
const standard=new Set(["breditor-inline/text-color","breditor-inline/background-color","breditor-inline/text-size","breditor-inline/font-family"]);
function formatsOf(root:any,text:string):Format[]{
  const walk=(node:any):any[]=>node.kind==="text"?[node]:(node.children??[]).flatMap(walk);
  const node=walk(root).find(n=>n.text===text);if(!node)throw Error(`no run ${text}`);
  return node.formats.filter((f:Format)=>standard.has(f.type));
}
const summary=(formats:Format[])=>formats.map(f=>({type:f.type,value:Object.values(f.properties)[0]})).sort((a,b)=>a.type<b.type?-1:1);

describe("HTML import under a font/size/color policy (CSS subset fixture)",()=>{
  for(const c of css.cases)it(`${c.policy}: ${c.style}`,()=>{
    const result=createRichInterchange(owner,{valuePolicy:policy(c.policy)}).importHtml(`<p><span style="${c.style.replaceAll("\"","&quot;")}">x</span></p>`);
    if(!result.ok)throw Error(result.error);
    expect(summary(formatsOf(JSON.parse(result.value.structuredJson).document.root,"x"))).toEqual(c.format?[c.format]:[]);
    expect(result.losses.map(l=>l.code)).toEqual(c.losses);
    expect(result.losses.every(l=>l.count===1)).toBe(true);
  });
  it("keeps the original schema-wide conversion when no policy is configured",()=>{
    const result=createRichInterchange(owner).importHtml('<p><span style="font-size:1e9px;color:hsl(0,100%,50%)">x</span><span style="font-family:Arial">y</span></p>');
    if(!result.ok)throw Error(result.error);
    const root=JSON.parse(result.value.structuredJson).document.root;
    expect(formatsOf(root,"x")).toEqual([]);expect(summary(formatsOf(root,"y"))).toEqual([{type:"breditor-inline/font-family",value:2}]);
    expect(result.losses).toEqual([{code:"style-approximation",count:1,effect:"loss"},{code:"unsupported-style",count:2,effect:"loss"}]);
  });
  it("admits the default <mark> yellow through the background policy in HTML and Markdown",()=>{
    const narrow=createRichInterchange(owner,{valuePolicy:policy("narrow")}),strict=createRichInterchange(owner,{valuePolicy:policy("strict")});
    for(const result of [narrow.importHtml("<p><mark>m</mark></p>"),narrow.importMarkdown("<mark>m</mark>")]){
      if(!result.ok)throw Error(result.error);
      expect(formatsOf(JSON.parse(result.value.structuredJson).document.root,"m")).toEqual([]);
      expect(result.losses.filter(l=>l.code!=="markdown-feature").map(l=>[l.code,l.count])).toEqual([["unsupported-style",1]]);
    }
    // A mark's own admitted color replaces the default without a spurious loss; a free policy keeps yellow.
    const own=narrow.importHtml('<p><mark style="background-color:#fef08a">m</mark></p>'),free=strict.importHtml("<p><mark>m</mark></p>");
    if(!own.ok||!free.ok)throw Error("import failed");
    expect(summary(formatsOf(JSON.parse(own.value.structuredJson).document.root,"m"))).toEqual([{type:"breditor-inline/background-color",value:0xfef08a}]);
    expect(own.losses).toEqual([]);
    expect(summary(formatsOf(JSON.parse(free.value.structuredJson).document.root,"m"))).toEqual([{type:"breditor-inline/background-color",value:0xffff00}]);
    expect(free.losses).toEqual([]);
    // Breditor's own mark-and-span highlight: the span's admitted color is the only admission (no default yellow refusal).
    const pair=narrow.importHtml('<p><mark style="color:inherit"><span style="background-color:#fef08a">m</span></mark></p>');
    if(!pair.ok)throw Error(pair.error);
    expect(summary(formatsOf(JSON.parse(pair.value.structuredJson).document.root,"m"))).toEqual([{type:"breditor-inline/background-color",value:0xfef08a}]);
    expect(pair.losses).toEqual([]);
    // `transparent` on a mark paints nothing, so the default yellow stays, with or without a policy.
    for(const adapter of [strict,createRichInterchange(owner)]){const t=adapter.importHtml('<p><mark style="background-color:transparent">m</mark></p>');if(!t.ok)throw Error(t.error);expect(summary(formatsOf(JSON.parse(t.value.structuredJson).document.root,"m"))).toEqual([{type:"breditor-inline/background-color",value:0xffff00}]);expect(t.losses).toEqual([]);}
  });
  it("refuses a malformed policy option when the adapter is created",()=>{
    expect(()=>createRichInterchange(owner,{valuePolicy:{format:"breditor/standard-inline-value-policy"} as never})).toThrow(TypeError);
  });
});

describe("Markdown with HTML under a policy",()=>{
  it("applies the same CSS policy to inline HTML",()=>{
    const result=createRichInterchange(owner,{valuePolicy:policy("narrow")}).importMarkdown('A <span style="font-size:1e9px;color:#ff0000;background-color:yellow">big</span> word');
    if(!result.ok)throw Error(result.error);
    expect(summary(formatsOf(JSON.parse(result.value.structuredJson).document.root,"big"))).toEqual([{type:"breditor-inline/text-color",value:0xd92d20},{type:"breditor-inline/text-size",value:40}]);
    expect(result.losses.filter(l=>l.code!=="markdown-feature").map(l=>[l.code,l.count])).toEqual([["style-approximation",2],["unsupported-style",1]]);
  });
});

describe("DOCX import under a policy",()=>{
  const body=para(run("a",'<w:color w:val="FF0000"/><w:sz w:val="200"/><w:highlight w:val="yellow"/><w:rFonts w:ascii="Comic Sans MS"/>')+run("b",'<w:shd w:val="clear" w:fill="FEF08A"/><w:sz w:val="23"/><w:rFonts w:ascii="Georgia"/>')+run("c",'<w:rFonts w:ascii="Segoe UI"/>'));
  it("clamps, snaps, maps to the palette and drops what the policy rejects",async()=>{
    const result=await importDocx(stagingOwner().owner,docx({body}),{valuePolicy:policy("narrow")});
    const root=rootOf(result);
    // 100px clamps to 40; red maps to the nearest palette red; yellow highlight is rejected; Comic Sans is unknown.
    expect(summary(formatsOf(root,"a"))).toEqual([{type:"breditor-inline/text-color",value:0xd92d20},{type:"breditor-inline/text-size",value:40}]);
    // 23 half-points are 15.33px, rounded to 15 and snapped to the 2px step (16); Georgia is in the serif stack.
    expect(summary(formatsOf(root,"b"))).toEqual([{type:"breditor-inline/background-color",value:0xfef08a},{type:"breditor-inline/font-family",value:3},{type:"breditor-inline/text-size",value:16}]);
    // Segoe UI is the built-in system font; system is unlisted and the policy adjusts it to the default (sans).
    expect(summary(formatsOf(root,"c"))).toEqual([{type:"breditor-inline/font-family",value:2}]);
    expect(result.losses.map(l=>[l.code,l.count])).toEqual([["style-approximation",4],["unsupported-style",2]]);
  });
  it("keeps the original mapping without a policy and refuses a malformed one",async()=>{
    const plain=await importDocx(stagingOwner().owner,docx({body}));
    expect(summary(formatsOf(rootOf(plain),"a"))).toEqual([{type:"breditor-inline/background-color",value:0xffff00},{type:"breditor-inline/text-color",value:0xff0000}]);
    const bad=await importDocx(stagingOwner().owner,docx({body}),{valuePolicy:{} as never});
    expect(bad.ok?null:bad.error).toBe("invalid-source");
  });
});

describe("inert CSS candidate parsers",()=>{
  it("parse only the documented grammar",()=>{
    expect(cssColor("#abc")).toEqual({syntax:"hex",rgb:0xaabbcc,opaque:true});
    expect(cssColor("rgb(10%,20,30)")).toBeNull();
    expect(cssColor("rgb(1,2)")).toBeNull();
    expect(cssColor("hsl(0 100 50)")).toEqual({syntax:"hsl",rgb:0xff0000,opaque:true});
    expect(cssColor("hsl(0,100,50)")).toBeNull();expect(cssColor("hsl(0,100%,50%)")).toEqual({syntax:"hsl",rgb:0xff0000,opaque:true});
    expect(cssPixels("1e999px")).toBe(Number.MAX_VALUE);
    expect(cssPixels("12PX".toLowerCase())).toBe(12);
    expect(cssFontNames('"A;b", serif')).toEqual(["A;b","serif"]);
    expect(cssFontNames("url(x)")).toBeNull();
    expect(cssFontNames('"",serif')).toBeNull();
  });
});
