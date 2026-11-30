// @vitest-environment jsdom
import {describe,expect,it,vi} from "vitest";
import {renderStaticDocument} from "../src/static_document.js";
import {footnoteProfileBootstrapJsonV4,footnoteSchemaFingerprintV4,profileBootstrapJsonV4,rubySchemaFingerprintV4} from "../src/local.js";
import {footnoteSharedProfileConfigurationV4,richSharedProfileConfigurationV4} from "../src/shared_profile.js";
import {render} from "../../breditor-experimental-rich-content/src/render.js";
import {presentationModel} from "../../breditor-experimental-rich-content/src/model.js";
import {createRichInlinePresentation,richInlinePresentationHasFootnotes} from "../../breditor-experimental-rich-content/src/inline_presentation.js";
import {readNative} from "../../breditor-experimental-rich-content/src/selection.js";
import {footnoteAt,footnoteCommand,footnoteControls,footnoteReferences,footnoteToolbarControls,graphemeBefore,groupFootnoteRuns,isRichFootnoteText,richFootnoteBootstrapExtensionV1,richFootnoteSharedExtensionV1,withRichFootnoteBootstrapV1,withRichFootnoteSharedConfigurationV1} from "../../breditor-experimental-rich-content/src/footnote.js";
import {createRichSlashCommands,standardRichSlashPicks} from "../../breditor-experimental-rich-content/src/slash_command_items.js";
import {sharedFootnoteToolbarControls} from "../../breditor-collaboration/src/footnote.js";
import {standardSharedSlashPicks} from "../../breditor-collaboration/src/slash_commands.js";
// The collaboration package reads the published rich-content entry (one presentation identity per module copy).
import {createRichInlinePresentation as publishedPresentation} from "@breditor/experimental-rich-content";
import {resolveRichUi} from "../../breditor-experimental-rich-content/src/ui_locale.js";
import type {RichView} from "../../breditor-experimental-rich-content/src/core.js";
import {uiDe} from "../src/locales/de.js";
import {envelope,fingerprint,p,type Json} from "./static_document_fixture.js";

const note=(id:string,text:string)=>({type:"breditor-footnote/footnote",properties:{"breditor-footnote/id":id,"breditor-footnote/text":text}});
const strong={type:"breditor/strong",properties:{}};
const run=(text:string,formats:Json[]=[])=>({kind:"text",text,formats}) as Json;
const property=(name:string,maximum:number)=>({name,presence:"required",valueType:{kind:"string",minimumUtf8Bytes:1,maximumUtf8Bytes:maximum}});
const footnoteFormat={kind:"breditor-footnote/footnote",revision:1,properties:[property("breditor-footnote/id",64),property("breditor-footnote/text",4096)]};
const catalog=(formats:unknown[])=>JSON.stringify({format:"breditor/inline-format-catalog",formatVersion:1,schema:{name:"breditor/rich-test",version:1,fingerprint},formats:[...formats,{kind:"breditor/strong",revision:1,properties:[]}].sort((a:any,b:any)=>a.kind<b.kind?-1:1)});
const recipes={recipes:[{formatKind:"breditor/strong",element:"strong"}]};
const presentation=()=>createRichInlinePresentation(catalog([footnoteFormat]),recipes);
const view=(document:Json,selection:RichView["selection"]=null):RichView=>({format:"breditor/rich-view",formatVersion:1,revision:"1",documentJson:JSON.stringify(document),selection,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:100,grid:null,tables:[]});
const point=(offset:number,block="a",affinity:"before"|"after"="after")=>({block,offset:String(offset),affinity});
const caret=(offset:number,block="a")=>({kind:"text" as const,anchor:point(offset,block),focus:point(offset,block)});
const doc=envelope([p("a",[run("Claim"),run("s",[note("n1","First <source>.")]),run(" and "),run("x",[strong,note("n2","Second.")]),run(" end")]),p("b",[run("Later"),run(".",[note("n3","Third.")])])]);

