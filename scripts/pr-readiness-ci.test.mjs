import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {rustWorkspaces} from "./rust-commit-checks.mjs";

const load = file => JSON.parse(readFileSync(new URL(`../.github/workflows/${file}`, import.meta.url), "utf8"));

test("the fast PR check uses the proposed merge with read-only permissions", () => {
 const workflow = load("pr-readiness.yml");
 assert.deepEqual(workflow.on, {pull_request: {branches: ["main"]}});
 assert.deepEqual(workflow.permissions, {contents: "read"});
 assert.deepEqual(Object.keys(workflow.jobs), ["readiness-contracts"]);
 const job = workflow.jobs["readiness-contracts"];
 assert.equal(job["runs-on"], "ubuntu-24.04");
 assert.equal(job["timeout-minutes"], 10);
 const [checkout, node, contracts] = job.steps;
 const candidateSteps = load("candidate-qualification.yml").jobs.qualify.steps;
 const candidateCheckout = candidateSteps.find(step => step.id === "checkout");
 const candidateNode = candidateSteps.find(step => step.id === "node");
 assert.equal(checkout.uses, candidateCheckout.uses);
 assert.deepEqual(checkout.with, {"persist-credentials": false, "fetch-depth": 1});
 assert.equal(node.uses, candidateNode.uses);
 // The candidate jobs add an npm cache; the readiness check needs none.
 assert.deepEqual(node.with, {"node-version": candidateNode.with["node-version"], "package-manager-cache": false});
 assert.equal(job.steps.length, 3);
 assert.equal(contracts.run, "node --test scripts/check-v1-readiness.test.mjs scripts/candidate-ci.test.mjs scripts/verify-candidate.test.mjs scripts/activation-qualification.test.mjs scripts/pr-readiness-ci.test.mjs scripts/rust-commit-checks.test.mjs scripts/rust-test-coverage.test.mjs scripts/collaboration-promotion.test.mjs scripts/editor-browser-fixture.test.mjs scripts/candidate-plan-snapshot.test.mjs scripts/candidate-tiers.test.mjs scripts/target-storage-rehearsal.test.mjs scripts/storage-restore-rehearsal.test.mjs scripts/relay-deploy-examples.test.mjs scripts/candidate-dependencies.test.mjs scripts/check-supported-limit-coverage.test.mjs scripts/suite-coverage.test.mjs scripts/qualify-native-safari.test.mjs scripts/qualify-native-safari-webdriver.test.mjs scripts/*-candidate-harness.test.mjs");
 assert.equal(contracts.if, undefined);
 assert.equal(contracts["continue-on-error"], undefined);
});

