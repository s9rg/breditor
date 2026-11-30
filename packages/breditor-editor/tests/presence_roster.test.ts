import {afterEach,describe,expect,it,vi} from "vitest";
import {SharedRichEditor,createSharedDocumentEditor} from "../../breditor-collaboration/src/core.js";
import {SharedPresence,createSharedDocumentPresence} from "../../breditor-collaboration/src/presence.js";
import {SharedPresenceOverlay} from "../../breditor-collaboration/src/presence_overlay.js";
import {SharedPresenceRoster} from "../../breditor-collaboration/src/presence_roster.js";
import type {SharedRustOwner} from "../../breditor-collaboration/src/types.js";
import type {SharedDomEditor} from "../../breditor-collaboration/src/controller.js";
import {resolveRichUi} from "@breditor/experimental-rich-content/rendering";
import {arabicUi} from "./ui_locale_ar.js";

const digest=`sha256:${"0".repeat(64)}`;
const caret=(block:string,offset=0)=>({kind:"text",anchor:{block,offset:String(offset)},focus:{block,offset:String(offset)}});
const range=(block:string)=>({kind:"text",anchor:{block,offset:"0"},focus:{block,offset:"3"}});
const packet=(family:string,selection:unknown,writer:string)=>JSON.stringify({family,writer,selection});
function owner(document:boolean){
 let mode=false;const binding={abiVersion:1,modelVersion:11,journalVersion:12,schema:{name:"test/presence-roster",version:1},schemaFingerprint:digest};
 const view=()=>({format:mode?"breditor/shared-document-view":"breditor/shared-rich-view",formatVersion:1,revision:"0",causalVersion:"0",selection:mode?{kind:"document"}:null,tables:[],...(mode?{selectionEditing:"document-v1",rangeEditing:"general-v1"}:{})});
 const observe=()=>{const json=JSON.stringify(view());return{view_json:()=>json,free:()=>{}};};
 const checkpoint=()=>JSON.stringify({format:mode?"breditor/rich-replica-document-journal":"breditor/rich-replica-journal",version:mode?1:12,document:"room",writer:"101"});
 const resolve=(family:string)=>(frame:string)=>{const p=JSON.parse(frame);if(p.family!==family)throw Error("Wrong native presence family");return JSON.stringify({kind:"resolved",writer:p.writer,selection:p.selection});};
 const raw:Record<string,unknown>={descriptor_json:()=>JSON.stringify({format:"breditor/shared-rich-owner",...binding}),observe,free:vi.fn(),document_selection_version:()=>"1",document_typing_version:()=>"1",document_selection_enabled:()=>mode,enable_document_selection:()=>{mode=true;return true;},observe_document:observe,document_view_json:()=>JSON.stringify(view()),document_checkpoint:checkpoint,checkpoint,general_checkpoint:checkpoint,general_typing_checkpoint:checkpoint,document_typing_checkpoint:checkpoint,
  general_range_version:()=>"1",document_presence_version:()=>"1",document_presence_frame:()=>packet("document",null,"101"),resolve_document_presence:resolve("document"),presence_frame:()=>packet("original",null,"101"),resolve_presence:resolve("original")};
 for(const name of ["select_document","copy_document_clipboard","replace_document_plain_text","replace_document_typing_text","enable_general_ranges","replace_general_range_text","replace_general_range_plain_text","replace_general_range_typing_text"])raw[name]=()=>false;
 return document?createSharedDocumentEditor(raw as unknown as SharedRustOwner):new SharedRichEditor(raw as unknown as SharedRustOwner);
}
function setup(options:{now?:()=>number}={}){
 const core=owner(false) as SharedRichEditor,registry=new SharedPresence(core,{autoExpire:false,...options});
 const surface=document.createElement("div"),host=document.createElement("aside");surface.contentEditable="true";
 surface.innerHTML='<h2 data-rich-text="h-intro">Introduction</h2><p data-rich-text="p-intro">Hello there</p><h2 data-rich-text="h-methods">Methods</h2><p data-rich-text="p-methods">Measure twice</p><table data-rich-block="t1"><tbody><tr><td data-rich-cell=\'["t1","r1","c1"]\'><p data-rich-text="cell">x</p></td></tr></tbody></table>';
 const before=document.createElement("p");before.dataset["richText"]="p-top";surface.prepend(before);
 document.body.append(surface,host);
 const editor={surface,view:()=>core.view(),uiLocale:()=>resolveRichUi()} as unknown as SharedDomEditor;
 const join=(writer:string,label:string,selection:unknown,session="s1",sequence="1")=>{registry.announce({writer,session,label});registry.receive(writer,session,sequence,packet("original",selection,writer));};
 return {core,registry,surface,host,editor,join,dispose:()=>{registry.dispose();core.dispose();}};
}
const items=(roster:{readonly list:HTMLUListElement})=>[...roster.list.children].map(node=>node.textContent);
afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks();vi.unstubAllGlobals();document.body.replaceChildren();});

