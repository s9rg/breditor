import {describe,it,expect} from "vitest";
import {createRichInterchange,exportEmailHtml,type InterchangeOwner} from "../src/index.js";
import {exportDocx} from "../src/docx.js";
import {importDocx} from "../src/docx_import.js";
import {unzip} from "./docx_support.js";
import {rootOf,stagingOwner} from "./docx_import_support.js";

/** Rich V6 layout and nested tables through HTML, Markdown and DOCX. Parser-unit staging owners; native admission
 * (the role law and the nesting bound) is covered by the Rust tests. */
function owner(layout:boolean):InterchangeOwner{
 return {supportsClipboardInterchange:()=>true,supportsTableCaptions:()=>true,...(layout?{supportsLayoutTables:()=>true}:{}),
  admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
  validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}};
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J=any;
const t=(text:string)=>({kind:"text",text,formats:[]});
const para=(id:string,text:string)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:text?[t(text)]:[]});
const table=(id:string,extra:Record<string,unknown>={},inner:unknown[]=[],header=false)=>({kind:"element",type:"breditor/table",entityId:null,properties:{"breditor/block-id":`t-${id}`,"breditor/table-id":id,"breditor/columns":[{id:"a",width:120}],"breditor/merges":[],"breditor/retracted-merges":[],...extra},children:[
 {kind:"element",type:"breditor/table-row",entityId:null,properties:{"breditor/block-id":`r-${id}`,"breditor/row-id":`${id}r`},children:[
  {kind:"element",type:"breditor/table-cell",entityId:null,properties:{"breditor/block-id":`c-${id}`,"breditor/column-id":"a","breditor/header":header},children:[para(`p-${id}`,id),...inner]}]}]});
const doc=(...nodes:unknown[])=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children:nodes});
const clipboard=(...nodes:unknown[])=>JSON.stringify({kind:"flow",document:{root:doc(...nodes)}});
const imported=(value:{ok:boolean;value?:{structuredJson:string}}):J=>{if(!value.ok||!value.value)throw Error("import failed");return JSON.parse(value.value.structuredJson).document.root;};
const tables=(node:J):J[]=>[...(node.type==="breditor/table"?[node]:[]),...(node.children??[]).flatMap(tables)];

describe("rich V6 layout and nested tables: HTML",()=>{
 it("exports a layout table presentational and imports it back as a layout table",()=>{
  const html=createRichInterchange(owner(true)).exportHtml(clipboard(table("l",{"breditor/table-role":2})));
  if(!html.ok)throw Error(html.error);
  expect(html.value).toContain('<table role="presentation">');
  expect(html.losses).toEqual([]);
  const back=imported(createRichInterchange(owner(true)).importHtml(html.value));
  expect(back.children[0].properties["breditor/table-role"]).toBe(2);
  // The Breditor marker and role="none" mean the same; an older owner keeps a data table silently.
  for(const source of ['<table data-breditor-table-role="layout"><tr><td>x</td></tr></table>','<table role="none"><tr><td>x</td></tr></table>'])
   expect(imported(createRichInterchange(owner(true)).importHtml(source)).children[0].properties["breditor/table-role"]).toBe(2);
  const old=createRichInterchange(owner(false)).importHtml(html.value);
  expect(imported(old).children[0].properties["breditor/table-role"]).toBeUndefined();
 });
 it("keeps a presentational table with header cells a data table and reports the role",()=>{
  const value=createRichInterchange(owner(true)).importHtml('<table role="presentation"><tr><th>H</th></tr><tr><td>x</td></tr></table>');
  expect(imported(value).children[0].properties["breditor/table-role"]).toBeUndefined();
  expect(value.ok&&value.losses.map(loss=>loss.code)).toEqual(["unsupported-attribute"]);
 });
 it("round-trips a table inside a cell for a layout-tables owner and refuses a third level or a caption table",()=>{
  const html=createRichInterchange(owner(true)).exportHtml(clipboard(table("outer",{},[table("inner")])));
  if(!html.ok)throw Error(html.error);
  expect(html.value).toContain('outer</p><table><colgroup><col width="120"></colgroup><tbody><tr><td><p style="white-space:pre-wrap">inner</p></td></tr></tbody></table></td>');
  const back=imported(createRichInterchange(owner(true)).importHtml(html.value));
  expect(tables(back).length).toBe(2);
  expect(tables(back)[0].children[0].children[0].children.map((n:J)=>n.type)).toEqual(["breditor/paragraph","breditor/table"]);
  for(const source of [
   '<table><tr><td><table><tr><td><table><tr><td>Deep</td></tr></table></td></tr></table></td></tr></table>',
   "<table><caption><blockquote><table><tr><td>Inner</td></tr></table></blockquote></caption><tr><td>Outer</td></tr></table>",
  ])expect(createRichInterchange(owner(true)).importHtml(source)).toMatchObject({ok:false,error:"unsupported-content"});
  // Without the capability the policy is unchanged: nested HTML tables are refused before native admission.
  expect(createRichInterchange(owner(false)).importHtml(html.value)).toMatchObject({ok:false,error:"unsupported-content"});
 });
 it("keeps layout and nested tables as exact HTML in Markdown",()=>{
  const markdown=createRichInterchange(owner(true)).exportMarkdown(clipboard(table("l",{"breditor/table-role":2}),table("outer",{},[table("inner")])));
  if(!markdown.ok)throw Error(markdown.error);
  expect(markdown.value).toContain('<table role="presentation">');
  expect(markdown.value).toContain("outer</p><table>");
 });
});

describe("rich V6 layout and nested tables: DOCX",()=>{
 it("nests w:tbl in w:tc and imports it nested for a layout-tables owner, flattened otherwise",async()=>{
  const word=exportDocx(JSON.stringify({format:"breditor/document",formatVersion:2,root:doc(table("outer",{},[table("inner")]))}));
  if(!word.ok)throw Error(word.error);
  const xml=new TextDecoder().decode(unzip(word.value).find(file=>file.name==="word/document.xml")!.data);
  expect(xml).toMatch(/<w:tc>(?:(?!<\/w:tc>).)*<w:tbl>/su);
  const staged=stagingOwner();(staged.owner as {supportsLayoutTables?:()=>boolean}).supportsLayoutTables=()=>true;
  const nested=await importDocx(staged.owner,word.value);
  expect(tables(rootOf(nested)).length).toBe(2);
  expect(nested.ok&&nested.losses.some(loss=>loss.code==="nested-table")).toBe(false);
  const flat=await importDocx(stagingOwner().owner,word.value);
  expect(tables(rootOf(flat)).length).toBe(1);
  expect(flat.ok&&flat.losses.some(loss=>loss.code==="nested-table")).toBe(true);
 });
});

describe("rich V6 layout tables: email HTML",()=>{
 it("draws no grid for a layout table",()=>{
  const layout=exportEmailHtml(owner(true),clipboard(table("l",{"breditor/table-role":2})));
  const data=exportEmailHtml(owner(true),clipboard(table("d")));
  if(!layout.ok||!data.ok)throw Error("email export failed");
  expect(layout.value).toContain('<table role="presentation" border="0" cellpadding="6" cellspacing="0"');
  expect(data.value).toContain('<table border="1" cellpadding="6" cellspacing="0"');
 });
});
