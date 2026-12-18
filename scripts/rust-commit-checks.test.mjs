import assert from "node:assert/strict";
import test from "node:test";
import {commandsFor,rustWorkspaces,selectWorkspaces,touchedWorkspaces} from "./rust-commit-checks.mjs";

const ids=files=>touchedWorkspaces(files).map(workspace=>workspace.id);

test("non-Rust changes run nothing",()=>{
  assert.deepEqual(ids(["packages/breditor-editor/src/index.ts","docs/a.md","crates/breditor-core/README.md"]),[]);
});

test("each Rust area selects its own workspaces",()=>{
  // Root changes also run the feature-gated core and Wasm tests.
  assert.deepEqual(ids(["crates/breditor-core/src/lib.rs"]),["root","root-features"]);
  assert.deepEqual(ids(["crates/breditor-wasm/tests/rich_editor.rs"]),["root","root-features"]);
  assert.deepEqual(ids(["Cargo.lock"]),["root","root-features"]);
  assert.deepEqual(ids(["experiments/relay/src/main.rs"]),["relay"]);
  // The relay and the research shims compile the collaboration crate's sources.
  assert.deepEqual(ids(["crates/breditor-collaboration/src/lib.rs"]),["collaboration","relay"]);
  assert.deepEqual(ids(["crates/breditor-collaboration/tests/a.rs"]),["collaboration","research-collaboration","relay"]);
});

test("commands gate fmt, clippy with denied warnings and tests",()=>{
  const [root]=touchedWorkspaces(["crates/breditor-core/src/lib.rs"]);
  const commands=commandsFor(root).map(([,args])=>args.join(" "));
  assert.match(commands[0],/^fmt --manifest-path Cargo.toml --all -- --check$/);
  assert.match(commands[1],/^clippy .*--locked .*-- -D warnings$/);
  assert.match(commands[2],/^test --manifest-path Cargo.toml --locked --workspace$/);
  assert.equal(commandsFor(root,{skipTests:true}).length,2);
  // The feature job only tests: the root job already lints with --all-features.
  const features=rustWorkspaces.find(w=>w.id==="root-features");
  assert.deepEqual(commandsFor(features).map(([,args])=>args.join(" ")),["test --manifest-path Cargo.toml --locked --workspace --all-features"]);
  assert.deepEqual(commandsFor(features,{skipTests:true}),[]);
  const [relay]=touchedWorkspaces(["experiments/relay/src/main.rs"]);
  // --all would reach the vendored loro crates through the collaboration path dependency.
  assert.equal(commandsFor(relay)[0][1].join(" "),"fmt --manifest-path experiments/relay/Cargo.toml -- --check");
  assert.match(commandsFor(relay)[2][1].join(" "),/--release -- --skip capacity::$/);
  for(const id of ["collaboration","research-collaboration","relay"]){
    const workspace=rustWorkspaces.find(w=>w.id===id);
    assert.ok(commandsFor(workspace)[2][1].includes("--release"),`${id} tests loro optimized`);
  }
});

test("CI selects one workspace by id and ignores staged files",()=>{
  const neverStaged=()=>{throw new Error("staged files must not be read");};
  for(const {id} of rustWorkspaces)assert.deepEqual(selectWorkspaces(["--workspace",id],neverStaged).map(w=>w.id),[id]);
  assert.throws(()=>selectWorkspaces(["--workspace","nope"],neverStaged),/unknown Rust workspace "nope"/);
  assert.deepEqual(selectWorkspaces([],()=>["experiments/relay/src/main.rs"]).map(w=>w.id),["relay"]);
});