describe("accessible presence roster",()=>{
 it("lists who is here, what they do and under which heading, as hidden chrome outside the surface",()=>{
  vi.useFakeTimers();const t=setup();
  t.join("202","Ada",caret("p-intro",2));t.join("303","Grace",range("p-methods"));t.join("404","Linus",{kind:"grid",anchor:{table:"t1",row:"r1",column:"c1"},focus:{table:"t1",row:"r1",column:"c1"}});t.join("505","Ken",caret("p-top"));t.join("606","Barbara",null);
  const html=t.surface.innerHTML,checkpoint=t.core.checkpointJson(),focus=document.createElement("button");document.body.append(focus);focus.focus();
  const roster=new SharedPresenceRoster({editor:t.editor,presence:t.registry,host:t.host});
  try{
   expect(items(roster)).toEqual(["Ada is editing in Introduction","Grace is selecting in Methods","Linus is selecting in Methods","Ken is editing","Barbara is here"]);
   expect(roster.entries().map(e=>e.activity)).toEqual(["editing","selecting","selecting","editing","here"]);
   expect(roster.element.parentElement).toBe(t.host);expect(t.surface.contains(roster.element)).toBe(false);
   expect(roster.element.tagName).toBe("SECTION");expect(roster.element.getAttribute("aria-label")).toBe("People in this document");
   expect(roster.element.style.position).toBe("absolute");expect(roster.element.style.width).toBe("1px");
   expect(roster.live.getAttribute("role")).toBe("status");expect(roster.live.getAttribute("aria-live")).toBe("polite");expect(roster.live.getAttribute("aria-atomic")).toBe("true");
   expect(roster.element.querySelector("[tabindex],button,a,input")).toBeNull();
   vi.runAllTimers();
   // Peers present at mount are the baseline, not news.
   expect(roster.live.textContent).toBe("");
   expect(document.activeElement).toBe(focus);expect(t.surface.innerHTML).toBe(html);expect(t.core.checkpointJson()).toBe(checkpoint);
   expect(roster.element.hasAttribute("dir")).toBe(false);expect(roster.element.hasAttribute("lang")).toBe(false);
  }finally{roster.dispose();t.dispose();}
  expect(t.host.childElementCount).toBe(0);
 });
 it("keeps the visual overlay aria-hidden and shows the list only when asked",()=>{
  vi.useFakeTimers();const t=setup();vi.stubGlobal("ResizeObserver",class{observe(){}disconnect(){}});
  const overlay=new SharedPresenceOverlay({editor:t.editor,presence:t.registry}),roster=new SharedPresenceRoster({editor:t.editor,presence:t.registry,host:t.host,visible:true});
  try{expect(overlay.element.getAttribute("aria-hidden")).toBe("true");expect(roster.element.getAttribute("style")).toBeNull();
   expect(roster.live.style.position).toBe("absolute");expect(roster.live.style.width).toBe("1px");expect(roster.live.style.overflow).toBe("hidden");
   const empty=roster.element.querySelector<HTMLElement>("[data-shared-presence-empty]")!;expect(empty.hidden).toBe(false);expect(empty.textContent).toBe("No one else is here.");expect(roster.list.hidden).toBe(true);
   t.join("202","Ada",caret("p-intro"));vi.advanceTimersByTime(0);expect(empty.hidden).toBe(true);expect(roster.list.hidden).toBe(false);
  }finally{roster.dispose();overlay.dispose();t.dispose();}
 });
 it("announces net joins and leaves politely, coalesced and rate limited, never position changes",()=>{
  vi.useFakeTimers();const t=setup(),roster=new SharedPresenceRoster({editor:t.editor,presence:t.registry,host:t.host,announceIntervalMs:2000});
  try{
   t.join("202","Ada",caret("p-intro"));t.join("303","Grace",caret("p-intro"));
   vi.advanceTimersByTime(0);expect(roster.live.textContent).toBe("Ada, Grace joined.");
   // A typing peer moves many times: the list follows silently.
   for(let i=2;i<40;i++)t.registry.receive("202","s1",String(i),packet("original",caret(i%2?"p-methods":"p-intro",i),"202"));
   vi.advanceTimersByTime(0);expect(items(roster)[0]).toBe("Ada is editing in Methods");expect(roster.live.textContent).toBe("Ada, Grace joined.");
   // Inside the window: Grace leaves and comes back (no net change), Linus joins, Ada leaves.
   t.registry.remove("303","s1");vi.advanceTimersByTime(0);t.join("303","Grace",caret("p-top"),"s2");t.join("404","Linus",caret("p-top"));t.registry.remove("202","s1");
   vi.advanceTimersByTime(1000);expect(roster.live.textContent).toBe("Ada, Grace joined.");
   vi.advanceTimersByTime(1000);vi.advanceTimersByTime(0);expect(roster.live.textContent).toBe("Linus joined. Ada left.");
   // An identical later sentence is announced again because the region is cleared in between.
   vi.advanceTimersByTime(2000);t.registry.remove("404","s1");vi.advanceTimersByTime(0);expect(roster.live.textContent).toBe("Linus left.");
  }finally{roster.dispose();t.dispose();}
 });
 it("drops peers on lease expiry and session fencing exactly like the overlay",()=>{
  vi.useFakeTimers();let now=0;const t=setup({now:()=>now}),roster=new SharedPresenceRoster({editor:t.editor,presence:t.registry,host:t.host,announceIntervalMs:500});
  try{
   t.join("202","Ada",caret("p-intro"));t.join("303","Grace",caret("p-methods"));vi.advanceTimersByTime(0);expect(items(roster)).toHaveLength(2);
   vi.advanceTimersByTime(500);
   // Grace refreshes her lease; Ada's lapses.
   now=20000;t.registry.receive("303","s1","2",packet("original",caret("p-methods",1),"303"));now=30000;
   t.registry.sweep();vi.advanceTimersByTime(0);
   expect(items(roster)).toEqual(["Grace is editing in Methods"]);expect(roster.live.textContent).toBe("Ada left.");
   // An old packet cannot revive the expired caret.
   expect(t.registry.receive("202","s1","1",packet("original",caret("p-intro"),"202"))).toBe(false);vi.advanceTimersByTime(500);expect(items(roster)).toEqual(["Grace is editing in Methods"]);
   // A new authenticated session fences the old one: no position until it sends a frame.
   t.registry.announce({writer:"303",session:"s2",label:"Grace"});vi.advanceTimersByTime(0);expect(items(roster)).toEqual([]);expect(roster.live.textContent).toBe("Grace left.");
   expect(()=>t.registry.receive("303","s1","3",packet("original",caret("p-intro"),"303"))).toThrow("replaced peer session");
   // Her first frame in the new session brings her back.
   vi.advanceTimersByTime(500);t.registry.receive("303","s2","1",packet("original",caret("p-intro"),"303"));vi.advanceTimersByTime(0);
   expect(items(roster)).toEqual(["Grace is editing in Introduction"]);expect(roster.live.textContent).toBe("Grace joined.");
  }finally{roster.dispose();t.dispose();}
 });
 it("is localized through the editor catalog with isolated names and headings",()=>{
  vi.useFakeTimers();const t=setup(),ui=resolveRichUi(arabicUi),editor={...t.editor,surface:t.surface,view:t.editor.view,uiLocale:()=>ui} as unknown as SharedDomEditor;
  const roster=new SharedPresenceRoster({editor,presence:t.registry,host:t.host});
  try{
   expect(roster.element.getAttribute("dir")).toBe("rtl");expect(roster.element.getAttribute("lang")).toBe("ar");expect(roster.element.getAttribute("aria-label")).toBe("الحاضرون في هذا المستند");
   t.join("202","Ada",caret("p-intro"));t.join("303","",null);vi.advanceTimersByTime(0);
   expect(items(roster)).toEqual(["Ada يحرّر في Introduction","مشارك بلا اسم موجود هنا"]);
   expect([...roster.list.children[0]!.querySelectorAll("bdi")].map(n=>n.textContent)).toEqual(["Ada","Introduction"]);
   expect(roster.live.textContent).toBe(`انضم ${["Ada","مشارك بلا اسم"].join(ui.text("panelListSeparator"))}.`);
  }finally{roster.dispose();t.dispose();}
  const custom=setup(),own=new SharedPresenceRoster({editor:custom.editor,presence:custom.registry,host:custom.host,ui:{strings:{presenceJoined:"Arrived: {names}"}}});
  try{custom.join("202","Ada",caret("p-intro"));vi.advanceTimersByTime(0);expect(own.live.textContent).toBe("Arrived: Ada");}finally{own.dispose();custom.dispose();}
  expect(()=>resolveRichUi({strings:{presenceJoined:"{name} joined"}})).toThrow("unknown placeholder");
 });
 it("throttles surface-mutation repaints during local typing while registry changes stay fast",async()=>{
  vi.useFakeTimers();const t=setup(),roster=new SharedPresenceRoster({editor:t.editor,presence:t.registry,host:t.host});
  try{t.join("202","Ada",caret("p-intro"));t.join("303","Grace",caret("p-methods"));await vi.advanceTimersByTimeAsync(0);
   const view=vi.spyOn(t.registry,"view"),text=t.surface.querySelector("[data-rich-text=p-methods]")!.firstChild as Text;
   // 200 keystrokes over one second of local typing.
   for(let i=0;i<200;i++){text.appendData("x");await vi.advanceTimersByTimeAsync(5);}
   await vi.advanceTimersByTimeAsync(300);
   expect(view.mock.calls.length).toBeGreaterThan(0);expect(view.mock.calls.length).toBeLessThanOrEqual(5);
   // A heading edit still reaches the list after the trailing window.
   t.surface.querySelector("[data-rich-text=h-intro]")!.textContent="Overview";await Promise.resolve();await vi.advanceTimersByTimeAsync(200);
   expect(items(roster)[0]).toBe("Ada is editing in Introduction");await vi.advanceTimersByTimeAsync(100);expect(items(roster)[0]).toBe("Ada is editing in Overview");
   // Registry changes are not throttled.
   view.mockClear();t.registry.receive("202","s1","2",packet("original",caret("p-methods"),"202"));await vi.advanceTimersByTimeAsync(0);
   expect(items(roster)[0]).toBe("Ada is editing in Methods");expect(view).toHaveBeenCalledTimes(1);
  }finally{roster.dispose();t.dispose();}
 });
 it("finds blocks, nodes and tables whose ids need selector escaping",()=>{
  vi.useFakeTimers();const t=setup(),odd='q"\\x] y';
  const p=document.createElement("p");p.dataset["richText"]=odd;const rule=document.createElement("hr");rule.dataset["richBlock"]=`${odd}n`;t.surface.append(p,rule);
  const cell=t.surface.querySelector("td")!;cell.dataset["richCell"]=JSON.stringify([odd,"r1","c1"]);
  t.join("202","Ada",caret(odd));t.join("303","Grace",{kind:"node",block:`${odd}n`});t.join("404","Linus",{kind:"grid",anchor:{table:odd,row:"r1",column:"c1"},focus:{table:odd,row:"r1",column:"c1"}});
  const roster=new SharedPresenceRoster({editor:t.editor,presence:t.registry,host:t.host});
  // The cell is found through its JSON key prefix; the heading list is read once per paint.
  try{expect(items(roster)).toEqual(["Ada is editing in Methods","Grace is selecting in Methods","Linus is selecting in Methods"]);}finally{roster.dispose();t.dispose();}
 });
 it("caps long name lists and can keep the list without announcing",()=>{
  vi.useFakeTimers();const t=setup(),roster=new SharedPresenceRoster({editor:t.editor,presence:t.registry,host:t.host}),quiet=new SharedPresenceRoster({editor:t.editor,presence:t.registry,host:t.host,announce:false});
  try{for(let i=0;i<8;i++)t.join(String(202+i),`P${i}`,caret("p-top"));vi.advanceTimersByTime(0);
   expect(roster.live.textContent).toBe("P0, P1, P2, P3, P4, 3 more joined.");expect(items(quiet)).toHaveLength(8);expect(quiet.live.textContent).toBe("");
  }finally{quiet.dispose();roster.dispose();t.dispose();}
 });
 it("rejects a host inside the surface, mismatched families and bad intervals; freezes when the registry is disposed",()=>{
  vi.useFakeTimers();const t=setup(),inner=document.createElement("div");t.surface.append(inner);
  expect(()=>new SharedPresenceRoster({editor:t.editor,presence:t.registry,host:inner})).toThrow("outside the editing surface");
  expect(()=>new SharedPresenceRoster({editor:t.editor,presence:t.registry,host:t.surface})).toThrow("outside the editing surface");
  expect(()=>new SharedPresenceRoster({editor:t.editor,presence:t.registry,host:t.host,announceIntervalMs:100})).toThrow("announceIntervalMs");
  const doc=owner(true) as SharedRichEditor<"document-v1">,docRegistry=createSharedDocumentPresence(doc,{autoExpire:false});
  expect(()=>new SharedPresenceRoster({editor:t.editor,presence:docRegistry as never,host:t.host})).toThrow("matching explicit selection");
  const docEditor={surface:t.surface,view:()=>doc.view(),uiLocale:()=>resolveRichUi()} as unknown as SharedDomEditor<"document-v1">;
  docRegistry.announce({writer:"202",session:"s",label:"Ada"});docRegistry.receive("202","s","1",packet("document",{kind:"document"},"202"));
  const docRoster=new SharedPresenceRoster({editor:docEditor,presence:docRegistry,host:t.host,selectionEditing:"document-v1"});
  expect(items(docRoster)).toEqual(["Ada selected the whole document"]);docRoster.dispose();docRegistry.dispose();doc.dispose();
  const roster=new SharedPresenceRoster({editor:t.editor,presence:t.registry,host:t.host});
  try{t.join("202","Ada",caret("p-intro"));vi.advanceTimersByTime(0);vi.advanceTimersByTime(2000);
   t.registry.dispose();t.surface.append(document.createElement("p"));vi.runAllTimers();
   expect(items(roster)).toEqual(["Ada is editing in Introduction"]);expect(roster.live.textContent).toBe("");
  }finally{roster.dispose();t.core.dispose();}
 });
});
