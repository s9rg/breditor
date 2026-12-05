/** One local, non-publishing release gate. Requires the documented toolchain. */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { validateDefaultBrowserReport } from "./candidate-release/default-browser-report.mjs";
import {
  defaultReleaseBrowserChecks, defaultReleaseBrowserEvidence, defaultReleaseBrowserPath, strictCspChecks,
  strictCspCompletion, strictCspLogLabel, strictCspMatrixLine, strictCspProfile, validateStrictCspBrowserReport,
  defaultEditorChecks, defaultEditorBrowserFiles, defaultEditorCompletion, defaultEditorLogLabel,
  defaultEditorProfile, validateDefaultEditorBrowserReport,
} from "./candidate-release/default-release-browser-evidence.mjs";
import { saveEvidence } from "./candidate-release/evidence.mjs";

export const repository = dirname(dirname(fileURLToPath(import.meta.url)));
/** This pipeline builds default outputs, not the separately assembled nested archive. */
export const releaseScope = "default-packages";
const browserChecks = new Set(defaultReleaseBrowserChecks);
const passed = result => !result.error && !result.signal && result.status === 0;

/** Explicit argv avoids shell interpolation, including executable overrides. */
export function releaseChecks(environment = process.env) {
  const cargo = environment.CARGO_BIN || "cargo";
  const npm = environment.NPM_BIN || "npm";
  const node = process.execPath;
  const check = (id, command, args, env = {}) => Object.freeze({
    id, command, args: Object.freeze(args), env: Object.freeze(env),
  });
  return Object.freeze([
    check("gate-tests", node, ["--test", "scripts/verify-release.test.mjs"]),
    check("rust-format", cargo, ["fmt", "--all", "--", "--check"]),
    check("rust-lint", cargo, ["clippy", "--workspace", "--all-targets", "--all-features", "--locked", "--", "-D", "warnings"]),
    check("rust-tests", cargo, ["test", "--workspace", "--all-features", "--locked"]),
    check("rust-docs", cargo, ["doc", "--workspace", "--all-features", "--no-deps", "--locked"], {
      RUSTDOCFLAGS: `${environment.RUSTDOCFLAGS || ""} -D warnings`.trim(),
    }),
    check("wasm-target-tests", "bash", ["scripts/check-wasm-tests.sh"]),
    // Build the default distributions before workspace tests import them.
    check("package-consumers", npm, ["run", "smoke:packages"]),
    // The interchange workspace tests import the emitted opt-in rich browser modules.
    check("rich-browser-build", node, ["node_modules/typescript/bin/tsc", "-p", "packages/breditor-experimental-rich-content/tsconfig.json"]),
    check("typescript-tests", npm, ["run", "test", "--workspaces", "--if-present"]),
    check("diagnostics-tests", npm, ["run", "test:diagnostics"]),
    check("typescript-types", npm, ["run", "typecheck"]),
    check("browser-test-types", npm, ["run", "typecheck:browser"]),
    check("demo-test-types", npm, ["run", "typecheck:demo"]),
    check("wasm-abi", "bash", ["scripts/check-wasm-api.sh"]),
    // The package-consumer gate does not rebuild the React production app.
    check("demo-production", npm, ["run", "build", "--workspace", "@breditor/example-react"]),
    check("production-size", node, ["scripts/check-size-budgets.mjs"]),
    check("browser-matrix", node, [join(repository, "node_modules/@playwright/test/cli.js"), "test"]),
    check("demo-matrix", node, [join(repository, "node_modules/@playwright/test/cli.js"), "test", "-c", "playwright.demo.config.ts"], {
      BREDITOR_RELEASE_DEMO_PREVIEW: "1",
    }),
    // Strict Content Security Policy gate (docs/CONTENT_SECURITY_POLICY.md): reuse the paired
    // rich/shared runtimes when fresh, build the production fixture, then run the header-enforced
    // matrix in all three engines as a validated browser check (a skipped or empty run fails).
    check("csp-test-types", npm, ["run", "typecheck:csp"]),
    check("csp-runtimes", node, ["scripts/ensure-csp-runtimes.mjs"]),
    check("csp-build", npm, ["run", "build:csp"]),
    check("csp-matrix", node, [join(repository, "node_modules/@playwright/test/cli.js"), "test", "-c", "playwright.csp.config.ts"]),
    // Framework integration examples for vanilla, Custom Elements, Vue and the React SDK:
    // build them against the packaged runtime (after csp-build has built the collaboration
    // package the editor build imports), type-check them and run their Playwright smoke spec
    // in all three engines. Playwright fails a run that finds no tests.
    check("framework-examples-build", npm, ["run", "build:examples:frameworks"]),
    check("framework-examples-types", npm, ["run", "typecheck:examples:frameworks"]),
    check("framework-examples-smoke", node, [join(repository, "node_modules/@playwright/test/cli.js"), "test", "-c", "playwright.framework-examples.config.ts"]),
    check("diff-whitespace", "git", ["diff", "--check"]),
  ]);
}

function browserReport(path) {
  const file = statSync(path);
  if (!file.isFile() || file.size > 32 * 1024 * 1024) throw Error("Expected a bounded Playwright JSON report");
  return JSON.parse(readFileSync(path, "utf8"));
}

