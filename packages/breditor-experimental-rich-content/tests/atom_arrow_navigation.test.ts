import {hiddenOnlyDocument} from "../src/flow_controls.js";
import {hiddenOnlyParagraph} from "../src/actions.js";
// @vitest-environment jsdom
import {describe,expect,it} from "vitest";
import {isMixedDirection,adjacentFlowStop,atomArrowPlan,atomEditEntry,atomEditExit,atomKeyCommands,atomShiftVerticalPlan,crossedBlock,shouldApplyDeferred,probeVerticalMove,selectedAtomAnnouncement} from "../src/atom_arrow_navigation.js";
import {id,type ElementNode,type RichPresentationModel} from "../src/model.js";

const element=(type:string,block:string,children:ElementNode[]=[],extra:Record<string,unknown>={}):ElementNode=>({kind:"element",type:`breditor/${type}`,properties:{"breditor/block-id":block,...extra},children});
const p=(block:string,value=""):ElementNode=>({...element("paragraph",block),children:value?[{kind:"text",text:value,formats:[]}]:[]});
/** The gate only reads root/nodes/parents, like the projection built from a native view. */
function model(children:ElementNode[],selection:unknown=null):RichPresentationModel{
 const root:ElementNode={kind:"element",type:"breditor/document",properties:{},children},nodes=new Map<string,ElementNode>(),parents=new Map<string,ElementNode>();
 const walk=(node:ElementNode,parent?:ElementNode):void=>{if(parent){nodes.set(id(node),node);parents.set(id(node),parent);}for(const child of node.children)if(child.kind==="element")walk(child,node);};
 walk(root);
 return {root,nodes,parents,textBlocks:[],view:{selection} as unknown as RichPresentationModel["view"],schema:{name:"t",version:4,fingerprint:"f"}};
}
const stop=(value:RichPresentationModel,block:string,forward:boolean)=>{const node=adjacentFlowStop(value,block,forward);return node?id(node):null;};

describe("adjacent flow stop gate for arrow keys",()=>{
 it("finds the neighbouring atom of every kind and nothing at the document edge",()=>{
  for(const kind of ["image","table","horizontal-rule","page-break"]){
   const value=model([p("a"),element(kind,"x"),p("b")]);
   expect([stop(value,"a",true),stop(value,"b",false),stop(value,"a",false),stop(value,"b",true)]).toEqual(["x","x",null,null]);
  }
 });
 it("walks out of transparent containers and into the edge of the next one, like Rust",()=>{
  const value=model([element("bullet-list","l",[element("list-item","i1",[p("one")]),element("list-item","i2",[p("two")])]),element("horizontal-rule","r"),element("blockquote","q",[p("quoted")])]);
  expect(stop(value,"two",true)).toBe("r");
  expect(stop(value,"one",true)).toBe("two");
  expect(stop(value,"quoted",false)).toBe("r");
 });
 it("keeps cell and caption domains closed and exposes only a collapsed section's summary",()=>{
  const cell=element("table-cell","c",[p("in-cell")]),table=element("table","t",[element("table-row","row",[cell])]);
  const image=element("image","img",[p("caption")]);
  const value=model([element("horizontal-rule","r"),table,image,element("details","d",[element("details-summary","s"),p("hidden")]),element("page-break","pb")]);
  expect(stop(value,"in-cell",false)).toBeNull();
  expect(stop(value,"caption",true)).toBeNull();
  expect(stop(value,"s",true)).toBe("pb");
  expect(stop(value,"t",false)).toBe("r");
 });
});

const caretAt=(block:string,offset:number)=>({kind:"text",anchor:{block,offset:String(offset),affinity:"after"},focus:{block,offset:String(offset),affinity:"after"}});
/** A minimal rendered surface: text blocks carry data-rich-text, atoms data-rich-block, tables real cells. */
function surface(html:string,rtl=false):HTMLElement{
 document.body.innerHTML=`<div id="s" ${rtl?'style="direction:rtl"':""}>${html}</div>`;
 return document.querySelector<HTMLElement>("#s")!;
}
const rule='<hr data-rich-block="x" data-select-node="x">';
const table='<table data-rich-table data-rich-block="t"><tbody><tr><td><p data-rich-text="c1">one</p></td><td><p data-rich-text="c2">two</p></td></tr></tbody></table>';
const tableModel=(selection:unknown,before=true,after=true)=>model([...(before?[p("a","Before")]:[]),element("table","t",[element("table-row","r",[element("table-cell","k1",[p("c1","one")]),element("table-cell","k2",[p("c2","two")])])]),...(after?[p("b","After")]:[])],selection);
const ruleModel=(selection:unknown)=>model([p("a","Before"),element("horizontal-rule","x"),p("b","After")],selection);
const flow=(movement:"before"|"after")=>({kind:"navigateFlow",data:{movement}});

