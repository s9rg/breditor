import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { releaseChecks, repository, runReleaseChecks } from "./verify-release.mjs";

test("the default verifier selects workspace and diagnostic tests without implicit Native fixtures", () => {
  const {scripts} = JSON.parse(readFileSync(join(repository, "package.json"), "utf8"));
  assert.equal(scripts["test:scripts"], "node --test scripts/*.test.mjs");
  assert.ok(scripts.test.split(" && ").includes("npm run test:scripts"));
  const checks = releaseChecks({});
  assert.deepEqual(checks.find(check => check.id === "typescript-tests").args, ["run", "test", "--workspaces", "--if-present"]);
  assert.deepEqual(checks.find(check => check.id === "diagnostics-tests").args, ["run", "test:diagnostics"]);
});

test("the plan covers each release boundary in a safe build order", () => {
  const checks = releaseChecks({});
  assert.deepEqual(checks.map(({ id }) => id), [
    "gate-tests", "rust-format", "rust-lint", "rust-tests", "rust-docs",
    "wasm-target-tests", "package-consumers", "rich-browser-build", "typescript-tests", "diagnostics-tests", "typescript-types",
    "browser-test-types", "demo-test-types", "wasm-abi",
    "demo-production", "production-size", "browser-matrix", "demo-matrix",
    "csp-test-types", "csp-runtimes", "csp-build", "csp-matrix",
    "framework-examples-build", "framework-examples-types", "framework-examples-smoke", "diff-whitespace",
  ]);
  assert.equal(checks.find(check => check.id === "demo-matrix").env.BREDITOR_RELEASE_DEMO_PREVIEW, "1");
  for (const id of ["rust-lint", "rust-tests", "rust-docs"]) {
    assert.ok(checks.find((check) => check.id === id).args.includes("--locked"));
  }
  assert.ok(Object.isFrozen(checks));
  assert.ok(checks.every((check) => Object.isFrozen(check) && Object.isFrozen(check.args)));
  assert.equal(checks.some((check) => check.args.some((arg) => /^(publish|push|tag|install|ci)$/.test(arg))), false);
});

test("the framework examples run their documented build, type and smoke checks after the CSP build", () => {
  const checks = releaseChecks({});
  const {scripts} = JSON.parse(readFileSync(join(repository, "package.json"), "utf8"));
  const ids = checks.map(({ id }) => id);
  assert.deepEqual(checks.find(check => check.id === "framework-examples-build").args, ["run", "build:examples:frameworks"]);
  assert.deepEqual(checks.find(check => check.id === "framework-examples-types").args, ["run", "typecheck:examples:frameworks"]);
  assert.ok(scripts["build:examples:frameworks"] && scripts["typecheck:examples:frameworks"]);
  const smoke = checks.find(check => check.id === "framework-examples-smoke");
  assert.equal(smoke.command, process.execPath);
  assert.deepEqual(smoke.args, [join(repository, "node_modules/@playwright/test/cli.js"), "test", "-c", "playwright.framework-examples.config.ts"]);
  // The editor build inside build:examples:frameworks imports the collaboration package csp-build compiles.
  assert.ok(ids.indexOf("csp-build") < ids.indexOf("framework-examples-build"));
  assert.ok(ids.indexOf("framework-examples-build") < ids.indexOf("framework-examples-types"));
  assert.ok(ids.indexOf("framework-examples-types") < ids.indexOf("framework-examples-smoke"));
});

test("executable overrides remain one argv item and docs retain strict warnings", () => {
  const checks = releaseChecks({ CARGO_BIN: "/tool path/cargo", NPM_BIN: "/tool path/npm", RUSTDOCFLAGS: "--cfg custom" });
  assert.equal(checks.find((check) => check.id === "rust-tests").command, "/tool path/cargo");
  assert.equal(checks.find((check) => check.id === "typescript-tests").command, "/tool path/npm");
  assert.equal(checks.find((check) => check.id === "rust-docs").env.RUSTDOCFLAGS, "--cfg custom -D warnings");
});

