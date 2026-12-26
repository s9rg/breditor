import assert from "node:assert/strict";
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {assertArchiveEntries,consumerManifest,consumerTsconfig,frameworkConsumerLock,frameworkExamples,isInside,lockedTools,missingDependencies,packedPackages,repository,validateFrameworkBrowserReport} from "./check-framework-examples-installed.mjs";

test("every framework example is packed into a consumer that depends only on archives for the SDK", () => {
  const archives = Object.fromEntries(packedPackages.map((name) => [name, `/tmp/archives/${name.replace("@breditor/", "")}.tgz`]));
  const tools = {typescript: "7.0.2", vite: "8.2.2", "@types/node": "26.4.1"};
  for (const name of frameworkExamples) {
    const example = JSON.parse(readFileSync(join(repository, "examples", name, "package.json"), "utf8"));
    const manifest = consumerManifest(example, archives, tools);
    for (const packageName of packedPackages) assert.equal(manifest.dependencies[packageName], `file:${archives[packageName]}`);
    assert.ok(Object.values(manifest.dependencies).every((spec) => !/^(workspace:|link:)/.test(spec)));
    assert.deepEqual({...manifest.devDependencies, ...tools}, manifest.devDependencies);
    assert.equal(example.dependencies["@breditor/editor"], "0.3.0-rc.1", "the source manifest is not mutated");
    assert.equal(consumerTsconfig(JSON.parse(readFileSync(join(repository, "examples", name, "tsconfig.json"), "utf8"))).extends, "../tsconfig.base.json");
  }
  assert.throws(() => consumerManifest({name: "x", dependencies: {}}, {}, tools), /must depend on @breditor\/editor/);
  assert.throws(() => consumerTsconfig({extends: "./other.json"}), /workspace base/);
});

test("tools use the exact workspace-locked versions", () => {
  const root = JSON.parse(readFileSync(join(repository, "package.json"), "utf8"));
  const lock = JSON.parse(readFileSync(join(repository, "package-lock.json"), "utf8"));
  const tools = lockedTools(root, lock);
  assert.equal(tools.vite, root.devDependencies.vite);
  assert.equal(tools.typescript, root.devDependencies.typescript);
  assert.match(tools["@types/node"], /^\d+\.\d+\.\d+$/);
  assert.throws(() => lockedTools(root, {packages: {}}), /not in the workspace lockfile/);
});

test("framework consumers seed the exact registry artifacts and keep development tools separate", () => {
  const root = JSON.parse(readFileSync(join(repository, "package.json"), "utf8"));
  const producer = JSON.parse(readFileSync(join(repository, "package-lock.json"), "utf8"));
  const example = JSON.parse(readFileSync(join(repository, "examples/react-sdk/package.json"), "utf8"));
  const archives = Object.fromEntries(packedPackages.map(name => [name, `/tmp/${name.replace("@breditor/", "")}.tgz`]));
  const manifest = consumerManifest(example, archives, lockedTools(root, producer));
  const lock = frameworkConsumerLock(manifest, producer, archives);
  assert.deepEqual(lock.packages[""].dependencies, manifest.dependencies);
  assert.deepEqual(lock.packages[""].devDependencies, manifest.devDependencies);
  assert.deepEqual(lock.packages["node_modules/rolldown"], producer.packages["node_modules/rolldown"]);
  assert.ok(!Object.values(lock.packages).some(entry => entry.link));
  assert.throws(() => frameworkConsumerLock({...manifest, dependencies: {...manifest.dependencies, react: "0.0.0"}}, producer, archives), /differs from producer lock: react/);
});

test("framework evidence requires every example in every browser even when total counts match", () => {
  const projects = ["chromium", "firefox", "webkit"];
  const browser = project => ({projectName: project, projectId: project, expectedStatus: "passed", status: "expected", results: [{status: "passed"}]});
  const output = {
    errors: [],
    stats: {expected: frameworkExamples.length * projects.length, skipped: 0, unexpected: 0, flaky: 0},
    suites: [{
      file: "examples.spec.ts",
      specs: frameworkExamples.map(id => ({id, tags: [id], tests: projects.map(browser)})),
    }],
  };
  assert.deepEqual(validateFrameworkBrowserReport(output, output), {count: frameworkExamples.length * projects.length, projects});
  const react = output.suites[0].specs.find(spec => spec.id === "react-sdk");
  react.tests.pop();
  output.suites[0].specs.push({id: "extra-react", tags: ["react-sdk"], tests: [browser("chromium")]});
  assert.throws(() => validateFrameworkBrowserReport(output, output), /omitted react-sdk in webkit/);
});

test("an archive without its built root entry is refused", () => {
  const manifest = {exports: {".": {types: "./dist/index.d.ts", import: "./dist/index.js"}}};
  assertArchiveEntries("@breditor/editor", manifest, ["package.json", "dist/index.d.ts", "dist/index.js"]);
  assert.throws(() => assertArchiveEntries("@breditor/editor", manifest, ["package.json", "README.md"]), /lacks dist\/index\.d\.ts; build the package first/);
  assertArchiveEntries("legacy", {main: "./index.js"}, ["index.js"]);
  assert.throws(() => assertArchiveEntries("none", {}, []), /declares no root entry/);
});

test("path containment and dependency presence", () => {
  assert.equal(isInside("/a/b/c", "/a/b"), true);
  assert.equal(isInside("/a/b", "/a/b"), true);
  assert.equal(isInside("/a/bc", "/a/b"), false);
  assert.equal(isInside("/x", "/a/b"), false);
  const consumer = mkdtempSync(join(tmpdir(), "breditor-framework-consumer-test-"));
  try {
    mkdirSync(join(consumer, "node_modules/@breditor/editor"), {recursive: true});
    writeFileSync(join(consumer, "node_modules/@breditor/editor/package.json"), "{}");
    assert.deepEqual(missingDependencies(consumer, {dependencies: {"@breditor/editor": "file:x"}, devDependencies: {vite: "8.2.2"}}), ["vite"]);
  } finally {
    rmSync(consumer, {recursive: true, force: true});
  }
});
