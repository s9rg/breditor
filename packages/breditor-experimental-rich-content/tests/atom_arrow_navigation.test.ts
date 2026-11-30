import {describe,expect,it} from "vitest";
import {adjacentFlowStop} from "../src/atom_arrow_navigation.js";
import {id,type ElementNode,type RichPresentationModel} from "../src/model.js";

const element=(type:string,block:string,children:ElementNode[]=[],extra:Record<string,unknown>={}):ElementNode=>({kind:"element",type:`breditor/${type}`,properties:{"breditor/block-id":block,...extra},children});
const p=(block:string)=>element("paragraph",block);
/** The gate only reads root/nodes/parents, like the projection built from a native view. */
function model(children:ElementNode[]):RichPresentationModel{
 const root:ElementNode={kind:"element",type:"breditor/document",properties:{},children},nodes=new Map<string,ElementNode>(),parents=new Map<string,ElementNode>();
 const walk=(node:ElementNode,parent?:ElementNode):void=>{if(parent){nodes.set(id(node),node);parents.set(id(node),parent);}for(const child of node.children)if(child.kind==="element")walk(child,node);};
 walk(root);
 return {root,nodes,parents,textBlocks:[],view:{} as RichPresentationModel["view"],schema:{name:"t",version:4,fingerprint:"f"}};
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
