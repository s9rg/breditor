import {describe,it,expect} from "vitest";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
import {exportDocx} from "../src/docx.js";
import {importDocx} from "../src/docx_import.js";
import {all,kids,parseXml,unzip} from "./docx_support.js";
import {rootOf,stagingOwner} from "./docx_import_support.js";

/** Rich V6 list markers through HTML, Markdown and DOCX. Parser-unit staging owners: V6 (`supportsListMarkers`)
 * and V4 (numbering only); native admission is covered by the Rust tests and the rich-browser spec. */
function staging(markers:boolean){
 const owner:InterchangeOwner={supportsClipboardInterchange:()=>true,supportsListNumbering:()=>true,...(markers?{supportsListMarkers:()=>true}:{}),
  admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
  validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}};
 return createRichInterchange(owner);
}
type Result=ReturnType<ReturnType<typeof staging>["importHtml"]>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J=any;
function root(value:Result):J{if(!value.ok)throw Error(value.error);return JSON.parse(value.value.structuredJson).document.root;}
const codes=(r:{losses:readonly {code:string;count:number}[]})=>Object.fromEntries(r.losses.map(l=>[l.code,l.count]));
const source=(value:Result)=>{if(!value.ok)throw Error(value.error);return value.value.structuredJson;};
const documentJson=(value:Result)=>JSON.stringify({format:"breditor/document",formatVersion:2,root:root(value)});
/** Identity-free shape: list kinds, their marker properties, items' ordinals and text. */
function shape(node:J):J{
 if(node.kind==="text")return node.text;
 const props=Object.fromEntries(Object.entries(node.properties as Record<string,unknown>).filter(([k])=>["breditor/start","breditor/list-style","breditor/list-reversed","breditor/bullet-style","breditor/list-item-value","breditor/list-legal"].includes(k)));
 const kids=node.children.map(shape);
 return node.type==="breditor/paragraph"?kids.join(""):{type:node.type.slice(9),...props,children:kids};
}
const lists=(value:Result)=>root(value).children.map(shape);

describe("rich V6 list markers: HTML",()=>{
 it("stores a non-default bullet marker, decimal-leading-zero and item ordinals without notices",()=>{
  const html=`<ul><li>disc<ul style="list-style-type:square"><li>child</li></ul></li></ul><ul type="circle"><li>top</li></ul>`
   +`<ol start="8" style="list-style-type:decimal-leading-zero"><li>a</li><li>b</li></ol><ol start="4"><li>a</li><li value="10">ten</li><li>eleven</li></ol>`;
  const v5=staging(true).importHtml(html);
  expect(codes(v5)).toEqual({});
  expect(lists(v5)).toEqual([
   {type:"bullet-list",children:[{type:"list-item",children:["disc",{type:"bullet-list","breditor/bullet-style":3,children:[{type:"list-item",children:["child"]}]}]}]},
   {type:"bullet-list","breditor/bullet-style":2,children:[{type:"list-item",children:["top"]}]},
   {type:"ordered-list","breditor/start":8,"breditor/list-style":6,children:[{type:"list-item",children:["a"]},{type:"list-item",children:["b"]}]},
   {type:"ordered-list","breditor/start":4,children:[{type:"list-item",children:["a"]},{type:"list-item","breditor/list-item-value":10,children:["ten"]},{type:"list-item",children:["eleven"]}]},
  ]);
  // A V4 owner keeps the old behavior: each unrepresentable marker is reported and the list restarts.
  const v4=staging(false).importHtml(html);
  expect(codes(v4)["list-numbering"]).toBe(4);
  expect(lists(v4).filter((l:J)=>l.type==="ordered-list")).toHaveLength(3);
 });
 it("keeps a marker equal to its depth default derived and round-trips V6 export exactly",()=>{
  // V6 stores an explicit list marker even when it equals the depth default; an unmarked list stays derived.
  const adapter=staging(true),value=adapter.importHtml(`<ul style="list-style-type:disc"><li>x<ul type="circle"><li>y</li></ul></li></ul><ul><li>z</li></ul>`);
  expect(codes(value)).toEqual({});
  expect(lists(value)[0]).toMatchObject({"breditor/bullet-style":1,children:[{children:["x",{"breditor/bullet-style":2}]}]});
  expect(lists(value)[1]["breditor/bullet-style"]).toBeUndefined();
  // V4 keeps a default-equal marker silently.
  expect(codes(staging(false).importHtml(`<ul style="list-style-type:disc"><li>x</li></ul>`))).toEqual({});
  const original=adapter.importHtml(`<ul style="list-style-type:square"><li>a<ul style="list-style-type:disc"><li>b</li></ul></li></ul><ol reversed start="9" style="list-style-type:decimal-leading-zero"><li>x</li><li value="3">y</li><li>z</li></ol>`);
  const exported=adapter.exportHtml(source(original));if(!exported.ok)throw Error(exported.error);
  expect(exported.value).toContain(`<ol start="9" reversed style="list-style-type:decimal-leading-zero">`);
  expect(exported.value).toContain(`<li value="3">`);
  const back=adapter.importHtml(exported.value);
  expect(codes(back)).toEqual({});
  expect(lists(back)).toEqual(lists(original));
 });
 it("writes an item ordinal only inside an ordered list",()=>{
  const adapter=staging(true);
  const doc=JSON.stringify({kind:"flow",document:{root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children:[
   {kind:"element",type:"breditor/bullet-list",entityId:null,properties:{"breditor/block-id":"l"},children:[
    {kind:"element",type:"breditor/list-item",entityId:null,properties:{"breditor/block-id":"i","breditor/list-item-value":5},children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"p"},children:[{kind:"text",text:"x",formats:[]}]}]}]}]}}});
  const html=adapter.exportHtml(doc);if(!html.ok)throw Error(html.error);
  expect(html.value).toBe(`<ul><li><p style="white-space:pre-wrap">x</p></li></ul>`);
 });
});

