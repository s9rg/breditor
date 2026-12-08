/**
 * Captures real browser clipboard payloads for the interchange fixture corpus.
 *
 * Each installed Playwright engine (Chromium, Firefox, WebKit) renders
 * packages/breditor-interchange/tests/fixtures/captured/article.html from a fixed origin, selects the
 * article, copies it with the platform shortcut, pastes into a capture field and records exactly what
 * the engine's own clipboard serializer put in the paste event: every type, the `text/html` flavor and
 * `text/plain`. Nothing is edited afterwards; the JSON records the engine, version, platform and date.
 *
 * On macOS the `cocoa` producer also runs AppKit's own Cocoa HTML Writer (the writer behind the HTML
 * flavor TextEdit, Notes and Pages put on the pasteboard) through `textutil`: the article is read as
 * HTML, saved as an RTF document, and that document is written back as HTML, exactly as `textutil`
 * emits it.
 *
 * Usage: node scripts/capture-browser-clipboard-fixtures.mjs [chromium|firefox|webkit|cocoa ...]
 * Rerun after a browser upgrade and review the fixture diff with the expectation test
 * (packages/breditor-interchange/tests/captured_browser_fixtures.test.ts).
 */
import {execFileSync} from "node:child_process";
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname,join} from "node:path";
import {fileURLToPath} from "node:url";
import {deflateSync} from "node:zlib";
import {chromium,firefox,webkit} from "@playwright/test";

const directory=join(dirname(fileURLToPath(import.meta.url)),"../packages/breditor-interchange/tests/fixtures/captured");
const origin="https://capture.breditor.test";
const article=readFileSync(join(directory,"article.html"),"utf8");
// A fixed 4x2 opaque PNG, so the image is a real decoded resource in every engine.
function crc32(bytes){let c=~0;for(const b of bytes){c^=b;for(let k=0;k<8;k++)c=c>>>1^(c&1?0xedb88320:0);}return ~c>>>0;}
function chunk(type,data){const out=Buffer.alloc(12+data.length);out.writeUInt32BE(data.length,0);out.write(type,4,"latin1");data.copy(out,8);out.writeUInt32BE(crc32(out.subarray(4,8+data.length)),8+data.length);return out;}
const header=Buffer.alloc(13);header.writeUInt32BE(4,0);header.writeUInt32BE(2,4);header[8]=8;header[9]=2;
const rows=Buffer.from([0,26,95,180,26,95,180,26,95,180,26,95,180,0,229,165,10,229,165,10,229,165,10,229,165,10]);
const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",header),chunk("IDAT",deflateSync(rows)),chunk("IEND",Buffer.alloc(0))]);
const engines={chromium,firefox,webkit};
const platform=process.platform==="darwin"?"macos":process.platform==="win32"?"windows":"linux";
const selected=process.argv.slice(2).length?process.argv.slice(2):[...Object.keys(engines),...(process.platform==="darwin"?["cocoa"]:[])];

function captureCocoa(){
  const work=mkdtempSync(join(tmpdir(),"breditor-cocoa-"));
  try{
    writeFileSync(join(work,"article.html"),article);
    execFileSync("textutil",["-convert","rtf",join(work,"article.html"),"-output",join(work,"article.rtf")]);
    const html=execFileSync("textutil",["-convert","html",join(work,"article.rtf"),"-stdout"],{encoding:"utf8"});
    const text=execFileSync("textutil",["-convert","txt",join(work,"article.rtf"),"-stdout"],{encoding:"utf8"});
    const version=/<meta name="CocoaVersion" content="([^"]+)">/.exec(html)?.[1]??"unknown";
    const os=execFileSync("sw_vers",["-productVersion"],{encoding:"utf8"}).trim();
    const record={format:"breditor/captured-clipboard",formatVersion:1,
      producer:{application:"cocoa-html-writer",version:`CocoaVersion ${version}, macOS ${os}`,platform,method:"textutil: article.html -> RTF document -> Cocoa HTML Writer"},
      source:"tests/fixtures/captured/article.html",capturedAt:new Date().toISOString().slice(0,10),types:["text/html","text/plain"],html,text};
    const file=join(directory,`cocoa-${platform}.json`);
    writeFileSync(file,JSON.stringify(record,null,2)+"\n");
    console.log(`cocoa ${version}: ${html.length} HTML bytes -> ${file}`);
  }finally{rmSync(work,{recursive:true,force:true});}
}

for(const name of selected){
  if(name==="cocoa"){captureCocoa();continue;}
  const type=engines[name];if(!type)throw Error(`unknown engine ${name}`);
  const browser=await type.launch();
  try{
    const context=await browser.newContext({viewport:{width:1280,height:800},locale:"en-US"});
    await context.route(`${origin}/**`,route=>{
      const path=new URL(route.request().url()).pathname;
      if(path==="/article.html")return route.fulfill({body:article,contentType:"text/html; charset=utf-8"});
      if(path==="/media/site-7.png")return route.fulfill({body:png,contentType:"image/png"});
      if(path==="/capture.html")return route.fulfill({body:'<!doctype html><meta charset="utf-8"><div id="target" contenteditable="true" style="min-height:4em"></div>',contentType:"text/html; charset=utf-8"});
      return route.fulfill({status:404,body:""});
    });
    const source=await context.newPage();
    await source.goto(`${origin}/article.html`);
    await source.waitForFunction(()=>[...document.images].every(image=>image.complete&&image.naturalWidth>0));
    await source.evaluate(()=>{const range=document.createRange();range.selectNodeContents(document.getElementById("article"));const selection=getSelection();selection.removeAllRanges();selection.addRange(range);});
    const modifier=process.platform==="darwin"?"Meta":"Control";
    await source.keyboard.press(`${modifier}+KeyC`);
    const target=await context.newPage();
    await target.goto(`${origin}/capture.html`);
    await target.evaluate(()=>{window.captured=new Promise(resolve=>document.getElementById("target").addEventListener("paste",event=>{
      event.preventDefault();const data=event.clipboardData;
      resolve({types:[...data.types],html:data.getData("text/html"),text:data.getData("text/plain")});
    },{once:true}));});
    await target.focus("#target");
    await target.keyboard.press(`${modifier}+KeyV`);
    const captured=await target.evaluate(()=>window.captured);
    if(!captured.html)throw Error(`${name} produced no text/html flavor`);
    const record={
      format:"breditor/captured-clipboard",formatVersion:1,
      producer:{application:name,version:browser.version(),platform,method:"Playwright: select #article, platform copy shortcut, paste event clipboardData"},
      source:`${origin}/article.html (tests/fixtures/captured/article.html)`,capturedAt:new Date().toISOString().slice(0,10),
      types:captured.types,html:captured.html,text:captured.text,
    };
    const file=join(directory,`${name}-${platform}.json`);
    writeFileSync(file,JSON.stringify(record,null,2)+"\n");
    console.log(`${name} ${browser.version()}: ${captured.html.length} HTML bytes -> ${file}`);
  }finally{await browser.close();}
}
