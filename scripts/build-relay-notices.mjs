/** Build the server binary and account for the matching locked native Cargo graph. */
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from "node:fs";
import {homedir} from "node:os";
import {join,relative,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {pinnedRustNotices,renderRuntimeNotices,repository,runtimeNoticeFiles,vendoredCollaborationPaths} from "./build-runtime-notices.mjs";
import {candidateDependencyInventory} from "./candidate-dependencies/inventory.mjs";
import {assertNoArtifactHostPathLeaks,candidateRuntimePaths} from "./candidate-runtime-paths.mjs";
import {assertSameStandaloneCargoGraph,stageStandaloneCargoWorkspace} from "./standalone-cargo-workspace.mjs";

const packageName="breditor-collab-relay";
export const relayManifestPath="experiments/relay/Cargo.toml";
const relayWorkspace={manifestPath:relayManifestPath,sources:["crates/breditor-collaboration","experiments/collaboration","experiments/relay"]};
/** Every in-tree crate of the selected relay graph; scripts/candidate-dependencies.test.mjs checks the manifests. */
export function relayFirstPartyPaths(root=repository){
 return {
  [packageName]:resolve(root,"experiments/relay"),
  "breditor-relay-worker-allocator":resolve(root,"experiments/relay/worker-allocator"),
  "breditor-relay-worker-sandbox":resolve(root,"experiments/relay/worker-sandbox"),
  "breditor-collab-feasibility":resolve(root,"experiments/collaboration"),
  "breditor-core":resolve(root,"crates/breditor-core"),
 };
}
export const relayNoticePaths=runtimeNoticeFiles.map(name=>`target/relay-native-notices/${name}`);
const sha256=bytes=>createHash("sha256").update(bytes).digest("hex");

export function selectRelayExecutable(messages,packageId){
 const binaries=messages.filter(message=>message.reason==="compiler-artifact"&&
  message.package_id===packageId&&message.target?.name===packageName&&
  message.target.kind.includes("bin")&&message.profile?.test===false&&typeof message.executable==="string");
 assert.equal(binaries.length,1,"Expected one executable from the selected relay build");
 return binaries[0].executable;
}

/** Record the operating-system link boundary from the binary's ELF tables. */
export function linuxRelayLinkage(output){
 const interpreter=output.match(/\[Requesting program interpreter: ([^\]\r\n]+)\]/)?.[1]??null;
 const libraries=[...output.matchAll(/\(NEEDED\)\s+Shared library: \[([^\]\r\n]+)\]/g)].map(match=>match[1]).sort();
 const searchPaths=[...output.matchAll(/\((?:RPATH|RUNPATH)\)\s+Library (?:rpath|runpath): \[([^\]\r\n]*)\]/g)].map(match=>match[1]);
 assert.ok(interpreter||output.includes("There is no dynamic section"),"Missing ELF linkage evidence");
 return {format:"elf",interpreter,libraries,searchPaths};
}

