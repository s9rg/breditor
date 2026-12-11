// @vitest-environment jsdom
// Rich V6 custom blocks (docs/RICH_LANGUAGE_V6.md slice 15): the opaque value law mirrored from Rust, opaque-card
// presentation with host renderers, and the controls generated from a resolved registry manifest.
import {describe,expect,it} from "vitest";
import {canonicalCustomAttributes,createCustomBlockElement,customAttributesAdmitted,customBlockControlDefinitions,customBlockToolbarControls,customBlockValue,customKindAdmitted,parseCustomBlockManifest,type RichCustomBlockManifest} from "../src/custom_block.js";
import {requireRichEmbedHost} from "../src/embed.js";
import type {ElementNode} from "../src/model.js";

const node=(kind:string,attributes:string,fallback?:string,revision=2):ElementNode=>({kind:"element",type:"breditor/custom-block",entityId:null,properties:{"breditor/block-id":"c","breditor/custom-kind":kind,"breditor/custom-revision":revision,"breditor/custom-attributes":attributes,...(fallback!==undefined?{"breditor/custom-fallback":fallback}:{})},children:[]} as unknown as ElementNode);
// The manifest Rust returns for the registry of `rich_custom_blocks_v6.rs` with `tones` overridden to info+danger.
const manifest:RichCustomBlockManifest=parseCustomBlockManifest(JSON.stringify([{kind:"acme/callout",revision:2,label:"Callout",
 attributes:{body:{maxBytes:200,multiline:true,type:"string",required:false},level:{minimum:1,maximum:3,type:"integer",required:false},open:{type:"boolean",required:false},
  title:{maxBytes:40,multiline:false,type:"string",required:false},tone:{values:["info","warning","danger"],allowedBy:"tones",type:"enum",required:true}},
 options:{compact:false,tones:["info","danger"]}}]));
const model=(selected?:ElementNode)=>({view:{selection:selected?{kind:"node",block:"c"}:{kind:"text",anchor:{block:"p",offset:0},focus:{block:"p",offset:0}}},nodes:new Map(selected?[["c",selected]]:[])});

