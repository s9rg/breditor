import {describe,expect,it} from "vitest";
import {SharedRootSetHistory,type SharedRootHistoryCore} from "../../breditor-collaboration/src/root_set_history.js";
import type {SharedHistoryProbe,SharedPublication,SharedSelectionPolicy} from "../../breditor-collaboration/src/types.js";

/** Fake shared core with selective writer-local history and the native probe's semantics. */
function core(name:string){
 const undo:string[]=[],redo:string[]=[],listeners=new Set<(e:SharedPublication<SharedSelectionPolicy>)=>void>();let next=0,open=false;
 const publish=(source:"local"|"remote")=>{for(const l of [...listeners])l({source,view:{} as never});};
 const probe=():SharedHistoryProbe=>({undoTop:undo.at(-1)??null,redoTop:redo.at(-1)??null,undoDepth:undo.length,redoDepth:redo.length});
 const api:SharedRootHistoryCore&{edit(join?:boolean):void;peer():void;keys:{undo:string[];redo:string[]};evict():void}={
  subscribe:l=>{listeners.add(l);return()=>listeners.delete(l);},historyProbe:probe,
  undo:()=>{const k=undo.pop();if(!k)return false;redo.push(k);open=false;publish("local");return true;},
  redo:()=>{const k=redo.pop();if(!k)return false;undo.push(k);open=false;publish("local");return true;},
  edit(join=false){if(!(join&&open))undo.push(`${name}${next++}`);redo.length=0;open=true;publish("local");},
  peer(){publish("remote");},keys:{undo,redo},evict(){undo.shift();},
 };
 return api;
}
describe("shared root set history",()=>{
 it("keeps one chronological Undo/Redo order across rooms, ignoring joins and peers",()=>{
  const a=core("a"),b=core("b"),history=new SharedRootSetHistory([{id:"main",core:a},{id:"side",core:b}]);
  a.edit();a.edit(true);b.edit();a.edit();b.peer();
  expect(history.state().undo).toEqual([{root:"main",key:"a0"},{root:"side",key:"b0"},{root:"main",key:"a1"}]);
  expect(history.undo()).toBe(true);expect(a.keys.undo).toEqual(["a0"]);
  expect(history.undo()).toBe(true);expect(b.keys.undo).toEqual([]);
  expect(history.state().redo).toEqual([{root:"main",key:"a1"},{root:"side",key:"b0"}]);
  expect(history.redo()).toBe(true);expect(b.keys.undo).toEqual(["b0"]);
  // A new edit anywhere clears the global Redo.
  a.edit();expect(history.state().redo).toEqual([]);expect(history.canRedo()).toBe(false);
 });
 it("follows Undo done directly in a root and skips groups the root no longer holds",()=>{
  const a=core("a"),b=core("b"),history=new SharedRootSetHistory([{id:"main",core:a},{id:"side",core:b}]);
  a.edit();b.edit();b.edit();
  b.undo();// direct, not through the journal
  expect(history.state().undo.map(e=>e.key)).toEqual(["a0","b0"]);expect(history.state().redo.map(e=>e.key)).toEqual(["b1"]);
  a.evict();// bounded history dropped a0
  expect(history.undo()).toBe(true);expect(history.undo()).toBe(false);expect(history.state().undo).toEqual([]);
  history.remove("side");expect(history.state()).toMatchObject({redo:[],roots:["main"]});
  history.dispose();expect(()=>history.undo()).toThrow();
 });
 it("validates roots and bounds",()=>{
  expect(()=>new SharedRootSetHistory([],{maxEntries:0})).toThrow(RangeError);
  const history=new SharedRootSetHistory([],{maxEntries:2}),a=core("a");history.add("r",a);
  expect(()=>history.add("r",a)).toThrow(TypeError);expect(()=>history.add("../x",core("x"))).toThrow(TypeError);
  a.edit();a.edit();a.edit();expect(history.state().undo.map(e=>e.key)).toEqual(["a1","a2"]);
 });
});
