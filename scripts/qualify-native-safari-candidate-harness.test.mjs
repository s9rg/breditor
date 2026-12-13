import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {editorBrowserBundleSha256,readEditorBrowserResources} from "../experiments/editor-browser/serve.mjs";
import {verifyCandidateInstallation} from "./qualify-native-safari.mjs";

function candidateFixture(t){
 const directory=mkdtempSync(join(tmpdir(),"breditor-safari-candidate-test-"));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const path=join(directory,"receipt.json");
 const assets=join(directory,"dist/assets");
 mkdirSync(assets,{recursive:true});
 const wasmPath=join(assets,"breditor_wasm_bg-exact.wasm");
 const pagePath=join(directory,"dist/index.html");
 const localWasm=Buffer.from("candidate wasm");
 const html="<html>candidate</html>";
 writeFileSync(pagePath,html);
 writeFileSync(wasmPath,localWasm);
 const sha=data=>createHash("sha256").update(data).digest("hex");
 const packages=["browser","experimental-rich-content","collaboration","editor"];
 const archiveEvidence=packages.map(name=>{
  const filename=`breditor-${name}.tgz`;
  const bytes=Buffer.from(`npm package ${name}`);
  writeFileSync(join(directory,filename),bytes);
  return {name:`@breditor/${name}`,filename,bytes:bytes.length,sha256:sha(bytes),
   integrity:`sha512-${createHash("sha512").update(bytes).digest("base64")}`};
 });
 const commit="a".repeat(40);
 const receipt={
  candidateSource:{commit,dirty:false,sha256:sha("tracked candidate source")},
  consumer:directory,archives:archiveEvidence.map(({filename})=>join(directory,filename)),archiveEvidence,
  localWasmSha256:sha(localWasm),productionBundleSha256:editorBrowserBundleSha256(readEditorBrowserResources(directory)),
 };
 function retain(data=receipt){
  const json=JSON.stringify(data);
  writeFileSync(path,json);
  return {commit,receiptSha256:sha(json)};
 }
 return {path,wasmPath,pagePath,html,localWasm,receipt,retain};
}

test("binds the candidate Safari installation to the approved commit, receipt and files",t=>{
 const {path,html,pagePath,wasmPath,localWasm,receipt,retain}=candidateFixture(t);
 const identity=retain();
 const verified=verifyCandidateInstallation(path,identity);
 assert.deepEqual(verified.provenance.source,receipt.candidateSource);
 assert.equal(verified.provenance.installedReceiptSha256,identity.receiptSha256);
 assert.equal(verified.provenance.bundleSha256,receipt.productionBundleSha256);
 assert.equal(verified.wasmSha256,receipt.localWasmSha256);
 assert.equal(verified.wasmPath,"/assets/breditor_wasm_bg-exact.wasm");

 assert.throws(()=>verifyCandidateInstallation(path,{...identity,commit:"b".repeat(40)}),/clean build/u);
 assert.throws(()=>verifyCandidateInstallation(path,{...identity,receiptSha256:"b".repeat(64)}),/receipt changed/u);
 assert.throws(()=>verifyCandidateInstallation(path,retain({...receipt,candidateSource:{commit:identity.commit,dirty:true}})),/clean build/u);
 assert.throws(()=>verifyCandidateInstallation(path,retain({...receipt,archives:receipt.archives.slice(1)})),/four installed SDK archive paths/u);
 assert.throws(()=>verifyCandidateInstallation(path,retain({...receipt,localWasmSha256:"b".repeat(64)})),/exact installed local Wasm/u);

 retain();
 writeFileSync(pagePath,"<html>changed</html>");
 assert.throws(()=>verifyCandidateInstallation(path,identity),/production bundle changed/u);
 writeFileSync(pagePath,html);
 writeFileSync(wasmPath,Buffer.from("changed wasm"));
 assert.throws(()=>verifyCandidateInstallation(path,identity),/production bundle changed/u);
 writeFileSync(wasmPath,localWasm);
 writeFileSync(receipt.archives[0],"replaced archive");
 assert.throws(()=>verifyCandidateInstallation(path,identity),/Installed editor archive size differs/u);
});
