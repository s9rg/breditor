import assert from "node:assert/strict";
import {mkdirSync,mkdtempSync,rmSync,utimesSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname,join} from "node:path";
import test from "node:test";
import {cspRuntimes,ensureCspRuntimes,runtimeFresh} from "./ensure-csp-runtimes.mjs";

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
