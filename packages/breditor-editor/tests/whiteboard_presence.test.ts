import {afterEach,describe,expect,it,vi} from "vitest";
import {SharedRichEditor} from "../../breditor-collaboration/src/core.js";
import {SharedPresence} from "../../breditor-collaboration/src/presence.js";
import {SharedPresenceOverlay} from "../../breditor-collaboration/src/presence_overlay.js";
import {SharedPresenceRoster} from "../../breditor-collaboration/src/presence_roster.js";
import type {SharedRustOwner} from "../../breditor-collaboration/src/types.js";
import type {SharedDomEditor} from "../../breditor-collaboration/src/controller.js";
import {resolveRichUi} from "@breditor/experimental-rich-content/rendering";
import {RelayPresence} from "../../breditor-collaboration/src/relay/presence.js";
import {SharedRelayError} from "../../breditor-collaboration/src/relay/validation.js";
import {relayPresenceSnapshot} from "../../breditor-collaboration/src/relay/presence_snapshot.js";
import type {RelayChannel} from "../../breditor-collaboration/src/relay/channel.js";
import {mountWhiteboard} from "../../breditor-experimental-rich-content/src/whiteboard_view.js";
import type {ElementNode} from "../../breditor-experimental-rich-content/src/model.js";

const digest=`sha256:${"0".repeat(64)}`;
const caret=(block:string)=>({kind:"text",anchor:{block,offset:"0"},focus:{block,offset:"0"}});
const frame=(writer:string,selection:unknown=null)=>JSON.stringify({family:"original",writer,selection});
const board=(writer:string,objects:readonly string[],block="board")=>JSON.stringify({family:"board",writer,block,objects});
type Box={left:number;top:number;width:number;height:number};
const rect=(box:Box)=>({...box,right:box.left+box.width,bottom:box.top+box.height,x:box.left,y:box.top,toJSON:()=>({})});

