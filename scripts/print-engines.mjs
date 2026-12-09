/**
 * Real printed output from Firefox and WebKit for the measured print check (scripts/check-measured-print-output.mjs).
 * Playwright's page.pdf is Chromium-only, so:
 * - Firefox: the installed Firefox.app in headless mode, driven over its built-in WebDriver BiDi endpoint;
 *   `browsingContext.print` is the same print path as File > Print (no extra dependency, no driver binary).
 * - WebKit: the system WebKit framework (Safari's engine) through scripts/fixtures/print/webkit-print.swift,
 *   compiled once with the Xcode command line tools into target/.
 * Both print A4 portrait with zero printer margins and backgrounds on, so the page's own @page rules decide the layout.
 */
import {execFile,execFileSync,spawn} from "node:child_process";
import {promisify} from "node:util";
import {createHash} from "node:crypto";
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

export const firefoxApp="/Applications/Firefox.app/Contents/MacOS/firefox";
export function firefoxVersion(){return execFileSync(firefoxApp,["--version"],{encoding:"utf8",timeout:30000}).trim();}
/** The system WebKit framework build and the Safari release that ships it. */
export function webkitVersion(){
  const read=(plist,key)=>execFileSync("/usr/bin/plutil",["-extract",key,"raw",plist],{encoding:"utf8"}).trim();
  return `WebKit ${read("/System/Library/Frameworks/WebKit.framework/Resources/Info.plist","CFBundleVersion")} (Safari ${read("/Applications/Safari.app/Contents/Info.plist","CFBundleShortVersionString")})`;
}

/** Starts headless Firefox with a fresh profile; resolves to a BiDi session, closed with `close()`. */
async function firefoxSession(){
  const profile=mkdtempSync(join(tmpdir(),"breditor-firefox-print-"));
  const child=spawn(firefoxApp,["--headless","--no-remote","--profile",profile,"--remote-debugging-port=0","about:blank"],{stdio:["ignore","ignore","pipe"]});
  let socket;
  /** Stops Firefox and removes its profile; safe to call on any failure path. */
  const stop=async()=>{
    socket?.close();
    if(child.exitCode===null&&child.signalCode===null){child.kill();await new Promise(resolve=>child.once("exit",resolve));}
    rmSync(profile,{recursive:true,force:true});
  };
  try{
    let log="";
    const endpoint=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error(`Firefox did not open WebDriver BiDi:\n${log}`)),60000);
      child.stderr.on("data",chunk=>{log+=chunk;const found=/WebDriver BiDi listening on (ws:\/\/[^\s]+)/.exec(log);if(found){clearTimeout(timer);resolve(found[1]);}});
      child.on("exit",code=>{clearTimeout(timer);reject(Error(`Firefox exited (${code}):\n${log}`));});
    });
    socket=new WebSocket(`${endpoint.replace(/\/$/,"")}/session`);
    await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=()=>reject(Error("BiDi socket failed"));});
    let next=0;const pending=new Map();
    socket.onmessage=event=>{const message=JSON.parse(event.data);const settle=pending.get(message.id);if(!settle)return;pending.delete(message.id);settle(message);};
    const send=(method,params)=>new Promise((resolve,reject)=>{
      const id=++next;
      pending.set(id,message=>message.type==="error"?reject(Error(`${method}: ${message.error}: ${message.message}`)):resolve(message.result));
      socket.send(JSON.stringify({id,method,params}));
    });
    await send("session.new",{capabilities:{}});
    const close=async()=>{try{await send("session.end",{});}catch{/* Firefox is stopped next either way. */}await stop();};
    return {send,close};
  }catch(error){await stop();throw error;}
}

/**
 * Loads `url` in Firefox, waits until `ready` (a JS expression) is true, returns the string `result` evaluates to,
 * and writes the printed PDF to `out`.
 */
export async function printWithFirefox(url,out,{ready,result}){
  const session=await firefoxSession();
  try{
    const {contexts}=await session.send("browsingContext.getTree",{});
    const context=contexts[0].context;
    await session.send("browsingContext.navigate",{context,url,wait:"complete"});
    const evaluate=async expression=>(await session.send("script.evaluate",{expression,target:{context},awaitPromise:true})).result;
    for(let attempt=0;;attempt++){
      const value=await evaluate(`Boolean(${ready})`);
      if(value.type==="boolean"&&value.value)break;
      if(attempt>600)throw Error("Firefox page never became ready");
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    const reported=await evaluate(`String(${result})`);
    const {data}=await session.send("browsingContext.print",{context,background:true,orientation:"portrait",
      page:{width:21,height:29.7},margin:{top:0,bottom:0,left:0,right:0},shrinkToFit:false});
    writeFileSync(out,Buffer.from(data,"base64"));
    return reported.value;
  }finally{await session.close();}
}

/** Compiles the WebKit printer once per source digest into `target`. */
function webkitPrinter(root,target){
  const source=join(root,"scripts/fixtures/print/webkit-print.swift");
  const digest=createHash("sha256").update(readFileSync(source)).digest("hex").slice(0,16);
  const binary=join(target,"print-engines",`webkit-print-${digest}`);
  if(!existsSync(binary)){
    mkdirSync(join(target,"print-engines"),{recursive:true});
    execFileSync("/usr/bin/xcrun",["swiftc","-O","-o",binary,source],{stdio:"inherit",timeout:300000});
  }
  return binary;
}
/**
 * The same contract as {@link printWithFirefox}, printed by the system WebKit. Asynchronous, so a fixture server in
 * the calling process keeps answering while WebKit loads the page.
 */
export async function printWithWebKit(root,target,url,out,{ready,result}){
  const {stdout}=await promisify(execFile)(webkitPrinter(root,target),[url,out,`Boolean(${ready})`,`String(${result})`],{encoding:"utf8",timeout:180000});
  const line=stdout.split("\n").find(text=>text.startsWith("result "));
  if(line===undefined)throw Error(`WebKit printer reported no result:\n${stdout}`);
  return line.slice("result ".length);
}
