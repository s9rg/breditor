// @vitest-environment jsdom
import {describe,expect,it,vi} from "vitest";
import {presentationModel} from "../../breditor-experimental-rich-content/src/model.js";
import type {RichSelection,RichView} from "../../breditor-experimental-rich-content/src/core.js";
import {crossReferenceIssues,crossReferenceTargets,crossReferenceToolbarControls,parseCrossReferenceTarget} from "../../breditor-experimental-rich-content/src/cross_references.js";
import {sharedCrossReferenceToolbarControls} from "../../breditor-collaboration/src/cross_reference_controls.js";
import {resolveRichUi} from "../../breditor-experimental-rich-content/src/ui_locale.js";
import {uiDe as editorLocaleDe} from "../src/locales/de.js";

// The same document as `crates/breditor-collaboration/tests/shared_v6_cross_reference_targets.rs`, so the
// TypeScript live values match the Rust resolution.
const fingerprint=`sha256:${"ef".repeat(32)}`;
const run=(text:string,formats:unknown[]=[])=>({kind:"text",text,formats});
const element=(type:string,properties:Record<string,unknown>,children:unknown[])=>({kind:"element",type:`breditor/${type}`,entityId:null,properties,children});
const paragraph=(id:string,children:unknown[])=>element("paragraph",{"breditor/block-id":id},children);
const xref=(target:string,display:1|2|3|4,cached:string)=>run(cached,[{type:"breditor/cross-reference",properties:{"breditor/xref-cached":cached,"breditor/xref-display":display,"breditor/xref-target":target}}]);
const cell=(row:string,column:string)=>element("table-cell",{"breditor/block-id":`cell-${row}-${column}`,"breditor/column-id":column,"breditor/header":false},[paragraph(`p-${row}-${column}`,[run(row+column)])]);
const row=(id:string)=>element("table-row",{"breditor/block-id":`row-${id}`,"breditor/row-id":id},[cell(id,"c1"),cell(id,"c2")]);
function children(refs:unknown[],lead:unknown[]=[]){
 return [
  element("heading",{"breditor/block-id":"h1","breditor/level":1,"breditor/bookmark":"intro"},[run("Intro")]),
  paragraph("p0",[...lead,run("Lead "),run("Body",[{type:"breditor/bookmark-anchor",properties:{"breditor/name":"spot"}}])]),
  paragraph("p",[run("Claim"),run("*",[{type:"breditor/note-reference",properties:{"breditor/note-id":"fn1","breditor/note-kind":1}}])]),
  element("table",{"breditor/block-id":"table","breditor/table-id":"t","breditor/columns":[{id:"c1",width:160},{id:"c2",width:160}],"breditor/merges":[],"breditor/retracted-merges":[]},[row("r1"),row("r2"),paragraph("cap",[run("Sales figures")])]),
  element("heading",{"breditor/block-id":"h2","breditor/level":1},[run("Method")]),
  paragraph("r",[run("Refs: "),...refs]),
  element("notes",{"breditor/block-id":"breditor-notes"},[element("note",{"breditor/block-id":"note-fn1","breditor/note-id":"fn1","breditor/note-kind":1},[paragraph("fn1-body",[run("Footnote body")])])]),
 ];
}
const view=(nodes:unknown[],selection:RichSelection|null):RichView=>({format:"breditor/rich-view",formatVersion:1,revision:"1",
 documentJson:JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"breditor/rich-test",version:1},schemaFingerprint:fingerprint,
  root:element("document",{"breditor/document-id":"d"},nodes)}),readOnly:false,selection,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:"100",tables:[]} as unknown as RichView);
const point=(id:string,offset:number)=>({block:id,offset:String(offset),affinity:"after" as const});
const range=(id:string,start:number,end:number):Extract<RichSelection,{kind:"text"}>=>({kind:"text",anchor:point(id,start),focus:point(id,end)});

