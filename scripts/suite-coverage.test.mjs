// Every Playwright spec file must be reachable from a PR or nightly CI command (scripts/check-suite-coverage.mjs).
import assert from "node:assert/strict";
import test from "node:test";
import {
  checkAllowlist, directorySelection, manualSuiteAllowlist, npmScriptReferences, pathReferences, suiteCoverage,
  uncovered, walk,
} from "./check-suite-coverage.mjs";

test("every Playwright spec runs in PR or nightly CI, or is allowlisted with a manual-hardware reason", async () => {
  const {specs, coverage} = await suiteCoverage();
  assert.ok(specs.length > 250, `found only ${specs.length} Playwright specs`);
  assert.deepEqual(checkAllowlist(coverage), []);
  assert.deepEqual(uncovered(coverage), [], "Run these specs from a PR job or the nightly browser suites workflow");
  for (const {spec, reason} of manualSuiteAllowlist) assert.ok(spec && reason, "allowlist entries name a spec and a reason");
});

test("npm script references keep spec-file filters", () => {
  assert.deepEqual(npmScriptReferences("npm run test:demo:lists -- tests/lists/demo.spec.ts"),
    [{name: "test:demo:lists", filters: ["tests/lists/demo.spec.ts"]}]);
  assert.deepEqual(npmScriptReferences("npm run build && npm run test:demo:headings"),
    [{name: "build", filters: []}, {name: "test:demo:headings", filters: []}]);
  assert.deepEqual(npmScriptReferences(`spawn(npm, ["run", "typecheck:csp"])`), [{name: "typecheck:csp", filters: []}]);
});

test("path references resolve from the repository root and relative to the referring file", () => {
  const tracked = new Set(["scripts/a.mjs", "scripts/lib/b.mjs", "playwright.base.config.ts", "experiments/x/c.mjs"]);
  assert.deepEqual(pathReferences(`import b from "./lib/b.mjs"; run("experiments/x/c.mjs"); "scripts/missing.mjs"`, "scripts/a.mjs", tracked).sort(),
    ["experiments/x/c.mjs", "scripts/lib/b.mjs"]);
  assert.deepEqual(pathReferences(`import base from "./playwright.base.config";`, "playwright.one.config.ts", tracked),
    ["playwright.base.config.ts"]);
});

test("configs select directory-wide patterns; named and computed selections count only as names", () => {
  const files = {
    "playwright.base.config.ts": `export default defineConfig({ testDir: "./tests/browser", testIgnore: ["**/diagnostics/**"] });`,
    "playwright.one.config.ts": `import base from "./playwright.base.config";\nexport default defineConfig({ ...base, testMatch: "**/diagnostics/one.spec.ts" });`,
    "experiments/e/playwright.config.mjs": `export default defineConfig({testDir:".",testMatch:specs});`,
  };
  const specs = ["tests/browser/a.spec.ts", "tests/browser/diagnostics/one.spec.ts", "experiments/e/x.spec.mjs", "tests/lists/b.spec.ts"];
  const read = file => files[file];
  const tracked = new Set(Object.keys(files));
  assert.deepEqual(directorySelection("playwright.base.config.ts", specs, read, tracked).specs, ["tests/browser/a.spec.ts"]);
  assert.deepEqual(directorySelection("playwright.one.config.ts", specs, read, tracked).specs, []);
  assert.deepEqual(directorySelection("experiments/e/playwright.config.mjs", specs, read, tracked).specs, []);
});

test("a config reached through spec-file filters does not cover its whole directory", () => {
  const tracked = new Set(["playwright.lists.config.ts"]);
  const packageScripts = {"test:demo:lists": "playwright test --config playwright.lists.config.ts"};
  const filtered = walk([{source: "job", text: "npm run test:demo:lists -- tests/lists/demo.spec.ts"}], {tracked, packageScripts});
  assert.deepEqual(filtered.configs, []);
  assert.deepEqual(filtered.filteredConfigs, ["playwright.lists.config.ts"]);
  const whole = walk([{source: "job", text: "npm run test:demo:lists"}], {tracked, packageScripts});
  assert.deepEqual(whole.configs, ["playwright.lists.config.ts"]);
});

test("a stale or unexplained allowlist entry fails", () => {
  const coverage = new Map([["a.spec.ts", new Set(["job"])], ["b.spec.ts", new Set()]]);
  assert.equal(checkAllowlist(coverage, [{spec: "a.spec.ts", reason: "needs a physical phone keyboard"}]).length, 1);
  assert.equal(checkAllowlist(coverage, [{spec: "c.spec.ts", reason: "needs a physical phone keyboard"}]).length, 1);
  assert.equal(checkAllowlist(coverage, [{spec: "b.spec.ts", reason: "short"}]).length, 1);
  assert.deepEqual(checkAllowlist(coverage, [{spec: "b.spec.ts", reason: "needs a physical phone keyboard"}]), []);
  assert.deepEqual(uncovered(coverage, [{spec: "b.spec.ts", reason: "needs a physical phone keyboard"}]), []);
});