test("PR checks run the unit suites, size gate and lockfile checks without escape hatches", () => {
 const workflow = load("pr-checks.yml");
 assert.deepEqual(workflow.on, {pull_request: {branches: ["main"]}, push: {branches: ["main"]}});
 assert.deepEqual(workflow.permissions, {contents: "read"});
 assert.deepEqual(Object.keys(workflow.jobs), ["typescript-units", "editor-units", "size-budgets", "browser-action-state", "cargo-lockfiles", "pinned-historical-readers", "rust-checks"]);
 const candidateSteps = load("candidate-qualification.yml").jobs.qualify.steps;
 const candidateCheckout = candidateSteps.find(step => step.id === "checkout");
 const candidateNode = candidateSteps.find(step => step.id === "node");
 for (const [name, job] of Object.entries(workflow.jobs)) {
  assert.equal(job["runs-on"], "ubuntu-24.04", name);
  assert.equal(job["continue-on-error"], undefined, name);
  assert.deepEqual(job.steps[0].with, {"persist-credentials": false, "fetch-depth": 1}, name);
  assert.equal(job.steps[0].uses, candidateCheckout.uses, name);
  for (const step of job.steps) {
   assert.equal(step["continue-on-error"], undefined, `${name}: ${step.name}`);
   if (step.uses?.startsWith("actions/setup-node@")) {
    assert.equal(step.uses, candidateNode.uses, name);
    assert.equal(step.with["node-version"], candidateNode.with["node-version"], name);
   }
   if (step.uses) assert.match(step.uses, /@[0-9a-f]{40}$/u, `${name}: ${step.name} pins a commit`);
  }
 }
 const runs = name => workflow.jobs[name].steps.map(step => step.run ?? "").join("\n");
 const dirs = name => workflow.jobs[name].steps.map(step => step["working-directory"]).filter(Boolean);
 assert.deepEqual(dirs("typescript-units"), ["packages/breditor-interchange", "packages/breditor-experimental-rich-content", "packages/breditor-browser"]);
 assert.deepEqual(dirs("editor-units"), ["packages/breditor-editor"]);
 assert.match(runs("editor-units"), /node scripts\/build-rich-runtime\.mjs/u);
 assert.doesNotMatch(runs("editor-units"), /--exclude|\.skip/u);
 // The frozen public API snapshot (docs/api) is checked on every PR, after the runtimes its declarations need.
 assert.match(runs("editor-units"), /node scripts\/build-collaboration-runtime\.mjs/u);
 assert.match(runs("editor-units"), /^npm run check:api$/mu);
 assert.ok(runs("editor-units").indexOf("build-collaboration-runtime")<runs("editor-units").indexOf("npm run check:api"));
 // The source-boundary value/type comparison reuses the packages check:api --build just built.
 assert.match(runs("editor-units"), /^node scripts\/check-source-boundary-workspace\.mjs$/mu);
 assert.ok(runs("editor-units").indexOf("npm run check:api")<runs("editor-units").indexOf("check-source-boundary-workspace"));
 assert.match(runs("size-budgets"), /^npm run check:size$/mu);
 // The WebKit action-state boundary repair spec (#824) runs on every PR in all three engines of
 // playwright.config.ts, against freshly built workspaces, with no project or grep filter.
 assert.match(runs("browser-action-state"), /^npm run build$/mu);
 assert.match(runs("browser-action-state"), /^node node_modules\/@playwright\/test\/cli\.js install --with-deps chromium firefox webkit$/mu);
 assert.match(runs("browser-action-state"), /^node node_modules\/@playwright\/test\/cli\.js test tests\/browser\/action-state-boundary-repair\.spec\.ts$/mu);
 assert.doesNotMatch(runs("browser-action-state"), /--project|--grep|--config|-c |--pass-with-no-tests|--retries/u);
 assert.equal(workflow.jobs["browser-action-state"].if, undefined, "the browser repair spec must run on every PR");
 // The heading and list demo suites run in the same job, each against a freshly built and qualified
 // experimental candidate whose directory the qualification step exports (vite.*.config.ts read it).
 const browserRuns = runs("browser-action-state");
 for (const [qualify, variable, suite] of [
  ["npm run test:headings:experimental", "BREDITOR_HEADING_BINDINGS", /^npm run test:demo:headings$/mu],
  ["npm run test:lists:experimental", "BREDITOR_FLAT_LIST_BINDINGS", /^npm run test:demo:lists -- tests\/lists\/demo\.spec\.ts$/mu],
 ]) {
  const step = workflow.jobs["browser-action-state"].steps.find(candidate => candidate.run?.startsWith(qualify));
  assert.ok(step, qualify);
  assert.equal(step.shell, "bash", `${qualify} needs pipefail so a failed qualification fails the step`);
  assert.match(step.run, new RegExp(`>> "\\$GITHUB_ENV"$`, "u"));
  assert.ok(step.run.includes(`${variable}=`), variable);
  assert.match(browserRuns, suite);
  assert.ok(browserRuns.indexOf(qualify) < browserRuns.search(suite), `${qualify} runs before its suite`);
 }
 const browserConfig = readFileSync(new URL("../playwright.config.ts", import.meta.url), "utf8");
 assert.match(browserConfig, /testDir: "\.\/tests\/browser"/u);
 for (const engine of ["chromium", "firefox", "webkit"]) assert.match(browserConfig, new RegExp(`name: "${engine}"`, "u"), engine);
 for (const manifest of ["Cargo.toml", "crates/breditor-collaboration/Cargo.toml", "experiments/relay/Cargo.toml", "experiments/collaboration/Cargo.toml"]) {
  assert.ok(runs("cargo-lockfiles").includes(` ${manifest}`), manifest);
 }
 assert.match(runs("cargo-lockfiles"), /cargo metadata --locked/u);
 assert.match(runs("cargo-lockfiles"), /cargo tree --locked/u);
 // The pinned original hosted SDKs come from the SHA-pinned release fixtures; only the fetch step sees the token.
 const pinned = workflow.jobs["pinned-historical-readers"];
 assert.equal(pinned.if, undefined, "the pinned historical readers run on every PR");
 assert.deepEqual(pinned.steps.filter(step => step.env).map(step => [step.run, step.env]),
  [["node scripts/pinned-hosted-archives.mjs", {GH_TOKEN: "${{ github.token }}"}]]);
 assert.match(runs("pinned-historical-readers"), /^node --test scripts\/pinned-hosted-archives\.test\.mjs$/mu);
 assert.match(runs("pinned-historical-readers"), /^node scripts\/check-pinned-historical-readers\.mjs$/mu);
 assert.ok(runs("pinned-historical-readers").indexOf("pinned-hosted-archives.mjs")<runs("pinned-historical-readers").indexOf("check-pinned-historical-readers"));
 // Rust fmt, clippy and tests run for every Cargo workspace through the same script as the commit hook.
 const rust = workflow.jobs["rust-checks"];
 assert.deepEqual(rust.strategy.matrix.workspace, rustWorkspaces.map(workspace => workspace.id));
 assert.equal(rust.strategy.matrix.include, undefined);
 assert.match(runs("rust-checks"), /^node scripts\/rust-commit-checks\.mjs --workspace \$\{\{ matrix\.workspace \}\}$/mu);
 assert.doesNotMatch(JSON.stringify(rust), /BREDITOR_HOOK_SKIP_TESTS/u);
});