describe("cross-reference targets (targets-v1)",()=>{
 const current=[xref("bookmark:intro",1,"Intro"),xref("bookmark:spot",1,"Body"),xref("bookmark:spot",2,"1"),xref("note:fn1",1,"Footnote body"),
  xref("note:fn1",2,"1"),xref("caption:table",1,"Sales figures"),xref("caption:table",2,"1"),xref("heading:h2",4,"above"),xref("caption:table",3,"?")];
 it("resolves every target and display as Rust does",()=>{
  const model=presentationModel(view(children(current,[xref("heading:h2",4,"below")]),null),"original");
  expect(crossReferenceIssues(model)).toEqual([]);
  const targets=crossReferenceTargets(model.root);
  expect([...targets.entries.keys()].sort()).toEqual(["bookmark:intro","bookmark:spot","caption:table","heading:h1","heading:h2","note:fn1"]);
 });
 it("reports stale, missing and relative values and keeps page caches",()=>{
  const stale=[xref("bookmark:intro",1,"Old"),xref("note:absent",1,"Gone"),xref("heading:h1",4,"below"),xref("caption:table",3,"12")];
  const model=presentationModel(view(children(stale),null),"original");
  expect(crossReferenceIssues(model).map(issue=>[issue.kind,issue.target,issue.display,issue.cached])).toEqual([
   ["stale","bookmark:intro","text","Old"],["missing","note:absent","text","Gone"],["stale","heading:h1","relative","below"],
  ]);
 });
 it("parses only the four target kinds with valid identities",()=>{
  expect(parseCrossReferenceTarget("note:fn1")).toEqual({kind:"note",identity:"fn1"});
  for(const value of ["figure:x","note:Bad","bookmark:","heading:",3,`heading:${"x".repeat(140)}`])expect(parseCrossReferenceTarget(value)).toBeUndefined();
 });
 it("offers every target and display from the local and shared toolbars",()=>{
  const local={supportsCrossReferences:()=>true,crossReferenceVersion:()=>2 as const};
  const [insert]=crossReferenceToolbarControls(local as never);
  const caret=presentationModel(view(children([]),range("r",6,6)),"original");
  const context={core:local,model:caret} as never;
  const reading=insert!.read!(context) as {kind:string;options:{target:{value:string;label:string;text?:{key:string;values:Record<string,string|number>}}[]}};
  // Each choice names its catalog template, so a shipped locale translates the kind (de: "Fußnote 1: …").
  const german=resolveRichUi(editorLocaleDe);
  expect(reading.options.target.map(choice=>choice.text&&german.text(choice.text.key as never,choice.text.values))).toEqual([
   "Überschrift 1: Intro","Überschrift 2: Method","Textmarke 1: Intro","Textmarke 1: Body","Anmerkung 1: Footnote body","Beschriftung 1: Sales figures",
  ]);
  expect(reading.options.target.map(({value,label})=>({value,label}))).toEqual([
   {value:"heading:h1",label:"Heading 1: Intro"},{value:"heading:h2",label:"Heading 2: Method"},{value:"bookmark:intro",label:"Bookmark 1: Intro"},
   {value:"bookmark:spot",label:"Bookmark 1: Body"},{value:"note:fn1",label:"Note 1: Footnote body"},{value:"caption:table",label:"Caption 1: Sales figures"},
  ]);
  expect(insert!.id).toBe("cross-reference-target");
  expect(insert!.fields!.map(field=>field.id)).toEqual(["target","show"]);
  expect(insert!.command!(context,undefined,{target:"note:fn1",show:"page"})).toEqual({kind:"insertCrossReference",data:{selection:range("r",6,6),target:"note:fn1",display:"page"}});
  expect(insert!.command!(context,undefined,{target:"note:fn1",show:"above"})).toBeNull();
  const shared={supportsCrossReferences:()=>true,crossReferenceVersion:()=>2,insertCrossReference:vi.fn(()=>true),setCrossReference:vi.fn(()=>true),updateCrossReferences:vi.fn(()=>true)};
  const [sharedInsert]=sharedCrossReferenceToolbarControls(shared as never);
  sharedInsert!.run!({core:shared,model:caret,revision:"r1"} as never,undefined,{target:"caption:table",show:"relative"});
  expect(shared.insertCrossReference).toHaveBeenCalledWith(range("r",6,6),{target:"caption:table"},"relative","r1");
 });
});
