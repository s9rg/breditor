import {afterEach,describe,expect,it,vi} from "vitest";
import {RichDomEditor} from "../../breditor-experimental-rich-content/src/controller.js";
import {isRichMultiBlockTextDrop,resolveRichTextDrop} from "../../breditor-experimental-rich-content/src/text_drag.js";
import {model} from "../../breditor-experimental-rich-content/src/model.js";
import type {RichCoreEditor,RichView,RichSelection,RichCommand} from "../../breditor-experimental-rich-content/src/core.js";
import {mountSharedEditor} from "../../breditor-collaboration/src/controller.js";
import {SharedRichEditor} from "../../breditor-collaboration/src/core.js";
import type {SharedRustOwner} from "../../breditor-collaboration/src/types.js";

// Multi-block inline drag-and-drop: planner and owner routing. Native state is stubbed; the real
// admission is covered by crates/breditor-wasm/tests/rich_drop_general_text.rs and
// crates/breditor-collaboration/tests/shared_general_text_drop_contracts.rs.
type Run={kind:"text";text:string;formats:{type:string;properties:Record<string,unknown>}[]};
type N={kind:"element";type:string;entityId:null;properties:Record<string,unknown>;children:(N|Run)[]};
const el=(type:string,block:string,children:N["children"]):N=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":block},children});
const t=(text:string):Run=>({kind:"text",text,formats:[]});
/** a "abc", b "def", c "ghi", list L [item I [ip "ip", nested "n"]], code k "code", image [caption cap "cap"]. */
function tree():N{
 const root=el("document","root",[el("paragraph","a",[t("abc")]),el("paragraph","b",[t("def")]),el("heading","c",[t("ghi")]),
  el("bullet-list","L",[el("list-item","I",[el("paragraph","ip",[t("ip")]),el("paragraph","n",[t("n")])]),el("list-item","J",[el("paragraph","jp",[t("jp")])])]),
  el("code-block","k",[t("code")]),el("image","img",[el("paragraph","cap",[t("cap")])])]);
 root.properties={"breditor/document-id":"room"};return root;
}
const point=(block:string,offset:number)=>({block,offset:String(offset),affinity:"after" as const});
const span=(from:[string,number],to:[string,number]):Extract<RichSelection,{kind:"text"}>=>({kind:"text",anchor:point(...from),focus:point(...to)});
const view=(root:N,revision:number,selection:RichSelection|null):RichView=>({format:"breditor/rich-view",formatVersion:1,revision:String(revision),documentJson:JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"test/text-drag",version:1},schemaFingerprint:"fixture",root}),selection,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:100,grid:null,tables:[]} as RichView);

