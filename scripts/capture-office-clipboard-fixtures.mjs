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
 * /Users/owner; nothing else is edited. Usage: node scripts/capture-office-clipboard-fixtures.mjs [word|word-inline|excel ...]
 */
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {homedir,tmpdir} from "node:os";
import {dirname,join} from "node:path";
import {fileURLToPath} from "node:url";
import {exportDocx} from "../packages/breditor-interchange/dist/docx.js";
import {png,wordDocument,wordInlineDocument} from "./office-fixture-document.mjs";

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
function captureWord(source=wordDocument,base="BreditorWordClipboardFixture",fixture="word-desktop-macos.json",what="a DOCX written by scripts/capture-office-clipboard-fixtures.mjs"){
  const work=mkdtempSync(join(tmpdir(),"breditor-word-")),path=join(work,`${base}.docx`);
  const exported=exportDocx(source(),{image:()=>png(),title:"Breditor Word clipboard fixture",language:"en-US"});
  if(!exported.ok)throw Error(exported.error);
  writeFileSync(path,exported.value);
  const launched=!running("Microsoft Word");
  try{
    osascript(`tell application "Microsoft Word"
      open POSIX file "${path}"
      delay 2
      set fixture to document "${base}.docx"
      select text object of fixture
      copy object selection
    end tell`);
    execFileSync("sleep",["1"]);
    record(fixture,"microsoft-word",`Word opens ${what}; select all; copy; pasteboard HTML and text flavors`,flavor("HTML"),plainText(),types());
  }finally{
    osascript(`tell application "Microsoft Word" to close document "${base}.docx" saving no`);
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
  for(const name of selected){if(name==="word")captureWord();else if(name==="word-inline")captureWord(wordInlineDocument,"BreditorWordInlineFixture","word-desktop-inline-macos.json","a DOCX of inline formatting (sub/superscript, strike, highlight, colours, size, family) written by scripts/capture-office-clipboard-fixtures.mjs");else if(name==="excel")captureExcel();else throw Error(`unknown producer ${name}`);}
}
