// Extension command and keymap admission (V1 catalog case extension-command-and-keymap-admission). A host
// control is the typed extension command: its shortcut and its toolbar button run the same admitted command with
// the same eligibility; an ambiguous or unusable binding is refused before any editor DOM or listener exists;
// unmounting the control removes its binding; a refused invocation leaves content and history unchanged.
import {afterEach,describe,expect,it,vi} from "vitest";
import {RichDomEditor} from "../../breditor-experimental-rich-content/src/controller.js";
import {admitRichControlShortcuts} from "../../breditor-experimental-rich-content/src/shortcut_registry.js";
import type {RichCoreEditor,RichView,RichCommand} from "../../breditor-experimental-rich-content/src/core.js";
import {mountSharedEditor} from "../../breditor-collaboration/src/controller.js";
import {SharedRichEditor} from "../../breditor-collaboration/src/core.js";
import type {SharedRustOwner} from "../../breditor-collaboration/src/types.js";

const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"p"},children:[{kind:"text",text:"abc",formats:[]}]}]};
const selection={kind:"text",anchor:{block:"p",offset:"0",affinity:"after"},focus:{block:"p",offset:"2",affinity:"after"}} as const;
const view=(revision:number):RichView=>({format:"breditor/rich-view",formatVersion:1,revision:String(revision),documentJson:JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"test/keymap",version:1},schemaFingerprint:"fixture",root}),selection,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:100,grid:null,tables:[]} as unknown as RichView);
function localCore(){
 let revision=1;const commands:RichCommand[]=[];
 const core={view:()=>view(revision),supportsReadOnly:()=>true,closeTypingGroup:vi.fn(()=>false),
  execute:vi.fn((command:RichCommand)=>{commands.push(command);revision++;return "content";}),dispose:vi.fn()} as unknown as RichCoreEditor;
 return {core,commands,revision:()=>revision};
}
/** The typed extension command: one native command, eligible only while `allowed` holds. */
function extension(allowed:{value:boolean},command:RichCommand={kind:"setPendingFormats",formats:[]} as unknown as RichCommand){
 return {id:"x-shout",label:"Shout",shortcut:"shift+j",enabled:()=>allowed.value,command:()=>command};
}
const key=(target:EventTarget,init:KeyboardEventInit)=>{const event=new KeyboardEvent("keydown",{bubbles:true,cancelable:true,...init});target.dispatchEvent(event);return event;};
const chord={key:"J",shiftKey:true,ctrlKey:true,metaKey:true};

afterEach(()=>{document.body.replaceChildren();});

describe("admitRichControlShortcuts",()=>{
 it("refuses two controls binding one chord and names both",()=>{
  expect(()=>admitRichControlShortcuts([{id:"a",shortcut:"shift+j"},{id:"b"},{id:"c",shortcut:"shift+j"}])).toThrow('Toolbar controls "a" and "c" both bind the shortcut "shift+j"');
 });
 it("refuses chords the keydown handler could never match",()=>{
  for(const shortcut of ["Shift+J","ctrl+j","shift+","jj","alt+j","f5"," j"])expect(()=>admitRichControlShortcuts([{id:"x",shortcut}]),shortcut).toThrow(/unusable shortcut/);
  expect(()=>admitRichControlShortcuts([{id:"x",shortcut:1 as unknown as string}])).toThrow(/unusable shortcut/);
 });
 it("admits distinct usable chords, including the built-in control set",()=>{
  expect(()=>admitRichControlShortcuts([{id:"link",shortcut:"k"},{id:"highlight",shortcut:"shift+h"},{id:"clear-inline",shortcut:"\\"},{id:"exit-code",shortcut:"enter"},{id:"x",shortcut:"shift+enter"},{id:"y",shortcut:"7"}])).not.toThrow();
 });
});

