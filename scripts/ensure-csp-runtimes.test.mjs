import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdirSync,mkdtempSync,readFileSync,rmSync,utimesSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname,join,posix,resolve} from "node:path";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {collaborationRuntimeBuildPlan} from "./build-collaboration-runtime.mjs";
import {richRuntimeBuildPlan} from "./build-rich-runtime.mjs";
import {cspRuntimes,ensureCspRuntimes,inputFiles,runtimeFresh} from "./ensure-csp-runtimes.mjs";

const repository=resolve(dirname(fileURLToPath(import.meta.url)),"..");
const runtime=script=>cspRuntimes.find(entry=>entry.script===script);
const covered=(inputs,path)=>inputs.some(input=>path===input||path.startsWith(`${input}/`));

test("the strict-CSP gate reuses fresh paired runtimes and rebuilds only a missing or stale one",()=>{
 const calls=[];
 const rebuilt=ensureCspRuntimes({fresh:runtime=>runtime.script.includes("rich"),run:script=>calls.push(script),log:()=>{}});
 assert.deepEqual(calls,["scripts/build-collaboration-runtime.mjs"]);
 assert.deepEqual(rebuilt,calls);
 assert.deepEqual(ensureCspRuntimes({fresh:()=>true,run:()=>assert.fail("rebuilt a fresh runtime"),log:()=>{}}),[]);
});

test("freshness compares every output with every tracked input",t=>{
 const root=mkdtempSync(join(tmpdir(),"breditor-csp-runtimes-"));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const [runtime]=cspRuntimes,input="crates/breditor-core/src/lib.rs",list=()=>[input];
 const touch=(path,seconds)=>{mkdirSync(dirname(join(root,path)),{recursive:true});writeFileSync(join(root,path),"x");utimesSync(join(root,path),seconds,seconds);};
 touch(input,1000);
 assert.equal(runtimeFresh(runtime,root,undefined,list),false,"missing outputs are stale");
 for(const output of runtime.outputs)touch(output,2000);
 assert.equal(runtimeFresh(runtime,root,undefined,list),true);
 touch(input,3000);
 assert.equal(runtimeFresh(runtime,root,undefined,list),false,"a newer Rust input makes the runtime stale");
});

test("freshness inputs include the toolchain pin, the root manifest, the crate sources and the build script",()=>{
 const rich=runtime("scripts/build-rich-runtime.mjs"),shared=runtime("scripts/build-collaboration-runtime.mjs");
 for(const entry of [rich,shared]){
  for(const path of ["rust-toolchain.toml","Cargo.toml","crates/breditor-core",entry.script,"scripts/build-runtime-notices.mjs","scripts/candidate-runtime-paths.mjs","scripts/wasm-path-leaks.mjs","scripts/candidate-dependencies"])assert.ok(entry.inputs.includes(path),`${entry.script} omits ${path}`);
 }
 for(const path of ["Cargo.lock","crates/breditor-wasm"])assert.ok(rich.inputs.includes(path),`rich runtime omits ${path}`);
 // The shared crate is its own workspace with its own lockfile inside crates/breditor-collaboration.
 for(const path of ["crates/breditor-collaboration","scripts/check-collaboration-runtime-surface.mjs"])assert.ok(shared.inputs.includes(path),`shared runtime omits ${path}`);
});

// Receipt-only modules run solely under --candidate-receipt and never write runtime outputs.
const receiptOnly=path=>path.startsWith("scripts/candidate-release/");
/** Local modules a build script imports, followed transitively (static relative imports only). */
function localImports(script,seen=new Set()){
 if(seen.has(script)||receiptOnly(script))return seen;seen.add(script);
 for(const [,specifier]of readFileSync(resolve(repository,script),"utf8").matchAll(/\bfrom\s*"(\.{1,2}\/[^"]+)"/g))localImports(posix.normalize(posix.join(posix.dirname(script),specifier)),seen);
 return seen;
}

test("freshness inputs cover every local script a runtime build imports or runs",()=>{
 for(const [script,plan]of [["scripts/build-rich-runtime.mjs",richRuntimeBuildPlan({})],["scripts/build-collaboration-runtime.mjs",collaborationRuntimeBuildPlan({})]]){
  const steps=plan.steps.flatMap(step=>step.args).filter(arg=>/^scripts\/.+\.mjs$/.test(arg));
  assert.ok(steps.length>0,`${script} plan names no step scripts`);
  const required=new Set([...localImports(script),...steps.flatMap(step=>[...localImports(step)])]);
  for(const path of required)assert.ok(covered(runtime(script).inputs,path),`${script} freshness omits ${path}`);
 }
 // Data the notice step reads is part of the covered scripts/candidate-dependencies directory.
 assert.ok(covered(runtime("scripts/build-rich-runtime.mjs").inputs,"scripts/candidate-dependencies/upstream-notices.json"));
});

test("an untracked source file counts as an input and an ignored file does not",t=>{
 const root=mkdtempSync(join(tmpdir(),"breditor-csp-inputs-"));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const git=(...args)=>execFileSync("git",args,{cwd:root,encoding:"utf8"});
 const touch=(path,seconds)=>{mkdirSync(dirname(join(root,path)),{recursive:true});writeFileSync(join(root,path),"x");utimesSync(join(root,path),seconds,seconds);};
 const [rich]=cspRuntimes;
 git("init","-q");
 writeFileSync(join(root,".gitignore"),"crates/breditor-core/target/\n");
 for(const path of ["rust-toolchain.toml","Cargo.toml","Cargo.lock","crates/breditor-core/src/lib.rs","scripts/build-rich-runtime.mjs"])touch(path,1000);
 git("add","-A");
 touch("crates/breditor-core/src/added.rs",1000);touch("crates/breditor-core/target/ignored.rs",1000);
 const listed=inputFiles(root,rich.inputs);
 assert.ok(listed.includes("crates/breditor-core/src/added.rs"),"an untracked, unignored .rs file is an input");
 assert.ok(listed.includes("rust-toolchain.toml")&&listed.includes("Cargo.toml"));
 assert.ok(!listed.includes("crates/breditor-core/target/ignored.rs"),"ignored files are not inputs");
 for(const output of rich.outputs)touch(output,2000);
 assert.equal(runtimeFresh(rich,root),true);
 touch("crates/breditor-core/target/ignored.rs",3000);
 assert.equal(runtimeFresh(rich,root),true,"a newer ignored file keeps the runtime fresh");
 touch("crates/breditor-core/src/added.rs",3000);
 assert.equal(runtimeFresh(rich,root),false,"a newer untracked .rs file makes the runtime stale");
 touch("crates/breditor-core/src/added.rs",1000);touch("rust-toolchain.toml",3000);
 assert.equal(runtimeFresh(rich,root),false,"a newer toolchain pin makes the runtime stale");
 touch("rust-toolchain.toml",1000);touch("scripts/build-rich-runtime.mjs",3000);
 assert.equal(runtimeFresh(rich,root),false,"a newer build script makes the runtime stale");
});
