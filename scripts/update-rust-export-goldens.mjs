#!/usr/bin/env node
// Regenerate (default) or check (`--check`) the differential goldens of the native Rust HTML/Markdown
// exporters: crates/breditor-core/tests/fixtures/rich_export_goldens.json. The TypeScript exporters in
// @breditor/interchange produce the expected outputs (packages/breditor-interchange/tests/
// rust_export_goldens.test.ts); `cargo test -p breditor-core --features experimental-rich-content
// --test rich_export_goldens` then asserts byte equality. See docs/RICH_INTERCHANGE.md.
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const check = process.argv.includes("--check");
const unknown = process.argv.slice(2).filter(arg => arg !== "--check");
if (unknown.length) {
  console.error(`usage: node scripts/update-rust-export-goldens.mjs [--check]`);
  process.exit(2);
}
const cwd = fileURLToPath(new URL("../packages/breditor-interchange/", import.meta.url));
const result = spawnSync("npx", ["vitest", "run", "--config", "vitest.config.ts", "tests/rust_export_goldens.test.ts"], {
  cwd,
  stdio: "inherit",
  env: {...process.env, BREDITOR_RUST_EXPORT_GOLDENS: check ? "check" : "update"},
});
process.exit(result.status ?? 1);
