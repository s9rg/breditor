import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildArgs, fixtureArgs, fixtureSources, hostedContext, parseNativeReceipt, relayManifest, rustTarget, rustToolchain,
  selectTestExecutable, testName, testTarget, workflowPath,
} from "./candidate-release/storage-filesystem-rehearsal.mjs";

const readWorkflow = path => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));

test("the standalone workflow has only the manual Linux x64 route and retains the compact evidence", () => {
  const workflow = readWorkflow(workflowPath);
  const candidate = readWorkflow(".github/workflows/candidate-qualification.yml");
  const [job] = Object.values(workflow.jobs);
  const [checkout, node, prepare, fixture, retention] = job.steps;
  assert.deepEqual(workflow.on, { workflow_dispatch: {} });
  assert.deepEqual(workflow.permissions, { contents: "read" });
  assert.deepEqual(Object.keys(workflow.jobs), ["rehearse"]);
  assert.equal(job.if, "${{ github.event_name == 'workflow_dispatch' }}");
  assert.equal(job["runs-on"], "ubuntu-24.04");
  for (const step of [checkout, node, retention]) {
    assert.ok(candidate.jobs.qualify.steps.some(row => row.uses === step.uses));
  }
  assert.equal(checkout.with["persist-credentials"], false);
  assert.equal(node.with["node-version"], "22.14.0");
  assert.equal(prepare.run, `rustup toolchain install ${rustToolchain} --profile minimal\n` +
    `cargo +${rustToolchain} fetch --locked --manifest-path ${relayManifest}`);
  assert.equal(fixture.run, "node scripts/check-hosted-storage-filesystems.mjs");
  assert.equal(fixture.env.CARGO_NET_OFFLINE, "true");
  assert.deepEqual(retention.with.path.split("\n"), [
    "target/storage-filesystem-rehearsal/result.json", "target/storage-filesystem-rehearsal/receipt.json",
    "target/storage-filesystem-rehearsal/fixture.log",
  ]);
  assert.ok(!JSON.stringify(candidate).includes("storage-filesystem-rehearsal"));
  assert.deepEqual(buildArgs, [
    `+${rustToolchain}`, "test", "--manifest-path", relayManifest, "--locked", "--offline", "--release",
    "--target", rustTarget, "--features", "server", "--test", testTarget, "--no-run", "--quiet", "--message-format=json",
  ]);
  assert.deepEqual(fixtureArgs, [testName, "--ignored", "--exact", "--nocapture"]);
});

test("runner context binds this manual job, workflow and exact source", () => {
  const repository = "owner/project";
  const commit = "a".repeat(40);
  const ref = "refs/heads/main";
  const env = {
    GITHUB_REPOSITORY: repository, GITHUB_REF: ref, GITHUB_SHA: commit,
    GITHUB_WORKFLOW_SHA: commit, GITHUB_WORKFLOW_REF: `${repository}/${workflowPath}@${ref}`,
    GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_JOB: "rehearse", GITHUB_RUN_ID: "567", GITHUB_RUN_ATTEMPT: "1",
    RUNNER_OS: "Linux", RUNNER_ARCH: "X64", RUNNER_ENVIRONMENT: "github-hosted",
  };
  assert.equal(hostedContext(env).commit, commit);
  for (const [field, value] of [
    ["GITHUB_EVENT_NAME", "schedule"], ["GITHUB_JOB", "qualify"], ["RUNNER_ENVIRONMENT", "self-hosted"],
    ["RUNNER_OS", "macOS"], ["RUNNER_ARCH", "ARM64"], ["GITHUB_WORKFLOW_REF", `${repository}/other@${ref}`],
    ["GITHUB_WORKFLOW_SHA", "b".repeat(40)], ["GITHUB_RUN_ATTEMPT", "0"],
  ]) {
    assert.throws(() => hostedContext({ ...env, [field]: value }), { name: "AssertionError" }, field);
  }
});

test("Cargo output must identify exactly the intended integration test under its own build target", () => {
  const root = "/workspace/breditor";
  const target = `${root}/target/storage-filesystem-rehearsal/build-target`;
  const artifact = {
    reason: "compiler-artifact", manifest_path: `${root}/${relayManifest}`,
    target: { name: testTarget, kind: ["test"], src_path: `${root}/${fixtureSources[0]}` },
    profile: { test: true }, executable: `${target}/${rustTarget}/release/deps/server_room_backups-1234`,
  };
  const use = (...rows) => selectTestExecutable(rows.map(row => JSON.stringify(row)).join("\n"), root, target);
  assert.equal(use({ reason: "compiler-message" }, artifact), artifact.executable);
  assert.throws(() => use(), /exactly one Cargo integration-test/);
  assert.throws(() => use(artifact, artifact), /exactly one Cargo integration-test/);
  assert.throws(() => use({ ...artifact, executable: "/tmp/lookalike" }), /escaped the isolated build target/);
  assert.throws(() => use({ ...artifact, executable: `${target}-lookalike/test` }), /escaped the isolated build target/);
  assert.throws(() => use({ ...artifact, target: { ...artifact.target, src_path: `${root}/other.rs` } }));
});

