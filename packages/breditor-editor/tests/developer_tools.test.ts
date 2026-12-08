// Presentation extensions and the developer inspector (V1 catalog cases extension-renderer-and-decoration-isolation
// and editor-developer-inspector-projections). Decorations follow the document state on an inert overlay, never
// write the document, isolate a failing callback and dispose cleanly; the inspector projects revision, selection,
// structural data, rendered text and command state read-only, and detaching it publishes nothing.
import {afterEach,describe,expect,it,vi} from "vitest";
import {RichDomEditor} from "../../breditor-experimental-rich-content/src/controller.js";
import {attachRichInspector,mountRichDecorations,type RichDecorationState} from "../../breditor-experimental-rich-content/src/developer_tools.js";
import type {RichCoreEditor,RichView,RichCommand} from "../../breditor-experimental-rich-content/src/core.js";

type Run={kind:"text";text:string;formats:never[]};
const paragraph=(id:string,text:string)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:text?[{kind:"text",text,formats:[]} as Run]:[]});
function editor(toolbar:unknown[]=[]){
 let revision=1,blocks=[paragraph("a","Alpha"),paragraph("b",""),paragraph("c","Gamma")];
 const view=():RichView=>({format:"breditor/rich-view",formatVersion:1,revision:String(revision),documentJson:JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"test/tools",version:1},schemaFingerprint:"fixture",root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:blocks}}),
  selection:{kind:"text",anchor:{block:"a",offset:"1",affinity:"after"},focus:{block:"a",offset:"1",affinity:"after"}},pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:100,grid:null,tables:[]} as unknown as RichView);
 const executed:RichCommand[]=[];
 const core={view,supportsReadOnly:()=>true,closeTypingGroup:vi.fn(()=>false),dispose:vi.fn(),
  execute:vi.fn((command:RichCommand)=>{executed.push(command);if((command as {kind:string}).kind==="testEdit"){blocks=[paragraph("a","Alpha!"),...blocks.slice(1)];}revision++;return "content";})} as unknown as RichCoreEditor;
 const host=document.createElement("div");document.body.append(host);
 const dom=new RichDomEditor(host,{core,toolbar:toolbar as never,onError:()=>{}});
 return {dom,core,executed,host,edit:()=>dom.execute({kind:"testEdit"} as unknown as RichCommand)};
}
const frame=()=>new Promise(resolve=>setTimeout(resolve,40));
afterEach(()=>{document.body.replaceChildren();});

describe("mountRichDecorations",()=>{
 it("paints decorations from document state on an inert overlay and never writes the document",async()=>{
  const {dom,core,executed}=editor(),seen:RichDecorationState[]=[];
  const before=core.view().documentJson;
  const layer=mountRichDecorations(dom,{decorate:state=>{seen.push(state);return state.blocks.filter(block=>!block.text).map(block=>({block:block.id,kind:"placeholder" as const,label:"Type here"}));}});
  try{
   expect(seen[0]!.blocks.map(block=>[block.id,block.text])).toEqual([["a","Alpha"],["b",""],["c","Gamma"]]);
   expect(layer.state()).toMatchObject({revision:"1",failed:false,decorations:[{block:"b",kind:"placeholder",label:"Type here"}]});
   expect(layer.layer.getAttribute("aria-hidden")).toBe("true");expect(layer.layer.hasAttribute("inert")).toBe(true);
   expect(dom.surface.contains(layer.layer)).toBe(false);
   expect(core.view().documentJson).toBe(before);expect(executed).toEqual([]);
   // A publication re-derives the decorations for the new revision.
   dom.execute({kind:"setPendingFormats",formats:[]} as unknown as RichCommand);await frame();
   expect(seen.at(-1)!.revision).toBe("2");
  }finally{layer.dispose();dom.dispose();}
 });
 it("isolates a throwing or invalid callback: cleared layer, one report per revision, commands keep working",async()=>{
  const {dom,executed}=editor(),errors:unknown[]=[];let mode:"throw"|"invalid"|"ok"="throw";
  const good=mountRichDecorations(dom,{decorate:()=>[{block:"a",kind:"highlight"}]});
  const bad=mountRichDecorations(dom,{onError:error=>errors.push(error),decorate:()=>{if(mode==="throw")throw new Error("boom");if(mode==="invalid")return [{block:"missing",kind:"highlight"}];return [{block:"c",kind:"highlight",tone:"warning"}];}});
  try{
   expect(bad.state()).toMatchObject({failed:true,decorations:[]});expect(errors).toHaveLength(1);
   bad.refresh();expect(errors).toHaveLength(2);
   // The other layer and the command path are unaffected.
   expect(good.state()).toMatchObject({failed:false,decorations:[{block:"a",kind:"highlight"}]});
   dom.execute({kind:"setPendingFormats",formats:[]} as unknown as RichCommand);expect(executed).toHaveLength(1);
   mode="invalid";bad.refresh();expect(bad.state().failed).toBe(true);expect(String(errors.at(-1))).toMatch(/names no current text block/);
   mode="ok";bad.refresh();expect(bad.state()).toMatchObject({failed:false,decorations:[{block:"c",kind:"highlight",tone:"warning"}]});
  }finally{good.dispose();bad.dispose();dom.dispose();}
 });
 it("refuses unsafe or unbounded decoration output",()=>{
  const {dom}=editor(),errors:unknown[]=[];
  for(const output of [[{block:"a",kind:"placeholder"}],[{block:"a",kind:"highlight",label:"x\u0007"}],[{block:"a",kind:"highlight",extra:1}],Array.from({length:257},()=>({block:"a",kind:"highlight"})),{}]){
   const layer=mountRichDecorations(dom,{onError:error=>errors.push(error),decorate:()=>output as never});
   expect(layer.state().failed,JSON.stringify(output).slice(0,60)).toBe(true);layer.dispose();
  }
  expect(errors).toHaveLength(5);dom.dispose();
 });
 it("dispose removes this layer only and its listeners; disposing the editor disposes its layers",()=>{
  const one=editor(),two=editor();
  const a=mountRichDecorations(one.dom,{decorate:()=>[]}),b=mountRichDecorations(two.dom,{decorate:()=>[]});
  a.dispose();a.dispose();
  expect(a.layer.isConnected).toBe(false);expect(a.state().disposed).toBe(true);expect(b.layer.isConnected).toBe(true);
  two.dom.dispose();expect(b.layer.isConnected).toBe(false);expect(b.state().disposed).toBe(true);
  one.dom.dispose();
 });
});

