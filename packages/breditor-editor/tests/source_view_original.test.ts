import {afterEach,describe,expect,it,vi} from "vitest";
import {mountRichEditor} from "../../breditor-experimental-rich-content/src/controller.js";
import {mountRichSourceView} from "../../breditor-experimental-rich-content/src/source_view.js";
import {createRichSourceViewControl} from "../../breditor-experimental-rich-content/src/source_view_control.js";
import type {RichDomEditor} from "../../breditor-experimental-rich-content/src/controller.js";
import type {ToolbarControl} from "../../breditor-experimental-rich-content/src/actions.js";
import {requireClipboardInterchange} from "../../breditor-experimental-rich-content/src/clipboard_interchange.js";
import type {RichCoreEditor,RichView,RichSelection,RichCommand} from "../../breditor-experimental-rich-content/src/core.js";
import {createRichInterchange} from "../../breditor-interchange/src/index.js";
// HTML source view over an ordinary (original selection family) local editor: the real bounded interchange
// sanitizer over a stub native owner whose whole-document replacement and Undo are stubbed. The release-Wasm
// native replacement is covered by crates/breditor-wasm/tests/rich_document_replace.rs and the rich-browser spec.
type Json={kind:string;type?:string;properties?:Record<string,unknown>;children?:Json[];text?:string;entityId?:unknown;formats?:unknown[]};
const schema={name:"test/source-view-original",version:1};
const seedRoot=():Json=>({kind:"element",type:"breditor/document",properties:{"breditor/document-id":"room"},children:[{kind:"element",type:"breditor/paragraph",properties:{"breditor/block-id":"a"},children:[{kind:"text",text:"Seed text",formats:[]}]}]});
const caret=(offset:string):RichSelection=>({kind:"text",anchor:{block:"a",offset,affinity:"after"},focus:{block:"a",offset,affinity:"after"}} as RichSelection);
function rekey(node:Json,prefix:string,counter:{n:number}):Json{const out:Json={...node};delete out.entityId;if(out.properties?.["breditor/block-id"]!==undefined)out.properties={...out.properties,"breditor/block-id":`${prefix}:${counter.n++}`};if(out.children)out.children=out.children.map(c=>rekey(c,prefix,counter));return out;}
function fixture({readOnly=false,adapter=true,native=true,controls}:{readOnly?:boolean;adapter?:boolean;native?:boolean;controls?:(dom:()=>RichDomEditor)=>readonly ToolbarControl[]}={}){
 let revision=1,selection:RichSelection|null=caret("4"),policy=readOnly,root=seedRoot(),undo=0;
 const history:{root:Json;selection:RichSelection|null}[]=[];
 const calls:{kind:string;data:Record<string,unknown>}[]=[],errors:unknown[]=[];
 const check=(expected?:string)=>{if(expected!==undefined&&expected!==String(revision))throw Error("stale native guard");};
 const documentJson=()=>JSON.stringify({schema,schemaFingerprint:"native fixture",root});
 const view=():RichView=>({format:"breditor/rich-view",formatVersion:1,revision:String(revision),documentJson:documentJson(),selection,pendingFormatsJson:null,undoDepth:undo,redoDepth:0,historyCapacity:100,tables:[],grid:null,...(policy?{readOnly:true}:{})});
 const transfer=(kind:"text"|"flow"|"grid",documentRoot:unknown)=>({format:"breditor/rich-clipboard-transfer" as const,formatVersion:1 as const,kind,structuredJson:JSON.stringify({kind,document:{root:documentRoot}}),plainText:""});
 const core={selectionPolicy:()=>"original" as const,view,documentJson,checkpointJson:()=>JSON.stringify(view()),supportsReadOnly:()=>true,closeTypingGroup:()=>false,
  supportsClipboardInterchange:()=>true,
  admitClipboardRoot:vi.fn((kind:"text"|"flow"|"grid",rootJson:string)=>transfer(kind,JSON.parse(rootJson))),
  validateClipboard:(json:string)=>{const parsed=JSON.parse(json) as {kind:"text"|"flow"|"grid"};return{...transfer(parsed.kind,null),structuredJson:json};},
  setReadOnly:(value:boolean,expected?:string)=>{check(expected);policy=value;revision++;return true;},
  clipboard:()=>null,inlineFormatState:()=>{throw Error("Wrong read family");},
  ...(native?{
   supportsDocumentReplace:()=>true,
   // A pure read: no selection is required, read or changed.
   copyWholeDocument:()=>{calls.push({kind:"copy",data:{}});return transfer("flow",root);},
   replaceDocumentClipboard:(clipboardJson:string,prefix:string,expected?:string)=>{check(expected);if(policy)throw Error("native read-only");if(clipboardJson.includes("native-refusal"))throw Error("native rich admission");calls.push({kind:"replace",data:{clipboardJson,prefix}});history.push({root,selection});const parsed=JSON.parse(clipboardJson) as {document:{root:Json}};root=rekey(parsed.document.root,prefix,{n:0});root.properties={"breditor/document-id":"room"};selection={kind:"text",anchor:{block:`${prefix}:0`,offset:"0",affinity:"after"},focus:{block:`${prefix}:0`,offset:"0",affinity:"after"}} as RichSelection;undo++;revision++;return "content" as const;},
  }:{}),
  execute:vi.fn((command:RichCommand,expected?:string)=>{check(expected);if(command.kind==="undo"){const last=history.pop()!;root=last.root;selection=last.selection;undo--;revision++;return "undo";}if(command.kind==="setSelection"){selection=command.selection;revision++;return "selection";}throw Error("unexpected command");}),dispose:vi.fn()};
 const real=createRichInterchange(core as never),importHtml=vi.fn(real.importHtml);
 const interchange=adapter?requireClipboardInterchange({...real,importHtml},core as never):undefined;
 const host=document.createElement("div"),panelRoot=document.createElement("div");document.body.append(host,panelRoot);
 let mounted:RichDomEditor|undefined;
 const dom=mountRichEditor(host,{core:core as unknown as RichCoreEditor,toolbar:controls?controls(()=>mounted!):[],onError:e=>errors.push(e),...(interchange?{clipboardInterchange:interchange}:{})});
 mounted=dom;
 return{core,dom,host,panelRoot,calls,errors,importHtml,root:()=>root,revision:()=>String(revision)};
}
const q=<T extends Element>(root:ParentNode,selector:string)=>root.querySelector<T>(selector)!;
const action=(root:ParentNode,name:string)=>q<HTMLButtonElement>(root,`[data-source-action=${name}]`);
const typeSource=(root:ParentNode,value:string)=>{const text=q<HTMLTextAreaElement>(root,"[data-source-text]");text.value=value;text.dispatchEvent(new Event("input",{bubbles:true}));};
afterEach(()=>{document.body.replaceChildren();vi.restoreAllMocks();});
describe("HTML source view over an ordinary (original selection) local editor",()=>{
 it("exports without touching the selection and applies one whole-document replacement Undo restores",()=>{
  const t=fixture(),onApply=vi.fn(),view=mountRichSourceView(t.panelRoot,t.dom.documentSource(),{onApply});
  const revision=t.revision();
  action(t.panelRoot,"open").click();
  const text=q<HTMLTextAreaElement>(t.panelRoot,"[data-source-text]");
  expect(text.value).toBe(`<p style="white-space:pre-wrap">Seed text</p>`);
  // No selection-only publication: the revision and the caret are unchanged, and the guard is that revision.
  expect(t.revision()).toBe(revision);expect(t.core.view().selection).toEqual(caret("4"));
  expect(view.state()).toMatchObject({open:true,stale:false,revision});
  typeSource(t.panelRoot,"<h2>Title</h2><p>New <strong>body</strong></p>");
  action(t.panelRoot,"review").click();expect(t.calls.map(c=>c.kind)).toEqual(["copy"]);
  action(t.panelRoot,"apply").click();
  expect(t.calls.map(c=>c.kind)).toEqual(["copy","replace"]);expect(t.calls[1]!.data["prefix"]).toEqual(expect.any(String));
  expect(t.core.view().undoDepth).toBe(1);expect(onApply).toHaveBeenCalledWith("content");expect(view.state().open).toBe(false);
  expect(t.host.querySelector("h2")?.textContent).toBe("Title");expect(t.host.querySelector("strong")?.textContent).toBe("body");
  expect(t.core.view().selection?.kind).toBe("text");
  t.dom.execute({kind:"undo"});
  expect(t.core.view().undoDepth).toBe(0);expect(t.host.textContent).toContain("Seed text");expect(t.core.view().selection).toEqual(caret("4"));
  view.dispose();t.dom.dispose();
 });
 it("strips executable content before any mutation and stores none of it",()=>{
  const t=fixture(),view=mountRichSourceView(t.panelRoot,t.dom.documentSource());view.open();
  view.setSource(`<p onclick="alert(1)">Hi</p><script>alert(3)</script><p><a href="javascript:alert(4)">bad</a></p>`);
  const preview=view.review()!;expect(preview.applicable).toBe(true);expect(t.calls.map(c=>c.kind)).toEqual(["copy"]);
  expect(preview.losses.map(n=>n.code)).toEqual(expect.arrayContaining(["removed-content","unsupported-attribute","unsafe-link"]));
  view.apply();const stored=JSON.stringify(t.root());for(const forbidden of ["alert","onclick","script","javascript:"])expect(stored).not.toContain(forbidden);
  view.dispose();t.dom.dispose();
 });
 it("refuses a stale apply after any revision change",()=>{
  const t=fixture(),source=t.dom.documentSource(),read=source.readDocumentSource();
  const preview=source.previewDocumentSource("<p>Mine</p>",read);
  t.dom.execute({kind:"setSelection",selection:caret("1")} as RichCommand);
  expect(()=>source.applyDocumentSource(preview)).toThrow(/changed after the source view opened/);
  expect(t.calls.map(c=>c.kind)).toEqual(["copy"]);t.dom.dispose();
 });
 it("is view-only while read-only and refuses review and apply",()=>{
  const t=fixture({readOnly:true}),source=t.dom.documentSource(),read=source.readDocumentSource();
  expect(read.readOnly).toBe(true);
  expect(()=>source.previewDocumentSource("<p>x</p>",read)).toThrow("This document is read-only; its source can be viewed but not applied");
  const view=mountRichSourceView(t.panelRoot,source);view.open();
  expect(q<HTMLTextAreaElement>(t.panelRoot,"[data-source-text]").readOnly).toBe(true);
  expect(action(t.panelRoot,"review").hidden).toBe(true);expect(action(t.panelRoot,"apply").hidden).toBe(true);
  expect(t.calls.some(c=>c.kind==="replace")).toBe(false);view.dispose();t.dom.dispose();
 });
 it("keeps the document, selection and draft when the native replacement refuses",()=>{
  const t=fixture(),view=mountRichSourceView(t.panelRoot,t.dom.documentSource());view.open();
  view.setSource("<p>native-refusal</p>");view.review();const revision=t.revision();
  expect(()=>view.apply()).toThrow("native rich admission");
  expect(t.revision()).toBe(revision);expect(t.core.view().selection).toEqual(caret("4"));expect(view.source()).toBe("<p>native-refusal</p>");
  view.dispose();t.dom.dispose();
 });
 it("needs the interchange adapter and a native owner with whole-document replacement",()=>{
  const none=fixture({adapter:false});
  expect(none.dom.documentSource().sourceState().available).toBe(false);
  expect(()=>none.dom.documentSource().readDocumentSource()).toThrow("explicit clipboard interchange adapter");none.dom.dispose();
  const old=fixture({native:false});
  expect(()=>old.dom.documentSource()).toThrow("whole-document replacement");old.dom.dispose();
 });
 it("toggles from a toolbar control: open exports, Apply is one replacement and one Undo step",()=>{
  const t=fixture({controls:dom=>[createRichSourceViewControl<"original">(()=>dom().documentSource())]});
  const container=q<HTMLDetailsElement>(t.dom.toolbar,'[data-rich-control="breditor-source-view"]');
  container.open=true;container.dispatchEvent(new Event("toggle"));
  const text=q<HTMLTextAreaElement>(container,"[data-source-text]");expect(text.value).toBe(`<p style="white-space:pre-wrap">Seed text</p>`);
  typeSource(container,"<p>Changed</p>");action(container,"review").click();action(container,"apply").click();
  expect(t.calls.filter(c=>c.kind==="replace")).toHaveLength(1);expect(container.open).toBe(false);expect(t.core.view().undoDepth).toBe(1);
  t.dom.dispose();
 });
});
