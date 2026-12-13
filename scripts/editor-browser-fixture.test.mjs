import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {EventEmitter,once} from "node:events";
import {mkdtemp,mkdir,rm,symlink,writeFile} from "node:fs/promises";
import {request} from "node:http";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {fileURLToPath} from "node:url";
import {createEditorBrowserServer,startInstalledBrowserFixture} from "../experiments/editor-browser/serve.mjs";
import {strictContentSecurityPolicy} from "../tests/csp/policy.mjs";

async function startFixture(t,files){
 const consumer=await mkdtemp(join(tmpdir(),"breditor-editor-fixture-"));
 t.after(()=>rm(consumer,{recursive:true,force:true}));
 for(const [path,bytes] of Object.entries(files)){
  const segments=path.split("/");
  const name=segments.pop();
  const folder=join(consumer,"dist",...segments);
  await mkdir(folder,{recursive:true});
  await writeFile(join(folder,name),bytes);
 }
 const server=createEditorBrowserServer(consumer);
 server.listen(0,"127.0.0.1");
 await once(server,"listening");
 t.after(()=>new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve())));
 const {port}=server.address();
 return (path,method="GET")=>new Promise((resolve,reject)=>{
  const outgoing=request({host:"127.0.0.1",port,path,method,agent:false,signal:AbortSignal.timeout(5000)},response=>{
   const chunks=[];
   response.on("data",chunk=>chunks.push(chunk));
   response.on("error",reject);
   response.on("end",()=>resolve({status:response.statusCode,headers:response.headers,body:Buffer.concat(chunks)}));
  });
  outgoing.on("error",reject);
  outgoing.end();
 });
}

function assertFixedLength(response,expected,type){
 assert.equal(response.status,200);
 assert.equal(response.headers["content-type"],type);
 assert.equal(response.headers["cache-control"],"no-store");
 assert.equal(response.headers["x-content-type-options"],"nosniff");
 assert.equal(response.headers["content-length"],String(expected.length));
 assert.equal(response.headers["transfer-encoding"],undefined);
 assert.deepEqual(response.body,expected);
}

test("the installed browser fixture serves unchanged bytes with an exact length",async t=>{
 const index=Buffer.from("<!doctype html><p>Editor 🙂</p>");
 const wasm=Buffer.from([0,97,115,109,1,0,0,0]);
 const get=await startFixture(t,{"index.html":index,"assets/editor.wasm":wasm,"ignored.txt":"ignored"});
 assertFixedLength(await get("/?history=typing"),index,"text/html; charset=utf-8");
 const runtime=await get("/assets/editor.wasm");
 assertFixedLength(runtime,wasm,"application/wasm");
 assert.equal(runtime.headers.etag,`"sha256-${createHash("sha256").update(runtime.body).digest("hex")}"`);
 assert.equal(runtime.headers["content-security-policy"],undefined);
 for(const [path,method] of [["/missing.js","GET"],["/ignored.txt","GET"],["/assets/editor.wasm","POST"]]){
  const refusal=await get(path,method);
  assert.equal(refusal.status,404);
  assert.equal(refusal.body.toString(),"Not found");
 }
});

test("installed features observe successful same-origin Wasm hashes without reading browser response bodies",async t=>{
 const consumer=await mkdtemp(join(tmpdir(),"breditor-feature-fixture-"));
 t.after(()=>rm(consumer,{recursive:true,force:true}));
 const directory=join(consumer,"dist-feature");
 await mkdir(directory);
 const wasm=Buffer.from([0,97,115,109,1,0,0,0]);
 await writeFile(join(directory,"editor.wasm"),wasm);
 const {server,origin,trackWasm}=await startInstalledBrowserFixture(consumer,"dist-feature");
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const page=new EventEmitter();
 const hashes=trackWasm(page);
 const url=origin+"/editor.wasm";
 const served=await fetch(url);
 assert.deepEqual(Buffer.from(await served.arrayBuffer()),wasm);
 const headers=Object.fromEntries(served.headers);
 const observe=(url,ok,headers)=>page.emit("response",{url:()=>url,ok:()=>ok,headers:()=>headers});
 observe("https://example.test/editor.wasm",true,headers);
 observe(url,false,headers);
 observe(url,true,{etag:'"mtime-based"'});
 assert.equal(hashes.size,0);
 observe(url,true,headers);
 assert.deepEqual([...hashes],[createHash("sha256").update(wasm).digest("hex")]);
});

test("the installed browser fixture counts CSP page bytes after nonce expansion",async t=>{
 const markup="<!doctype html><style nonce=\"BREDITOR_TEST_STYLE_NONCE\">p{color:blue}</style><p>復元 🙂</p>";
 const get=await startFixture(t,{"crash-recovery.html":markup,"shared-crash-profiles.html":markup});
 const nonces=new Set();
 for(const path of ["/crash-recovery.html","/shared-crash-profiles.html?profile=shared"]){
  const response=await get(path);
  const policy=response.headers["content-security-policy"];
  const [match,nonce]=policy?.match(/'nonce-([^']+)'/u)??[];
  assert.ok(match);
  assert.equal(policy,strictContentSecurityPolicy(nonce));
  assertFixedLength(response,Buffer.from(markup.replaceAll("BREDITOR_TEST_STYLE_NONCE",nonce)),"text/html; charset=utf-8");
  nonces.add(nonce);
 }
 assert.equal(nonces.size,2);
});

test("the fixture command runs when invoked through a symlinked directory",async t=>{
 const temporary=await mkdtemp(join(tmpdir(),"breditor-editor-fixture-cli-"));
 t.after(()=>rm(temporary,{recursive:true,force:true}));
 const directory=fileURLToPath(new URL("../experiments/editor-browser/",import.meta.url));
 const alias=join(temporary,"editor-browser");
 await symlink(directory,alias,"junction");
 assert.throws(()=>execFileSync(process.execPath,[join(alias,"serve.mjs")],{
  env:{...process.env,BREDITOR_EDITOR_PORT:"invalid"},
  stdio:"pipe",
  timeout:5000,
 }),error=>error.status===1&&error.stderr.toString().includes("Invalid installed editor browser port"));
});