describe("attachRichInspector",()=>{
 const shout={id:"x-shout",label:"Shout",enabled:()=>true,command:()=>({kind:"testEdit"}) as unknown as RichCommand};
 it("projects revision, selection, structure, rendered text and command state, then follows publications",()=>{
  const {dom,executed,edit}=editor([shout]),updates:string[]=[];
  const inspector=attachRichInspector(dom,{onUpdate:snapshot=>updates.push(snapshot.revision)});
  try{
   const first=inspector.snapshot();
   expect(first).toMatchObject({revision:"1",readOnly:false,selection:{kind:"text",anchor:{block:"a",offset:"1"}},differences:[],controls:[{id:"x-shout",rendered:true,enabled:true,pressed:null}]});
   expect(first.blocks.map(block=>[block.id,block.model,block.rendered,block.matches])).toEqual([["a","Alpha","Alpha",true],["b","","",true],["c","Gamma","Gamma",true]]);
   expect((first.document as {root:{children:unknown[]}}).root.children).toHaveLength(3);
   edit();
   expect(updates.at(-1)).toBe("2");expect(inspector.snapshot().blocks[0]).toMatchObject({model:"Alpha!",rendered:"Alpha!",matches:true});
   expect(executed).toHaveLength(1);
  }finally{inspector.detach();dom.dispose();}
 });
 it("reports a difference between the model and the rendering without editing either",()=>{
  const {dom,core}=editor();const inspector=attachRichInspector(dom);
  try{
   const before=core.view().documentJson;
   dom.surface.querySelector<HTMLElement>('[data-rich-text="c"]')!.textContent="Tampered";
   const snapshot=inspector.snapshot();
   expect(snapshot.differences).toEqual(["c"]);expect(snapshot.blocks[2]).toMatchObject({model:"Gamma",rendered:"Tampered",matches:false});
   expect(core.view().documentJson).toBe(before);
  }finally{inspector.detach();dom.dispose();}
 });
 it("detaching removes the subscription, publishes nothing and leaves another editor's inspector working",()=>{
  const one=editor(),two=editor(),updates:string[]=[];
  const a=attachRichInspector(one.dom,{onUpdate:()=>updates.push("a")}),b=attachRichInspector(two.dom,{onUpdate:()=>updates.push("b")});
  a.detach();a.detach();expect(a.attached).toBe(false);expect(()=>a.snapshot()).toThrow("detached");
  one.edit();two.edit();
  expect(updates).toEqual(["b"]);expect(one.executed).toHaveLength(1);
  expect(b.snapshot().revision).toBe("2");
  b.detach();one.dom.dispose();two.dom.dispose();
 });
});
