// @vitest-environment jsdom
// Embed placement (docs/RICH_LANGUAGE_V6.md slice 12, owner decision 2026-12-11): a built-in alignment and a host
// style token validated against the host's declared list, mirrored from Rust `embed.rs`.
import {describe,expect,it} from "vitest";
import {readFileSync} from "node:fs";
import {createEmbedElement,declaredEmbedStyle,embedControlDefinitions,embedFieldsAdmitted,embedStyleTokenAdmitted,requireRichEmbedHost,richEmbedAlignments,richEmbedStyleTokenBytes,type RichEmbedHost} from "../src/embed.js";
import type {ElementNode} from "../src/model.js";

const node=(fields:Record<string,unknown>,block="e"):ElementNode=>({kind:"element",type:"breditor/embed",entityId:null,properties:{"breditor/block-id":block,...Object.fromEntries(Object.entries(fields).map(([k,v])=>[`breditor/${k}`,v]))},children:[]} as unknown as ElementNode);
const model=(embed?:ElementNode)=>({view:{selection:embed?{kind:"node",block:"e"}:{kind:"text"}},nodes:new Map(embed?[["e",embed]]:[])}) as never;
const host:RichEmbedHost={styles:[{token:"callout",label:"Callout"},{token:"side-note",label:"Side note"}]};
const math={"embed-kind":"math",source:"x"};

