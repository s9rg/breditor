// @vitest-environment jsdom
// Rich V6 whiteboards (docs/RICH_LANGUAGE_V6.md slice 21): the stored value law, stacking keys, geometry, text
// alternatives and the deterministic SVG export / live DOM built from one drawing description.
import {describe,expect,it} from "vitest";
import {
 readWhiteboard,whiteboardRefusal,zBetween,zKeys,restack,stackingOrder,zTop,anchorPoint,endpointPoint,objectBounds,
 readingOrder,describeObject,whiteboardStoredProperties,richWhiteboardLimits,type RichWhiteboardBox,
} from "../src/whiteboard.js";
import {exportWhiteboardSvg,whiteboardSvgTree,buildSvg,serializeSvg,whiteboardTextClipped,exportBounds} from "../src/whiteboard_svg.js";
import type {AstNode,ElementNode} from "../src/model.js";

const text=(value:string):AstNode=>({kind:"text",text:value,formats:[]});
const object=(properties:Record<string,unknown>,children:AstNode[]=[]):ElementNode=>({kind:"element",type:"breditor/whiteboard-object",
 properties:Object.fromEntries(Object.entries(properties).map(([k,v])=>[`breditor/${k}`,v])),children});
const board=(children:AstNode[],extra:Record<string,unknown>={}):ElementNode=>({kind:"element",type:"breditor/whiteboard",
 properties:{"breditor/block-id":"b1","breditor/title":"Plan","breditor/board-height":480,...extra},children});
const sticky=(id:string,z:string,geometry=[0,0,160,120,0],words="Idea")=>object({"object-id":id,"object-kind":"sticky",z,geometry},words?[text(words)]:[]);
const sample=()=>board([
 sticky("a","h",[0,0,160,120,0],"Idea"),
 object({"object-id":"b","object-kind":"shape",z:"i",color:"green",geometry:[300,0,160,120,0],shape:"ellipse"},[text("Plan")]),
 object({"object-id":"c","object-kind":"arrow",z:"j","arrow-start":{x:160,y:60,object:"a",anchor:"right"},"arrow-end":{x:300,y:60,object:"b",anchor:"left"}}),
 object({"object-id":"d","object-kind":"stroke",z:"k",geometry:[0,200],path:[0,0,10,5,20,0],label:"Squiggle"}),
 object({"object-id":"e","object-kind":"text",z:"g",geometry:[0,300,200,40,0]},[text("Note <1> & \"2\"")]),
]);

describe("whiteboard value law",()=>{
 it("reads an admitted board with defaults",()=>{
  const b=readWhiteboard(sample());
  expect(b).toMatchObject({id:"b1",title:"Plan",height:480});
  expect(b.objects.map(o=>[o.id,o.kind,o.color])).toEqual([["a","sticky","yellow"],["b","shape","green"],["c","arrow","black"],["d","stroke","black"],["e","text","black"]]);
  expect(b.objects[2]).toMatchObject({head:"end",line:"solid",text:""});
  expect(b.objects[3]).toMatchObject({x:0,y:200,width:3,label:"Squiggle"});
 });
 it("refuses each rule",()=>{
  const cases:[ElementNode,string][]=[
   [board([],{"breditor/title":""}),"title"],[board([],{"breditor/title":"a\nb"}),"title"],
   [board([],{"breditor/board-height":119}),"height"],[board([],{"breditor/board-height":4097}),"height"],
   [board([],{"breditor/extra":1}),"unknown-property"],
   [board([sticky("A","h")]),"object-id"],[board([sticky("a","h"),sticky("a","i")]),"duplicate-id"],
   [board([sticky("a","H")]),"z"],[board([sticky("a","x".repeat(33))]),"z"],
   [board([object({"object-id":"a","object-kind":"blob",z:"h"})]),"kind"],
   [board([object({"object-id":"a","object-kind":"sticky",z:"h",geometry:[0,0,160,120,0],color:"#ff0000"})]),"color"],
   [board([sticky("a","h",[0,0,7,120,0])]),"geometry"],[board([sticky("a","h",[0,0,160,120,360])]),"geometry"],
   [board([sticky("a","h",[1_000_001,0,160,120,0])]),"geometry"],[board([sticky("a","h",[0.5,0,160,120,0])]),"geometry"],
   [board([object({"object-id":"a","object-kind":"shape",z:"h",geometry:[0,0,160,120,0],shape:"star"})]),"shape"],
   [board([object({"object-id":"a","object-kind":"sticky",z:"h",geometry:[0,0,160,120,0],shape:"ellipse"})]),"unknown-property"],
   [board([sticky("a","h",[0,0,160,120,0],"x".repeat(4097))]),"text"],[board([sticky("a","h",[0,0,160,120,0],"a\rb")]),"text"],
   [board([object({"object-id":"a","object-kind":"sticky",z:"h",geometry:[0,0,160,120,0]},[{kind:"text",text:"b",formats:[{type:"breditor/bold",properties:{}}]}])]),"text"],
   [board([object({"object-id":"c","object-kind":"arrow",z:"j","arrow-start":{x:0,y:0},"arrow-end":{x:1,y:1,object:"zz",anchor:"left"}})]),"attachment"],
   [board([object({"object-id":"c","object-kind":"arrow",z:"j","arrow-start":{x:0,y:0},"arrow-end":{x:1,y:1,object:"c",anchor:"left"}})]),"attachment"],
   [board([object({"object-id":"c","object-kind":"arrow",z:"j","arrow-start":{x:0,y:0},"arrow-end":{x:1,y:1,object:"c"}})]),"endpoint"],
   [board([object({"object-id":"c","object-kind":"arrow",z:"j","arrow-start":{x:0,y:0,extra:1},"arrow-end":{x:1,y:1}})]),"endpoint"],
   [board([object({"object-id":"d","object-kind":"stroke",z:"k",geometry:[0,0],path:[0,0]})]),"path"],
   [board([object({"object-id":"d","object-kind":"stroke",z:"k",geometry:[0,0],path:[0,0,20_001,0]})]),"path"],
   [board([object({"object-id":"d","object-kind":"stroke",z:"k",geometry:[0,0],path:[0,0,1,1],"stroke-width":33})]),"stroke-width"],
   [board([object({"object-id":"d","object-kind":"stroke",z:"k",geometry:[0,0],path:[0,0,1,1],label:""})]),"label"],
   [board([object({"object-id":"d","object-kind":"stroke",z:"k",geometry:[0,0],path:[0,0,1,1]},[text("x")])]),"text"],
  ];
  for(const [node,code]of cases)expect(whiteboardRefusal(node),code).toBe(code);
  expect(()=>readWhiteboard(board([sticky("A","h")]))).toThrow(TypeError);
 });
 it("bounds objects and stroke points per board",()=>{
  const many=Array.from({length:richWhiteboardLimits.objects+1},(_,i)=>sticky(`o${i}`,"h"));
  expect(whiteboardRefusal(board(many))).toBe("objects-limit");
  const path=Array.from({length:2*richWhiteboardLimits.pathPoints},(_,i)=>i%7);
  const strokes=Array.from({length:25},(_,i)=>object({"object-id":`s${i}`,"object-kind":"stroke",z:"h",geometry:[0,0],path}));
  expect(whiteboardRefusal(board(strokes))).toBe("points-limit");
  expect(whiteboardRefusal(board(strokes.slice(0,24)))).toBeUndefined();
 });
});

