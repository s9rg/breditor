import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {RichDomEditor} from "../../breditor-experimental-rich-content/src/controller.js";
import {mountRichBlockDrag,type RichBlockDragOptions} from "../../breditor-experimental-rich-content/src/block_drag.js";
import {resolveRichBlockRangeMove,resolveRichBlockRangeStep,richBlockRangeDropTargets,richHandleBlocks,richSelectionBlocks,RICH_BLOCK_RANGE_MAX} from "../../breditor-experimental-rich-content/src/block_move.js";
import {model} from "../../breditor-experimental-rich-content/src/model.js";
import type {RichCoreEditor,RichView,RichSelection,RichCommand} from "../../breditor-experimental-rich-content/src/core.js";
import {mountSharedEditor} from "../../breditor-collaboration/src/controller.js";
import {SharedRichEditor} from "../../breditor-collaboration/src/core.js";
import type {SharedRustOwner} from "../../breditor-collaboration/src/types.js";
import {mountSharedBlockDrag,type SharedBlockDragOptions} from "../../breditor-collaboration/src/block_drag.js";
import {resolveSharedBlockRangeMove,sharedSelectionBlocks} from "../../breditor-collaboration/src/block_move.js";
import {sharedPresentationModel} from "../../breditor-collaboration/src/document_presentation.js";

// Touch/pen block drag and multi-block range moves. Native state is stubbed: the fake local core applies
// `moveBlock` and `commandGroup` (of `moveBlock` steps) with ONE undo entry per command, and the fake
// shared owner applies one `{commands:[move_block…]}` batch with ONE undo entry. The real Rust group
// admission is covered by crates/breditor-wasm (commandGroup) and the shared batch contracts.
type N={kind:"element";type:string;entityId:null;properties:Record<string,unknown>;children:(N|{kind:"text";text:string;formats:[]})[]};
const el=(type:string,block:string,children:N["children"]=[]):N=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":block},children});
const p=(block:string)=>el("paragraph",block,[{kind:"text",text:block,formats:[]}]);
/** a, b, list L [i1 [i1p], i2 [i2p], i3 [i3p, nested list X [x1 [x1p]], i3q]], quote Q [q1], c */
function tree():N{
 const root=el("document","root",[p("a"),p("b"),el("bullet-list","L",[el("list-item","i1",[p("i1p")]),el("list-item","i2",[p("i2p")]),el("list-item","i3",[p("i3p"),el("bullet-list","X",[el("list-item","x1",[p("x1p")])]),p("i3q")])]),el("blockquote","Q",[p("q1")]),p("c")]);
 root.properties={"breditor/document-id":"room"};return root;
}
const caret=(block:string):RichSelection=>({kind:"text",anchor:{block,offset:"0",affinity:"after"},focus:{block,offset:"0",affinity:"after"}});
const span=(anchor:string,focus:string):RichSelection=>({kind:"text",anchor:{block:anchor,offset:"0",affinity:"after"},focus:{block:focus,offset:"1",affinity:"after"}});
function moveIn(root:N,block:string,parent:string|null,before:string|null):void{
 const find=(node:N,key:string|null):N|undefined=>{if(key===null)return root;if(node.properties["breditor/block-id"]===key)return node;for(const child of node.children)if(child.kind==="element"){const hit=find(child,key);if(hit)return hit;}return undefined;};
 const detach=(node:N):N|undefined=>{const index=node.children.findIndex(c=>c.kind==="element"&&c.properties["breditor/block-id"]===block);if(index>=0)return node.children.splice(index,1)[0] as N;for(const child of node.children)if(child.kind==="element"){const hit=detach(child);if(hit)return hit;}return undefined;};
 const moved=detach(root)!,target=find(root,parent)!,index=before===null?target.children.length:target.children.findIndex(c=>c.kind==="element"&&c.properties["breditor/block-id"]===before);
 if(index<0)throw Error("before-anchor is not a child of the destination");
 target.children.splice(index,0,moved);
}
const ids=(node:N):string[]=>node.children.flatMap(c=>c.kind==="element"?[String(c.properties["breditor/block-id"])]:[]);
const childrenOf=(root:N,key:string):string[]=>{const find=(node:N):N|undefined=>{if(node.properties["breditor/block-id"]===key)return node;for(const c of node.children)if(c.kind==="element"){const h=find(c);if(h)return h;}return undefined;};return ids(find(root)!);};