describe("footnote extension: profile composition",()=>{
 it("appends exactly one extension to a bootstrap or shared configuration and never mutates the input",()=>{
  expect(JSON.parse(footnoteProfileBootstrapJsonV4)).toEqual({...JSON.parse(profileBootstrapJsonV4),extensions:[JSON.parse(JSON.stringify(richFootnoteBootstrapExtensionV1))]});
  expect(()=>withRichFootnoteBootstrapV1(footnoteProfileBootstrapJsonV4)).toThrow("already declares");
  expect(()=>withRichFootnoteBootstrapV1('{"format":"x"}')).toThrow("extensions array");
  expect(footnoteSharedProfileConfigurationV4).toEqual({...richSharedProfileConfigurationV4,extensions:[JSON.parse(JSON.stringify(richFootnoteSharedExtensionV1))]});
  expect(richSharedProfileConfigurationV4.extensions).toEqual([]);
  expect(()=>withRichFootnoteSharedConfigurationV1(footnoteSharedProfileConfigurationV4)).toThrow("already declares");
  // The Rust contract tests lock this exact value (crates/breditor-core/tests/rich_footnote_v1.rs).
  expect(footnoteSchemaFingerprintV4).toBe("sha256:c960e68bdbbe4dde5ada640a2f6c35497223489a873b09b0b531b86e60d75523");
  expect(footnoteSchemaFingerprintV4).not.toBe(rubySchemaFingerprintV4);
 });
 it("presentation recognizes only the exact declaration and needs no recipe for it",()=>{
  expect(richInlinePresentationHasFootnotes(presentation())).toBe(true);
  expect(richInlinePresentationHasFootnotes(createRichInlinePresentation(catalog([]),recipes))).toBe(false);
  const other={...footnoteFormat,properties:[footnoteFormat.properties[0],property("breditor-footnote/text",64)]};
  expect(()=>createRichInlinePresentation(catalog([other]),recipes)).toThrow();
 });
});

