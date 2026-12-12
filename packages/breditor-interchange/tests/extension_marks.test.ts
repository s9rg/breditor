import {describe,it,expect} from "vitest";
import {createRichInterchange,type InterchangeOwner,type RichExtensionMarkConverter} from "../src/index.js";

/** Declarative HTML converters for extension marks (docs/EXTENSION_SDK.md). A staging owner whose inline catalog
 * declares `example/level` (required integer 1–3, optional string note) and `example/flag` (no properties). Native
 * admission of the converted runs is covered in the browser spec against the real Rust/Wasm owner. */
const catalog=JSON.stringify({format:"breditor/inline-format-catalog",formatVersion:1,formats:[
 {kind:"breditor-inline/emphasis",revision:1,properties:[]},
 {kind:"example/level",revision:1,properties:[
  {name:"example/level",presence:"required",valueType:{kind:"integer",minimum:1,maximum:3}},
  {name:"example/note",presence:"optional",valueType:{kind:"string",minimumUtf8Bytes:1,maximumUtf8Bytes:8}}]},
 {kind:"example/flag",revision:1,properties:[{name:"example/on",presence:"optional",valueType:{kind:"boolean"}}]}]});
function owner(withCatalog=true):InterchangeOwner{
 return {supportsClipboardInterchange:()=>true,...(withCatalog?{inlineCatalogJson:()=>catalog}:{}),
  admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
  validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}};
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J=any;
const converters:readonly RichExtensionMarkConverter[]=[
 {format:"example/level",className:"x-level",attributes:{"example/level":"data-level","example/note":"data-note"}},
 {format:"example/flag",className:"x-flag",attributes:{"example/on":"data-on"}},
];
const run=(text:string,formats:J[]=[])=>({kind:"text",text,formats});
const level=(value:number,note?:string)=>({type:"example/level",properties:{"example/level":value,...(note!==undefined?{"example/note":note}:{})}});
const clipboard=(runs:J[])=>JSON.stringify({kind:"flow",document:{root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"p"},children:runs}]}}});
const runsOf=(transfer:J)=>JSON.parse(transfer.structuredJson).document.root.children[0].children;
const losses=(result:J)=>Object.fromEntries(result.losses.map((loss:J)=>[loss.code,loss.count]));

describe("extension mark HTML converters",()=>{
 it("export the mapped span and import it back into the same mark",()=>{
  const interchange=createRichInterchange(owner(),{extensionMarks:converters});
  const source=clipboard([run("A "),run("lvl",[level(2,'a"<b')]),run(" "),run("on",[{type:"example/flag",properties:{"example/on":true}}]),run(" "),run("bare",[{type:"example/flag",properties:{}}])]);
  const html=interchange.exportHtml(source);if(!html.ok)throw Error(html.error);
  expect(html.value).toContain('<span class="x-level" data-level="2" data-note="a&quot;&lt;b">lvl</span>');
  expect(html.value).toContain('<span class="x-flag" data-on="true">on</span>');
  expect(html.value).toContain('<span class="x-flag">bare</span>');
  expect(html.losses).toEqual([]);
  const back=interchange.importHtml(html.value);if(!back.ok)throw Error(back.error);
  expect(runsOf(back.value)).toEqual(runsOf({structuredJson:source}));
  expect(back.losses).toEqual([]);
 });
 it("keeps the text and reports a span whose attributes break the contract",()=>{
  const interchange=createRichInterchange(owner(),{extensionMarks:converters});
  for(const span of ['<span class="x-level">t</span>','<span class="x-level" data-level="4">t</span>','<span class="x-level" data-level="02">t</span>','<span class="x-level" data-level="1" data-note="">t</span>','<span class="x-level" data-level="1" data-note="123456789">t</span>','<span class="x-flag" data-on="yes">t</span>']){
   const result=interchange.importHtml(`<p>${span}</p>`);if(!result.ok)throw Error(result.error);
   expect(runsOf(result.value),span).toEqual([{kind:"text",text:"t",formats:[]}]);
   expect(losses(result),span).toMatchObject({"unsupported-attribute":1});
  }
 });
 it("without a converter the mark is the documented loss and the span is plain text",()=>{
  const plain=createRichInterchange(owner());
  const html=plain.exportHtml(clipboard([run("lvl",[level(1)])]));if(!html.ok)throw Error(html.error);
  expect(html.value).not.toContain("x-level");expect(losses(html)).toEqual({"unsupported-style":1});
  const back=plain.importHtml('<p><span class="x-level" data-level="1">lvl</span></p>');if(!back.ok)throw Error(back.error);
  expect(runsOf(back.value)).toEqual([{kind:"text",text:"lvl",formats:[]}]);
 });
 it("refuses converters outside the owner's catalog before any conversion",()=>{
  const bad:unknown[]=[
   "x",[{format:"example/missing",className:"a"}],[{format:"breditor-inline/emphasis",className:"a"}],
   [{format:"example/flag",className:"Bad"}],[{format:"example/flag",className:"breditor-x",attributes:{"example/on":"data-on"}}],
   [{format:"example/flag",className:"a",attributes:{}}],[{format:"example/flag",className:"a",attributes:{"example/on":"title"}}],
   [{format:"example/flag",className:"a",attributes:{"example/on":"data-breditor-on"}}],
   [{format:"example/flag",className:"a",attributes:{"example/on":"data-on","example/other":"data-x"}}],
   [{format:"example/level",className:"a",attributes:{"example/level":"data-v","example/note":"data-v"}}],
   [converters[1],{...converters[1],className:"b"}],[converters[1],{...converters[0],className:"x-flag"}],
   [{...converters[1],extra:true}],
  ];
  for(const extensionMarks of bad)expect(()=>createRichInterchange(owner(),{extensionMarks:extensionMarks as RichExtensionMarkConverter[]}),JSON.stringify(extensionMarks)).toThrow(TypeError);
  expect(()=>createRichInterchange(owner(false),{extensionMarks:converters})).toThrow(/inlineCatalogJson/);
  expect(()=>createRichInterchange(owner(false),{extensionMarks:[]})).not.toThrow();
 });
});
