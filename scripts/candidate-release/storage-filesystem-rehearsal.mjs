import assert from "node:assert/strict";
import { isAbsolute, relative, resolve } from "node:path";

export const workflowPath = ".github/workflows/storage-filesystem-rehearsal.yml";
export const rustToolchain = "1.98.0";
export const rustTarget = "x86_64-unknown-linux-gnu";
export const relayManifest = "experiments/relay/Cargo.toml";
export const testTarget = "server_room_backups";
export const testName = "joined_restore_on_selected_filesystems";
export const fixtureSources = [
  `experiments/relay/tests/${testTarget}.rs`,
  "experiments/relay/tests/support/server_recovery_publication.rs",
  "experiments/relay/tests/support/server_recovery_rehearsal.rs",
];
export function buildArgsFor(target) {
  return [
    `+${rustToolchain}`, "test", "--manifest-path", relayManifest, "--locked", "--offline", "--release",
    "--target", target, "--features", "server", "--test", testTarget, "--no-run", "--quiet", "--message-format=json",
  ];
}
export const buildArgs = buildArgsFor(rustTarget);
export const fixtureArgs = [testName, "--ignored", "--exact", "--nocapture"];

export function hostedContext(env) {
  const {
    GITHUB_REPOSITORY: repository, GITHUB_REF: ref, GITHUB_SHA: commit, GITHUB_WORKFLOW_REF: workflow,
    GITHUB_WORKFLOW_SHA: workflowCommit, GITHUB_EVENT_NAME: event, GITHUB_JOB: job,
    GITHUB_RUN_ID: runId, GITHUB_RUN_ATTEMPT: runAttempt, RUNNER_OS: os, RUNNER_ARCH: arch,
    RUNNER_ENVIRONMENT: runner,
  } = env;
  assert.match(repository ?? "", /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i, "Invalid hosted repository");
  assert.match(ref ?? "", /^refs\/(?:heads|tags)\/[^\s]+$/, "Invalid hosted ref");
  assert.match(commit ?? "", /^[a-f0-9]{40}$/, "Invalid hosted commit");
  assert.equal(workflowCommit, commit, "The workflow and selected source must share one commit");
  assert.equal(workflow, `${repository}/${workflowPath}@${ref}`, "Unexpected workflow identity");
  assert.deepEqual([event, job, runner, os, arch], ["workflow_dispatch", "rehearse", "github-hosted", "Linux", "X64"],
    "The rehearsal requires its manual GitHub-hosted Linux x64 job");
  for (const value of [runId, runAttempt]) assert.match(value ?? "", /^[1-9][0-9]{0,19}$/, "Invalid run identity");
  return { repository, ref, commit, workflow, event, job, runId, runAttempt, runner, os, arch };
}

export function selectTestExecutable(log, root, target) {
  const artifacts = log.split("\n")
    .filter(line => line.startsWith("{"))
    .map(line => JSON.parse(line))
    .filter(row => row.reason === "compiler-artifact" && row.target?.name === testTarget && row.profile?.test);
  assert.equal(artifacts.length, 1, "Expected exactly one Cargo integration-test executable");
  const [artifact] = artifacts;
  assert.deepEqual(artifact.target.kind, ["test"]);
  assert.equal(artifact.manifest_path, resolve(root, relayManifest));
  assert.equal(artifact.target.src_path, resolve(root, fixtureSources[0]));
  assert.ok(typeof artifact.executable === "string" && isAbsolute(artifact.executable), "Missing test executable");
  const entry = relative(target, artifact.executable);
  assert.ok(entry && !isAbsolute(entry) && entry.split("/")[0] !== "..", "Test executable escaped the isolated build target");
  return artifact.executable;
}

function checkDigest(digest, name) {
  assert.ok(Array.isArray(digest) && digest.length === 32 &&
    digest.every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 255), `Invalid ${name}`);
}

