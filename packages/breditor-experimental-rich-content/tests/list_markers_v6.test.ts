// @vitest-environment jsdom
import {describe,expect,it} from "vitest";
import {render} from "../src/render.js";
import {presentationModel} from "../src/model.js";
import {bulletStyleOf,displayedListOrdinals,listItemValueOf} from "../src/list_numbering_presentation.js";
import {bulletStyleControl,legalNumberingControl,listItemValueControl,listMarkerToolbarControls,listNumberingControl,selectedBulletList,selectedOrderedItem} from "../src/list_numbering_controls.js";
import {legalListMarkers} from "../src/list_structure.js";
import {encodeBulletStylePatch,encodeListItemValuePatch} from "../src/list_numbering_serialization.js";
import {createRichToolbarV4,createRichToolbarV5,createRichToolbarV6} from "../src/rich_toolbar_v4.js";
import {createStandardRichInlinePresentationV1} from "../src/standard_inline_v1.js";
import type {RichCoreEditor,RichView} from "../src/core.js";
import {renderStaticDocument,staticInlineCatalogV1} from "../../breditor-editor/src/static_document.js";

const fingerprint=`sha256:${"ab".repeat(32)}`;
const el=(type:string,properties:Record<string,unknown>,children:unknown[]=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:Object.fromEntries(Object.entries(properties).map(([k,v])=>[`breditor/${k}`,v])),children});
const p=(id:string,text:string)=>el("paragraph",{"block-id":id},[{kind:"text",text,formats:[]}]);
const item=(id:string,props:Record<string,unknown>={},children:unknown[]=[])=>el("list-item",{"block-id":id,...props},[p(`${id}-p`,id),...children]);
/** An ordered list from 4 with an explicit ordinal on "b", a bullet list whose child list stores square, and
 * an explicit ordinal inside a bullet list (stored, never shown). */
function documentJson(ordered:Record<string,unknown>={}):string{
 const inner=el("bullet-list",{"block-id":"inner","bullet-style":3},[item("y")]);
 return JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"breditor/rich-test",version:1},schemaFingerprint:fingerprint,root:el("document",{"document-id":"doc"},[
  el("ordered-list",{"block-id":"num",start:4,...ordered},[item("a"),item("b",{"list-item-value":10}),item("c")]),
  el("bullet-list",{"block-id":"bul"},[item("x",{"list-item-value":7},[inner])]),
 ])});
}
const caret=(block:string)=>({kind:"text" as const,anchor:{block,offset:"0",affinity:"after" as const},focus:{block,offset:"0",affinity:"after" as const}});
function view(json:string,selection:RichView["selection"]=null):RichView{
 return {format:"breditor/rich-view",formatVersion:1,revision:"1",documentJson:json,readOnly:false,selection,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:100,grid:null,tables:[]} as unknown as RichView;
}
const model=(json:string,selection:RichView["selection"]=null)=>presentationModel(view(json,selection),"original");
const catalogJson=JSON.stringify({format:"breditor/inline-format-catalog",formatVersion:1,schema:{name:"breditor/rich-test",version:1,fingerprint},formats:[...staticInlineCatalogV1].sort((a,b)=>a.kind<b.kind?-1:1)});
const owner=(language:4|5|6,markers=language===6)=>({supportsStandardInlineControls:()=>true,caretFormats:()=>[],inlineFormatState:(kind:string)=>({format:"breditor/rich-inline-format-state",formatVersion:1,formatKind:kind,schema:{name:"breditor/rich-test",version:1,fingerprint},state:{kind:"unset"}}),richLanguageVersion:()=>language,linkPolicyVersion:()=>language>=5?2:1,supportsListNumbering:()=>true,supportsListMarkers:()=>markers,supportsTextLanguage:()=>true,supportsImageLinks:()=>true,supportsDetails:()=>true,supportsTableCaptions:()=>true,supportsPageBreaks:()=>true,supportsBookmarks:()=>true,supportsBlockLayout:()=>true,blockLayoutState:()=>({format:"breditor/rich-block-layout-state",formatVersion:1,schema:{name:"t",version:1,fingerprint},blocks:"0",alignment:{kind:"unavailable"},direction:{kind:"unavailable"},indent:{kind:"unavailable"},lineHeightPercent:{kind:"unavailable"}})}) as unknown as RichCoreEditor;