describe("stacking keys",()=>{
 it("finds keys between neighbours, never ending in 0",()=>{
  for(const [a,b]of [[undefined,undefined],["h",undefined],[undefined,"h"],["h","i"],["h","h1"],["a","b"],[undefined,"1"],["az","b"]] as [string|undefined,string|undefined][]){
   const key=zBetween(a,b)!;
   expect(key.endsWith("0")).toBe(false);
   if(a!==undefined)expect(key>a).toBe(true);
   if(b!==undefined)expect(key<b).toBe(true);
  }
  expect(()=>zBetween("b","a")).toThrow(RangeError);
 });
 it("rebalanced keys are ordered and short",()=>{
  for(const count of [0,1,34,35,1294,1295,2000]){
   const keys=zKeys(count);
   expect(keys).toHaveLength(count);
   expect([...keys].sort()).toEqual(keys);
   expect(new Set(keys).size).toBe(count);
   expect(keys.every(k=>k.length>0&&k.length<=3&&!k.endsWith("0"))).toBe(true);
  }
 });
 it("restacks forward, backward, front and back, rebalancing when a key would pass 32 characters",()=>{
  const objects=readWhiteboard(board([sticky("a","h"),sticky("b","i"),sticky("c","j")])).objects;
  const apply=(list:typeof objects,patches:readonly {object:string;z:string}[])=>list.map(o=>{const p=patches.find(x=>x.object===o.id);return p?{...o,z:p.z}:o;});
  const order=(list:typeof objects)=>stackingOrder(list).map(o=>o.id);
  expect(order(apply(objects,restack(objects,["a"],"forward").patches))).toEqual(["b","a","c"]);
  expect(order(apply(objects,restack(objects,["c"],"backward").patches))).toEqual(["a","c","b"]);
  expect(order(apply(objects,restack(objects,["a"],"front").patches))).toEqual(["b","c","a"]);
  expect(order(apply(objects,restack(objects,["c"],"back").patches))).toEqual(["c","a","b"]);
  expect(restack(objects,["c"],"front").patches).toEqual([]);
  // Squeezing one object between the same two neighbours over and over exhausts the room: one rebalance.
  let list=objects,rebalanced=0;
  for(let i=0;i<200;i++){
   const step=restack(list,[i%2?"b":"c"],"backward");
   list=apply(list,step.patches);if(step.rebalanced)rebalanced++;
   expect(list.every(o=>o.z.length<=32)).toBe(true);
  }
  expect(rebalanced).toBeGreaterThan(0);
  // Equal keys from concurrent writers draw in id order and leave no room between them.
  const tied=readWhiteboard(board([sticky("a","h"),sticky("b","h"),sticky("c","h")])).objects;
  expect(order(tied)).toEqual(["a","b","c"]);
  const moved=restack(tied,["a"],"forward");
  expect(moved.rebalanced).toBe(true);
  expect(order(apply(tied,moved.patches))).toEqual(["b","a","c"]);
  expect(zTop(objects)! > "j").toBe(true);
 });
});