describe("multi-block drop planning",()=>{
 const m=model(view(tree(),1,null));
 const resolve=(source:Extract<RichSelection,{kind:"text"}>,target:ReturnType<typeof point>,effect:"move"|"copy"="move")=>resolveRichTextDrop(m,source,target,effect);
 it("drops before or after the source in reading order, keeping the source direction",()=>{
  expect(resolve(span(["a",1],["b",2]),point("c",1))).toEqual({kind:"drop",drop:{source:span(["a",1],["b",2]),target:point("c",1),effect:"move"}});
  expect(resolve(span(["c",1],["b",2]),point("a",0))).toEqual({kind:"drop",drop:{source:span(["c",1],["b",2]),target:point("a",0),effect:"move"}});
  // The source's own first and last blocks, outside the range.
  expect(resolve(span(["a",1],["b",2]),point("a",0))).toMatchObject({kind:"drop"});
  expect(resolve(span(["a",1],["b",2]),point("b",3))).toMatchObject({kind:"drop"});
  expect(isRichMultiBlockTextDrop({source:span(["a",1],["b",2]),target:point("c",1),effect:"move"})).toBe(true);
  expect(isRichMultiBlockTextDrop({source:span(["a",1],["a",2]),target:point("c",1),effect:"move"})).toBe(false);
 });
 it("refuses targets inside the range and treats a move to its own edges as unchanged",()=>{
  for(const target of [point("a",2),point("b",0),point("b",1),point("c",0)])expect(resolve(span(["a",1],["c",1]),target)).toEqual({kind:"rejected",reason:"inside_source"});
  expect(resolve(span(["c",1],["a",1]),point("b",1),"copy")).toEqual({kind:"rejected",reason:"inside_source"});
  expect(resolve(span(["a",1],["c",1]),point("a",1))).toEqual({kind:"unchanged"});
  expect(resolve(span(["c",1],["a",1]),point("c",1))).toEqual({kind:"unchanged"});
  expect(resolve(span(["a",1],["c",1]),point("a",1),"copy")).toMatchObject({kind:"drop"});
 });
 it("moves only joined ranges, copies any, and needs a splittable target",()=>{
  // Sibling list heads join; a paragraph into a list item, or a nested block, does not.
  expect(resolve(span(["ip",1],["jp",1]),point("a",0))).toMatchObject({kind:"drop"});
  expect(resolve(span(["c",1],["ip",1]),point("a",0))).toEqual({kind:"rejected",reason:"source"});
  expect(resolve(span(["n",0],["jp",1]),point("a",0))).toEqual({kind:"rejected",reason:"source"});
  expect(resolve(span(["c",1],["ip",1]),point("a",0),"copy")).toMatchObject({kind:"drop"});
  // Owners with cross-container moves (drop version 2) move those ranges too; Rust stays the authority.
  const wide=(source:Extract<RichSelection,{kind:"text"}>,target:ReturnType<typeof point>)=>resolveRichTextDrop(m,source,target,"move",{crossContainerMoves:true});
  expect(wide(span(["c",1],["ip",1]),point("a",0))).toEqual({kind:"drop",drop:{source:span(["c",1],["ip",1]),target:point("a",0),effect:"move"}});
  expect(wide(span(["n",0],["jp",1]),point("a",0))).toMatchObject({kind:"drop"});
  // The other rules still hold.
  expect(wide(span(["c",1],["ip",1]),point("c",2))).toEqual({kind:"rejected",reason:"inside_source"});
  expect(wide(span(["c",1],["ip",1]),point("k",1))).toEqual({kind:"rejected",reason:"incompatible"});
  // Several blocks cannot land in a code block or a caption.
  expect(resolve(span(["a",1],["b",1]),point("k",1))).toEqual({kind:"rejected",reason:"incompatible"});
  expect(resolve(span(["a",1],["b",1]),point("cap",1))).toEqual({kind:"rejected",reason:"incompatible"});
  expect(resolve(span(["a",1],["b",1]),point("img",0))).toEqual({kind:"rejected",reason:"not_editable"});
 });
});