function localFixture(options:RichBlockDragOptions={},{selection:initial=caret("a") as RichSelection|null,group=true}={}){
 let root=tree(),revision=1,selection:RichSelection|null=initial,policy=false;const undo:{root:string;selection:RichSelection|null}[]=[],commands:RichCommand[]=[];
 const view=():RichView=>({format:"breditor/rich-view",formatVersion:1,revision:String(revision),documentJson:JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"test/local-block-drag",version:1},schemaFingerprint:"fixture",root}),selection,pendingFormatsJson:null,undoDepth:undo.length,redoDepth:0,historyCapacity:100,grid:null,tables:[],...(policy?{readOnly:true,readOnlyRevision:String(revision)}:{})} as RichView);
 const apply=(candidate:N,step:RichCommand):void=>{if(step.kind!=="moveBlock")throw Error(`unexpected ${step.kind}`);moveIn(candidate,step.data.block,step.data.parent,step.data.before);};
 const core={view,supportsReadOnly:()=>true,supportsCommandGroup:()=>group,setReadOnly:(value:boolean)=>{policy=value;revision++;return true;},
  execute:vi.fn((command:RichCommand,expected?:string)=>{
   if(expected!==undefined&&expected!==String(revision))throw Error("stale native guard");
   if(command.kind==="setSelection"){selection=command.selection;revision++;return "selection";}
   if(policy)throw Error("breditor_rich.read_only");
   if(command.kind==="undo"){const entry=undo.pop();if(!entry)return "unchanged";root=JSON.parse(entry.root) as N;selection=entry.selection;revision++;return "undo";}
   commands.push(command);
   const before=JSON.stringify(root),candidate=JSON.parse(before) as N;
   if(command.kind==="commandGroup"){if(!group)throw Error("unsupported");for(const step of command.data.commands)apply(candidate,step as RichCommand);}else apply(candidate,command);
   undo.push({root:before,selection});root=candidate;revision++;return "content";
  }),dispose:vi.fn()} as unknown as RichCoreEditor;
 const host=document.createElement("div");document.body.append(host);
 const dom=new RichDomEditor(host,{core,toolbar:[],onError:()=>{}});
 const drag=mountRichBlockDrag(dom,options);
 const element=(block:string)=>[...dom.surface.querySelectorAll<HTMLElement>("[data-rich-block]")].find(e=>e.dataset["richBlock"]===block)!;
 return {core,dom,drag,host,commands,undo,element,root:()=>root,top:()=>ids(root),selection:()=>selection,dispose(){drag.dispose();dom.dispose();}};
}

function sharedFixture(options:SharedBlockDragOptions={},{selection:initial=caret("a") as RichSelection|null}={}){
 let root=tree(),revision=0,selection:RichSelection|null=initial;const undo:string[]=[];const dispatched:{commands:{kind:string;data:{block:string;parent:string|null;before:string|null}}[]}[]=[];
 const view=()=>({format:"breditor/shared-rich-view",formatVersion:1,revision:String(revision),documentJson:JSON.stringify({schema:{name:"test/block-drag",version:1},schemaFingerprint:"fixture",root}),selection,pendingFormatsJson:null,undoDepth:undo.length,redoDepth:0,historyCapacity:1000,grid:null,tables:[]});
 const raw={descriptor_json:()=>JSON.stringify({format:"breditor/shared-rich-owner",abiVersion:1,modelVersion:11,journalVersion:12}),observe:()=>{const frozen=JSON.stringify(view());return {view_json:()=>frozen,free:()=>{}};},free:vi.fn(),
  dispatch:vi.fn((_o:unknown,input:string)=>{const request=JSON.parse(input) as typeof dispatched[number];dispatched.push(request);
   // All-or-nothing: the whole batch is staged and adopted only if every command succeeds.
   const before=JSON.stringify(root),candidate=JSON.parse(before) as N;for(const command of request.commands){if(command.kind!=="move_block")throw Error("unexpected command");moveIn(candidate,command.data.block,command.data.parent,command.data.before);}
   undo.push(before);root=candidate;revision++;return true;}),
  undo_observed:vi.fn(()=>{const previous=undo.pop();if(previous===undefined)return false;root=JSON.parse(previous) as N;revision++;return true;}),redo_observed:vi.fn(()=>false),
  set_selection:vi.fn((_o:unknown,input:string)=>{selection=JSON.parse(input) as RichSelection|null;revision++;return true;}),
  set_pending_formats:vi.fn(),insert_plain_text:vi.fn(),navigate_grid:vi.fn(()=>JSON.stringify({kind:"unchanged"})),receive_frame:vi.fn(),copy_clipboard:vi.fn()};
 const core=new SharedRichEditor(raw as unknown as SharedRustOwner),host=document.createElement("div");document.body.append(host);
 const dom=mountSharedEditor(host,{core,coreOwnership:"borrow",toolbar:[],onError:()=>{}} as never);
 const drag=mountSharedBlockDrag(dom,options);
 const element=(block:string)=>[...dom.surface.querySelectorAll<HTMLElement>("[data-rich-block]")].find(e=>e.dataset["richBlock"]===block)!;
 return {raw,core,dom,drag,host,dispatched,undo,element,root:()=>root,top:()=>ids(root),dispose(){drag.dispose();dom.dispose();core.dispose();}};
}

/** Synthetic Pointer Event (jsdom has no PointerEvent constructor): a MouseEvent carrying pointerId/pointerType. */
const pe=(target:EventTarget,type:string,{x=0,y=0,id=1,pointerType="touch",button=0}:{x?:number;y?:number;id?:number;pointerType?:string;button?:number}={})=>{
 const event=new MouseEvent(type,{bubbles:true,cancelable:true,clientX:x,clientY:y,button});
 Object.defineProperty(event,"pointerId",{value:id});Object.defineProperty(event,"pointerType",{value:pointerType});target.dispatchEvent(event);return event;
};
const key=(target:EventTarget,k:string,init:KeyboardEventInit={})=>{const event=new KeyboardEvent("keydown",{key:k,bubbles:true,cancelable:true,...init});target.dispatchEvent(event);return event;};
function rect(element:HTMLElement,top:number,height=20){element.getBoundingClientRect=()=>({top,bottom:top+height,left:40,right:440,width:400,height,x:40,y:top,toJSON(){return this;}}) as DOMRect;}
const pointAt=(element:Element)=>{(document as {elementFromPoint?:unknown}).elementFromPoint=()=>element;};
/** Stub pointer capture, which jsdom does not implement. */
function capture(handle:HTMLElement){const held=new Set<number>();handle.setPointerCapture=vi.fn((id:number)=>{held.add(id);});handle.hasPointerCapture=(id:number)=>held.has(id);handle.releasePointerCapture=vi.fn((id:number)=>{held.delete(id);});return held;}

