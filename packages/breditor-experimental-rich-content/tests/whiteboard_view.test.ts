// @vitest-environment jsdom
// Rich V6 whiteboards (slice 21): the board commands' semantics and the live view over a port, with history so
// Undo/Redo rebuild exact earlier boards. The native owner implements the same port; browser specs cover it there.
import {describe,expect,it} from "vitest";
import {mountWhiteboard,type RichWhiteboardPort} from "../src/whiteboard_view.js";
import {addWhiteboardObjects,deleteWhiteboardObjects,insertWhiteboard,setWhiteboard,setWhiteboardObjectText,updateWhiteboardObjects} from "../src/whiteboard_commands.js";
import {anchorPoint,readWhiteboard,type RichWhiteboardBox} from "../src/whiteboard.js";
import type {ElementNode} from "../src/model.js";

function host(initial=insertWhiteboard("b1","Plan",480)){
 let node=initial;const past:ElementNode[]=[],future:ElementNode[]=[],commands:string[]=[];
 const container=document.createElement("div");document.body.append(container);
 const commit=(kind:string,next:ElementNode)=>{past.push(node);future.length=0;node=next;commands.push(kind);view.update(node);};
 const port:RichWhiteboardPort={writer:"w1",
  addObjects:(_,o)=>commit("add",addWhiteboardObjects(node,o)),updateObjects:(_,p)=>commit("update",updateWhiteboardObjects(node,p)),
  deleteObjects:(_,ids)=>commit("delete",deleteWhiteboardObjects(node,ids)),setObjectText:(_,id,t)=>commit("text",setWhiteboardObjectText(node,id,t))};
 const view=mountWhiteboard(container,node,port);
 const frame=container.querySelector<HTMLElement>(".breditor-whiteboard-frame")!;
 const pointer=(type:string,x:number,y:number,extra:Record<string,unknown>={})=>frame.dispatchEvent(Object.assign(new MouseEvent(type,{clientX:x,clientY:y,bubbles:true,cancelable:true,...extra}),{pointerId:(extra["pointerId"] as number)??1}));
 const key=(k:string,extra:KeyboardEventInit={})=>frame.dispatchEvent(new KeyboardEvent("keydown",{key:k,bubbles:true,cancelable:true,...extra}));
 return {view,frame,container,pointer,key,commands,node:()=>node,board:()=>readWhiteboard(node),
  undo(){future.push(node);node=past.pop()!;view.update(node);},redo(){past.push(node);node=future.pop()!;view.update(node);}};
}

describe("board commands",()=>{
 it("refuse what the owner refuses and change nothing",()=>{
  const b=insertWhiteboard("b1","Plan",480);
  expect(()=>insertWhiteboard("b2","",480)).toThrow(TypeError);
  expect(()=>setWhiteboard(b,{height:5000})).toThrow(TypeError);
  const one=addWhiteboardObjects(b,[{properties:{"object-id":"a","object-kind":"sticky",z:"h",geometry:[0,0,160,120,0]},text:"Idea"}]);
  expect(()=>addWhiteboardObjects(one,[{properties:{"object-id":"a","object-kind":"sticky",z:"i",geometry:[0,0,160,120,0]}}])).toThrow(/duplicate-id/);
  expect(()=>updateWhiteboardObjects(one,[{object:"a",geometry:[0,0,1,1,0]}])).toThrow(/geometry/);
  expect(()=>updateWhiteboardObjects(one,[{object:"zz",z:"i"}])).toThrow(TypeError);
  expect(readWhiteboard(one).objects[0]).toMatchObject({text:"Idea",x:0});
 });
 it("deleting a target keeps the arrow at its cached point without the attachment",()=>{
  let b=addWhiteboardObjects(insertWhiteboard("b1","Plan",480),[
   {properties:{"object-id":"a","object-kind":"sticky",z:"h",geometry:[0,0,160,120,0]}},
   {properties:{"object-id":"c","object-kind":"arrow",z:"j","arrow-start":{x:0,y:0,object:"a",anchor:"right"},"arrow-end":{x:400,y:60}}}]);
  b=deleteWhiteboardObjects(b,["a"]);
  expect(readWhiteboard(b).objects).toEqual([expect.objectContaining({id:"c",start:{x:160,y:60},end:{x:400,y:60}})]);
 });
});

