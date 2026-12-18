// Every Rust integration test file must run in at least one PR CI `cargo test` command.
// Most core test files are gated with `#![cfg(feature = ...)]`; without a command that enables
// those features they compile to zero tests and pass silently. This contract reads the commands
// from the PR workflow (through scripts/rust-commit-checks.mjs), works out which features each
// command enables per package, and evaluates every test file's crate-level cfg against them.
import assert from "node:assert/strict";
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {dirname, join, resolve} from "node:path";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {commandsFor, rustWorkspaces} from "./rust-commit-checks.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = file => readFileSync(resolve(root, file), "utf8");
// The Linux runner PR CI uses.
const target = {unix: true, windows: false, test: true, debug_assertions: true,
  target_os: "linux", target_family: "unix", target_arch: "x86_64", target_pointer_width: "64"};

/** Minimal Cargo.toml reader: [package] name, [features], [workspace] members, [[test]] tables. */
export function parseManifest(text) {
  const manifest = {name: undefined, features: {}, members: undefined, tests: [], autotests: true};
  let section = "", current;
  const lines = text.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    let line = lines[index].replace(/\s+#.*$/u, "").trim();
    if (!line || line.startsWith("#")) continue;
    const header = /^\[\[?([^\]]+)\]\]?$/u.exec(line);
    if (header) {
      section = line.startsWith("[[") ? `[[${header[1]}]]` : header[1];
      if (section === "[[test]]") manifest.tests.push(current = {});
      continue;
    }
    const pair = /^([\w-]+|"[^"]+")\s*=\s*(.*)$/u.exec(line);
    if (!pair) continue;
    let value = pair[2];
    // Join multi-line arrays.
    while (value.startsWith("[") && (value.match(/\[/gu) ?? []).length > (value.match(/\]/gu) ?? []).length) {
      index += 1;
      value += ` ${lines[index].replace(/\s+#.*$/u, "").trim()}`;
    }
    const key = pair[1].replace(/"/gu, "");
    const strings = () => [...value.matchAll(/"([^"]*)"/gu)].map(match => match[1]);
    if (section === "package" && key === "name") manifest.name = strings()[0];
    if (section === "package" && key === "autotests") manifest.autotests = value !== "false";
    if (section === "features") manifest.features[key] = strings();
    if (section === "workspace" && key === "members") manifest.members = strings();
    if (section === "[[test]]") current[key] = value.startsWith("[") ? strings() : value.startsWith("\"") ? strings()[0] : value;
  }
  return manifest;
}

/** Evaluate a cfg predicate such as `all(feature = "server", unix)`. */
export function evaluateCfg(source, features) {
  const tokens = source.match(/"[^"]*"|[\w-]+|[(),=]/gu) ?? [];
  let at = 0;
  const next = () => tokens[at++];
  const predicate = () => {
    const name = next();
    if (tokens[at] === "=") {
      next();
      const value = JSON.parse(next());
      if (name === "feature") return features.has(value);
      assert.ok(name in target, `unknown cfg key ${name} in ${source}`);
      return target[name] === value;
    }
    if (tokens[at] === "(") {
      next();
      const values = [];
      while (tokens[at] !== ")") {
        values.push(predicate());
        if (tokens[at] === ",") next();
      }
      next();
      if (name === "all") return values.every(Boolean);
      if (name === "any") return values.some(Boolean);
      if (name === "not") return assert.equal(values.length, 1, source) ?? !values[0];
      throw new Error(`unknown cfg operator ${name} in ${source}`);
    }
    assert.ok(name in target, `unknown cfg name ${name} in ${source}`);
    return target[name] === true;
  };
  const result = predicate();
  assert.equal(at, tokens.length, `unparsed cfg ${source}`);
  return result;
}

