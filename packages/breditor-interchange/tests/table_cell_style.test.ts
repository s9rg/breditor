import {describe,it,expect} from "vitest";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
import {exportDocx} from "../src/docx.js";
import {importDocx} from "../src/docx_import.js";
import {docx,para,rootOf,run,stagingOwner} from "./docx_import_support.js";
import {PNG} from "./docx_import_png.js";
/**
 * Table cell presentation under frozen rich V4 (docs/RICH_TABLES.md "Cell alignment and fill").
 * Horizontal alignment is V4 data on the cell's text blocks; vertical alignment and cell fill have no
 * V4 field, so import reports `table-cell-style` (a fill keeps the established highlight approximation).
 * Parser-unit staging owner; native admission of the same shapes is covered by the Rust tests.
 */
function staging(){
 const owner:InterchangeOwner={supportsClipboardInterchange:()=>true,admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}};
 return createRichInterchange(owner);
}
type Imported=ReturnType<ReturnType<typeof staging>["importHtml"]>;
const codes=(r:{readonly losses:readonly {readonly code:string;readonly count:number}[]})=>Object.fromEntries(r.losses.map(l=>[l.code,l.count]));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J=any;
function root(value:Imported):J{if(!value.ok)throw Error(value.error);return JSON.parse(value.value.structuredJson).document.root;}
/** Per cell, row-major: its paragraphs' alignment codes and run formats (types and highlight colour). */
function cells(value:Imported):J[]{
 const table=root(value).children.find((n:J)=>n.type==="breditor/table");
 return table.children.filter((r:J)=>r.type==="breditor/table-row").flatMap((r:J)=>r.children.map((c:J)=>c.children.map((p:J)=>({
  align:p.properties["breditor/block-align"]??null,
  formats:[...new Set(p.children.flatMap((t:J)=>t.formats.map((f:J)=>f.properties["breditor-inline/rgb24"]!==undefined?`${f.type.slice(16)}=${f.properties["breditor-inline/rgb24"].toString(16)}`:f.type.replace(/^breditor(-inline)?\//,""))))],
 }))));
}
const one=(html:string)=>staging().importHtml(`<table><tr>${html}</tr></table>`);

describe("HTML import of cell alignment and fill",()=>{
 it("maps text-align and align on cells, rows and groups to the cell paragraphs' bounded alignment, silently",()=>{
  const value=staging().importHtml('<table><tbody style="text-align:right"><tr><td>a</td><td style="text-align:center">b</td><td align="justify">c</td></tr><tr align="left"><td><p>d</p><p style="text-align:start">e</p></td><th align="center">f</th><td>g</td></tr></tbody></table>');
  expect(cells(value).map(c=>c.map((p:J)=>p.align))).toEqual([[6],[2],[4],[5,1],[2],[5]]);
  expect(value.losses).toEqual([]);
 });
 it("keeps top vertical alignment silently and reports any other cell vertical alignment",()=>{
  for(const top of ['<td style="vertical-align:top">x</td>','<td valign="top">x</td>','<td valign="TOP">x</td>','<td style="vertical-align:inherit">x</td>']){
   const value=one(top);expect(value.losses,top).toEqual([]);expect(cells(value),top).toEqual([[{align:null,formats:[]}]]);
  }
  for(const other of ['<td style="vertical-align:middle">x</td>','<td style="vertical-align:bottom">x</td>','<td valign="middle">x</td>','<td valign="bottom">x</td>','<td valign="baseline">x</td>','<td style="vertical-align:baseline">x</td>']){
   const value=one(other);expect(codes(value),other).toEqual({"table-cell-style":1});expect(cells(value),other).toEqual([[{align:null,formats:[]}]]);
  }
  // On a row or a row group the property reaches the cells too.
  expect(codes(staging().importHtml('<table><tbody valign="bottom"><tr style="vertical-align:middle"><td>x</td></tr></tbody></table>'))).toEqual({"table-cell-style":2});
 });
 it("never turns a cell's vertical-align into sub/superscript text, while runs inside the cell keep scripts",()=>{
  for(const value of ["super","sub","text-top"]){
   const cell=one(`<td style="vertical-align:${value}">x<span style="vertical-align:super">2</span></td>`);
   expect(cells(cell)).toEqual([[{align:null,formats:["superscript"]}]]);
   expect(root(cell).children[0].children[0].children[0].children[0].children[0].formats).toEqual([]);
   expect(codes(cell)).toEqual({"table-cell-style":1});
  }
 });
 it("CSS wins over valign, and an invalid valign is an unsupported attribute",()=>{
  expect(codes(one('<td valign="bottom" style="vertical-align:top">x</td>'))).toEqual({});
  expect(codes(one('<td valign="top" style="vertical-align:bottom">x</td>'))).toEqual({"table-cell-style":1});
  expect(codes(one('<td valign="sideways">x</td>'))).toEqual({"unsupported-attribute":1});
  // valign means nothing outside table structure.
  expect(codes(staging().importHtml('<p valign="top">x</p>'))).toEqual({"unsupported-attribute":1});
 });
 it("approximates a cell, row or table fill as a highlight on the cell text and reports table-cell-style",()=>{
  const value=staging().importHtml('<table style="background-color:#ffffff"><tr style="background:none"><td style="background-color:#d9ead3">a</td><td bgcolor="#FCE5CD">b</td><td style="background-color:transparent">c</td></tr></table>');
  // The bgcolor cell keeps only the table's CSS fill: a legacy bgcolor is never painted as a highlight.
  expect(cells(value).map(c=>c[0].formats)).toEqual([["background-color=d9ead3"],["background-color=ffffff"],["background-color=ffffff"]]);
  // table, first cell and bgcolor cell; `background` shorthand stays an unsupported style; transparent is free.
  expect(codes(value)).toEqual({"table-cell-style":3,"unsupported-style":1});
  // A highlight on text inside a cell is ordinary inline formatting, not a cell fill.
  const run=one('<td><span style="background-color:#ffff00">x</span></td>');
  expect(cells(run)).toEqual([[{align:null,formats:["background-color=ffff00"]}]]);expect(run.losses).toEqual([]);
 });
 it("drops legacy bgcolor on email/newsletter layout tables instead of highlighting every run",()=>{
  const value=staging().importHtml('<table bgcolor="#ffffff"><tr bgcolor="#f4f4f5"><td bgcolor="#eef2f7"><p>Hello</p></td></tr></table>');
  expect(cells(value)).toEqual([[{align:null,formats:[]}]]);
  expect(codes(value)).toEqual({"table-cell-style":3});
 });
 it("CSS background wins over bgcolor, an invalid bgcolor is an unsupported attribute, and bgcolor elsewhere is unknown",()=>{
  const css=one('<td bgcolor="#ff0000" style="background-color:#00ff00">x</td>');
  expect(cells(css)).toEqual([[{align:null,formats:["background-color=ff00"]}]]);expect(codes(css)).toEqual({"table-cell-style":1});
  const bad=one('<td bgcolor="not a colour">x</td>');
  expect(cells(bad)).toEqual([[{align:null,formats:[]}]]);expect(codes(bad)).toEqual({"unsupported-attribute":1});
  expect(codes(staging().importHtml('<p bgcolor="#ff0000">x</p>'))).toEqual({"unsupported-attribute":1});
 });
});

const el=(type:string,properties:Record<string,unknown>,children:unknown[]=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:Object.fromEntries(Object.entries(properties).map(([k,v])=>[`breditor/${k}`,v])),children});
const text=(value:string)=>({kind:"text",text:value,formats:[]});
let ids=0;
const p=(value:string,align?:number,kind="paragraph")=>el(kind,{"block-id":`b${++ids}`,...(kind==="heading"?{level:2}:{}),...(align===undefined?{}:{"block-align":align})},[text(value)]);
const cell=(column:string,...children:unknown[])=>el("table-cell",{"block-id":`b${++ids}`,"column-id":column,header:false},children);
const table=(rows:unknown[][],merges:unknown[]=[])=>el("table",{"block-id":"tbl","table-id":"t",columns:rows[0]!.map((_,i)=>({id:`c${i}`,width:120})),merges,"retracted-merges":[]},
 rows.map((cells,r)=>el("table-row",{"block-id":`row${r}`,"row-id":`r${r}`},cells)));
const doc=(...children:unknown[])=>JSON.stringify({kind:"flow",document:{root:el("document",{"document-id":"d"},children)}});
const tds=(html:string)=>[...html.matchAll(/<td( [^>]*)?>/g)].map(m=>m[1]??"");

describe("HTML export of cell alignment",()=>{
 it("copies one shared physical/center/justify alignment onto the <td> and round trips exactly",()=>{
  const source=doc(table([[cell("c0",p("a",6)),cell("c1",p("b",2),p("c",2,"heading")),cell("c2",p("d",4)),cell("c3",p("e",5))],
   [cell("c0",p("f",1)),cell("c1",p("g",3)),cell("c2",p("h",6),p("i")),cell("c3",p("j",6),p("k",2))]]));
  const exported=staging().exportHtml(source);if(!exported.ok)throw Error(exported.error);
  expect(tds(exported.value)).toEqual([' style="text-align:right"',' style="text-align:center"',' style="text-align:justify"',' style="text-align:left"',"","","",""]);
  expect(exported.value).toContain('<td style="text-align:right"><p style="white-space:pre-wrap;text-align:right">a</p></td>');
  expect(exported.losses).toEqual([]);
  // Re-import: the cell value and each paragraph's own value agree, so nothing changes or is reported.
  const back=staging().importHtml(exported.value);
  expect(cells(back).map(c=>c.map((x:J)=>x.align))).toEqual([[6],[2,2],[4],[5],[1],[3],[6,null],[6,2]]);
  expect(back.losses).toEqual([]);
 });
 it("aligns a merged cell only when every source body shares the alignment",()=>{
  const merge=(rows:string[])=>({id:"m",lamport:"1",writer:"1",counter:"1",rows,columns:["c0","c1"],"first-row":"r0","last-row":"r0","first-column":"c0","last-column":"c1"});
  const uniform=staging().exportHtml(doc(table([[cell("c0",p("a",2)),cell("c1",p("b",2))]],[merge(["r0"])])));
  if(!uniform.ok)throw Error(uniform.error);
  expect(tds(uniform.value)).toEqual([' rowspan="1" colspan="2" style="text-align:center"']);
  const mixed=staging().exportHtml(doc(table([[cell("c0",p("a",2)),cell("c1",p("b"))]],[merge(["r0"])])));
  if(!mixed.ok)throw Error(mixed.error);
  expect(tds(mixed.value)).toEqual([' rowspan="1" colspan="2"']);
 });
 it("adds nothing to a table without explicit cell alignment",()=>{
  const exported=staging().exportHtml(doc(table([[cell("c0",p("a")),cell("c1",p("b"))]])));
  if(!exported.ok)throw Error(exported.error);
  expect(tds(exported.value)).toEqual(["",""]);
 });
});

describe("DOCX import of cell vertical alignment and shading",()=>{
 const tc=(text:string,tcPr="")=>`<w:tc>${tcPr?`<w:tcPr>${tcPr}</w:tcPr>`:""}${para(run(text))}</w:tc>`;
 const tbl=(...cells:string[])=>`<w:tbl><w:tblGrid>${'<w:gridCol w:w="1500"/>'.repeat(cells.length)}</w:tblGrid><w:tr>${cells.join("")}</w:tr></w:tbl>`;
 const lossMap=(result:{losses:readonly {code:string;count:number}[]})=>Object.fromEntries(result.losses.map(l=>[l.code,l.count]));
 it("reports non-top vAlign and a fill, keeping the text",async()=>{
  const result=await importDocx(stagingOwner().owner,docx({body:tbl(
   tc("top",'<w:vAlign w:val="top"/>'),tc("center",'<w:vAlign w:val="center"/>'),tc("bottom",'<w:vAlign w:val="bottom"/>'),
   tc("auto",'<w:shd w:val="clear" w:color="auto" w:fill="auto"/>'),tc("fill",'<w:shd w:val="clear" w:color="auto" w:fill="D9EAD3"/>'),tc("plain"))}));
  const row=rootOf(result).children[0].children[0];
  expect(row.children.map((c:J)=>c.children[0].children[0].text)).toEqual(["top","center","bottom","auto","fill","plain"]);
  expect(lossMap(result)).toEqual({"table-cell-style":3});
 });
 it("exempts the export's header shade only on cells that import as header cells",async()=>{
  const shade='<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>';
  const header=`<w:tr><w:trPr><w:tblHeader/></w:trPr>${tc("h",shade)}</w:tr>`,body=`<w:tr>${tc("b",shade)}</w:tr>`;
  const table=(rows:string)=>`<w:tbl><w:tblGrid><w:gridCol w:w="1500"/></w:tblGrid>${rows}</w:tbl>`;
  expect(lossMap(await importDocx(stagingOwner().owner,docx({body:table(header)})))).toEqual({});
  expect(lossMap(await importDocx(stagingOwner().owner,docx({body:table(header+body)})))).toEqual({"table-cell-style":1});
 });
 it("the export's own header shade round trips without a notice",async()=>{
  const header=el("table",{"block-id":"tbl","table-id":"t",columns:[{id:"c0",width:120}],merges:[],"retracted-merges":[]},[
   el("table-row",{"block-id":"row0","row-id":"r0"},[el("table-cell",{"block-id":"h","column-id":"c0",header:true},[p("Head")])]),
   el("table-row",{"block-id":"row1","row-id":"r1"},[el("table-cell",{"block-id":"d","column-id":"c0",header:false},[p("Body",2)])])]);
  const exported=exportDocx(JSON.stringify({format:"breditor/document",formatVersion:2,root:el("document",{"document-id":"d"},[header])}),{image:()=>PNG});
  if(!exported.ok)throw Error(exported.error);
  const result=await importDocx(stagingOwner().owner,exported.value);
  expect(lossMap(result)).toEqual({});
  const rows=rootOf(result).children[0].children;
  expect(rows[0].children[0].properties["breditor/header"]).toBe(true);
  expect(rows[1].children[0].children[0].properties["breditor/block-align"]).toBe(2);
 });
});