function checkInterruption(interruption, archiveBytes, hasRasterPrefix) {
  const { stage, assetWriteDenied, completeAssets, completionRecord, publishedLogBytes, publishedLogSha256, ...raster } = interruption;
  const expected = hasRasterPrefix ? ["raster-record-append", true, 1, false] : ["room-log-published", true, 0, false];
  assert.deepEqual([stage, assetWriteDenied, completeAssets, completionRecord], expected,
    hasRasterPrefix ? "Expected one published raster and denied append before completion" :
      "Expected a published room log with denied raster copying and no completion record");
  assert.ok(Number.isSafeInteger(publishedLogBytes) && publishedLogBytes > 0 && publishedLogBytes < archiveBytes,
    "Invalid published room log size");
  checkDigest(publishedLogSha256, "publishedLogSha256");
  if (!hasRasterPrefix) {
    assert.deepEqual(raster, {}, "Unexpected interruption receipt fields");
    return;
  }

  const {
    publishedRasterRecordBytes, publishedRasterRecordSha256, seededRasterPrefixBytes, seededRasterPrefixSha256,
    completedStagedRasterBytes, completedStagedRasterSha256, ...extra
  } = raster;
  assert.deepEqual(extra, {}, "Unexpected raster prefix receipt fields");
  for (const bytes of [publishedRasterRecordBytes, seededRasterPrefixBytes, completedStagedRasterBytes]) {
    assert.ok(Number.isSafeInteger(bytes) && bytes > 0 && bytes < archiveBytes, "Invalid raster record or prefix size");
  }
  assert.ok(seededRasterPrefixBytes < completedStagedRasterBytes, "The staged prefix must be shorter than its completed raster record");
  checkDigest(publishedRasterRecordSha256, "publishedRasterRecordSha256");
  checkDigest(seededRasterPrefixSha256, "seededRasterPrefixSha256");
  checkDigest(completedStagedRasterSha256, "completedStagedRasterSha256");
}

export function parseNativeReceipt(log, devices, {
  requirePublishedLog = false, requireRasterPrefix = false, requireDistinctDevices = true,
} = {}) {
  assert.ok([devices.data, devices.backup].every(device => Number.isSafeInteger(device) && device >= 0),
    "The scratch roots must report valid device IDs");
  if (requireDistinctDevices) {
    assert.notEqual(devices.data, devices.backup, "The data and backup scratch roots must use different devices");
  }
  assert.ok(log.includes(`\ntest ${testName} ... ok\n`), "The selected native fixture did not report success");
  assert.match(log, /^test result: ok\. 1 passed; 0 failed; 0 ignored;/m, "Expected one passing native test");
  const rows = log.split("\n").filter(line => line.startsWith("{"));
  assert.equal(rows.length, 1, "Expected one structured native receipt");
  const [encoded] = rows;
  const receipt = JSON.parse(encoded);
  assert.equal(receipt.format, "breditor/joined-restore-filesystem-rehearsal");
  assert.ok([1, 2, 3].includes(receipt.formatVersion), "Unknown native receipt version");
  const afterPublication = receipt.formatVersion >= 2;
  const hasRasterPrefix = receipt.formatVersion === 3;
  assert.ok(!requirePublishedLog || afterPublication, "The hosted fixture must verify resumption after publishing the room log");
  assert.ok(!requireRasterPrefix || hasRasterPrefix, "The hosted fixture must verify resumption of a staged raster prefix");
  const fields = [
    "archiveBytes", "archiveSha256", "completionSha256", "devices", "format", "formatVersion", "selectedCutSha256",
  ];
  if (afterPublication) fields.push("interruption");
  assert.deepEqual(Object.keys(receipt).sort(), fields.sort());
  assert.ok(Number.isSafeInteger(receipt.archiveBytes) && receipt.archiveBytes > 0, "Invalid archive size");
  for (const field of ["archiveSha256", "selectedCutSha256", "completionSha256"]) {
    checkDigest(receipt[field], field);
  }
  if (afterPublication) {
    checkInterruption(receipt.interruption, receipt.archiveBytes, hasRasterPrefix);
  }
  assert.deepEqual(receipt.devices, devices, "Native receipt devices differ from the allocated scratch roots");
  return `${encoded}\n`;
}
