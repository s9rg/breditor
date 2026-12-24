/**
 * Every Playwright spec file must be reachable from an automatic CI run (PR checks or a nightly schedule).
 *
 * Two demo suites rotted unnoticed because no job ran them (#863). This check walks from the commands CI
 * actually runs to the spec files those commands can reach, and fails for any spec no command reaches.
 *
 * Roots:
 * - `run` steps of workflows triggered by pull_request, push, merge_group or schedule;
 * - for the scheduled candidate-qualification workflow, the stage commands of the nightly tier
 *   (scripts/candidate-release/tiers.mjs), not the whole candidate plan: release-candidate-only stages
 *   run on a manual dispatch and do not count.
 *
 * Reachability is by reference. From each root the walk follows `npm run <script>` (root package.json),
 * repository file paths named in the text, and relative imports. It reads scripts, shell files and
 * Playwright configs under scripts/, tests/, experiments/ and the repository root. Node test files
 * (`*.test.mjs`) are not followed: they import recorders and configs to test their helpers, which does
 * not run a browser suite. The candidate plan modules are not read as text; the nightly tier stands in
 * for them.
 *
 * A spec is covered when a reachable text names it (repository path or file name), or when a reachable
 * Playwright config selects it by a directory-wide pattern. A config reached only through an
 * `npm run <script> -- <spec files>` invocation runs those files, not its whole directory.
 *
 * Limits, by design: environment-gated selections inside one config are not evaluated (a spec named by a
 * reachable config counts), and a spec that self-skips is still "covered". The check finds suites that no
 * CI command can reach; the suites themselves must fail when they do not run their cases.
 */
import {execFileSync} from "node:child_process";
import {existsSync, readFileSync, readdirSync, realpathSync, statSync} from "node:fs";
import {basename, dirname, join, posix, relative, resolve} from "node:path";
import {fileURLToPath} from "node:url";

export const repository = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Specs that need hardware, a person or a preserved local artifact CI cannot provide. Each entry names the
 * reason; an entry whose spec is missing or is reachable from CI fails the check, so the list cannot go stale.
 */
export const manualSuiteAllowlist = Object.freeze([
  {spec: "tests/browser/diagnostics/comparison-capture.spec.ts",
    reason: "Replays the preserved September 2026 js-cold-minimal bundle (sha256 bb0387bf…, " +
      "tests/browser/diagnostics/jsc_comparison_variants.mjs) through playwright.number-tiers.config.ts. " +
      "Those bytes were never committed and no current build reproduces them, so only a host that kept them can run it."},
]);

const automaticTriggers = new Set(["pull_request", "push", "merge_group", "schedule"]);
const specPattern = /\.spec\.(?:[cm]?[jt]s|tsx)$/u;
const scriptPattern = /\.(?:[cm]?js|[cm]?ts|sh)$/u;
const nodeTestPattern = /\.test\.(?:[cm]?js|[cm]?ts)$/u;
const configPattern = /(?:^|\/)playwright(?:\.[\w-]+)*\.config\.(?:[cm]?js|[cm]?ts)$/u;
// The nightly tier enumerates these through structured plans; read as text they would name every stage.
const planModules = new Set([
  "scripts/verify-candidate.mjs", "scripts/candidate-release/plan.mjs", "scripts/candidate-release/shards.mjs",
  "scripts/candidate-release/tiers.mjs", "scripts/check-suite-coverage.mjs",
]);

export function trackedFiles(root = repository) {
  return execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {cwd: root, encoding: "utf8", maxBuffer: 64 << 20})
    .split("\0").filter(Boolean).filter(file => existsSync(join(root, file)));
}

export function playwrightSpecs(files) {
  return files.filter(file => specPattern.test(file) && !file.includes("node_modules/")).sort();
}

function readable(file) {
  if (planModules.has(file) || !scriptPattern.test(file) || specPattern.test(file) || nodeTestPattern.test(file)) return false;
  return configPattern.test(file) || /^(?:scripts|tests|experiments)\//u.test(file);
}

/** Workflow roots: one text per `run` step of an automatically triggered workflow. */
export function workflowRoots(root = repository) {
  const roots = [];
  const directory = join(root, ".github/workflows");
  for (const name of readdirSync(directory).sort()) {
    const workflow = JSON.parse(readFileSync(join(directory, name), "utf8"));
    const triggers = Object.keys(workflow.on ?? {});
    if (!triggers.some(trigger => automaticTriggers.has(trigger))) continue;
    // The nightly tier replaces this workflow's own text (see nightlyRoots).
    if (name === "candidate-qualification.yml") continue;
    for (const [job, definition] of Object.entries(workflow.jobs ?? {})) {
      for (const step of definition.steps ?? []) {
        if (typeof step.run === "string") roots.push({source: `${name}:${job}`, text: step.run});
      }
    }
  }
  return roots;
}