describe("arrow key plans next to and on atoms",()=>{
 it("routes horizontal keys at the text edge and keeps interior and opposite edges native",()=>{
  const dom=surface(`<p data-rich-text="a">Before</p>${rule}<p data-rich-text="b">After</p>`);
  expect(atomArrowPlan(dom,ruleModel(caretAt("a",6)),"ArrowRight")).toEqual({commands:[flow("after")],probe:null});
  expect(atomArrowPlan(dom,ruleModel(caretAt("b",0)),"ArrowLeft")).toEqual({commands:[flow("before")],probe:null});
  expect(atomArrowPlan(dom,ruleModel(caretAt("a",3)),"ArrowRight")).toBeNull();
  expect(atomArrowPlan(dom,ruleModel(caretAt("a",0)),"ArrowLeft")).toBeNull();
  expect(atomArrowPlan(dom,ruleModel(caretAt("b",5)),"ArrowRight")).toBeNull();
 });
 it("mirrors Left/Right in a right-to-left block and for a selected atom there",()=>{
  const dom=surface(`<p data-rich-text="a">Before</p>${rule}<p data-rich-text="b">After</p>`,true);
  expect(atomArrowPlan(dom,ruleModel(caretAt("a",6)),"ArrowLeft")?.commands).toEqual([flow("after")]);
  expect(atomArrowPlan(dom,ruleModel(caretAt("a",6)),"ArrowRight")).toBeNull();
  expect(atomArrowPlan(dom,ruleModel(caretAt("b",0)),"ArrowLeft")).toBeNull();
  expect(atomArrowPlan(dom,ruleModel(caretAt("b",0)),"ArrowRight")?.commands).toEqual([flow("before")]);
  expect(atomArrowPlan(dom,ruleModel({kind:"node",block:"x"}),"ArrowLeft")?.commands).toEqual([flow("after")]);
  expect(atomArrowPlan(dom,ruleModel({kind:"node",block:"x"}),"ArrowUp")?.commands).toEqual([flow("before")]);
 });
 it("gives vertical keys a probe and moves an interior caret to the edge first",()=>{
  const dom=surface(`<p data-rich-text="a">Before</p>${rule}`);
  const plan=atomArrowPlan(dom,model([p("a","Before"),element("horizontal-rule","x")],caretAt("a",2)),"ArrowDown");
  expect(plan?.commands).toEqual([{kind:"setSelection",selection:{kind:"text",anchor:{block:"a",offset:"6",affinity:"before"},focus:{block:"a",offset:"6",affinity:"before"}}},flow("after")]);
  expect(plan?.probe?.element.dataset["richText"]).toBe("a");
 });
 it("enters tables at the first/last cell and leaves them by table stop rules",()=>{
  const dom=surface(`<p data-rich-text="a">Before</p>${table}<p data-rich-text="b">After</p>`);
  const caret=(block:string,offset:number,affinity:"before"|"after")=>({kind:"setSelection",selection:{kind:"text",anchor:{block,offset:String(offset),affinity},focus:{block,offset:String(offset),affinity}}});
  expect(atomArrowPlan(dom,tableModel(caretAt("a",6)),"ArrowRight")?.commands).toEqual([caret("c1",0,"after")]);
  expect(atomArrowPlan(dom,tableModel(caretAt("b",0)),"ArrowLeft")?.commands).toEqual([caret("c2",3,"before")]);
  // Leaving the first cell towards text: select the table, then Rust plans the stop beyond it.
  expect(atomArrowPlan(dom,tableModel(caretAt("c1",0)),"ArrowLeft")?.commands).toEqual([{kind:"setSelection",selection:{kind:"node",block:"t"}},flow("before")]);
  // Interior cells keep native movement.
  expect(atomArrowPlan(dom,tableModel(caretAt("c1",2)),"ArrowRight")).toBeNull();
  // With nothing beyond, the whole table is selected.
  const alone=surface(table);
  expect(atomArrowPlan(alone,tableModel(caretAt("c2",3),false,false),"ArrowRight")?.commands).toEqual([{kind:"setSelection",selection:{kind:"node",block:"t"}}]);
  expect(atomArrowPlan(alone,tableModel(caretAt("c1",1),false,false),"ArrowUp")?.commands).toEqual([{kind:"setSelection",selection:{kind:"node",block:"t"}}]);
 });
 it("crossedBlock: a vertical move inside the block is native, leaving or staying put is routed",()=>{
  const dom=surface('<p data-rich-text="a">line one</p><p data-rich-text="b">next</p>');
  const a=dom.querySelector<HTMLElement>('[data-rich-text="a"]')!,b=dom.querySelector<HTMLElement>('[data-rich-text="b"]')!,selection=document.getSelection()!;
  selection.collapse(a.firstChild,2);const probe=probeVerticalMove(a);
  expect(crossedBlock(probe)).toBe(true);
  selection.collapse(a.firstChild,6);expect(crossedBlock(probe)).toBe(false);
  selection.collapse(b.firstChild,1);expect(crossedBlock(probe)).toBe(true);
 });
 it("announces each selected atom kind",()=>{
  const ui={text:(key:string,values?:Readonly<Record<string,string>>)=>values?`${key}:${JSON.stringify(values)}`:key};
  const atoms=[element("image","i",[],{"breditor/alt-text":"Chart","breditor/decorative":false}),element("image","d",[],{"breditor/alt-text":"","breditor/decorative":true}),element("horizontal-rule","r"),element("page-break","pb"),element("table","t")];
  expect(["i","d","r","pb","t"].map(block=>selectedAtomAnnouncement(model(atoms,{kind:"node",block}),ui))).toEqual(['atomSelectedImageAlt:{"alt":"Chart"}',"atomSelectedImage","atomSelectedRule","atomSelectedPageBreak","atomSelectedTable"]);
  expect(selectedAtomAnnouncement(model(atoms,null),ui)).toBeNull();
 });
});