describe("rich V6 list marker presentation",()=>{
 it("renders a stored bullet marker over the cycle, decimal-leading-zero by CSSOM and item ordinals only in ordered lists",()=>{
  const surface=document.createElement("div");render(surface,model(documentJson({"list-style":6})),{});
  const num=surface.querySelector<HTMLOListElement>("[data-rich-block=num]")!;
  expect(num.hasAttribute("type")).toBe(false);expect(num.style.listStyleType).toBe("decimal-leading-zero");
  expect(surface.querySelector("[data-rich-block=b]")!.getAttribute("value")).toBe("10");
  expect(surface.querySelector("[data-rich-block=a]")!.hasAttribute("value")).toBe(false);
  expect(surface.querySelector("[data-rich-block=x]")!.hasAttribute("value")).toBe(false);
  expect(surface.querySelector("[data-rich-block=inner]")!.getAttribute("type")).toBe("square");
  expect(surface.querySelector("[data-rich-block=bul]")!.hasAttribute("type")).toBe(false);
  // Clearing the style removes the CSSOM declaration (no empty style attribute is left behind).
  const plain=document.createElement("div");render(plain,model(documentJson({})),{});
  expect(plain.querySelector("[data-rich-block=num]")!.hasAttribute("style")).toBe(false);
 });
 it("computes displayed ordinals and legal markers from item ordinals",()=>{
  const m=model(documentJson()),list=m.nodes.get("num")!;
  expect(displayedListOrdinals(list)).toEqual([4,10,11]);
  expect(listItemValueOf(m.nodes.get("b")!)).toBe(10);
  expect(bulletStyleOf(m.nodes.get("inner")!)).toBe("square");
  expect(bulletStyleOf(m.nodes.get("bul")!)).toBeUndefined();
  const reversed=model(documentJson({"list-reversed":true}));
  expect(displayedListOrdinals(reversed.nodes.get("num")!)).toEqual([4,10,9]);
  const legal=legalListMarkers(m.root);
  expect(["a","b","c"].map(id=>legal.get(m.nodes.get(id)!))).toEqual(["4.","10.","11."]);
 });
 it("matches the static renderer",()=>{
  const html=renderStaticDocument(JSON.parse(documentJson({"list-style":6})),{fragment:true});
  expect(html).toContain('style="list-style-type:decimal-leading-zero"');
  expect(html).toMatch(/<li[^>]* value="10"/);
  expect(html).toMatch(/<ul[^>]* type="square"/);
  expect(html).not.toMatch(/value="7"/);
  expect(()=>renderStaticDocument(JSON.parse(documentJson({"list-style":7})),{fragment:true})).toThrow();
 });
});

describe("rich V6 list marker controls",()=>{
 it("target the owning bullet list and ordered item only",()=>{
  const json=documentJson();
  expect(selectedBulletList(model(json,caret("y-p")))?.properties["breditor/block-id"]).toBe("inner");
  expect(selectedBulletList(model(json,caret("x-p")))?.properties["breditor/block-id"]).toBe("bul");
  expect(selectedBulletList(model(json,caret("a-p")))).toBeUndefined();
  expect(selectedOrderedItem(model(json,caret("b-p")))?.properties["breditor/block-id"]).toBe("b");
  expect(selectedOrderedItem(model(json,caret("x-p")))).toBeUndefined();
 });
 it("read stored values and send only changes",()=>{
  const json=documentJson(),bullet=bulletStyleControl(owner(6)),ordinal=listItemValueControl(owner(6));
  expect(bullet.read(model(json,caret("y-p")))).toEqual({kind:"uniform",values:{style:"square"}});
  expect(bullet.read(model(json,caret("x-p")))).toEqual({kind:"uniform",values:{style:"default"}});
  expect(bullet.patch(model(json,caret("y-p")),{style:"square"})).toBeNull();
  expect(bullet.patch(model(json,caret("y-p")),{style:"circle"})).toEqual({list:"inner",style:"circle"});
  expect(bullet.patch(model(json,caret("y-p")),{style:"default"})).toEqual({list:"inner",style:null});
  expect(()=>bullet.patch(model(json,caret("y-p")),{style:"decimal"})).toThrow(TypeError);
  expect(ordinal.read(model(json,caret("b-p")))).toEqual({kind:"uniform",values:{value:"10"}});
  expect(ordinal.read(model(json,caret("a-p")))).toEqual({kind:"unset",values:{value:""}});
  expect(ordinal.patch(model(json,caret("b-p")),{value:""})).toEqual({item:"b",value:null});
  expect(ordinal.patch(model(json,caret("a-p")),{value:"2"})).toEqual({item:"a",value:2});
  expect(ordinal.patch(model(json,caret("b-p")),{value:"10"})).toBeNull();
  for(const value of ["0","-1","1.5","2147483648","x"])expect(()=>ordinal.patch(model(json,caret("a-p")),{value})).toThrow(TypeError);
  expect(ordinal.read(model(json,caret("x-p")))).toEqual({kind:"unavailable"});
 });
 it("offer decimal-leading-zero and the marker controls only to a V6 owner",()=>{
  const json=documentJson(),m=model(json,caret("a-p"));
  expect(listNumberingControl(owner(6)).patch(m,{style:"decimal-leading-zero"})).toEqual({list:"num",style:"decimal-leading-zero"});
  expect(()=>listNumberingControl(owner(4)).patch(m,{style:"decimal-leading-zero"})).toThrow(TypeError);
  expect(listNumberingControl(owner(6)).fields[0]!.options!.map(o=>o.value)).toContain("decimal-leading-zero");
  expect(listNumberingControl(owner(4)).fields[0]!.options!.map(o=>o.value)).not.toContain("decimal-leading-zero");
  expect(()=>bulletStyleControl(owner(4))).toThrow("rich V6 owner");
  expect(()=>listMarkerToolbarControls(owner(6,false))).toThrow("rich V6 owner");
  const presentation=createStandardRichInlinePresentationV1(catalogJson,undefined,2),core=owner(6);
  const v6=createRichToolbarV6(core,presentation);
  expect(v6.some(c=>c.id==="bullet-style")&&v6.some(c=>c.id==="list-item-value")&&v6.some(c=>c.id==="list-legal")).toBe(true);
  const context={core,model:model(json,caret("y-p")),allocate:()=>"id",stamp:()=>({replica:"1",counter:"1",lamport:"1"})};
  expect(v6.find(c=>c.id==="bullet-style")!.command(context,undefined,{style:"disc"})).toEqual({kind:"setBulletStyle",data:{list:"inner",style:"disc"}});
  expect(()=>v6.find(c=>c.id==="bullet-style")!.command({...context,core:owner(6)},undefined,{style:"disc"})).toThrow("different Rust owner");
  const v4=createRichToolbarV4(owner(4,false),createStandardRichInlinePresentationV1(catalogJson));
  expect(v4.some(c=>c.id==="bullet-style"||c.id==="list-item-value")).toBe(false);
  const v5=createRichToolbarV5(owner(5,false),createStandardRichInlinePresentationV1(catalogJson,undefined,2));
  expect(v5.some(c=>c.id==="bullet-style"||c.id==="list-item-value"||c.id==="list-legal")).toBe(false);
 });
});

