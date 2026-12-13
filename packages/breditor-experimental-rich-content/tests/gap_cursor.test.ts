// @vitest-environment jsdom
import {describe,expect,it} from "vitest";
import {gapAnnouncement,gapNeighbours,gapParentOf,gapParentNode,isGapCandidate,isGapSelection,mountRichGapCursor,proposeGapAt,type RichGapSelection} from "../src/gap_cursor.js";
import {id,type ElementNode,type RichPresentationModel} from "../src/model.js";
import {defaultRichUi} from "../src/ui_locale.js";

const element=(type:string,block:string,children:ElementNode[]=[],extra:Record<string,unknown>={}):ElementNode=>({kind:"element",type:`breditor/${type}`,properties:{"breditor/block-id":block,...extra},children});
const p=(block:string,value=""):ElementNode=>({...element("paragraph",block),children:value?[{kind:"text",text:value,formats:[]}]:[]});
const table=(block:string,cellChildren:ElementNode[]=[p(`${block}-p`)])=>element("table",block,[element("table-row",`${block}-r`,[element("table-cell",`${block}-c`,cellChildren,{"breditor/column-id":"a"})],{"breditor/row-id":"r1"})],{"breditor/table-id":`${block}-t`});
function model(children:ElementNode[],options:{selection?:unknown;hidden?:string[]}={}):RichPresentationModel{
 const root:ElementNode={kind:"element",type:"breditor/document",properties:{},children},nodes=new Map<string,ElementNode>(),parents=new Map<string,ElementNode>();
 const walk=(node:ElementNode,parent?:ElementNode):void=>{if(parent){nodes.set(id(node),node);parents.set(id(node),parent);}for(const child of node.children)if(child.kind==="element")walk(child,node);};
 walk(root);
 const tables=[...nodes.values()].filter(n=>n.type==="breditor/table").map(n=>({id:String(n.properties["breditor/table-id"]),hidden:(options.hidden??[]).includes(id(n))}));
 return {root,nodes,parents,textBlocks:[],view:{selection:options.selection??null,tables} as unknown as RichPresentationModel["view"],schema:{name:"t",version:4,fingerprint:"f"}};
}
const doc={kind:"document"} as const;
const gap=(before:string|null,parent:RichGapSelection["parent"]=doc):RichGapSelection=>({kind:"gap",parent,before});

describe("gap rule mirror (proposals only; Rust admits)",()=>{
 it("accepts gaps beside atoms and refuses gaps next to a text stop",()=>{
  const value=model([element("image","i"),element("horizontal-rule","r"),p("a","Text")]);
  expect([gap("i"),gap("r"),gap("a"),gap(null)].map(g=>isGapCandidate(value,g))).toEqual([true,true,false,false]);
 });
 it("refuses a gap next to a container and between two text stops",()=>{
  const value=model([p("a"),element("blockquote","q",[element("image","qi")]),p("b")]);
  expect([gap("q"),gap("b"),gap(null)].map(g=>isGapCandidate(value,g))).toEqual([false,false,false]);
  expect(isGapCandidate(value,gap(null,{kind:"blockquote",block:"q"}))).toBe(true);
  expect(isGapCandidate(value,gap("qi",{kind:"blockquote",block:"q"}))).toBe(true);
 });
 it("counts a hidden table as a neighbour but needs an atom, unless the flow has no visible stop",()=>{
  const mixed=model([table("h"),element("page-break","pb")],{hidden:["h"]});
  expect([gap("h"),gap("pb"),gap(null)].map(g=>isGapCandidate(mixed,g))).toEqual([false,true,true]);
  const hiddenOnly=model([table("h1"),table("h2")],{hidden:["h1","h2"]});
  expect([gap("h1"),gap("h2"),gap(null)].map(g=>isGapCandidate(hiddenOnly,g))).toEqual([true,true,true]);
 });
 it("never puts a gap before a section summary",()=>{
  const value=model([element("details","d",[element("details-summary","s"),element("image","di")])]);
  const details={kind:"details",block:"d"} as const;
  // The summary is a text stop: no gap between it and the first body atom, as in Rust.
  expect(gapNeighbours(value,gap("di",details))?.prev?.type).toBe("breditor/details-summary");
  expect(isGapCandidate(value,gap("di",details))).toBe(false);
  expect(isGapCandidate(value,gap("s",details))).toBe(false);
  expect(isGapCandidate(value,gap(null,details))).toBe(true);
 });
 it("finds no gap when its anchor or parent is gone",()=>{
  const value=model([element("image","i")]);
  expect(gapNeighbours(value,gap("missing"))).toBeNull();
  expect(gapNeighbours(value,gap(null,{kind:"blockquote",block:"missing"}))).toBeNull();
  expect(isGapCandidate(value,gap("missing"))).toBe(false);
 });
});