describe("footnote extension: numbering and rendering",()=>{
 it("numbers references in document order, one per maximal run of one equal literal",()=>{
  const model=presentationModel(view(doc),"original");
  expect(footnoteReferences(model.root).map(r=>[r.number,r.block,r.start,r.end,r.footnote.text])).toEqual([[1,"a",5,6,"First <source>."],[2,"a",11,12,"Second."],[3,"b",5,6,"Third."]]);
  // Equal text, different identity: two references. A literal outside the policy is plain text.
  const segments=groupFootnoteRuns([{text:"a",formats:[note("x","N")]},{text:"b",formats:[note("x","N"),strong]},{text:"c",formats:[note("y","N")]},{text:"d",formats:[note("z"," bad")]}] as never,(r:{text:string},formats)=>({...r,formats}));
  expect(segments.map(s=>s.kind==="footnote"?`${s.footnote.id}:${s.runs.map(r=>r.text).join("")}`:`-${s.runs.map(r=>r.text).join("")}`)).toEqual(["x:ab","y:c","-d"]);
 });
 it("static output adds numbered linked markers and one accessible notes section",()=>{
  expect(renderStaticDocument(doc,{fragment:true})).toBe(
   '<p data-rich-block="a" data-rich-text="a">Claims<sup class="breditor-footnote-ref" data-rich-footnote-ref="1" id="breditor-fnref-1"><a href="#breditor-fn-1" role="doc-noteref" aria-label="Footnote 1">1</a></sup> and '+
   '<strong data-rich-format="breditor/strong">x</strong><sup class="breditor-footnote-ref" data-rich-footnote-ref="2" id="breditor-fnref-2"><a href="#breditor-fn-2" role="doc-noteref" aria-label="Footnote 2">2</a></sup> end</p>'+
   '<p data-rich-block="b" data-rich-text="b">Later.<sup class="breditor-footnote-ref" data-rich-footnote-ref="3" id="breditor-fnref-3"><a href="#breditor-fn-3" role="doc-noteref" aria-label="Footnote 3">3</a></sup></p>'+
   '<section class="breditor-footnotes" data-rich-footnotes="" role="doc-endnotes" aria-label="Footnotes"><ol>'+
   '<li id="breditor-fn-1" data-rich-footnote="1">First &lt;source&gt;. <a href="#breditor-fnref-1" role="doc-backlink" aria-label="Back to reference 1">↩</a></li>'+
   '<li id="breditor-fn-2" data-rich-footnote="2">Second. <a href="#breditor-fnref-2" role="doc-backlink" aria-label="Back to reference 2">↩</a></li>'+
   '<li id="breditor-fn-3" data-rich-footnote="3">Third. <a href="#breditor-fnref-3" role="doc-backlink" aria-label="Back to reference 3">↩</a></li></ol></section>');
  const localized=renderStaticDocument(envelope([p("a",[run("x",[note("n","N.")])])]),{fragment:true,footnoteLabels:{notes:"Fußnoten",reference:"Fußnote {number}",back:"Zurück {number}"}});
  expect(localized).toContain('aria-label="Fußnote 1"');expect(localized).toContain('aria-label="Fußnoten"');expect(localized).toContain('aria-label="Zurück 1"');
  expect(()=>renderStaticDocument(doc,{fragment:true,footnoteLabels:{other:"x"}} as never)).toThrow("footnoteLabels");
  expect(()=>renderStaticDocument(envelope([p("a",[run("x",[note("n","y".repeat(4097))])])]),{fragment:true})).toThrow();
  // A document without footnotes has no section.
  expect(renderStaticDocument(envelope([p("a",[run("plain")])]),{fragment:true})).not.toContain("<section");
 });
 it("live output keeps markers out of the text flow and lists the notes beside the surface",()=>{
  const host=document.createElement("div"),surface=document.createElement("div");host.append(surface);document.body.append(host);
  render(surface,presentationModel(view(doc),"original"),{inlinePresentation:presentation()});
  const markers=[...surface.querySelectorAll<HTMLElement>("sup[data-rich-footnote-ref]")];
  expect(markers.map(m=>[m.id,m.getAttribute("contenteditable"),m.textContent])).toEqual([["breditor-fnref-1","false",""],["breditor-fnref-2","false",""],["breditor-fnref-3","false",""]]);
  const links=markers.map(m=>m.querySelector("a")!);
  expect(links.map(a=>[a.getAttribute("href"),a.getAttribute("role"),a.getAttribute("aria-label"),a.dataset["footnoteNumber"],a.tabIndex])).toEqual([["#breditor-fn-1","doc-noteref","Footnote 1","1",-1],["#breditor-fn-2","doc-noteref","Footnote 2","2",-1],["#breditor-fn-3","doc-noteref","Footnote 3","3",-1]]);
  expect(surface.querySelector('[data-rich-text="a"]')!.textContent).toBe("Claims and x end");
  // A native caret right after the first marker maps to the offset after its anchor.
  const sup=markers[0]!;getSelection()!.setBaseAndExtent(sup.nextSibling!,0,sup.nextSibling!,0);
  expect(readNative(surface,presentationModel(view(doc),"original"))).toMatchObject({kind:"text",anchor:{block:"a",offset:"6"}});
  const section=surface.nextElementSibling as HTMLElement;
  expect(section.matches("section.breditor-footnotes[data-rich-footnotes][role=doc-endnotes]")).toBe(true);
  expect(section.getAttribute("aria-label")).toBe("Footnotes");
  expect([...section.querySelectorAll("li")].map(li=>[li.id,li.textContent])).toEqual([["breditor-fn-1","First <source>. ↩"],["breditor-fn-2","Second. ↩"],["breditor-fn-3","Third. ↩"]]);
  expect([...section.querySelectorAll("a")].map(a=>[a.getAttribute("href"),a.getAttribute("role"),a.getAttribute("aria-label")])[0]).toEqual(["#breditor-fnref-1","doc-backlink","Back to reference 1"]);
  // Re-rendering replaces the one section; a localized catalog names the chrome; no footnotes removes it.
  render(surface,presentationModel(view(doc),"original"),{inlinePresentation:presentation(),ui:uiDe});
  expect(host.querySelectorAll("section[data-rich-footnotes]")).toHaveLength(1);
  expect(host.querySelector("section[data-rich-footnotes]")!.getAttribute("aria-label")).toBe("Fußnoten");
  expect(surface.querySelector("sup a")!.getAttribute("aria-label")).toBe("Fußnote 1");
  render(surface,presentationModel(view(envelope([p("a",[run("plain")])])),"original"),{inlinePresentation:presentation()});
  expect(host.querySelector("section[data-rich-footnotes]")).toBeNull();
  // Read-only surfaces make the markers ordinary focusable links.
  const readOnly={...view(doc),readOnly:true} as RichView;
  render(surface,presentationModel(readOnly,"original"),{inlinePresentation:presentation()});
  expect(surface.querySelector("sup a")!.hasAttribute("tabindex")).toBe(false);
  // Without a footnote-capable presentation nothing changes.
  const plain=document.createElement("div");host.append(plain);render(plain,presentationModel(view(envelope([p("b",[run("plain")])])),"original"),{inlinePresentation:createRichInlinePresentation(catalog([]),recipes)});
  expect(plain.querySelector("sup")).toBeNull();expect(plain.nextElementSibling).toBeNull();host.remove();
 });
});