beforeEach(()=>{vi.useFakeTimers();});
afterEach(()=>{vi.useRealTimers();document.body.replaceChildren();vi.restoreAllMocks();delete (document as {elementFromPoint?:unknown}).elementFromPoint;});

describe("multi-block range planning",()=>{
 const value=()=>model(localFixture().core.view());
 it("maps a selection across sibling blocks to their contiguous range in the lowest common container",()=>{
  const m=(selection:RichSelection)=>sharedPresentationModel({format:"breditor/shared-rich-view",formatVersion:1,revision:"0",documentJson:JSON.stringify({schema:{name:"t",version:1},schemaFingerprint:"f",root:tree()}),selection,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:1,grid:null,tables:[]} as never,"original");
  expect(sharedSelectionBlocks(m(span("a","b")))).toEqual(["a","b"]);
  expect(sharedSelectionBlocks(m(span("b","a")))).toEqual(["a","b"]);
  expect(sharedSelectionBlocks(m(span("i1p","i3p")))).toEqual(["i1","i2","i3"]);
  expect(sharedSelectionBlocks(m(span("a","i2p")))).toEqual(["a","b","L"]);
  expect(sharedSelectionBlocks(m(span("q1","c")))).toEqual(["Q","c"]);
  expect(sharedSelectionBlocks(m(span("i3p","x1p")))).toEqual(["i3"]);
  expect(sharedSelectionBlocks(m(caret("i2p")))).toEqual(["i2"]);
  expect(richHandleBlocks(m(span("i1p","i3p")),"i2")).toEqual(["i1","i2","i3"]);
  expect(richHandleBlocks(m(span("i1p","i3p")),"x1")).toEqual(["i1","i2","i3"]);
  expect(richHandleBlocks(m(span("i1p","i3p")),"a")).toEqual(["a"]);
 });
 it("plans one ordered retained-ID move per block and keeps one-block results identical",()=>{
  const m=value();
  expect(resolveRichBlockRangeMove(m,["a","b"],{anchor:"Q",side:"after"})).toEqual({kind:"move",blocks:["a","b"],parent:null,before:"c",moves:[{block:"a",parent:null,before:"c"},{block:"b",parent:null,before:"c"}]});
  expect(resolveRichBlockRangeMove(m,["L","Q"],{anchor:"a",side:"before"})).toMatchObject({kind:"move",parent:null,before:"a"});
  expect(resolveRichBlockRangeMove(m,["a","b"],{anchor:"q1",side:"after"},"flow-v1")).toMatchObject({kind:"move",parent:"Q",before:null});
  expect(resolveRichBlockRangeMove(m,["a","b"],{anchor:"b",side:"after"})).toEqual({kind:"unchanged"});
  expect(resolveRichBlockRangeMove(m,["a","b"],{anchor:"L",side:"before"})).toEqual({kind:"unchanged"});
  expect(resolveRichBlockRangeMove(m,["i2","i3"],{anchor:"i1",side:"after"})).toEqual({kind:"unchanged"});
  expect(resolveRichBlockRangeStep(m,["i2","i3"],-1)).toMatchObject({kind:"move",parent:"L",before:"i1"});
  expect(resolveRichBlockRangeStep(m,["i2","i3"],1)).toEqual({kind:"rejected",reason:"boundary"});
 });
 it("refuses cyclic, cross-container, grammar, invalid and non-contiguous ranges",()=>{
  const m=value();
  expect(resolveRichBlockRangeMove(m,["L","Q"],{anchor:"q1",side:"before"})).toEqual({kind:"rejected",reason:"cyclic"});
  expect(resolveRichBlockRangeMove(m,["L","Q"],{anchor:"x1p",side:"before"},"flow-v1")).toEqual({kind:"rejected",reason:"cyclic"});
  expect(resolveRichBlockRangeMove(m,["a","b"],{anchor:"q1",side:"before"})).toEqual({kind:"rejected",reason:"cross_container"});
  expect(resolveRichBlockRangeMove(m,["i1","i2"],{anchor:"a",side:"after"},"flow-v1")).toEqual({kind:"rejected",reason:"grammar"});
  expect(resolveRichBlockRangeMove(m,["b","L"],{anchor:"q1",side:"after"},"flow-v1")).toMatchObject({kind:"move",parent:"Q"});
  expect(resolveRichBlockRangeMove(m,["a","L"],{anchor:"c",side:"after"})).toEqual({kind:"rejected",reason:"not_movable"});
  expect(resolveRichBlockRangeMove(m,["b","a"],{anchor:"c",side:"after"})).toEqual({kind:"rejected",reason:"not_movable"});
  expect(resolveRichBlockRangeMove(m,["a","missing"],{anchor:"c",side:"after"})).toEqual({kind:"rejected",reason:"unknown_block"});
  expect(resolveRichBlockRangeMove(m,["i1","i2","i3"],{anchor:"x1",side:"after"},"flow-v1")).toEqual({kind:"rejected",reason:"cyclic"});
  expect(resolveRichBlockRangeMove(m,["i1","i2","i3"],{anchor:"q1",side:"after"},"flow-v1")).toEqual({kind:"rejected",reason:"grammar"});
  // The whole list body would leave L empty.
  expect(resolveRichBlockRangeMove(m,["i3p","X","i3q"],{anchor:"q1",side:"after"},"flow-v1")).toEqual({kind:"rejected",reason:"empties_source"});
  // i3 would start with the nested list X.
  expect(resolveRichBlockRangeMove(m,["i3p"],{anchor:"i3q",side:"after"})).toEqual({kind:"rejected",reason:"item_lead"});
 });
 it("orders steps so every intermediate tree keeps an item's lead line",()=>{
  // i3 [i3p, X, i3q] -> [i3q, i3p, X]: moving i3p first would leave X leading i3, so the steps run in reverse.
  const m=value(),resolved=resolveRichBlockRangeMove(m,["i3p","X"],{anchor:"i3q",side:"after"});
  expect(resolved).toEqual({kind:"move",blocks:["i3p","X"],parent:"i3",before:null,moves:[{block:"X",parent:"i3",before:null},{block:"i3p",parent:"i3",before:"X"}]});
  const root=tree();for(const move of (resolved as {moves:{block:string;parent:string|null;before:string|null}[]}).moves)moveIn(root,move.block,move.parent,move.before);
  expect(childrenOf(root,"i3")).toEqual(["i3q","i3p","X"]);
 });
 it("refuses ranges above the native group ceiling",()=>{
  const many=Array.from({length:RICH_BLOCK_RANGE_MAX+1},(_,i)=>p(`p${i}`)),root=el("document","root",[...many,p("end")]);root.properties={"breditor/document-id":"room"};
  const m=model({format:"breditor/rich-view",formatVersion:1,revision:"1",documentJson:JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"t",version:1},schemaFingerprint:"f",root}),selection:null,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:1,grid:null,tables:[]} as RichView);
  expect(resolveRichBlockRangeMove(m,many.map(n=>String(n.properties["breditor/block-id"])),{anchor:"end",side:"after"})).toEqual({kind:"rejected",reason:"too_many"});
 });
 it("lists range destinations without descending into the range",()=>{
  const targets=richBlockRangeDropTargets(value(),["a","b"]).map(t=>t.before);
  expect(targets).toEqual(["Q","c",null]);
 });
});

