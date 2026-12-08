/**
 * Microsoft Word (macOS) document-conversion evidence for @breditor/interchange.
 *
 * 1. Opening: the DOCX and ODT writers export the office-paste fixture document (headings, mixed inline
 *    formats, a link, a restarted lettered list with nested roman items, a merged table with a header row,
 *    a linked image and its caption) to scratch files. Word opens each one; a package Word cannot read
 *    raises its repair or conversion dialog, which blocks the open and fails the run on its timeout. For
 *    each opened file the script records what Word loaded: paragraph texts, tables with their cell grid,
 *    inline pictures and hyperlink addresses (`word-open-macos.json`).
 * 2. Producer DOCX: Word opens a third copy of the DOCX export, makes one insertion with revision tracking
 *    on and saves the file in place, so every part of `word-desktop-macos.docx` is written by Word's own
 *    serializer. Word's record of who edited it (core and extended properties, the people part, revision
 *    authors and times) names the Word account and is replaced by fixed values; no other part is edited,
 *    and the run fails if the account's login or full name remains anywhere in the package.
 *
 * Only files this script writes, in a scratch folder, are opened. Each is closed without saving after it is read, and Word is quit only when this script launched it and no other document is open.
 * macOS asks the owner to allow the automation once. Usage: node scripts/capture-word-docx-fixtures.mjs
 */
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir,userInfo} from "node:os";
import {dirname,join} from "node:path";
import {fileURLToPath} from "node:url";
import {exportDocx} from "../packages/breditor-interchange/dist/docx.js";
import {exportOdt} from "../packages/breditor-interchange/dist/odt.js";
import {png,wordDocument} from "./office-fixture-document.mjs";

const directory=join(dirname(fileURLToPath(import.meta.url)),"../packages/breditor-interchange/tests/fixtures/captured");
/** AppleScript with a hard timeout: a dialog Word raises while opening never answers the event. */
const osascript=(script,seconds=60)=>execFileSync("osascript",["-e",script],{encoding:"utf8",timeout:seconds*1000}).trim();
const version=execFileSync("mdls",["-raw","-name","kMDItemVersion","/Applications/Microsoft Word.app"],{encoding:"utf8"}).trim();
const macos=execFileSync("sw_vers",["-productVersion"],{encoding:"utf8"}).trim();
const running=()=>osascript(`tell application "System Events" to return (exists process "Microsoft Word")`)==="true";
const separator="\u001f";
const list=value=>value===""?[]:value.split(separator);
/** What Word loaded from an open document, read through its object model one indexed element at a time. */
function inspect(name){
  const read=body=>osascript(`set AppleScript's text item delimiters to (ASCII character 31)\ntell application "Microsoft Word"\nset d to document "${name}"\n${body}\nend tell`);
  const strip=text=>text.replace(/[\r\u0007]+$/,"").replace(/\r/g,"\n");
  const paragraphs=list(read(`set out to {}\nrepeat with i from 1 to (count of paragraphs of d)\nset p to paragraph i of d\nset end of out to (name local of style of p) & (ASCII character 30) & (list string of list format of text object of p) & (ASCII character 30) & (content of text object of p)\nend repeat\nreturn out as text`))
    .map(line=>{const [style,marker,text]=line.split("\u001e");return {style,...(marker?{marker}:{}),text:strip(text)};});
  const tables=[];
  for(let i=1,count=Number(read("return count of tables of d"));i<=count;i++){
    const rows=Number(read(`return number of rows of table ${i} of d`)),cells=[];
    for(let r=1;r<=rows;r++)cells.push(list(read(`set out to {}\nset rw to row ${r} of table ${i} of d\nrepeat with c from 1 to (count of cells of rw)\nset end of out to content of text object of cell c of rw\nend repeat\nreturn out as text`)).map(strip));
    tables.push({rows,columns:Number(read(`return number of columns of table ${i} of d`)),headerRow:read(`return heading format of row 1 of table ${i} of d`)==="true",cells});
  }
  const pictures=[];
  for(let i=1,count=Number(read("return count of inline pictures of d"));i<=count;i++)pictures.push({alternativeText:read(`return alternative text of inline picture ${i} of d`)});
  const hyperlinks=[];
  for(let i=1,count=Number(read("return count of hyperlink objects of d"));i<=count;i++)hyperlinks.push(read(`return hyperlink address of hyperlink object ${i} of d`));
  return {paragraphs,tables,inlinePictures:pictures,hyperlinks};
}
function open(path){osascript(`tell application "Microsoft Word" to open POSIX file "${path}"`,90);execFileSync("sleep",["2"]);}
function close(name){try{osascript(`tell application "Microsoft Word" to close document "${name}" saving no`);}catch(error){console.error(`could not close ${name}: ${error.message}`);}}
/** The capturing account's login and full name: none may remain in a recorded package. */
function identities(){
  const names=[userInfo().username];
  try{const full=execFileSync("id",["-F"],{encoding:"utf8"}).trim();if(full)names.push(full);}catch{/* No full name. */}
  return names.filter(name=>name.length>=3);
}
/**
 * Replaces Word's record of who edited the package (core properties, the people part, revision authors)
 * and the edit times with fixed values; every other part is kept as Word wrote it.
 */
