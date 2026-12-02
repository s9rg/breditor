import { readFile, realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assertNoArtifactHostPathLeaks } from "./candidate-runtime-paths.mjs";

/**
 * Rejects exact build-root prefixes supplied by the caller and common user-home
 * path patterns in one generated Wasm module. Stable remapped paths such as
 * `cargo/registry/...` and compiler-owned `/rustc/<toolchain-hash>/...` remain
 * useful panic locations and are intentionally permitted.
 */
export function assertNoWasmHostPathLeaks(wasmBytes, forbiddenPrefixes = []) {
  assertNoArtifactHostPathLeaks(wasmBytes, forbiddenPrefixes, "Wasm");
}

async function main() {
  const [wasmPath, ...forbiddenPrefixes] = process.argv.slice(2);
  if (wasmPath === undefined) {
    throw new Error(
      "usage: wasm-path-leaks.mjs <wasm-path> [forbidden-prefix ...]",
    );
  }
  const wasmBytes = await readFile(resolve(wasmPath));
  assertNoWasmHostPathLeaks(wasmBytes, forbiddenPrefixes);
  console.log(
    "wasm-path-leaks: generated Wasm contains no forbidden build-root prefixes or common user-home paths.",
  );
}

const invokedPath = process.argv[1];
if (
  invokedPath !== undefined &&
  (await realpath(resolve(invokedPath))) ===
    (await realpath(fileURLToPath(import.meta.url)))
) {
  await main();
}