describe("vertical entry into a table keeps the caret's column",()=>{
 const caret=(block:string,offset:number,affinity:"before"|"after")=>({kind:"setSelection",selection:{kind:"text",anchor:{block,offset:String(offset),affinity},focus:{block,offset:String(offset),affinity}}});
 const rect=(left:number,top:number,width:number,height:number)=>({left,top,width,height,right:left+width,bottom:top+height,x:left,y:top,toJSON(){return this;}}) as DOMRect;
 const place=(element:Element|null,box:DOMRect)=>{if(element)(element as HTMLElement).getBoundingClientRect=()=>box;};
 // Two rows of three 100px columns between a paragraph above and one below.
 const grid='<table data-rich-table data-rich-block="t"><tbody>'
  +'<tr><td><p data-rich-text="a1">a1</p></td><td><p data-rich-text="a2">a2</p></td><td><p data-rich-text="a3">a3</p></td></tr>'
  +'<tr><td><p data-rich-text="b1">b1</p></td><td><p data-rich-text="b2">b2</p></td><td><p data-rich-text="b3">b3</p></td></tr></tbody></table>';
 const cell=(row:string,column:number)=>element("table-cell",`${row}k${column}`,[p(`${row}${column}`,`${row}${column}`)]);
 const gridModel=(selection:unknown)=>model([p("above","Above"),element("table","t",["a","b"].map(row=>element("table-row",row,[1,2,3].map(column=>cell(row,column))))),p("below","Below")],selection);
 function laidOut(caretLeft:number|null):HTMLElement{
  const dom=surface(`<p data-rich-text="above">Above</p>${grid}<p data-rich-text="below">Below</p>`);
  const rows=[...dom.querySelectorAll("tr")];
  rows.forEach((row,r)=>{place(row,rect(0,100+r*40,300,40));[...row.querySelectorAll("td")].forEach((td,c)=>place(td,rect(c*100,100+r*40,100,40)));});
  if(caretLeft!==null)for(const block of ["above","below"])place(dom.querySelector(`[data-rich-text="${block}"]`),rect(caretLeft,block==="above"?60:200,300,20));
  return dom;
 }
 it("Down enters the first row's cell under the caret and Up the last row's",()=>{
  expect(atomArrowPlan(laidOut(250),gridModel(caretAt("above",2)),"ArrowDown")?.commands).toEqual([caret("a3",0,"after")]);
  expect(atomArrowPlan(laidOut(150),gridModel(caretAt("above",2)),"ArrowDown")?.commands).toEqual([caret("a2",0,"after")]);
  expect(atomArrowPlan(laidOut(150),gridModel(caretAt("below",2)),"ArrowUp")?.commands).toEqual([caret("b2",2,"before")]);
 });
 it("snaps a caret beyond the table's edge to the nearest column",()=>{
  expect(atomArrowPlan(laidOut(420),gridModel(caretAt("above",2)),"ArrowDown")?.commands).toEqual([caret("a3",0,"after")]);
 });
 it("falls back to the first/last cell without layout",()=>{
  expect(atomArrowPlan(laidOut(null),gridModel(caretAt("above",2)),"ArrowDown")?.commands).toEqual([caret("a1",0,"after")]);
  expect(atomArrowPlan(laidOut(null),gridModel(caretAt("below",2)),"ArrowUp")?.commands).toEqual([caret("b3",2,"before")]);
 });
});

