// @vitest-environment jsdom
import {describe,expect,it} from "vitest";
import {renderStaticDocument,renderStaticDocumentContents,StaticDocumentError} from "../src/static_document.js";
import * as staticModule from "../src/static_document.js";
import {richMentionDisplayStyles} from "../../breditor-experimental-rich-content/src/mention_presentation.js";
import {render} from "../../breditor-experimental-rich-content/src/render.js";
import {presentationModel} from "../../breditor-experimental-rich-content/src/model.js";
import type {RichView} from "../../breditor-experimental-rich-content/src/core.js";
import {envelope,p,type Json} from "./static_document_fixture.js";

const mention=(kind:string,id:string,label:string)=>({type:"breditor/mention",properties:{"breditor/mention-id":id,"breditor/mention-kind":kind,"breditor/mention-label":label}});
const ann=mention("user","u-1","Ann"),strong={type:"breditor/strong",properties:{}};
const run=(text:string,formats:Json[]=[])=>({kind:"text",text,formats}) as Json;
const html=(children:Json[])=>renderStaticDocument(envelope(children),{fragment:true});
const code=(run:()=>unknown):string=>{try{run();}catch(error){expect(error).toBeInstanceOf(StaticDocumentError);return (error as StaticDocumentError).code;}throw new Error("expected a StaticDocumentError");};

describe("static renderer: candidate rich V4 mentions",()=>{
 it("renders each whole mention as one inert chip with the stored label and no link",()=>{
  expect(html([p("a",[run("Hi "),run("@Ann",[ann]),run(" & "),run("@<b>",[mention("tag","t-1","<b>")])])])).toBe(
   '<p data-rich-block="a" data-rich-text="a">Hi <span class="breditor-mention" data-mention-kind="user" data-mention-id="u-1">@Ann</span> &amp; <span class="breditor-mention" data-mention-kind="tag" data-mention-id="t-1">@&lt;b&gt;</span></p>');
  expect(html([p("a",[run("@Ann@Ann",[ann])])])).toBe(
   '<p data-rich-block="a" data-rich-text="a"><span class="breditor-mention" data-mention-kind="user" data-mention-id="u-1">@Ann</span><span class="breditor-mention" data-mention-kind="user" data-mention-id="u-1">@Ann</span></p>');
  expect(html([p("a",[run("@A",[ann]),run("nn",[ann,strong])])])).toContain('<span class="breditor-mention" data-mention-kind="user" data-mention-id="u-1">@A<strong data-rich-format="breditor/strong">nn</strong></span>');
  expect(html([p("a",[run("@Ann",[ann])])])).not.toContain("<a");
  // A section summary is phrasing content like a paragraph: it renders the same chip.
  const section={kind:"element",type:"breditor/details",entityId:null,properties:{"breditor/block-id":"d"},children:[{kind:"element",type:"breditor/details-summary",entityId:null,properties:{"breditor/block-id":"s"},children:[run("Ask "),run("@Ann",[ann])]},p("b",[run("body")])]} as Json;
  expect(html([section])).toContain('Ask <span class="breditor-mention" data-mention-kind="user" data-mention-id="u-1">@Ann</span></summary>');
 });
 it("rejects out-of-domain values and partial mention text",()=>{
  for(const format of [mention("team","u","A"),mention("user","u 1","A"),mention("user","u","A\n"),mention("user","u"," A"),{type:"breditor/mention",properties:{"breditor/mention-id":"u","breditor/mention-kind":"user"}}])
   expect(code(()=>html([p("a",[run("@A",[format])])]))).toBe("format");
  for(const runs of [[run("@An",[ann])],[run("Ann",[ann])],[run("@Ann@A",[ann])],[run("@A",[ann]),run("x"),run("nn",[ann])]])
   expect(code(()=>html([p("a",runs)]))).toBe("grammar");
  expect(code(()=>html([{kind:"element",type:"breditor/code-block",entityId:null,properties:{"breditor/block-id":"c"},children:[run("@Ann",[ann])]} as Json]))).toBe("grammar");
 });
 it("matches the live renderer's chips (minus the contenteditable island)",()=>{
  const document=envelope([p("a",[run("Hi "),run("@A",[ann]),run("nn",[ann,strong]),run(" and "),run("@Plan",[mention("page","p:7","Plan")])]),p("b",[run("plain")])]);
  const view={format:"breditor/rich-view",formatVersion:1,revision:"1",documentJson:JSON.stringify(document),readOnly:true,selection:null,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:0,grid:null,tables:[]} as unknown as RichView;
  const live=globalThis.document.createElement("div");render(live,presentationModel(view,"original"),{});
  for(const chip of live.querySelectorAll(".breditor-mention")){expect(chip.getAttribute("contenteditable")).toBe("false");chip.removeAttribute("contenteditable");}
  const host=globalThis.document.createElement("div");host.innerHTML=renderStaticDocument(document,{fragment:true});
  const chips=(root:Element)=>[...root.querySelectorAll(".breditor-mention")].map(chip=>chip.outerHTML);
  expect(chips(host)).toEqual(chips(live));expect(chips(host)).toHaveLength(2);
  expect([...host.querySelectorAll("p")].map(p=>p.textContent)).toEqual([...live.querySelectorAll("p")].map(p=>p.textContent));
 });
});

