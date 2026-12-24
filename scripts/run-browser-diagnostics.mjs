/**
 * Runs every WebKit investigation diagnostic under tests/browser/diagnostics through the config that owns it,
 * so the nightly browser-suites workflow keeps them working (docs/WEBKIT_CLIPBOARD_INVESTIGATION.md).
 *
 *   node scripts/run-browser-diagnostics.mjs [--list] [--projects=chromium,firefox,webkit] [config-name ...]
 *
 * Requires `npm run build` and `bash scripts/build-selection-input-diagnostic.sh`. Each run first builds the
 * fixture its host serves, then runs the config with its documented environment in WebKit, the engine these
 * diagnostics were written for, except the JavaScriptCore fault reproductions below. Each engine is a separate
 * Playwright run, so a config's global timeout covers one engine as it does in the documented commands. Assertions, timeouts, repeat counts and retries are
 * the configs' own. Diagnostics that record timing have no pass threshold; their attachments stay in target/.
 */
import {spawnSync} from "node:child_process";
import {realpathSync} from "node:fs";
import {delimiter, dirname, resolve} from "node:path";
import {fileURLToPath} from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const queueAdapterControls = {
  BREDITOR_QUEUE_ADAPTER_THROWS: "1", BREDITOR_QUEUE_CAPTURE: "stop", BREDITOR_QUEUE_SELECTION: "1", BREDITOR_QUEUE_PROJECTION: "1",
};

// These reproduce the JavaScriptCore fault in docs/WEBKIT_FAULT_RECOVERY.md: Playwright WebKit (and Safari's
// system JavaScriptCore) can report equal numbers as unequal in a JIT-compiled loop. In WebKit they fail by
// design, at a varying round, so they run nightly in Chromium and Firefox, where any mismatch is a Breditor bug.
// Run them in WebKit by hand with --projects=webkit to observe the engine fault. The owner accepted this
// engine scope on 2026-12-24 (docs/V1_CANDIDATE_CHECKS.md).
const engineFaultReproductions = ["chromium", "firefox"];
const viteBuild = config => ["vite", "build", "--config", config];
// The static range host serves this module compiled from the checked-in probe (docs/WEBKIT_CLIPBOARD_INVESTIGATION.md).
const rangeShell = ["tsc", "tests/browser/harness/numeric_range_probe.ts", "--target", "es2022", "--module", "esnext",
  "--moduleResolution", "bundler", "--types", "node", "--skipLibCheck", "--noEmitOnError", "--outDir", "target/numeric-range-shell-20260928"];

/** One entry per config; together they select every spec in tests/browser/diagnostics except the allowlisted
 * comparison capture (scripts/check-suite-coverage.mjs). */
export const diagnosticRuns = Object.freeze([
  {config: "playwright.impact-contract.config.ts", projects: engineFaultReproductions},
  {config: "playwright.adapter-reduction.config.ts"},
  {config: "playwright.selection-input-diagnostic.config.ts"},
  {config: "playwright.projection-validator.config.ts"},
  {config: "playwright.adapter-throw.config.ts", env: queueAdapterControls},
  {config: "playwright.delivery-control.config.ts"},
  {config: "playwright.durable-contract-repro.config.ts"},
  {config: "playwright.numeric-range-repro.config.ts"},
  {config: "playwright.numeric-return-repro.config.ts"},
  {config: "playwright.endpoint-repro.config.ts"},
  {config: "playwright.numeric-range-static.config.ts", prepare: [rangeShell]},
  {config: "playwright.native-number.config.ts", projects: engineFaultReproductions, prepare: [viteBuild("vite.property-transport.config.ts")],
    env: {BREDITOR_NUMBER_VARIANT: "js-dataview-bare"}},
  {config: "playwright.selection-u32-cost.config.ts"},
  {config: "playwright.boundary-cost.config.ts", prepare: [viteBuild("vite.boundary-cost.config.ts")]},
  {config: "playwright.number-transport.config.ts", projects: engineFaultReproductions, prepare: [viteBuild("vite.number-transport.config.ts")]},
  // Sixty validator cases at repeat 20 take about 5.6 minutes in Chromium; Firefox does not finish them inside
  // the inherited 8-minute global timeout.
  {config: "playwright.property-isolation.config.ts", projects: ["chromium"], prepare: [viteBuild("vite.property-isolation.config.ts")]},
  {config: "playwright.startup-projection-control.config.ts", prepare: [viteBuild("vite.startup-diagnostics.config.ts")]},
].map(run => Object.freeze({projects: ["webkit"], env: {}, prepare: [], ...run})));

function run(command, args, env) {
  console.log(`$ ${command === process.execPath ? "node" : command} ${args.join(" ")}`);
  // Configs start their hosts with bare `vite`, as npm scripts do.
  const PATH = [resolve(root, "node_modules/.bin"), process.env.PATH].filter(Boolean).join(delimiter);
  const result = spawnSync(command, args, {cwd: root, stdio: "inherit", env: {...process.env, ...env, PATH}});
  return result.status === 0 && !result.signal;
}

function main(argv) {
  if (argv.includes("--list")) {
    for (const {config, projects, env, prepare} of diagnosticRuns) {
      console.log([config, projects.join(","), prepare.map(step => step.join(" ")).join("; "), Object.keys(env).join(",")].join("\t"));
    }
    return 0;
  }
  const projectArgument = argv.find(arg => arg.startsWith("--projects="));
  const names = argv.filter(arg => !arg.startsWith("--"));
  const selected = (names.length ? diagnosticRuns.filter(({config}) => names.some(name => config.includes(name))) : diagnosticRuns)
    .map(entry => projectArgument ? {...entry, projects: projectArgument.slice("--projects=".length).split(",")} : entry);
  if (!selected.length) throw Error("No diagnostic config matches the arguments");
  const failed = [];
  const playwright = resolve(root, "node_modules/@playwright/test/cli.js");
  for (const {config, projects, env, prepare} of selected) {
    if (!prepare.every(([tool, ...args]) => run(resolve(root, "node_modules/.bin", tool), args, env))) {
      failed.push(config);
      continue;
    }
    for (const project of projects) {
      if (!run(process.execPath, [playwright, "test", "-c", config, `--project=${project}`], env)) failed.push(`${config} (${project})`);
    }
  }
  const runs = selected.reduce((count, {projects}) => count + projects.length, 0);
  console.log(`${runs - failed.length} of ${runs} diagnostic config runs passed`);
  for (const config of failed) console.error(`FAILED ${config}`);
  return failed.length ? 1 : 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