test("PR interchange units validate XML goldens with xmllint instead of skipping", () => {
 const job = load("pr-checks.yml").jobs["typescript-units"];
 const runs = job.steps.map(step => step.run ?? "").join("\n");
 assert.match(runs, /apt-get install [^\n]*libxml2-utils/u);
 assert.equal(JSON.stringify(job).includes("BREDITOR_SKIP_XMLLINT"), false);
});

test("printed output qualification runs the three-engine print check on macOS with pinned actions", () => {
 const workflow = load("print-qualification.yml");
 assert.deepEqual(Object.keys(workflow.on), ["workflow_dispatch", "pull_request"]);
 assert.deepEqual(workflow.on.pull_request.branches, ["main"]);
 // The paths filter covers the check, its engine drivers and the print layer, so changes to them run it.
 for (const path of ["scripts/check-measured-print-output.mjs", "scripts/print-engines.mjs", "scripts/fixtures/print/**",
  "packages/breditor-experimental-rich-content/src/print.ts", ".github/workflows/print-qualification.yml"]) {
  assert.ok(workflow.on.pull_request.paths.includes(path), path);
 }
 assert.deepEqual(workflow.permissions, {contents: "read"});
 assert.deepEqual(Object.keys(workflow.jobs), ["printed-output"]);
 const job = workflow.jobs["printed-output"];
 assert.match(job["runs-on"], /^macos-\d+$/);
 const candidateSteps = load("candidate-qualification.yml").jobs.qualify.steps;
 const pinned = new Set([...candidateSteps, ...load("pr-checks.yml").jobs["editor-units"].steps].map(step => step.uses).filter(Boolean));
 for (const step of job.steps.filter(step => step.uses)) {
  assert.ok(pinned.has(step.uses), `${step.name} uses an action pinned elsewhere`);
  assert.match(step.uses, /@[0-9a-f]{40}$/);
 }
 const runs = job.steps.map(step => step.run).filter(Boolean).join("\n");
 for (const command of ["node scripts/build-rich-runtime.mjs", "node scripts/build-collaboration-runtime.mjs", "node scripts/check-interchange-package.mjs", "node scripts/check-measured-print-output.mjs"]) {
  assert.ok(runs.includes(command), command);
 }
 assert.ok(job.steps.every(step => step["continue-on-error"] === undefined));
});