describe("Home/End/PageUp/PageDown on atoms and Shift+Left/Right across them",()=>{
 const flow=(movement:"before"|"after")=>({kind:"navigateFlow",data:{movement}});
 const general=(value:RichPresentationModel)=>({...value,view:{...value.view,rangeEditing:"general-v1"}}) as RichPresentationModel;
 const range=(anchor:[string,number],focus:[string,number])=>({kind:"text",anchor:{block:anchor[0],offset:String(anchor[1]),affinity:"after"},focus:{block:focus[0],offset:String(focus[1]),affinity:"after"}});
 const doc=(selection:unknown)=>model([p("a","Before"),element("horizontal-rule","x"),element("page-break","pb"),p("b","After")],selection);
 const dom=()=>surface('<p data-rich-text="a">Before</p><hr data-rich-block="x"><div data-rich-block="pb"></div><p data-rich-text="b">After</p>');
 it("leaves a selected atom with Home/PageUp before it and End/PageDown after it",()=>{
  for(const [key,movement] of [["Home","before"],["PageUp","before"],["End","after"],["PageDown","after"]] as const)
   expect(atomKeyCommands(dom(),doc({kind:"node",block:"x"}),key,false)).toEqual([flow(movement)]);
  // A text caret, or a selected non-atom, keeps native Home/End.
  expect(atomKeyCommands(dom(),doc(caretAt("a",3)),"Home",false)).toBeNull();
 });
 it("extends a general range past adjacent atoms to the next text edge",()=>{
  expect(atomKeyCommands(dom(),general(doc(range(["a",2],["a",6]))),"ArrowRight",true)).toEqual([{kind:"setSelection",selection:{kind:"text",anchor:{block:"a",offset:"2",affinity:"after"},focus:{block:"b",offset:"0",affinity:"after"}}}]);
  expect(atomKeyCommands(dom(),general(doc(caretAt("b",0))),"ArrowLeft",true)).toEqual([{kind:"setSelection",selection:{kind:"text",anchor:{block:"b",offset:"0",affinity:"after"},focus:{block:"a",offset:"6",affinity:"before"}}}]);
 });
 it("keeps native Shift extension away from an atom edge, without general ranges, and for vertical keys",()=>{
  expect(atomKeyCommands(dom(),general(doc(caretAt("a",3))),"ArrowRight",true)).toBeNull();
  expect(atomKeyCommands(dom(),doc(caretAt("a",6)),"ArrowRight",true)).toBeNull();
  expect(atomKeyCommands(dom(),general(doc(caretAt("a",6))),"ArrowDown",true)).toBeNull();
  // A table is entered cell by cell, never jumped over.
  const tableDoc=general(model([p("a","Before"),element("table","t",[element("table-row","r",[element("table-cell","k",[p("c","x")])])]),p("b","After")],caretAt("a",6)));
  expect(atomKeyCommands(surface('<p data-rich-text="a">Before</p><table data-rich-table data-rich-block="t"></table><p data-rich-text="b">After</p>'),tableDoc,"ArrowRight",true)).toBeNull();
 });
});
describe("Shift+Up/Down across atoms in a general-range editor",()=>{
 const general=(value:RichPresentationModel)=>({...value,view:{...value.view,rangeEditing:"general-v1"}}) as RichPresentationModel;
 const range=(anchor:[string,number],focus:[string,number])=>({kind:"text",anchor:{block:anchor[0],offset:String(anchor[1]),affinity:"after"},focus:{block:focus[0],offset:String(focus[1]),affinity:"after"}});
 const doc=(selection:unknown)=>model([p("a","Before"),element("image","im",[p("cap","Caption")]),element("horizontal-rule","x"),p("b","After")],selection);
 const dom=()=>surface('<p data-rich-text="a">Before</p><figure data-rich-block="im"><img alt=""><figcaption><p data-rich-text="cap">Caption</p></figcaption></figure><hr data-rich-block="x"><p data-rich-text="b">After</p>');
 /** Put the DOM caret (focus) at `offset` of the text in `block`, as the native move would leave it. */
 const caret=(root:HTMLElement,block:string,offset:number)=>{const text=root.querySelector(`[data-rich-text="${block}"]`)!.firstChild!;const selection=document.getSelection()!;selection.removeAllRanges();const r=document.createRange();r.setStart(text,offset);r.collapse(true);selection.addRange(r);};
 const extendTo=(focus:{block:string;offset:string;affinity:string},anchor:[string,number])=>[{kind:"setSelection",selection:{kind:"text",anchor:{block:anchor[0],offset:String(anchor[1]),affinity:"after"},focus}}];
 it("plans the focus at the near edge of the text beyond every adjacent atom, both ways",()=>{
  const root=dom();caret(root,"a",2);
  const down=atomShiftVerticalPlan(root,general(doc(range(["a",1],["a",2]))),"ArrowDown")!;
  expect(down.commands).toEqual(extendTo({block:"b",offset:"0",affinity:"after"},["a",1]));
  caret(root,"b",3);
  const up=atomShiftVerticalPlan(root,general(doc(range(["b",4],["b",3]))),"ArrowUp")!;
  expect(up.commands).toEqual(extendTo({block:"a",offset:"6",affinity:"before"},["b",4]));
 });
 it("applies only when the native extension stopped short: unmoved, in the caption, or outside text",()=>{
  const root=dom();caret(root,"a",2);
  const plan=atomShiftVerticalPlan(root,general(doc(range(["a",1],["a",2]))),"ArrowDown")!;
  expect(shouldApplyDeferred(plan)).toBe(true);
  caret(root,"cap",3);expect(shouldApplyDeferred(plan)).toBe(true);
  document.getSelection()!.removeAllRanges();expect(shouldApplyDeferred(plan)).toBe(true);
  // A move within the block, or a native landing in the text past the atoms, keeps the native focus (and column).
  caret(root,"a",5);expect(shouldApplyDeferred(plan)).toBe(false);
  caret(root,"b",2);expect(shouldApplyDeferred(plan)).toBe(false);
 });
 it("keeps native Shift+Up/Down without general ranges, away from atoms, and next to tables",()=>{
  const root=dom();caret(root,"a",2);
  expect(atomShiftVerticalPlan(root,doc(range(["a",1],["a",2])),"ArrowDown")).toBeNull();
  expect(atomShiftVerticalPlan(root,general(doc(range(["a",1],["a",2]))),"ArrowUp")).toBeNull();
  expect(atomShiftVerticalPlan(root,general(doc(range(["a",1],["a",2]))),"ArrowRight")).toBeNull();
  const tableDoc=general(model([p("a","Before"),element("table","t",[element("table-row","r",[element("table-cell","k",[p("c","x")])])]),p("b","After")],range(["a",1],["a",6])));
  expect(atomShiftVerticalPlan(surface('<p data-rich-text="a">Before</p><table data-rich-table data-rich-block="t"></table><p data-rich-text="b">After</p>'),tableDoc,"ArrowDown")).toBeNull();
 });
 it("a plain deferred plan still settles by crossedBlock",()=>{
  const root=surface('<p data-rich-text="a">Before</p>');caret(root,"a",2);
  const plan={commands:[],probe:probeVerticalMove(root.querySelector<HTMLElement>("[data-rich-text]")!)};
  expect(shouldApplyDeferred(plan)).toBe(true);caret(root,"a",4);expect(shouldApplyDeferred(plan)).toBe(false);
 });
});

