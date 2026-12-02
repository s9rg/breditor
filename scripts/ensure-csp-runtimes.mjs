/**
 * Make sure the rich and shared Wasm runtimes the strict-CSP gate bundles are present and fresh.
 * A full candidate run already builds both in its paired-local-runtime and paired-shared-runtime
 * stages; reuse those bytes when every output is newer than every input (see cspRuntimes), and only
 * rebuild (through the same canonical build scripts) when one is missing or stale.
 */
import {execFileSync} from "node:child_process";
import {existsSync,realpathSync,statSync} from "node:fs";
import {dirname,resolve} from "node:path";
import {fileURLToPath} from "node:url";

const repository=resolve(dirname(fileURLToPath(import.meta.url)),"..");

/**
 * Everything that can change a runtime's bytes: the Rust toolchain pin, the root workspace
 * manifest (breditor-core inherits its package and dependency settings even when the shared
 * crate builds as its own workspace), the lockfile, the crate sources, and the build script with
 * every local script it imports or runs as a step. The shared build's `--candidate-receipt`
 * modules (scripts/candidate-release/) only record evidence and never touch these outputs.
 */
const runtimeToolchain=Object.freeze(["rust-toolchain.toml","Cargo.toml"]);
const runtimeBuildSupport=Object.freeze(["scripts/build-runtime-notices.mjs","scripts/candidate-dependencies","scripts/candidate-runtime-paths.mjs","scripts/wasm-path-leaks.mjs"]);

/** Outputs and the inputs whose change makes them stale, per runtime build script. */
export const cspRuntimes=Object.freeze([
 Object.freeze({script:"scripts/build-rich-runtime.mjs",outputs:Object.freeze(["packages/breditor-experimental-rich-content/dist/breditor_wasm.js","packages/breditor-experimental-rich-content/dist/breditor_wasm_bg.wasm"]),inputs:Object.freeze([...runtimeToolchain,"Cargo.lock","crates/breditor-core","crates/breditor-wasm","scripts/build-rich-runtime.mjs",...runtimeBuildSupport])}),
 Object.freeze({script:"scripts/build-collaboration-runtime.mjs",outputs:Object.freeze(["packages/breditor-collaboration/dist/runtime/breditor_shared.js","packages/breditor-collaboration/dist/runtime/breditor_shared_bg.wasm"]),inputs:Object.freeze([...runtimeToolchain,"crates/breditor-collaboration","crates/breditor-core","scripts/build-collaboration-runtime.mjs","scripts/compile-collaboration-wasm.mjs","scripts/standalone-cargo-workspace.mjs","scripts/check-collaboration-runtime-surface.mjs",...runtimeBuildSupport])}),
]);

/**
 * Tracked files plus untracked files Git does not ignore, so a new `.rs` module that is not yet
 * added still counts. Ignored build outputs (target/, dist/) never count as inputs.
 */
export const inputFiles=(root,paths)=>execFileSync("git",["ls-files","-z","--cached","--others","--exclude-standard","--",...paths],{cwd:root,encoding:"utf8"}).split("\0").filter(Boolean);

/** True when every output exists and is at least as new as every input file. */
export function runtimeFresh(runtime,root=repository,stat=statSync,list=inputFiles){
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
