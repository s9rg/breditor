import {describe,it,expect} from "vitest";
import {createRichInterchange,exportEmailHtml,type InterchangeOwner} from "../src/index.js";
import {exportDocx} from "../src/docx.js";
import {importDocx} from "../src/docx_import.js";
import {ciede2000,nearestPalette} from "../src/table_presentation.js";
import {unzip} from "./docx_support.js";
import {rootOf,stagingOwner} from "./docx_import_support.js";

/** Rich V6 table and cell presentation through HTML, Markdown and DOCX. Parser-unit staging owners;
 * native admission is covered by the Rust tests. */
function owner(presentation:boolean):InterchangeOwner{
 return {supportsClipboardInterchange:()=>true,supportsTableCaptions:()=>true,...(presentation?{supportsTablePresentation:()=>true}:{}),
  admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
  validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}};
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J=any;
const t=(text:string)=>({kind:"text",text,formats:[]});
const para=(id:string,text:string)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:text?[t(text)]:[]});
const cell=(id:string,column:string,text:string,look:Record<string,number>={})=>({kind:"element",type:"breditor/table-cell",entityId:null,properties:{"breditor/block-id":id,"breditor/column-id":column,"breditor/header":false,...look},children:[para(`${id}p`,text)]});
const table=(look:Record<string,number>,cells:Record<string,number>,caption=true)=>({kind:"element",type:"breditor/table",entityId:null,properties:{"breditor/block-id":"t","breditor/table-id":"tt","breditor/columns":[{id:"a",width:120},{id:"b",width:120}],"breditor/merges":[],"breditor/retracted-merges":[],...look},children:[
 {kind:"element",type:"breditor/table-row",entityId:null,properties:{"breditor/block-id":"r","breditor/row-id":"rr"},children:[cell("c1","a","One",cells),cell("c2","b","Two")]},
 ...(caption?[para("cap","Totals")]:[])]});
const doc=(...nodes:unknown[])=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children:nodes});
const clipboard=(node:unknown)=>JSON.stringify({kind:"flow",document:{root:doc(node)}});
const looks={table:{"breditor/caption-side":1,"breditor/table-border":4,"breditor/table-background":6,"breditor/table-width":2},cell:{"breditor/cell-vertical-align":2,"breditor/cell-fill":5,"breditor/cell-padding":3}};
const stored=(node:J)=>Object.fromEntries(Object.entries(node.properties).filter(([key])=>/^breditor\/(cell-|table-(border|background|width)|caption-side)/.test(key)));

describe("rich V6 table presentation: HTML",()=>{
 it("exports closed declarations and imports them back exactly",()=>{
  const html=createRichInterchange(owner(true)).exportHtml(clipboard(table(looks.table,looks.cell)));
  if(!html.ok)throw Error(html.error);
  expect(html.value).toContain('<table style="border:2px solid #24292f;background-color:#dbe8fb;width:100%"><caption style="caption-side:top">');
  expect(html.value).toContain('<td style="vertical-align:middle;background-color:#dcf0dc;padding:8px 12px">');
  expect(html.losses).toEqual([]);
  const back=createRichInterchange(owner(true)).importHtml(html.value);
  if(!back.ok)throw Error(back.error);
  const imported=JSON.parse(back.value.structuredJson).document.root.children[0];
  expect(stored(imported)).toEqual(looks.table);
  expect(stored(imported.children[0].children[0])).toEqual(looks.cell);
  expect(stored(imported.children[0].children[1])).toEqual({});
  expect(back.losses).toEqual([]);
 });
 it("maps near colours to the palette, drops far ones, and an older owner keeps reporting",()=>{
  const near=createRichInterchange(owner(true)).importHtml('<table><tr><td style="background-color:#dcefdc;vertical-align:bottom">A</td><td bgcolor="#000000">B</td></tr></table>');
  if(!near.ok)throw Error(near.error);
  const row=JSON.parse(near.value.structuredJson).document.root.children[0].children[0];
  expect(stored(row.children[0])).toEqual({"breditor/cell-fill":5,"breditor/cell-vertical-align":3});
  expect(stored(row.children[1])).toEqual({});
  expect(new Set(near.losses.map(l=>l.code))).toEqual(new Set(["table-cell-style"]));
  // White (Word and HTML write it on plain cells) is no fill, silently.
  const white=createRichInterchange(owner(true)).importHtml('<table><tr><td style="background-color:#ffffff">A</td><td bgcolor="white">B</td></tr></table>');
  if(!white.ok)throw Error(white.error);
  expect(JSON.parse(white.value.structuredJson).document.root.children[0].children[0].children.map(stored)).toEqual([{},{}]);
  expect(white.losses).toEqual([]);
  const old=createRichInterchange(owner(false)).importHtml('<table><tr><td style="vertical-align:middle">A</td></tr></table>');
  if(!old.ok)throw Error(old.error);
  expect(stored(JSON.parse(old.value.structuredJson).document.root.children[0].children[0].children[0])).toEqual({});
  expect(old.losses.map(l=>l.code)).toContain("table-cell-style");
 });
 it("CIEDE2000 nearest palette: exact values, and nothing past ΔE 25",()=>{
  // Identity, an exact palette value, and a colour past the ΔE 25 threshold.
  expect(ciede2000(0x336699,0x336699)).toBe(0);
  expect(nearestPalette(0xdbe8fb)).toEqual({token:"blue",exact:true});
  expect(nearestPalette(0x000000)).toBeUndefined();
  expect([nearestPalette(0xffffff),nearestPalette(0xfdfdfd)]).toEqual(["none","none"]);
  expect(nearestPalette(0xe8eaed)).toEqual({token:"gray",exact:true});
 });
});