function neutralizeProperties(source,target){
  const unpacked=mkdtempSync(join(tmpdir(),"breditor-word-unpacked-"));
  try{
    execFileSync("unzip",["-q",source,"-d",unpacked]);
    const edit=(part,change)=>{const path=join(unpacked,part);if(existsSync(path))writeFileSync(path,change(readFileSync(path,"utf8")));};
    edit("docProps/core.xml",xml=>xml
      .replace(/<dc:creator>[^<]*<\/dc:creator>/,"<dc:creator>Breditor fixture</dc:creator>")
      .replace(/<cp:lastModifiedBy>[^<]*<\/cp:lastModifiedBy>/,"<cp:lastModifiedBy>Breditor fixture</cp:lastModifiedBy>")
      .replace(/<dcterms:(created|modified) ([^>]*)>[^<]*<\/dcterms:\1>/g,"<dcterms:$1 $2>2026-01-01T00:00:00Z</dcterms:$1>"));
    edit("docProps/app.xml",xml=>xml.replace(/<Company>[^<]*<\/Company>/,"<Company></Company>").replace(/<Manager>[^<]*<\/Manager>/,"<Manager></Manager>").replace(/<TotalTime>[^<]*<\/TotalTime>/,"<TotalTime>0</TotalTime>"));
    edit("word/people.xml",xml=>xml.replace(/w15:author="[^"]*"/g,'w15:author="Breditor fixture"').replace(/w15:userId="[^"]*"/g,'w15:userId="Breditor fixture"'));
    edit("word/document.xml",xml=>xml.replace(/w:author="[^"]*"/g,'w:author="Breditor fixture"').replace(/w:date="[^"]*"/g,'w:date="2026-01-01T00:00:00Z"').replace(/w16du:dateUtc="[^"]*"/g,'w16du:dateUtc="2026-01-01T00:00:00Z"'));
    const entries=[];const walk=(dir,prefix)=>{for(const entry of readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:1)){const rel=prefix+entry.name;if(entry.isDirectory())walk(join(dir,entry.name),rel+"/");else entries.push(rel);}};
    walk(unpacked,"");
    for(const entry of entries){
      const bytes=readFileSync(join(unpacked,entry));
      for(const name of identities())if(bytes.includes(Buffer.from(name,"utf8"))||bytes.includes(Buffer.from(name,"utf16le")))throw Error(`${entry} still names the capturing account; refusing to record it`);
    }
    // Fixed entry times, so a re-capture differs only where Word's output does.
    for(const entry of entries)execFileSync("touch",["-t","202601010000",join(unpacked,entry)]);
    rmSync(target,{force:true});
    // [Content_Types].xml first, as Word writes it; then every other entry in sorted order.
    execFileSync("zip",["-X","-q","-D",target,"[Content_Types].xml",...entries.filter(e=>e!=="[Content_Types].xml")],{cwd:unpacked});
  }finally{rmSync(unpacked,{recursive:true,force:true});}
}
function capture(){
  const work=mkdtempSync(join(tmpdir(),"breditor-word-docx-"));
  const image=()=>png();
  const docx=exportDocx(wordDocument(),{image,title:"Breditor Word open fixture",language:"en-US"});
  const odt=exportOdt(wordDocument(),{image,title:"Breditor Word open fixture",language:"en-US"});
  if(!docx.ok)throw Error(docx.error);if(!odt.ok)throw Error(odt.error);
  const files={docx:"BreditorWordOpen.docx",odt:"BreditorWordOpen.odt"},saved="BreditorWordSaved.docx";
  writeFileSync(join(work,files.docx),docx.value);writeFileSync(join(work,files.odt),odt.value);writeFileSync(join(work,saved),docx.value);
  const launched=!running(),opened=[];
  try{
    const results={};
    for(const [kind,name] of Object.entries(files)){
      open(join(work,name));opened.push(name);
      const bytes=(kind==="docx"?docx:odt).value;
      results[kind]={file:name,bytes:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex"),...inspect(name)};
      close(name);opened.pop();
    }
    writeFileSync(join(directory,"word-open-macos.json"),JSON.stringify({format:"breditor/word-open-check",formatVersion:1,
      producer:{application:"microsoft-word",version,platform:"macos",os:`macOS ${macos}`},source:"scripts/capture-word-docx-fixtures.mjs",
      capturedAt:new Date().toISOString().slice(0,10),results},null,2)+"\n");
    console.log("Word opened the DOCX and ODT exports -> word-open-macos.json");
    // One tracked insertion, then Word saves the file in place (Word's sandbox may write only files it opened),
    // writing every part of the package with its own serializer.
    open(join(work,saved));opened.push(saved);
    osascript(`tell application "Microsoft Word"
      set d to document "${saved}"
      set track revisions of d to true
      insert text "Word inserted this. " at beginning of text object of paragraph 2 of d
      set track revisions of d to false
      save d
    end tell`,90);
    close(saved);opened.pop();
    const target=join(directory,"word-desktop-macos.docx");
    neutralizeProperties(join(work,saved),target);
    console.log(`Word saved its own DOCX (${readFileSync(target).length} bytes) -> word-desktop-macos.docx`);
  }finally{
    for(const name of opened)close(name);
    if(launched&&osascript(`tell application "Microsoft Word" to return count of documents`)==="0"){
      // Word can ignore a quit sent while it is still finishing a save; ask again until it has gone.
      for(let attempt=0;attempt<5&&running();attempt++){try{osascript(`tell application "Microsoft Word" to quit saving no`);}catch{/* Retried below. */}execFileSync("sleep",["2"]);}
      if(running())console.error("Word is still running; quit it by hand");
    }
    rmSync(work,{recursive:true,force:true});
  }
}
if(import.meta.url===`file://${process.argv[1]}`){mkdirSync(directory,{recursive:true});capture();}
