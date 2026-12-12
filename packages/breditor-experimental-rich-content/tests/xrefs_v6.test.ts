import {describe,expect,it} from "vitest";
import {crossReferenceFormat,crossReferenceOf,groupCrossReferenceRuns,isRichXrefCached,parseRichXrefTarget,resolveRichCrossReferences,richCrossReferenceIssues,type RichXrefDisplay} from "../src/xrefs.js";
import type {ElementNode,TextNode} from "../src/model.js";

const strong={type:"breditor/strong",properties:{}};
const xref=(target:string,display:RichXrefDisplay,cached:string)=>crossReferenceFormat({target:parseRichXrefTarget(target)!,display,cached});
const run=(text:string,formats:TextNode["formats"]=[]):TextNode=>({kind:"text",text,formats});
const element=(type:string,id:string,children:ElementNode["children"],extra:Record<string,unknown>={}):ElementNode=>({kind:"element",type:`breditor/${type}`,properties:{"breditor/block-id":id,...extra},children});
const p=(id:string,...children:TextNode[])=>element("paragraph",id,children);
const h=(id:string,level:number,text:string)=>element("heading",id,[run(text)],{"breditor/level":level});
const doc=(...children:ElementNode[]):ElementNode=>({kind:"element",type:"breditor/document",properties:{"breditor/document-id":"d"},children});
const live=(root:ElementNode)=>resolveRichCrossReferences(root).map(entry=>[entry.live,entry.state]);

describe("rich V6 cross-reference laws",()=>{
 it("parses the four target kinds by their identity laws",()=>{
  expect(parseRichXrefTarget("heading:h-1")).toEqual({kind:"heading",id:"h-1"});
  expect(parseRichXrefTarget("note:n1")).toEqual({kind:"note",id:"n1"});
  expect(parseRichXrefTarget("caption:t.1")).toEqual({kind:"caption",id:"t.1"});
  expect(parseRichXrefTarget("bookmark:intro")).toEqual({kind:"bookmark",id:"intro"});
  for(const bad of ["heading:","page:1","heading:-x","note:N1",":x","heading",7])expect(parseRichXrefTarget(bad)).toBeUndefined();
  expect([isRichXrefCached("2.1"),isRichXrefCached(""),isRichXrefCached("a\nb"),isRichXrefCached("x".repeat(1025))]).toEqual([true,false,false,false]);
  const literal=xref("heading:h",2,"1");
  expect(crossReferenceOf(literal)).toEqual({target:{kind:"heading",id:"h"},display:2,cached:"1"});
  expect(crossReferenceOf({...literal,properties:{...literal.properties,"breditor/other":1}})).toBeUndefined();
  expect(crossReferenceOf({...literal,properties:{...literal.properties,"breditor/xref-display":5}})).toBeUndefined();
  expect(()=>xref("heading:h",1,"")).toThrow(TypeError);
 });
 it("groups whole cached-value copies into units",()=>{
  const f=xref("heading:h",1,"Intro");
  const units=groupCrossReferenceRuns([run("See "),run("In",[f,strong]),run("troIntro",[f]),run(" "),run("Intr",[f])]);
  expect(units.map(unit=>unit.kind)).toEqual(["run","xref","xref","run","run"]);
  expect(units[1]).toMatchObject({kind:"xref",pieces:[{text:"In",formats:[strong]},{text:"tro",formats:[]}]});
 });
});

describe("rich V6 cross-reference live values",()=>{
 it("computes text, outline number, position and stale state; page values keep their cache",()=>{
  const root=doc(
   h("a",1,"Intro"),
   p("p",run("See "),run("Intro",[xref("heading:b",1,"Intro")]),run(", "),run("1",[xref("heading:b",2,"1")]),run(" "),run("below",[xref("heading:b",4,"below")]),run(" "),run("p. 9",[xref("heading:b",3,"p. 9")])),
   h("x",3,"Skipped"),
   h("b",2,"Details"),
   p("q",run("above",[xref("heading:a",4,"above")])),
  );
  expect(live(root)).toEqual([["Details","stale"],["1.1","stale"],["below","current"],["p. 9","current"],["above","current"]]);
  expect(resolveRichCrossReferences(root)[0]).toMatchObject({block:"p",start:4,end:9});
  // Moving the target above the reference flips the position value; identity keeps it linked.
  const moved=doc(h("b",2,"Details"),p("p",run("below",[xref("heading:b",4,"below")])));
  expect(live(moved)).toEqual([["above","stale"]]);
  expect(resolveRichCrossReferences(moved,{above:"oben",below:"unten"})[0]!.live).toBe("oben");
 });
 it("resolves notes, captions and both bookmark kinds, and reports dangling references",()=>{
  const ref=(id:string)=>({type:"breditor/note-reference",properties:{"breditor/note-id":id,"breditor/note-kind":1}});
  const table=element("table","t",[p("cap",run("Totals"))],{"breditor/table-id":"tbl"});
  const image=element("image","i",[p("icap",run("Map"))],{"breditor/image-id":"img"});
  const root=doc(
   p("p",run("x",[ref("n")]),run("2",[xref("note:n",2,"2")]),run("Totals",[xref("caption:tbl",1,"Totals")]),run("1",[xref("caption:img",2,"1")])),
   {...p("b",run("Anchored",[{type:"breditor/bookmark-anchor",properties:{"breditor/name":"spot"}}]),run(" rest")),properties:{"breditor/block-id":"b","breditor/bookmark":"whole"}},
   p("r",run("Anchored",[xref("bookmark:spot",1,"Anchored")]),run("Anchored rest",[xref("bookmark:whole",1,"Anchored rest")]),run("Gone",[xref("heading:missing",1,"Gone")])),
   table,image,
   element("notes","notes",[element("note","note-n",[p("np",run("Body"))],{"breditor/note-id":"n","breditor/note-kind":1})]),
  );
  expect(live(root)).toEqual([["1","stale"],["Totals","current"],["1","current"],["Anchored","current"],["Anchored rest","current"],["Gone","dangling"]]);
  expect(richCrossReferenceIssues(root)).toEqual([
   {block:"p",start:1,end:2,target:"note:n",state:"stale"},
   {block:"r",start:21,end:25,target:"heading:missing",state:"dangling"},
  ]);
 });
});
