import assert from "node:assert/strict";
import {once} from "node:events";
import {test} from "node:test";
import {createTrialServer,validateTrial} from "./qualify-native-safari.mjs";

const installation={
 resources:new Map([["/index.html",["text/html",Buffer.from("exact fixture")]]]),
 wasmPath:"/assets/breditor_wasm_bg-exact.wasm",wasmSha256:"f".repeat(64),
};
const common={browser:"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/26.6.2 Safari/605.1.15",
 pageErrors:[],checkpointSha256:"a".repeat(64),wasmPath:installation.wasmPath,wasmSha256:installation.wasmSha256};
const clipboard={...common,clipboardEvents:["copy","paste","cut"].map(type=>({type,trusted:true})),
 cutClipboardVerified:true,history:["undo","undo","redo","redo"],exactReload:true,exactUndoRedo:true};
const autosave={...common,excludedConcurrentWriter:true,writerTabClosed:true,trustedTyping:true,
 history:["undo","redo"],exactReopen:true,exactSecondReload:true,exactUndoRedo:true,redoneCheckpointSha256:"b".repeat(64)};

test("validates the observed native clipboard and two-tab lifecycle separately",()=>{
 assert.deepEqual(validateTrial("clipboard",clipboard,installation),clipboard);
 assert.deepEqual(validateTrial("autosave",autosave,installation),autosave);
 assert.throws(()=>validateTrial("clipboard",autosave,installation));
 assert.throws(()=>validateTrial("autosave",clipboard,installation));
 for(const proof of [
  {...clipboard,clipboardEvents:[{type:"copy",trusted:false},...clipboard.clipboardEvents.slice(1)]},
  {...clipboard,wasmSha256:"e".repeat(64)},
  {...clipboard,wasmPath:"/assets/other.wasm"},
  {...clipboard,exactReload:false},
  {...clipboard,browser:"HeadlessChrome/151.0"},
  {...clipboard,pageErrors:["error"]},
 ])assert.throws(()=>validateTrial("clipboard",proof,installation));
 for(const missing of ["excludedConcurrentWriter","writerTabClosed","trustedTyping","exactSecondReload"]){
  assert.throws(()=>validateTrial("autosave",{...autosave,[missing]:false},installation));
 }
});

test("serves exact fixture bytes and accepts one bounded same-origin trial",async t=>{
 const retained=[];
 const server=createTrialServer(installation,"clipboard",proof=>retained.push(proof));
 server.listen(0,"127.0.0.1");
 await once(server,"listening");
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const origin=`http://127.0.0.1:${server.address().port}`;
 const headers={Origin:origin,"Content-Type":"application/json","User-Agent":clipboard.browser};
 const post=(body,fields=headers)=>fetch(origin+"/native-safari/result",{method:"POST",headers:fields,body:JSON.stringify(body)});
 assert.equal(await (await fetch(origin+"/?native-safari")).text(),"exact fixture");
 assert.match(await (await fetch(origin+"/native-safari/")).text(),/Installed SDK editor/u);
 assert.equal((await post(clipboard,{...headers,Origin:"http://127.0.0.1:1234"})).status,403);
 assert.equal((await post(clipboard,{...headers,"User-Agent":"Other browser"})).status,422);
 assert.equal((await post({...clipboard,extra:"x".repeat(5000)})).status,413);
 assert.equal(retained.length,0);
 assert.equal((await post(clipboard)).status,204);
 assert.equal((await post(clipboard)).status,409);
 assert.deepEqual(retained,[clipboard]);
});