test("all successful stages run sequentially from the repository without a shell", () => {
  const checks = releaseChecks({});
  let calls = 0;
  const reports = [];
  assert.equal(runReleaseChecks(checks, (command, args, options) => {
    const check = checks[calls];
    assert.equal(command, check.command);
    assert.equal(options.cwd, repository);
    assert.equal(options.shell, false);
    if (["browser-matrix", "demo-matrix", "csp-matrix"].includes(check.id)) {
      const listing = args.includes("--list");
      assert.deepEqual(args, [...check.args, ...(listing ? ["--list", "--reporter=json"] : ["--reporter=line,json"])]);
      const project = "chromium";
      writeFileSync(options.env.PLAYWRIGHT_JSON_OUTPUT_FILE, JSON.stringify({
        config: { projects: [{ name: project }] }, errors: [], stats: { expected: 1, skipped: 0, unexpected: 0, flaky: 0 },
        suites: [{ file: "fixture.spec.ts", specs: [{ id: "fixture", tests: [{ projectId: project, projectName: project,
          expectedStatus: "passed", status: "expected", results: [{ status: "passed" }] }] }] }],
      }));
      if (listing) return { status: 0 };
    } else {
      assert.deepEqual(args, check.args);
    }
    calls += 1;
    return { status: 0 };
  }, (message) => reports.push(message)), 0);
  assert.equal(calls, checks.length);
  assert.match(reports.at(-1), new RegExp(`all ${checks.length} gates passed`));
  assert.match(reports.at(-1), /for default packages/);
  assert.match(reports.at(-1), /opt-in nested lists, physical input and nested budget acceptance are not qualified/);
});

for (const [name, failure, expected] of [
  ["exit failure", { status: 7 }, 7],
  ["launch failure", { status: null, error: new Error("missing executable") }, 1],
  ["interrupt", { status: null, signal: "SIGINT" }, 130],
  ["termination", { status: null, signal: "SIGTERM" }, 143],
]) {
  test(`${name} stops before later gates and never claims success`, () => {
    let calls = 0;
    const reports = [];
    const result = runReleaseChecks(releaseChecks({}), () => ++calls === 2 ? failure : { status: 0 }, (message) => reports.push(message));
    assert.equal(result, expected);
    assert.equal(calls, 2);
    assert.match(reports.at(-1), /FAILED rust-format/);
    assert.equal(reports.some((message) => /all .* gates passed/.test(message)), false);
  });
}

test("dry-run is explicitly non-executing and rejects unknown options", () => {
  const script = join(repository, "scripts/verify-release.mjs");
  const preview = spawnSync(process.execPath, [script, "--dry-run"], { cwd: "/tmp", encoding: "utf8" });
  assert.equal(preview.status, 0);
  const plan = JSON.parse(preview.stdout);
  assert.equal(plan.executed, false);
  assert.equal(plan.scope, "default-packages");
  assert.equal(plan.experimentalNestedListsQualified, false);
  assert.equal(plan.cwd, repository);
  assert.equal(plan.checks.length, releaseChecks({}).length);
  const rejected = spawnSync(process.execPath, [script, "--skip-tests"], { encoding: "utf8" });
  assert.equal(rejected.status, 2);
  assert.match(rejected.stderr, /unknown argument/);
});

test("help and argument rejection cannot imply an opt-in nested release pass", () => {
  const script = join(repository, "scripts/verify-release.mjs");
  const help = spawnSync(process.execPath, [script, "--help"], {encoding: "utf8"});
  assert.equal(help.status, 0);
  assert.match(help.stdout, /default-package release checks/);
  assert.match(help.stdout, /require separate qualification/);
  const rejected = spawnSync(process.execPath, [script, "--nested"], {encoding: "utf8"});
  assert.equal(rejected.status, 2);
  assert.match(rejected.stderr, /unknown argument/);
  assert.equal(/gates passed/.test(rejected.stdout), false);
});

test("a symlinked entry point still runs the gate instead of silently exiting", () => {
  const temporary = mkdtempSync(join(tmpdir(), "breditor-release-entry-"));
  try {
    const alias = join(temporary, "verify-release.mjs");
    symlinkSync(join(repository, "scripts/verify-release.mjs"), alias);
    const preview = spawnSync(process.execPath, [alias, "--dry-run"], { encoding: "utf8" });
    assert.equal(preview.status, 0);
    assert.equal(JSON.parse(preview.stdout).checks.length, releaseChecks({}).length);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});
