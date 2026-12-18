/** Install the shared SDK from an original hosted editor-browser-matrix archive. */
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdirSync,readFileSync} from "node:fs";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";

export const sha256=bytes=>createHash("sha256").update(bytes).digest("hex");
const packages=["browser","experimental-rich-content","collaboration","editor"];
const tools={timeout:15000,maxBuffer:32*1024*1024};
const unzip=(path,entry)=>execFileSync("unzip",["-p",path,entry],tools);

/**
 * The first combined shared input-rule reader that survives as original bytes:
 * the approved V1 API candidate's hosted editor matrix SDK.
 */
export const pinnedInputRuleReader=Object.freeze({runId:"47455043427",artifactId:"15906807072",
 commit:"f715175d97f20d5fa1048f8303c7199215038d81",
 zipSha256:"6302563ff0192e6ff985f68ee86bbe9fd6c34348e335d0e03195904a70ee0f9b",
 wasmSha256:"aee9a068fe332d65344af97f40461902619261cd5d205e9841fdb043f6920ead"});

/**
 * Unpack the four packaged SDK archives into `root` and initialize the shared runtime.
 * `pin` fields that are present must match; a current archive may pass only `{}`.
 */
export async function installHostedSdk(path,pin,root){
 const zipSha256=sha256(readFileSync(path));
 if(pin.zipSha256)assert.equal(zipSha256,pin.zipSha256,`Expected exact hosted run ${pin.runId} artifact`);
 const entries=execFileSync("unzip",["-Z","-1",path],{...tools,encoding:"utf8"}).trim().split("\n");
 const manifests=entries.filter(entry=>/^run-[^/]+\/result\.json$/u.test(entry));
 assert.equal(manifests.length,1);
 const [manifestPath]=manifests;
 const raw=unzip(path,manifestPath);
 const manifest=JSON.parse(raw);
 if(pin.commit)assert.equal(manifest.source.commit,pin.commit);
 assert.equal(manifest.source.dirty,false);
 assert.equal(manifest.profile,"editor-browser-matrix");
 assert.equal(manifest.status,"passed");
 if(pin.runId)assert.equal(String(manifest.hostedRun.runId),pin.runId);
 assert.equal(String(manifest.hostedRun.runAttempt),"1");
 const stage=manifest.stages.find(stage=>stage.id==="installed-editor-browser-matrix");
 assert.equal(stage.status,"passed");
 const packageDigests={};
 for(const name of packages){
  const filename=`breditor-${name}.tgz`;
  const entry=stage.artifacts.find(artifact=>artifact.path===`target/installed-editor-archives/${filename}`);
  assert.ok(entry,`Missing archived ${filename}`);
  const bytes=unzip(path,`${manifestPath.split("/")[0]}/${entry.retainedPath}`);
  assert.equal(bytes.length,entry.bytes);
  assert.equal(sha256(bytes),entry.sha256,`Hosted ${filename} changed`);
  packageDigests[filename]=entry.sha256;
  const destination=join(root,"node_modules","@breditor",name);
  mkdirSync(destination,{recursive:true});
  execFileSync("tar",["-xzf","-","-C",destination,"--strip-components=1"],{...tools,input:bytes});
 }
 const shared=join(root,"node_modules","@breditor","collaboration");
 const {exports}=JSON.parse(readFileSync(join(shared,"package.json")));
 const wasmBinary=readFileSync(resolve(shared,exports["./wasm-binary"]));
 const wasmSha256=sha256(wasmBinary);
 if(pin.wasmSha256)assert.equal(wasmSha256,pin.wasmSha256);
 const wasm=await import(pathToFileURL(resolve(shared,exports["./wasm"].import)));
 wasm.initSync({module:wasmBinary});
 const sdk=await import(pathToFileURL(resolve(shared,exports["."].import)));
 const profile=await import(pathToFileURL(join(shared,"dist","profile.js")));
 return {sdk,wasm,profile,evidence:{runId:String(manifest.hostedRun.runId),commit:manifest.source.commit,zipSha256,wasmSha256,
  source:manifest.source,manifestSha256:sha256(raw),packageDigests}};
}
