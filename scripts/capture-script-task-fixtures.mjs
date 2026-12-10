/**
 * Captures real producer output for subscript/superscript and task-list interchange
 * (packages/breditor-interchange/tests/fixtures/captured/script-task/).
 *
 * - `github`: GitHub's own Markdown renderer (`gh api markdown`, GFM mode) renders the fixed SOURCE below. The
 *   response body is recorded exactly as GitHub returned it.
 * - `chromium`, `firefox`, `webkit`: each installed Playwright engine shows that recorded GitHub render inside a
 *   `.markdown-body` article, selects it, copies with the platform shortcut and records what the engine's own
 *   clipboard serializer put in the paste event (every type, `text/html`, `text/plain`).
 * - `cocoa` (macOS): AppKit's Cocoa HTML Writer (TextEdit, Notes, Pages) through `textutil`: the GitHub render
 *   is read as HTML, saved as an RTF document and written back as HTML.
 * - `word` (macOS): Microsoft Word opens a DOCX the DOCX writer exports from WORD_DOCUMENT (a scratch file this
 *   script creates), selects all and copies; the pasteboard HTML and text flavors are recorded. The document is
 *   closed without saving and Word is quit only when this script launched it and nothing else is open.
 *
 * Nothing is edited after capture except that the capturing account's home directory in producer-local file:
 * paths becomes /Users/owner. Usage: node scripts/capture-script-task-fixtures.mjs [github|chromium|firefox|webkit|cocoa|word ...]
 * (the browser and cocoa producers read the recorded github.json, so capture `github` first or alone).
 */
import {execFileSync} from "node:child_process";
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {homedir,tmpdir} from "node:os";
import {dirname,join} from "node:path";
import {fileURLToPath} from "node:url";

export const SOURCE=`## Release checklist

- [x] Ship the **H<sub>2</sub>O** sensor patch
- [ ] Calibrate to 10<sup>-2</sup> °C
  - [x] Nested *done* with x<sub>i</sub><sup>2</sup>
  - [ ] Nested open with \`code\`
- plain bullet

1. [ ] Ordered task
2. [x] Ordered done

E = mc<sup>2</sup> and CO<sub>2</sub>.
`;

const directory=join(dirname(fileURLToPath(import.meta.url)),"../packages/breditor-interchange/tests/fixtures/captured/script-task");
const platform=process.platform==="darwin"?"macos":process.platform==="win32"?"windows":"linux";
const today=()=>new Date().toISOString().slice(0,10);
const os=()=>process.platform==="darwin"?`macOS ${execFileSync("sw_vers",["-productVersion"],{encoding:"utf8"}).trim()}`:process.platform;
function redact(value){const home=homedir();return value.split(home).join("/Users/owner").split(encodeURI(home)).join("/Users/owner");}
function write(name,producer,source,types,html,text){
  if(!html)throw Error(`${producer.application} wrote no HTML`);
  mkdirSync(directory,{recursive:true});
  const record={format:"breditor/captured-clipboard",formatVersion:1,producer:{...producer,platform,os:os()},source,capturedAt:today(),types,html:redact(html),text:redact(text)};
  writeFileSync(join(directory,`${name}.json`),JSON.stringify(record,null,2)+"\n");
  console.log(`${name}: ${html.length} HTML bytes`);
}
const githubRender=()=>JSON.parse(readFileSync(join(directory,"github.json"),"utf8")).html;

function captureGithub(){
  const html=execFileSync("gh",["api","markdown","-f","mode=gfm","-f",`text=${SOURCE}`],{encoding:"utf8"});
  write("github",{application:"github-markdown",version:"api.github.com /markdown (GFM)",method:"gh api markdown -f mode=gfm, response body as returned"},"SOURCE in scripts/capture-script-task-fixtures.mjs",["text/html"],html,SOURCE);
}

function captureCocoa(){
  const work=mkdtempSync(join(tmpdir(),"breditor-cocoa-"));
  try{
    writeFileSync(join(work,"render.html"),`<!doctype html><meta charset="utf-8"><article class="markdown-body">${githubRender()}</article>`);
    execFileSync("textutil",["-convert","rtf",join(work,"render.html"),"-output",join(work,"render.rtf")]);
    const html=execFileSync("textutil",["-convert","html",join(work,"render.rtf"),"-stdout"],{encoding:"utf8"});
    const text=execFileSync("textutil",["-convert","txt",join(work,"render.rtf"),"-stdout"],{encoding:"utf8"});
    const version=/<meta name="CocoaVersion" content="([^"]+)">/.exec(html)?.[1]??"unknown";
    write("cocoa",{application:"cocoa-html-writer",version:`CocoaVersion ${version}`,method:"textutil: github.json render -> RTF document -> Cocoa HTML Writer"},"github.json",["text/html","text/plain"],html,text);
  }finally{rmSync(work,{recursive:true,force:true});}
}