describe("F2 into an image caption or table cells, Escape back to the image or table",()=>{
 const caption=element("image","im",[p("cap","Caption")]);
 const table=element("table","t",[element("table-caption","tc",[p("tcap","Totals")]),element("table-row","r",[element("table-cell","k1",[p("c1","one")]),element("table-cell","k2",[p("c2","two")])])]);
 const nested=element("table","t2",[element("table-row","r2",[element("table-cell","k3",[element("image","im2",[p("cap2","Inner")])])])]);
 const doc=(selection:unknown)=>{const value=model([p("a","Before"),caption,table,nested,element("horizontal-rule","x"),element("image","bare")],selection);
  // model() derives parents from the tree.
  return value;};
 const point=(block:string,offset:number,affinity="after")=>({block,offset:String(offset),affinity});
 it("F2 on a selected image puts the caret at the end of its caption",()=>{
  expect(atomEditEntry(doc({kind:"node",block:"im"}))).toEqual({kind:"caption",commands:[{kind:"setSelection",selection:{kind:"text",anchor:point("cap",7,"before"),focus:point("cap",7,"before")}}]});
 });
 it("F2 on a selected table puts the caret at the start of its first cell, not its caption",()=>{
  expect(atomEditEntry(doc({kind:"node",block:"t"}))).toEqual({kind:"cell",commands:[{kind:"setSelection",selection:{kind:"text",anchor:point("c1",0),focus:point("c1",0)}}]});
 });
 it("F2 does nothing for a rule, an image without a caption block, or a text selection",()=>{
  expect(atomEditEntry(doc({kind:"node",block:"x"}))).toBeNull();
  expect(atomEditEntry(doc({kind:"node",block:"bare"}))).toBeNull();
  expect(atomEditEntry(doc(caretAt("a",2)))).toBeNull();
 });
 it("Escape selects the nearest image or table holding the whole selection",()=>{
  const node=(block:string)=>[{kind:"setSelection",selection:{kind:"node",block}}];
  expect(atomEditExit(doc(caretAt("cap",3)))).toEqual(node("im"));
  expect(atomEditExit(doc(caretAt("c2",1)))).toEqual(node("t"));
  expect(atomEditExit(doc(caretAt("tcap",0)))).toEqual(node("t"));
  // An image caption inside a cell leaves to the image first.
  expect(atomEditExit(doc(caretAt("cap2",0)))).toEqual(node("im2"));
  const across={kind:"text",anchor:point("cap",1),focus:point("c1",1)};
  expect(atomEditExit(doc(across))).toBeNull();
  expect(atomEditExit(doc(caretAt("a",1)))).toBeNull();
  expect(atomEditExit(doc({kind:"node",block:"im"}))).toBeNull();
 });
});

