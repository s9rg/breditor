/**
 * Captures native Microsoft Word and Excel (macOS) clipboard payloads for the office-paste fixture corpus.
 *
 * Word: the DOCX writer exports a fixed native document (restarted lettered/roman multilevel list, mixed
 * styles, a merged table, a linked image, an external image reference) to a scratch .docx; Word opens it,
 * selects all, copies, and the script records the pasteboard's HTML and plain-text flavors exactly as Word
 * wrote them. Excel: a new workbook gets a merged header, empty cells, formatted numbers, multiline text,
 * a formula and a hyperlink cell; the range is copied and recorded the same way.
 *
 * Only documents this script creates are opened. Each is closed without saving, and an application is quit
 * only when this script launched it and no other document is open. macOS asks the owner to allow the
 * automation once. The account's home directory in producer-local file: paths is replaced by
 * /Users/owner; nothing else is edited. Usage: node scripts/capture-office-clipboard-fixtures.mjs [word|excel ...]
 */
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {homedir,tmpdir} from "node:os";
import {dirname,join} from "node:path";
import {fileURLToPath} from "node:url";
import {deflateSync} from "node:zlib";
import {exportDocx} from "../packages/breditor-interchange/dist/docx.js";

const directory=join(dirname(fileURLToPath(import.meta.url)),"../packages/breditor-interchange/tests/fixtures/captured");
const osascript=script=>execFileSync("osascript",["-e",script],{encoding:"utf8"}).trim();
const version=app=>execFileSync("mdls",["-raw","-name","kMDItemVersion",`/Applications/${app}.app`],{encoding:"utf8"}).trim();
const macos=execFileSync("sw_vers",["-productVersion"],{encoding:"utf8"}).trim();
/** One pasteboard flavor as UTF-8 text, or "" when absent. */
function flavor(code){
  try{const raw=osascript(`the clipboard as «class ${code}»`),hex=/«data [A-Za-z ]{4}([0-9A-Fa-f]*)»/.exec(raw)?.[1];return hex?Buffer.from(hex,"hex").toString("utf8"):"";}catch{return "";}
}
/** The plain-text flavor as AppleScript reads it. */
const plainText=()=>{try{return execFileSync("osascript",["-e","the clipboard as text"],{encoding:"utf8"}).replace(/\n$/,"");}catch{return "";}};
const types=()=>osascript("clipboard info").split(/,\s*/).filter((_,i)=>i%2===0).map(s=>s.replace(/^«class |»$/g,"").trim());
function running(app){return osascript(`tell application "System Events" to return (exists process "${app}")`)==="true";}
/** The capturing account's home directory in producer-local `file:` paths becomes `/Users/owner`. The only edit. */
function redact(value){const home=homedir();return value.split(home).join("/Users/owner").split(encodeURI(home)).join("/Users/owner");}
function record(name,producer,method,rawHtml,rawText,kinds){
  if(!rawHtml)throw Error(`${producer} wrote no HTML flavor`);
  const html=redact(rawHtml),text=redact(rawText);
  const value={format:"breditor/captured-clipboard",formatVersion:1,producer:{application:producer,version:version(producer==="microsoft-word"?"Microsoft Word":"Microsoft Excel"),platform:"macos",os:`macOS ${macos}`,method},
    source:"scripts/capture-office-clipboard-fixtures.mjs",capturedAt:new Date().toISOString().slice(0,10),types:kinds,html,text};
  writeFileSync(join(directory,name),JSON.stringify(value,null,2)+"\n");console.log(`${producer}: ${html.length} HTML bytes -> ${name}`);
}
function crc32(bytes){let c=~0;for(const b of bytes){c^=b;for(let k=0;k<8;k++)c=c>>>1^(c&1?0xedb88320:0);}return ~c>>>0;}
function png(){
  const chunk=(type,data)=>{const out=Buffer.alloc(12+data.length);out.writeUInt32BE(data.length,0);out.write(type,4,"latin1");data.copy(out,8);out.writeUInt32BE(crc32(out.subarray(4,8+data.length)),8+data.length);return out;};
  const header=Buffer.alloc(13);header.writeUInt32BE(32,0);header.writeUInt32BE(16,4);header[8]=8;header[9]=2;
  const rows=Buffer.alloc(16*(1+32*3));for(let y=0;y<16;y++)for(let x=0;x<32;x++)rows.set([26,95,180],y*(1+96)+1+3*x);
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",header),chunk("IDAT",deflateSync(rows)),chunk("IEND",Buffer.alloc(0))]);
}
let ids=0;
const el=(type,properties={},children=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":`b${++ids}`,...Object.fromEntries(Object.entries(properties).map(([k,v])=>[`breditor/${k}`,v]))},children});
const t=(text,...formats)=>({kind:"text",text,formats});
const f=(type,properties={})=>({type,properties});
const p=(...children)=>el("paragraph",{},children);
const item=(...children)=>el("list-item",{},children);
/** The Word fixture: the word-native-office-paste catalog case's content. */
export function wordDocument(){
  ids=0;
  const columns=[{id:"c1",width:160},{id:"c2",width:120},{id:"c3",width:120}];
  const cell=(column,header,text)=>el("table-cell",{"column-id":column,header},[p(t(text))]);
  const rows=[["Region","Q1","Q2"],["North","1,200","1,350"],["South","950",""]].map((values,r)=>el("table-row",{"row-id":`r${r}`},columns.map((c,i)=>cell(c.id,r===0,values[i]))));
  return JSON.stringify({format:"breditor/document",formatVersion:2,root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"word-fixture"},children:[
    el("heading",{level:1},[t("Quarterly field report")]),
    p(t("Mixed "),t("bold",f("breditor/strong")),t(", "),t("italic",f("breditor-inline/italic")),t(", "),t("underlined",f("breditor-inline/underline")),t(", "),t("red",f("breditor-inline/text-color",{"breditor-inline/rgb24":0xc00000})),t(" and "),t("a link",f("breditor-inline/link",{"breditor-inline/href":"https://example.org/report","breditor-inline/new-window":false})),t(".")),
    el("ordered-list",{"list-style":2},[item(p(t("Alpha item")),el("ordered-list",{"list-style":4},[item(p(t("First roman"))),item(p(t("Second roman")))])),item(p(t("Beta item")))]),
    p(t("Between the lists.")),
    el("ordered-list",{"list-style":2},[item(p(t("Restarted alpha")))]),
    el("table",{"table-id":"t1",columns,merges:[{id:"m1",lamport:"1",writer:"1",counter:"1",rows:["r0","r1","r2"],columns:["c1","c2","c3"],"first-row":"r0","last-row":"r0","first-column":"c2","last-column":"c3"}],"retracted-merges":[]},rows),
    el("image",{"asset-id":"chart","asset-generation":"g1","alt-text":"Regional chart","decorative":false,"image-id":"i1","image-href":"https://example.org/chart"},[p(t("Linked chart"))]),
    p(t("Closing paragraph.")),
  ]}});
}
function captureWord(){
  const work=mkdtempSync(join(tmpdir(),"breditor-word-")),path=join(work,"BreditorWordClipboardFixture.docx");
  const exported=exportDocx(wordDocument(),{image:()=>png(),title:"Breditor Word clipboard fixture",language:"en-US"});
  if(!exported.ok)throw Error(exported.error);
  writeFileSync(path,exported.value);
  const launched=!running("Microsoft Word");
  try{
    osascript(`tell application "Microsoft Word"
      open POSIX file "${path}"
      delay 2
      set fixture to document "BreditorWordClipboardFixture.docx"
      select text object of fixture
      copy object selection
    end tell`);
    execFileSync("sleep",["1"]);
    record("word-desktop-macos.json","microsoft-word","Word opens a DOCX written by scripts/capture-office-clipboard-fixtures.mjs; select all; copy; pasteboard HTML and text flavors",flavor("HTML"),plainText(),types());
  }finally{
    osascript(`tell application "Microsoft Word" to close document "BreditorWordClipboardFixture.docx" saving no`);
    if(launched&&osascript(`tell application "Microsoft Word" to return count of documents`)==="0")osascript(`tell application "Microsoft Word" to quit saving no`);
    rmSync(work,{recursive:true,force:true});
  }
}
function captureExcel(){
  const launched=!running("Microsoft Excel");
  osascript(`tell application "Microsoft Excel"
    set fixtureBook to make new workbook
    set ws to active sheet of fixtureBook
    set value of range "A1" of ws to "Regional summary"
    merge range "A1:C1" of ws
    set bold of font object of range "A1" of ws to true
    set value of range "A2" of ws to "Region"
    set value of range "B2" of ws to "Revenue"
    set value of range "C2" of ws to "Notes"
    set value of range "A3" of ws to "North"
    set value of range "B3" of ws to 1234.5
    set number format of range "B3:B5" of ws to "$#,##0.00"
    set value of range "C3" of ws to "First line" & (ASCII character 10) & "second line"
    set wrap text of range "C3" of ws to true
    set value of range "A4" of ws to "South"
    set formula of range "B4" of ws to "=B3*2"
    set value of range "A5" of ws to "Total"
    set formula of range "B5" of ws to "=SUM(B3:B4)"
    set value of range "C5" of ws to "Details"
    select range "C5" of ws
    make new hyperlink at ws with properties {anchor:range "C5" of ws, address:"https://example.org/details", text to display:"Details"}
    select range "A1:C5" of ws
    copy range range "A1:C5" of ws
  end tell`);
  execFileSync("sleep",["1"]);
  try{record("excel-desktop-macos.json","microsoft-excel","Excel builds a new workbook (merge, blanks, number formats, multiline text, formulas, hyperlink); copy A1:C5; pasteboard HTML and text flavors",flavor("HTML"),plainText(),types());}
  finally{
    osascript(`tell application "Microsoft Excel" to close active workbook saving no`);
    if(launched&&osascript(`tell application "Microsoft Excel" to return count of workbooks`)==="0")osascript(`tell application "Microsoft Excel" to quit saving no`);
  }
}
if(import.meta.url===`file://${process.argv[1]}`){
  const selected=process.argv.slice(2).length?process.argv.slice(2):["word","excel"];
  for(const name of selected){if(name==="word")captureWord();else if(name==="excel")captureExcel();else throw Error(`unknown producer ${name}`);}
}