describe("multi-block moves through the handle",()=>{
 it("local: a range drop is one guarded commandGroup of moveBlock steps and one Undo step",()=>{
  const onMove=vi.fn(),t=localFixture({onMove},{selection:span("a","b")});try{
   pe(t.element("b"),"pointermove",{pointerType:"mouse"});expect(t.drag.activeBlocks()).toEqual(["a","b"]);
   expect(t.drag.handle.getAttribute("aria-label")).toBe("Move 2 blocks");
   const target=t.element("c");rect(target,100);pointAt(target);
   pe(t.drag.handle,"pointerdown",{pointerType:"mouse"});expect(t.drag.layer.textContent).toContain("Dragging 2 blocks.");
   pe(window,"pointermove",{y:115,pointerType:"mouse"});pe(window,"pointerup",{y:115,pointerType:"mouse"});
   expect(t.commands).toEqual([{kind:"commandGroup",data:{commands:[{kind:"moveBlock",data:{block:"a",parent:null,before:null}},{kind:"moveBlock",data:{block:"b",parent:null,before:null}}]}}]);
   expect(t.top()).toEqual(["L","Q","c","a","b"]);expect(t.undo).toHaveLength(1);
   expect(onMove).toHaveBeenCalledWith({block:"a",blocks:["a","b"],parent:null,before:null,source:"pointer"});
   expect(t.drag.layer.textContent).toContain("2 blocks moved.");
   key(t.dom.surface,"z",{ctrlKey:true});expect(t.top()).toEqual(["a","b","L","Q","c"]);expect(t.undo).toHaveLength(0);
  }finally{t.dispose();}
 });
 it("local: Alt+Shift+Arrow and keyboard pick-up move the selected range as one group",()=>{
  const t=localFixture({},{selection:span("i1p","i2p")});try{
   key(t.dom.surface,"ArrowDown",{altKey:true,shiftKey:true});
   expect(t.commands).toEqual([{kind:"commandGroup",data:{commands:[{kind:"moveBlock",data:{block:"i1",parent:"L",before:null}},{kind:"moveBlock",data:{block:"i2",parent:"L",before:null}}]}}]);
   expect(childrenOf(t.root(),"L")).toEqual(["i3","i1","i2"]);
   pe(t.element("i1p"),"pointermove",{pointerType:"mouse"});t.drag.handle.focus();
   key(t.drag.handle,"Enter");expect(t.drag.layer.textContent).toContain("Picked up 2 blocks. 1 positions available.");
   key(t.drag.handle,"ArrowUp");key(t.drag.handle,"Enter");
   expect(t.commands).toHaveLength(2);expect(childrenOf(t.root(),"L")).toEqual(["i1","i2","i3"]);expect(t.undo).toHaveLength(2);
  }finally{t.dispose();}
 });
 it("local: refuses cross-container ranges and carries one block when the owner cannot group",()=>{
  const onReject=vi.fn(),t=localFixture({onReject},{selection:span("a","b")});try{
   expect(t.drag.moveBlocks(["a","b"],{anchor:"q1",side:"before"})).toBe(false);
   expect(t.drag.moveBlocks(["L","Q"],{anchor:"q1",side:"before"})).toBe(false);
   expect(onReject.mock.calls.map(c=>c[0])).toEqual([{block:"a",blocks:["a","b"],reason:"cross_container"},{block:"L",blocks:["L","Q"],reason:"cyclic"}]);
   expect(t.commands).toEqual([]);
  }finally{t.dispose();}
  const single=localFixture({},{selection:span("a","b"),group:false});try{
   pe(single.element("a"),"pointermove",{pointerType:"mouse"});expect(single.drag.activeBlocks()).toEqual(["a"]);
   expect(single.drag.moveBlocks(["a","b"],{anchor:"c",side:"after"})).toBe(false);
   key(single.dom.surface,"ArrowDown",{altKey:true,shiftKey:true});
   expect(single.commands).toEqual([{kind:"moveBlock",data:{block:"b",parent:null,before:"Q"}}]);
  }finally{single.dispose();}
 });
 it("shared: a range drop is one guarded move_block batch and one Undo step",()=>{
  const t=sharedFixture({},{selection:span("i1p","i2p")});try{
   pe(t.element("i2p"),"pointermove",{pointerType:"mouse"});expect(t.drag.activeBlocks()).toEqual(["i1","i2"]);
   const target=t.element("i3");rect(target,100,60);pointAt(t.element("i3p"));rect(t.element("i3p"),100);
   pe(t.drag.handle,"pointerdown",{pointerType:"mouse"});pe(window,"pointermove",{y:150,pointerType:"mouse"});pe(window,"pointerup",{y:150,pointerType:"mouse"});
   expect(t.dispatched).toEqual([{commands:[{kind:"move_block",data:{block:"i1",parent:"L",before:null}},{kind:"move_block",data:{block:"i2",parent:"L",before:null}}]}]);
   expect(childrenOf(t.root(),"L")).toEqual(["i3","i1","i2"]);expect(t.raw.dispatch).toHaveBeenCalledTimes(1);
   key(t.dom.surface,"z",{ctrlKey:true});expect(t.raw.undo_observed).toHaveBeenCalledTimes(1);expect(childrenOf(t.root(),"L")).toEqual(["i1","i2","i3"]);
  }finally{t.dispose();}
 });
 it("shared: the planner lowers a range to the same ordered batch",()=>{
  const t=sharedFixture({},{selection:span("a","b")});try{
   const m=sharedPresentationModel(JSON.parse(t.raw.observe().view_json()) as never,"original");
   expect(resolveSharedBlockRangeMove(m,["a","b"],{anchor:"c",side:"after"})).toEqual({kind:"move",blocks:["a","b"],parent:null,before:null,commands:[{kind:"move_block",data:{block:"a",parent:null,before:null}},{kind:"move_block",data:{block:"b",parent:null,before:null}}]});
   expect(t.drag.stepBlocks(["a","b"],1)).toBe(true);
   expect(t.dispatched.at(-1)).toEqual({commands:[{kind:"move_block",data:{block:"a",parent:null,before:"Q"}},{kind:"move_block",data:{block:"b",parent:null,before:"Q"}}]});
   expect(t.top()).toEqual(["L","a","b","Q","c"]);
  }finally{t.dispose();}
 });
});

