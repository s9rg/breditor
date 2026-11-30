// @vitest-environment jsdom
/**
 * Footnote deletion guard and removal announcements in the local and shared DOM editors
 * (docs/FOOTNOTES.md). Synthetic events against owner fixtures that model the native contract
 * (one snapshot Undo group per publication); real-browser and Wasm evidence is separate.
 */
import {afterEach,describe,expect,it,vi} from "vitest";
import {RichDomEditor} from "../../breditor-experimental-rich-content/src/controller.js";
import {SharedDomEditor} from "../../breditor-collaboration/src/controller.js";
import {SharedRichEditor} from "../../breditor-collaboration/src/core.js";
import {createRichInlinePresentation} from "../../breditor-experimental-rich-content/src/inline_presentation.js";
import {createRichInlinePresentation as publishedPresentation} from "@breditor/experimental-rich-content";
import type {RichCoreEditor,RichSelection} from "../../breditor-experimental-rich-content/src/core.js";
import type {SharedRustOwner} from "../../breditor-collaboration/src/types.js";
import {uiDe} from "../src/locales/de.js";

type Literal={type:string;properties:Record<string,unknown>};
type Run={kind:"text";text:string;formats:Literal[]};
const fingerprint=`sha256:${"cd".repeat(32)}`;
const note=(id:string,text:string):Literal=>({type:"breditor-footnote/footnote",properties:{"breditor-footnote/id":id,"breditor-footnote/text":text}});
const property=(name:string,maximum:number)=>({name,presence:"required",valueType:{kind:"string",minimumUtf8Bytes:1,maximumUtf8Bytes:maximum}});
const catalog=JSON.stringify({format:"breditor/inline-format-catalog",formatVersion:1,schema:{name:"test/footnote",version:1,fingerprint},formats:[{kind:"breditor-footnote/footnote",revision:1,properties:[property("breditor-footnote/id",64),property("breditor-footnote/text",4096)]},{kind:"breditor/strong",revision:1,properties:[]}]});
const recipes={recipes:[{formatKind:"breditor/strong",element:"strong"}]};
const point=(offset:number,affinity:"after"|"before"="after")=>({block:"a",offset:String(offset),affinity});
const caret=(offset:number):RichSelection=>({kind:"text",anchor:point(offset),focus:point(offset)});
const range=(start:number,end:number):RichSelection=>({kind:"text",anchor:point(start),focus:point(end)});
/** "Claims, and x end": `s` (offset 5) carries n1, `x` (offset 12) carries n2. */
const initialRuns=():Run[]=>[{kind:"text",text:"Claim",formats:[]},{kind:"text",text:"s",formats:[note("n1","First.")]},{kind:"text",text:", and ",formats:[]},{kind:"text",text:"x",formats:[note("n2","Second.")]},{kind:"text",text:" end",formats:[]}];
const textOf=(runs:readonly Run[])=>runs.map(run=>run.text).join("");

/** One paragraph document with native-like replace and snapshot Undo. */
function store(){
 let runs=initialRuns(),selection:RichSelection|null=caret(0),revision=1;const undo:string[]=[];let publications=0;
 const replace=(start:number,end:number,text:string)=>{
  const units=runs.flatMap(run=>[...run.text].flatMap(ch=>ch.split("").map(unit=>({unit,formats:run.formats}))));
  units.splice(start,end-start,...text.split("").map(unit=>({unit,formats:[] as Literal[]})));
  const out:Run[]=[];for(const {unit,formats} of units){const last=out.at(-1);if(last&&JSON.stringify(last.formats)===JSON.stringify(formats))last.text+=unit;else out.push({kind:"text",text:unit,formats});}
  runs=out;
 };
 const documentJson=()=>JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"test/footnote",version:1},schemaFingerprint:fingerprint,root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"a"},children:runs}]}});
 const view=()=>({format:"breditor/rich-view",formatVersion:1,revision:String(revision),documentJson:documentJson(),selection,pendingFormatsJson:null,undoDepth:undo.length,redoDepth:0,historyCapacity:100,grid:null,tables:[],richLanguageVersion:2});
 return {
  view,runs:()=>runs,undoDepth:()=>undo.length,publications:()=>publications,
  select(next:RichSelection|null){selection=next;revision++;},
  /** One local publication: the selected range becomes `text`. */
  replaceSelection(text:string){const s=selection as Extract<RichSelection,{kind:"text"}>,[start,end]=[Number(s.anchor.offset),Number(s.focus.offset)].sort((x,y)=>x-y) as [number,number];undo.push(JSON.stringify({runs,selection}));replace(start,end,text);selection=caret(start+text.length);revision++;publications++;},
  undo(){const previous=undo.pop();if(!previous)return false;({runs,selection}=JSON.parse(previous) as {runs:Run[];selection:RichSelection|null});revision++;return true;},
  /** A remote peer's change: no local history. */
  remote(start:number,end:number,text:string){replace(start,end,text);revision++;},
 };
}
const clipboardEvent=(kind:"cut")=>{const values=new Map<string,string>(),event=new Event(kind,{bubbles:true,cancelable:true});Object.defineProperty(event,"clipboardData",{value:{files:[],get types(){return [...values.keys()];},getData:(type:string)=>values.get(type)??"",setData:(type:string,value:string)=>{values.set(type,value);}}});return event;};
const transfer=()=>({format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:"text",structuredJson:"{}",plainText:"x"});

