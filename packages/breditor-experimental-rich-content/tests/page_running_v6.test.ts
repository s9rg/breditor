// @vitest-environment jsdom
// Rich V6 running header, footer and page fields (docs/RICH_LANGUAGE_V6.md slice 10): the running-text
// law and its field tokens, the strict intent, the @page margin boxes that replace the host's running
// header and page numbers box by box, the rendered surface mark read by mounted print previews, and the
// Header and footer toolbar control.
import {describe,expect,it} from "vitest";
import {render} from "../src/render.js";
import {presentationModel} from "../src/model.js";
import type {ActionContext} from "../src/actions.js";
import type {RichCoreEditor,RichView} from "../src/core.js";
import {encodePageRunningIntent,isRichRunningText,pageRunningContentOf,pageRunningToolbarControls,readPageRunningAttribute,resolveRichRunningText,richPageRunningAttribute,richPageRunningCss,richRunningSegments} from "../src/page_running.js";
import {mountRichPrintPreview,resolveRichPrintLayout,richPrintStyles} from "../src/print.js";

const fingerprint=`sha256:${"ab".repeat(32)}`;
const el=(type:string,properties:Record<string,unknown>,children:unknown[]=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:Object.fromEntries(Object.entries(properties).map(([k,v])=>[`breditor/${k}`,v])),children});
const p=(id:string,text:string)=>el("paragraph",{"block-id":id},[{kind:"text",text,formats:[]}]);
const view=(root:unknown):RichView=>({format:"breditor/rich-view",formatVersion:1,revision:"1",documentJson:JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"breditor/rich-test",version:1},schemaFingerprint:fingerprint,root}),readOnly:false,selection:null,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:100,grid:null,tables:[]} as unknown as RichView);
const doc=(properties:Record<string,unknown>={})=>el("document",{"document-id":"doc",...properties},[p("a","Text")]);
const model=(properties:Record<string,unknown>={})=>presentationModel(view(doc(properties)),"original");

describe("rich V6 running text",()=>{
 it("splits literals and the closed page fields",()=>{
  expect(richRunningSegments("Page {page} of {pages} {{x}}")).toEqual([{kind:"text",text:"Page "},{kind:"page"},{kind:"text",text:" of "},{kind:"pages"},{kind:"text",text:" {x}"}]);
  expect(resolveRichRunningText("{page}/{pages}",2,9)).toBe("2/9");
  for(const bad of ["","{","}","{x}","{page","a\nb","a ","\u0085","{Page}","\ud800"])expect(isRichRunningText(bad),JSON.stringify(bad)).toBe(false);
  expect(isRichRunningText("é".repeat(256))).toBe(true);
  expect(isRichRunningText("é".repeat(257))).toBe(false);
  expect(isRichRunningText("😀".repeat(256))).toBe(true);
 });
 it("canonicalizes a strict intent",()=>{
  expect(encodePageRunningIntent({header:"H",footer:"",firstPageDifferent:false,firstHeader:null})).toEqual({header:"H"});
  expect(encodePageRunningIntent({firstPageDifferent:true,firstFooter:"{page}"})).toEqual({firstFooter:"{page}",firstPageDifferent:true});
  for(const bad of [{firstHeader:"x"},{header:"{x}"},{header:1},{margin:1},[],null,{firstPageDifferent:"yes"}])expect(()=>encodePageRunningIntent(bad)).toThrow(TypeError);
 });
 it("reads the stored content of a root",()=>{
  expect(pageRunningContentOf(model({"page-header":"H","page-first-different":true,"page-first-footer":"F"}).root)).toEqual({header:"H",firstPageDifferent:true,firstFooter:"F"});
  // First-page texts without the flag are not running content.
  expect(pageRunningContentOf(model({"page-first-header":"F"}).root)).toEqual({});
 });
});

