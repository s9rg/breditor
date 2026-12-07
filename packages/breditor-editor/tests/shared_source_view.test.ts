// @vitest-environment jsdom
// HTML source view over shared document editors (docs/HTML_SOURCE_VIEW.md): real facade, queue and source panel,
// mocked native owner and a fake interchange adapter. The real sanitizer and release-Wasm runs are covered by
// source_view.test.ts and experiments/rich-browser/source-view.spec.mjs for the shared host contract.
import {afterEach,describe,expect,it,vi} from "vitest";
import {SharedDomEditor,mountSharedEditor,mountSharedDocumentEditor} from "../../breditor-collaboration/src/controller.js";
import {SharedRichEditor,createSharedDocumentEditor} from "../../breditor-collaboration/src/core.js";
import type {SharedRustOwner,SharedDocumentSelection} from "../../breditor-collaboration/src/types.js";
import type {SharedToolbarControl} from "../../breditor-collaboration/src/actions.js";
import {createSharedSourceViewControl} from "../../breditor-collaboration/src/source_view.js";
import {mountRichSourceView} from "../../breditor-experimental-rich-content/src/source_view.js";
import type {RichClipboardInterchange} from "../../breditor-experimental-rich-content/src/clipboard_interchange.js";

/** Fake adapter: exports a fixed body; refuses any source containing "<refuse>"; admits the rest as opaque JSON. */
function adapter():RichClipboardInterchange&{imports:string[]}{
 const imports:string[]=[];
 return {imports,
  exportHtml:()=>({ok:true,value:"<p>Seed</p>",losses:[]}),exportMarkdown:()=>({ok:true,value:"Seed",losses:[]}),
  importMarkdown:()=>({ok:false,error:"unsupported",losses:[]}),
  importHtml:(source:string)=>{imports.push(source);return source.includes("<refuse>")?{ok:false,error:"empty",losses:[]}
   :{ok:true,value:{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:"flow",structuredJson:`admitted:${source}`,plainText:""},losses:[{code:"unsupported-attribute",count:1,effect:"loss"}]};}} as never;
}
const paragraph=(id:string)=>({kind:"element",type:"breditor/paragraph",properties:{"breditor/block-id":id},children:[{kind:"text",text:"Seed 🙂",formats:[]}]});
const source=JSON.stringify({schema:{name:"test/shared-document-dom",version:1},schemaFingerprint:"native fixture",root:{kind:"element",type:"breditor/document",properties:{"breditor/document-id":"room"},children:[paragraph("a"),paragraph("b")]}});
// Real facade/queue/observer behavior with mocked native content; release-Wasm integration is separate.
function fixture({natural=false,selected=true,plain="native text",original=false,toolbar=false,onChange=()=>{},controls,interchange=adapter()}:{natural?:boolean;selected?:boolean;plain?:string;original?:boolean;toolbar?:boolean;onChange?:()=>void;controls?:(dom:()=>SharedDomEditor<"document-v1">)=>readonly SharedToolbarControl<"document-v1">[];interchange?:RichClipboardInterchange|null}={}){
 let revision=0,mode=false,selection:SharedDocumentSelection|null=selected?{kind:"document"}:null,readOnly=false;
 const calls:{kind:string;data:Record<string,unknown>}[]=[],errors:unknown[]=[];
 const view=()=>({format:mode?"breditor/shared-document-view":"breditor/shared-rich-view",formatVersion:1,revision:String(revision),documentJson:source,selection,pendingFormatsJson:null,undoDepth:0,redoDepth:1,historyCapacity:1000,grid:null,tables:[],...(mode?{selectionEditing:"document-v1",rangeEditing:"general-v1"}:{}),...(natural?{historyGrouping:"typing-v1"}:{}),...(readOnly?{readOnly:true,readOnlyRevision:"1"}:{})});
 const observation=()=>{const frozen=JSON.stringify(view());return{view_json:()=>frozen,free:()=>{}};};
 const edit=(kind:string,input:string)=>{calls.push({kind,data:JSON.parse(input)});selection={kind:"text",anchor:{block:"a",offset:"0",affinity:"after"},focus:{block:"a",offset:"0",affinity:"after"}};revision++;return true;};
 const raw={descriptor_json:()=>JSON.stringify({format:"breditor/shared-rich-owner",abiVersion:1,modelVersion:11,journalVersion:12}),observe:observation,free:vi.fn(),
  document_selection_version:()=>"1",document_typing_version:()=>"1",document_selection_enabled:()=>mode,enable_document_selection:()=>{mode=true;revision++;return true;},observe_document:observation,document_view_json:()=>JSON.stringify(view()),
  document_clipboard_version:()=>"1",document_navigation_version:()=>"1",document_tools_version:()=>"1",document_selection_coverage_json:()=>"{}",document_selection_format_state_json:()=>"{}",document_block_layout_state_json:()=>"{}",change_document_selection_formats:()=>false,change_document_selection_layout:()=>false,select_document:()=>{selection={kind:"document"};revision++;return true;},collapse_document_selection:(_o:unknown,side:string)=>{calls.push({kind:"collapse",data:{side}});selection=null;revision++;return true;},
  document_replace_version:()=>"1",copy_whole_document_clipboard:()=>{calls.push({kind:"copyWhole",data:{}});return JSON.stringify({richJson:"opaque whole native tree",plainText:plain});},replace_document_clipboard:(_o:unknown,input:string)=>{if(JSON.parse(input).clipboardJson==="bad")throw Error("native replacement admission");return edit("replace",input);},
  copy_document_clipboard:()=>JSON.stringify({richJson:"opaque complete native tree",plainText:plain}),replace_document_plain_text:(_o:unknown,input:string)=>edit("plain",input),replace_document_typing_text:(_o:unknown,input:string)=>edit("typing",input),paste_document_clipboard:(_o:unknown,input:string)=>{if(JSON.parse(input).clipboardJson==="bad")throw Error("native rich admission");return edit("paste",input);},document_checkpoint:()=>JSON.stringify(view()),document_typing_checkpoint:()=>JSON.stringify(view()),
  general_range_version:()=>"1",enable_general_ranges:()=>false,replace_general_range_text:()=>true,replace_general_range_plain_text:()=>true,replace_general_range_typing_text:()=>true,general_checkpoint:()=>"wrong family",general_typing_checkpoint:()=>"wrong family",general_copy_version:()=>"1",copy_general_clipboard:()=>JSON.stringify(null),general_inline_paste_version:()=>"1",paste_general_inline_clipboard:()=>true,general_flow_paste_version:()=>"1",paste_general_flow_clipboard:()=>true,general_paragraph_version:()=>"1",insert_general_paragraph:()=>true,
  typing_history_version:()=>"1",enable_typing_history:()=>false,close_typing_group:()=>false,insert_typing_text:()=>true,delete_typing_range:()=>true,typing_checkpoint:()=>"wrong family",read_only_version:()=>"1",clipboard_interchange_version:()=>"1",admit_clipboard_root:(_kind:string,root:string)=>JSON.stringify({format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:"flow",structuredJson:root,plainText:""}),validate_clipboard:(json:string)=>JSON.stringify({format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:"flow",structuredJson:json,plainText:""}),set_read_only:(_o:unknown,value:boolean)=>{readOnly=value;revision++;return true;},
  set_selection:(_o:unknown,input:string)=>{calls.push({kind:"select",data:{selection:JSON.parse(input)}});selection=JSON.parse(input);revision++;return true;},dispatch:(_o:unknown,input:string)=>edit("dispatch",input),copy_clipboard:()=>{throw Error("Original copy cannot read document scope");},receive_frame:()=>{calls.push({kind:"remote",data:{}});revision++;return true;}};
 if(original)selection=null;
 const core=original?new SharedRichEditor(raw as unknown as SharedRustOwner):createSharedDocumentEditor(raw as unknown as SharedRustOwner),host=document.createElement("div");document.body.append(host);
 let mounted:SharedDomEditor<"document-v1">|undefined;
 const options={core,coreOwnership:"borrow" as const,...(controls?{toolbar:controls(()=>mounted!)}:toolbar?{}:{toolbar:[]}),...(interchange?{clipboardInterchange:interchange}:{}),onChange,onError:(e:unknown)=>errors.push(e)};
 const dom=original?mountSharedEditor(host,options as never):mountSharedDocumentEditor(host,{...options,selectionEditing:"document-v1"} as never);mounted=dom as SharedDomEditor<"document-v1">;
 return{core:core as SharedRichEditor<"document-v1">,dom:dom as SharedDomEditor<"document-v1">,host,raw,calls,errors,dispose(){dom.dispose();core.dispose();}};
}
const q=<T extends Element>(root:ParentNode,selector:string)=>root.querySelector<T>(selector)!;
const action=(root:ParentNode,name:string)=>q<HTMLButtonElement>(root,`[data-source-action=${name}]`);
const pastes=(calls:{kind:string;data:Record<string,unknown>}[])=>calls.filter(call=>call.kind==="paste");
const replacements=(calls:{kind:string;data:Record<string,unknown>}[])=>calls.filter(call=>call.kind==="replace");
afterEach(()=>{document.getSelection()?.removeAllRanges();document.body.replaceChildren();vi.restoreAllMocks();});