describe("live board view",()=>{
 it("is a captioned group, places objects from the toolbar path and edits text",()=>{
  const h=host();
  const figure=h.container.querySelector("figure")!;
  expect(h.frame.getAttribute("role")).toBe("group");
  expect(h.frame.getAttribute("aria-roledescription")).toBe("whiteboard");
  expect(document.getElementById(h.frame.getAttribute("aria-labelledby")!)!.textContent).toBe("Plan");
  expect(figure.querySelector("figcaption")!.textContent).toBe("Plan");
  const id=h.view.place("sticky")!;
  expect(id).toBe("w1-1");
  expect(h.board().objects).toEqual([expect.objectContaining({id:"w1-1",kind:"sticky",x:240,y:184,width:160,height:120})]);
  expect(h.frame.getAttribute("aria-activedescendant")).toBe("wbv-b1-o-w1-1");
  expect(h.frame.querySelector("#wbv-b1-o-w1-1")!.getAttribute("aria-label")).toBe("Sticky note, yellow: empty");
  h.key("Enter");
  const field=h.frame.querySelector("textarea")!;
  field.value="Ship it";field.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",ctrlKey:true,bubbles:true}));
  expect(h.board().objects[0]).toMatchObject({text:"Ship it"});
  expect(h.commands).toEqual(["add","text"]);
  // Escape in the text field cancels the edit.
  h.key("Enter");const again=h.frame.querySelector("textarea")!;again.value="nope";again.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));
  expect(h.board().objects[0]).toMatchObject({text:"Ship it"});expect(h.commands).toHaveLength(2);
 });
 it("moves by keyboard and pointer as one command each; attached arrows follow; Undo/Redo restore exact boards",()=>{
  const h=host();
  const a=h.view.place("sticky")!;h.view.setView({x:-300,y:0});const b=h.view.place("shape")!;h.view.setView({x:0});
  h.view.connect(a,b);
  const before=h.node();
  h.view.select([b]);h.key("ArrowRight",{shiftKey:true});
  expect(h.commands.at(-1)).toBe("update");
  const moved=h.board(),shape=moved.objects.find(o=>o.id===b)!,arrow=moved.objects.find(o=>o.kind==="arrow")!;
  expect(shape).toMatchObject({x:8});
  if(arrow.kind!=="arrow")throw Error("arrow");
  // The arrow runs from A's left side to the shape's right side, and its cached point follows the move.
  expect(arrow.start).toMatchObject({object:a,anchor:"left"});
  expect(arrow.end).toEqual({...anchorPoint(shape as RichWhiteboardBox,"right"),object:b,anchor:"right"});
  h.undo();expect(h.node()).toEqual(before);
  h.redo();expect(h.board()).toEqual(moved);
  // A pointer drag previews without committing, then commits once on release (snapped to the grid).
  const count=h.commands.length;
  h.view.select([]);
  h.pointer("pointerdown",80,250);h.pointer("pointermove",110,260);h.pointer("pointermove",123,271);
  expect(h.commands.length).toBe(count);
  h.pointer("pointerup",123,271);
  expect(h.commands.length).toBe(count+1);
  expect(h.board().objects.find(o=>o.id===b)).toMatchObject({x:48,y:216});
  // Alt+arrow resizes; Delete deletes; the arrow keeps its cached point.
  h.key("ArrowDown",{altKey:true});expect(h.board().objects.find(o=>o.id===b)).toMatchObject({height:108});
  h.key("Delete");expect(h.board().objects.some(o=>o.id===b)).toBe(false);
  const left=h.board().objects.find(o=>o.kind==="arrow");if(left?.kind!=="arrow")throw Error("arrow");
  expect(left.end.object).toBeUndefined();
  expect(h.container.querySelector("[role=status]")!.textContent).toBe("Deleted 1");
 });
 it("navigates in reading order, restacks, draws with the pen, connects with the arrow tool and erases",()=>{
  const h=host();
  const a=h.view.place("sticky")!;h.view.setView({x:-300});const b=h.view.place("text")!;h.view.setView({x:0});
  h.view.select([]);h.key("ArrowDown");expect(h.view.selection()).toEqual([a]);
  h.key("n");expect(h.view.selection()).toEqual([b]);
  const order=()=>[...h.frame.querySelectorAll("g[data-breditor-object]")].map(g=>g.getAttribute("data-breditor-object"));
  expect(order()).toEqual([a,b]);
  h.key("[");expect(order()).toEqual([b,a]);
  h.key("]",{shiftKey:true});expect(order()).toEqual([a,b]);
  h.view.setTool("pen");h.pointer("pointerdown",10,400);h.pointer("pointermove",30,410);h.pointer("pointermove",60,400);h.pointer("pointerup",60,400);
  const stroke=h.board().objects.find(o=>o.kind==="stroke");
  expect(stroke).toMatchObject({x:10,y:400,path:[0,0,20,10,50,0]});
  h.view.setTool("arrow");h.pointer("pointerdown",395,240);h.pointer("pointermove",600,600);h.pointer("pointerup",600,600);
  const arrow=h.board().objects.find(o=>o.kind==="arrow");
  expect(arrow).toMatchObject({start:{object:a,anchor:"right"},end:{x:600,y:600}});
  h.view.setTool("eraser");h.pointer("pointerdown",30,405);h.pointer("pointerup",30,405);
  expect(h.board().objects.some(o=>o.kind==="stroke")).toBe(false);
  expect(()=>h.view.setTool("laser" as never)).toThrow(TypeError);
 });
 it("pans and zooms as view state only; a cancelled gesture and a two-finger pinch commit nothing",()=>{
  const h=host();h.view.place("sticky");const stored=h.node(),count=h.commands.length;
  h.key("+");expect(h.view.view().zoom).toBe(1.25);
  h.key("0");expect(h.view.view()).toEqual({x:0,y:0,zoom:1});
  h.pointer("pointerdown",10,10);h.pointer("pointermove",40,30);h.pointer("pointerup",40,30);
  expect(h.view.view()).toMatchObject({x:-30,y:-20});
  h.view.select([h.board().objects[0]!.id]);
  h.pointer("pointerdown",320,250);h.pointer("pointermove",400,300);h.pointer("pointercancel",400,300);
  h.pointer("pointerdown",320,250,{pointerId:1});h.pointer("pointerdown",360,250,{pointerId:2});h.pointer("pointermove",400,250,{pointerId:2});
  h.pointer("pointerup",400,250,{pointerId:2});h.pointer("pointerup",320,250,{pointerId:1});
  expect(h.commands.length).toBe(count);expect(h.node()).toBe(stored);
 });
 it("announces a remote change to the selected object and drops a remote deletion from the selection",()=>{
  const h=host();const a=h.view.place("sticky")!;
  h.view.update(updateWhiteboardObjects(h.node(),[{object:a,color:"blue"}]));
  expect(h.container.querySelector("[role=status]")!.textContent).toBe("Changed by another writer: Sticky note, blue: empty");
  h.view.update(deleteWhiteboardObjects(h.node(),[a]));
  expect(h.view.selection()).toEqual([]);
  expect(()=>mountWhiteboard(document.createElement("div"),h.node(),{writer:"Bad!"} as never)).toThrow(TypeError);
 });
});