/** Stage commands of the nightly candidate tier, run by the scheduled candidate-qualification workflow. */
export async function nightlyRoots(root = repository) {
  const workflow = JSON.parse(readFileSync(join(root, ".github/workflows/candidate-qualification.yml"), "utf8"));
  if (!workflow.on?.schedule) return [];
  const {candidateTiers} = await import(join(root, "scripts/candidate-release/tiers.mjs"));
  const {candidateReleasePlan} = await import(join(root, "scripts/candidate-release/plan.mjs"));
  const {candidateShardPlan} = await import(join(root, "scripts/candidate-release/shards.mjs"));
  const full = candidateReleasePlan({profile: "full", environment: {}});
  const {shards, profiles} = candidateTiers.nightly;
  const checks = [
    ...shards.flatMap(shard => candidateShardPlan(full, shard).checks.map(check => ({check, source: `nightly:${shard}`}))),
    ...profiles.flatMap(profile => candidateReleasePlan({profile, environment: {}}).checks
      .map(check => ({check, source: `nightly:${profile}`}))),
  ];
  return checks.map(({check, source}) => ({
    source: `${source}:${check.id}`,
    text: [check.command, ...check.args].map(part => relative(root, String(part)).startsWith("..") ? String(part) : relative(root, String(part)) || String(part)).join(" "),
  }));
}

const quoted = String.raw`["'\x60]`;
/** `npm run name`, `npm run-script name`, and spawn-style `"run","name"` argument lists. */
export function npmScriptReferences(text) {
  const names = [];
  for (const match of text.matchAll(/\bnpm(?:\s+--?[\w-]+(?:[= ][\w@/.-]+)?)*\s+run(?:-script)?\s+([\w:.-]+)((?:\s+--(?:\s+[^\s&|;]+)*)?)/gu)) {
    names.push({name: match[1], filters: specArguments(match[2] ?? "")});
  }
  for (const match of text.matchAll(new RegExp(`${quoted}run${quoted}\\s*,\\s*${quoted}([\\w:.-]+)${quoted}`, "gu"))) {
    names.push({name: match[1], filters: []});
  }
  return names;
}

function specArguments(text) {
  return text.split(/\s+/u).filter(part => specPattern.test(part));
}

/** Repository paths named in a text, resolved from the repository root or, when relative, from `from`. */
export function pathReferences(text, from, tracked) {
  const found = new Set();
  for (const match of text.matchAll(/(?:\.{1,2}\/)?[\w@.-]+(?:\/[\w@.-]+)*\.(?:[cm]?[jt]s|tsx|sh)\b/gu)) {
    const token = match[0];
    const candidates = token.startsWith(".") ? [posix.normalize(posix.join(posix.dirname(from ?? ""), token))] : [token];
    if (!token.startsWith(".") && from) candidates.push(posix.normalize(posix.join(posix.dirname(from), token)));
    for (const candidate of candidates) if (tracked.has(candidate)) found.add(candidate);
  }
  // Extensionless relative imports, as in TypeScript configs (`import base from "./playwright.config"`).
  for (const match of text.matchAll(new RegExp(`from\\s+${quoted}(\\.{1,2}\\/[^"'\\x60]+)${quoted}`, "gu"))) {
    const base = posix.normalize(posix.join(posix.dirname(from ?? ""), match[1]));
    for (const extension of ["", ".ts", ".mts", ".js", ".mjs"]) if (tracked.has(base + extension)) found.add(base + extension);
  }
  return [...found];
}

/** Commands that run Playwright without naming a config use the repository's default playwright.config.ts. */
function implicitDefaultConfig(text) {
  return /\bplaywright test(?![^\n&;|]*(?:\s-c\s|\s--config[\s=]|\.spec\.))/u.test(text) ||
    new RegExp(`@playwright/test/cli\\.js${quoted}?\\)?\\s*,\\s*${quoted}test${quoted}\\s*\\]`, "u").test(text);
}

/** Literal string values of `key:` in a config, or undefined when the value is not a plain literal. */
function literalValues(text, key) {
  const values = [];
  let computed = false;
  for (const match of text.matchAll(new RegExp(`\\b${key}\\s*:\\s*`, "gu"))) {
    const rest = text.slice(match.index + match[0].length);
    const single = new RegExp(`^${quoted}([^"'\\x60]*)${quoted}`, "u").exec(rest);
    const list = /^\[([^\]]*)\]/u.exec(rest);
    if (single) values.push(single[1]);
    else if (list && /^\s*(?:["'][^"']*["']\s*,?\s*)*$/u.test(list[1])) values.push(...[...list[1].matchAll(/["']([^"']*)["']/gu)].map(item => item[1]));
    else computed = true;
  }
  return {values, computed};
}