/** A fake native owner: presence frames are plain JSON, and a board holds the objects in `live`. */
function owner(live:Set<string>,boards=true){
 const binding={abiVersion:1,modelVersion:11,journalVersion:12,schema:{name:"test/board-presence",version:1},schemaFingerprint:digest};
 const view=()=>({format:"breditor/shared-rich-view",formatVersion:1,revision:"0",causalVersion:"0",selection:null,tables:[]});
 const observe=()=>{const json=JSON.stringify(view());return{view_json:()=>json,free:()=>{}};};
 const checkpoint=()=>JSON.stringify({format:"breditor/rich-replica-journal",version:12,document:"room",writer:"101"});
 const raw:Record<string,unknown>={descriptor_json:()=>JSON.stringify({format:"breditor/shared-rich-owner",...binding}),observe,free:vi.fn(),checkpoint,
  presence_frame:()=>frame("101"),resolve_presence:(input:string)=>{const p=JSON.parse(input);if(p.family!=="original")throw Error("Wrong family");return JSON.stringify({kind:"resolved",writer:p.writer,selection:p.selection});}};
 if(boards)Object.assign(raw,{
  whiteboard_presence_version:()=>"1",
  whiteboard_presence_frame:(_:unknown,block:string,objects:string)=>{if(block!=="board")throw Error("Not a board");return board("101",(JSON.parse(objects) as string[]).filter(id=>live.has(id)),block);},
  resolve_whiteboard_presence:(input:string)=>{const p=JSON.parse(input);if(p.family!=="board")throw Error("Wrong family");
   const objects=(p.objects as string[]).filter(id=>live.has(id));return JSON.stringify(p.block==="board"&&objects.length?{kind:"resolved",writer:p.writer,block:p.block,objects}:{kind:"cleared",writer:p.writer});},
 });
 return new SharedRichEditor(raw as unknown as SharedRustOwner);
}
function setup(){
 const live=new Set(["s1","s2","a1"]),core=owner(live),errors:unknown[]=[],registry=new SharedPresence(core,{autoExpire:false,onError:error=>errors.push(error)});
 const surface=document.createElement("div"),host=document.createElement("aside");
 surface.innerHTML='<h2 data-rich-text="h">Plans</h2><figure data-rich-block="board" class="breditor-whiteboard"><figcaption>Release board</figcaption><svg><g data-breditor-object="s1"></g><g data-breditor-object="s2"></g><g data-breditor-object="a1"></g></svg></figure>';
 document.body.append(surface,host);
 vi.spyOn(surface,"getBoundingClientRect").mockReturnValue(rect({left:0,top:0,width:800,height:600}));
 const boxes:Record<string,Box>={s1:{left:100,top:100,width:160,height:120},s2:{left:300,top:100,width:160,height:100},a1:{left:260,top:150,width:40,height:10}};
 for(const node of surface.querySelectorAll<SVGGElement>("[data-breditor-object]"))vi.spyOn(node,"getBoundingClientRect").mockReturnValue(rect(boxes[node.getAttribute("data-breditor-object")!]!) as DOMRect);
 const editor={surface,view:()=>core.view(),uiLocale:()=>resolveRichUi()} as unknown as SharedDomEditor;
 registry.announce({writer:"202",session:"s",label:"Ada",palette:1});
 return {live,core,registry,errors,surface,host,editor,dispose:()=>{registry.dispose();core.dispose();}};
}
function paint(){
 const frames:FrameRequestCallback[]=[];
 vi.spyOn(window,"requestAnimationFrame").mockImplementation(callback=>{frames.push(callback);return frames.length;});vi.spyOn(window,"cancelAnimationFrame").mockImplementation(()=>{});
 vi.stubGlobal("ResizeObserver",class{observe(){}unobserve(){}disconnect(){}});
 return ()=>{while(frames.length)frames.shift()!(0);};
}
const outlines=(overlay:SharedPresenceOverlay)=>[...overlay.element.querySelectorAll<HTMLElement>('[data-peer-kind="whiteboard-object"]')];
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();document.body.replaceChildren();});