class Transfer {
 #data=new Map<string,string>();files:File[]=[];effectAllowed="uninitialized";dropEffect="none";
 get types():string[]{return [...this.#data.keys()];}
 setData(type:string,value:string):void{this.#data.set(type,value);}
 clearData():void{this.#data.clear();}
 getData(type:string):string{return this.#data.get(type)??"";}
}
function drag(target:EventTarget,type:string,data:Transfer,x=0):Event{
 const event=new Event(type,{bubbles:true,cancelable:true});
 for(const [key,value] of Object.entries({dataTransfer:data,clientX:x,clientY:5,altKey:false,ctrlKey:false,relatedTarget:null}))Object.defineProperty(event,key,{value});
 target.dispatchEvent(event);return event;
}
function caretAt(surface:HTMLElement,positions:readonly (readonly [string,number])[]):void{
 (document as {caretPositionFromPoint?:unknown}).caretPositionFromPoint=(x:number)=>{
  const [block,offset]=positions[x]!,element=[...surface.querySelectorAll<HTMLElement>("[data-rich-text]")].find(e=>e.dataset["richText"]===block)!;
  let remaining=offset;const walker=document.createTreeWalker(element,4);for(let node=walker.nextNode();node;node=walker.nextNode()){const length=node.textContent!.length;if(remaining<=length)return {offsetNode:node,offset:remaining};remaining-=length;}
  return {offsetNode:element,offset:0};
 };
}
afterEach(()=>{document.body.replaceChildren();vi.restoreAllMocks();delete (document as {caretPositionFromPoint?:unknown}).caretPositionFromPoint;});

describe("multi-block drags in the editors",()=>{
 it("local: one guarded dropGeneralText with fresh allocations at the planned revision",()=>{
  let revision=1;const root=tree(),commands:{command:RichCommand;expected:string|undefined}[]=[],selection=span(["a",1],["b",2]);
  const core={view:()=>view(root,revision,selection),supportsReadOnly:()=>true,closeTypingGroup:vi.fn(()=>false),
   clipboard:vi.fn(()=>({format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:"flow",structuredJson:'{"kind":"flow"}',plainText:"bc\nde"})),
   execute:vi.fn((command:RichCommand,expected?:string)=>{commands.push({command,expected});revision++;return "content";}),dispose:vi.fn()} as unknown as RichCoreEditor;
  const host=document.createElement("div");document.body.append(host);
  const errors:unknown[]=[];const dom=new RichDomEditor(host,{core,toolbar:[],onError:e=>errors.push(e)});
  try{
   caretAt(dom.surface,[["c",1],["b",0]]);const data=new Transfer();
   drag(dom.surface,"dragstart",data);expect(data.getData("text/plain")).toBe("bc\nde");
   drag(dom.surface,"dragover",data,1);expect(host.querySelector<HTMLElement>(".breditor-text-drop-cursor")!.dataset["dropRejected"]).toBe("inside_source");
   drag(dom.surface,"drop",data,1);expect(commands).toEqual([]);
   drag(dom.surface,"dragstart",data);drag(dom.surface,"dragover",data,0);expect(data.dropEffect).toBe("move");
   drag(dom.surface,"drop",data,0);
   expect(commands).toHaveLength(1);
   const [{command,expected}]=commands as [{command:Extract<RichCommand,{kind:"dropGeneralText"}>;expected:string}];
   expect(expected).toBe("1");
   expect(command).toMatchObject({kind:"dropGeneralText",data:{source:selection,target:point("c",1),effect:"move",allocation:{replica:"1",lamport:"1"}}});
   expect(command.data.right).not.toBe(command.data.allocation.prefix);
   expect(errors).toEqual([]);
  }finally{dom.dispose();}
 });
 it("local: a cross-container move is offered only when the owner reports drop version 2",()=>{
  for(const version of [undefined,"1","2"]){
   let revision=1;const root=tree(),commands:RichCommand[]=[],selection=span(["c",1],["ip",1]);
   const core={view:()=>view(root,revision,selection),supportsReadOnly:()=>true,closeTypingGroup:vi.fn(()=>false),
    ...(version?{generalTextDropVersion:()=>version}:{}),
    clipboard:vi.fn(()=>({format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:"flow",structuredJson:'{"kind":"flow"}',plainText:"i\nip"})),
    execute:vi.fn((command:RichCommand)=>{commands.push(command);revision++;return "content";}),dispose:vi.fn()} as unknown as RichCoreEditor;
   const host=document.createElement("div");document.body.append(host);
   const dom=new RichDomEditor(host,{core,toolbar:[],onError:()=>{}});
   try{
    caretAt(dom.surface,[["a",0]]);const data=new Transfer();
    drag(dom.surface,"dragstart",data);drag(dom.surface,"dragover",data,0);
    const cursor=host.querySelector<HTMLElement>(".breditor-text-drop-cursor")!;
    expect(cursor.dataset["dropRejected"]).toBe(version==="2"?undefined:"source");
    drag(dom.surface,"drop",data,0);
    expect(commands.map(command=>command.kind)).toEqual(version==="2"?["dropGeneralText"]:[]);
   }finally{dom.dispose();}
  }
 });
 it("shared: one guarded drop_general_text call, never a replace_text_range batch",()=>{
  let revision=0;const selection=span(["a",1],["b",2]),calls:{input:Record<string,unknown>;observed:string}[]=[];
  const sharedView=()=>({...view(tree(),revision,selection),format:"breditor/shared-rich-view"});
  const raw={descriptor_json:()=>JSON.stringify({format:"breditor/shared-rich-owner",abiVersion:1,modelVersion:11,journalVersion:12}),observe:()=>{const frozen=JSON.stringify(sharedView());return {view_json:()=>frozen,free:()=>{}};},free:vi.fn(),
   dispatch:vi.fn(()=>true),undo_observed:vi.fn(()=>false),redo_observed:vi.fn(()=>false),set_selection:vi.fn(()=>true),
   set_pending_formats:vi.fn(),insert_plain_text:vi.fn(),navigate_grid:vi.fn(()=>JSON.stringify({kind:"unchanged"})),receive_frame:vi.fn(),
   copy_clipboard:vi.fn(()=>JSON.stringify({richJson:'{"kind":"flow"}',plainText:"bc\nde"})),
   general_text_drop_version:()=>"1",
   drop_general_text:vi.fn((_o:unknown,input:string)=>{calls.push({input:JSON.parse(input) as Record<string,unknown>,observed:String(revision)});revision++;return true;})};
  const core=new SharedRichEditor(raw as unknown as SharedRustOwner),host=document.createElement("div");document.body.append(host);
  const errors:unknown[]=[];const dom=mountSharedEditor(host,{core,coreOwnership:"borrow",toolbar:[],onError:e=>errors.push(e)} as never);
  try{
   expect(core.supportsGeneralTextDrop()).toBe(true);expect(core.supportsCrossContainerTextMove()).toBe(false);
   caretAt(dom.surface,[["c",1]]);const data=new Transfer();
   drag(dom.surface,"dragstart",data);drag(dom.surface,"drop",data,0);
   expect(raw.dispatch).not.toHaveBeenCalled();
   expect(calls).toHaveLength(1);
   expect(calls[0]).toMatchObject({observed:"0",input:{source:selection,target:point("c",1),effect:"move"}});
   expect(typeof calls[0]!.input["prefix"]).toBe("string");expect(calls[0]!.input["right"]).not.toBe(calls[0]!.input["prefix"]);
   expect(errors).toEqual([]);
  }finally{dom.dispose();core.dispose();}
 });
 it("shared: drop version 2 also reports cross-container moves",()=>{
  const raw={descriptor_json:()=>JSON.stringify({format:"breditor/shared-rich-owner",abiVersion:1,modelVersion:11,journalVersion:12}),observe:()=>{const frozen=JSON.stringify({...view(tree(),0,null),format:"breditor/shared-rich-view"});return {view_json:()=>frozen,free:()=>{}};},free:vi.fn(),
   general_text_drop_version:()=>"2",drop_general_text:vi.fn(()=>true)};
  const core=new SharedRichEditor(raw as unknown as SharedRustOwner);
  try{expect(core.supportsGeneralTextDrop()).toBe(true);expect(core.supportsCrossContainerTextMove()).toBe(true);}finally{core.dispose();}
 });
 it("shared: an owner without the capability reports an error and publishes nothing",()=>{
  const raw={descriptor_json:()=>JSON.stringify({format:"breditor/shared-rich-owner",abiVersion:1,modelVersion:11,journalVersion:12}),observe:()=>{const frozen=JSON.stringify({...view(tree(),0,span(["a",1],["b",2])),format:"breditor/shared-rich-view"});return {view_json:()=>frozen,free:()=>{}};},free:vi.fn(),
   dispatch:vi.fn(()=>true),set_selection:vi.fn(()=>true),copy_clipboard:vi.fn(()=>JSON.stringify({richJson:'{"kind":"flow"}',plainText:"bc"}))};
  const core=new SharedRichEditor(raw as unknown as SharedRustOwner),host=document.createElement("div");document.body.append(host);
  const errors:unknown[]=[];const dom=mountSharedEditor(host,{core,coreOwnership:"borrow",toolbar:[],onError:e=>errors.push(e)} as never);
  try{
   expect(core.supportsGeneralTextDrop()).toBe(false);
   caretAt(dom.surface,[["c",1]]);const data=new Transfer();
   drag(dom.surface,"dragstart",data);drag(dom.surface,"drop",data,0);
   expect(raw.dispatch).not.toHaveBeenCalled();expect(errors).toHaveLength(1);
  }finally{dom.dispose();core.dispose();}
 });
});