describe("rich V6 stored legal numbering",()=>{
 const legalJson=()=>JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"breditor/rich-test",version:1},schemaFingerprint:fingerprint,root:el("document",{"document-id":"doc"},[
  el("ordered-list",{"block-id":"outer",start:1,"list-legal":true},[item("a",{},[el("ordered-list",{"block-id":"inner",start:1},[item("x"),item("y")])]),item("b")]),
  el("ordered-list",{"block-id":"plain",start:1},[item("p")]),
 ])});
 it("numbers only the stored chain without the host option, live and static alike",()=>{
  const surface=document.createElement("div");render(surface,model(legalJson()),{});
  const marker=(id:string)=>surface.querySelector(`[data-rich-block=${id}]`)!.getAttribute("data-rich-legal-marker");
  expect([marker("a"),marker("x"),marker("y"),marker("b"),marker("p")]).toEqual(["1.","1.1.","1.2.","2.",null]);
  expect(surface.querySelector("[data-rich-block=outer]")!.hasAttribute("data-rich-legal")).toBe(true);
  expect(surface.querySelector("[data-rich-block=plain]")!.hasAttribute("data-rich-legal")).toBe(false);
  const html=renderStaticDocument(JSON.parse(legalJson()));
  expect(html).toContain('data-rich-legal-marker="1.2."');
  expect(html).toContain("<style data-breditor-legal-lists");
  expect(renderStaticDocument(JSON.parse(documentJson()))).not.toContain("data-breditor-legal-lists");
 });
 it("the Multi-level numbers control targets the chain's outermost list",()=>{
  const control=legalNumberingControl(owner(6)),m=model(legalJson(),caret("x-p"));
  expect(control.read(m)).toEqual({kind:"uniform",values:{legal:"on"}});
  expect(control.patch(m,{legal:"off"})).toEqual({list:"outer",legal:false});
  expect(control.patch(m,{legal:"on"})).toBeNull();
  expect(control.patch(model(legalJson(),caret("p-p")),{legal:"on"})).toEqual({list:"plain",legal:true});
  expect(()=>control.patch(m,{legal:"maybe"})).toThrow(TypeError);
  expect(()=>legalNumberingControl(owner(5))).toThrow("rich V6 owner");
 });
});

describe("rich V6 marker intent snapshots",()=>{
 it("refuse non-primitive or non-integer values instead of turning them into a clear",()=>{
  expect(encodeListItemValuePatch({item:"b",value:3})).toEqual({item:"b",value:3});
  expect(encodeListItemValuePatch({item:"b",value:null})).toEqual({item:"b",value:null});
  expect(encodeBulletStylePatch({list:"l",style:"square"})).toEqual({list:"l",style:"square"});
  for(const bad of [{item:"b",value:Number.NaN},{item:"b",value:1.5},{item:"b",value:"2"},{item:"b"},{item:"b",value:2,extra:1},null])expect(()=>encodeListItemValuePatch(bad as never)).toThrow(TypeError);
  for(const bad of [{list:"l",style:"Disc"},{list:"l",style:{toJSON:()=>"disc"}},{list:1,style:null},{list:"l"}])expect(()=>encodeBulletStylePatch(bad as never)).toThrow(TypeError);
 });
});