describe("rich V6 list markers: Markdown",()=>{
 it("imports zero-padded markers as decimal-leading-zero for V6 and reports them for V4",()=>{
  const v5=staging(true).importMarkdown("01. a\n02. b\n");
  expect(codes(v5)).toEqual({});
  expect(lists(v5)[0]).toMatchObject({type:"ordered-list","breditor/list-style":6,"breditor/start":1});
  const v4=staging(false).importMarkdown("01. a\n02. b\n");
  expect(codes(v4)["list-numbering"]).toBe(1);
  expect(lists(v4)[0]["breditor/list-style"]).toBeUndefined();
 });
 it("exports decimal-leading-zero as 01. and keeps HTML for item ordinals and stored bullets",()=>{
  const adapter=staging(true);
  const padded=adapter.exportMarkdown(source(adapter.importHtml(`<ol start="8" style="list-style-type:decimal-leading-zero"><li>a</li><li>b</li><li>c</li></ol>`)));
  if(!padded.ok)throw Error(padded.error);
  expect(padded.value).toBe("08. a\n09. b\n10. c");
  expect(codes(adapter.importMarkdown(padded.value))).toEqual({});
  const ordinal=adapter.exportMarkdown(source(adapter.importHtml(`<ol><li>a</li><li value="7">b</li></ol>`)));
  if(!ordinal.ok)throw Error(ordinal.error);
  expect(ordinal.value).toContain(`<li value="7">`);
  expect(codes(ordinal)["markdown-feature"]).toBe(1);
  const bullet=adapter.exportMarkdown(source(adapter.importHtml(`<ul style="list-style-type:square"><li>a</li></ul>`)));
  if(!bullet.ok)throw Error(bullet.error);
  expect(bullet.value).toContain(`list-style-type:square`);
  expect(codes(bullet)["markdown-feature"]).toBe(1);
 });
});

function docxParts(bytes:Uint8Array){
 const files=unzip(bytes);
 return (name:string)=>parseXml(new TextDecoder().decode(files.find(file=>file.name===name)!.data));
}
function v6DocxOwner(){
 const staged=stagingOwner();(staged.owner as {supportsListMarkers?:()=>boolean}).supportsListMarkers=()=>true;return staged;
}

