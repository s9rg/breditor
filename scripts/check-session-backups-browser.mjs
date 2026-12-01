/** Native IndexedDB, Web Crypto, Web Locks and reloads in the installed browser bundle. */
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {chromium,firefox,webkit} from "playwright";
import {preview} from "vite";
import {sourceEvidence} from "./candidate-release/evidence.mjs";

const root=resolve(dirname(fileURLToPath(import.meta.url)),"..");
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
if(process.argv.length!==2)throw Error("Usage: node scripts/check-session-backups-browser.mjs; requires a matching fresh installed backup consumer");

const report=JSON.parse(readFileSync(join(root,"target/session-backups-installed-consumer.json"),"utf8"));
const source=sourceEvidence(root);
const consumer=realpathSync(report.consumer);
assert.equal(report.passed,true);
assert.equal(report.workspaceLinks,false);
assert.deepEqual(report.source,source);
for(const file of ["backups.html","backups-browser.mjs","backups-acceptance.mjs","fullscreen-seed.mjs","coverage-seed.mjs","selected-asset-bytes.html","selected-asset-bytes-browser.mjs"]){
 assert.equal(sha(readFileSync(join(consumer,file))),sha(readFileSync(join(root,"scripts/fixtures/editor-consumer",file))));
}
for(const archive of report.archives)assert.equal(sha(readFileSync(archive.path)),archive.sha256);

async function qualifyBrowser(browserType,origin){
 // Exercise ordinary persistent storage. Ephemeral WebKit rejects even small IndexedDB Blobs.
 const directory=mkdtempSync(join(tmpdir(),"breditor-browser-backup-"));
 let context;
 const errors=[],hashes=[];
 try{
  context=await browserType.launchPersistentContext(directory,{headless:true});
  const browser=context.browser();
  assert.ok(browser);
  const page=context.pages()[0]??await context.newPage();
  page.setDefaultTimeout(20000);
  page.on("pageerror",error=>errors.push(String(error)));
  await page.route("**/*.wasm",async route=>{
   // Keep the served bytes before the browser can evict its response body.
   const response=await route.fetch();
   assert.equal(response.status(),200);
   const bytes=await response.body();
   hashes.push(sha(bytes));
   await route.fulfill({status:200,contentType:response.headers()["content-type"],body:bytes});
  });
  await page.goto(origin+"/backups.html");
  await page.waitForFunction(()=>!!globalThis.backupExample);
  const acceptance=await page.evaluate(()=>backupExample.run());
  assert.equal(acceptance.passed,true);
  assert.equal(acceptance.cases,20);
  assert.equal(acceptance.upgrades.length,2);
  assert.deepEqual(acceptance.liveUpgrades,[{paired:false,upgraded:true,reopened:true},{paired:true,upgraded:true,reopened:true}]);
  assert.equal(acceptance.malformedJournalRefusals,10);
  assert.equal(acceptance.freshOpenRaceRefusals,2);
  assert.deepEqual(acceptance.discardedOriginalWrites,[{outcome:"abort",exactReopen:true},{outcome:"complete",exactReopen:true}]);
  assert.deepEqual(acceptance.pairedPreflightUpgrades,[
   {existing:false,upgraded:true,nativeCalls:0,exactReadback:true},
   {existing:true,upgraded:true,nativeCalls:0,exactReadback:true},
  ]);
  await page.reload();
  await page.waitForFunction(()=>!!globalThis.backupExample);
  const reloaded=await page.evaluate(()=>backupExample.reopen());
  assert.deepEqual(reloaded,{passed:true,exactReopens:20});

  await page.goto(origin+"/selected-asset-bytes.html");
  await page.waitForFunction(()=>!!globalThis.selectedByteExample);
  const expectedRasters={passed:true,files:3,rendered:9,sourceVerifications:3,urlRevocations:3};
  const selectedAssetBytes=await page.evaluate(()=>selectedByteExample.run());
  assert.deepEqual(selectedAssetBytes,{...expectedRasters,mimes:["image/png","image/jpeg","image/webp"]});
  await page.reload();
  await page.waitForFunction(()=>!!globalThis.selectedByteExample);
  const selectedAssetBytesReloaded=await page.evaluate(()=>selectedByteExample.reopen());
  assert.deepEqual(selectedAssetBytesReloaded,expectedRasters);

  assert.deepEqual(errors,[]);
  assert.ok(hashes.length>=4);
  assert.deepEqual([...new Set(hashes)],[report.sharedWasmSha256]);
  return {browser:browser.version(),actualWasmSha256:report.sharedWasmSha256,acceptance,reloaded,selectedAssetBytes,selectedAssetBytesReloaded,pageErrors:errors};
 }finally{
  try{await context?.close();}finally{rmSync(directory,{recursive:true,force:true});}
 }
}

const server=await preview({configFile:false,root:consumer,logLevel:"error",build:{outDir:"dist-backups"},preview:{host:"127.0.0.1",port:0,strictPort:true}});
try{
 const address=server.httpServer.address();
 assert.ok(address&&typeof address==="object");
 const origin="http://127.0.0.1:"+address.port;
 const browsers={};
 for(const [name,browserType] of Object.entries({chromium,firefox,webkit})){
  console.log("Checking installed session backups in "+name);
  browsers[name]=await qualifyBrowser(browserType,origin);
 }
 assert.deepEqual(sourceEvidence(root),source);
 const evidence={
  format:"breditor/session-backups-installed-browser",formatVersion:1,passed:true,source,sourceUnchanged:true,consumer,
  productionBundle:true,storageProfile:"fresh-disk-backed",reusedNativeRuntimes:report.reusedRuntimes,producerRebuildQualified:report.producerRebuildQualified,
  ...browsers.chromium,browsers,
  scope:"Fresh installed production artifacts in pinned Chromium, Firefox, and WebKit with IndexedDB, Web Crypto, Web Locks and shared Wasm. Each engine runs twenty document and paired backup workflows, delayed-factory upgrades, write and open races, and exact reload recovery. Selected-byte acceptance decodes PNG, JPEG, and WebP, retains exact hidden history, renders nine bindings, verifies three restored native sources, and revokes URLs before and after a real Blob-store reload.",
 };
 writeFileSync(join(root,"target/session-backups-installed-browser.json"),JSON.stringify(evidence,null,2)+"\n");
 console.log(JSON.stringify(evidence,null,2));
}finally{
 await new Promise(resolve=>server.httpServer.close(resolve));
}
