/** Installed native image, IndexedDB, crypto, and asset-history restoration. */
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync,realpathSync,writeFileSync} from "node:fs";
import {dirname,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {preview} from "vite";
import {sourceEvidence} from "./candidate-release/evidence.mjs";
import {qualifyInstalledBackupBrowsers} from "./candidate-release/installed-backup-browsers.mjs";

const root=resolve(dirname(fileURLToPath(import.meta.url)),"..");
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
if(process.argv.length!==2)throw Error("Usage: node scripts/check-asset-backups-browser.mjs; requires a matching fresh installed consumer");
const source=sourceEvidence(root);
const report=JSON.parse(readFileSync(join(root,"target/asset-backups-installed-consumer.json"),"utf8"));
const consumer=realpathSync(report.consumer);
assert.equal(report.passed,true);
assert.equal(report.workspaceLinks,false);
assert.deepEqual(report.source,source);
for(const file of ["index.html","main.mjs","types.ts","historical/restore.mjs","historical/pixels.mjs","historical/archive.base64"]){
 assert.equal(sha(readFileSync(join(consumer,file))),sha(readFileSync(join(root,"scripts/fixtures/asset-backup-consumer",file))));
}
for(const archive of report.archives)assert.equal(sha(readFileSync(archive.path)),archive.sha256);
const historical=readFileSync(join(consumer,"historical/archive.base64"),"utf8").trim();

async function assertRenderedImages(page){
 await page.waitForFunction(()=>{
  const state=assetArchiveExample.snapshot();
  return state.exactCheckpoint&&state.images.length===2&&state.images.every(image=>image.complete&&image.width===3&&image.height===2);
 });
 assert.deepEqual(await page.evaluate(()=>assetArchiveExample.errors),[]);
}

async function qualifyAssetPage(page,origin){
 await page.goto(origin+"/");
 await page.waitForFunction(()=>!!globalThis.assetArchiveExample);
 const historicalArchive=await page.evaluate(encoded=>assetArchiveExample.restoreHistoricalArchive(encoded),historical);
 assert.deepEqual(historicalArchive,{archiveSha256:"ff299e7314f19cf63a8c6cd96678fa73743089ee4cb92646145a52fec963f205",assets:4,exactColdArchive:true,policyRefusals:1,integrityRefusals:1});
 const acceptance=await page.evaluate(()=>assetArchiveExample.run());
 for(const key of ["passed","providerCloseFence","restoreCommitBoundary","restoreBootstrapBoundary","exactEmptyRestore",
  "exactSnapshotMetadata","nativeRetainedInventory","nativeUndoRedoWithRetainedAssets","sourceCut","pureUploadReader"]){
  assert.equal(acceptance[key],true,key);
 }
 for(const [key,value] of Object.entries({assets:4,exactRasterDecodes:4,uploadCalls:4,queuedAdds:4,concurrentRestoreWinners:1,
  occupiedRefusals:1,corruptRefusals:1,atomicAbortRetries:1,retainedImageBindings:2,inventorySourceRefusals:2})){
  assert.equal(acceptance[key],value,key);
 }
 assert.deepEqual(acceptance.mimes,["image/jpeg","image/png","image/webp"]);
 assert.deepEqual(acceptance.states,["cancelled","failed","pending","uploaded"]);
 await assertRenderedImages(page);
 await page.reload();
 await page.waitForFunction(()=>!!globalThis.assetArchiveExample);
 const reloaded=await page.evaluate(()=>assetArchiveExample.reopen());
 assert.deepEqual(reloaded,{passed:true,retainedAssets:4,exactArchiveAfterReload:true,exactFutureCheckpoint:true,
  nativeRetainedInventoryAfterReload:true,inventorySourceRefusals:2});
 await assertRenderedImages(page);
 await page.evaluate(()=>assetArchiveExample.finish());
 return {minimumWasmReads:2,historicalArchive,acceptance,reloaded};
}

const server=await preview({configFile:false,root:consumer,logLevel:"error",build:{outDir:"dist"},preview:{host:"127.0.0.1",port:0,strictPort:true}});
try{
 const address=server.httpServer.address();
 assert.ok(address&&typeof address==="object");
 const origin="http://127.0.0.1:"+address.port;
 const browsers=await qualifyInstalledBackupBrowsers(report.localWasmSha256,page=>qualifyAssetPage(page,origin));
 assert.deepEqual(sourceEvidence(root),source);
 const evidence={
  format:"breditor/asset-backups-installed-browser",formatVersion:1,passed:true,source,sourceUnchanged:true,consumer,
  productionBundle:true,storageProfile:"fresh-disk-backed",producerRebuildQualified:report.producerRebuildQualified,
  ...browsers.chromium,browsers,
  scope:"Fresh installed production artifacts in pinned Chromium, Firefox, and WebKit. Each browser verifies historical and new PNG, JPEG, and WebP backups, all four upload states, cancellation and single-winner restoration, and exact native Undo/Redo and raster rendering before and after page reload.",
 };
 writeFileSync(join(root,"target/asset-backups-installed-browser.json"),JSON.stringify(evidence,null,2)+"\n");
 console.log(JSON.stringify(evidence,null,2));
}finally{
 await new Promise(resolve=>server.httpServer.close(resolve));
}
