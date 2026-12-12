// The shared HTML allowlist serializer (`src/embed.ts`, Rust `html_policy.rs`): the embed policy is the default
// and unchanged; another policy (V6 slice 17 General HTML Support) changes only its own lists.
import {describe,expect,it} from "vitest";
import {embedHtmlElements,embedHtmlPolicy,serializeEmbedHtml,type EmbedHtmlAdapter,type HtmlPolicy} from "../src/embed.js";

type N={tag?:string;text?:string;attributes?:Record<string,string>;children?:N[];comment?:true};
const adapter:EmbedHtmlAdapter<N>={
 kind:node=>node.comment?"other":node.tag!==undefined?"element":"text",
 tag:node=>node.tag!,attributes:node=>Object.entries(node.attributes??{}),children:node=>node.children??[],text:node=>node.text??"",
};
const el=(tag:string,attributes:Record<string,string>={},...children:N[]):N=>({tag,attributes,children});
const t=(text:string):N=>({text});

describe("HTML policy",()=>{
 it("serializes the embed policy by default, byte for byte",()=>{
  const tree=[el("P",{title:"a \"b\"",dir:"ltr",onclick:"x()",style:"c"},t("Hi & "),el("b",{},t("bold")),el("script",{},t("alert(1)")),el("img",{src:"x"}),el("a",{href:"javascript:alert(1)"},t("x")),el("a",{href:"https://example.com/"},t("ok")),el("br")),{comment:true}];
  const expected={html:'<p dir="ltr" title="a &quot;b&quot;">Hi &amp; <b>bold</b><a>x</a><a href="https://example.com/">ok</a><br></p>',removed:6};
  expect(serializeEmbedHtml(tree,adapter)).toEqual(expected);
  expect(serializeEmbedHtml(tree,adapter,embedHtmlPolicy)).toEqual(expected);
  expect(embedHtmlPolicy.elements).toBe(embedHtmlElements);
  expect([embedHtmlElements.size,embedHtmlPolicy.maxDepth,[...embedHtmlPolicy.voidElements]]).toEqual([55,64,["br","hr"]]);
  expect(Object.isFrozen(embedHtmlPolicy)).toBe(true);
 });
 it("keeps attribute names canonical under a permissive policy",()=>{
  const policy:HtmlPolicy={elements:new Set(["p"]),voidElements:new Set(),attribute:(_e,a)=>a.startsWith("data-"),maxDepth:4};
  expect(serializeEmbedHtml([el("p",{"data-a":"1","data-x>y":"2",'data-a"b':"3","data-Q":"4"},t("x"))],adapter,policy)).toEqual({html:'<p data-a="1" data-q="4">x</p>',removed:2});
 });
 it("takes another policy without changing the canonical form or the dropped containers",()=>{
  const policy:HtmlPolicy={elements:new Set(["section","img"]),voidElements:new Set(["img"]),attribute:(_e,a,v)=>a==="class"&&/^[a-z]+$/.test(v),maxDepth:2};
  const tree=[el("section",{class:"note",title:"t"},el("p",{},t("a<b")),el("img",{class:"i",src:"x"}),el("style",{},t("p{}")),el("section",{},el("section",{},t("deep"))))];
  expect(serializeEmbedHtml(tree,adapter,policy).html).toBe('<section class="note">a&lt;b<img class="i"><section>deep</section></section>');
  expect(serializeEmbedHtml(tree,adapter).html).toBe('<section title="t"><p>a&lt;b</p><section><section>deep</section></section></section>');
 });
});