describe("touch and pen block drag",()=>{
 /** Show the handle on `block` with a passive touch tap on its text, then long-press the handle. */
 function longPress(t:{element:(b:string)=>HTMLElement;drag:{handle:HTMLButtonElement}},block:string,pointerType="touch"){
  const press=pe(t.element(block),"pointerdown",{pointerType,id:9});pe(t.element(block),"pointerup",{pointerType,id:9});
  t.element(block).dispatchEvent(new MouseEvent("click",{bubbles:true}));
  expect(press.defaultPrevented).toBe(false);
  pe(t.drag.handle,"pointerdown",{pointerType,x:10,y:10});
 }
 it("shows a hidden handle only after the tap's click, so iOS still focuses on the first tap",()=>{
  const t=localFixture({},{selection:null});try{
   expect(t.drag.handle.hidden).toBe(true);
   pe(t.element("b"),"pointerdown",{pointerType:"touch",id:9});expect(t.drag.handle.hidden).toBe(true);
   pe(t.element("b"),"pointerup",{pointerType:"touch",id:9});expect(t.drag.handle.hidden).toBe(true);
   t.element("b").dispatchEvent(new MouseEvent("click",{bubbles:true}));expect(t.drag.handle.hidden).toBe(false);
   // A press that turns into a scroll never shows it.
   const fresh=localFixture({},{selection:null});try{
    pe(fresh.element("c"),"pointerdown",{pointerType:"touch",id:3});pe(fresh.element("c"),"pointercancel",{pointerType:"touch",id:3});
    fresh.element("c").dispatchEvent(new MouseEvent("click",{bubbles:true}));expect(fresh.drag.handle.hidden).toBe(true);
   }finally{fresh.dispose();}
  }finally{t.dispose();}
 });
 it("starts only after a long press on the handle and sends the same single move",()=>{
  const onMove=vi.fn(),t=localFixture({onMove});try{
   capture(t.drag.handle);longPress(t,"b");
   expect(t.drag.layer.dataset["pointer"]).toBe("touch");expect(t.drag.layer.hasAttribute("data-dragging")).toBe(false);
   pe(window,"pointermove",{x:14,y:13});vi.advanceTimersByTime(399);expect(t.drag.layer.hasAttribute("data-dragging")).toBe(false);
   vi.advanceTimersByTime(1);expect(t.drag.layer.hasAttribute("data-dragging")).toBe(true);expect(t.drag.handle.setPointerCapture).toHaveBeenCalledWith(1);
   const target=t.element("c");rect(target,100);pointAt(target);
   pe(window,"pointermove",{y:115});expect(t.drag.indicator.dataset["state"]).toBe("valid");
   pe(window,"pointerup",{y:115});
   expect(t.commands).toEqual([{kind:"moveBlock",data:{block:"b",parent:null,before:null}}]);expect(t.undo).toHaveLength(1);
   expect(onMove).toHaveBeenCalledWith({block:"b",parent:null,before:null,source:"pointer",pointerType:"touch"});
   expect(t.drag.handle.releasePointerCapture).toHaveBeenCalledWith(1);
   key(t.dom.surface,"z",{ctrlKey:true});expect(t.top()).toEqual(["a","b","L","Q","c"]);
  }finally{t.dispose();}
 });
 it("treats a short tap or a swipe before the threshold as no drag",()=>{
  const t=localFixture();try{
   const target=t.element("c");rect(target,100);pointAt(target);
   longPress(t,"b");vi.advanceTimersByTime(200);pe(window,"pointerup",{y:115});vi.advanceTimersByTime(1000);
   expect(t.drag.layer.hasAttribute("data-dragging")).toBe(false);
   pe(t.drag.handle,"pointerdown",{x:10,y:10});pe(window,"pointermove",{x:10,y:40});vi.advanceTimersByTime(1000);
   expect(t.drag.layer.hasAttribute("data-dragging")).toBe(false);pe(window,"pointerup",{y:115});
   expect(t.commands).toEqual([]);
  }finally{t.dispose();}
 });
 it("uses a long press for pen too and honours longPressMs",()=>{
  const t=localFixture({longPressMs:150});try{
   longPress(t,"b","pen");vi.advanceTimersByTime(150);expect(t.drag.layer.hasAttribute("data-dragging")).toBe(true);
   pe(window,"pointercancel",{pointerType:"pen"});expect(t.drag.layer.hasAttribute("data-dragging")).toBe(false);
  }finally{t.dispose();}
  expect(()=>localFixture({longPressMs:-1})).toThrow(TypeError);
 });
 it("cancels cleanly on pointercancel, lost capture, a foreign scroll and orientation change",()=>{
  const t=localFixture();try{
   const target=t.element("c");rect(target,100);pointAt(target);capture(t.drag.handle);
   const cancels:[string,()=>void][]=[
    ["pointercancel",()=>pe(window,"pointercancel")],
    ["lostpointercapture",()=>pe(t.drag.handle,"lostpointercapture")],
    ["scroll",()=>window.dispatchEvent(new Event("scroll"))],
    ["orientationchange",()=>window.dispatchEvent(new Event("orientationchange"))],
   ];
   for(const [,cancel] of cancels){
    longPress(t,"b");vi.advanceTimersByTime(400);pe(window,"pointermove",{y:115});expect(t.drag.indicator.hidden).toBe(false);
    cancel();expect(t.drag.layer.hasAttribute("data-dragging")).toBe(false);expect(t.drag.indicator.hidden).toBe(true);
    expect(t.drag.layer.textContent).toContain("Move cancelled.");
    pe(window,"pointerup",{y:115});
   }
   // A scroll during the long press abandons it before any drag starts.
   longPress(t,"b");window.dispatchEvent(new Event("scroll"));vi.advanceTimersByTime(1000);expect(t.drag.layer.hasAttribute("data-dragging")).toBe(false);
   expect(t.commands).toEqual([]);
  }finally{t.dispose();}
 });
 it("cancels when the editor becomes read-only mid-drag",()=>{
  const onReject=vi.fn(),t=localFixture({onReject});try{
   const target=t.element("c");rect(target,100);pointAt(target);
   longPress(t,"b");vi.advanceTimersByTime(400);pe(window,"pointermove",{y:115});
   t.dom.setReadOnly(true);
   expect(t.drag.layer.hasAttribute("data-dragging")).toBe(false);expect(t.drag.layer.textContent).toContain("read-only");
   pe(window,"pointerup",{y:115});expect(t.commands).toEqual([]);expect(t.drag.handle.hidden).toBe(true);
  }finally{t.dispose();}
 });
 it("auto-scrolls the editor's scroll container near its edge without cancelling",()=>{
  const t=localFixture();try{
   const scroller=document.createElement("div");scroller.style.overflowY="auto";document.body.append(scroller);scroller.append(t.host);
   let top=0;Object.defineProperty(scroller,"scrollTop",{get:()=>top,set:(v:number)=>{top=Math.max(0,Math.min(800,v));},configurable:true});
   Object.defineProperty(scroller,"scrollHeight",{value:1000});Object.defineProperty(scroller,"clientHeight",{value:200});
   scroller.getBoundingClientRect=()=>({top:0,bottom:200,left:0,right:500,width:500,height:200,x:0,y:0,toJSON(){return this;}}) as DOMRect;
   const target=t.element("c");rect(target,170);pointAt(target);
   longPress(t,"a");vi.advanceTimersByTime(400);pe(window,"pointermove",{y:195});
   vi.advanceTimersByTime(100);expect(top).toBeGreaterThan(0);
   scroller.dispatchEvent(new Event("scroll"));expect(t.drag.layer.hasAttribute("data-dragging")).toBe(true);
   pe(window,"pointerup",{y:195});
   expect(t.commands).toEqual([{kind:"moveBlock",data:{block:"a",parent:null,before:null}}]);
   const stopped=top;vi.advanceTimersByTime(200);expect(top).toBe(stopped);
  }finally{t.dispose();}
 });
 it("never starts an HTML5 drag and uses a 44 px touch target",()=>{
  const t=localFixture();try{
   longPress(t,"b");expect(t.drag.handle.draggable).toBe(false);
   const start=new Event("dragstart",{bubbles:true,cancelable:true});t.drag.handle.dispatchEvent(start);expect(start.defaultPrevented).toBe(true);
   const menu=new Event("contextmenu",{bubbles:true,cancelable:true});t.drag.handle.dispatchEvent(menu);expect(menu.defaultPrevented).toBe(true);
   expect(t.drag.layer.querySelector("style")!.textContent).toContain(".breditor-block-drag[data-pointer=touch] .breditor-block-drag-handle{width:44px;height:44px");
   rect(t.element("b"),50);t.drag.handle.blur();window.dispatchEvent(new Event("resize"));
   expect(t.drag.handle.style.left).toBe("0px");
   pe(t.dom.surface,"pointermove",{pointerType:"mouse"});expect(t.drag.layer.dataset["pointer"]).toBeUndefined();
  }finally{t.dispose();}
 });
 it("keeps the long press from Chrome on Android: the handle consumes the touch, and a menu or selection is refused while it lasts",()=>{
  const t=localFixture();try{
   capture(t.drag.handle);
   const touch=new Event("touchstart",{bubbles:true,cancelable:true});t.drag.handle.dispatchEvent(touch);expect(touch.defaultPrevented).toBe(true);
   const fired=(target:EventTarget,type:string)=>{const event=new Event(type,{bubbles:true,cancelable:true});target.dispatchEvent(event);return event.defaultPrevented;};
   // Text taps elsewhere keep the browser's behaviour.
   expect(fired(t.element("c"),"touchstart")).toBe(false);expect(fired(t.element("c"),"contextmenu")).toBe(false);
   longPress(t,"b");
   expect(fired(t.element("c"),"contextmenu")).toBe(true);expect(fired(t.element("c"),"selectstart")).toBe(true);
   vi.advanceTimersByTime(400);expect(t.drag.layer.hasAttribute("data-dragging")).toBe(true);
   expect(fired(t.dom.surface,"contextmenu")).toBe(true);expect(fired(t.dom.surface,"selectstart")).toBe(true);
   pe(window,"pointerup",{y:10});expect(t.drag.layer.hasAttribute("data-dragging")).toBe(false);
   expect(fired(t.dom.surface,"contextmenu")).toBe(false);expect(fired(t.dom.surface,"selectstart")).toBe(false);
  }finally{t.dispose();}
 });
 it("drops at the block beside the finger in the gutter or the margin between blocks, and not once it leaves the editor's side",()=>{
  const t=localFixture();try{
   capture(t.drag.handle);
   const target=t.element("c");rect(target,100);
   t.dom.surface.getBoundingClientRect=()=>({top:0,bottom:400,left:40,right:440,width:400,height:400,x:40,y:0,toJSON(){return this;}}) as DOMRect;
   // The gutter holds no block; across the surface at the same height there is "c".
   // Below y 120 is the margin under "c", where only the surface is hit.
   (document as {elementFromPoint?:unknown}).elementFromPoint=(x:number,y:number)=>x>=100&&x<=440?(y<120?target:t.dom.surface):x>=40&&x<100?t.dom.surface:document.body;
   longPress(t,"b");vi.advanceTimersByTime(400);
   pe(window,"pointermove",{x:600,y:115});expect(t.drag.indicator.hidden).toBe(true);
   pe(window,"pointermove",{x:4,y:115});expect(t.drag.indicator.dataset["state"]).toBe("valid");
   pe(window,"pointermove",{x:20,y:200});expect(t.drag.indicator.hidden).toBe(true);
   pe(window,"pointermove",{x:20,y:126});expect(t.drag.indicator.dataset["state"]).toBe("valid");
   pe(window,"pointerup",{x:20,y:126});
   expect(t.commands).toEqual([{kind:"moveBlock",data:{block:"b",parent:null,before:null}}]);
   // Released past the side, the drag cancels.
   longPress(t,"a");vi.advanceTimersByTime(400);pe(window,"pointermove",{x:600,y:115});pe(window,"pointerup",{x:600,y:115});
   expect(t.commands).toHaveLength(1);
  }finally{t.dispose();}
 });
 it("keeps the handle on its block while the iOS keyboard pans the visual viewport (WebKit only)",()=>{
  const viewport=Object.assign(new EventTarget(),{offsetTop:0,offsetLeft:0,width:400,height:700});
  const saved={css:Object.getOwnPropertyDescriptor(window,"CSS"),viewport:Object.getOwnPropertyDescriptor(window,"visualViewport")};
  const restore=()=>{for(const [name,descriptor] of [["CSS",saved.css],["visualViewport",saved.viewport]] as const){if(descriptor)Object.defineProperty(window,name,descriptor);else delete (window as unknown as Record<string,unknown>)[name];}};
  const show=(webKit:boolean)=>{
   Object.defineProperty(window,"CSS",{value:{supports:(property:string)=>webKit&&property==="-webkit-backdrop-filter"},configurable:true});
   Object.defineProperty(window,"visualViewport",{value:viewport,configurable:true});
   viewport.offsetTop=0;viewport.offsetLeft=0;
   const t=localFixture({},{selection:null});rect(t.element("b"),300);
   pe(t.element("b"),"pointerdown",{pointerType:"touch",id:9});pe(t.element("b"),"pointerup",{pointerType:"touch",id:9});
   t.element("b").dispatchEvent(new MouseEvent("click",{bubbles:true}));
   expect(t.drag.handle.style.top).toBe("300px");expect(t.drag.handle.style.left).toBe("0px");
   // The keyboard pans the visual viewport with no window scroll or resize; the client rect stays put.
   viewport.offsetTop=250;viewport.offsetLeft=6;viewport.dispatchEvent(new Event("scroll"));
   return t;
  };
  try{
   const webKit=show(true);try{expect(webKit.drag.handle.style.top).toBe("550px");expect(webKit.drag.handle.style.left).toBe("6px");}finally{webKit.dispose();}
   const other=show(false);try{expect(other.drag.handle.style.top).toBe("300px");expect(other.drag.handle.style.left).toBe("0px");}finally{other.dispose();}
  }finally{restore();}
 });
 /** Tap a block's text with touch so the handle shows beside it. */
 function tap(t:{element:(b:string)=>HTMLElement},block:string){
  pe(t.element(block),"pointerdown",{pointerType:"touch",id:9});pe(t.element(block),"pointerup",{pointerType:"touch",id:9});
  t.element(block).dispatchEvent(new MouseEvent("click",{bubbles:true}));
 }
 it("slides the handle below a sticky toolbar covering its block's top, and hides it while the block is covered",()=>{
  const t=localFixture({},{selection:null});try{
   const toolbar=document.createElement("div");toolbar.style.position="sticky";document.body.prepend(toolbar);
   let coverBottom=0;toolbar.getBoundingClientRect=()=>({top:0,bottom:coverBottom,left:0,right:480,width:480,height:coverBottom,x:0,y:0,toJSON(){return this;}}) as DOMRect;
   (document as {elementFromPoint?:unknown}).elementFromPoint=(_x:number,y:number)=>y<coverBottom?toolbar:t.element("b");
   rect(t.element("b"),100,40);tap(t,"b");
   expect(t.drag.handle.hidden).toBe(false);expect(t.drag.handle.style.top).toBe("100px");
   // Scrolled so the toolbar covers the block's first line: the handle moves to the first visible line.
   coverBottom=120;window.dispatchEvent(new Event("scroll"));
   expect(t.drag.handle.hidden).toBe(false);expect(t.drag.handle.style.top).toBe("120px");
   // Covered down to less than half a handle: hidden, but still on the block, and back once uncovered.
   coverBottom=125;window.dispatchEvent(new Event("scroll"));
   expect(t.drag.handle.hidden).toBe(true);expect(t.drag.activeBlock()).toBe("b");
   coverBottom=0;window.dispatchEvent(new Event("scroll"));
   expect(t.drag.handle.hidden).toBe(false);expect(t.drag.handle.style.top).toBe("100px");
  }finally{t.dispose();}
 });
 it("places the handle again once the layout settles after a change, so it does not stay beside an old position",()=>{
  const t=localFixture({},{selection:null});try{
   rect(t.element("b"),300);tap(t,"b");expect(t.drag.handle.style.top).toBe("300px");
   // The keyboard opens (a viewport change) and the browser moves the block a moment later with no further event.
   window.dispatchEvent(new Event("resize"));rect(t.element("b"),180);
   expect(t.drag.handle.style.top).toBe("300px");
   vi.advanceTimersByTime(250);expect(t.drag.handle.style.top).toBe("180px");
  }finally{t.dispose();}
 });
 it("keeps the handle on its block while a finger starts a scroll in the editor's padding",()=>{
  const t=localFixture({},{selection:null});try{
   rect(t.element("b"),120);tap(t,"b");expect(t.drag.activeBlock()).toBe("b");
   // A touch scroll that starts beside the text moves over the surface itself, with no block under it.
   pe(t.dom.surface,"pointerdown",{pointerType:"touch",id:4});pe(t.dom.surface,"pointermove",{pointerType:"touch",id:4,y:40});
   expect(t.drag.activeBlock()).toBe("b");expect(t.drag.handle.hidden).toBe(false);
   pe(t.dom.surface,"pointermove",{pointerType:"pen",id:5,y:40});expect(t.drag.activeBlock()).toBe("b");
   // A mouse still hovers the handle off the editor.
   pe(t.dom.surface,"pointermove",{pointerType:"mouse",id:1,y:40});expect(t.drag.activeBlock()).toBe(null);
  }finally{t.dispose();}
 });
 it("puts the handle beside the tapped block on the first tap, even when focus arrives with an older selection",()=>{
  const t=localFixture({},{selection:null});try{
   rect(t.element("c"),200);
   pe(t.element("c"),"pointerdown",{pointerType:"touch",id:9});pe(t.element("c"),"pointerup",{pointerType:"touch",id:9});
   // The editor publishes its default caret in the first block before the focus event of the tap.
   t.dom.execute({kind:"setSelection",selection:caret("a")} as never,false);
   t.element("c").dispatchEvent(new FocusEvent("focusin",{bubbles:true}));
   expect(t.drag.activeBlock()).toBe("c");
   t.element("c").dispatchEvent(new MouseEvent("click",{bubbles:true}));
   expect(t.drag.activeBlock()).toBe("c");expect(t.drag.handle.hidden).toBe(false);expect(t.drag.handle.style.top).toBe("200px");
  }finally{t.dispose();}
 });
 it("shared: a touch range drag is one guarded batch and touch never moves text",()=>{
  const t=sharedFixture({},{selection:span("a","b")});try{
   const target=t.element("c");rect(target,100);pointAt(target);
   longPress(t,"b");vi.advanceTimersByTime(400);expect(t.drag.layer.textContent).toContain("Dragging 2 blocks.");
   pe(window,"pointermove",{y:115});pe(window,"pointerup",{y:115});
   expect(t.dispatched).toEqual([{commands:[{kind:"move_block",data:{block:"a",parent:null,before:null}},{kind:"move_block",data:{block:"b",parent:null,before:null}}]}]);
   expect(t.top()).toEqual(["L","Q","c","a","b"]);
   key(t.dom.surface,"z",{ctrlKey:true});expect(t.top()).toEqual(["a","b","L","Q","c"]);expect(t.raw.undo_observed).toHaveBeenCalledTimes(1);
  }finally{t.dispose();}
 });
});