describe("static renderer: scoped mention display stylesheet",()=>{
 const scope=":where(.breditor-rich-surface[data-breditor-static]) ";
 const decorated=envelope([p("a",[run("See "),run("@Ann",[ann])])]);
 const display={mentionPresentation:()=>({text:"Ann Lee"})};
 /** The one `<style data-breditor-mentions>` element the renderer emitted. */
 const sheetOf=(html:string)=>{
  const host=globalThis.document.createElement("div");host.innerHTML=html;
  const styles=host.querySelectorAll<HTMLStyleElement>("style[data-breditor-mentions]");expect(styles).toHaveLength(1);
  return styles[0]!;
 };
 /** Selectors and declarations of a stylesheet, parsed by the CSSOM (not by the scoping code). */
 const parsed=(text:string)=>{
  const style=globalThis.document.createElement("style");style.textContent=text;globalThis.document.head.append(style);
  const rules=[...style.sheet!.cssRules] as CSSStyleRule[];style.remove();
  return rules.map(rule=>({selectors:rule.selectorText.split(/,(?![^(]*\))/).map(selector=>selector.trim()),declarations:rule.style.cssText}));
 };
 const emitted=(html:string)=>parsed(sheetOf(html).textContent??"");
 it("prefixes every emitted selector with the :where() static surface scope and keeps the declarations",()=>{
  const full=renderStaticDocument(decorated,display),contents=renderStaticDocumentContents(decorated,display);
  expect(sheetOf(full).textContent).toBe(sheetOf(contents).textContent);
  for(const html of [full,contents]){
   const rules=emitted(html),source=parsed(richMentionDisplayStyles);
   expect(rules).toHaveLength(source.length);expect(rules.length).toBeGreaterThan(0);
   for(const [index,rule] of rules.entries()){
    expect(rule.declarations).toBe(source[index]!.declarations);
    expect(rule.selectors).toEqual(source[index]!.selectors.map(selector=>scope+selector));
    for(const selector of rule.selectors)expect(selector.startsWith(scope)).toBe(true);
   }
  }
  expect(sheetOf(full).textContent).not.toBe(richMentionDisplayStyles);
  // The scoped sheet is module-private: the `./static` route (the whole module) does not export it.
  expect(Object.keys(staticModule).filter(name=>/mention.*styles/i.test(name))).toEqual([]);
 });
 it("matches chips inside the static surface only, not other chips on the host page",()=>{
  const page=globalThis.document.createElement("div");
  // A host page with a decorated chip outside any static surface, a live-editor-like surface, and the static export.
  const outside='<span class="breditor-mention" data-mention-display="X"><span data-mention-text="">@x<b>y</b></span></span>';
  page.innerHTML=`<p id="outside">${outside}</p><div class="breditor-rich-surface" data-breditor-rich="" id="live">${outside}</div>${renderStaticDocument(decorated,display)}`;
  globalThis.document.body.append(page);
  try{
   const surface=page.querySelector("[data-breditor-static]")!;
   const matched=new Set<Element>();
   for(const {selectors} of emitted(renderStaticDocument(decorated,display)))for(const selector of selectors)
    for(const element of page.querySelectorAll(selector.replace(/::before$/,"")))matched.add(element);
   expect(matched.size).toBeGreaterThan(0);
   for(const element of matched)expect(surface.contains(element)).toBe(true);
   expect(surface.querySelector("[data-mention-text]")).not.toBeNull();expect(matched.has(surface.querySelector("[data-mention-text]")!)).toBe(true);
   expect(matched.has(surface.querySelector(".breditor-mention")!)).toBe(true);
  }finally{page.remove();}
 });
 it("styles nothing when the contents are inserted without the documented wrapper",()=>{
  // The documented misuse: contents in a plain element. The scoped rules match nothing there, so the chip
  // shows no display text while its stored `@label` is still aria-hidden (hence the wrapper requirement).
  const bare=globalThis.document.createElement("div");bare.innerHTML=renderStaticDocumentContents(decorated,display);
  globalThis.document.body.append(bare);
  try{
   expect(bare.querySelector("[data-mention-text]")!.getAttribute("aria-hidden")).toBe("true");
   for(const {selectors} of emitted(bare.innerHTML))for(const selector of selectors)
    expect(bare.querySelectorAll(selector.replace(/::before$/,""))).toHaveLength(0);
   // Wrapping the same markup in the static surface makes the rules apply again.
   bare.className="breditor-rich-surface";bare.setAttribute("data-breditor-static","");
   expect(bare.querySelectorAll(scope+".breditor-mention[data-mention-display]")).toHaveLength(1);
  }finally{bare.remove();}
 });
 it("keeps the CSP nonce on the scoped stylesheet",()=>{
  const text=sheetOf(renderStaticDocument(decorated,display)).textContent;
  expect(renderStaticDocument(decorated,{...display,nonce:"bWVudGlvbi1ub25jZQ=="})).toContain(`<style data-breditor-mentions="" nonce="bWVudGlvbi1ub25jZQ==">${text}</style>`);
  expect(renderStaticDocument(decorated,{...display,fragment:true})).not.toContain("<style");
 });
});