describe("shared document HTML source view",()=>{
 it("exports, reviews and applies as one native whole-document paste",()=>{
  const t=fixture({selected:false});
  try{
   const panelRoot=document.createElement("div");document.body.append(panelRoot);
   const onApply=vi.fn(),view=mountRichSourceView(panelRoot,t.dom.documentSource(),{onApply});
   view.open();
   expect(t.dom.view().selection).toEqual({kind:"document"});
   expect(view.source()).toBe("<p>Seed</p>");
   view.setSource("<h2>Title</h2><p>Body</p>");
   const preview=view.review()!;
   expect(preview).toMatchObject({applicable:true,kind:"flow"});expect(pastes(t.calls)).toEqual([]);
   expect(panelRoot.textContent).toContain("Removed attributes");
   const before=Number(t.dom.view().revision);
   expect(view.apply()).toBe("content");
   expect(pastes(t.calls)).toEqual([{kind:"paste",data:{clipboardJson:"admitted:<h2>Title</h2><p>Body</p>",prefix:expect.any(String)}}]);
   expect(Number(t.dom.view().revision)).toBe(before+1);
   expect(onApply).toHaveBeenCalledWith("content");expect(view.state().open).toBe(false);
   view.dispose();
  }finally{t.dispose();}
 });
 it("keeps the document and shows the refusal when the HTML does not admit",()=>{
  const t=fixture();
  try{
   const panelRoot=document.createElement("div");document.body.append(panelRoot);
   const view=mountRichSourceView(panelRoot,t.dom.documentSource());view.open();
   const revision=t.dom.view().revision;
   view.setSource("<refuse></refuse>");
   expect(view.review()).toBeNull();
   expect(q(panelRoot,"[data-source-status]").textContent).toContain("Nothing can be applied");
   expect(action(panelRoot,"apply").disabled).toBe(true);
   expect(()=>view.apply()).toThrow("Review the source before applying it");
   expect(pastes(t.calls)).toEqual([]);expect(t.dom.view().revision).toBe(revision);
   expect(view.source()).toBe("<refuse></refuse>");
   view.dispose();
  }finally{t.dispose();}
 });
 it("refuses a native paste failure without changing the document",()=>{
  const t=fixture();
  try{
   const source=t.dom.documentSource(),read=source.readDocumentSource();
   const preview=source.previewDocumentSource("bad",read);
   // The fake adapter admits "bad" as clipboard JSON "admitted:bad"; make the native owner refuse it.
   t.raw.paste_document_clipboard=()=>{throw Error("native rich admission");};
   const revision=t.dom.view().revision;
   expect(()=>source.applyDocumentSource(preview)).toThrow("native rich admission");
   expect(t.dom.view().revision).toBe(revision);
  }finally{t.dispose();}
 });
 it("is view-only and refuses review and apply while read-only",()=>{
  const t=fixture();
  try{
   t.core.setReadOnly(true);
   const source=t.dom.documentSource(),read=source.readDocumentSource();
   expect(read.readOnly).toBe(true);expect(source.sourceState().readOnly).toBe(true);
   expect(()=>source.previewDocumentSource("<p>x</p>",read)).toThrow("This document is read-only; its source can be viewed but not applied");
   const panelRoot=document.createElement("div");document.body.append(panelRoot);
   const view=mountRichSourceView(panelRoot,source);view.open();
   expect(q<HTMLTextAreaElement>(panelRoot,"[data-source-text]").readOnly).toBe(true);
   expect(action(panelRoot,"review").hidden).toBe(true);expect(action(panelRoot,"apply").hidden).toBe(true);
   expect(pastes(t.calls)).toEqual([]);
   view.dispose();
  }finally{t.dispose();}
 });
 it("refuses a preview after a peer change (stale revision)",()=>{
  const t=fixture();
  try{
   const source=t.dom.documentSource(),read=source.readDocumentSource();
   const preview=source.previewDocumentSource("<p>Mine</p>",read);
   t.core.receiveFrame("peer frame");
   expect(()=>source.applyDocumentSource(preview)).toThrow(/changed after the source view opened/);
   expect(pastes(t.calls)).toEqual([]);
  }finally{t.dispose();}
 });
 it("is unavailable without an interchange adapter",()=>{
  const t=fixture({interchange:null});
  try{
   expect(t.dom.documentSource().sourceState().available).toBe(false);
   expect(()=>t.dom.documentSource().readDocumentSource()).toThrow("explicit clipboard interchange adapter");
  }finally{t.dispose();}
 });
 it("toggles from the toolbar: opening exports, Apply closes the panel, Escape cancels",()=>{
  const onClose=vi.fn();
  const t=fixture({selected:false,controls:dom=>[createSharedSourceViewControl(()=>dom().documentSource(),{onClose})]});
  try{
   const container=q<HTMLDetailsElement>(t.dom.toolbar,'[data-shared-control="breditor-source-view"]');
   expect(container.tagName).toBe("DETAILS");
   const summary=q<HTMLElement>(container,"summary");
   expect(summary.textContent).toBe("HTML source");expect(summary.getAttribute("aria-disabled")).toBe("false");
   container.open=true;container.dispatchEvent(new Event("toggle"));
   const text=q<HTMLTextAreaElement>(container,"[data-source-text]");
   expect(text.value).toBe("<p>Seed</p>");expect(document.activeElement).toBe(text);
   text.value="<p>Changed</p>";text.dispatchEvent(new Event("input",{bubbles:true}));
   action(container,"review").click();action(container,"apply").click();
   expect(pastes(t.calls)).toHaveLength(1);
   expect(container.open).toBe(false);expect(onClose).toHaveBeenCalledOnce();
   container.open=true;container.dispatchEvent(new Event("toggle"));
   expect(q<HTMLTextAreaElement>(container,"[data-source-text]").value).toBe("<p>Seed</p>");
   text.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));
   expect(container.open).toBe(false);
   container.dispatchEvent(new Event("toggle"));
   expect(q(container,"[data-source-status]").textContent).toBe("Source edits discarded.");
   expect(pastes(t.calls)).toHaveLength(1);
  }finally{t.dispose();}
 });
});