describe("embed placement",()=>{
 it("matches the Rust alignments and token bound",()=>{
  const rust=readFileSync(`${process.cwd()}/../../crates/breditor-core/src/rich_content/embed.rs`,"utf8");
  const list=/RICH_EMBED_ALIGNMENTS: &\[&str\] = &\[([^\]]*)\]/.exec(rust)![1]!;
  expect([...list.matchAll(/"([^"]+)"/g)].map(m=>m[1])).toEqual([...richEmbedAlignments]);
  expect(rust).toContain(`RICH_EMBED_STYLE_TOKEN_BYTES: usize = ${richEmbedStyleTokenBytes};`);
 });
 it("admits each alignment and lawful tokens on every kind, and refuses anything else",()=>{
  for(const align of richEmbedAlignments)expect(embedFieldsAdmitted({...math,align,style:"side-note2"})).toBe(true);
  expect(embedFieldsAdmitted({"embed-kind":"audio","asset-id":"a","asset-generation":"g",align:"full",style:"wide"})).toBe(true);
  for(const align of ["left","Center","",1])expect(embedFieldsAdmitted({...math,align} as never),String(align)).toBe(false);
  for(const style of ["","Wide","1wide","-wide","wide-","wide--card","wide card","wide_card","url(x)","a".repeat(33),true])expect(embedStyleTokenAdmitted(style),String(style)).toBe(false);
  expect(embedStyleTokenAdmitted("a".repeat(32))).toBe(true);
 });
 it("validates the host's declared styles",()=>{
  expect(()=>requireRichEmbedHost(host)).not.toThrow();
  for(const styles of [[{token:"Bad",label:"x"}],[{token:"a",label:" "}],[{token:"a",label:"A"},{token:"a",label:"B"}],"callout",Array.from({length:33},(_,i)=>({token:`s${i}`,label:"S"}))])
   expect(()=>requireRichEmbedHost({styles}),JSON.stringify(styles).slice(0,40)).toThrow(TypeError);
  expect(declaredEmbedStyle(host,"callout")?.label).toBe("Callout");
  expect(declaredEmbedStyle(host,"other")).toBeUndefined();
 });
 it("renders the alignment and only a declared style; an undeclared one falls back and is reported",()=>{
  const placed=createEmbedElement(document,node({...math,align:"center",style:"callout"}),host);
  expect([placed.dataset["breditorEmbedAlign"],placed.dataset["breditorEmbedStyle"],placed.dataset["embedStyleState"]]).toEqual(["center","callout","ready"]);
  const foreign=createEmbedElement(document,node({...math,style:"brand-x"}),host);
  expect(foreign.getAttribute("data-breditor-embed-style")).toBeNull();
  expect(foreign.dataset["embedStyleState"]).toBe("unavailable");
  const none=createEmbedElement(document,node({...math,style:"callout"}),undefined);
  expect([none.getAttribute("data-breditor-embed-style"),none.dataset["embedStyleState"]]).toEqual([null,"unavailable"]);
  expect(createEmbedElement(document,node(math),host).dataset["embedStyleState"]).toBeUndefined();
 });
 it("the Placement control sets alignment and a declared style in one setEmbed and keeps an undeclared token",()=>{
  const placement=embedControlDefinitions({embeds:host}).find(d=>d.id==="embed-placement")!;
  expect(placement.fields.map(f=>f.id)).toEqual(["align","style"]);
  expect(placement.fields[1]!.options!.map(o=>o.value)).toEqual(["","callout","side-note"]);
  expect(placement.enabled!(model())).toBe(false);
  const embed=node({...math,title:"T"});
  expect(placement.enabled!(model(embed))).toBe(true);
  expect(placement.read(model(embed))).toEqual({kind:"uniform",values:{align:"",style:""}});
  expect(placement.apply(model(embed),{align:"end",style:"callout"})).toEqual({fields:{...math,title:"T",align:"end",style:"callout"},edit:"e"});
  expect(placement.apply(model(node({...math,align:"end",style:"callout"})),{align:"",style:""})).toEqual({fields:math,edit:"e"});
  expect(()=>placement.apply(model(embed),{align:"left",style:""})).toThrow(TypeError);
  expect(()=>placement.apply(model(embed),{align:"",style:"brand-x"})).toThrow(TypeError);
  expect(()=>placement.apply(model(),{align:"",style:""})).toThrow(TypeError);
  // Another host's token survives an alignment change until a declared style is chosen.
  const foreign=node({...math,style:"brand-x"});
  expect(placement.apply(model(foreign),{align:"start",style:""}).fields).toEqual({...math,align:"start",style:"brand-x"});
  expect(placement.apply(model(foreign),{align:"",style:"side-note"}).fields).toEqual({...math,style:"side-note"});
  // Without declared styles there is no style field and a stored token is kept.
  const plain=embedControlDefinitions({}).find(d=>d.id==="embed-placement")!;
  expect(plain.fields.map(f=>f.id)).toEqual(["align"]);
  expect(plain.apply(model(node({...math,style:"callout"})),{align:"full"}).fields).toEqual({...math,align:"full",style:"callout"});
 });
 it("editing an embed's content keeps its placement",()=>{
  const definitions=embedControlDefinitions({embeds:host});
  const equation=definitions.find(d=>d.id==="math")!;
  expect(equation.apply(model(node({...math,align:"center",style:"callout"})),{source:"y",title:""}).fields).toEqual({"embed-kind":"math",source:"y",align:"center",style:"callout"});
  const mediaControl=definitions.find(d=>d.id==="media-embed")!;
  const video=node({"embed-kind":"iframe",url:"https://example.com/a",title:"A",align:"full"});
  expect(mediaControl.apply(model(video),{url:"https://example.com/b",title:"B"}).fields).toEqual({"embed-kind":"iframe",url:"https://example.com/b",title:"B",align:"full"});
  // A new embed (nothing selected) carries no placement.
  expect(equation.apply(model(),{source:"z",title:""}).fields).toEqual({"embed-kind":"math",source:"z"});
 });
});

describe("embed placement: localized labels",()=>{
 it("keeps host style labels, even for a token that names an Object.prototype member",async()=>{
  const {resolveRichUi}=await import("../src/ui_locale.js");
  const placement=embedControlDefinitions({embeds:{styles:[{token:"constructor",label:"Card"},{token:"callout",label:"Callout"}]}}).find(d=>d.id==="embed-placement")!;
  const ui=resolveRichUi({controls:{"embed-placement":{label:"Platzierung",fields:{align:{label:"Ausrichtung",options:{"":"Standard",start:"Anfang",center:"Mitte",end:"Ende",full:"Volle Breite"}},style:{label:"Stil",options:{"":"Keiner"}}}}}});
  const localized=ui.control(placement);
  expect(localized.label).toBe("Platzierung");
  expect(localized.fields[1]!.options!.map(o=>o.label)).toEqual(["Keiner","Card","Callout"]);
 });
});
