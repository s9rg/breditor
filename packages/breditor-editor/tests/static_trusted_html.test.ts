// @vitest-environment node
import {afterEach,describe,expect,it,vi} from "vitest";
import {renderStaticDocument,renderStaticDocumentContents} from "../src/static_document.js";
import {el,envelope,p,text} from "./static_document_fixture.js";

const document=envelope([p("a",[text("Trusted <b>")])]);
const styled=envelope([el("code-block",{"block-id":"c",language:"ts"},[text("const x = 1;")]),p("a",[text("x")])]);
const load=async()=>{vi.resetModules();return import("../src/static_document.js");};
afterEach(()=>{vi.unstubAllGlobals();});

describe("static render under Trusted Types",()=>{
 it("returns the plain renderer string where Trusted Types are absent (server rendering)",async()=>{
  const {renderStaticDocumentTrustedContents}=await load();
  expect(renderStaticDocumentTrustedContents(document)).toBe(renderStaticDocumentContents(document));
 });
 it("wraps only renderer output through one lazily created policy named breditor-static-html",async()=>{
  const created:string[]=[],wrapped:string[]=[];
  vi.stubGlobal("trustedTypes",{createPolicy(name:string,rules:{createHTML(input:string):string}){
   created.push(name);
   return {createHTML:(input:string)=>{wrapped.push(input);return Object.freeze({trusted:rules.createHTML(input)});}};
  }});
  const {renderStaticDocumentTrustedContents,staticTrustedTypesPolicyName}=await load();
  expect(created).toEqual([]);
  const first=renderStaticDocumentTrustedContents(document),second=renderStaticDocumentTrustedContents(document);
  expect(staticTrustedTypesPolicyName).toBe("breditor-static-html");
  expect(created).toEqual(["breditor-static-html"]);
  expect(first).toEqual({trusted:renderStaticDocumentContents(document)});
  expect(second).toEqual(first);
  expect(wrapped.every(html=>html.includes("Trusted &lt;b&gt;"))).toBe(true);
 });
 it("falls back to the plain string when the host refuses the policy name (default policy, duplicate copy)",async()=>{
  const attempts:string[]=[];
  vi.stubGlobal("trustedTypes",{createPolicy(name:string){attempts.push(name);throw new TypeError(`Policy "${name}" disallowed`);}});
  const {renderStaticDocumentTrustedContents}=await load();
  expect(renderStaticDocumentTrustedContents(document)).toBe(renderStaticDocumentContents(document));
  expect(renderStaticDocumentTrustedContents(document)).toBe(renderStaticDocumentContents(document));
  expect(attempts).toEqual(["breditor-static-html"]);
 });
});

describe("static render stylesheet nonces",()=>{
 const tags=(html:string)=>[...html.matchAll(/<style\b[^>]*>/g)].map(match=>match[0]);
 const options={print:true,legalListNumbering:true,codeHighlighting:true} as const;
 it("emits no nonce attribute by default",()=>{
  const html=renderStaticDocument(styled,options);
  expect(tags(html)).toHaveLength(3);
  expect(html).not.toContain("nonce=");
 });
 it("copies an explicit nonce onto every emitted style element",()=>{
  const value=tags(renderStaticDocument(styled,{...options,nonce:"c3RhdGljLXJlbmRlci1ub25jZQ=="}));
  expect(value).toEqual([
   '<style data-breditor-print="" nonce="c3RhdGljLXJlbmRlci1ub25jZQ==">',
   '<style data-breditor-legal-lists="" nonce="c3RhdGljLXJlbmRlci1ub25jZQ==">',
   '<style data-breditor-code-highlighting="" nonce="c3RhdGljLXJlbmRlci1ub25jZQ==">',
  ]);
 });
 it("treats an empty nonce as none and rejects markup-breaking values",()=>{
  expect(renderStaticDocument(styled,{...options,nonce:""})).not.toContain("nonce=");
  for(const nonce of ['x" onload="y',"a b","<",1 as unknown as string])expect(()=>renderStaticDocument(styled,{...options,nonce})).toThrow(TypeError);
 });
 it("lets an explicit empty nonce fall back to the published meta carrier",async()=>{
  vi.stubGlobal("document",{querySelector:(selector:string)=>selector==='meta[property="csp-nonce"]'?{nonce:"ZW1wdHktZmFsbHMtYmFjaw==",getAttribute:()=>""}:null});
  const {renderStaticDocumentTrustedContents}=await load();
  const html=renderStaticDocumentTrustedContents(styled,{codeHighlighting:true,nonce:""}) as string;
  expect(tags(html)).toEqual(['<style data-breditor-code-highlighting="" nonce="ZW1wdHktZmFsbHMtYmFjaw==">']);
 });
 it("defaults the trusted wrapper's nonce to the published meta carrier",async()=>{
  vi.stubGlobal("document",{querySelector:(selector:string)=>selector==='meta[property="csp-nonce"]'?{nonce:"bWV0YS1ub25jZS12YWx1ZQ==",getAttribute:()=>""}:null});
  const {renderStaticDocumentTrustedContents}=await load();
  const html=renderStaticDocumentTrustedContents(styled,{codeHighlighting:true}) as string;
  expect(tags(html)).toEqual(['<style data-breditor-code-highlighting="" nonce="bWV0YS1ub25jZS12YWx1ZQ==">']);
 });
});