describe("gap parents",()=>{
 it("maps a flow child to its parent and back, including a table cell",()=>{
  const value=model([table("t",[element("image","ci")]),element("bullet-list","l",[element("list-item","li",[p("lp"),element("horizontal-rule","lr")])])]);
  const cell=gapParentOf(value,value.nodes.get("ci")!);
  expect(cell).toEqual({kind:"cell",cell:{table:"t-t",row:"r1",column:"a"}});
  expect(id(gapParentNode(value,cell!)!)).toBe("t-c");
  expect(gapParentOf(value,value.nodes.get("lr")!)).toEqual({kind:"listItem",block:"li"});
  expect(gapParentOf(value,value.nodes.get("t")!)).toEqual(doc);
  // A list's items and a caption's paragraph are not flow children.
  expect(gapParentOf(value,value.nodes.get("li")!)).toBeNull();
 });
});

describe("gap announcements",()=>{
 const ui=defaultRichUi;
 it("names both neighbours, one side, or an empty flow",()=>{
  const value=model([element("image","i"),element("horizontal-rule","r"),table("t")]);
  expect(gapAnnouncement(value,gap("r"),ui)).toBe("Between image and horizontal rule");
  expect(gapAnnouncement(value,gap("i"),ui)).toBe("Before image");
  expect(gapAnnouncement(value,gap(null),ui)).toBe("After table");
  const hidden=model([table("h")],{hidden:["h"]});
  expect(gapAnnouncement(hidden,gap(null),ui)).toBe("After hidden table");
  expect(gapAnnouncement(model([]),gap(null),ui)).toBe("Empty place for a paragraph");
 });
});

describe("gap selection and caret bar",()=>{
 it("recognizes the selection shape",()=>{
  expect(isGapSelection(gap(null))).toBe(true);
  expect(isGapSelection({kind:"node",block:"x"})).toBe(false);
  expect(isGapSelection({kind:"gap",parent:null,before:null})).toBe(false);
 });
 it("paints an aria-hidden bar after the surface only while a gap is selected, and removes it on dispose",()=>{
  const surface=document.createElement("div");document.body.append(surface);
  const image=document.createElement("figure");image.dataset["richBlock"]="i";surface.append(image);
  const painter=mountRichGapCursor(surface),bar=surface.nextElementSibling!.querySelector<HTMLElement>(".breditor-rich-gap-cursor")!;
  expect(bar.getAttribute("aria-hidden")).toBe("true");
  painter.paint(model([element("image","i")],{selection:gap(null)}));expect(bar.hidden).toBe(false);
  painter.paint(model([element("image","i")],{selection:{kind:"node",block:"i"}}));expect(bar.hidden).toBe(true);
  painter.dispose();expect(surface.nextElementSibling).toBeNull();surface.remove();
 });
});

describe("pointer proposal",()=>{
 it("proposes the gap between, before or after atoms under the pointer, and nothing beside text",()=>{
  const surface=document.createElement("div");document.body.append(surface);
  // Stacked boxes, 100px wide: image 0-50, rule 60-62, paragraph 80-100.
  for(const [block,top,bottom] of [["i",0,50],["r",60,62],["a",80,100]] as const){
   const e=document.createElement("div");e.dataset["richBlock"]=block;surface.append(e);
   e.getBoundingClientRect=()=>({top,bottom,left:0,right:100,width:100,height:bottom-top,x:0,y:top,toJSON(){return {};}}) as DOMRect;
  }
  const value=model([element("image","i"),element("horizontal-rule","r"),p("a","Text")]);
  expect(proposeGapAt(surface,value,50,55)).toEqual(gap("r"));
  expect(proposeGapAt(surface,value,50,-5)).toEqual(gap("i"));
  expect(proposeGapAt(surface,value,50,70)).toBeNull();
  expect(proposeGapAt(surface,value,50,25)).toBeNull();
  expect(proposeGapAt(surface,value,300,55)).toBeNull();
  surface.remove();
 });
});