function local(ui?:typeof uiDe){
 const s=store();
 const core={view:s.view,richLanguageVersion:()=>2,clipboard:transfer,
  inlineFormatState:(kind:string)=>({format:"breditor/rich-inline-format-state",formatVersion:1,schema:{name:"test/footnote",version:1,fingerprint},formatKind:kind,state:{kind:"unset"}}),
  execute:vi.fn((command:{kind:string;selection?:RichSelection})=>{
   if(command.kind==="setSelection"){s.select(command.selection!);return "selection";}
   if(command.kind==="undo")return s.undo()?"undo":"unchanged";
   if(command.kind==="deleteSelection"){s.replaceSelection("");return "content";}
   if(command.kind==="insertPlainText"){s.replaceSelection((command as unknown as {text:string}).text);return "content";}
   throw Error(`fixture does not implement ${command.kind}`);
  }),
  dispose:vi.fn()} as unknown as RichCoreEditor;
 const host=document.createElement("div");document.body.append(host);
 const dom=new RichDomEditor(host,{core,toolbar:[],inlinePresentation:createRichInlinePresentation(catalog,recipes),...(ui?{ui}:{})});
 return {s,dom,host,select:(selection:RichSelection)=>{dom.execute({kind:"setSelection",selection});},undo:()=>{dom.execute({kind:"undo"} as never);},remote:undefined as undefined|((start:number,end:number,text:string)=>Promise<unknown>)};
}
function shared(ui?:typeof uiDe){
 const s=store();
 const raw={descriptor_json:()=>JSON.stringify({format:"breditor/shared-rich-owner",abiVersion:1,modelVersion:12,journalVersion:13,richLanguageVersion:2}),
  observe:()=>{const frozen=JSON.stringify({...s.view(),format:"breditor/shared-rich-view"});return {view_json:()=>frozen,free:()=>{}};},free:vi.fn(),
  set_selection:(_o:unknown,json:string)=>{s.select(JSON.parse(json) as RichSelection|null);return true;},
  replace_plain_text:vi.fn((_o:unknown,json:string,text:string)=>{s.select(JSON.parse(json) as RichSelection);s.replaceSelection(text);return true;}),
  insert_plain_text:vi.fn((_o:unknown,text:string)=>{s.replaceSelection(text);return true;}),
  undo_observed:()=>s.undo(),redo_observed:()=>false,
  receive_frame:(frame:string)=>{const {start,end,text}=JSON.parse(frame) as {start:number;end:number;text:string};s.remote(start,end,text);return true;},
  copy_clipboard:()=>JSON.stringify(transfer()),
 };
 const core=new SharedRichEditor(raw as unknown as SharedRustOwner);
 const host=document.createElement("div");document.body.append(host);
 const dom=new SharedDomEditor(host,{core,toolbar:[],inlinePresentation:publishedPresentation(catalog,recipes),...(ui?{ui}:{})} as never);
 return {s,dom,host,select:(selection:RichSelection)=>{dom.select(selection);},undo:()=>{dom.surface.dispatchEvent(new KeyboardEvent("keydown",{key:"z",ctrlKey:true,bubbles:true,cancelable:true}));},
  remote:(start:number,end:number,text:string)=>core.receiveFrame(JSON.stringify({start,end,text}))};
}
const key=(surface:HTMLElement,name:string,extra:KeyboardEventInit={})=>{const event=new KeyboardEvent("keydown",{key:name,bubbles:true,cancelable:true,...extra});surface.dispatchEvent(event);return event;};
const input=(surface:HTMLElement,inputType:string,data?:string)=>{const event=new InputEvent("beforeinput",{inputType,...(data===undefined?{}:{data}),bubbles:true,cancelable:true});surface.dispatchEvent(event);return event;};
const notes=(host:HTMLElement)=>[...host.querySelectorAll("section[data-rich-footnotes] li")].map(li=>li.id);
afterEach(()=>{document.getSelection()?.removeAllRanges();document.body.replaceChildren();vi.restoreAllMocks();});