test("the relay worker sandbox runs nightly on macOS with the opt-in set, never blocking a PR", () => {
 const workflow = load("relay-macos-sandbox.yml");
 // Owner decision 2026-12-23: hosted macOS capacity is unreliable, so the job is scheduled
 // and dispatchable only, never a pull request or push check.
 assert.deepEqual(Object.keys(workflow.on).sort(), ["schedule", "workflow_dispatch"]);
 assert.equal(workflow.on.schedule.length, 1);
 assert.match(workflow.on.schedule[0].cron, /^\d+ \d+ \* \* \*$/u);
 assert.deepEqual(workflow.permissions, {contents: "read"});
 assert.deepEqual(Object.keys(workflow.jobs), ["worker-sandbox"]);
 const job = workflow.jobs["worker-sandbox"];
 assert.match(job["runs-on"], /^macos-\d+$/u);
 const checkout = load("pr-checks.yml").jobs["rust-checks"].steps[0];
 assert.equal(job.steps[0].uses, checkout.uses);
 assert.deepEqual(job.steps[0].with, {"persist-credentials": false, "fetch-depth": 1});
 for (const step of job.steps) {
  assert.equal(step["continue-on-error"], undefined, step.name);
  if (step.uses) assert.match(step.uses, /@[0-9a-f]{40}$/u, `${step.name} pins a commit`);
 }
 const test = job.steps.find(step => step.run?.startsWith("cargo test "));
 assert.deepEqual(test.env, {BREDITOR_RELAY_WORKER_SANDBOX: "1", BREDITOR_REQUIRE_IPV6_PEERS: "loopback"});
 for (const filter of ["worker_limits::", "server::supervised_worker::", "server::edit_isolation::tests::", "sandboxed_raster_worker", "real_ipv6_peers"]) {
  assert.ok(test.run.split(" ").includes(filter), filter);
 }
 assert.ok(job.steps.some(step => step.run?.includes("-p breditor-relay-worker-sandbox") && step.run.includes("-D warnings")));
 // Linux PR CI requires the real-peer IPv6 test's shared-/64 half, on two loopback ULAs.
 const rust = load("pr-checks.yml").jobs["rust-checks"];
 const ula = rust.steps.find(step => step.run?.includes("fd00:b7ed:0:1::2"));
 assert.equal(ula.if, "${{ matrix.workspace == 'relay' }}");
 assert.deepEqual(rust.steps.find(step => step.run?.startsWith("node scripts/rust-commit-checks.mjs")).env,
  {BREDITOR_REQUIRE_IPV6_PEERS: "${{ matrix.workspace == 'relay' && 'prefix' || '' }}"});
});