export function buildRelayNotices(environment=process.env){
 const tool=(name,override)=>{
  const local=join(homedir(),".cargo/bin",name);
  return override??(existsSync(local)?local:name);
 };
 const cargo=tool("cargo",environment.BREDITOR_CARGO);
 const rustc=tool("rustc",environment.BREDITOR_RUSTC??environment.RUSTC);
 const target=resolve(repository,environment.CARGO_TARGET_DIR||"target/owned-history-relay-native");
 const cargoHome=environment.CARGO_HOME?{CARGO_HOME:resolve(repository,environment.CARGO_HOME)}:{};
 const run=(command,args,buildEnvironment,cwd=repository)=>execFileSync(command,args,{
  cwd,
  env:{...environment,...cargoHome,RUSTC:rustc,CARGO_TARGET_DIR:target,...buildEnvironment},
  encoding:"utf8",maxBuffer:16*1024*1024,
 });
 const host=run(rustc,["--version","--verbose"]).match(/^host: ([a-zA-Z0-9_-]+)$/m)?.[1];
 assert.ok(host,"Rust did not report a host target");
 const {copyright,rust}=pinnedRustNotices(rustc,run);
 const selected=["--manifest-path",relayManifestPath,"--features","server","--locked","--offline"];
 const metadata=JSON.parse(run(cargo,["metadata","--format-version","1","--filter-platform",host,...selected]));
 const upstream=JSON.parse(readFileSync(resolve(repository,"scripts/candidate-dependencies/upstream-notices.json"),"utf8"));
 assert.equal(upstream.format,"breditor/pinned-upstream-notices");
 assert.equal(upstream.formatVersion,1);
 const cargoLock=readFileSync(resolve(repository,"experiments/relay/Cargo.lock"),"utf8");
 const result=candidateDependencyInventory(metadata,packageName,{
  cargoLock,
  firstPartyPaths:relayFirstPartyPaths(),
  vendoredPaths:vendoredCollaborationPaths,
  upstreamNotices:upstream.entries,
 });
 const buildRoot=resolve(repository,"target");
 mkdirSync(buildRoot,{recursive:true});
 const staging=mkdtempSync(join(buildRoot,"relay-release-source-"));
 try{
  const workspaceManifests=stageStandaloneCargoWorkspace(repository,staging,metadata,relayWorkspace).map(path=>({
   path,sha256:sha256(readFileSync(join(staging,path))),
  }));
  const stagedMetadata=JSON.parse(run(cargo,["metadata","--format-version","1","--filter-platform",host,...selected],{},staging));
  assertSameStandaloneCargoGraph(metadata,repository,stagedMetadata,staging);
  const paths=candidateRuntimePaths(staging,target,{...environment,...cargoHome});
  const build=["build","--release","--target",host,"--bin",packageName,"--message-format=json",...selected];
  const buildEnvironment={...paths.environment,CARGO_INCREMENTAL:"0"};
  let linker;
  if(host.endsWith("-apple-darwin")){
   // The Rust toolchain's linker derives the Mach-O UUID from the linked content.
   const sysroot=run(rustc,["--print","sysroot"]).trim();
   const ld=join(sysroot,"lib","rustlib",host,"bin","gcc-ld","ld64.lld");
   const deploymentTarget=run(rustc,["--print","deployment-target","--target",host])
    .trim().match(/^MACOSX_DEPLOYMENT_TARGET=(\d+(?:\.\d+){1,2})$/)?.[1];
   assert.ok(deploymentTarget,"Rust did not report a macOS deployment target");
   buildEnvironment.MACOSX_DEPLOYMENT_TARGET=deploymentTarget;
   buildEnvironment.DYLD_LIBRARY_PATH=join(sysroot,"lib");
   const version=run(ld,["--version"],buildEnvironment).trim();
   assert.match(version,/^LLD \d/,"The pinned macOS relay linker did not report its version");
   linker={name:"rust-lld",version,deploymentTarget};
   build[0]="rustc";
   build.push("--","-C",`linker=${ld}`,"-C","linker-flavor=ld");
  }
  const messages=run(cargo,build,buildEnvironment,staging)
   .trim().split("\n").map(line=>JSON.parse(line));
  const built=selectRelayExecutable(messages,stagedMetadata.resolve.root);
  const executable=readFileSync(built);
  assertNoArtifactHostPathLeaks(executable,[...paths.forbiddenPrefixes,repository],"native relay executable");
  const nativeLinkage=host.includes("-linux-")?linuxRelayLinkage(execFileSync("readelf",["-lW","-dW",built],{
   cwd:repository,env:{...environment,LC_ALL:"C"},encoding:"utf8",maxBuffer:1024*1024,
  })):undefined;
  const text=renderRuntimeNotices(result);
  const manifest={
   ...result.inventory,
   nativeBuild:{target:host,profile:"release",features:["server"],executableSha256:sha256(executable),workspaceManifests,...(linker?{linker}:{})},
   ...(nativeLinkage?{nativeLinkage}:{}),
   noticeBundleSha256:sha256(text),
   cargoLockSha256:sha256(cargoLock),
   rust,
  };
  mkdirSync(resolve(repository,"target/relay-native-notices"),{recursive:true});
  const outputs=[JSON.stringify(manifest,null,2)+"\n",text,copyright];
  for(const [index,path] of relayNoticePaths.entries())writeFileSync(resolve(repository,path),outputs[index]);
  return {binary:relative(repository,built),nativeBuild:manifest.nativeBuild,packages:manifest.packages.length,
   missingNoticeTexts:manifest.gaps,inventorySha256:manifest.sha256,licenseReview:manifest.licenseReview};
 }finally{rmSync(staging,{recursive:true,force:true});}
}

if(process.argv[1]&&realpathSync(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv.length!==2){
  console.error("Usage: node scripts/build-relay-notices.mjs");
  process.exitCode=2;
 }else console.log(JSON.stringify(buildRelayNotices(),null,2));
}