describe("shared ordinary (original selection) HTML source view",()=>{
 it("exports without a document selection and applies as one native whole-document replacement",()=>{
  const t=fixture({original:true});
  try{
   const panelRoot=document.createElement("div");document.body.append(panelRoot);
   const onApply=vi.fn(),view=mountRichSourceView(panelRoot,t.dom.documentSource(),{onApply});
   const revision=t.dom.view().revision;
   view.open();
   // The export is a pure read: no selection publication, no document scope.
   expect(t.dom.view().revision).toBe(revision);expect(t.dom.view().selection).toBeNull();
   expect(t.calls.map(c=>c.kind)).toEqual(["copyWhole"]);
   expect(view.source()).toBe("<p>Seed</p>");
   view.setSource("<h2>Title</h2><p>Body</p>");
   expect(view.review()).toMatchObject({applicable:true,kind:"flow"});expect(replacements(t.calls)).toEqual([]);
   expect(view.apply()).toBe("content");
   expect(replacements(t.calls)).toEqual([{kind:"replace",data:{clipboardJson:"admitted:<h2>Title</h2><p>Body</p>",prefix:expect.any(String)}}]);
   expect(pastes(t.calls)).toEqual([]);expect(Number(t.dom.view().revision)).toBe(Number(revision)+1);
   expect(onApply).toHaveBeenCalledWith("content");expect(view.state().open).toBe(false);
   view.dispose();
  }finally{t.dispose();}
 });
 it("refuses a native replacement failure without changing the document",()=>{
  const t=fixture({original:true});
  try{
   const source=t.dom.documentSource(),read=source.readDocumentSource(),preview=source.previewDocumentSource("bad",read);
   t.raw.replace_document_clipboard=()=>{throw Error("native replacement admission");};
   const revision=t.dom.view().revision;
   expect(()=>source.applyDocumentSource(preview)).toThrow("native replacement admission");
   expect(t.dom.view().revision).toBe(revision);
  }finally{t.dispose();}
 });
 it("is view-only while read-only and stale after a peer change",()=>{
  const t=fixture({original:true});
  try{
   const source=t.dom.documentSource(),read=source.readDocumentSource(),preview=source.previewDocumentSource("<p>Mine</p>",read);
   t.core.receiveFrame("peer frame");
   expect(()=>source.applyDocumentSource(preview)).toThrow(/changed after the source view opened/);
   t.core.setReadOnly(true);
   const again=source.readDocumentSource();expect(again.readOnly).toBe(true);
   expect(()=>source.previewDocumentSource("<p>x</p>",again)).toThrow("This document is read-only; its source can be viewed but not applied");
   expect(replacements(t.calls)).toEqual([]);
  }finally{t.dispose();}
 });
 it("needs a native owner with whole-document replacement",()=>{
  const t=fixture({original:true});
  try{
   delete (t.raw as Partial<typeof t.raw>).document_replace_version;
   expect(()=>t.dom.documentSource()).toThrow("whole-document replacement");
  }finally{t.dispose();}
 });
 it("toggles from the toolbar with the original-family control",()=>{
  const t=fixture({original:true,controls:(dom=>[createSharedSourceViewControl<"original">(()=>dom().documentSource())]) as never});
  try{
   const container=q<HTMLDetailsElement>(t.dom.toolbar,'[data-shared-control="breditor-source-view"]');
   container.open=true;container.dispatchEvent(new Event("toggle"));
   const text=q<HTMLTextAreaElement>(container,"[data-source-text]");expect(text.value).toBe("<p>Seed</p>");
   text.value="<p>Changed</p>";text.dispatchEvent(new Event("input",{bubbles:true}));
   action(container,"review").click();action(container,"apply").click();
   expect(replacements(t.calls)).toHaveLength(1);expect(container.open).toBe(false);
  }finally{t.dispose();}
 });
});