test("the relay checked-profile tests run nightly with overflow checks, never blocking a PR", () => {
 const workflow = load("nightly-relay-checked.yml");
 assert.deepEqual(Object.keys(workflow.on).sort(), ["schedule", "workflow_dispatch"]);
 assert.equal(workflow.on.schedule.length, 1);
 assert.match(workflow.on.schedule[0].cron, /^\d+ \d+ \* \* \*$/u);
 assert.deepEqual(workflow.permissions, {contents: "read"});
 assert.deepEqual(Object.keys(workflow.jobs), ["relay-checked-tests"]);
 const job = workflow.jobs["relay-checked-tests"];
 assert.equal(job["runs-on"], "ubuntu-24.04");
 const checkout = load("pr-checks.yml").jobs["rust-checks"].steps[0];
 assert.equal(job.steps[0].uses, checkout.uses);
 assert.deepEqual(job.steps[0].with, {"persist-credentials": false, "fetch-depth": 1});
 for (const step of job.steps) {
  assert.equal(step["continue-on-error"], undefined, step.name);
  if (step.uses) assert.match(step.uses, /@[0-9a-f]{40}$/u, `${step.name} pins a commit`);
 }
 const test = job.steps.find(step => step.run?.startsWith("cargo test "));
 const args = test.run.split(" ");
 assert.ok(args.includes("--profile") && args[args.indexOf("--profile") + 1] === "checked");
 assert.ok(!args.includes("--release"));
 // Same selection as the PR relay workspace: server feature, capacity soak skipped.
 const relay = rustWorkspaces.find(workspace => workspace.id === "relay");
 assert.ok(args.includes(relay.manifest));
 for (const arg of [...relay.test.filter(arg => arg !== "--release"), ...relay.testArgs]) assert.ok(args.includes(arg), arg);
 assert.deepEqual(test.env, {BREDITOR_REQUIRE_IPV6_PEERS: "prefix"});
 const manifest = readFileSync(new URL(`../${relay.manifest}`, import.meta.url), "utf8");
 const profile = manifest.match(/^\[profile\.checked\]\n((?:[^\n[]+\n)+)/mu)?.[1];
 assert.equal(profile, 'inherits = "release"\noverflow-checks = true\ndebug-assertions = true\n');
 // The shipped release profile stays the Cargo default for the relay workspace.
 assert.doesNotMatch(manifest, /^\[profile\.release\]/mu);
});

test("the nightly browser suites run on a schedule, never block a PR, and pin their actions", () => {
 const workflow = load("nightly-browser-suites.yml");
 assert.deepEqual(Object.keys(workflow.on).sort(), ["schedule", "workflow_dispatch"]);
 assert.equal(workflow.on.schedule.length, 1);
 assert.match(workflow.on.schedule[0].cron, /^\d+ \d+ \* \* \*$/u);
 assert.deepEqual(workflow.permissions, {contents: "read"});
 assert.deepEqual(Object.keys(workflow.jobs), ["list-demo-suites", "rc-device-check-emulation", "collaboration-browser-contracts",
  "webkit-diagnostics", "installed-editor-limits", "installed-editor-memory"]);
 const checkout = load("pr-checks.yml").jobs["rust-checks"].steps[0];
 for (const [name, job] of Object.entries(workflow.jobs)) {
  assert.equal(job["runs-on"], "ubuntu-24.04", name);
  assert.ok(job["timeout-minutes"] <= 150, name);
  assert.equal(job.steps[0].uses, checkout.uses, name);
  assert.deepEqual(job.steps[0].with, {"persist-credentials": false, "fetch-depth": 1}, name);
  for (const step of job.steps) {
   assert.equal(step["continue-on-error"], undefined, `${name}: ${step.name}`);
   if (step.uses) assert.match(step.uses, /@[0-9a-f]{40}$/u, `${name}: ${step.name} pins a commit`);
   if (step.run) assert.doesNotMatch(step.run, /--retries|--grep-invert|\|\| true/u, `${name}: ${step.name}`);
  }
 }
 // The rich and shared runtime builders run cargo --offline, so both locked workspaces are fetched first.
 for (const name of ["rc-device-check-emulation", "installed-editor-limits", "installed-editor-memory"]) {
  const steps = workflow.jobs[name].steps;
  const fetch = steps.findIndex(step => step.run?.startsWith("cargo fetch --locked"));
  const build = steps.findIndex(step => /rc:device-check:build|check-editor-package\.mjs/u.test(step.run ?? ""));
  assert.ok(fetch >= 0 && fetch < build, name);
  assert.match(steps[fetch].run, /--manifest-path Cargo\.toml\n/u, name);
  assert.match(steps[fetch].run, /--manifest-path crates\/breditor-collaboration\/Cargo\.toml/u, name);
 }
});
