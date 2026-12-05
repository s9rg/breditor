import {describe,it,expect} from "vitest";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
import {exportDocx} from "../src/docx.js";
import {importDocx} from "../src/docx_import.js";
import {bulletMarker,bulletMarkerOfGlyph,bulletMarkers,explicitBulletMarker} from "../src/bullet_markers.js";
import {bulletListMarker,explicitBulletListMarker} from "../../breditor-experimental-rich-content/src/list_numbering_presentation.js";
import {all,kids,parseXml,unzip} from "./docx_support.js";
import {docx,para,rootOf,run,semantic,stagingOwner} from "./docx_import_support.js";

/** Parser-unit staging owner. Real native admission is covered by the rich-browser Playwright specs. */
function staging(numbering:boolean){
 const owner:InterchangeOwner={supportsClipboardInterchange:()=>true,admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};},...(numbering?{supportsListNumbering:()=>true}:{})};
 return createRichInterchange(owner);
}
type Result=ReturnType<ReturnType<typeof staging>["importHtml"]>;
function root(value:Result){if(!value.ok)throw Error(value.error);return JSON.parse(value.value.structuredJson).document.root;}
function json(value:Result):string{if(!value.ok)throw Error(value.error);return value.value.structuredJson;}
const codes=(r:{losses:readonly {code:string;count:number}[]})=>Object.fromEntries(r.losses.map(l=>[l.code,l.count]));
const documentJson=(value:Result)=>JSON.stringify({format:"breditor/document",formatVersion:2,root:root(value)});
/** `depth` nested bullet lists, each item `L<n>`; `markers[n]` is written on level n as `style` or `type`. */
function nested(depth:number,attribute:(level:number)=>string=()=>""):string{
 let html="";for(let level=depth-1;level>=0;level--)html=`<ul${attribute(level)}><li>L${level}${html}</li></ul>`;return html;
}
function bulletDepths(node:any,depth=0,out:number[]=[]):number[]{
 if(node.kind!=="element")return out;
 const list=["breditor/bullet-list","breditor/ordered-list","breditor/task-list"].includes(node.type);
 if(node.type==="breditor/bullet-list")out.push(depth);
 for(const child of node.children)bulletDepths(child,depth+(list?1:0),out);return out;
}

describe("default bullet marker cycle (presentation, no stored style)",()=>{
 it("matches the live renderer's cycle at every depth",()=>{
  expect(bulletMarkers).toEqual(["disc","circle","square"]);
  for(let depth=0;depth<12;depth++){expect(bulletMarker(depth)).toBe(bulletListMarker(depth));expect(explicitBulletMarker(depth)).toBe(explicitBulletListMarker(depth));}
 });
 it("maps Word, LibreOffice and Google Docs glyphs and refuses others",()=>{
  expect(["•","●","","◦","○","o","▪","■",""].map(bulletMarkerOfGlyph)).toEqual(["disc","disc","disc","circle","circle","circle","square","square","square"]);
  expect(["-","➢","✓","*",""].map(bulletMarkerOfGlyph)).toEqual([undefined,undefined,undefined,undefined,undefined]);
 });
});

describe("HTML bullet markers",()=>{
 it("exports the cycle as CSS only where browsers stop cycling and round trips without notices",()=>{
  const adapter=staging(true),first=adapter.importHtml(nested(7));expect(first.losses).toEqual([]);
  const html=adapter.exportHtml(json(first));if(!html.ok)throw Error(html.error);
  const opening=[...html.value.matchAll(/<ul[^>]*>/g)].map(m=>m[0]);
  expect(opening).toEqual(["<ul>","<ul>","<ul>",'<ul style="list-style-type:disc">','<ul style="list-style-type:circle">','<ul style="list-style-type:square">','<ul style="list-style-type:disc">']);
  const back=adapter.importHtml(html.value);expect(back.losses).toEqual([]);expect(root(back)).toEqual(root(first));
 });
 it("counts numbered and task lists as levels but not quotes",()=>{
  const adapter=staging(true),value=adapter.importHtml('<ol><li>a<ul><li>b<blockquote><ul><li>c<ul><li>d</li></ul></li></ul></blockquote></li></ul></li></ol>');
  expect(bulletDepths(root(value))).toEqual([1,2,3]);
  const html=adapter.exportHtml(json(value));if(!html.ok)throw Error(html.error);
  expect([...html.value.matchAll(/<ul[^>]*>/g)].map(m=>m[0])).toEqual(["<ul>","<ul>",'<ul style="list-style-type:disc">']);
 });
 it("keeps a default marker of its depth silently and reports any other bullet marker",()=>{
  // Explicit defaults, by CSS or by the legacy `type` hint, are exact.
  const defaults=staging(true).importHtml(nested(4,level=>level%2?` type="${bulletMarker(level)}"`:` style="list-style-type:${bulletMarker(level)}"`));
  expect(defaults.losses).toEqual([]);
  // A square top-level list, a disc second level and a circle via `type` at level 2 cannot be stored.
  const styled=staging(true).importHtml(nested(3,level=>[' style="list-style-type:square"',' style="list-style-type:disc"',' type="CIRCLE"'][level]!));
  expect(codes(styled)).toEqual({"list-numbering":3});
  // CSS wins over the hint, as in HTML: the default by CSS is exact whatever the hint says.
  expect(staging(true).importHtml('<ul type="square" style="list-style-type:disc"><li>a</li></ul>').losses).toEqual([]);
  // Unknown hints keep reporting; the structure is always kept as plain bullets.
  const unknown=staging(true).importHtml('<ul type="triangle"><li>a</li></ul>');expect(codes(unknown)).toEqual({"list-numbering":1});
  expect(root(unknown).children[0].type).toBe("breditor/bullet-list");
  // Owners without numbering behave the same: no rich language stores a bullet style.
  expect(codes(staging(false).importHtml('<ul style="list-style-type:square"><li>a</li></ul>'))).toEqual({"list-numbering":1});
 });
 it("reports decimal-leading-zero and keeps the list as a default decimal list",()=>{
  for(const numbering of [true,false]){
   const value=staging(numbering).importHtml('<ol start="3" style="list-style-type:decimal-leading-zero"><li>a</li></ol>');
   const list=root(value).children[0];
   expect(list.type).toBe("breditor/ordered-list");expect(list.properties["breditor/start"]).toBe(3);expect(list.properties["breditor/list-style"]).toBeUndefined();
   expect(codes(value)).toEqual({"list-numbering":1});
  }
 });
});