function runBrowserCheck(check, options, run, report, { evidenceRoot, strictCsp, editorSmoke, label }) {
  const directory = mkdtempSync(join(tmpdir(), "breditor-default-browser-"));
  try {
    const invoke = (args, filename) => run(check.command, [...check.args, ...args], {
      ...options, env: { ...options.env, PLAYWRIGHT_JSON_OUTPUT_FILE: filename },
    });
    const discoveryFile = join(directory, "discovery.json"), resultsFile = join(directory, "results.json");
    const discovery = invoke(["--list", "--reporter=json"], discoveryFile);
    if (!passed(discovery)) return discovery;
    const inventory = browserReport(discoveryFile);
    const retained = evidenceRoot && join(evidenceRoot, defaultReleaseBrowserPath(check.id));
    if (retained) saveEvidence(retained, defaultReleaseBrowserEvidence(check.id, inventory));
    const result = invoke(["--reporter=line,json"], resultsFile);
    if (!passed(result)) {
      if (retained && existsSync(resultsFile)) {
        try {
          saveEvidence(retained, defaultReleaseBrowserEvidence(check.id, inventory, browserReport(resultsFile)));
        } catch (error) {
          report(`${label}: ${check.id} failed-result evidence unavailable: ${error.message}`);
        }
      }
      return result;
    }
    const execution = browserReport(resultsFile);
    if (retained) saveEvidence(retained, defaultReleaseBrowserEvidence(check.id, inventory, execution));
    const { count, projects } = strictCsp ? validateStrictCspBrowserReport(inventory, execution)
      : editorSmoke ? validateDefaultEditorBrowserReport(check.id, inventory, execution)
      : validateDefaultBrowserReport(inventory, execution);
    report(strictCsp ? strictCspMatrixLine(count, projects)
      : `${label}: ${check.id} verified ${count} passing results in ${projects.join(", ")}`);
    return result;
  } catch (error) {
    report(`${label}: ${check.id} evidence rejected: ${error.message}`);
    return { status: 1 };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** Stop on the first unsuccessful or interrupted process; never report it green. */
export function runReleaseChecks(checks, run = spawnSync, report = console.log, { evidenceRoot, strictCsp = false, editorSmoke = false } = {}) {
  if (strictCsp && editorSmoke) throw new Error("Select one standalone browser workflow");
  const selected = strictCsp ? strictCspChecks : editorSmoke ? defaultEditorChecks : undefined;
  if (selected && (checks.length !== selected.length || checks.some(({ id }, index) => id !== selected[index]))) {
    throw new Error(strictCsp ? "Expected the four ordered strict CSP checks" : "Expected the four ordered default editor checks");
  }
  const label = strictCsp ? strictCspLogLabel : editorSmoke ? defaultEditorLogLabel : "verify-release";
  if (evidenceRoot) {
    const retained = strictCsp ? ["csp-matrix"]
      : editorSmoke ? Object.keys(defaultEditorBrowserFiles) : defaultReleaseBrowserChecks;
    for (const id of retained) {
      const path = join(evidenceRoot, defaultReleaseBrowserPath(id));
      mkdirSync(dirname(path), { recursive: true });
      rmSync(path, { force: true });
    }
  }
  for (const [index, check] of checks.entries()) {
    report(`${label}: [${index + 1}/${checks.length}] ${check.id}`);
    const options = {
      cwd: repository,
      env: { ...process.env, ...check.env },
      stdio: "inherit",
      shell: false,
    };
    const result = browserChecks.has(check.id)
      ? runBrowserCheck(check, options, run, report, { evidenceRoot, strictCsp, editorSmoke, label })
      : run(check.command, check.args, options);
    if (!passed(result)) {
      report(`${label}: FAILED ${check.id}; later gates were not run.`);
      return result.signal === "SIGINT" ? 130
        : result.signal === "SIGTERM" ? 143
        : Number.isInteger(result.status) && result.status > 0 ? result.status : 1;
    }
  }
  report(strictCsp ? strictCspCompletion : editorSmoke ? defaultEditorCompletion
    : `verify-release: all ${checks.length} gates passed for default packages; opt-in nested lists, physical input and nested budget acceptance are not qualified; nothing published.`);
  return 0;
}

function main(args) {
  if (args.length === 1 && args[0] === "--help") {
    console.log("Usage: node scripts/verify-release.mjs [--strict-csp | --default-editor-smoke] [--dry-run | --candidate-evidence]\nRuns default-package release checks. --strict-csp selects the four CSP checks. --default-editor-smoke builds the packages and runs the selected ordinary default editor and demo fixtures. Opt-in nested lists, physical input and nested budget acceptance require separate qualification. --dry-run only prints the plan.");
    return 0;
  }
  const strictCsp = args.includes("--strict-csp");
  const editorSmoke = args.includes("--default-editor-smoke");
  const mode = args.filter(arg => !["--strict-csp", "--default-editor-smoke"].includes(arg));
  if ((strictCsp && editorSmoke) || args.length !== new Set(args).size || mode.length > 1 || mode.some(arg => !["--dry-run", "--candidate-evidence"].includes(arg))) {
    console.error("verify-release: unknown argument; use --help.");
    return 2;
  }
  const selected = strictCsp ? strictCspChecks : editorSmoke ? defaultEditorChecks : undefined;
  const checks = releaseChecks().filter(check => !selected || selected.includes(check.id)).map(check => {
    const files = editorSmoke && defaultEditorBrowserFiles[check.id];
    if (!files) return check;
    const directory = check.id === "browser-matrix" ? "browser" : "demo";
    return { ...check, args: [...check.args, ...files.map(file => `tests/${directory}/${file.replaceAll(".", "\\.")}$`)] };
  });
  if (mode[0] === "--dry-run") {
    const scope = strictCsp ? strictCspProfile : editorSmoke ? defaultEditorProfile : releaseScope;
    console.log(JSON.stringify({ executed: false, scope, experimentalNestedListsQualified: false, cwd: repository, checks }, null, 2));
    return 0;
  }
  return runReleaseChecks(checks, spawnSync, console.log, {
    evidenceRoot: mode[0] === "--candidate-evidence" ? repository : undefined, strictCsp, editorSmoke,
  });
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