describe("rich V6 list markers: DOCX",()=>{
 it("exports decimalZero, the stored bullet glyph and a restart per item ordinal, and imports them back",async()=>{
  const original=staging(true).importHtml(`<ul style="list-style-type:square"><li>a<ul style="list-style-type:square"><li>b</li></ul></li></ul>`
   +`<ol start="8" style="list-style-type:decimal-leading-zero"><li>x</li><li>y</li></ol><ol start="4"><li>a</li><li value="10">ten</li><li>eleven</li></ol>`);
  const word=exportDocx(documentJson(original));if(!word.ok)throw Error(word.error);
  const xml=docxParts(word.value),numbering=xml("word/numbering.xml");
  const formats=all(numbering,"w:numFmt").map(f=>f.attributes["w:val"]);
  expect(formats).toContain("decimalZero");
  // Each bullet list's own glyph: square at level 0 and at level 1.
  const used=all(xml("word/document.xml"),"w:numPr").map(n=>[kids(n,"w:numId")[0]!.attributes["w:val"],kids(n,"w:ilvl")[0]!.attributes["w:val"]]);
  const glyph=(numId:string,level:string)=>{
   const num=all(numbering,"w:num").find(n=>n.attributes["w:numId"]===numId)!,abstractId=kids(num,"w:abstractNumId")[0]!.attributes["w:val"];
   const abstract=all(numbering,"w:abstractNum").find(a=>a.attributes["w:abstractNumId"]===abstractId)!;
   return kids(kids(abstract,"w:lvl")[Number(level)]!,"w:lvlText")[0]!.attributes["w:val"];
  };
  expect([glyph(used[0]![0]!,used[0]![1]!),glyph(used[1]![0]!,used[1]![1]!)]).toEqual(["▪","▪"]);
  expect(all(numbering,"w:startOverride").map(s=>s.attributes["w:val"])).toEqual(expect.arrayContaining(["8","4","10"]));
  const back=await importDocx(v6DocxOwner().owner,word.value);
  expect(codes(back)["list-numbering"]).toBeUndefined();
  expect(rootOf(back).children.map(shape)).toEqual(lists(original));
  // An older owner reports what it cannot store.
  const old=await importDocx(stagingOwner().owner,word.value);
  expect(codes(old)["list-numbering"]).toBeGreaterThan(0);
 });
});

describe("rich V6 stored legal numbering",()=>{
 const html=`<ol data-breditor-list-legal=""><li>a<ol><li>x</li><li>y<ol><li>deep</li></ol></li></ol></li><li>b</li></ol>`;
 it("round-trips the chain flag through HTML and keeps HTML in Markdown",()=>{
  const adapter=staging(true),value=adapter.importHtml(html);
  expect(codes(value)).toEqual({});
  expect(lists(value)[0]).toMatchObject({type:"ordered-list","breditor/list-legal":true});
  const exported=adapter.exportHtml(source(value));if(!exported.ok)throw Error(exported.error);
  expect(exported.value.startsWith(`<ol start="1" data-breditor-list-legal="">`)).toBe(true);
  expect(lists(adapter.importHtml(exported.value))).toEqual(lists(value));
  const markdown=adapter.exportMarkdown(source(value));if(!markdown.ok)throw Error(markdown.error);
  expect(markdown.value).toContain("data-breditor-list-legal");expect(codes(markdown)["markdown-feature"]).toBe(1);
  // Older owners do not consume the marker attribute.
  const v4=staging(false).importHtml(html);
  expect(JSON.stringify(lists(v4))).not.toContain("list-legal");expect(codes(v4)["unsupported-attribute"]).toBe(1);
 });
 it("exports one Word instance with legal level texts per chain and imports the flag back",async()=>{
  const original=staging(true).importHtml(html);
  const word=exportDocx(documentJson(original));if(!word.ok)throw Error(word.error);
  const xml=docxParts(word.value),numbering=xml("word/numbering.xml"),document=xml("word/document.xml");
  const legal=all(numbering,"w:abstractNum").find(a=>kids(kids(a,"w:lvl")[0]!,"w:isLgl").length>0)!;
  expect(kids(legal,"w:lvl").slice(0,3).map(l=>kids(l,"w:lvlText")[0]!.attributes["w:val"])).toEqual(["%1.","%1.%2.","%1.%2.%3."]);
  // Every paragraph of the chain uses the same w:num, so nested counters read the parents.
  expect(new Set(all(document,"w:numId").map(n=>n.attributes["w:val"])).size).toBe(1);
  const back=await importDocx(v6DocxOwner().owner,word.value);
  expect(codes(back)["list-numbering"]).toBeUndefined();
  expect(rootOf(back).children[0].properties["breditor/list-legal"]).toBe(true);
  const nested=rootOf(back).children[0].children[0].children[1];
  expect(nested.type).toBe("breditor/ordered-list");expect(nested.properties["breditor/list-legal"]).toBeUndefined();
  const old=await importDocx(stagingOwner().owner,word.value);
  expect(codes(old)["list-numbering"]).toBeGreaterThan(0);
 });
});
