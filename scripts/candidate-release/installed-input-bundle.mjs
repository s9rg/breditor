/** Retain the production resources actually served during installed input qualification. */
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {fileEvidence} from "./evidence.mjs";

export const installedInputBundle="target/installed-input-bundle.json";
const format="breditor/installed-input-browser-bundle";
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const digest=/^[a-f0-9]{64}$/u;
const browserAsset=/^\/assets\/[A-Za-z0-9][A-Za-z0-9._-]*\.(?:html|js|css|wasm)$/u;
const bundleLimit=20*1024*1024;

function observedResources(workloads) {
 const paths=new Map();
 for(const report of Object.values(workloads).flat()){
  for(const {path,sha256} of report.served){
   assert.ok(path==="/"||browserAsset.test(path),`Unexpected input benchmark resource: ${path}`);
   assert.match(sha256,digest);
   assert.ok(!paths.has(path)||paths.get(path)===sha256,`Input benchmark observed different bytes for ${path}`);
   paths.set(path,sha256);
  }
 }
 assert.ok(paths.has("/")&&paths.size<=256,"Missing input page or oversized resource inventory");
 return [...paths.keys()].sort().map(path=>({path,sha256:paths.get(path)}));
}

const filePath=path=>path==="/"?"index.html":path.slice(1);

export function captureInstalledInputBundle(consumer,workloads) {
 const directory=resolve(consumer,"dist");
 let total=0;
 const assets=observedResources(workloads).map(({path,sha256})=>{
  const file=filePath(path),evidence=fileEvidence(directory,file);
  total+=evidence.bytes;
  assert.ok(total<=bundleLimit,"Installed input resources exceed the replay budget");
  const bytes=readFileSync(resolve(directory,file));
  assert.ok(bytes.length>0&&bytes.length===evidence.bytes&&hash(bytes)===sha256&&sha256===evidence.sha256,
   `Installed input resource changed for ${path}`);
  return {path,sha256,payload:bytes.toString("base64")};
 });
 return {format,formatVersion:1,assets};
}

export function readInstalledInputBundle(bundle,workloads) {
 assert.equal(bundle.format,format);
 assert.equal(bundle.formatVersion,1);
 assert.ok(Array.isArray(bundle.assets)&&bundle.assets.length<=256,"Invalid installed input bundle inventory");
 assert.deepEqual(bundle.assets.map(({path,sha256})=>({path,sha256})),observedResources(workloads),
  "Retained input bundle differs from the browser resource inventory");
 let total=0;
 return bundle.assets.map(({path,sha256,payload})=>{
  assert.ok(typeof payload==="string"&&payload.length<=4*Math.ceil((bundleLimit-total)/3),
   "Installed input resource exceeds the replay budget");
  const bytes=Buffer.from(payload,"base64");
  total+=bytes.length;
  assert.ok(total<=bundleLimit&&bytes.length>0&&bytes.toString("base64")===payload&&hash(bytes)===sha256,
   `Retained input resource bytes differ for ${path}`);
  return {path,file:filePath(path),sha256,bytes};
 });
}