describe("geometry and text alternatives",()=>{
 it("attaches arrows to anchors and falls back to cached points",()=>{
  const b=readWhiteboard(sample()),arrow=b.objects[2]!;
  if(arrow.kind!=="arrow")throw Error("arrow");
  expect(endpointPoint(b,arrow.start)).toEqual({x:160,y:60});
  const moved={...b,objects:b.objects.map(o=>o.id==="a"?{...o as RichWhiteboardBox,x:40,y:100}:o)};
  expect(endpointPoint(moved,arrow.start)).toEqual({x:200,y:160});
  const gone={...b,objects:b.objects.filter(o=>o.id!=="a")};
  expect(endpointPoint(gone,arrow.start)).toEqual({x:160,y:60});
  const rotated={...b.objects[0] as RichWhiteboardBox,rotation:90};
  expect(anchorPoint(rotated,"right")).toEqual({x:80,y:140});
  expect(objectBounds(b,rotated)).toEqual({x:20,y:-20,width:120,height:160});
 });
 it("orders objects for reading and describes them",()=>{
  const b=readWhiteboard(sample());
  expect(readingOrder(b).map(o=>o.id)).toEqual(["a","b","c","d","e"]);
  expect(b.objects.map(o=>describeObject(b,o))).toEqual([
   "Sticky note, yellow: Idea","Shape (ellipse), green: Plan","Arrow from Idea to Plan","Drawing: Squiggle","Text, black: Note <1> & \"2\""]);
  const gone={...b,objects:b.objects.filter(o=>o.id!=="b")};
  expect(describeObject(gone,b.objects[2]!)).toBe("Arrow from Idea to a point");
 });
});

describe("SVG export and live DOM",()=>{
 it("writes a deterministic standalone SVG with round-trip data and escaped text",()=>{
  const node=sample(),b=readWhiteboard(node),svg=exportWhiteboardSvg(b,{stored:whiteboardStoredProperties(node)});
  expect(svg).toBe(exportWhiteboardSvg(readWhiteboard(sample()),{stored:whiteboardStoredProperties(sample())}));
  expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" version="1.1" viewBox="-32 -32 524 404" width="524" height="404" role="img" aria-labelledby="wb-b1-title wb-b1-desc"><title id="wb-b1-title">Plan</title>')).toBe(true);
  expect(svg).toContain('<desc id="wb-b1-desc">Sticky note, yellow: Idea\nShape (ellipse), green: Plan\nArrow from Idea to Plan\nDrawing: Squiggle\nText, black: Note &lt;1&gt; &amp; "2"</desc>');
  // Stacking order: e (g) under a (h) under b, c, d.
  expect([...svg.matchAll(/data-breditor-object="([a-z])"/g)].map(m=>m[1])).toEqual(["e","a","b","c","d"]);
  expect(svg).toContain('data-arrow-start="{&quot;x&quot;:160,&quot;y&quot;:60,&quot;object&quot;:&quot;a&quot;,&quot;anchor&quot;:&quot;right&quot;}"');
  expect(svg).toContain('<polyline points="0,200 10,205 20,200" fill="none" stroke="#1f1f1f" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">');
  expect(svg).toContain('<ellipse cx="380" cy="60" rx="80" ry="60" fill="#d3f5c8" stroke="#2e7d32" stroke-width="2">');
  expect(svg).toContain('clip-path="url(#wb-b1-a)"');
  for(const banned of ["<script","href","foreignObject","onload","url(http"])expect(svg).not.toContain(banned);
 });
 it("builds the same drawing as DOM with only the fixed elements, and reports clipped text",()=>{
  const b=readWhiteboard(sample()),tree=whiteboardSvgTree(b);
  const element=buildSvg(document,tree);
  expect(element.namespaceURI).toBe("http://www.w3.org/2000/svg");
  expect(element.querySelectorAll("g")).toHaveLength(5);
  expect(element.querySelector("desc")!.textContent).toContain("Arrow from Idea to Plan");
  expect(new XMLSerializer().serializeToString(element)).toContain("Note &lt;1&gt; &amp; \"2\"");
  expect(()=>serializeSvg({tag:"script",attributes:[]})).toThrow(TypeError);
  expect(whiteboardTextClipped(b)).toBe(false);
  expect(whiteboardTextClipped(readWhiteboard(board([sticky("a","h",[0,0,160,120,0],"a very long line that cannot fit in the note")])))).toBe(true);
  expect(exportBounds(readWhiteboard(board([])))).toEqual({x:0,y:0,width:64,height:64});
 });
});
