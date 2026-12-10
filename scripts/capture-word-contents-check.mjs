/**
 * Microsoft Word (macOS) open check of the rich V6 contents block in DOCX (docs/RICH_LANGUAGE_V6.md slice 11).
 *
 * The DOCX writer exports a document with a level-limited contents block before three headings. Word opens it
 * (a package it cannot read raises a repair dialog that blocks the open and fails the run on its timeout). The
 * script records what Word loaded: the number of tables of contents, the cached entry paragraphs, then the entries
 * after Word updates the field itself. Both must list exactly the headings up to the block's level, in order.
 *
 * Only the file this script writes, in a scratch folder, is opened. It is closed without saving after it is read,
 * and Word is quit only when this script launched it. macOS asks the owner to allow the automation once.
 * Usage: node scripts/capture-word-contents-check.mjs (after `npm run build --workspace @breditor/interchange`).
 */
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname,join} from "node:path";
import {fileURLToPath} from "node:url";
import {exportDocx} from "../packages/breditor-interchange/dist/docx.js";

const output=join(dirname(fileURLToPath(import.meta.url)),"../packages/breditor-interchange/tests/fixtures/captured/word-contents-open-macos.json");
const osascript=(script,seconds=60)=>execFileSync("osascript",["-e",script],{encoding:"utf8",timeout:seconds*1000}).trim();
const version=execFileSync("mdls",["-raw","-name","kMDItemVersion","/Applications/Microsoft Word.app"],{encoding:"utf8"}).trim();
const macos=execFileSync("sw_vers",["-productVersion"],{encoding:"utf8"}).trim();
const running=()=>osascript(`tell application "System Events" to return (exists process "Microsoft Word")`)==="true";

const el=(type,id,children=[],extra={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id,...extra},children});
const run=text=>({kind:"text",text,formats:[]});
const heading=(id,level,text)=>el("heading",id,[run(text)],{"breditor/level":level});
const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"word-contents"},children:[
 el("paragraph","lead",[run("Report")]),el("table-of-contents","toc",[],{"breditor/max-level":2}),
 heading("h1",1,"Introduction"),el("paragraph","p1",[run("Body text.")]),heading("h2",2,"Method"),heading("h3",3,"Deep detail"),heading("h4",1,"Results"),
]};
const expected=["Introduction","Method","Results"];
const result=exportDocx(JSON.stringify({format:"breditor/document",formatVersion:2,root}));
if(!result.ok)throw new Error(`export failed: ${result.error}`);
const scratch=mkdtempSync(join(tmpdir(),"breditor-word-contents-")),name="BreditorWordContents.docx",path=join(scratch,name);
writeFileSync(path,result.value);
const launched=!running();
const read=body=>osascript(`set AppleScript's text item delimiters to (ASCII character 31)\ntell application "Microsoft Word"\nset d to document "${name}"\n${body}\nend tell`);
const entries=()=>read(`set out to {}\nset r to text object of table of contents 1 of d\nrepeat with i from 1 to (count of paragraphs of r)\nset end of out to (content of text object of paragraph i of r)\nend repeat\nreturn out as text`)
 .split("\u001f").map(text=>text.replace(/[\r\u0007]+$/,"").replace(/\t\d*$/,"").trim()).filter(Boolean);
let record;
try{
 osascript(`tell application "Microsoft Word" to open POSIX file "${path}"`,90);execFileSync("sleep",["2"]);
 const count=Number(read("return count of tables of contents of d"));
 const cached=count?entries():[];
 if(count)read("update table of contents 1 of d");
 const updated=count?entries():[];
 record={format:"breditor/word-contents-open-check",formatVersion:1,
  producer:{application:"microsoft-word",version,platform:"macos",os:`macOS ${macos}`},
  source:"scripts/capture-word-contents-check.mjs",capturedAt:new Date().toISOString().slice(0,10),
  docx:{file:name,bytes:result.value.length,sha256:createHash("sha256").update(result.value).digest("hex")},
  expected,tablesOfContents:count,cachedEntries:cached,updatedEntries:updated,
  passed:count===1&&JSON.stringify(cached)===JSON.stringify(expected)&&JSON.stringify(updated)===JSON.stringify(expected)};
}finally{
 try{osascript(`tell application "Microsoft Word" to close document "${name}" saving no`);}catch(error){console.error(`could not close ${name}: ${error.message}`);}
 if(launched&&osascript(`tell application "Microsoft Word" to return count of documents`)==="0")osascript(`tell application "Microsoft Word" to quit`);
 rmSync(scratch,{recursive:true,force:true});
}
writeFileSync(output,`${JSON.stringify(record,null,2)}\n`);
console.log(JSON.stringify(record,null,2));
if(!record.passed)process.exitCode=1;