describe("whiteboard object-selection presence",()=>{
 it("keeps the newest bounded unique ids and publishes a sidecar only while objects are held",()=>{
  const live=new Set(["s1","s2"]),core=owner(live);let notified=0;core.subscribeWhiteboardSelection(()=>notified++);
  try{
   expect(core.supportsWhiteboardPresence()).toBe(true);expect(core.whiteboardPresenceFrame()).toBeNull();
   expect(core.setWhiteboardSelection("board",["s2","s1","s2"])).toBe(true);
   expect(core.whiteboardSelection()).toEqual({block:"board",objects:["s1","s2"]});
   expect(JSON.parse(core.whiteboardPresenceFrame()!)).toMatchObject({block:"board",objects:["s1","s2"]});
   expect(core.setWhiteboardSelection("board",["s1","s2"])).toBe(false);expect(notified).toBe(1);
   const many=Array.from({length:300},(_,n)=>`o${n}`);core.setWhiteboardSelection("board",many);
   expect(core.whiteboardSelection()!.objects).toHaveLength(256);expect(core.whiteboardSelection()!.objects[0]).toBe("o44");
   // A board that no longer exists publishes nothing rather than failing presence.
   core.setWhiteboardSelection("gone",["s1"]);expect(core.whiteboardPresenceFrame()).toBeNull();
   expect(core.setWhiteboardSelection(null)).toBe(true);expect(core.whiteboardSelection()).toBeNull();expect(notified).toBe(4);
   expect(()=>core.setWhiteboardSelection("board",["x".repeat(33)])).toThrow();
  }finally{core.dispose();}
  const old=owner(new Set(),false);try{old.setWhiteboardSelection("board",["s1"]);expect(old.supportsWhiteboardPresence()).toBe(false);expect(old.whiteboardPresenceFrame()).toBeNull();}finally{old.dispose();}
 });
 it("resolves a peer's held objects beside its caret and never trusts a bad sidecar",()=>{
  const t=setup();
  try{
   t.registry.receive("202","s","1",frame("202",caret("h")),board("202",["s1","ghost","a1"]));
   expect(t.registry.view()[0]).toMatchObject({resolution:{kind:"resolved"},whiteboard:{block:"board",objects:["s1","a1"]}});
   // An older peer sends no sidecar: its caret still counts and nothing is held.
   t.registry.receive("202","s","2",frame("202",caret("h")));expect(t.registry.view()[0]!.whiteboard).toBeNull();
   // Another writer's, malformed or oversized sidecars are dropped; the caret frame is kept.
   for(const [sequence,bad] of [["3",board("303",["s1"])],["4","{"],["5","x".repeat(16*1024+1)]] as const){
    expect(t.registry.receive("202","s",sequence,frame("202",caret("h")),bad)).toBe(true);
    expect(t.registry.view()[0]).toMatchObject({resolution:{kind:"resolved"},whiteboard:null});
   }
   expect(t.errors.length).toBe(2);
   // Deleted objects resolve away.
   t.registry.receive("202","s","6",frame("202"),board("202",["s2"]));t.live.delete("s2");
   t.registry.receive("202","s","7",frame("202"),board("202",["s2"]));expect(t.registry.view()[0]!.whiteboard).toBeNull();
  }finally{t.dispose();}
 });
 it("outlines held objects in the peer's color without blocking input, and clears on deselect, deletion and leave",()=>{
  const flush=paint(),t=setup(),overlay=new SharedPresenceOverlay({editor:t.editor,presence:t.registry});
  try{
   t.registry.receive("202","s","1",frame("202"),board("202",["s1","a1"]));flush();
   const drawn=outlines(overlay);
   expect(drawn.map(node=>node.dataset["peerObject"])).toEqual(["s1","a1"]);
   expect(drawn[0]!.style.left).toBe("97px");expect(drawn[0]!.style.width).toBe("166px");
   expect(drawn[0]!.style.border).toContain("2px solid");expect(drawn[0]!.style.border).toContain("rgb(23, 104, 178)");
   expect(drawn[0]!.querySelector("[data-peer-label]")?.textContent).toBe("Ada");expect(drawn[1]!.querySelector("[data-peer-label]")).toBeNull();
   // The layer is aria-hidden and pointer-transparent: holding is never a lock.
   expect(overlay.element.getAttribute("aria-hidden")).toBe("true");expect(overlay.element.style.pointerEvents).toBe("none");
   expect(t.surface.querySelector("[data-peer-writer]")).toBeNull();
   t.registry.receive("202","s","2",frame("202"));flush();expect(outlines(overlay)).toEqual([]);
   t.registry.receive("202","s","3",frame("202"),board("202",["s2"]));flush();expect(outlines(overlay)).toHaveLength(1);
   t.surface.querySelector('[data-breditor-object="s2"]')!.remove();overlay.refresh();flush();expect(outlines(overlay)).toEqual([]);
   t.registry.receive("202","s","4",frame("202"),board("202",["s1"]));flush();expect(outlines(overlay)).toHaveLength(1);
   t.registry.remove("202","s");flush();expect(outlines(overlay)).toEqual([]);
  }finally{overlay.dispose();t.dispose();}
 });
 it("names the held board in the accessible roster",()=>{
  vi.useFakeTimers();const t=setup(),roster=new SharedPresenceRoster({editor:t.editor,presence:t.registry,host:t.host});
  try{
   t.registry.receive("202","s","1",frame("202",caret("h")),board("202",["s1"]));vi.advanceTimersByTime(0);
   expect(roster.entries()).toEqual([{writer:"202",label:"Ada",activity:"selecting",section:"Release board"}]);
   t.registry.receive("202","s","2",frame("202",caret("h")));vi.advanceTimersByTime(0);
   expect(roster.entries()[0]).toMatchObject({activity:"editing",section:"Plans"});
  }finally{roster.dispose();t.dispose();vi.useRealTimers();}
 });
 it("relays the sidecar beside the frame and falls back to the frame alone on a relay that refuses the field",async()=>{
  vi.useFakeTimers();const live=new Set(["s1"]),core=owner(live),registry=new SharedPresence(core,{autoExpire:false}),reports:string[]=[];
  const sent:Record<string,unknown>[]=[];let older=true;
  const channel={request:vi.fn(async(value:Record<string,unknown>)=>{sent.push(value);if(older&&"whiteboard" in value)throw new SharedRelayError("invalid_request");return{kind:"presenceAccepted",changed:true};})} as unknown as RelayChannel;
  const pump=new RelayPresence(core,registry,"101",error=>reports.push(error.code));
  try{
   pump.start(channel);await vi.advanceTimersByTimeAsync(150);
   expect(sent.at(-1)).toEqual({kind:"presence",sequence:"1",frame:frame("101")});
   core.setWhiteboardSelection("board",["s1"]);await vi.advanceTimersByTimeAsync(300);
   // The older relay refused the field once; the same connection then keeps sending the caret frame alone.
   expect(sent.slice(1).map(value=>"whiteboard" in value)).toEqual([true,false]);expect(reports).toEqual([]);
   core.setWhiteboardSelection("board",[]);core.setWhiteboardSelection("board",["s1"]);await vi.advanceTimersByTimeAsync(300);expect("whiteboard" in sent.at(-1)!).toBe(false);
   // A reconnect to a current relay sends it again.
   older=false;pump.start(channel);await vi.advanceTimersByTimeAsync(300);
   expect(sent.at(-1)).toMatchObject({kind:"presence",whiteboard:board("101",["s1"])});
   // Snapshots keep an optional sidecar and drop an oversized one; older snapshots have none.
   const peer={writer:"202",session:"a".repeat(64),label:"Ada",sequence:"1",frame:frame("202")};
   expect(relayPresenceSnapshot([{...peer,whiteboard:board("202",["s1"])}])[0]!.whiteboard).toBe(board("202",["s1"]));
   expect(relayPresenceSnapshot([{...peer,whiteboard:"x".repeat(16*1024+1)}])[0]).not.toHaveProperty("whiteboard");
   pump.receive([{...peer,whiteboard:board("202",["s1"])}]);await vi.advanceTimersByTimeAsync(0);
   expect(registry.view()[0]).toMatchObject({writer:"202",whiteboard:{block:"board",objects:["s1"]}});
  }finally{pump.dispose();registry.dispose();core.dispose();vi.useRealTimers();}
 });
 it("reports the local board selection as it changes and clears it when the view goes away",()=>{
  const node={kind:"element",type:"breditor/whiteboard",entityId:null,properties:{"breditor/block-id":"board","breditor/title":"Plan","breditor/board-height":240},children:[
   {kind:"element",type:"breditor/whiteboard-object",entityId:null,properties:{"breditor/block-id":"b1","breditor/object-id":"s1","breditor/object-kind":"sticky","breditor/geometry":[0,0,160,80,0],"breditor/z":"h"},children:[{kind:"text",text:"Plan",formats:[]}]},
  ]} as unknown as ElementNode;
  const seen:(readonly string[])[]=[],port={writer:"w",addObjects:vi.fn(),updateObjects:vi.fn(),deleteObjects:vi.fn(),setObjectText:vi.fn()};
  const view=mountWhiteboard(document.body.appendChild(document.createElement("div")),node,port,{onSelectionChange:ids=>seen.push(ids)});
  view.select(["s1","ghost"]);view.select(["s1"]);view.select([]);view.select(["s1"]);view.destroy();
  expect(seen).toEqual([["s1"],[],["s1"],[]]);
  expect(port.deleteObjects).not.toHaveBeenCalled();
 });
});