describe("horizontal keys in a block mixing both directions",()=>{
 const MIXED="Hello שלום";
 const doc=(selection:unknown,value=MIXED)=>model([p("a",value),element("horizontal-rule","x"),p("b","After")],selection);
 const dom=(value=MIXED)=>surface(`<p data-rich-text="a">${value}</p><hr data-rich-block="x"><p data-rich-text="b">After</p>`);
 it("detects strong characters of both directions",()=>{
  expect(isMixedDirection(MIXED)).toBe(true);
  expect(isMixedDirection("Hello world")).toBe(false);
  expect(isMixedDirection("שלום עולם 123")).toBe(false);
  expect(isMixedDirection("مرحبا abc")).toBe(true);
  // Supplementary-plane RTL scripts (Adlam here) count as right to left.
  expect(isMixedDirection("\u{1E900}\u{1E901} abc")).toBe(true);
  expect(isMixedDirection("\u{1E900}\u{1E901}")).toBe(false);
 });
 it("defers the key with a probe from any offset, routing to the atom only if the native move stalls",()=>{
  const root=dom();
  for(const offset of [3,10]){
   const plan=atomArrowPlan(root,doc(caretAt("a",offset)),"ArrowRight")!;
   expect(plan.probe).not.toBeNull();
   const route=[...(offset===10?[]:[{kind:"setSelection",selection:{kind:"text",anchor:{block:"a",offset:"10",affinity:"before"},focus:{block:"a",offset:"10",affinity:"before"}}}]),{kind:"navigateFlow",data:{movement:"after"}}];
   expect(plan.commands).toEqual(route);
  }
 });
 it("keeps the offset rule in a single-direction block",()=>{
  expect(atomArrowPlan(dom("Hello"),doc(caretAt("a",3),"Hello"),"ArrowRight")).toBeNull();
  expect(atomArrowPlan(dom("Hello"),doc(caretAt("a",5),"Hello"),"ArrowRight")!.probe).toBeNull();
 });
});