describe("Markdown bullet markers",()=>{
 it("writes every level with one marker and loses nothing, since the cycle is not stored",()=>{
  const adapter=staging(true),value=adapter.importHtml(nested(4));
  const md=adapter.exportMarkdown(json(value));if(!md.ok)throw Error(md.error);
  expect(md.value.split("\n").filter(line=>line.trim()).map(line=>line.trimStart().slice(0,2))).toEqual(["- ","- ","- ","- "]);expect(md.losses).toEqual([]);
  const back=adapter.importMarkdown(md.value);expect(root(back)).toEqual(root(value));expect(back.losses).toEqual([]);
 });
 it("imports `*` and `+` bullets as the same lists and reports zero-padded numbers once per list",()=>{
  const adapter=staging(true);
  expect(root(adapter.importMarkdown("* a\n  + b"))).toEqual(root(adapter.importMarkdown("- a\n  - b")));
  const padded=adapter.importMarkdown("01. a\n02. b\n\ntext\n\n1. c");
  expect(root(padded).children.filter((c:any)=>c.type==="breditor/ordered-list").map((c:any)=>c.properties["breditor/start"])).toEqual([1,1]);
  expect(codes(padded)).toEqual({"list-numbering":1});
  expect(adapter.importMarkdown("9. a\n10. b").losses).toEqual([]);
 });
});

describe("DOCX bullet markers",()=>{
 it("exports the cycle per level and imports it back without notices",async()=>{
  const adapter=staging(true),value=adapter.importHtml(nested(5));
  const result=exportDocx(documentJson(value));if(!result.ok)throw Error(result.error);
  const files=unzip(result.value),xml=(name:string)=>parseXml(new TextDecoder().decode(files.find(file=>file.name===name)!.data));
  const numbering=xml("word/numbering.xml"),bullet=all(numbering,"w:abstractNum").find(a=>kids(kids(a,"w:lvl")[0]!,"w:numFmt")[0]!.attributes["w:val"]==="bullet")!;
  expect(kids(bullet,"w:lvl").map(l=>kids(l,"w:lvlText")[0]!.attributes["w:val"])).toEqual(["•","◦","▪","•","◦","▪","•","◦","▪"]);
  const used=all(xml("word/document.xml"),"w:ilvl").map(l=>l.attributes["w:val"]);expect(used).toEqual(["0","1","2","3","4"]);
  const back=await importDocx(stagingOwner().owner,result.value);
  expect(codes(back)["list-numbering"]).toBeUndefined();
  expect(bulletDepths(rootOf(back))).toEqual([0,1,2,3,4]);
 });
 it("reports a bullet glyph that is not its level's default and keeps the list",async()=>{
  const abstract=(glyphs:readonly string[])=>`<w:abstractNum w:abstractNumId="0">${glyphs.map((glyph,i)=>`<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="${glyph}"/><w:pPr><w:ind w:left="${720*(i+1)}" w:hanging="360"/></w:pPr></w:lvl>`).join("")}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>`;
  const item=(text:string,ilvl:number)=>para(run(text),`<w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="1"/></w:numPr>`);
  const body=item("a",0)+item("b",1)+item("c",2);
  // Word's own defaults (Symbol bullet, Courier New o, Wingdings square) are exact.
  const word=await importDocx(stagingOwner().owner,docx({numbering:abstract(["","o",""]),body}));
  expect(word.losses).toEqual([]);expect(bulletDepths(rootOf(word))).toEqual([0,1,2]);
  // Squares at the top, an arrow at level 1: two lists whose marker is lost; level 2 is still exact.
  const custom=await importDocx(stagingOwner().owner,docx({numbering:abstract(["▪","➢","▪"]),body}));
  expect(codes(custom)).toEqual({"list-numbering":2});expect(semantic(rootOf(custom))).toEqual(semantic(rootOf(word)));
 });
 it("reports decimalZero numbering and imports it as decimal",async()=>{
  const numbering=`<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimalZero"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>`;
  const body=["a","b"].map(text=>para(run(text),'<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>')).join("");
  const value=await importDocx(stagingOwner().owner,docx({numbering,body}));
  const list=rootOf(value).children[0];expect(list.type).toBe("breditor/ordered-list");expect(list.properties["breditor/list-style"]).toBeUndefined();
  expect(codes(value)).toEqual({"list-numbering":1});
 });
});
