// The embed policy's layout extension (owner decision 2026-12-11; Rust `html_policy::embed_style_admitted`): an inert
// `<button type="button">` and canonical `style` declarations. Every banned construct has its own negative case, and
// HTML export re-checks a stored snippet before writing it.
import {describe,expect,it} from "vitest";
import {canonicalEmbedStyle,embedHtmlAdmitted,embedHtmlElements,embedStyleAdmitted,embedStyleLimits,embedStyleProperties,serializeEmbedHtml,type EmbedHtmlAdapter} from "../src/embed.js";
import {readFileSync} from "node:fs";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";

type N={tag?:string;text?:string;attributes?:Record<string,string>;children?:N[]};
const adapter:EmbedHtmlAdapter<N>={kind:node=>node.tag!==undefined?"element":"text",tag:node=>node.tag!,attributes:node=>Object.entries(node.attributes??{}),children:node=>node.children??[],text:node=>node.text??""};
const el=(tag:string,attributes:Record<string,string>={},...children:N[]):N=>({tag,attributes,children});
const t=(text:string):N=>({text});
const html=(...nodes:N[])=>serializeEmbedHtml(nodes,adapter);

describe("embed layout extension",()=>{
 it("lists exactly the Rust properties and elements",()=>{
  const rust=readFileSync(new URL("../../../crates/breditor-core/src/rich_content/html_policy.rs",import.meta.url),"utf8");
  const list=(name:string)=>[...new RegExp(`pub const ${name}: &\\[&str\\] = &\\[([^\\]]*)\\]`).exec(rust)![1]!.matchAll(/"([^"]+)"/g)].map(m=>m[1]);
  expect([...embedStyleProperties].sort()).toEqual(list("EMBED_STYLE_PROPERTIES").sort());
  const elements=[.../elements: &\[([^\]]*)\]/.exec(rust)![1]!.matchAll(/"([^"]+)"/g)].map(m=>m[1]);
  expect([...embedHtmlElements].sort()).toEqual(elements.sort());
 });

 it("keeps an inert type=button button and drops every other button attribute",()=>{
  expect(html(el("button",{type:"button",title:"Go",onclick:"x()",form:"f",formaction:"https://evil.example/",name:"n",value:"v",autofocus:""},t("Go")))).toEqual({html:'<button title="Go" type="button">Go</button>',removed:6});
  expect(html(el("BUTTON",{TYPE:"button"},t("Go"))).html).toBe('<button type="button">Go</button>');
 });
 it("unwraps a button that is not type=button, keeping its text",()=>{
  for(const attributes of [{},{type:"submit"},{type:"reset"},{type:"Button "}])
   expect(html(el("button",attributes,t("Send"))),JSON.stringify(attributes)).toMatchObject({html:"Send"});
  expect(html(el("form",{},el("button",{type:"button"},t("x")))).html).toBe("");
 });
 it("canonicalizes style declarations",()=>{
  expect(canonicalEmbedStyle(" Display : Flex ;GAP: 4px  8px;color:RED; ")).toBe("display:flex;gap:4px 8px;color:red");
  expect(canonicalEmbedStyle("margin-left:1px;margin:0;margin-left:2px")).toBe("margin:0;margin-left:2px");
  expect(canonicalEmbedStyle("grid-template-columns:repeat(2, minmax(0, 1fr));width:calc(100% - 2px);background-color:rgb(1, 2, 3)")).toBe("grid-template-columns:repeat(2, minmax(0, 1fr));width:calc(100% - 2px);background-color:rgb(1, 2, 3)");
  expect(html(el("div",{style:"display:flex; position:relative"},t("x"))).html).toBe('<div style="display:flex;position:relative">x</div>');
 });
 it("refuses each banned construct",()=>{
  const banned:Record<string,string>={
   url:"background-color:url(https://evil.example/x)",urlUpper:"width:URL(x)",imageSet:"color:image-set(x 1x)",variable:"color:var(--x)",env:"width:env(safe-area-inset-left)",attr:"width:attr(data-w)",
   expression:"width:expression(alert(1))",behavior:"behavior:url(x.htc)",binding:"-moz-binding:url(x)",fixed:"position:fixed",sticky:"position:sticky",absolute:"position:absolute",
   zIndex:"z-index:9999",transform:"transform:translate(0,0)",background:"background:red",content:"content:x",pointer:"pointer-events:none",cursor:"cursor:pointer",
   important:"color:red !important",escape:"color:\\72 ed",comment:"color:red/**/",quote:"font-size:'x'",atRule:"@import x",custom:"--x:1",unknownFunction:"width:foo(1px)",
   tooLong:`width:${"1".repeat(embedStyleLimits.valueBytes)}px`,
  };
  for(const [name,style] of Object.entries(banned))expect(canonicalEmbedStyle(style),name).toBeUndefined();
  const many=["margin","padding","width","height","color","gap","order","top","left","right","bottom","float","clear","opacity","flex","display","overflow","overflow-x","overflow-y","row-gap","column-gap","min-width","max-width","min-height","max-height","line-height","font-size","font-weight","font-style","text-align","text-indent","word-break","white-space"];
  expect(many.length).toBeGreaterThan(embedStyleLimits.declarations);
  expect(embedStyleAdmitted(many.map(name=>`${name}:1`).join(";"))).toBe(false);
  expect(embedStyleAdmitted("width:"+"1".repeat(250)+"px;height:"+"1".repeat(250)+"px;margin:"+"1".repeat(250)+"px;padding:"+"1".repeat(250)+"px")).toBe(false);
  // A banned declaration is dropped while the admitted ones stay; an attribute with nothing admitted is removed.
  expect(html(el("div",{style:"position:fixed;color:red"},t("x"))).html).toBe('<div style="color:red">x</div>');
  expect(html(el("div",{style:"position:fixed"},t("x")))).toEqual({html:"<div>x</div>",removed:1});
 });
 it("the canonical checker refuses non-canonical stored snippets",()=>{
  expect(embedHtmlAdmitted('<div style="display:flex;gap:4px"><button type="button">Go</button></div>')).toBe(true);
  for(const stored of ['<button>Go</button>','<button type="submit">Go</button>','<button onclick="x()" type="button">Go</button>','<div style="display: flex">x</div>','<div style="Display:flex">x</div>',
   '<div style="display:flex;">x</div>','<div style="color:red;color:blue">x</div>','<div style="position:fixed">x</div>','<div style="width:url(x)">x</div>','<form><button type="button">x</button></form>','<div>x'])
   expect(embedHtmlAdmitted(stored),stored).toBe(false);
 });
 it("HTML export re-checks a stored snippet and refuses one outside the policy",()=>{
  const owner:InterchangeOwner={supportsClipboardInterchange:()=>true,supportsEmbeds:()=>true,
   admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
   validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:"flow",structuredJson:source,plainText:""};}};
  const clipboard=(source:string)=>JSON.stringify({kind:"flow",document:{root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children:[
   {kind:"element",type:"breditor/embed",entityId:null,properties:{"breditor/block-id":"h","breditor/embed-kind":"html","breditor/source":source},children:[]}]}}});
  const interchange=createRichInterchange(owner);
  const ok=interchange.exportHtml(clipboard('<div style="display:flex"><button type="button">Go</button></div>'));
  if(!ok.ok)throw Error(ok.error);
  expect(ok.value).toContain('<div style="display:flex"><button type="button">Go</button></div>');
  const back=interchange.importHtml(ok.value);if(!back.ok)throw Error(back.error);
  expect(JSON.parse(back.value.structuredJson).document.root.children[0].properties["breditor/source"]).toBe('<div style="display:flex"><button type="button">Go</button></div>');
  for(const tampered of ['<button onclick="alert(1)" type="button">x</button>','<div style="position:fixed">x</div>','<script>alert(1)</script>']){
   const result=interchange.exportHtml(clipboard(tampered));
   expect(result.ok,tampered).toBe(false);
  }
 });
});