describe("rich V6 custom blocks",()=>{
 it("mirrors the Rust kind and attribute law",()=>{
  expect(customKindAdmitted("acme/callout")).toBe(true);
  for(const kind of ["breditor/x","Acme/x","acme","a/b/c","a/","/b",`a/${"x".repeat(65)}`])expect(customKindAdmitted(kind),kind).toBe(false);
  expect(canonicalCustomAttributes({tone:"warning",title:"Heads up",level:2,open:true})).toBe('{"level":2,"open":true,"title":"Heads up","tone":"warning"}');
  expect(customAttributesAdmitted(`{"a":"${"x".repeat(16*1024)}"}`)).toBe(false);
  expect(customBlockValue(node("acme/callout",'{"tone":"info"}',"F"))).toEqual({kind:"acme/callout",revision:2,attributes:{tone:"info"},fallback:"F"});
  expect(customBlockValue(node("acme/callout",'{"b":1,"a":2}'))).toBeUndefined();
  expect(customBlockValue(node("acme/callout","{}","tab\tin fallback"))).toBeUndefined();
 });
 it("shows an opaque card unless a host renderer for the kind succeeds",async()=>{
  const opaque=createCustomBlockElement(document,node("vendor/chart","{}","A chart"),undefined);
  expect(opaque.dataset["customState"]).toBe("opaque");expect(opaque.getAttribute("contenteditable")).toBe("false");expect(opaque.dataset["selectNode"]).toBe("c");
  expect(opaque.textContent).toContain("A chart");expect(opaque.textContent).toContain("vendor/chart");
  const ready=createCustomBlockElement(document,node("acme/callout",'{"tone":"info"}'),{"acme/callout":(value,target)=>{target.textContent=`Callout ${String(value.attributes["tone"])}`;}});
  expect(ready.dataset["customState"]).toBe("ready");expect(ready.querySelector(".breditor-custom-block-rendered")?.textContent).toBe("Callout info");
  expect(ready.querySelector<HTMLElement>(".breditor-custom-block-card")?.hidden).toBe(true);
  const refused=createCustomBlockElement(document,node("acme/callout","{}"),{"acme/callout":()=>false});
  expect(refused.dataset["customState"]).toBe("opaque");expect(refused.querySelector(".breditor-custom-block-rendered")).toBeNull();
  const thrown=createCustomBlockElement(document,node("acme/callout","{}"),{"acme/callout":()=>{throw Error("x");}});
  expect(thrown.dataset["customState"]).toBe("opaque");
  const rejected=createCustomBlockElement(document,node("acme/callout","{}"),{"acme/callout":()=>Promise.reject(Error("x"))});
  await Promise.resolve();await Promise.resolve();
  expect(rejected.dataset["customState"]).toBe("opaque");expect(rejected.querySelector(".breditor-custom-block-rendered")).toBeNull();
  // Prototype keys are never renderers.
  expect(createCustomBlockElement(document,node("a/constructor","{}"),{}).dataset["customState"]).toBe("opaque");
  expect(()=>requireRichEmbedHost({customBlocks:{"acme/callout":()=>undefined}})).not.toThrow();
  expect(()=>requireRichEmbedHost({customBlocks:{"breditor/x":()=>undefined}})).toThrow(TypeError);
  expect(()=>requireRichEmbedHost({customBlocks:{"acme/callout":"<script>"}})).toThrow(TypeError);
 });
 it("generates fields from the schema, narrows enums by the resolved options and checks input",()=>{
  const [definition]=customBlockControlDefinitions(manifest);if(!definition)throw Error("definition");
  expect(definition.id).toBe("custom-block:acme/callout");
  expect(definition.fields.map(field=>[field.id,field.type])).toEqual([["body","textarea"],["level","number"],["open","select"],["title","text"],["tone","select"],["__fallback","textarea"]]);
  expect(definition.fields.find(field=>field.id==="tone")?.options?.map(option=>option.value)).toEqual(["info","danger"]);
  expect(definition.read(model())).toEqual({kind:"unset"});
  expect(definition.apply(model(),{tone:"danger",level:"2",open:"true",title:"Hi",body:"a\r\nb",__fallback:"F"})).toEqual({attributes:{body:"a\nb",level:2,open:true,title:"Hi",tone:"danger"},fallback:"F"});
  for(const values of [{},{tone:"warning"},{tone:"info",level:"4"},{tone:"info",level:"1.5"},{tone:"info",title:"two\nlines"},{tone:"info",title:"x".repeat(41)},{tone:"info",__fallback:"tab\t"},{tone:"info",title:"tab\there"},{tone:"info",title:"cr\ronly"}])
   expect(()=>definition.apply(model(),values),JSON.stringify(values)).toThrow(TypeError);
  // A stored "warning" outside the narrowed set still reads, and a selected block of the kind is edited.
  const selected=node("acme/callout",'{"level":1,"tone":"warning"}',"Old");
  expect(definition.read(model(selected))).toEqual({kind:"uniform",values:{__fallback:"Old",body:"",level:"1",open:"",title:"",tone:"warning"}});
  expect(definition.apply(model(selected),{tone:"info"})).toEqual({attributes:{tone:"info"},edit:"c"});
  // Leaving the narrowed-away stored value blank says it can no longer be kept, never drops it silently.
  expect(()=>definition.apply(model(selected),{tone:"",level:"1"})).toThrow(/no longer allowed/);
  expect(definition.read(model(node("vendor/chart","{}")))).toEqual({kind:"unset"});
  // A kind with more attributes than the form holds gets no generated control.
  const wide=Object.fromEntries(Array.from({length:8},(_,index)=>[`a${index}`,{type:"boolean",required:false}]));
  expect(customBlockControlDefinitions(parseCustomBlockManifest(JSON.stringify([{kind:"acme/wide",revision:1,label:"Wide",attributes:wide,options:{}}])))).toEqual([]);
 });
 it("binds local controls to an owner with an installed registry",()=>{
  const core={richLanguageVersion:()=>6,supportsCustomBlocks:()=>true,customBlockManifest:()=>manifest};
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [control]=customBlockToolbarControls(core as any);if(!control)throw Error("control");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const context:any={core,model:{...model(),parents:new Map()},allocate:(prefix:string)=>`${prefix}-1`};
  expect(control.command(context,undefined,{tone:"info"})).toEqual({kind:"insertCustomBlock",data:{position:{parent:{kind:"document"},before:null},block:"custom-1",kind:"acme/callout",attributes:{tone:"info"}}});
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  expect(customBlockToolbarControls({richLanguageVersion:()=>5} as any)).toEqual([]);
 });
});