describe("rich V6 table presentation: email HTML",()=>{
 it("adds valign and bgcolor beside the CSS",()=>{
  const html=exportEmailHtml(owner(true),clipboard(table({},{"breditor/cell-vertical-align":3,"breditor/cell-fill":2},false)));
  if(!html.ok)throw Error(html.error);
  expect(html.value).toMatch(/<td valign="bottom" bgcolor="#eee0da" style="[^"]*vertical-align:bottom;background-color:#eee0da"/u);
 });
});

describe("rich V6 table presentation: Markdown",()=>{
 it("keeps a table with presentation as HTML",()=>{
  const markdown=createRichInterchange(owner(true)).exportMarkdown(clipboard(table({},{"breditor/cell-fill":1},false)));
  if(!markdown.ok)throw Error(markdown.error);
  expect(markdown.value).toContain("background-color:#e8eaed");
 });
});

describe("rich V6 table presentation: DOCX",()=>{
 it.each([1,2])("retains caption side %i when another table follows",async side=>{
  const first=table({"breditor/caption-side":side,"breditor/table-role":2},{});
  const next=table({},{},false);
  next.properties["breditor/block-id"]="next";
  next.properties["breditor/table-id"]="tt-next";
  const word=exportDocx(JSON.stringify({format:"breditor/document",formatVersion:2,root:doc(first,next)}));
  if(!word.ok)throw Error(word.error);
  const parts=unzip(word.value);
  const xml=(name:string)=>new TextDecoder().decode(parts.find(file=>file.name===name)!.data);
  const document=xml("word/document.xml"),styles=xml("word/styles.xml");
  const captionStyle=`BreditorTableCaption${side===1?"Above":"Below"}`;
  expect(styles).toContain(`w:styleId="${captionStyle}"`);
  expect(document.indexOf(`<w:pStyle w:val="${captionStyle}"`)<document.indexOf("<w:tbl>")).toBe(side===1);
  expect(document).toContain('<w:tblStyle w:val="BreditorLayoutTable"/>');

  const staged=stagingOwner();
  Object.assign(staged.owner,{supportsTablePresentation:()=>true,supportsLayoutTables:()=>true});
  const imported=await importDocx(staged.owner,word.value);
  const [tableOne,tableTwo]=rootOf(imported).children.filter((node:J)=>node.type==="breditor/table");
  expect(tableOne.properties).toMatchObject({"breditor/caption-side":side,"breditor/table-role":2});
  expect(tableOne.children.at(-1).children.map((node:J)=>node.text)).toEqual(["Totals"]);
  expect(tableTwo.children.map((node:J)=>node.type)).toEqual(["breditor/table-row"]);
  expect(imported.losses).toEqual([]);

  const older=await importDocx(stagingOwner().owner,word.value);
  expect(rootOf(older).children[0].properties).not.toHaveProperty("breditor/caption-side");
  expect(rootOf(older).children[0].properties).not.toHaveProperty("breditor/table-role");
  expect(older.losses).toContainEqual({code:"style-approximation",count:2,effect:"loss"});
 });

 it("writes vAlign, shd, tcMar, borders, table shade and a 100% width, and imports them back",async()=>{
  const {"breditor/caption-side":_captionSide,...tableLook}=looks.table;
  const word=exportDocx(JSON.stringify({format:"breditor/document",formatVersion:2,root:doc(table(tableLook,looks.cell,false))}));
  if(!word.ok)throw Error(word.error);
  const xml=new TextDecoder().decode(unzip(word.value).find(file=>file.name==="word/document.xml")!.data);
  expect(xml).toContain('<w:tblW w:w="5000" w:type="pct"/>');
  expect(xml).toContain('<w:top w:val="single" w:sz="12" w:space="0" w:color="24292F"/>');
  expect(xml).toContain('<w:shd w:val="clear" w:color="auto" w:fill="DBE8FB"/>');
  expect(xml).toContain('<w:shd w:val="clear" w:color="auto" w:fill="DCF0DC"/><w:tcMar><w:top w:w="120" w:type="dxa"/><w:left w:w="180" w:type="dxa"/><w:bottom w:w="120" w:type="dxa"/><w:right w:w="180" w:type="dxa"/></w:tcMar><w:vAlign w:val="center"/>');
  const staged=stagingOwner();(staged.owner as {supportsTablePresentation?:()=>boolean}).supportsTablePresentation=()=>true;
  const back=rootOf(await importDocx(staged.owner,word.value)).children.find((n:J)=>n.type==="breditor/table");
  expect(stored(back)).toEqual({"breditor/table-border":4,"breditor/table-background":6,"breditor/table-width":2});
  expect(stored(back.children[0].children[0])).toEqual(looks.cell);
  const old=rootOf(await importDocx(stagingOwner().owner,word.value)).children.find((n:J)=>n.type==="breditor/table");
  expect(stored(old.children[0].children[0])).toEqual({});
 });
});

