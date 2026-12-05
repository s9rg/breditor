/** Compile the installed collaboration runtime with checkout-independent Cargo package IDs. */
import {execFileSync} from "node:child_process";
import {mkdtempSync,mkdirSync,realpathSync,rmSync} from "node:fs";
import {dirname,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {repository,runtimeNoticePlan} from "./build-runtime-notices.mjs";
import {candidateRuntimePaths} from "./candidate-runtime-paths.mjs";
import {assertSameStandaloneCargoGraph,stageStandaloneCargoWorkspace} from "./standalone-cargo-workspace.mjs";

const manifestPath="crates/breditor-collaboration/Cargo.toml";
const workspace={manifestPath,sources:[dirname(manifestPath)]};
export const collaborationCargoArgs=Object.freeze([
 "build","--manifest-path",manifestPath,"--locked","--no-default-features","--target","wasm32-unknown-unknown","--release","--offline",
]);

export function compileCollaborationWasm(environment=process.env){
 const notice=runtimeNoticePlan("shared",environment);
 const cargo=/[\\/]/u.test(notice.cargo)?resolve(repository,notice.cargo):notice.cargo;
 const target=resolve(repository,environment.CARGO_TARGET_DIR??"target/promoted-shared-wasm");
 const env={...environment,CARGO_TARGET_DIR:target};
 if(env.CARGO_HOME)env.CARGO_HOME=resolve(repository,env.CARGO_HOME);
 const metadata=cwd=>JSON.parse(execFileSync(cargo,notice.args,{cwd,env,encoding:"utf8",maxBuffer:16*1024*1024}));
 const original=metadata(repository);
 const parent=join(repository,"target");
 mkdirSync(parent,{recursive:true});
 const staging=mkdtempSync(join(parent,"shared-wasm-source-"));
 try{
  stageStandaloneCargoWorkspace(repository,staging,original,workspace);
  assertSameStandaloneCargoGraph(original,repository,metadata(staging),staging);
  const paths=candidateRuntimePaths(staging,target,env);
  execFileSync(cargo,collaborationCargoArgs,{cwd:staging,env:{...env,...paths.environment},stdio:"inherit"});
 }finally{rmSync(staging,{recursive:true,force:true});}
}

if(process.argv[1]&&realpathSync(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv.length===2)compileCollaborationWasm();
 else{console.error("Usage: node scripts/compile-collaboration-wasm.mjs");process.exitCode=2;}
}
