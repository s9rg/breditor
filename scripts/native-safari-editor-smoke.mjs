import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {createHash} from "node:crypto";
import {readFileSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {setTimeout as pause} from "node:timers/promises";
import {pathToFileURL} from "node:url";

export async function prepareEditorSmoke() {
  const root=process.cwd();
  const expected=process.env.BREDITOR_SAFARI_CANDIDATE;
  assert.match(expected,/^[0-9a-f]{40}$/u);
  const {sourceEvidence}=await import(pathToFileURL(join(root,"scripts/candidate-release/evidence.mjs")));
  const source=sourceEvidence(root);
  assert.equal(source.commit,expected);
  assert.equal(source.dirty,false);
  const receiptPath=join(root,"target/editor-installed-consumer.json");
  const receiptBytes=readFileSync(receiptPath);
  const receipt=JSON.parse(receiptBytes);
  const digest=bytes=>createHash("sha256").update(bytes).digest("hex");
  assert.equal(receipt.archives.length,4);
  for (const [index,path] of receipt.archives.entries()) {
    assert.equal(digest(readFileSync(path)),receipt.archiveEvidence[index].sha256);
  }
  const port="54632";
  const origin="http://127.0.0.1:"+port;
  const server=spawn(process.execPath,["experiments/editor-browser/serve.mjs"],{cwd:root,
    env:{...process.env,BREDITOR_EDITOR_PORT:port,BREDITOR_EDITOR_CONSUMER:receipt.consumer},
    stdio:["ignore","pipe","inherit"]});
  try {
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error("The installed editor fixture did not announce its local URL")),10000);
      server.once("error",reject);
      server.once("exit",code=>reject(Error("The installed editor fixture exited: "+code)));
      server.stdout.on("data",chunk=>{
        if(String(chunk).includes(origin)){
          clearTimeout(timer);
          resolve();
        }
      });
    });
  } catch(error) {
    server.kill("SIGTERM");
    throw error;
  }
  return {close:()=>server.kill("SIGTERM"),async exercise(driver){
    const rounds=[];
    for(let trial=1;trial<=3;trial++)rounds.push(await exerciseClipboard(driver,origin,trial,receipt.localWasmSha256));
    assert.deepEqual(sourceEvidence(root),source);
    assert.equal(digest(readFileSync(receiptPath)),digest(receiptBytes));
    writeFileSync(join(root,"target/native-safari-clipboard-evidence.json"),JSON.stringify({
      source,browser:driver.capabilities.browserName,version:driver.capabilities.browserVersion,
      platform:driver.capabilities.platformName,receiptSha256:digest(receiptBytes),archives:receipt.archiveEvidence,rounds,
    },null,2)+"\n",{flag:"wx"});
  }};
}

async function exerciseClipboard({send,execute,chord},origin,trial,expectedWasm) {
  const heading=async()=>execute("return document.querySelector('[data-rich-text=intro]')?.textContent;");
  const snapshot=async()=>execute(`const view=window.sdk.editor.view();
    return {document:view.documentJson,undo:view.undoDepth,redo:view.redoDepth};`);
  const ready=async()=>waitFor("the installed editor",()=>execute("return document.querySelector('#ready')?.textContent==='Ready';"));
  const expectHeading=async text=>waitFor("the expected heading",async()=>await heading()===text);
  const select=async (anchor,focus)=>{
    await execute(`window.sdk.editor.focus();
      window.sdk.editor.execute({kind:"setSelection",selection:window.sdk.range("intro",arguments[0],arguments[1])});`,anchor,focus);
  };
  await send("/url",{url:origin+"/?history=typing&native-safari="+trial});
  await ready();
  const resource=await send("/execute/async",{args:[],script:`
    const done=arguments[arguments.length-1];
    const urls=performance.getEntriesByType("resource").map(entry=>new URL(entry.name)).filter(
      url=>url.origin===location.origin&&url.pathname.endsWith(".wasm"));
    Promise.all(urls.map(async url=>{
      const response=await fetch(url);
      if(!response.ok)throw new Error("Could not corroborate a loaded Wasm resource");
      const bytes=await response.arrayBuffer();
      const sha=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),
        byte=>byte.toString(16).padStart(2,"0")).join("");
      return {path:url.pathname,sha256:sha};
    })).then(done,error=>done({error:String(error)}));`});
  assert.ok(Array.isArray(resource)&&resource.some(item=>item.sha256===expectedWasm),JSON.stringify(resource));
  await execute(`window.nativeClipboard=[];
    for(const type of ["copy","cut","paste"])document.addEventListener(type,event=>{
      window.nativeClipboard.push({type,trusted:event.isTrusted,
        ...(type==="paste"?{exactText:event.clipboardData?.getData("text/plain")==="SDK "}:{})});
    },{capture:true});`);
  const start=await snapshot();
  assert.deepEqual([start.undo,start.redo],[0,0]);
  await expectHeading("SDK heading");
  await select(trial===2?4:0,trial===2?0:4);
  assert.equal(await execute("return document.getSelection().toString();"),"SDK ");
  await chord("c");
  await select(0,0);
  await chord("v");
  await expectHeading("SDK SDK heading");
  const pasted=await snapshot();
  assert.deepEqual([pasted.undo,pasted.redo],[1,0]);

  await select(trial===2?0:4,trial===2?4:0);
  assert.equal(await execute("return document.getSelection().toString();"),"SDK ");
  await chord("x");
  await expectHeading("SDK heading");
  assert.deepEqual(await snapshot(),{document:start.document,undo:2,redo:0});
  const clipboard=await execute("return window.nativeClipboard;");
  assert.deepEqual(clipboard,[{type:"copy",trusted:true},{type:"paste",trusted:true,exactText:true},{type:"cut",trusted:true}]);

  await chord("z");
  await expectHeading("SDK SDK heading");
  const beforeReload=await snapshot();
  assert.deepEqual(beforeReload,{document:pasted.document,undo:1,redo:1});
  const button=await send("/element",{using:"css selector",value:"#save"});
  const id=button["element-6066-11e4-a52e-4f735466cecf"];
  assert.ok(id);
  await send("/element/"+id+"/click",{});
  const checkpoint=await execute("return window.sdk.editor.checkpointJson();");
  await send("/refresh",{});
  await ready();
  assert.deepEqual(await snapshot(),beforeReload);
  assert.equal(await execute("return window.sdk.editor.checkpointJson();"),checkpoint);
  await execute("window.sdk.editor.focus();");
  await chord("z",true);
  await expectHeading("SDK heading");
  assert.deepEqual(await snapshot(),{document:start.document,undo:2,redo:0});
  await chord("z");
  await expectHeading("SDK SDK heading");
  assert.deepEqual(await snapshot(),beforeReload);
  assert.deepEqual(await execute("return window.sdk.errors;"),[]);
  await execute("sessionStorage.clear();");
  const result={trial,clipboard,exactReload:true,exactRedo:true,exactUndo:true,resources:resource};
  console.log(JSON.stringify(result));
  return result;
}

async function waitFor(description,check) {
  const deadline=performance.now()+15000;
  while(performance.now()<deadline) {
    if(await check())return;
    await pause(150);
  }
  throw Error("Timed out waiting for "+description);
}
