import MarkdownIt from "markdown-it";
import {expect,it} from "vitest";
import {Budget} from "../src/budget.js";
import {generalAttributeAdmitted} from "../src/general_html.js";
import {headingReferenceLiteral} from "../src/heading_cross_references.js";
import {attribute,htmlTree,isElement,plainText,type HtmlElement,type HtmlNode} from "../src/html_tree.js";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
import type {Element,Literal,Text} from "../src/wire.js";

const text=(value:string,...formats:Literal[]):Text=>({kind:"text",text:value,formats});
const block=(type:string,id:string,children:Element["children"],properties:Record<string,unknown>={}):Element=>({
  kind:"element",type:`breditor/${type}`,entityId:null,properties:{
    "breditor/block-id":id,...Object.fromEntries(Object.entries(properties).map(([name,value])=>[`breditor/${name}`,value])),
  },children,
});
const heading=(id:string,label:string,bookmark?:string)=>block("heading",id,[text(label)],{level:2,...(bookmark?{bookmark}:{})});
const paragraph=(id:string,...children:Text[])=>block("paragraph",id,children);
const reference=(target:string,cached:string,display:1|2=1,...formats:Literal[])=>text(cached,...formats,headingReferenceLiteral({kind:"heading",id:target,cached,display}));
const markdownRenderer=new MarkdownIt({html:true});

function exported(children:Element[],contents=false){
  const owner:InterchangeOwner={
    supportsClipboardInterchange:()=>true,supportsBookmarks:()=>true,supportsCrossReferences:()=>true,
    admitClipboardRoot(){throw new Error("The export only validates existing native records");},
    validateClipboard(source){return {format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:"flow",structuredJson:source,plainText:""};},
  };
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children};
  const result=createRichInterchange(owner).exportMarkdown(JSON.stringify({document:{root}}),{contents});
  if(!result.ok)throw new Error(result.error);
  return result;
}

function rendered(markdown:string):HtmlElement[]{
  const elements:HtmlElement[]=[];
  const visit=(node:HtmlNode)=>{if(isElement(node)){elements.push(node);node.childNodes.forEach(visit);}};
  htmlTree(markdownRenderer.render(markdown),new Budget()).forEach(visit);
  return elements;
}

it("exports real fragment destinations and links while respecting contents slugs and reserved ids",()=>{
  const strong={type:"breditor/strong",properties:{}};
  // A general HTML id can use the HTML-only xref prefix. Markdown's own toc prefix is reserved.
  const foreign=block("paragraph","foreign",[text("Foreign")],{"html-attributes":'id="xref-target"'});
  expect(generalAttributeAdmitted("p","id","toc-target")).toBe(false);
  const output=exported([
    heading("before","Current <&>"),
    paragraph("see",reference("target","Old title",1,strong),text(" / "),reference("target","9",2),
      text(" / "),reference("bookmarked","Outdated"),text(" / "),reference("missing","Missing <&>")),
    heading("target","Current <&>"),heading("after","Current <&>"),heading("bookmarked","Bookmark","stable"),
    foreign,
  ],true);
  expect(output.value).not.toMatch(/data-(?:xref|breditor-xref)/);
  expect(output.value).toContain("* [Current \\<\\&\\>](#current-)");
  expect(output.value).toContain("* [Current \\<\\&\\>](#toc-target)");
  expect(output.value).toContain("* [Current \\<\\&\\>](#current--2)");
  expect(output.value).toContain("* [Bookmark](#bm-stable)");
  const nodes=rendered(output.value);
  expect(nodes.filter(node=>attribute(node,"id")).map(node=>[node.tagName,attribute(node,"id")]))
    .toEqual([["h2","toc-target"],["h2","bm-stable"],["p","xref-target"]]);
  expect(nodes.filter(node=>node.tagName==="a").slice(4).map(node=>[attribute(node,"href"),plainText(node)]))
    .toEqual([["#toc-target","Current <&>"],["#toc-target","2"],["#bm-stable","Bookmark"]]);
  expect(output.value).toContain('<a href="#toc-target"><strong>Current &lt;&amp;&gt;</strong></a>');
  expect(output.value).toContain("Missing &lt;&amp;&gt;");
  expect(output.losses).toEqual([{code:"markdown-feature",count:4,effect:"compatibility"},{code:"removed-content",count:1,effect:"loss"}]);
});

it("links across emitted notes and main flow with original ordinals and a cache for omitted notes",()=>{
  const noteMarker= text(".",{type:"breditor/note-reference",properties:{"breditor/note-id":"visible","breditor/note-kind":2}});
  const omitted=block("note","omitted",[heading("omitted-title","Omitted")],{"note-id":"omitted","note-kind":1});
  const visible=block("note","visible",[heading("visible-title","Endnote title"),paragraph("note-label",reference("main-title","Main cache"))],{"note-id":"visible","note-kind":2});
  const output=exported([
    heading("main-title","Main title"),
    paragraph("in-body",reference("visible-title","Note cache"),text(" / "),reference("visible-title","8",2),
      text(" / "),reference("omitted-title","Omitted cache"),noteMarker),
    block("notes","breditor-notes",[omitted,visible]),
  ]);
  const nodes=rendered(output.value);
  expect(nodes.filter(node=>node.tagName==="h2").map(node=>[attribute(node,"id"),plainText(node)]))
    .toEqual([["toc-main-title","Main title"],["toc-visible-title","Endnote title"]]);
  expect(nodes.filter(node=>node.tagName==="a"&&attribute(node,"href")?.startsWith("#toc-"))
    .map(node=>[attribute(node,"href"),plainText(node)]))
    .toEqual([["#toc-visible-title","Endnote title"],["#toc-visible-title","3"],["#toc-main-title","Main title"]]);
  expect(output.value).toContain("Omitted cache");
  expect(output.value).not.toContain("toc-omitted-title");
  expect(output.losses).toEqual([
    {code:"markdown-feature",count:3,effect:"compatibility"},
    {code:"note-unreferenced",count:1,effect:"loss"},
    {code:"removed-content",count:1,effect:"loss"},
  ]);
});

it("leaves a cached label for an ambiguous destination supplied by a staging owner",()=>{
  const output=exported([heading("duplicate","One"),heading("duplicate","Two"),paragraph("see",reference("duplicate","Cached"))]);
  expect(output.value).toContain("## One\n\n## Two");
  expect(output.value).toContain(">Cached</p>");
  expect(output.value).not.toContain("toc-duplicate");
  expect(output.losses).toEqual([{code:"markdown-feature",count:1,effect:"compatibility"},{code:"removed-content",count:1,effect:"loss"}]);
});

it("keeps the fragment destination when the target follows the list marker",()=>{
  const list=block("bullet-list","list",[
    block("list-item","item",[heading("target","Nested heading"),paragraph("body",text("List body"))]),
  ]);
  const output=exported([paragraph("see",reference("target","Cached heading")),list]);
  const nodes=rendered(output.value);
  const item=nodes.find(node=>node.tagName==="li");
  const target=item?.childNodes.find(node=>isElement(node)&&attribute(node,"id")==="toc-target");
  expect(target&&isElement(target)&&plainText(target)).toBe("Nested heading");
  expect(nodes.filter(node=>node.tagName==="a").map(node=>[attribute(node,"href"),plainText(node)]))
    .toEqual([["#toc-target","Nested heading"]]);
});
