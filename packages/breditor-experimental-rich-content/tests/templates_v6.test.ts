import {describe,expect,it} from "vitest";
import {groupMergeFieldRuns,isRichFieldLabel,isRichFieldName,isRichFieldValue,mergeFieldFormat,mergeFieldOf,mergeRichTemplate,templateSlotOf,richTemplateSlotKind} from "../src/templates.js";
import type {ElementNode,TextNode} from "../src/model.js";

const strong={type:"breditor/strong",properties:{}};
const field=(name:string,label:string,fallback?:string)=>mergeFieldFormat({name,label,...(fallback!==undefined?{default:fallback}:{})});
const run=(text:string,formats:TextNode["formats"]=[]):TextNode=>({kind:"text",text,formats});
const element=(type:string,id:string,children:ElementNode["children"],extra:Record<string,unknown>={}):ElementNode=>({kind:"element",type:`breditor/${type}`,properties:{"breditor/block-id":id,...extra},children});
const slot=(id:string,name:string,children:ElementNode["children"],required=false)=>element("template-slot",id,children,{"breditor/slot-name":name,"breditor/slot-label":`Slot ${name}`,...(required?{"breditor/slot-required":true}:{})});
const doc=(...children:ElementNode[])=>({kind:"element" as const,type:"breditor/document",properties:{"breditor/document-id":"d"},children});

describe("rich V6 merge field and slot laws",()=>{
 it("checks names, labels and plain values",()=>{
  for(const name of ["first_name","_x","A.b-c",`a${"b".repeat(63)}`])expect(isRichFieldName(name)).toBe(true);
  for(const name of ["","1x","a b","é",`a${"b".repeat(64)}`])expect(isRichFieldName(name)).toBe(false);
  expect([isRichFieldLabel("First name"),isRichFieldLabel(" x"),isRichFieldLabel(""),isRichFieldLabel("x".repeat(257))]).toEqual([true,false,false,false]);
  expect([isRichFieldValue(""),isRichFieldValue("  spaced  "),isRichFieldValue("a\nb"),isRichFieldValue("x".repeat(1025))]).toEqual([true,true,false,false]);
  expect(mergeFieldOf(field("name","Name","friend"))).toEqual({name:"name",label:"Name",default:"friend"});
  expect(mergeFieldOf({type:"breditor/merge-field",properties:{"breditor/field-name":"x","breditor/field-label":"X","breditor/other":1}})).toBeUndefined();
  expect(()=>field("1bad","X")).toThrow(TypeError);
  expect(templateSlotOf(slot("s","body",[],true))).toEqual({name:"body",label:"Slot body",required:true});
  expect(templateSlotOf(element("template-slot","s",[],{"breditor/slot-name":"x","breditor/slot-label":"X","breditor/slot-required":false}))).toBeUndefined();
 });
 it("groups whole label copies into units and leaves broken stretches as runs",()=>{
  const f=field("name","Name");
  const units=groupMergeFieldRuns([run("Hi "),run("Na",[f]),run("me",[f,strong]),run("NameName",[f])]);
  expect(units.map(unit=>unit.kind)).toEqual(["run","field","field","field"]);
  expect(units[1]).toEqual({kind:"field",field:{name:"name",label:"Name"},pieces:[run("Na"),run("me",[strong])]});
  expect(groupMergeFieldRuns([run("Nam",[f])]).map(unit=>unit.kind)).toEqual(["run"]);
 });
});

describe("rich V6 merge read",()=>{
 it("replaces fields with values or defaults, unwraps slots and reports what is missing",()=>{
  const root=doc(
   element("paragraph","p",[run("Dear "),run("Name",[field("name","Name"),strong]),run(", from "),run("City",[field("city","City","Kyiv")]),run(" "),run("Code",[field("code","Code")]),run(" "),run("Code",[field("code","Code")])]),
   slot("s1","intro",[element("paragraph","sp",[run("Intro text")])]),
   slot("s2","sign",[element("paragraph","sq",[run("  ")])],true),
  );
  const before=JSON.stringify(root);
  const {root:merged,reports}=mergeRichTemplate(root,{name:"<b>Ann</b>"});
  expect(JSON.stringify(root)).toBe(before);
  const p=merged.children[0] as ElementNode;
  expect(p.children).toEqual([run("Dear "),run("<b>Ann</b>",[strong]),run(", from Kyiv Code Code")]);
  expect(merged.children.map(child=>(child as ElementNode).type)).toEqual(["breditor/paragraph","breditor/paragraph","breditor/paragraph"]);
  expect(reports).toEqual([{kind:"missing-value",name:"code"},{kind:"empty-required-slot",name:"sign"}]);
  expect(merged.children.some(child=>child.kind==="element"&&child.type===richTemplateSlotKind)).toBe(false);
 });
 it("refuses values that are not plain text for a field name",()=>{
  expect(()=>mergeRichTemplate(doc(),{name:"a\u0000"})).toThrow(TypeError);
  expect(()=>mergeRichTemplate(doc(),{"1bad":"x"})).toThrow(TypeError);
  expect(mergeRichTemplate(doc(element("paragraph","p",[run("Name",[field("name","Name")])])),{name:""}).root.children[0]).toEqual(element("paragraph","p",[]));
 });
});
