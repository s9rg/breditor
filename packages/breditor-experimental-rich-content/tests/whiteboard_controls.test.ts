// @vitest-environment jsdom
import {describe,expect,it} from "vitest";
import {whiteboardControlDefinition,whiteboardToolbarControls} from "../src/whiteboard_controls.js";
import {insertWhiteboard} from "../src/whiteboard_commands.js";
import type {ElementNode} from "../src/model.js";

/** Rich V6 slice 21: the Whiteboard toolbar control's form, refusals and commands (insert after the selected block,
 * or edit the node-selected board). The native command semantics are covered by the Rust tests. */
const board=insertWhiteboard("wb","Plan",600) as ElementNode;
const paragraph={kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"p"},children:[]} as unknown as ElementNode;
const root={kind:"element",type:"breditor/document",entityId:null,properties:{},children:[paragraph,board]};
const model=(selection:unknown)=>({view:{selection},nodes:new Map<string,ElementNode>([["wb",board],["p",paragraph]]),parents:new Map<string,unknown>([["wb",root],["p",root]])});

describe("whiteboard toolbar control",()=>{
 it("reads defaults or the selected board and checks title and height under the law",()=>{
  const control=whiteboardControlDefinition({labels:{control:"Tableau blanc"}});
  expect(control.label).toBe("Tableau blanc");
  expect(control.read(model({kind:"text",anchor:{block:"p",offset:0},focus:{block:"p",offset:0}}))).toEqual({kind:"unset",values:{title:"",height:"480"}});
  expect(control.read(model({kind:"node",block:"wb"}))).toEqual({kind:"uniform",values:{title:"Plan",height:"600"}});
  expect(control.apply(model({kind:"node",block:"p"}),{title:" Ideas ",height:""})).toEqual({title:"Ideas",height:480});
  expect(control.apply(model({kind:"node",block:"wb"}),{title:"Plan 2",height:"700"})).toEqual({title:"Plan 2",height:700,edit:"wb"});
  for(const height of ["119","4097","1.5","-5","abc"])expect(()=>control.apply(model({kind:"node",block:"p"}),{title:"",height})).toThrow(TypeError);
  expect(()=>control.apply(model({kind:"node",block:"p"}),{title:"x".repeat(257),height:"480"})).toThrow(TypeError);
 });
 it("offers nothing to older owners and issues one insert or set command",()=>{
  const owner=(whiteboards:boolean)=>({richLanguageVersion:()=>6,...(whiteboards?{supportsWhiteboards:()=>true}:{})}) as never;
  expect(whiteboardToolbarControls(owner(false))).toEqual([]);
  expect(whiteboardToolbarControls({richLanguageVersion:()=>5,supportsWhiteboards:()=>true} as never)).toEqual([]);
  const core=owner(true),[control]=whiteboardToolbarControls(core) as unknown as [{command(c:unknown,v:unknown,values:Record<string,string>):unknown;enabled(c:unknown):boolean}];
  const context=(selection:unknown)=>({core,model:model(selection),allocate:(kind:string)=>`new-${kind}`});
  expect(control.enabled(context({kind:"document"}))).toBe(false);
  expect(control.command(context({kind:"node",block:"p"}),undefined,{title:"T",height:"300"})).toEqual({kind:"insertWhiteboard",data:{position:{parent:{kind:"document"},before:"wb"},block:"new-whiteboard",title:"T",height:300}});
  expect(control.command(context({kind:"node",block:"wb"}),undefined,{title:"T",height:"300"})).toEqual({kind:"setWhiteboard",data:{block:"wb",title:"T",height:300}});
  expect(()=>control.command({...context({kind:"node",block:"p"}),core:{}},undefined,{})).toThrow(/different Rust owner/);
 });
});