function globToRegExp(glob) {
  let source = "";
  for (let index = 0; index < glob.length; index += 1) {
    const character = glob[index];
    if (character === "*" && glob[index + 1] === "*") {
      source += glob[index + 2] === "/" ? "(?:.*/)?" : ".*";
      index += glob[index + 2] === "/" ? 2 : 1;
    } else if (character === "*") source += "[^/]*";
    else source += character.replace(/[.+?^${}()|[\]\\]/gu, "\\$&");
  }
  return new RegExp(`(?:^|/)${source}$`, "u");
}

/** Effective testDir, testMatch and testIgnore of a config, inheriting from a spread base config. */
function selectionRules(config, read, tracked, depth = 0) {
  const text = read(config);
  const own = {testDir: literalValues(text, "testDir"), testMatch: literalValues(text, "testMatch"), testIgnore: literalValues(text, "testIgnore")};
  const baseFile = /\.\.\.\s*\w+/u.test(text) && depth < 8
    ? pathReferences(text, config, tracked).find(file => configPattern.test(file) && file !== config) : undefined;
  const base = baseFile ? selectionRules(baseFile, read, tracked, depth + 1) : undefined;
  const has = key => own[key].values.length > 0 || own[key].computed;
  // Playwright resolves a testDir against the config that is loaded, including one spread from a base config.
  const testDir = own.testDir.values.at(-1) ?? base?.testDir;
  return {
    testDir,
    directory: testDir !== undefined ? posix.normalize(posix.join(posix.dirname(config), testDir)) : posix.dirname(config),
    testMatch: has("testMatch") ? own.testMatch : base?.testMatch ?? {values: [], computed: false},
    testIgnore: has("testIgnore") ? own.testIgnore : base?.testIgnore ?? {values: [], computed: false},
  };
}

/**
 * Specs a config selects by a directory-wide pattern. A config that names specs one by one, or computes
 * its selection, selects only through those names, which the reference walk records as mentions.
 */
export function directorySelection(config, specs, read, tracked) {
  const {directory, testMatch, testIgnore} = selectionRules(config, read, tracked);
  const relativeTo = spec => posix.relative(directory, spec);
  const wildcards = testMatch.values.filter(value => value.includes("*"));
  let selected = specs.filter(spec => directory === "." || spec.startsWith(`${directory}/`));
  if (testMatch.computed || testMatch.values.length) {
    selected = selected.filter(spec => wildcards.some(glob => globToRegExp(glob).test(relativeTo(spec))));
  }
  if (!testIgnore.computed) {
    selected = selected.filter(spec => !testIgnore.values.some(glob => globToRegExp(glob.includes("/") ? glob : `**/${glob}`).test(relativeTo(spec))));
  }
  return {directory, specs: selected};
}

/** Walk from the roots; returns the reachable texts and configs reached without a spec-file filter. */
export function walk(roots, {root = repository, tracked, packageScripts}) {
  const read = file => readFileSync(join(root, file), "utf8");
  const texts = [], configs = new Set(), filteredConfigs = new Set(), seen = new Set(), parents = new Map();
  const queue = roots.map(entry => ({...entry, file: undefined, filtered: false}));
  while (queue.length) {
    const {text, file, filtered, source} = queue.shift();
    texts.push({source, text, file});
    if (implicitDefaultConfig(text) && tracked.has("playwright.config.ts")) {
      (filtered ? filteredConfigs : configs).add("playwright.config.ts");
    }
    const references = pathReferences(text, file, tracked);
    for (const reference of references) {
      if (configPattern.test(reference)) (filtered ? filteredConfigs : configs).add(reference);
      if (!parents.has(reference)) parents.set(reference, source);
      const key = `${reference}\0${filtered}`;
      if (!readable(reference) || seen.has(key) || seen.has(`${reference}\0false`)) continue;
      seen.add(key);
      queue.push({source: reference, text: read(reference), file: reference, filtered});
    }
    for (const {name, filters} of npmScriptReferences(text)) {
      const script = packageScripts[name];
      if (script === undefined) continue;
      const narrowedRun = filtered || filters.length > 0;
      const key = `npm:${name}\0${narrowedRun}`;
      if (seen.has(key) || seen.has(`npm:${name}\0false`)) continue;
      seen.add(key);
      if (!parents.has(`npm run ${name}`)) parents.set(`npm run ${name}`, source);
      queue.push({source: `npm run ${name}`, text: script, file: undefined, filtered: narrowedRun});
      if (filters.length) queue.push({source: `npm run ${name} --`, text: filters.join(" "), file: undefined, filtered: true});
    }
  }
  for (const config of configs) filteredConfigs.delete(config);
  return {texts, configs: [...configs].sort(), filteredConfigs: [...filteredConfigs].sort(), parents};
}

