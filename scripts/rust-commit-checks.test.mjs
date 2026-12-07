import assert from "node:assert/strict";
import test from "node:test";
import {commandsFor,touchedWorkspaces} from "./rust-commit-checks.mjs";

const ids=files=>touchedWorkspaces(files).map(workspace=>workspace.id);

test("non-Rust changes run nothing",()=>{
  assert.deepEqual(ids(["packages/breditor-editor/src/index.ts","docs/a.md","crates/breditor-core/README.md"]),[]);
});

test("each Rust area selects its own workspaces",()=>{
  assert.deepEqual(ids(["crates/breditor-core/src/lib.rs"]),["root"]);
  assert.deepEqual(ids(["Cargo.lock"]),["root"]);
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
  const [relay]=touchedWorkspaces(["experiments/relay/src/main.rs"]);
  assert.match(commandsFor(relay)[2][1].join(" "),/-- --skip capacity::$/);
});