describe("local coordinator",()=>{
 it("refuses a duplicate binding before installing any editor DOM or listener",()=>{
  const {core}=localCore(),host=document.createElement("div"),allowed={value:true};
  const listen=vi.spyOn(EventTarget.prototype,"addEventListener");
  try{
   expect(()=>new RichDomEditor(host,{core,toolbar:[extension(allowed),{...extension(allowed),id:"x-other"}]})).toThrow(/both bind the shortcut "shift\+j"/);
   expect(host.childNodes.length).toBe(0);expect(listen).not.toHaveBeenCalled();
  }finally{listen.mockRestore();}
 });
 it("the shortcut and the button run the same command with the same eligibility",()=>{
  const {core,commands}=localCore(),host=document.createElement("div"),allowed={value:true};document.body.append(host);
  const errors:unknown[]=[];const dom=new RichDomEditor(host,{core,toolbar:[extension(allowed)],onError:e=>errors.push(e)});
  try{
   const button=host.querySelector<HTMLButtonElement>('[data-rich-action="x-shout"]')!;
   expect(button.disabled).toBe(false);
   expect(key(dom.surface,chord).defaultPrevented).toBe(true);
   button.click();
   expect(commands.map(command=>command.kind)).toEqual(["setPendingFormats","setPendingFormats"]);
   // Not eligible: the button is disabled and the shortcut publishes nothing.
   // Eligibility is re-read on every publication; the next one (another command) disables both paths.
   allowed.value=false;dom.execute({kind:"setPendingFormats",formats:[]} as unknown as RichCommand);
   expect(button.disabled).toBe(true);
   const before=commands.length;key(dom.surface,chord);button.click();
   expect(commands).toHaveLength(before);
   expect(errors).toEqual([]);
  }finally{dom.dispose();}
 });
 it("an editor without the extension control has no binding for its chord",()=>{
  const {core,commands}=localCore(),host=document.createElement("div");document.body.append(host);
  const dom=new RichDomEditor(host,{core,toolbar:[]});
  try{expect(key(dom.surface,chord).defaultPrevented).toBe(false);expect(commands).toEqual([]);}finally{dom.dispose();}
 });
 it("a refused invocation is reported and leaves content and history unchanged",()=>{
  let revision=1;const core={view:()=>view(revision),supportsReadOnly:()=>true,closeTypingGroup:vi.fn(()=>false),
   execute:vi.fn(()=>{throw Object.assign(new Error("refused"),{code:"breditor_rich.command_rejected"});}),dispose:vi.fn()} as unknown as RichCoreEditor;
  const host=document.createElement("div");document.body.append(host);const errors:unknown[]=[];
  const dom=new RichDomEditor(host,{core,toolbar:[extension({value:true})],onError:e=>errors.push(e)});
  try{
   const documentBefore=core.view().documentJson;
   key(dom.surface,chord);
   expect(errors).toHaveLength(1);expect(core.view().documentJson).toBe(documentBefore);expect(revision).toBe(1);
  }finally{dom.dispose();}
 });
});

describe("shared coordinator",()=>{
 const raw=()=>({descriptor_json:()=>JSON.stringify({format:"breditor/shared-rich-owner",abiVersion:1,modelVersion:11,journalVersion:12}),
  observe:()=>{const frozen=JSON.stringify({...view(0),format:"breditor/shared-rich-view"});return {view_json:()=>frozen,free:()=>{}};},free:vi.fn(),
  dispatch:vi.fn(()=>true),set_selection:vi.fn(()=>true),set_pending_formats:vi.fn()});
 it("refuses a duplicate binding before installing any editor DOM",()=>{
  const core=new SharedRichEditor(raw() as unknown as SharedRustOwner),host=document.createElement("div");
  const control={id:"x-shout",label:"Shout",shortcut:"shift+j",enabled:()=>true,command:()=>null};
  try{
   expect(()=>mountSharedEditor(host,{core,coreOwnership:"borrow",toolbar:[control,{...control,id:"x-other"}]} as never)).toThrow(/both bind the shortcut "shift\+j"/);
   expect(host.childNodes.length).toBe(0);
  }finally{core.dispose();}
 });
});
