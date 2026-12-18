#!/usr/bin/env node
/**
 * PR-time half of the installed source-boundary check (scripts/check-editor-package.mjs, nightly).
 * For every frozen route of @breditor/browser and @breditor/editor, the names TypeScript sees as
 * values (`keyof typeof import(route)`) must equal the names the built ESM entry exports at
 * runtime, and the strict lifecycle type fixture must compile. A `.d.ts` that declares a value the
 * JavaScript never exports (#806) fails here instead of after merge.
 *
 * It reads the workspace builds through the npm workspace links instead of packed archives, so it
 * needs the packages built first, as `npm run check:api` (which runs --build) leaves them. Packing,
 * offline installation, hidden-path refusals and license files stay in the nightly check.
 */
import assert from "node:assert/strict";
import {copyFileSync, mkdirSync, readFileSync, rmSync} from "node:fs";
import {dirname, resolve} from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixtures = resolve(root, "scripts/fixtures/editor-consumer");
// Inside the repository, so `@breditor/*` resolves through the root node_modules workspace links.
const work = resolve(root, "target/source-boundary-workspace");
rmSync(work, {recursive: true, force: true});
mkdirSync(work, {recursive: true});
for (const file of ["source-boundary.mjs", "source-boundary-types.mts"]) copyFileSync(resolve(fixtures, file), resolve(work, file));
const {verifyRuntimeValueTypes} = await import(pathToFileURL(resolve(work, "source-boundary.mjs")).href);

const inventory = JSON.parse(readFileSync(resolve(fixtures, "source-boundary.json"), "utf8"));
const observed = {};
for (const [name, routes] of Object.entries(inventory)) {
  const {exports} = JSON.parse(readFileSync(resolve(root, "node_modules", name, "package.json"), "utf8"));
  // Same routes as the installed check, so a new route cannot skip this comparison.
  assert.deepEqual(Object.keys(routes), Object.keys(exports).sort(), `${name} routes differ from source-boundary.json`);
  observed[name] = {};
  for (const route of Object.keys(routes)) {
    const specifier = route === "." ? name : `${name}${route.slice(1)}`;
    observed[name][route] = {values: Object.keys(await import(specifier)).sort()};
  }
}
const compiler = resolve(root, "node_modules/typescript/bin/tsc");
const routes = verifyRuntimeValueTypes(observed, compiler, ["source-boundary-types.mts"]);
console.log(JSON.stringify({packages: Object.keys(observed).length, routes, runtimeTypeNamesMatch: true, strictLifecycleTypes: true}));