test("the exact native receipt proves a single successful test on the selected devices", () => {
  const devices = { data: 18, backup: 42 };
  const digest = Array.from({ length: 32 }, (_, index) => index);
  const native = {
    format: "breditor/joined-restore-filesystem-rehearsal", formatVersion: 1, devices,
    archiveBytes: 14968, archiveSha256: digest, selectedCutSha256: digest, completionSha256: digest,
  };
  const log = (...rows) => `\nrunning 1 test\n${rows.map(row => JSON.stringify(row)).join("\n")}\n` +
    `test ${testName} ... ok\n\ntest result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 41 filtered out\n`;
  assert.equal(parseNativeReceipt(log(native), devices), `${JSON.stringify(native)}\n`);
  assert.throws(() => parseNativeReceipt(log(native), { ...devices, backup: devices.data }), /different devices/);
  assert.throws(() => parseNativeReceipt(log({ ...native, devices: { ...devices, backup: 43 } }), devices), /devices differ/);
  assert.throws(() => parseNativeReceipt(log(), devices), /one structured native receipt/);
  assert.throws(() => parseNativeReceipt(log(native, native), devices), /one structured native receipt/);
  assert.throws(() => parseNativeReceipt(log({ ...native, completionSha256: [256, ...digest.slice(1)] }), devices), /Invalid completionSha256/);
  assert.throws(() => parseNativeReceipt(log(native).replace("1 passed", "0 passed"), devices), /one passing native test/);
  assert.throws(() => parseNativeReceipt(log(native).replace(testName, "wrong_test"), devices), /did not report success/);

  const requirePublishedLog = { requirePublishedLog: true };
  assert.throws(() => parseNativeReceipt(log(native), devices, requirePublishedLog), /after publishing the room log/);
  const interruption = {
    stage: "room-log-published", assetWriteDenied: true, completeAssets: 0, completionRecord: false,
    publishedLogBytes: 703, publishedLogSha256: digest,
  };
  const afterPublication = { ...native, formatVersion: 2, interruption };
  assert.equal(parseNativeReceipt(log(afterPublication), devices, requirePublishedLog), `${JSON.stringify(afterPublication)}\n`);
  for (const change of [
    { stage: "reservation" }, { assetWriteDenied: false }, { completeAssets: 1 }, { completionRecord: true },
  ]) {
    const row = { ...afterPublication, interruption: { ...interruption, ...change } };
    assert.throws(() => parseNativeReceipt(log(row), devices, requirePublishedLog), /published room log with denied raster/);
  }
  for (const publishedLogBytes of [0, native.archiveBytes]) {
    const row = { ...afterPublication, interruption: { ...interruption, publishedLogBytes } };
    assert.throws(() => parseNativeReceipt(log(row), devices, requirePublishedLog), /published room log size/);
  }
  const malformed = { ...afterPublication, interruption: { ...interruption, publishedLogSha256: [256] } };
  assert.throws(() => parseNativeReceipt(log(malformed), devices, requirePublishedLog), /Invalid publishedLogSha256/);

  const requireRasterPrefix = { requireRasterPrefix: true };
  for (const older of [native, afterPublication]) {
    assert.throws(() => parseNativeReceipt(log(older), devices, requireRasterPrefix), /resumption of a staged raster prefix/);
  }
  const interruptedRaster = {
    ...interruption, stage: "raster-record-append", completeAssets: 1,
    publishedRasterRecordBytes: 821, publishedRasterRecordSha256: digest,
    seededRasterPrefixBytes: 430, seededRasterPrefixSha256: digest,
    completedStagedRasterBytes: 860, completedStagedRasterSha256: digest,
  };
  const withRasterPrefix = { ...native, formatVersion: 3, interruption: interruptedRaster };
  assert.equal(parseNativeReceipt(log(withRasterPrefix), devices, requireRasterPrefix), `${JSON.stringify(withRasterPrefix)}\n`);
  const changedRaster = change => log({ ...withRasterPrefix, interruption: { ...interruptedRaster, ...change } });
  assert.throws(() => parseNativeReceipt(changedRaster({ completeAssets: 0 }), devices, requireRasterPrefix), /one published raster/);
  assert.throws(() => parseNativeReceipt(changedRaster({ stage: "room-log-published" }), devices, requireRasterPrefix), /denied append/);
  assert.throws(() => parseNativeReceipt(changedRaster({ seededRasterPrefixBytes: 860 }), devices, requireRasterPrefix), /shorter/);
  assert.throws(() => parseNativeReceipt(changedRaster({ seededRasterPrefixSha256: [1] }), devices, requireRasterPrefix), /Invalid seededRasterPrefixSha256/);
});