describe("Shift+arrow on a selected atom in a general-range editor",()=>{
 const general=(value:RichPresentationModel)=>({...value,view:{...value.view,rangeEditing:"general-v1"}}) as RichPresentationModel;
 const doc=(selection:unknown)=>model([p("a","Before"),element("horizontal-rule","x"),element("page-break","pb"),p("b","After")],selection);
 const dom=()=>surface('<p data-rich-text="a">Before</p><hr data-rich-block="x"><div data-rich-block="pb"></div><p data-rich-text="b">After</p>');
 const range=(anchor:[string,string,string],focus:[string,string,string])=>[{kind:"setSelection",selection:{kind:"text",anchor:{block:anchor[0],offset:anchor[1],affinity:anchor[2]},focus:{block:focus[0],offset:focus[1],affinity:focus[2]}}}];
 it("forward keys anchor at the text before and focus at the text after, covering every adjacent atom",()=>{
  for(const key of ["ArrowRight","ArrowDown"])
   expect(atomKeyCommands(dom(),general(doc({kind:"node",block:"x"})),key,true)).toEqual(range(["a","6","before"],["b","0","after"]));
 });
 it("backward keys anchor at the text after and focus at the text before",()=>{
  for(const key of ["ArrowLeft","ArrowUp"])
   expect(atomKeyCommands(dom(),general(doc({kind:"node",block:"pb"})),key,true)).toEqual(range(["b","0","after"],["a","6","before"]));
 });
 it("keeps the node selection without general ranges, or with no text on one side",()=>{
  expect(atomKeyCommands(dom(),doc({kind:"node",block:"x"}),"ArrowRight",true)).toBeNull();
  const edge=general(model([element("horizontal-rule","x"),p("b","After")],{kind:"node",block:"x"}));
  expect(atomKeyCommands(surface('<hr data-rich-block="x"><p data-rich-text="b">After</p>'),edge,"ArrowRight",true)).toBeNull();
 });
});

describe("documents holding only hidden tables",()=>{
 const table=(block:string,tableId:string)=>element("table",block,[],{"breditor/table-id":tableId});
 const withTables=(value:RichPresentationModel,tables:{id:string;hidden:boolean}[])=>({...value,view:{...value.view,tables}}) as RichPresentationModel;
 it("are only those whose every root child is a hidden (or unmeasured) table",()=>{
  expect(hiddenOnlyDocument(withTables(model([table("t","tt"),table("u","ut")]),[{id:"tt",hidden:true}]))).toBe(true);
  expect(hiddenOnlyDocument(withTables(model([table("t","tt")]),[{id:"tt",hidden:false}]))).toBe(false);
  expect(hiddenOnlyDocument(withTables(model([table("t","tt"),p("a","x")]),[{id:"tt",hidden:true}]))).toBe(false);
  expect(hiddenOnlyDocument(withTables(model([]),[]))).toBe(false);
 });
 it("recover with one paragraph at the document end and the caret after its text",()=>{
  const context={model:model([]),allocate:()=>"fresh"} as unknown as Parameters<typeof hiddenOnlyParagraph>[0];
  const caret={block:"fresh",offset:"1",affinity:"before"};
  expect(hiddenOnlyParagraph(context,"H")).toEqual([
   {kind:"insertBlocks",data:{position:{parent:{kind:"document"},before:null},blocks:[{kind:"paragraph",block:"fresh",text:"H",formatsJson:"[]"}]}},
   {kind:"setSelection",selection:{kind:"text",anchor:caret,focus:caret}}]);
 });
});
