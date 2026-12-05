import {describe,it,expect} from "vitest";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
import {exportDocx} from "../src/docx.js";
import {importDocx} from "../src/docx_import.js";
import {bulletMarker,bulletMarkerOfGlyph,bulletMarkers,explicitBulletMarker} from "../src/bullet_markers.js";
import {bulletListMarker,explicitBulletListMarker} from "../../breditor-experimental-rich-content/src/list_numbering_presentation.js";
import {all,kids,parseXml,textContent,unzip} from "./docx_support.js";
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

function docxParts(bytes:Uint8Array){
 const files=unzip(bytes);
 return (name:string)=>parseXml(new TextDecoder().decode(files.find(file=>file.name===name)!.data));
}

function tableBulletMarkers(bytes:Uint8Array){
 const xml=docxParts(bytes),numbering=xml("word/numbering.xml");
 const instances=all(numbering,"w:num"),definitions=all(numbering,"w:abstractNum");
 return all(xml("word/document.xml"),"w:tbl").map(table=>all(table,"w:numPr").map(num=>{
  const id=kids(num,"w:numId")[0]!.attributes["w:val"],level=kids(num,"w:ilvl")[0]!.attributes["w:val"];
  const instance=instances.find(n=>n.attributes["w:numId"]===id)!;
  const abstractId=kids(instance,"w:abstractNumId")[0]!.attributes["w:val"];
  const definition=definitions.find(n=>n.attributes["w:abstractNumId"]===abstractId)!;
  const used=kids(definition,"w:lvl").find(l=>l.attributes["w:ilvl"]===level)!;
  return {level,glyph:kids(used,"w:lvlText")[0]!.attributes["w:val"],indent:all(used,"w:ind")[0]!.attributes["w:left"]};
 }));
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
  const xml=docxParts(result.value);
  const numbering=xml("word/numbering.xml"),bullet=all(numbering,"w:abstractNum").find(a=>kids(kids(a,"w:lvl")[0]!,"w:numFmt")[0]!.attributes["w:val"]==="bullet")!;
  expect(kids(bullet,"w:lvl").map(l=>kids(l,"w:lvlText")[0]!.attributes["w:val"])).toEqual(["•","◦","▪","•","◦","▪","•","◦","▪"]);
  const used=all(xml("word/document.xml"),"w:ilvl").map(l=>l.attributes["w:val"]);expect(used).toEqual(["0","1","2","3","4"]);
  const back=await importDocx(stagingOwner().owner,result.value);
  expect(codes(back)["list-numbering"]).toBeUndefined();
  expect(bulletDepths(rootOf(back))).toEqual([0,1,2,3,4]);
 });
 it.each([1,2,3])("matches HTML bullet glyphs through a table under %i ancestor lists",async depth=>{
  const table=(body:string)=>`<table><tbody><tr><td>${body}</td></tr></tbody></table>`;
  const cellLists=nested(3,level=>` type="${bulletMarker(level+depth)}"`);
  let html=table(cellLists);
  for(let level=depth-1;level>0;level--)html=`<ul type="${bulletMarker(level)}"><li><p>Ancestor ${level}</p>${html}</li></ul>`;
  html=`<ol start="3"><li><p>Outer item</p>${html}</li></ol>${table('<ul type="disc"><li>Standalone table</li></ul>')}`;
  const adapter=staging(true),original=adapter.importHtml(html);
  expect(original.losses).toEqual([]);
  const htmlAgain=adapter.exportHtml(json(original));if(!htmlAgain.ok)throw Error(htmlAgain.error);
  expect([...htmlAgain.value.matchAll(/list-style-type:(disc|circle|square)/g)].map(match=>match[1])).toEqual(
   [depth,depth+1,depth+2].filter(level=>level>=3).map(bulletMarker),
  );
  expect(adapter.importHtml(htmlAgain.value).losses).toEqual([]);

  const word=exportDocx(documentJson(original));if(!word.ok)throw Error(word.error);
  expect(word.losses).toEqual([]);
  const glyphs=["•","◦","▪"];
  expect(tableBulletMarkers(word.value)).toEqual([
   [0,1,2].map(level=>({level:String(level),glyph:glyphs[(level+depth)%3],indent:String(720*(level+1))})),
   [{level:"0",glyph:"•",indent:"720"}],
  ]);
  const back=await importDocx(stagingOwner().owner,word.value);
  expect(back.losses).toEqual([]);
  const native=rootOf(back);
  expect(bulletDepths(native)).toEqual([...Array.from({length:depth+2},(_,index)=>index+1),0]);
  expect(native.children.map((node:{type:string})=>node.type)).toEqual(["breditor/ordered-list","breditor/table"]);
  expect(native.children[0].properties["breditor/start"]).toBe(3);
  const [nestedTable,standalone]=all(docxParts(word.value)("word/document.xml"),"w:tbl");
  expect(all(nestedTable!,"w:t").map(textContent)).toEqual(["L0","L1","L2"]);
  expect(all(standalone!,"w:t").map(textContent)).toEqual(["Standalone table"]);
 });
 it("checks an imported cell glyph against the recovered placement and keeps a loss per mismatched list",async()=>{
  const numPr=(id:number)=>`<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${id}"/></w:numPr>`;
  const definition=(id:number,format:string,marker:string)=>`<w:abstractNum w:abstractNumId="${id}"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${marker}"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="${id}"><w:abstractNumId w:val="${id}"/></w:num>`;
  const read=(glyph:string,nestedTable:boolean)=>{
   const outer=para(run("Outer item"),numPr(1));
   const items=["First cell item","Second cell item"].map(text=>para(run(text),numPr(2))).join("");
   const table=`<w:tbl><w:tblPr><w:tblInd w:w="${nestedTable?720:0}" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="1800"/></w:tblGrid><w:tr><w:tc>${items}</w:tc></w:tr></w:tbl>`;
   return importDocx(stagingOwner().owner,docx({numbering:definition(1,"decimal","%1.")+definition(2,"bullet",glyph),body:outer+table}));
  };
  const good=await read("◦",true),wrong=await read("•",true),standalone=await read("◦",false);
  expect(good.losses).toEqual([]);
  expect(bulletDepths(rootOf(good))).toEqual([1]);
  expect(codes(wrong)).toEqual({"list-numbering":1});
  expect(semantic(rootOf(wrong))).toEqual(semantic(rootOf(good)));
  expect(codes(standalone)).toEqual({"list-numbering":1});
  expect(bulletDepths(rootOf(standalone))).toEqual([0]);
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