for(const [mode,open] of [["local",local],["shared",shared]] as const){
 describe(`${mode}: footnote deletion guard`,()=>{
  it("Backspace right after a reference selects its anchor and announces it; the next Backspace deletes it as one Undo step",()=>{
   const f=open();f.select(caret(6));
   const first=key(f.dom.surface,"Backspace");
   expect(first.defaultPrevented).toBe(true);
   expect(f.s.view().selection).toMatchObject({kind:"text",anchor:{block:"a",offset:"5"},focus:{block:"a",offset:"6"}});
   expect(f.dom.status.textContent).toBe("Footnote 1 selected; press again to delete it");
   expect(textOf(f.s.runs())).toBe("Claims, and x end");expect(f.s.publications()).toBe(0);
   // The second key is not intercepted: the ordinary deletion path removes the selected anchor.
   const second=key(f.dom.surface,"Backspace");expect(second.defaultPrevented).toBe(false);
   input(f.dom.surface,"deleteContentBackward");
   expect(textOf(f.s.runs())).toBe("Claim, and x end");expect(f.s.publications()).toBe(1);
   expect(f.dom.status.textContent).toBe("Footnote 1 deleted");
   expect(notes(f.host)).toEqual(["breditor-fn-1"]);
   // One Undo restores the anchor and its note together.
   f.undo();
   expect(f.s.runs()).toEqual(initialRuns());expect(notes(f.host)).toEqual(["breditor-fn-1","breditor-fn-2"]);
   f.dom.dispose();
  });
  it("Delete right before a reference selects its anchor first",()=>{
   const f=open();f.select(caret(12));
   expect(key(f.dom.surface,"Delete").defaultPrevented).toBe(true);
   expect(f.s.view().selection).toMatchObject({anchor:{offset:"12"},focus:{offset:"13"}});
   expect(f.dom.status.textContent).toBe("Footnote 2 selected; press again to delete it");
   // Away from references, and with modifiers, keys keep their ordinary behavior.
   f.select(caret(3));expect(key(f.dom.surface,"Backspace").defaultPrevented).toBe(false);
   f.select(caret(6));expect(key(f.dom.surface,"Backspace",{altKey:true}).defaultPrevented).toBe(false);
   f.select(range(0,6));expect(key(f.dom.surface,"Backspace").defaultPrevented).toBe(false);
   expect(f.s.publications()).toBe(0);f.dom.dispose();
  });
  it("announces removals when typing replaces a selection and when cutting, without blocking the edit",()=>{
   const f=open();f.select(range(4,6));
   input(f.dom.surface,"insertText","X");
   expect(textOf(f.s.runs())).toBe("ClaiX, and x end");expect(f.dom.status.textContent).toBe("Footnote 1 deleted");
   f.undo();f.select(range(0,14));
   f.dom.surface.dispatchEvent(clipboardEvent("cut"));
   expect(textOf(f.s.runs())).toBe("end");expect(f.dom.status.textContent).toBe("2 footnotes deleted");
   expect(f.host.querySelector("section[data-rich-footnotes]")).toBeNull();
   f.undo();expect(f.s.runs()).toEqual(initialRuns());f.dom.dispose();
  });
  it("localizes the announcements",()=>{
   const f=open(uiDe);f.select(caret(6));key(f.dom.surface,"Backspace");
   expect(f.dom.status.textContent).toBe("Fußnote 1 ausgewählt; erneut drücken, um sie zu löschen");
   input(f.dom.surface,"deleteContentBackward");expect(f.dom.status.textContent).toBe("Fußnote 1 gelöscht");f.dom.dispose();
  });
  if(mode==="shared")it("does not announce a remote peer's deletion",async()=>{
   const f=open();f.select(caret(0));const before=f.dom.status.textContent;
   await f.remote!(4,7,"");
   expect(textOf(f.s.runs())).toBe("Clai and x end");expect(notes(f.host)).toEqual(["breditor-fn-1"]);
   expect(f.dom.status.textContent).not.toContain("deleted");expect(f.dom.status.textContent).not.toBe("");void before;
   f.dom.dispose();
  });
 });
}
