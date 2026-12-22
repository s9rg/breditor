import {describe,expect,it} from "vitest";
import {presentationModel,type RichPresentationModel} from "../src/model.js";
import {modelChange} from "../src/model_change.js";
import type {RichView} from "../src/core.js";

// The controller rereads its model after every publication. Only the top-level blocks whose JSON changed are
// parsed again; the result must equal a full parse of the same view.
const fingerprint=`sha256:${"12".repeat(32)}`;
const run=(text:string,formats:unknown[]=[])=>({kind:"text",text,formats});
const strong={type:"breditor/strong",properties:{}};
const paragraph=(block:string,text:string)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":block},children:[run(text),run(" tail",[strong])]});
const table=(block:string)=>({kind:"element",type:"breditor/table",entityId:null,properties:{"breditor/block-id":block,"breditor/columns":[{id:"c",width:120}]},children:[
 {kind:"element",type:"breditor/table-row",entityId:null,properties:{"breditor/block-id":`${block}-r`},children:[paragraph(`${block}-p`,"cell {,}")]}]});
// Text that looks like JSON structure must not confuse the block scanner.
const tricky=['plain ends in backslashes \\\\','quote " and \\ backslash \\"','braces {"kind":"element"} [1,2],','emoji 🙂\n\t',"\u0001"];
const blocks=()=>[paragraph("a",tricky[0]!),paragraph("b",tricky[1]!),table("t"),paragraph("c",tricky[2]!),paragraph("d",tricky[3]!),paragraph("e",tricky[4]!)];
function view(children:unknown[],properties:Record<string,unknown>={"breditor/document-id":"d"}):RichView{
 const root={kind:"element",type:"breditor/document",entityId:null,properties,children};
 return {format:"breditor/rich-view",formatVersion:1,revision:"1",documentJson:JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"breditor/rich-test",version:1},schemaFingerprint:fingerprint,root}),readOnly:false,selection:null,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:"100",tables:[]} as unknown as RichView;
}
const strip=(model:RichPresentationModel)=>({root:model.root,schema:model.schema,nodes:[...model.nodes],parents:[...model.parents].map(([key,node])=>[key,node.properties]),textBlocks:model.textBlocks});

describe("incremental presentation model",()=>{
 const edits:[string,(children:unknown[])=>unknown[],{start:number;removed:number;added:number}|undefined][]=[
  ["edits one middle block",children=>children.map((node,index)=>index===3?paragraph("c","braces } edited"):node),{start:3,removed:1,added:1}],
  ["edits the first block",children=>[paragraph("a","x"),...children.slice(1)],{start:0,removed:1,added:1}],
  ["edits the last block",children=>[...children.slice(0,-1),paragraph("e","last")],{start:5,removed:1,added:1}],
  ["edits a nested table paragraph",children=>children.map((node,index)=>index===2?{...table("t"),children:[{kind:"element",type:"breditor/table-row",entityId:null,properties:{"breditor/block-id":"t-r"},children:[paragraph("t-p","cell edited")]}]}:node),{start:2,removed:1,added:1}],
  ["inserts blocks",children=>[...children.slice(0,2),paragraph("n1","new"),paragraph("n2","new 2"),...children.slice(2)],{start:2,removed:0,added:2}],
  ["appends a block",children=>[...children,paragraph("z","end")],{start:6,removed:0,added:1}],
  ["prepends a block",children=>[paragraph("z","start"),...children],{start:0,removed:0,added:1}],
  ["deletes blocks",children=>[...children.slice(0,1),...children.slice(4)],{start:1,removed:3,added:0}],
  // The block before a removed last block is reparsed too: it is no longer followed by a comma.
  ["deletes the last block",children=>children.slice(0,-1),{start:4,removed:2,added:1}],
  ["deletes every block",()=>[],{start:0,removed:6,added:0}],
  ["joins two blocks",children=>[...children.slice(0,3),paragraph("c",tricky[2]!+tricky[3]),...children.slice(5)],{start:3,removed:2,added:1}],
  ["duplicates an identical block",children=>[...children.slice(0,4),children[3],...children.slice(4)],undefined],
  ["leaves the document unchanged",children=>children,undefined],
 ];
 for(const [name,edit,expected] of edits)it(`${name} like a full parse`,()=>{
  const first=presentationModel(view(blocks()),"original");
  const second=view(edit(blocks()));
  const next=presentationModel(second,"original",first);
  expect(strip(next)).toEqual(strip(presentationModel(second,"original")));
  if(expected)expect(modelChange(next)).toEqual({from:first.root,...expected});
  // Unchanged blocks are shared, and the next read continues from the recorded block offsets.
  const kept=first.root.children.filter(node=>next.root.children.includes(node));
  expect(kept.length).toBeGreaterThanOrEqual(first.root.children.length-(expected?.removed??first.root.children.length));
  const third=view(blocks()),back=presentationModel(third,"original",next);
  expect(strip(back)).toEqual(strip(first));
 });
 it("parses the whole document when the root changes or without a previous model",()=>{
  const first=presentationModel(view(blocks()),"original");
  const next=presentationModel(view(blocks(),{"breditor/document-id":"other"}),"original",first);
  expect(modelChange(next)).toBeUndefined();
  expect(next.root.properties).toEqual({"breditor/document-id":"other"});
  expect(next.root.children.some(node=>first.root.children.includes(node))).toBe(false);
  expect(modelChange(presentationModel(view(blocks()),"original"))).toBeUndefined();
 });
 it("reuses one parse for an identical document and survives a long edit sequence",()=>{
  let model=presentationModel(view(blocks()),"original");
  let children=blocks();
  expect(presentationModel(view(children),"original",model).root).toBe(model.root);
  for(let step=0;step<40;step++){
   children=step%3===0?[...children,paragraph(`s${step}`,`step ${step}`)]:step%3===1?children.map((node,index)=>index===step%children.length?paragraph(`m${step}`,`edit ${step}`):node):children.slice(1);
   const next=view(children);
   model=presentationModel(next,"original",model);
   expect(strip(model)).toEqual(strip(presentationModel(next,"original")));
  }
 });
});