describe("rich V6 table presentation with General HTML (slice 17)",()=>{
 // Both capabilities: presentation CSS has native meaning, so General HTML never keeps it twice.
 const both:InterchangeOwner={...owner(true),supportsGeneralHtml:()=>true,generalHtmlPolicy:()=>({elements:[],attributes:["class","style"]})};
 it("presentation takes exact values; General HTML keeps the rest exactly; export writes each once",()=>{
  const adapter=createRichInterchange(both);
  const imported=adapter.importHtml('<table style="border:1px solid #c8ccd0;margin-left:8px"><tr><td class="k" style="vertical-align:bottom;padding:5px;border-top:1px solid">One</td><td style="padding:2px 4px">Two</td></tr></table>');
  if(!imported.ok)throw Error(imported.error);
  expect(imported.losses.map(l=>l.code)).not.toContain("style-approximation");
  const tableNode=JSON.parse(imported.value.structuredJson).document.root.children.find((n:J)=>n.type==="breditor/table");
  const [td,exact]=tableNode.children[0].children;
  expect(stored(td)).toEqual({"breditor/cell-vertical-align":3});
  expect(td.properties["breditor/html-attributes"]).toBe('class="k" style="padding: 5px; border-top: 1px solid"');
  expect(stored(exact)).toEqual({"breditor/cell-padding":1});
  expect(exact.properties["breditor/html-attributes"]).toBeUndefined();
  expect(stored(tableNode)).toEqual({"breditor/table-border":2});
  expect(tableNode.properties["breditor/html-attributes"]).toBe('style="margin-left: 8px"');
  const html=adapter.exportHtml(imported.value.structuredJson);if(!html.ok)throw Error(html.error);
  expect(html.value).toContain('<table style="border:1px solid #c8ccd0;margin-left: 8px">');
  expect(html.value).toContain('<td style="vertical-align:bottom;padding: 5px; border-top: 1px solid" class="k">');
 });
 it("a stored declaration of a presentation property yields to the token on export",()=>{
  const both2=createRichInterchange(both);
  const cellNode={...cell("c1","a","One",{"breditor/cell-vertical-align":3}),properties:{...cell("c1","a","One").properties,"breditor/cell-vertical-align":3,"breditor/html-attributes":'style="vertical-align: top; border-top: 1px solid"'}};
  const t2={...table({},{}),children:[{kind:"element",type:"breditor/table-row",entityId:null,properties:{"breditor/block-id":"r","breditor/row-id":"rr"},children:[cellNode,cell("c2","b","Two")]}]};
  const html=both2.exportHtml(clipboard(t2));if(!html.ok)throw Error(html.error);
  expect(html.value).toContain('<td style="vertical-align:bottom;border-top: 1px solid">');
  expect(html.losses.map(l=>l.code)).toContain("html-feature");
 });
});
