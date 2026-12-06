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
 const decorated=envelope([p("a",[run("See "),run("@Ann",[ann])])]);
 const display={mentionPresentation:()=>({text:"Ann Lee"})};
 /** The one `<style data-breditor-mentions>` element the renderer emitted. */
 const sheetOf=(html:string)=>{
  const host=globalThis.document.createElement("div");host.innerHTML=html;
  const styles=host.querySelectorAll<HTMLStyleElement>("style[data-breditor-mentions]");expect(styles).toHaveLength(1);
  return styles[0]!;
 };
 /** Selectors and declarations of style rules, parsed by the CSSOM (not by the scoping code). */
 const styleRules=(rules:readonly CSSRule[])=>(rules as CSSStyleRule[]).map(rule=>({selectors:rule.selectorText.split(/,(?![^(]*\))/).map(selector=>selector.trim()),declarations:rule.style.cssText}));
 const sheetRules=(text:string)=>{
  const style=globalThis.document.createElement("style");style.textContent=text;globalThis.document.head.append(style);
  const rules=[...style.sheet!.cssRules];style.remove();
  return rules;
 };
 /** The emitted sheet must be exactly one prelude-less `@scope` block; returns its style rules. */
 const scopedRules=(html:string)=>{
  const rules=sheetRules(sheetOf(html).textContent??"");
  expect(rules).toHaveLength(1);
  const scope=rules[0] as CSSScopeRule;
  expect(scope.constructor.name).toBe("CSSScopeRule");
  expect(scope.cssText.replace(/\s+/g," ").startsWith("@scope {")).toBe(true);
  return styleRules([...scope.cssRules]);
 };
 /** Elements the scoped rules match when the scoping root is `root` (implicit `:scope ` descendant prefix). */
 const matchedWithin=(root:Element,rules:ReturnType<typeof styleRules>)=>{
  const matched=new Set<Element>();
  for(const {selectors} of rules)for(const selector of selectors)
   for(const element of root.querySelectorAll(`:scope ${selector.replace(/::before$/,"")}`))matched.add(element);
  return matched;
 };
 it("wraps the unchanged display rules in one prelude-less @scope block",()=>{
  const full=renderStaticDocument(decorated,display),contents=renderStaticDocumentContents(decorated,display);
  expect(sheetOf(full).textContent).toBe(sheetOf(contents).textContent);
  expect(sheetOf(full).textContent).toBe(`@scope{${richMentionDisplayStyles}}`);
  for(const html of [full,contents]){
   const rules=scopedRules(html),source=styleRules(sheetRules(richMentionDisplayStyles));
   expect(rules.length).toBeGreaterThan(0);expect(rules).toEqual(source);
  }
  // The static sheet is module-private: the `./static` route (the whole module) does not export it.
  expect(Object.keys(staticModule).filter(name=>/mention.*styles/i.test(name))).toEqual([]);
 });
 it("scopes to the parent of the emitted <style>, never to other chips or static surfaces on the page",()=>{
  const page=globalThis.document.createElement("div");
  const outside='<span class="breditor-mention" data-mention-display="X"><span data-mention-text="">@x<b>y</b></span></span>';
  // A decorated chip outside any surface, a live-editor-like surface, a second static surface without
  // its own sheet (for example a host that stripped it), and the static export.
  page.innerHTML=`<p id="outside">${outside}</p><div class="breditor-rich-surface" data-breditor-rich="" id="live">${outside}</div><div class="breditor-rich-surface" data-breditor-rich="" data-breditor-static="" id="other">${outside}</div>${renderStaticDocument(decorated,display)}`;
  globalThis.document.body.append(page);
  try{
   const style=page.querySelector("style[data-breditor-mentions]")!,root=style.parentElement!;
   expect(root.matches(".breditor-rich-surface[data-breditor-static]:not(#other)")).toBe(true);
   const rules=scopedRules(renderStaticDocument(decorated,display));
   const matched=matchedWithin(root,rules);
   expect(matched.has(root.querySelector("[data-mention-text]")!)).toBe(true);
   expect(matched.has(root.querySelector(".breditor-mention")!)).toBe(true);
   for(const element of matched)expect(root.contains(element)).toBe(true);
   for(const id of ["outside","live","other"])for(const element of page.querySelector(`#${id}`)!.querySelectorAll("*"))expect(matched.has(element)).toBe(false);
  }finally{page.remove();}
 });
 it("applies inside whatever element directly contains the contents output",()=>{
  // The scoping root is the style's parent, so contents placed in a host-owned element still show display text.
  const bare=globalThis.document.createElement("div");bare.innerHTML=renderStaticDocumentContents(decorated,display);
  globalThis.document.body.append(bare);
  try{
   expect(bare.querySelector("style[data-breditor-mentions]")!.parentElement).toBe(bare);
   expect(bare.querySelector("[data-mention-text]")!.getAttribute("aria-hidden")).toBe("true");
   expect(matchedWithin(bare,scopedRules(bare.innerHTML)).has(bare.querySelector("[data-mention-text]")!)).toBe(true);
  }finally{bare.remove();}
 });
 it("keeps the CSP nonce on the scoped stylesheet",()=>{
  const text=sheetOf(renderStaticDocument(decorated,display)).textContent;
  expect(renderStaticDocument(decorated,{...display,nonce:"bWVudGlvbi1ub25jZQ=="})).toContain(`<style data-breditor-mentions="" nonce="bWVudGlvbi1ub25jZQ==">${text}</style>`);
  expect(renderStaticDocument(decorated,{...display,fragment:true})).not.toContain("<style");
 });
});
