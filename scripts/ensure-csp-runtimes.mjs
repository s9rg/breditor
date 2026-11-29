/**
 * Make sure the rich and shared Wasm runtimes the strict-CSP gate bundles are present and fresh.
 * A full candidate run already builds both in its paired-local-runtime and paired-shared-runtime
 * stages; reuse those bytes when every output is newer than every tracked Rust input, and only
 * rebuild (through the same canonical build scripts) when one is missing or stale.
 */
import {execFileSync} from "node:child_process";
import {existsSync,realpathSync,statSync} from "node:fs";
import {dirname,resolve} from "node:path";
import {fileURLToPath} from "node:url";

const repository=resolve(dirname(fileURLToPath(import.meta.url)),"..");

/** Outputs and the tracked inputs whose change makes them stale, per runtime build script. */
export const cspRuntimes=Object.freeze([
 Object.freeze({script:"scripts/build-rich-runtime.mjs",outputs:Object.freeze(["packages/breditor-experimental-rich-content/dist/breditor_wasm.js","packages/breditor-experimental-rich-content/dist/breditor_wasm_bg.wasm"]),inputs:Object.freeze(["Cargo.lock","Cargo.toml","crates/breditor-core","crates/breditor-wasm"])}),
 Object.freeze({script:"scripts/build-collaboration-runtime.mjs",outputs:Object.freeze(["packages/breditor-collaboration/dist/runtime/breditor_shared.js","packages/breditor-collaboration/dist/runtime/breditor_shared_bg.wasm"]),inputs:Object.freeze(["crates/breditor-collaboration","crates/breditor-core"])}),
]);

const trackedFiles=(root,paths)=>execFileSync("git",["ls-files","-z","--",...paths],{cwd:root,encoding:"utf8"}).split("\0").filter(Boolean);

/** True when every output exists and is at least as new as every tracked input. */
export function runtimeFresh(runtime,root=repository,stat=statSync,list=trackedFiles){
 if(!runtime.outputs.every(path=>existsSync(resolve(root,path))))return false;
 const built=Math.min(...runtime.outputs.map(path=>stat(resolve(root,path)).mtimeMs));
 return list(root,runtime.inputs).every(path=>!existsSync(resolve(root,path))||stat(resolve(root,path)).mtimeMs<=built);
}

export function ensureCspRuntimes({root=repository,fresh=runtimeFresh,run=(script)=>execFileSync(process.execPath,[script],{cwd:root,stdio:"inherit",shell:false}),log=console.log}={}){
 const rebuilt=[];
 for(const runtime of cspRuntimes){
  if(fresh(runtime,root)){log(`ensure-csp-runtimes: reusing ${runtime.script} outputs`);continue;}
  run(runtime.script);rebuilt.push(runtime.script);
 }
 return rebuilt;
}

if(process.argv[1]&&realpathSync(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv.length>2){console.error("Usage: node scripts/ensure-csp-runtimes.mjs");process.exitCode=2;}
 else ensureCspRuntimes();
}