async function captureBrowser(name){
  const playwright=await import("@playwright/test"),origin="https://capture.breditor.test";
  const browser=await playwright[name].launch();
  try{
    const context=await browser.newContext({viewport:{width:1280,height:800},locale:"en-US"});
    const page=`<!doctype html><meta charset="utf-8"><title>render</title><article id="render" class="markdown-body">${githubRender()}</article>`;
    await context.route(`${origin}/**`,route=>{
      const path=new URL(route.request().url()).pathname;
      if(path==="/render.html")return route.fulfill({body:page,contentType:"text/html; charset=utf-8"});
      if(path==="/capture.html")return route.fulfill({body:'<!doctype html><meta charset="utf-8"><div id="target" contenteditable="true" style="min-height:4em"></div>',contentType:"text/html; charset=utf-8"});
      return route.fulfill({status:404,body:""});
    });
    const source=await context.newPage();
    await source.goto(`${origin}/render.html`);
    await source.evaluate(()=>{const range=document.createRange();range.selectNodeContents(document.getElementById("render"));const selection=getSelection();selection.removeAllRanges();selection.addRange(range);});
    const modifier=process.platform==="darwin"?"Meta":"Control";
    await source.keyboard.press(`${modifier}+KeyC`);
    const target=await context.newPage();
    await target.goto(`${origin}/capture.html`);
    await target.evaluate(()=>{window.captured=new Promise(resolve=>document.getElementById("target").addEventListener("paste",event=>{
      event.preventDefault();const data=event.clipboardData;resolve({types:[...data.types],html:data.getData("text/html"),text:data.getData("text/plain")});
    },{once:true}));});
    await target.focus("#target");
    await target.keyboard.press(`${modifier}+KeyV`);
    const captured=await target.evaluate(()=>window.captured);
    write(name,{application:name,version:browser.version(),method:"Playwright: github.json render in article.markdown-body, select all, platform copy shortcut, paste event clipboardData"},"github.json",captured.types,captured.html,captured.text);
  }finally{await browser.close();}
}

/** The Word source: the same content as SOURCE, as a native document the DOCX writer exports. */
export function wordDocument(){
  let ids=0;
  const el=(type,properties={},children=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":`b${++ids}`,...Object.fromEntries(Object.entries(properties).map(([k,v])=>[`breditor/${k}`,v]))},children});
  const t=(text,...formats)=>({kind:"text",text,formats});
  const f=type=>({type,properties:{}});
  const sub=f("breditor-inline/subscript"),sup=f("breditor-inline/superscript"),strong=f("breditor/strong"),italic=f("breditor-inline/italic"),code=f("breditor-inline/code");
  const p=(...children)=>el("paragraph",{},children);
  const task=(checked,...children)=>el("task-item",{checked},children);
  return JSON.stringify({format:"breditor/document",formatVersion:2,root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"script-task-fixture"},children:[
    el("heading",{level:2},[t("Release checklist")]),
    el("task-list",{},[
      task(true,p(t("Ship the "),t("H",strong),t("2",strong,sub),t("O",strong),t(" sensor patch"))),
      task(false,p(t("Calibrate to 10"),t("-2",sup),t(" °C")),el("task-list",{},[
        task(true,p(t("Nested "),t("done",italic),t(" with x"),t("i",sub),t("2",sup))),
        task(false,p(t("Nested open with "),t("code",code))),
      ])),
    ]),
    p(t("E = mc"),t("2",sup),t(" and CO"),t("2",sub),t(".")),
  ]}});
}

function captureWord(exportDocx){
  const osascript=script=>execFileSync("osascript",["-e",script],{encoding:"utf8",timeout:90_000}).trim();
  const work=mkdtempSync(join(tmpdir(),"breditor-word-")),file="BreditorScriptTaskFixture.docx",path=join(work,file);
  const exported=exportDocx(wordDocument(),{title:"Breditor script and task fixture",language:"en-US"});
  if(!exported.ok)throw Error(exported.error);
  writeFileSync(path,exported.value);
  const launched=osascript(`tell application "System Events" to return (exists process "Microsoft Word")`)!=="true";
  try{
    osascript(`tell application "Microsoft Word"
      open POSIX file "${path}"
      repeat 30 times
        if exists document "${file}" then exit repeat
        delay 1
      end repeat
      set fixture to document "${file}"
      select text object of fixture
      copy object selection
    end tell`);
    execFileSync("sleep",["1"]);
    const raw=osascript("the clipboard as «class HTML»"),hex=/«data [A-Za-z ]{4}([0-9A-Fa-f]*)»/.exec(raw)?.[1];
    const text=execFileSync("osascript",["-e","the clipboard as text"],{encoding:"utf8"}).replace(/\n$/,"");
    const types=osascript("clipboard info").split(/,\s*/).filter((_,i)=>i%2===0).map(s=>s.replace(/^«class |»$/g,"").trim());
    const version=execFileSync("mdls",["-raw","-name","kMDItemVersion","/Applications/Microsoft Word.app"],{encoding:"utf8"}).trim();
    write("word",{application:"microsoft-word",version,method:"Word opens a DOCX exported from wordDocument() in scripts/capture-script-task-fixtures.mjs; select all; copy; pasteboard HTML and text flavors"},
      "wordDocument() in scripts/capture-script-task-fixtures.mjs",types,hex?Buffer.from(hex,"hex").toString("utf8"):"",text);
  }finally{
    try{osascript(`tell application "Microsoft Word" to close document "${file}" saving no`);}catch(error){console.error(`could not close ${file}: ${error.message}`);}
    if(launched)for(let attempt=0;attempt<5;attempt++){
      try{if(osascript(`tell application "Microsoft Word" to return count of documents`)!=="0")break;osascript(`tell application "Microsoft Word" to quit saving no`);}catch{}
      execFileSync("sleep",["2"]);
      if(osascript(`tell application "System Events" to return (exists process "Microsoft Word")`)!=="true")break;
    }
    rmSync(work,{recursive:true,force:true});
  }
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const selected=process.argv.slice(2).length?process.argv.slice(2):["github","chromium","firefox","webkit",...(process.platform==="darwin"?["cocoa","word"]:[])];
  for(const name of selected){
    if(name==="github")captureGithub();
    else if(name==="cocoa")captureCocoa();
    else if(name==="word")captureWord((await import("../packages/breditor-interchange/dist/docx.js")).exportDocx);
    else if(["chromium","firefox","webkit"].includes(name))await captureBrowser(name);
    else throw Error(`unknown producer ${name}`);
  }
}
