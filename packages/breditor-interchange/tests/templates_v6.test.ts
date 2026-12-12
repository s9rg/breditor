import {describe,it,expect} from "vitest";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
import {fieldFromSpan,fieldOf,isFieldLabel,isFieldName,isFieldValue} from "../src/templates.js";
import * as rich from "../../breditor-experimental-rich-content/src/templates.js";
import {rootOf} from "./docx_import_support.js";

/** Rich V6 merge fields and template slots (docs/RICH_LANGUAGE_V6.md slice 19) through HTML and Markdown. Parser-unit
 * staging owners: V6 (`supportsTemplates`) and an older owner; native admission is covered by the Rust tests. */
function owner(templates:boolean):InterchangeOwner{
 return {supportsClipboardInterchange:()=>true,...(templates?{supportsTemplates:()=>true}:{}),
  admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
  validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}};
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J=any;
const field=(name:string,label:string,fallback?:string)=>({type:"breditor/merge-field",properties:{"breditor/field-name":name,"breditor/field-label":label,...(fallback!==undefined?{"breditor/field-default":fallback}:{})}});
const strong={type:"breditor/strong",properties:{}};
const run=(text:string,formats:J[]=[])=>({kind:"text",text,formats});
const paragraph=(id:string,children:J[])=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children});
const slot=(id:string,name:string,label:string,required:boolean,children:J[])=>({kind:"element",type:"breditor/template-slot",entityId:null,properties:{"breditor/block-id":id,"breditor/slot-name":name,"breditor/slot-label":label,...(required?{"breditor/slot-required":true}:{})},children});
const doc=(children:J[])=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children});
const letter=doc([
 paragraph("p",[run("Dear "),run("First name",[field("first_name","First name","friend"),strong]),run(" of "),run("City <&>",[field("city","City <&>")]),run(".")]),
 slot("s","body","Letter \"body\"",true,[paragraph("sp",[run("Write here")])]),
 slot("t","sign","Sign-off",false,[paragraph("tp",[run("Regards")])]),
]);
const clipboard=JSON.stringify({kind:"flow",document:{root:letter}});
const strip=(node:J):J=>node.kind==="text"?node:{type:node.type,properties:Object.fromEntries(Object.entries(node.properties).filter(([k])=>k!=="breditor/block-id")),children:node.children.map(strip)};

describe("rich V6 merge fields and template slots",()=>{
 it("keeps the field and slot laws identical to the rich-content package",()=>{
  const samples=["","a","_a","1a","a b","First name"," x","x".repeat(64),"x".repeat(65),"x".repeat(257),"x".repeat(1025),"a\u0000","a\u202E","\ud800","é"];
  for(const value of samples){
   expect(isFieldName(value),value).toBe(rich.isRichFieldName(value));
   expect(isFieldLabel(value),value).toBe(rich.isRichFieldLabel(value));
   expect(isFieldValue(value),value).toBe(rich.isRichFieldValue(value));
  }
  const literal=field("a","A","d");expect(fieldOf(literal)).toEqual(rich.mergeFieldOf(literal));
 });
 it("exports the marked span and div and round-trips them on a V6 owner",()=>{
  const html=createRichInterchange(owner(true)).exportHtml(clipboard);if(!html.ok)throw Error(html.error);
  expect(html.losses).toEqual([]);
  expect(html.value).toContain('<span data-merge-field="first_name" data-default="friend"><strong>First name</strong></span>');
  expect(html.value).toContain('<span data-merge-field="city">City &lt;&amp;&gt;</span>');
  expect(html.value).toContain('<div data-template-slot="body" data-label="Letter &quot;body&quot;" data-required>');
  expect(html.value).toContain('<div data-template-slot="sign" data-label="Sign-off">');
  const back=rootOf(createRichInterchange(owner(true)).importHtml(html.value));
  expect(back.children.map(strip)).toEqual(letter.children.map(strip));
 });
 it("keeps labels and content as ordinary text on an older owner and outside the law",()=>{
  const html=createRichInterchange(owner(true)).exportHtml(clipboard);if(!html.ok)throw Error(html.error);
  const old=rootOf(createRichInterchange(owner(false)).importHtml(html.value));
  const text=JSON.stringify(old);
  expect(text).not.toContain("merge-field");expect(text).not.toContain("template-slot");
  expect(text).toContain("First name");expect(text).toContain("Write here");
  expect(fieldFromSpan("span",n=>({"data-merge-field":"1bad"} as Record<string,string>)[n],"Label")).toBeUndefined();
  expect(fieldFromSpan("span",n=>({"data-merge-field":"ok"} as Record<string,string>)[n],"two  spaces")).toBeUndefined();
  const nested=rootOf(createRichInterchange(owner(true)).importHtml('<div data-template-slot="a" data-label="A"><div data-template-slot="b" data-label="B"><p>x</p></div></div>'));
  expect(JSON.stringify(nested).match(/template-slot/g)?.length).toBe(1);
 });
 it("writes labels and slot content as Markdown text with a markdown-feature notice",()=>{
  const md=createRichInterchange(owner(true)).exportMarkdown(clipboard);if(!md.ok)throw Error(md.error);
  expect(md.losses.map((loss:J)=>loss.code)).toContain("markdown-feature");
  expect(md.value).toContain("Dear **First name** of City \\<\\&\\>\\.\n\nWrite here\n\nRegards");
  expect(md.value).toContain("Write here");expect(md.value).toContain("Regards");
  expect(md.value).not.toContain("data-merge-field");
 });
});