describe("rich V6 running content in print",()=>{
 it("writes margin boxes with page counters and a blank first page",()=>{
  const css=richPageRunningCss({header:'Q "x" <y>',footer:"Page {page} of {pages}",firstPageDifferent:true,firstHeader:"Cover"});
  expect(css.boxes).toBe('@top-center{content:"Q \\22 x\\22  \\3c y>";font:9pt system-ui;white-space:pre}@bottom-center{content:"Page " counter(page) " of " counter(pages);font:9pt system-ui;white-space:pre}');
  expect(css.first).toBe('@page :first{@top-center{content:"Cover";font:9pt system-ui;white-space:pre}@bottom-center{content:none;font:9pt system-ui;white-space:pre}}');
 });
 it("replaces the host header and page numbers box by box",()=>{
  const host={runningHeader:"Host",pageNumbers:true};
  expect(richPrintStyles(host)).toContain('@top-center{content:"Host"');
  const footerOnly=richPrintStyles({...host,pageContent:{footer:"{page}"}});
  expect(footerOnly).toContain('@top-center{content:"Host"');
  expect(footerOnly).toContain("@bottom-center{content:counter(page);");
  expect(footerOnly).not.toContain('" / "');
  const both=richPrintStyles({...host,pageContent:{header:"Doc",footer:"{pages}"}});
  expect(both).not.toContain('"Host"');
  expect(resolveRichPrintLayout({pageContent:{}}).pageContent).toBeUndefined();
  expect(()=>resolveRichPrintLayout({pageContent:{header:"{x}"}})).toThrow(TypeError);
 });
 it("marks the rendered surface and a mounted preview follows it",async ()=>{
  const surface=document.createElement("div");document.body.append(surface);
  render(surface,model({"page-header":"Report {page}"}),{});
  expect(readPageRunningAttribute(surface)).toEqual({header:"Report {page}"});
  const preview=mountRichPrintPreview(surface,{runningHeader:"Host"});
  const css=()=>[...document.querySelectorAll("style")].map(style=>style.textContent).join("");
  expect(css()).toContain('content:"Report " counter(page)');
  expect(css()).not.toContain('"Host"');
  render(surface,model(),{});
  expect(surface.hasAttribute(richPageRunningAttribute)).toBe(false);
  await new Promise(resolve=>setTimeout(resolve,0));
  expect(css()).toContain('content:"Host"');
  preview.dispose();surface.remove();
 });
});

describe("rich V6 Header and footer control",()=>{
 it("reads the root and emits one complete setPageRunningContent",()=>{
  const core={supportsPageRunning:()=>true} as unknown as RichCoreEditor;
  const [control]=pageRunningToolbarControls(core);
  const context=(properties:Record<string,unknown>)=>({core,model:model(properties)}) as unknown as ActionContext;
  const stored=context({"page-header":"H","page-first-different":true,"page-first-header":"Cover"});
  expect(control!.enabled(stored)).toBe(true);
  expect(control!.read(stored)).toEqual({kind:"uniform",values:{header:"H",footer:"",firstPage:"different",firstHeader:"Cover",firstFooter:""}});
  expect(control!.read(context({}))).toEqual({kind:"unset",values:{header:"",footer:"",firstPage:"same",firstHeader:"",firstFooter:""}});
  // Unchanged values are an exact no-op.
  expect(control!.command(stored,undefined,{header:"H",footer:"",firstPage:"different",firstHeader:"Cover",firstFooter:""})).toBeNull();
  // Same first page drops the retained first-page drafts.
  expect(control!.command(stored,undefined,{header:"H",footer:"{page}",firstPage:"same",firstHeader:"Cover",firstFooter:""})).toEqual({kind:"setPageRunningContent",data:{header:"H",footer:"{page}"}});
  expect(()=>control!.command(stored,undefined,{header:"{oops}",firstPage:"same"})).toThrow(TypeError);
  expect(()=>control!.command({...stored,core:{}} as unknown as ActionContext,undefined,{})).toThrow("different Rust owner");
  expect(pageRunningToolbarControls({supportsPageRunning:()=>false} as unknown as RichCoreEditor)).toEqual([]);
 });
});
