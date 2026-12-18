/** Production bundles and Node consumers use only installed candidate archives, never workspace links. */
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from "node:fs";
import {resolve,dirname,join} from "node:path";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";
import {saveEvidence,sourceEvidence} from "./candidate-release/evidence.mjs";
import {editorBrowserBundleSha256,readEditorBrowserResources} from "../experiments/editor-browser/serve.mjs";
import {checkInstalledStaticBundle} from "./check-installed-static-bundle.mjs";
import {installedArchiveDigests} from "./installed-archive-digests.mjs";
import {installedConsumerLock,verifySearchConsumerRegistry} from "./search-consumer-lock.mjs";
const root=resolve(dirname(fileURLToPath(import.meta.url)),".."),temporary=mkdtempSync(join(tmpdir(),"breditor-editor-consumer-")),archives=resolve(temporary,"archives"),minimal=resolve(temporary,"minimal"),sharedOnly=resolve(temporary,"shared-only"),consumer=resolve(temporary,"consumer");
const localReact=resolve(temporary,"local-react");
const sourceIdentity=()=>existsSync(resolve(root,".git"))?sourceEvidence(root):undefined;
const candidateSource=sourceIdentity();
const run=(cmd,args,cwd=root)=>execFileSync(cmd,args,{cwd,stdio:"inherit"});
run(process.execPath,["scripts/build-rich-runtime.mjs"]);run(process.execPath,["scripts/build-collaboration-runtime.mjs"]);
// Run in a child process so clock injection cannot affect packing/builds or other consumers.
run(process.execPath,["scripts/probe-shared-history-clock.mjs","--require-stable","packages/breditor-collaboration/dist/runtime"]);
run(resolve(root,"node_modules/.bin/tsc"),["-p","packages/breditor-experimental-rich-content/tsconfig.json"]);run(resolve(root,"node_modules/.bin/tsc"),["-p","packages/breditor-collaboration/tsconfig.json"]);run(resolve(root,"node_modules/.bin/tsc"),["-p","packages/breditor-editor/tsconfig.json"]);
const licenses=["LICENSE-MIT","LICENSE-APACHE"];
for(const directory of ["breditor-editor","breditor-collaboration"])for(const name of licenses)cpSync(resolve(root,name),resolve(root,"packages",directory,name));
mkdirSync(archives);for(const directory of [minimal,sharedOnly,consumer]){cpSync(resolve(root,"scripts/fixtures/editor-consumer"),directory,{recursive:true});cpSync(resolve(root,"crates/breditor-core/tests/fixtures/rich-local-root.json"),resolve(directory,"root.json"));cpSync(resolve(root,"crates/breditor-core/tests/fixtures/rich-code-exit-root.json"),resolve(directory,"code-exit-root.json"));}
mkdirSync(localReact);for(const file of ["package.json","local-react-only.mjs"])cpSync(resolve(root,"scripts/fixtures/editor-consumer",file),resolve(localReact,file));
const names=["@breditor/browser","@breditor/experimental-rich-content","@breditor/collaboration","@breditor/editor"],packs=JSON.parse(execFileSync("npm",["pack","--ignore-scripts","--json","--pack-destination",archives,...names.flatMap(name=>["--workspace",name])],{cwd:root,encoding:"utf8"}));
const archiveEvidence=installedArchiveDigests(archives,packs,names);
const paths=archiveEvidence.map(archive=>resolve(archives,archive.filename));
const install=["install","--offline","--ignore-scripts","--no-audit","--no-fund","--package-lock=false"];
const producerLock=JSON.parse(readFileSync(resolve(root,"package-lock.json"),"utf8"));
const reactDependencies={react:"19.2.8","react-dom":"19.2.8"};
function installReactConsumer(directory,archives,external){
 const {manifest,lock}=installedConsumerLock(producerLock,archives,{name:"breditor-editor-installed-proof",external});
 writeFileSync(resolve(directory,"package.json"),JSON.stringify(manifest,null,2)+"\n");
 writeFileSync(resolve(directory,"package-lock.json"),JSON.stringify(lock,null,2)+"\n");
 run("npm",["install","--offline","--ignore-scripts","--no-audit","--no-fund"],directory);
 return verifySearchConsumerRegistry(producerLock,JSON.parse(readFileSync(resolve(directory,"package-lock.json"),"utf8")));
}
const candidateArchives=archiveEvidence.map(({name},index)=>({name,path:paths[index]}));
run("npm",[...install,...paths.filter((_p,i)=>i!==2)],minimal);run(process.execPath,["minimal.mjs"],minimal);
const staticBundle=await checkInstalledStaticBundle(minimal);
console.log(`Verified the installed static publishing bundle with ${staticBundle.modules} modules and no Wasm assets`);
const types=["--noEmit","--strict","--target","ES2022","--module","NodeNext","--lib","ES2022,DOM"];
run(resolve(root,"node_modules/.bin/tsc"),[...types,"types.ts"],minimal);
run("npm",[...install,...paths],sharedOnly);run(process.execPath,["shared-only.mjs"],sharedOnly);
run(resolve(root,"node_modules/.bin/tsc"),[...types,"types-shared.ts"],sharedOnly);
const collaborationBoundary=JSON.parse(execFileSync(process.execPath,["collaboration-boundary.mjs"],{cwd:sharedOnly,encoding:"utf8"}));
cpSync(resolve(root,"crates/breditor-collaboration/tests/fixtures/shared-v3-first-sdk"),resolve(sharedOnly,"shared-v3-first-sdk"),{recursive:true});
const historicalSharedLayout=JSON.parse(execFileSync(process.execPath,["historical-shared-layout-reader.mjs"],{cwd:sharedOnly,encoding:"utf8",timeout:30000}));
assert.equal(historicalSharedLayout.passed,true);
assert.equal(historicalSharedLayout.wasmSha256,collaborationBoundary.sharedWasmSha256);
cpSync(resolve(root,"crates/breditor-collaboration/tests/fixtures/shared-input-rules-f715175"),resolve(sharedOnly,"shared-input-rules-f715175"),{recursive:true});
const historicalSharedInputRules=JSON.parse(execFileSync(process.execPath,["historical-shared-input-rule-reader.mjs"],{cwd:sharedOnly,encoding:"utf8",timeout:30000}));
assert.equal(historicalSharedInputRules.passed,true);
assert.equal(historicalSharedInputRules.wasmSha256,collaborationBoundary.sharedWasmSha256);
run(resolve(root,"node_modules/.bin/tsc"),[...types,"--exactOptionalPropertyTypes","--lib","ES2022,DOM,ESNext.Disposable","types-collaboration-boundary.mts"],sharedOnly);
const localReactRegistryArtifacts=installReactConsumer(localReact,candidateArchives.filter(({name})=>name!=="@breditor/collaboration"),reactDependencies);
const localReactBoundary=JSON.parse(execFileSync(process.execPath,["local-react-only.mjs"],{cwd:localReact,encoding:"utf8"}));
const installedRegistryArtifacts=installReactConsumer(consumer,candidateArchives,{...reactDependencies,"@types/react":"19.2.18"});
const licenseExpression=JSON.parse(readFileSync(resolve(root,"package.json"),"utf8")).license;
const canonicalLicenses=licenses.map(filename=>[filename,readFileSync(resolve(root,filename))]);
for(const name of names){
 const installed=resolve(consumer,"node_modules",name);
 const manifest=JSON.parse(readFileSync(resolve(installed,"package.json"),"utf8"));
 assert.equal(manifest.license,licenseExpression,`${name} installed license expression differs from the workspace`);
 for(const [filename,canonical] of canonicalLicenses){
  assert.ok(canonical.equals(readFileSync(resolve(installed,filename))),`${name} installed ${filename} differs from the canonical license`);
 }
}
console.log(`Verified dual-license files in ${names.length} installed SDK packages`);
const sourceBoundary=JSON.parse(execFileSync(process.execPath,["source-boundary.mjs",resolve(root,"node_modules/typescript/bin/tsc")],{cwd:consumer,encoding:"utf8"}));
run(resolve(root,"node_modules/.bin/tsc"),[...types,"types.ts","types-full.ts","types-selection.ts","types-layout.ts","types-document.ts","types-search.ts"],consumer);run(process.execPath,["full-runtime.mjs"],consumer);
run(process.execPath,["layout-runtime.mjs"],consumer);
run(resolve(root,"node_modules/.bin/tsc"),[...types,"--lib","ES2022,DOM,ESNext.Disposable","types-wasm.ts"],consumer);
run(resolve(root,"node_modules/.bin/vite"),["build","--config","vite.config.mjs"],consumer);
assert.deepEqual(installedArchiveDigests(archives,packs,names),archiveEvidence,"Installed archives changed during qualification");
const localWasmSha256=createHash("sha256").update(readFileSync(resolve(consumer,"node_modules/@breditor/experimental-rich-content/dist/breditor_wasm_bg.wasm"))).digest("hex");
assert.deepEqual(sourceIdentity(),candidateSource,"Source identity changed during the installed SDK build");
const productionBundleSha256=editorBrowserBundleSha256(readEditorBrowserResources(consumer));
saveEvidence(resolve(root,"target/editor-installed-consumer.json"),{consumer,minimal,sharedOnly,localReact,archives:paths,archiveEvidence,localWasmSha256,productionBundleSha256,candidateSource,staticBundle,sourceBoundary,historicalSharedLayout,historicalSharedInputRules,registryArtifactsPinnedToProducer:{localReact:localReactRegistryArtifacts,installed:installedRegistryArtifacts},collaborationBoundary:{...collaborationBoundary,strictProfileTypes:true,...localReactBoundary}});
console.log(`Retained installed SDK proof: ${temporary}`);
