import {afterEach,describe,expect,it,vi} from "vitest";
import {mountDocumentRichEditor} from "../../breditor-experimental-rich-content/src/controller.js";
import {mountRichSourceView,openRichSourceDialog} from "../../breditor-experimental-rich-content/src/source_view.js";
import {tokenizeRichSource,completionPrefix,richSourceAdmittedTags} from "../../breditor-experimental-rich-content/src/source_editor_aids.js";
import {createRichSourceViewControl} from "../../breditor-experimental-rich-content/src/source_view_control.js";
import type {RichDomEditor} from "../../breditor-experimental-rich-content/src/controller.js";
import type {ToolbarControl} from "../../breditor-experimental-rich-content/src/actions.js";
import {RICH_DOCUMENT_SOURCE_MAX_BYTES} from "../../breditor-experimental-rich-content/src/source_view_types.js";
import {withoutTrailingEmptyParagraph} from "../../breditor-experimental-rich-content/src/source_view_host.js";
import {requireClipboardInterchange} from "../../breditor-experimental-rich-content/src/clipboard_interchange.js";
import type {RichDocumentCoreEditor,RichDocumentView,RichDocumentSelection,RichCommand} from "../../breditor-experimental-rich-content/src/core.js";
import {createRichInterchange} from "../../breditor-interchange/src/index.js";
// The real bounded interchange sanitizer runs over a stub native owner. Native admission, re-keying and
// exact Undo are stubbed here; experiments/rich-browser/source-view.spec.mjs proves them on release Wasm.
type Json={kind:string;type?:string;properties?:Record<string,unknown>;children?:Json[];text?:string;entityId?:unknown;formats?:unknown[]};
const schema={name:"test/source-view",version:1};
const seedRoot=():Json=>({kind:"element",type:"breditor/document",properties:{"breditor/document-id":"room"},children:[{kind:"element",type:"breditor/paragraph",properties:{"breditor/block-id":"a"},children:[{kind:"text",text:"Seed text",formats:[]}]}]});
function rekey(node:Json,prefix:string,counter:{n:number}):Json{const out:Json={...node};delete out.entityId;if(out.properties?.["breditor/block-id"]!==undefined)out.properties={...out.properties,"breditor/block-id":`${prefix}:${counter.n++}`};if(out.children)out.children=out.children.map(c=>rekey(c,prefix,counter));return out;}
function fixture({readOnly=false,adapter=true,controls}:{readOnly?:boolean;adapter?:boolean;controls?:(dom:()=>RichDomEditor<"document-v1">)=>readonly ToolbarControl<"document-v1">[]}={}){
 let revision=1,selection:RichDocumentSelection|null=null,policy=readOnly,root=seedRoot(),undo=0;
 const calls:{kind:string;data:Record<string,unknown>}[]=[],errors:unknown[]=[];
 const check=(expected?:string)=>{if(expected!==undefined&&expected!==String(revision))throw Error("stale native guard");};
 const documentJson=()=>JSON.stringify({schema,schemaFingerprint:"native fixture",root});
 const view=():RichDocumentView=>({format:"breditor/rich-document-view",formatVersion:1,revision:String(revision),documentJson:documentJson(),selection,pendingFormatsJson:null,undoDepth:undo,redoDepth:0,historyCapacity:100,tables:[],grid:null,...(policy?{readOnly:true}:{})});
 const transfer=(kind:"text"|"flow"|"grid",documentRoot:unknown)=>({format:"breditor/rich-clipboard-transfer" as const,formatVersion:1 as const,kind,structuredJson:JSON.stringify({kind,document:{root:documentRoot}}),plainText:""});
 const core={selectionPolicy:()=>"document-v1",view,documentJson,checkpointJson:()=>JSON.stringify(view()),supportsDocumentSelection:()=>true,supportsDocumentClipboard:()=>true,supportsDocumentNavigation:()=>true,supportsGeneralRanges:()=>true,supportsGeneralCopy:()=>true,supportsGeneralInlinePaste:()=>true,supportsGeneralFlowPaste:()=>true,supportsGeneralParagraph:()=>true,supportsReadOnly:()=>true,closeTypingGroup:()=>false,
  supportsClipboardInterchange:()=>true,
  admitClipboardRoot:vi.fn((kind:"text"|"flow"|"grid",rootJson:string)=>transfer(kind,JSON.parse(rootJson))),
  validateClipboard:(json:string)=>{const parsed=JSON.parse(json) as {kind:"text"|"flow"|"grid"};return{...transfer(parsed.kind,null),structuredJson:json};},
  setReadOnly:(value:boolean,expected?:string)=>{check(expected);policy=value;revision++;return true;},
  selectDocument:(expected?:string)=>{check(expected);selection={kind:"document"};revision++;return "selection" as const;},
  collapseDocumentSelection:(_side:string,expected?:string)=>{check(expected);selection=null;revision++;return "selection" as const;},
  copyDocument:()=>selection?.kind==="document"?transfer("flow",root):null,
  generalClipboard:()=>null,clipboard:()=>null,inlineFormatState:()=>{throw Error("Wrong read family");},
  replaceDocumentPlainText:(paragraph:string,text:string,expected?:string)=>{check(expected);if(policy)throw Error("native read-only");calls.push({kind:"plain",data:{paragraph,text}});root={...root,children:[{kind:"element",type:"breditor/paragraph",properties:{"breditor/block-id":paragraph},children:text?[{kind:"text",text,formats:[]}]:[]}]};undo++;revision++;return "content" as const;},
  replaceDocumentTypingText:()=>{throw Error("not used");},
  pasteDocumentClipboard:(clipboardJson:string,prefix:string,expected?:string)=>{check(expected);if(policy)throw Error("native read-only");calls.push({kind:"paste",data:{clipboardJson,prefix}});const parsed=JSON.parse(clipboardJson) as {document:{root:Json}};root=rekey(parsed.document.root,prefix,{n:0});root.properties={"breditor/document-id":"room"};selection=null;undo++;revision++;return "content" as const;},
  execute:vi.fn((command:RichCommand,expected?:string)=>{check(expected);if(command.kind==="undo"){undo--;revision++;root=seedRoot();return "undo";}if(command.kind==="setSelection"){selection=command.selection;revision++;return "selection";}throw Error("unexpected command");}),dispose:vi.fn()};
 const real=createRichInterchange(core),importHtml=vi.fn(real.importHtml),exportHtml=vi.fn(real.exportHtml);
 const interchange=adapter?requireClipboardInterchange({...real,importHtml,exportHtml},core):undefined;
 const host=document.createElement("div"),panelRoot=document.createElement("div");document.body.append(host,panelRoot);
 let mounted:RichDomEditor<"document-v1">|undefined;
 const dom=mountDocumentRichEditor(host,{core:core as unknown as RichDocumentCoreEditor,selectionEditing:"document-v1",toolbar:controls?controls(()=>mounted!):[],onError:e=>errors.push(e),...(interchange?{clipboardInterchange:interchange}:{})});
 mounted=dom;
 return{core,dom,host,panelRoot,calls,errors,importHtml,exportHtml,root:()=>root,revision:()=>String(revision)};
}
const q=<T extends Element>(root:ParentNode,selector:string)=>root.querySelector<T>(selector)!;
const action=(root:ParentNode,name:string)=>q<HTMLButtonElement>(root,`[data-source-action=${name}]`);
const typeSource=(root:ParentNode,value:string)=>{const text=q<HTMLTextAreaElement>(root,"[data-source-text]");text.value=value;text.dispatchEvent(new Event("input",{bubbles:true}));};
afterEach(()=>{document.body.replaceChildren();vi.restoreAllMocks();});
const key=(target:Element,init:KeyboardEventInit)=>target.dispatchEvent(new KeyboardEvent("keydown",{bubbles:true,cancelable:true,...init}));
const typeAt=(text:HTMLTextAreaElement,value:string)=>{text.value=value;text.setSelectionRange(value.length,value.length);text.dispatchEvent(new Event("input",{bubbles:true}));};
describe("source editor aids (presentation only)",()=>{
 it("tokenizes source for display without deciding what is admitted",()=>{
  expect(tokenizeRichSource('<p class="a">x &amp; <!-- c --></p>').map(t=>`${t.kind}:${t.text}`)).toEqual([
   "tag:<","name:p","tag: ","attribute:class","tag:=","value:\"a\"","tag:>","text:x ","entity:&amp;","text: ","comment:<!-- c -->","tag:</","name:p","tag:>"]);
  expect(tokenizeRichSource("<img src=x onerror=alert(1)>").map(t=>t.kind)).toEqual(["tag","name","tag","attribute","tag","value","tag","attribute","tag","value","tag"]);
  expect(completionPrefix("a <st",5)).toEqual({start:3,prefix:"st"});expect(completionPrefix('<p class="x',11)).toBeNull();expect(completionPrefix("<",1)).toEqual({start:1,prefix:""});
  expect(richSourceAdmittedTags).toContain("strong");expect(richSourceAdmittedTags).not.toContain("script");
 });
 it("highlights inertly and completes an admitted tag from the keyboard, invalidating any review",()=>{
  const t=fixture(),view=mountRichSourceView(t.panelRoot,t.dom.documentSource(),{editorAids:true});
  view.open();
  const text=q<HTMLTextAreaElement>(t.panelRoot,"[data-source-text]"),layer=q<HTMLElement>(t.panelRoot,"[data-source-highlight]");
  expect(layer.getAttribute("aria-hidden")).toBe("true");expect(text.getAttribute("role")).toBe("combobox");expect(text.getAttribute("aria-label")).toBe("HTML source");
  expect(layer.querySelector('[data-token="name"]')!.textContent).toBe("p");
  // Hostile markup is drawn as text spans only: no element, image or handler reaches the page.
  typeAt(text,'<img src="https://denied.example/x.png" onerror="alert(1)"><p>ok</p>');
  expect(layer.querySelector("img")).toBeNull();expect(layer.textContent).toContain("denied.example");
  view.review();expect(view.state().preview).not.toBeNull();
  typeAt(text,"<p>a</p><st");
  const list=q<HTMLElement>(t.panelRoot,"[data-source-completion]");
  expect(list.hidden).toBe(false);expect(list.getAttribute("role")).toBe("listbox");expect([...list.children].map(o=>o.textContent)).toEqual(["strong"]);
  expect(text.getAttribute("aria-expanded")).toBe("true");expect(text.getAttribute("aria-activedescendant")).toBe(list.children[0]!.id);
  expect(view.state().preview).toBeNull();
  key(text,{key:"Enter"});
  expect(text.value).toBe("<p>a</p><strong></strong>");expect(text.selectionStart).toBe("<p>a</p><strong>".length);expect(list.hidden).toBe(true);
  // Arrow keys move through several suggestions; Escape closes only the list.
  typeAt(text,"<p>a</p><t");
  expect([...list.children].map(o=>o.textContent)).toEqual(["table","tbody","td","th","thead","tr"]);
  key(text,{key:"ArrowDown"});key(text,{key:"ArrowDown"});expect(list.children[2]!.getAttribute("aria-selected")).toBe("true");
  const escape=new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true});let escaped=false;t.panelRoot.addEventListener("keydown",()=>{escaped=true;});
  text.dispatchEvent(escape);expect(list.hidden).toBe(true);expect(escaped).toBe(false);
  expect(t.calls).toEqual([]);
 });
 it("applies a lossless draft in one action and keeps a lossy draft for confirmation",()=>{
  const t=fixture(),view=mountRichSourceView(t.panelRoot,t.dom.documentSource(),{oneStepApply:true});
  view.open();typeSource(t.panelRoot,"<p>Clean</p>");expect(action(t.panelRoot,"apply").disabled).toBe(false);
  action(t.panelRoot,"apply").click();expect(t.calls.map(c=>c.kind)).toEqual(["paste"]);expect(view.state().open).toBe(false);
  view.open();typeSource(t.panelRoot,'<p onclick="x()">Lossy</p>');
  action(t.panelRoot,"apply").click();expect(t.calls).toHaveLength(1);expect(t.panelRoot.querySelector("[data-source-loss=unsupported-attribute]")).not.toBeNull();
  action(t.panelRoot,"apply").click();expect(t.calls).toHaveLength(2);
  // A stale draft is refused without a change.
  view.open();typeSource(t.panelRoot,"<p>Stale</p>");t.dom.documentSource();t.core.selectDocument(t.revision());
  action(t.panelRoot,"apply").click();expect(t.calls).toHaveLength(2);
 });
});
describe("modal source dialog",()=>{
 it("opens modally with aids, returns focus on Cancel and discards the draft",()=>{
  const t=fixture(),opener=document.createElement("button");document.body.append(opener);opener.focus();
  // jsdom lacks showModal; the dialog contract is exercised in the rich-browser spec on real engines.
  HTMLDialogElement.prototype.showModal??=function(this:HTMLDialogElement){this.open=true;};HTMLDialogElement.prototype.close??=function(this:HTMLDialogElement){this.open=false;};
  const closed=vi.fn(),view=openRichSourceDialog(t.dom.documentSource(),{onClose:closed});
  const dialog=q<HTMLDialogElement>(document,"[data-breditor-source-dialog]");
  expect(dialog.open).toBe(true);expect(dialog.getAttribute("aria-label")).toBe("HTML source");
  expect(view.state().open).toBe(true);expect(dialog.querySelector("[data-source-highlight]")).not.toBeNull();
  typeSource(dialog,"<p>Draft</p>");action(dialog,"cancel").click();
  expect(document.querySelector("[data-breditor-source-dialog]")).toBeNull();expect(document.activeElement).toBe(opener);expect(closed).toHaveBeenCalledOnce();expect(t.calls).toEqual([]);
 });
 it("applies once and closes",()=>{
  const t=fixture(),opener=document.createElement("button");document.body.append(opener);
  HTMLDialogElement.prototype.showModal??=function(this:HTMLDialogElement){this.open=true;};
  openRichSourceDialog(t.dom.documentSource(),{opener});
  const dialog=q<HTMLDialogElement>(document,"[data-breditor-source-dialog]");typeSource(dialog,"<h2>Done</h2>");action(dialog,"apply").click();
  expect(t.calls.map(c=>c.kind)).toEqual(["paste"]);expect(document.querySelector("[data-breditor-source-dialog]")).toBeNull();expect(document.activeElement).toBe(opener);
 });
});
