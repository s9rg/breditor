// @vitest-environment jsdom
// Rich V6 explicit run direction (docs/RICH_LANGUAGE_V6.md slice 7): the presentation renders `dir` inside any
// language span so the explicit value wins over the derived one, the toolbar control reads native state and
// emits closed intents, and the wrapper refuses anything but ltr, rtl or null before Rust.
import {describe,expect,it} from "vitest";
import {render} from "../src/render.js";
import {presentationModel} from "../src/model.js";
import {createStandardRichInlinePresentationV1} from "../src/standard_inline_v1.js";
import {encodeTextDirectionIntent,textDirectionControl,textDirectionOf,richTextDirectionRecipeV6} from "../src/text_direction.js";
import type {RichInlineFormatState,RichView} from "../src/core.js";
import {staticInlineCatalogV4} from "../../breditor-editor/src/static_document.js";

const fingerprint=`sha256:${"cd".repeat(32)}`;
const catalog=JSON.stringify({format:"breditor/inline-format-catalog",formatVersion:1,schema:{name:"breditor/rich-test",version:1,fingerprint},formats:[...staticInlineCatalogV4].sort((a,b)=>a.kind<b.kind?-1:1)});
const lang=(tag:string)=>({type:"breditor/text-language",properties:{"breditor/language-tag":tag}});
const dir=(code:number)=>({type:"breditor/text-direction",properties:{"breditor/direction":code}});
function view(runs:unknown[]):RichView{
 const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"p"},children:runs}]};
 return {format:"breditor/rich-view",formatVersion:1,revision:"1",documentJson:JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"breditor/rich-test",version:1},schemaFingerprint:fingerprint,root}),readOnly:false,selection:null,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:"100"} as unknown as RichView;
}

describe("rich V6 run direction rendering",()=>{
 it("renders an inert dir span inside the language span, so the explicit value wins",()=>{
  const presentation=createStandardRichInlinePresentationV1(catalog);
  const order=presentation.recipesOuterToInner.map(recipe=>recipe.formatKind);
  expect(order[0]).toBe("breditor-inline/link");
  expect(order.indexOf("breditor/text-language")).toBeLessThan(order.indexOf("breditor/text-direction"));
  expect(presentation.recipesOuterToInner.find(r=>r.formatKind==="breditor/text-direction")).toMatchObject({element:"span",classes:["breditor-text-direction"],attributes:{kind:"safeTextDirectionV1",propertyName:"breditor/direction"}});
  const surface=document.createElement("div");
  render(surface,presentationModel(view([{kind:"text",text:"العربية",formats:[lang("ar"),dir(1)]},{kind:"text",text:"plain",formats:[dir(2)]}]),"original"),{inlinePresentation:presentation});
  const language=surface.querySelector("span.breditor-text-language")!,inner=language.querySelector("span.breditor-text-direction")!;
  expect(language.getAttribute("dir")).toBe("rtl");expect(inner.getAttribute("dir")).toBe("ltr");expect(inner.textContent).toBe("العربية");
  const spans=[...surface.querySelectorAll("span.breditor-text-direction")];
  expect(spans.map(span=>[span.textContent,span.getAttribute("dir")])).toEqual([["العربية","ltr"],["plain","rtl"]]);
 });
 it("exports a frozen recipe and reads stored values strictly",()=>{
  expect(Object.isFrozen(richTextDirectionRecipeV6)).toBe(true);
  expect([textDirectionOf(dir(1)),textDirectionOf(dir(2)),textDirectionOf(dir(0)),textDirectionOf(lang("ar"))]).toEqual(["ltr","rtl",undefined,undefined]);
 });
});

describe("rich V6 run direction control and intent",()=>{
 const owner=(state:RichInlineFormatState,language:5|6=6,capable=language===6)=>({richLanguageVersion:()=>language,supportsTextDirection:()=>capable,
  inlineFormatState:(kind:string)=>({format:"breditor/rich-inline-format-state",formatVersion:1,formatKind:kind,schema:{name:"t",version:1,fingerprint},state})});
 it("reads native state and emits closed intents; Inherit clears",()=>{
  expect(textDirectionControl(owner({kind:"uniform",format:dir(2)} as RichInlineFormatState)).read()).toEqual({kind:"uniform",values:{value:"rtl"}});
  expect(textDirectionControl(owner({kind:"unset"})).read()).toEqual({kind:"uniform",values:{value:"inherit"}});
  expect(textDirectionControl(owner({kind:"mixed"} as RichInlineFormatState)).read()).toEqual({kind:"mixed"});
  const control=textDirectionControl(owner({kind:"unset"}));
  expect([control.direction({value:"ltr"}),control.direction({value:"rtl"}),control.direction({value:"inherit"}),control.direction({})]).toEqual([{direction:"ltr"},{direction:"rtl"},{direction:null},null]);
  expect(()=>control.direction({value:"auto"})).toThrow(TypeError);
  expect(()=>textDirectionControl(owner({kind:"unset"},5))).toThrow("rich V6");
 });
 it("snapshots only ltr, rtl or null",()=>{
  expect(encodeTextDirectionIntent({direction:"rtl"})).toEqual({direction:"rtl"});
  expect(encodeTextDirectionIntent({direction:null})).toEqual({direction:null});
  for(const bad of [{direction:"RTL"},{direction:2},{},{direction:"ltr",extra:1},[],null])expect(()=>encodeTextDirectionIntent(bad)).toThrow(TypeError);
 });
});