/** The crate-level cfgs of a test file, following `#[path]` shims into the file they include. */
export function crateCfgs(file) {
  const text = readFileSync(file, "utf8");
  const cfgs = [...text.matchAll(/^#!\[cfg\((.*)\)\]\s*$/gmu)].map(match => match[1]);
  for (const match of text.matchAll(/^#\[path = "([^"]+)"\]\s*\n\s*mod \w+;/gmu)) {
    cfgs.push(...crateCfgs(resolve(dirname(file), match[1])));
  }
  return cfgs;
}

const packages = new Map();
function cargoPackage(directory) {
  if (!packages.has(directory)) packages.set(directory, {directory, ...parseManifest(read(join(directory, "Cargo.toml")))});
  return packages.get(directory);
}

/** Close a feature set over the package's own feature table. */
function enabled(manifest, requested) {
  const features = new Set();
  const pending = [...requested];
  while (pending.length) {
    const feature = pending.pop();
    if (features.has(feature) || feature.startsWith("dep:") || feature.includes("/")) continue;
    assert.ok(feature in manifest.features, `${manifest.name} has no feature ${feature}`);
    features.add(feature);
    pending.push(...manifest.features[feature]);
  }
  return features;
}

/** What one `cargo test` argument list runs: the packages and features it tests them with. */
export function testScope(args) {
  assert.equal(args[0], "test");
  const options = args.slice(1, args.includes("--") ? args.indexOf("--") : args.length);
  const value = flag => options[options.indexOf(flag) + 1];
  const manifestPath = value("--manifest-path");
  const directory = dirname(manifestPath);
  const top = parseManifest(read(manifestPath));
  // A target filter (--lib, --test NAME, ...) narrows which test files run.
  const onlyTests = options.flatMap((option, index) => option === "--test" ? [options[index + 1]] : []);
  const narrowed = options.some(option => ["--lib", "--bins", "--bin", "--test", "--tests", "--examples", "--doc"].includes(option));
  assert.ok(!options.includes("-p") && !options.includes("--package") && !options.includes("--exclude"), "add package selection support here first");
  const directories = top.members && options.includes("--workspace") ? top.members.map(member => join(directory, member))
    : top.members && !top.name ? top.members.map(member => join(directory, member)) : [directory];
  const requested = options.includes("--features") ? value("--features").split(/[ ,]+/u) : [];
  return directories.map(packageDirectory => {
    const manifest = cargoPackage(packageDirectory);
    const features = enabled(manifest, [
      ...(options.includes("--no-default-features") ? [] : manifest.features.default ?? []),
      ...(options.includes("--all-features") ? Object.keys(manifest.features) : requested),
    ]);
    return {directory: packageDirectory, features, includes: name => !narrowed || options.includes("--tests") || onlyTests.includes(name)};
  });
}

/** Every integration test file of every Cargo package under crates/ and experiments/. */
export function rustTestFiles() {
  const files = [];
  for (const parent of ["crates", "experiments"]) {
    for (const entry of readdirSync(resolve(root, parent), {withFileTypes: true})) {
      const directory = join(parent, entry.name);
      if (!entry.isDirectory() || !existsSync(resolve(root, directory, "Cargo.toml")) || !existsSync(resolve(root, directory, "tests"))) continue;
      const manifest = cargoPackage(directory);
      assert.ok(manifest.autotests, `${directory} turns off test discovery; extend this contract first`);
      for (const file of readdirSync(resolve(root, directory, "tests"))) {
        if (!file.endsWith(".rs")) continue;
        const name = file.slice(0, -3);
        const declared = manifest.tests.find(row => row.path === `tests/${file}` || (!row.path && row.name === name)) ?? {};
        assert.notEqual(declared.test, "false", `${directory}/tests/${file} is declared test = false`);
        files.push({directory, file: join(directory, "tests", file), name: declared.name ?? name,
          requiredFeatures: declared["required-features"] ?? [], cfgs: crateCfgs(resolve(root, directory, "tests", file))});
      }
    }
  }
  return files;
}

/** The `cargo test` argument lists PR CI runs, read from the workflow matrix. */
export function pullRequestTestCommands() {
  const workflow = JSON.parse(read(".github/workflows/pr-checks.yml"));
  const job = workflow.jobs["rust-checks"];
  assert.ok(job.steps.some(step => step.run === "node scripts/rust-commit-checks.mjs --workspace ${{ matrix.workspace }}"));
  assert.equal(job.if, undefined, "the Rust test matrix must run on every PR");
  return job.strategy.matrix.workspace.map(id => {
    const workspace = rustWorkspaces.find(row => row.id === id);
    assert.ok(workspace, id);
    return {id, args: commandsFor(workspace).find(([command, args]) => command === "cargo" && args[0] === "test")[1]};
  });
}

export function uncoveredRustTests(commands, files = rustTestFiles()) {
  const scopes = commands.flatMap(({id, args}) => testScope(args).map(scope => ({id, ...scope})));
  return files.filter(file => !scopes.some(scope => scope.directory === file.directory && scope.includes(file.name)
    && file.requiredFeatures.every(feature => scope.features.has(feature))
    && file.cfgs.every(cfg => evaluateCfg(cfg, scope.features)))).map(file => file.file);
}

test("the cfg reader understands the predicates the test files use", () => {
  const features = new Set(["server"]);
  assert.equal(evaluateCfg('all(feature = "server", unix)', features), true);
  assert.equal(evaluateCfg('all(not(target_arch = "wasm32"), feature = "experimental-nested-lists")', features), false);
  assert.equal(evaluateCfg('not(target_arch = "wasm32")', features), true);
  assert.equal(evaluateCfg('any(windows, feature = "server")', features), true);
  assert.throws(() => evaluateCfg('sanitize = "address"', features), /unknown cfg key/u);
});

test("every Rust integration test file runs in some PR CI cargo test command", () => {
  const files = rustTestFiles();
  // A sanity floor: the scan found the suites, including the feature-gated core files.
  assert.ok(files.length > 400, `${files.length} test files`);
  assert.ok(files.filter(file => file.cfgs.length).length > 100);
  assert.ok(files.some(file => file.file === "experiments/collaboration/tests/shared_v6_templates.rs"));
  assert.deepEqual(uncoveredRustTests(pullRequestTestCommands(), files), []);
});

test("the contract would catch feature-gated files that only compile to zero tests", () => {
  const commands = pullRequestTestCommands().filter(({id}) => id !== "root-features");
  const missing = uncoveredRustTests(commands);
  assert.ok(missing.includes("crates/breditor-core/tests/rich_templates_v6.rs"));
  assert.ok(missing.includes("crates/breditor-wasm/tests/rich_editor.rs"));
  assert.ok(missing.includes("crates/breditor-wasm/tests/nested_projection_format_property_contract.rs"));
  assert.ok(!missing.includes("crates/breditor-core/tests/unicode_boundaries.rs"));
  // Relay files gated on `server` need the relay command's --features server.
  const relayless = uncoveredRustTests(pullRequestTestCommands().filter(({id}) => id !== "relay"));
  assert.ok(relayless.includes("experiments/relay/tests/deployment_fence.rs"));
  // The research mirrors include the canonical files and inherit their cfgs.
  const mirrorless = uncoveredRustTests(pullRequestTestCommands().filter(({id}) => id !== "research-collaboration"));
  assert.ok(mirrorless.includes("experiments/collaboration/tests/shared_v6_templates.rs"));
});
