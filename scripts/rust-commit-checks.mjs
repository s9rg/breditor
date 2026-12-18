#!/usr/bin/env node
// Rust gate: fmt, clippy -D warnings and cargo test for each Cargo workspace.
// As the pre-commit hook it checks the workspaces the staged change touches; PR CI runs
// the same commands for one workspace with `--workspace <id>` (.github/workflows/pr-checks.yml).
// Skip tests only:   BREDITOR_HOOK_SKIP_TESTS=1 git commit ...
// Skip everything:   git commit --no-verify
import {execFileSync,spawnSync} from "node:child_process";
import {pathToFileURL} from "node:url";

// Each entry is an independent Cargo workspace with its own lockfile. Only the root uses
// `cargo fmt --all`: elsewhere it would also check the vendored loro path dependencies,
// which keep their upstream formatting (candidate qualification formats them the same way).
// Workspaces that compile loro test with --release, as candidate qualification does: debug
// loro made the collaboration suite take ~38 minutes in CI.
export const rustWorkspaces=[
  {id:"root",prefixes:["crates/breditor-core/","crates/breditor-wasm/","Cargo.toml","Cargo.lock","rust-toolchain.toml"],manifest:"Cargo.toml",fmtAll:true,
    clippy:["--workspace","--all-targets","--all-features"],test:["--workspace"]},
  // Most core and Wasm test files are gated on opt-in features (`#![cfg(feature = ...)]`) and
  // compile to zero tests above. The root job already lints with --all-features, so this one
  // only tests. scripts/rust-test-coverage.test.mjs fails if any test file runs nowhere.
  {id:"root-features",prefixes:["crates/breditor-core/","crates/breditor-wasm/","Cargo.toml","Cargo.lock","rust-toolchain.toml"],manifest:"Cargo.toml",testOnly:true,
    test:["--workspace","--all-features"]},
  {id:"collaboration",prefixes:["crates/breditor-collaboration/"],manifest:"crates/breditor-collaboration/Cargo.toml",
    clippy:["--all-targets"],test:["--release"]},
  {id:"research-collaboration",prefixes:["experiments/collaboration/","crates/breditor-collaboration/tests/"],manifest:"experiments/collaboration/Cargo.toml",
    clippy:["--all-targets"],test:["--release"]},
  // The ~20 minute capacity soak stays in candidate qualification.
  {id:"relay",prefixes:["experiments/relay/","crates/breditor-collaboration/"],manifest:"experiments/relay/Cargo.toml",
    clippy:["--features","server","--all-targets"],test:["--features","server","--release"],testArgs:["--skip","capacity::"]},
];

export function touchedWorkspaces(files){
  const rustish=file=>file.endsWith(".rs")||/(^|\/)Cargo\.(toml|lock)$/.test(file)||file==="rust-toolchain.toml";
  const relevant=files.filter(rustish);
  return rustWorkspaces.filter(workspace=>relevant.some(file=>workspace.prefixes.some(prefix=>file===prefix||file.startsWith(prefix))));
}

export function commandsFor(workspace,{skipTests=false}={}){
  const manifest=["--manifest-path",workspace.manifest];
  const commands=workspace.testOnly?[]:[
    ["cargo",["fmt",...manifest,...(workspace.fmtAll?["--all"]:[]),"--","--check"]],
    ["cargo",["clippy",...manifest,"--locked",...workspace.clippy,"--","-D","warnings"]],
  ];
  if(!skipTests)commands.push(["cargo",["test",...manifest,"--locked",...workspace.test,...(workspace.testArgs?["--",...workspace.testArgs]:[])]]);
  return commands;
}

export function selectWorkspaces(argv,stagedFiles){
  const index=argv.indexOf("--workspace");
  if(index===-1)return touchedWorkspaces(stagedFiles());
  const id=argv[index+1];
  const workspace=rustWorkspaces.find(candidate=>candidate.id===id);
  if(!workspace)throw new Error(`unknown Rust workspace ${JSON.stringify(id)}; expected one of ${rustWorkspaces.map(w=>w.id).join(", ")}`);
  return [workspace];
}

function main(){
  const staged=()=>execFileSync("git",["diff","--cached","--name-only","--diff-filter=ACMR"],{encoding:"utf8"}).split("\n").filter(Boolean);
  const workspaces=selectWorkspaces(process.argv.slice(2),staged);
  if(!workspaces.length)return 0;
  const skipTests=process.env.BREDITOR_HOOK_SKIP_TESTS==="1";
  for(const workspace of workspaces){
    for(const [command,args] of commandsFor(workspace,{skipTests})){
      console.error(`rust-commit-checks [${workspace.id}]: ${command} ${args.join(" ")}`);
      const result=spawnSync(command,args,{stdio:"inherit"});
      if(result.status!==0){
        console.error(`rust-commit-checks: failed in ${workspace.id}. Fix it, or bypass with git commit --no-verify.`);
        return result.status??1;
      }
    }
  }
  return 0;
}

if(import.meta.url===pathToFileURL(process.argv[1]).href)process.exitCode=main();
