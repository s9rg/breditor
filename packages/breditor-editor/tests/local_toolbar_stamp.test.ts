import {afterEach,expect,it,vi} from "vitest";
import {RichDomEditor} from "../../breditor-experimental-rich-content/src/controller.js";
import type {ToolbarControl} from "../../breditor-experimental-rich-content/src/actions.js";
import type {RichCommand,RichCommandOutcome,RichCoreEditor,RichView} from "../../breditor-experimental-rich-content/src/core.js";

const point=()=>({block:"first",offset:"0",affinity:"after" as const});
const paragraph=(id:string,text:string)=>({kind:"element",type:"breditor/paragraph",entityId:null,
 properties:{"breditor/block-id":id},children:[{kind:"text",text,formats:[]}]});
function documentFixture(text:string,paragraphs:number):string {
 return JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"test/toolbar-stamp",version:1},
  schemaFingerprint:"fixture",root:{kind:"element",type:"breditor/document",entityId:null,
   properties:{"breditor/block-id":"root"},children:[paragraph("first",text),
    ...Array.from({length:paragraphs},(_,index)=>paragraph(`tail-${index}`,"word ".repeat(800)))]}});
}
function fixture(paragraphs=0){
 const selection={kind:"text" as const,anchor:point(),focus:point()};
 const state:RichView={format:"breditor/rich-view",formatVersion:1,revision:"1",documentJson:documentFixture("seed",paragraphs),
  selection,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:100,grid:null,tables:[]};
 const history:string[]=[],errors:unknown[]=[],host=document.createElement("div");
 let text="seed";
 const core={view:()=>({...state}),dispose:()=>{},execute:vi.fn((command:RichCommand,revision:string):RichCommandOutcome=>{
  expect(revision).toBe(state.revision);
  if(command.kind==="setSelection"){state.selection=command.selection;return "selection";}
  if(command.kind!=="insertPlainText"&&command.kind!=="undo")throw Error(`Unexpected fixture command ${command.kind}`);
  if(command.kind==="insertPlainText"){history.push(text);text=command.text+text;}
  else text=history.pop()!;
  state.documentJson=documentFixture(text,paragraphs);
  state.revision=String(Number(state.revision)+1);
  return command.kind==="undo"?"undo":"content";
 })};
 const toolbar:ToolbarControl[]=[{id:"label",label:"Label",fields:[{id:"text",label:"Text",type:"text"}],
  enabled:()=>true,command:(_context,_value,fields)=>({kind:"insertPlainText",text:fields.text??""})}];
 document.body.append(host);
 const editor=new RichDomEditor(host,{core:core as unknown as RichCoreEditor,toolbar,onError:error=>errors.push(error)});
 const panel=editor.toolbar.querySelector("details")!;
 const field=panel.querySelector("input")!,apply=panel.querySelector("button")!;
 const draft=(value:string)=>{panel.open=true;field.value=value;field.dispatchEvent(new Event("input",{bubbles:true}));};
 const escape=()=>field.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));
 return {editor,state,selection,core,errors,panel,apply,field,draft,escape};
}
afterEach(()=>{vi.restoreAllMocks();document.body.replaceChildren();});

it("does not serialize the large document string for clean toolbar refreshes during edit, paste and Undo",()=>{
 const serialize=vi.spyOn(JSON,"stringify"),f=fixture(64);
 try{
  const baseline=f.state.documentJson;
  expect(baseline.length).toBeGreaterThan(256_000);
  const type=new InputEvent("beforeinput",{inputType:"insertText",data:"X",bubbles:true,cancelable:true});
  f.editor.surface.dispatchEvent(type);
  expect(type.defaultPrevented).toBe(true);
  expect(f.editor.surface.textContent?.startsWith("Xseed")).toBe(true);
  f.editor.pasteText("Y");
  expect(f.editor.surface.textContent?.startsWith("YXseed")).toBe(true);
  expect(f.editor.execute({kind:"undo"},false)).toBe("undo");
  expect(f.editor.surface.textContent?.startsWith("Xseed")).toBe(true);
  expect(f.editor.execute({kind:"undo"},false)).toBe("undo");
  f.editor.refreshControls();
  expect(f.state.documentJson).toBe(baseline);
  expect(f.errors).toEqual([]);
  const wholeDocumentSerializations=serialize.mock.calls.filter(([value])=>{
   const text=typeof value==="string"?value:value?.documentJson;
   return typeof text==="string"&&text.length>256_000;
  }).length;
  expect(wholeDocumentSerializations).toBe(0);
 }finally{f.editor.dispose();}
});

it("keeps the draft on a fresh equal observation and applies it through the guarded command",()=>{
 const f=fixture();
 try{
  f.draft("Label ");
  f.editor.refreshControls();
  expect(f.panel.hasAttribute("data-stale")).toBe(false);
  expect(f.field.value).toBe("Label ");
  f.apply.click();
  expect(f.core.execute).toHaveBeenCalledOnce();
  expect(f.core.execute).toHaveBeenCalledWith({kind:"insertPlainText",text:"Label "},"1");
  expect(f.errors).toEqual([]);
 }finally{f.editor.dispose();}
});

it("holds a stale draft across a nested same-revision change and Escape resets it",()=>{
 const f=fixture();
 try{
  f.draft("Draft");
  f.selection.focus.offset="1";
  f.editor.refreshControls();
  expect(f.panel.hasAttribute("data-stale")).toBe(true);
  expect(f.field.value).toBe("Draft");
  f.apply.click();
  expect(f.errors).toEqual([expect.objectContaining({message:expect.stringContaining("stale")})]);
  expect(f.core.execute).not.toHaveBeenCalled();
  f.escape();
  expect(f.panel.hasAttribute("data-stale")).toBe(false);
  expect(f.field.value).toBe("");
  f.draft("Fresh");
  f.apply.click();
  expect(f.core.execute).toHaveBeenCalledWith({kind:"insertPlainText",text:"Fresh"},"1");
 }finally{f.editor.dispose();}
});

it.each(["document", "read-only", "revision"] as const)("refuses Apply when the fresh owner view changed in %s before a refresh",change=>{
 const f=fixture();
 try{
  f.draft("Draft");
  if(change==="document")f.state.documentJson=documentFixture("edit",0);
  if(change==="read-only")f.state.readOnly=true;
  if(change==="revision")f.state.revision="2";
  const current=f.state.documentJson;
  expect(f.panel.hasAttribute("data-stale")).toBe(false);
  f.apply.click();
  expect(f.errors).toEqual([expect.objectContaining({message:expect.stringContaining("stale")})]);
  expect(f.core.execute).not.toHaveBeenCalled();
  expect(f.state.documentJson).toBe(current);
  expect(f.field.value).toBe("Draft");
  expect(f.panel.hasAttribute("data-stale")).toBe(true);
  expect(f.apply.disabled).toBe(change==="read-only");
 }finally{f.editor.dispose();}
});