/** Coverage of every Playwright spec: the sources that reach it, or none. */
export async function suiteCoverage({root = repository} = {}) {
  const files = trackedFiles(root);
  const tracked = new Set(files);
  const specs = playwrightSpecs(files);
  const packageScripts = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts ?? {};
  const roots = [...workflowRoots(root), ...await nightlyRoots(root)];
  const reached = walk(roots, {root, tracked, packageScripts});
  const read = file => readFileSync(join(root, file), "utf8");
  const coverage = new Map(specs.map(spec => [spec, new Set()]));
  const names = new Map();
  for (const spec of specs) names.set(basename(spec), [...(names.get(basename(spec)) ?? []), spec]);
  for (const {source, text, file} of reached.texts) {
    // A file name, alone or after a partial path or glob (`**/diagnostics/x.spec.ts`), names the specs whose
    // paths end that way. A bare name names every spec with that name inside the text's own tree (or anywhere,
    // for roots).
    const scope = file ? posix.dirname(file).split("/").slice(0, 2).join("/") : undefined;
    for (const [token] of text.matchAll(/[\w@./*-]*\.spec\.(?:[cm]?[jt]s|tsx)(?![\w.-])/gu)) {
      const path = token.replace(/^(?:\*\*\/|\.\/)+/u, "");
      const name = posix.basename(path);
      for (const spec of names.get(name) ?? []) {
        const local = file ? posix.relative(posix.dirname(file), spec) : undefined;
        const named = path.includes("/") ? spec === path || spec.endsWith(`/${path}`) || token === local
          : names.get(name).length === 1 || !scope || spec.startsWith(`${scope}/`);
        if (named) coverage.get(spec).add(source);
      }
    }
  }
  for (const config of reached.configs) {
    for (const spec of directorySelection(config, specs, read, tracked).specs) coverage.get(spec).add(config);
  }
  return {specs, coverage, reached};
}

export function checkAllowlist(coverage, allowlist = manualSuiteAllowlist) {
  const problems = [];
  for (const {spec, reason} of allowlist) {
    if (typeof reason !== "string" || reason.trim().length < 20) problems.push(`${spec}: give the manual-only reason`);
    if (!coverage.has(spec)) problems.push(`${spec}: allowlisted but not a Playwright spec`);
    else if (coverage.get(spec).size) problems.push(`${spec}: allowlisted but CI reaches it (${[...coverage.get(spec)].join(", ")})`);
  }
  return problems;
}

export function uncovered(coverage, allowlist = manualSuiteAllowlist) {
  const manual = new Set(allowlist.map(({spec}) => spec));
  return [...coverage].filter(([spec, sources]) => !sources.size && !manual.has(spec)).map(([spec]) => spec);
}

async function main(argv) {
  const {coverage, reached} = await suiteCoverage();
  if (argv.includes("--list")) {
    for (const [spec, sources] of coverage) console.log(`${sources.size ? "ok " : "-- "} ${spec}${sources.size ? `  <- ${[...sources].slice(0, 2).join(", ")}` : ""}`);
    console.log(`configs reached: ${reached.configs.join(", ")}`);
    if (reached.filteredConfigs.length) console.log(`configs reached only for named files: ${reached.filteredConfigs.join(", ")}`);
  }
  const why = argv.indexOf("--why");
  if (why >= 0) {
    const chain = [argv[why + 1]];
    while (reached.parents.has(chain.at(-1)) && chain.length < 40) chain.push(reached.parents.get(chain.at(-1)));
    console.log(chain.join("\n  <- "));
  }
  const problems = [...checkAllowlist(coverage), ...uncovered(coverage).map(spec => `${spec}: no PR or nightly CI command reaches this spec`)];
  for (const problem of problems) console.error(problem);
  if (problems.length) {
    console.error(`${problems.length} suite coverage problem(s). Run the spec from a PR job or the nightly tier, or allowlist it in scripts/check-suite-coverage.mjs with a manual-hardware reason.`);
    return 1;
  }
  console.log(`All ${coverage.size} Playwright specs are reachable from PR or nightly CI (${manualSuiteAllowlist.length} manual).`);
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
