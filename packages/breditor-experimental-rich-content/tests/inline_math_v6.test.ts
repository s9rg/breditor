// @vitest-environment jsdom
// Rich V6 slice 12c: the Inline math control's reading of the selection and the rendered inline formula island.
import {describe,expect,it} from "vitest";
import {inlineMathControlDefinition,renderInlineMathIsland,selectedInlineMath} from "../src/embed.js";
import type {ElementNode} from "../src/model.js";

const math=(source:string)=>({type:"breditor/inline-math",properties:{"breditor/math-source":source}});
const paragraph:ElementNode={kind:"element",type:"breditor/paragraph",properties:{"breditor/block-id":"p"},children:[
 {kind:"text",text:"Area ",formats:[]},{kind:"text",text:"x^2",formats:[math("x^2")]},{kind:"text",text:" and ",formats:[]},{kind:"text",text:"y",formats:[math("y")]}]};
const model=(anchor:number,focus=anchor)=>({view:{selection:{kind:"text",anchor:{block:"p",offset:String(anchor),affinity:"after"},focus:{block:"p",offset:String(focus),affinity:"after"}}},nodes:new Map([["p",paragraph]])});

describe("inline math control",()=>{
 it("reads the formula a selection covers or a caret sits strictly inside",()=>{
  expect(selectedInlineMath(model(5,8))).toBe("x^2");
  expect(selectedInlineMath(model(6))).toBe("x^2");
  expect(selectedInlineMath(model(5))).toBeUndefined();// a caret at an edge is beside it
  expect(selectedInlineMath(model(8))).toBeUndefined();
  expect(selectedInlineMath(model(0,4))).toBeUndefined();
  expect(selectedInlineMath(model(6,14))).toBeUndefined();// two different formulas
  const control=inlineMathControlDefinition();
  expect(control.read(model(6))).toEqual({kind:"uniform",values:{source:"x^2"}});
  expect(control.read(model(1))).toEqual({kind:"unset"});
 });
 it("applies only a one-line bounded nonblank source",()=>{
  const control=inlineMathControlDefinition();
  expect(control.apply({source:"\\frac{a}{b}"})).toBe("\\frac{a}{b}");
  for(const source of [""," ","a\nb","t\tx","x".repeat(1025)])expect(()=>control.apply({source})).toThrow(TypeError);
  expect(control.apply({source:"é".repeat(512)})).toBe("é".repeat(512));
  expect(()=>control.apply({source:"é".repeat(513)})).toThrow(TypeError);
 });
 it("previews through the host inline renderer only",()=>{
  const plain=document.createElement("div");inlineMathControlDefinition().preview({source:"x"},plain);expect(plain.childNodes.length).toBe(0);
  const target=document.createElement("div");
  inlineMathControlDefinition({embeds:{inlineMath:(source,into)=>{into.textContent=`[${source}]`;return true;}}}).preview({source:"x"},target);
  expect(target.textContent).toBe("[x]");
 });
});

describe("inline math island",()=>{
 const unit=(source:string)=>{const span=document.createElement("span");span.className="breditor-inline-math";span.append(document.createTextNode(source));return span;};
 it("keeps the source text in the light DOM and renders into a shadow root",()=>{
  const span=unit("x^2");
  renderInlineMathIsland(document,span,"x^2",(source,target)=>{target.innerHTML=`<b>${source}</b>`;return true;});
  expect(span.contentEditable).toBe("false");
  expect(span.dataset["inlineMathState"]).toBe("ready");
  // Text offsets see only the source; the rendering lives outside the editable text flow.
  expect(span.textContent).toBe("x^2");
  const island=span.querySelector(".breditor-inline-math-island")!;
  expect(island.getAttribute("aria-hidden")).toBe("true");
  expect(island.shadowRoot?.querySelector("b")?.textContent).toBe("x^2");
 });
 it("shows the source when the renderer fails, throws or renders nothing",async()=>{
  for(const renderer of [()=>false,()=>{throw Error("x");},()=>true,async()=>false]){
   const span=unit("bad");renderInlineMathIsland(document,span,"bad-"+Math.random(),renderer as never);await Promise.resolve();await Promise.resolve();
   expect(span.dataset["inlineMathState"]).toBe("error");expect(span.querySelector(".breditor-inline-math-island")).toBeNull();
   expect(span.textContent).toBe("bad");
  }
 });
 it("shows a cached rendering at once while an asynchronous renderer runs again",async()=>{
  let calls=0;const renderer=async(source:string,target:HTMLElement)=>{calls++;await new Promise(resolve=>setTimeout(resolve,5));target.innerHTML=`<i>${source}</i>`;return true;};
  const first=unit("c");renderInlineMathIsland(document,first,"cached-source",renderer);
  expect(first.dataset["inlineMathState"]).toBe("source");
  await new Promise(resolve=>setTimeout(resolve,20));expect(first.dataset["inlineMathState"]).toBe("ready");
  const second=unit("c");renderInlineMathIsland(document,second,"cached-source",renderer);
  expect(second.dataset["inlineMathState"]).toBe("ready");
  expect(second.querySelector(".breditor-inline-math-island")!.shadowRoot!.firstElementChild!.outerHTML).toBe("<span><i>cached-source</i></span>");
  expect(calls).toBe(2);
  // An appending renderer never draws over the cached rendering.
  await new Promise(resolve=>setTimeout(resolve,20));
  expect(second.querySelector(".breditor-inline-math-island")!.shadowRoot!.innerHTML).toBe("<span><i>cached-source</i></span>");
 });
 it("a synchronous appending renderer shows one rendering on a cache hit",()=>{
  const renderer=(source:string,target:HTMLElement)=>{const mi=document.createElement("mi");mi.textContent=source;target.append(mi);return true;};
  renderInlineMathIsland(document,unit("s"),"append-source",renderer);
  const again=unit("s");renderInlineMathIsland(document,again,"append-source",renderer);
  expect(again.querySelector(".breditor-inline-math-island")!.shadowRoot!.textContent).toBe("append-source");
 });
});