describe("footnote extension: controls",()=>{
 const model=(selection:RichView["selection"],document:Json=doc)=>presentationModel(view(document,selection),"original");
 const core=(kind="unset")=>({inlineFormatState:vi.fn(()=>({format:"breditor/rich-inline-format-state",formatVersion:1,schema:{name:"breditor/rich-test",version:1,fingerprint},formatKind:"breditor-footnote/footnote",state:{kind}}))});
 const ids=()=>{let n=0;return ()=>`fn-test-${++n}`;};
 it("anchors one grapheme cluster and finds the reference at a caret",()=>{
  expect(graphemeBefore("ab",2)).toEqual({start:1,end:2});
  expect(graphemeBefore("a\u{1F44D}\u{1F3FD}",5)).toEqual({start:1,end:5});
  expect(graphemeBefore("ab",0)).toBeUndefined();
  expect(footnoteAt(model(null),point(6))?.footnote.id).toBe("n1");
  expect(footnoteAt(model(null),point(5))).toBeUndefined();
 });
 it("Footnote inserts on the grapheme before the caret, edits the reference at a caret, and Remove footnote removes it",()=>{
  const [set,remove]=footnoteControls(core(),true,{newId:ids()});
  const plainCaret=model(caret(3));
  expect(set!.read(plainCaret)).toEqual({kind:"unset",values:{text:""}});
  expect(set!.enabled(plainCaret)).toBe(true);
  expect(footnoteCommand(set!.intent(plainCaret,{text:"  A new note. "})!)).toEqual({kind:"setInlineFormat",data:{change:{kind:"set",formatsJson:JSON.stringify([note("fn-test-1","A new note.")])},targets:[{block:"a",start:"2",end:"3"}]}});
  // A caret right after a reference edits it, keeping its identity.
  const after=model(caret(6));
  expect(set!.read(after)).toEqual({kind:"uniform",values:{text:"First <source>."}});
  expect(set!.intent(after,{text:"Edited."})).toEqual({targets:[{block:"a",start:"5",end:"6"}],footnote:{id:"n1",text:"Edited."}});
  expect(remove!.enabled(after)).toBe(true);
  expect(footnoteCommand(remove!.intent(after,{})!)).toEqual({kind:"setInlineFormat",data:{change:{kind:"remove",format:"breditor-footnote/footnote"},targets:[{block:"a",start:"5",end:"6"}]}});
  // A selection anchors (or edits) its last grapheme; removal covers every reference in a multi-block range.
  expect(set!.intent(model({kind:"text",anchor:point(0),focus:point(3)}),{text:"Range."})!.targets).toEqual([{block:"a",start:"2",end:"3"}]);
  const across=model({kind:"text",anchor:point(0),focus:point(6,"b")});
  expect(remove!.intent(across,{})!.targets).toEqual([{block:"a",start:"5",end:"6"},{block:"a",start:"11",end:"12"},{block:"b",start:"5",end:"6"}]);
  expect(set!.enabled(across)).toBe(false);
  // No text before the caret, an invalid note and a plain caret for removal are refused.
  expect(set!.enabled(model(caret(0)))).toBe(false);expect(()=>set!.intent(model(caret(0)),{text:"x"})).toThrow("caret after the text");
  for(const bad of ["","   ","a\nb","a\u0007b","x".repeat(4097)])expect(()=>set!.intent(plainCaret,{text:bad})).toThrow();
  expect(remove!.enabled(plainCaret)).toBe(false);
  const [disabled]=footnoteControls(core("unavailable"),true);expect(disabled!.enabled(plainCaret)).toBe(false);
  expect(()=>footnoteControls(core(),false)).toThrow("breditor-footnote/footnote");
  expect(isRichFootnoteText("Note.")&&!isRichFootnoteText("\u202Ex")).toBe(true);
  // The default identity is a fresh admitted id.
  const [fresh]=footnoteControls(core(),true),first=fresh!.intent(plainCaret,{text:"x"})!.footnote!.id,second=fresh!.intent(plainCaret,{text:"x"})!.footnote!.id;
  expect(first).toMatch(/^fn-[0-9a-f-]{36}$/);expect(first).not.toBe(second);
 });
 it("local adapters are owner bound; shared adapters publish one set_format dispatch per intent",()=>{
  const owner=core(),controls=footnoteToolbarControls(owner as never,presentation(),{newId:ids()});
  expect(controls.map(c=>c.id)).toEqual(["footnote","remove-footnote"]);
  expect(typeof controls[0]!.open).toBe("function");expect(controls[1]!.open).toBeUndefined();
  const at=model(caret(3));
  expect(controls[0]!.command({core:owner,model:at} as never,undefined,{text:"Note."})).toMatchObject({kind:"setInlineFormat"});
  expect(()=>controls[0]!.command({core:{},model:at} as never,undefined,{text:"Note."})).toThrow("different Rust owner");
  const dispatch=vi.fn(),shared={...core(),dispatch} as never,[set,remove]=sharedFootnoteToolbarControls(shared,publishedPresentation(catalog([footnoteFormat]),recipes),{newId:ids()});
  set!.run({core:shared,model:at,revision:"7"} as never,undefined,{text:"Note."});
  expect(dispatch).toHaveBeenLastCalledWith({commands:[{kind:"set_format",data:{block:"a",offset:2,length:1,format:note("fn-test-1","Note."),enabled:true}}]},"7");
  remove!.run({core:shared,model:model(caret(6)),revision:"8"} as never);
  expect(dispatch).toHaveBeenLastCalledWith({commands:[{kind:"set_format",data:{block:"a",offset:5,length:1,format:note("removed","removed"),enabled:false}}]},"8");
  expect(dispatch).toHaveBeenCalledTimes(2);
 });
 it("adds a Footnote slash item that opens the form, only when the toolbar has the control",()=>{
  const controls=footnoteToolbarControls(core() as never,presentation());
  const items=createRichSlashCommands(controls,standardRichSlashPicks),item=items.find(i=>i.id==="footnote")!;
  expect(item.label).toBe("Footnote");expect(typeof item.open).toBe("function");
  const activate=vi.fn();controls[0]!.attach!({activate,signal:new AbortController().signal} as never);item.open!();expect(activate).toHaveBeenCalledTimes(1);
  expect(createRichSlashCommands([],standardRichSlashPicks).some(i=>i.id==="footnote")).toBe(false);
  expect(standardSharedSlashPicks.some(pick=>pick.id==="footnote"&&pick.control==="footnote"&&pick.open===true)).toBe(true);
 });
 it("control labels, the field and the slash item are localized through the UI catalog",()=>{
  const ui=resolveRichUi(uiDe),[set,remove]=footnoteControls(core(),true);
  ui.checkControls([set!,remove!]);
  expect(ui.control(set!).label).toBe("Fußnote");expect(ui.control(set!).fields![0]!.label).toBe("Fußnotentext");expect(ui.control(remove!).label).toBe("Fußnote entfernen");
  expect(ui.text("footnoteReferenceLabel",{number:"4"})).toBe("Fußnote 4");
 });
});
