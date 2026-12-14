/** Run the disposable joined restore with the operator's independently retained target selections. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  accessSync, closeSync, constants, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync,
  realpathSync, statfsSync, statSync, writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { nativeExecutableEvidence, saveEvidence, sourceEvidence } from "./candidate-release/evidence.mjs";
import { executeCandidateStage } from "./candidate-release/process.mjs";
import { buildArgsFor, fixtureArgs, parseNativeReceipt, rustToolchain, selectTestExecutable } from "./candidate-release/storage-filesystem-rehearsal.mjs";

const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const roles = ["data", "backup"];
const evidenceFiles = ["fixture.log", "receipt.json", "result.json"];
const fileLimit = 16 * 1024;
const evidenceFormat = "breditor/target-storage-rehearsal";
const evidenceScope = "Disposable joined storage fixture on operator-selected scratch filesystems";
const sha256 = /^[a-f0-9]{64}$/u;
const artifact = (path, bytes) => ({ path, bytes: bytes.length, sha256: sha(bytes) });
const integer = value => Number.isSafeInteger(value) && value >= 0;

function fields(value, expected, label) {
  assert.ok(value && typeof value === "object" && !Array.isArray(value), `Invalid ${label}`);
  assert.deepEqual(Object.keys(value).sort(), [...expected].sort(), `Unexpected ${label} fields`);
}

function absolute(path, label) {
  assert.ok(typeof path === "string" && isAbsolute(path), `Expected absolute ${label} path`);
}

function readExpected(path) {
  const stat = statSync(path);
  assert.ok(stat.isFile() && stat.size > 0 && stat.size <= fileLimit, "Select a small target expectations JSON file");
  const bytes = readFileSync(path);
  assert.equal(bytes.length, stat.size, "Target expectations changed while reading");
  const value = JSON.parse(bytes);
  fields(value, ["sourceCommit", "account", "scratch", "relay", "fixture"], "target expectations");
  assert.match(value.sourceCommit, /^[a-f0-9]{40}$/u, "Select an exact candidate commit");
  fields(value.account, ["uid", "gid"], "service account");
  assert.ok(integer(value.account.uid) && integer(value.account.gid), "Select numeric service account IDs");
  fields(value.scratch, roles, "scratch roots");
  for (const role of roles) {
    const root = value.scratch[role];
    fields(root, ["path", "device", "filesystemType"], `${role} scratch root`);
    absolute(root.path, `${role} scratch root`);
    assert.ok(integer(root.device) && Number.isSafeInteger(root.filesystemType), `Invalid ${role} filesystem identity`);
  }
  for (const role of ["relay", "fixture"]) {
    const executable = value[role];
    fields(executable, ["path", "sha256"], `${role} executable`);
    absolute(executable.path, `${role} executable`);
    assert.match(executable.sha256, sha256, `Invalid ${role} executable SHA-256`);
  }
  return { value, sha256: sha(bytes), bytes: bytes.length };
}

function observeExecutable(expected, role) {
  const path = realpathSync(expected.path);
  const stat = () => statSync(path, { bigint: true });
  const before = stat();
  if (role === "fixture") {
    assert.equal(before.mode & 0o6000n, 0n, "The fixture executable must inherit the current account");
  }
  const { sha256, bytes } = nativeExecutableEvidence(dirname(path), basename(path));
  assert.equal(sha256, expected.sha256, `${role} executable differs from the retained digest`);
  const after = stat();
  for (const key of ["dev", "ino", "uid", "gid", "mode", "size", "mtimeNs", "ctimeNs"]) {
    assert.equal(after[key], before[key], `${role} executable changed while hashing`);
  }
  assert.equal(realpathSync(expected.path), path, `${role} executable path changed while hashing`);
  return {
    path, bytes, sha256, device: String(before.dev), inode: String(before.ino),
    uid: Number(before.uid), gid: Number(before.gid), mode: Number(before.mode & 0o7777n),
  };
}

function observeScratch(expected, role) {
  const path = realpathSync(expected.path);
  assert.equal(path, expected.path, `Use the independently selected canonical ${role} scratch path`);
  const info = statSync(path, { bigint: true });
  assert.ok(info.isDirectory(), `Expected an existing ${role} scratch directory`);
  const device = Number(info.dev);
  const filesystemType = statfsSync(path).type;
  assert.deepEqual([device, filesystemType], [expected.device, expected.filesystemType], `${role} scratch filesystem differs from the selection`);
  return {
    path, device, filesystemType, inode: String(info.ino), uid: Number(info.uid), gid: Number(info.gid),
    mode: Number(info.mode & 0o7777n),
  };
}

function observe(root, expected) {
  const account = { uid: process.geteuid?.(), gid: process.getegid?.() };
  assert.deepEqual(account, expected.account, "Run the rehearsal under the selected service account");
  const source = sourceEvidence(root);
  assert.equal(source.commit, expected.sourceCommit, "The checkout differs from the retained candidate commit");
  assert.equal(source.dirty, false, "Run the rehearsal from the clean candidate checkout");
  const scratch = Object.fromEntries(roles.map(role => [role, observeScratch(expected.scratch[role], role)]));
  const identity = ({ device, inode }) => `${device}:${inode}`;
  assert.notEqual(identity(scratch.data), identity(scratch.backup), "Select two different scratch directories");
  return { source, account, scratch, relay: observeExecutable(expected.relay, "relay"),
    fixture: observeExecutable(expected.fixture, "fixture") };
}

function selectScratch(path, role) {
  absolute(path, `${role} scratch root`);
  const canonical = realpathSync(path);
  const metadata = statSync(canonical);
  assert.ok(metadata.isDirectory(), `Expected an existing ${role} scratch directory`);
  accessSync(canonical, constants.W_OK | constants.X_OK);
  return { path: canonical, device: metadata.dev, filesystemType: statfsSync(canonical).type };
}

export async function prepareTargetStorageRehearsal(root, data, backup, relayPath, relaySha256, expectationsPath, { signal } = {}) {
  const path = resolve(expectationsPath);
  assert.equal(lstatSync(path, { throwIfNoEntry: false }), undefined, "Select a new target expectations file");
  const source = sourceEvidence(root);
  assert.ok(source.commit && !source.dirty, "Build the target fixture from a clean candidate checkout");
  const account = { uid: process.geteuid?.(), gid: process.getegid?.() };
  assert.ok(integer(account.uid) && account.uid > 0 && integer(account.gid),
    "Use the unprivileged staging service account that is subject to file permissions");
  absolute(relayPath, "installed relay");
  assert.match(relaySha256, sha256, "Supply the independently retained installed relay SHA-256");
  const relay = { path: realpathSync(relayPath), sha256: relaySha256 };
  const selectedRelay = observeExecutable(relay, "relay");
  const scratch = { data: selectScratch(data, "data"), backup: selectScratch(backup, "backup") };
  const scratchIdentity = () => roles.map(role => observeScratch(scratch[role], role));
  const selectedScratch = scratchIdentity();
  const [dataInfo, backupInfo] = selectedScratch;
  assert.notDeepEqual([dataInfo.device, dataInfo.inode], [backupInfo.device, backupInfo.inode],
    "Select two different scratch directories");

  const target = join(root, "target");
  mkdirSync(target, { recursive: true });
  assert.equal(realpathSync(target), target, "Use a target directory inside the clean candidate checkout");
  const work = mkdtempSync(join(target, "target-storage-prepare-"));
  const logPath = join(work, "build.log");
  const rustc = execFileSync("rustc", [`+${rustToolchain}`, "--version", "--verbose"], {
    cwd: root, encoding: "utf8", timeout: 10_000, maxBuffer: 4096,
  });
  const rustHost = /^host: ([a-z0-9_-]+)$/m.exec(rustc)?.[1];
  assert.ok(rustc.startsWith(`rustc ${rustToolchain} `) && rustHost, "Rust must identify the pinned native toolchain");
  const buildTarget = join(target, "target-storage-rehearsal-build");
  const outcome = await executeCandidateStage({
    id: "target-storage-fixture-build", command: "cargo", args: buildArgsFor(rustHost), timeoutMs: 25 * 60_000,
    env: { CARGO_TARGET_DIR: buildTarget, CARGO_NET_OFFLINE: "true", CARGO_TERM_COLOR: "never" },
  }, { root, logPath, signal, logLimit: 8 * 1024 * 1024 });
  assert.equal(outcome.status, "passed", `Native fixture build ${outcome.status}. See ${logPath}`);
  const fixturePath = selectTestExecutable(readFileSync(logPath, "utf8"), root, buildTarget);
  assert.equal(realpathSync(fixturePath), fixturePath, "The built fixture path must be canonical");
  const fixture = { path: fixturePath, sha256: nativeExecutableEvidence(root, relative(root, fixturePath)).sha256 };
  assert.deepEqual(scratchIdentity(), selectedScratch, "Scratch identities changed during preparation");
  assert.deepEqual(observeExecutable(relay, "relay"), selectedRelay, "Installed relay changed during preparation");
  assert.deepEqual(sourceEvidence(root), source, "Candidate source changed during preparation");
  assert.ok(!signal?.aborted, "The target fixture build was interrupted");

  const expected = { sourceCommit: source.commit, account, scratch, relay, fixture };
  writeFileSync(path, JSON.stringify(expected, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  return { path, logPath };
}

export async function checkTargetStorageRehearsal(root, expectationsPath, evidenceParent, { signal } = {}) {
  const { value: expected, ...expectations } = readExpected(expectationsPath);
  const observed = observe(root, expected);
  const directory = mkdtempSync(join(realpathSync(evidenceParent), "breditor-target-storage-"));
  const result = {
    format: evidenceFormat, formatVersion: 1, scope: evidenceScope,
    aggregateStageCredit: 0, status: "failed", expectations, observed,
  };
  const logPath = join(directory, "fixture.log");
  try {
    const { status, exitCode, signal: exitSignal, startedAt, finishedAt } = await executeCandidateStage({
      id: "target-storage-rehearsal", command: observed.fixture.path, args: fixtureArgs, timeoutMs: 2 * 60_000,
      env: {
        BREDITOR_REHEARSAL_DATA_PARENT: observed.scratch.data.path,
        BREDITOR_REHEARSAL_BACKUP_PARENT: observed.scratch.backup.path,
      },
    }, { root, logPath, signal, logLimit: fileLimit });
    const log = readFileSync(logPath);
    result.run = { args: fixtureArgs, status, exitCode, signal: exitSignal, startedAt, finishedAt,
      log: artifact("fixture.log", log) };
    assert.equal(status, "passed", "The selected native fixture failed");
    assert.deepEqual(readExpected(expectationsPath), { value: expected, ...expectations }, "Target expectations changed during the rehearsal");
    assert.deepEqual(observe(root, expected), observed, "Observed target identities changed during the rehearsal");
    assert.ok(!signal?.aborted, "The target rehearsal was interrupted");
    const devices = Object.fromEntries(roles.map(role => [role, observed.scratch[role].device]));
    const receipt = parseNativeReceipt(log.toString("utf8"), devices, { requireRasterPrefix: true, requireDistinctDevices: false });
    const receiptBytes = Buffer.from(receipt);
    writeFileSync(join(directory, "receipt.json"), receiptBytes, { flag: "wx", mode: 0o600 });
    result.receipt = artifact("receipt.json", receiptBytes);
    result.status = "passed";
    return { directory, result };
  } catch (error) {
    result.error = error.message;
    throw Error(`${error.message} (${directory})`, { cause: error });
  } finally {
    saveEvidence(join(directory, "result.json"), result);
  }
}

function readRetainedFile(directory, name) {
  const file = openSync(join(directory, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(file);
    assert.ok(stat.isFile() && stat.size > 0 && stat.size <= fileLimit, `Invalid retained file: ${name}`);
    const bytes = Buffer.alloc(fileLimit + 1);
    let length = 0;
    while (length < bytes.length) {
      const count = readSync(file, bytes, length, bytes.length - length, null);
      if (count === 0) break;
      length += count;
    }
    assert.equal(length, stat.size, `Retained file changed while reading: ${name}`);
    return bytes.subarray(0, length);
  } finally {
    closeSync(file);
  }
}

export function verifyTargetStorageRehearsal(expectationsPath, evidenceDirectory, resultSha256) {
  assert.match(resultSha256, sha256, "Select the independently retained result SHA-256");
  const { value: expected, ...expectations } = readExpected(expectationsPath);
  const resultBytes = readRetainedFile(evidenceDirectory, "result.json");
  assert.equal(sha(resultBytes), resultSha256, "Target rehearsal result differs from the retained digest");
  const result = JSON.parse(resultBytes);

  assert.deepEqual(
    [result.format, result.formatVersion, result.scope, result.aggregateStageCredit, result.status],
    [evidenceFormat, 1, evidenceScope, 0, "passed"],
    "Expected a passing target filesystem rehearsal result",
  );
  assert.deepEqual(readdirSync(evidenceDirectory).sort(), evidenceFiles, "Unexpected target evidence files");
  assert.deepEqual(result.expectations, expectations, "Target expectations differ from the retained result");
  const { source, account, scratch, relay, fixture } = result.observed;
  assert.deepEqual([source.commit, source.dirty], [expected.sourceCommit, false],
    "Target result must use the clean selected candidate");
  assert.deepEqual(account, expected.account, "Target result differs from the selected service account");
  for (const role of roles) {
    const { path, device, filesystemType } = scratch[role];
    assert.deepEqual({ path, device, filesystemType }, expected.scratch[role],
      `Target result differs from the selected ${role} scratch root`);
  }
  assert.deepEqual([relay.sha256, fixture.sha256], [expected.relay.sha256, expected.fixture.sha256],
    "Target result differs from the selected executables");

  assert.deepEqual([result.run.args, result.run.status, result.run.exitCode, result.run.signal],
    [fixtureArgs, "passed", 0, null], "Expected the selected native fixture to pass");
  const log = readRetainedFile(evidenceDirectory, "fixture.log");
  const receipt = readRetainedFile(evidenceDirectory, "receipt.json");
  assert.deepEqual(result.run.log, artifact("fixture.log", log), "Retained fixture log differs from the target result");
  assert.deepEqual(result.receipt, artifact("receipt.json", receipt), "Retained native receipt differs from the target result");
  const devices = Object.fromEntries(roles.map(role => [role, scratch[role].device]));
  const nativeReceipt = parseNativeReceipt(log.toString("utf8"), devices, { requireRasterPrefix: true, requireDistinctDevices: false });
  assert.deepEqual(receipt, Buffer.from(nativeReceipt), "Retained native receipt differs from the fixture transcript");
  return result;
}

const script = fileURLToPath(import.meta.url);
if (process.argv[1] && realpathSync(process.argv[1]) === script) {
  const [command, ...args] = process.argv.slice(2);
  const root = dirname(dirname(script));
  if (command === "--verify") {
    assert.equal(args.length, 3,
      "Usage: node scripts/check-target-storage-rehearsal.mjs --verify EXPECTATIONS_JSON EVIDENCE_DIRECTORY RESULT_SHA256");
    const result = verifyTargetStorageRehearsal(...args);
    console.log(`Verified target filesystem rehearsal for ${result.observed.source.commit}`);
  } else if (command === "--prepare") {
    assert.equal(args.length, 5,
      "Usage: node scripts/check-target-storage-rehearsal.mjs --prepare DATA_SCRATCH BACKUP_SCRATCH INSTALLED_RELAY RELAY_SHA256 EXPECTATIONS_JSON");
    await interruptible(async signal => {
      const { path, logPath } = await prepareTargetStorageRehearsal(root, ...args, { signal });
      console.log(`Target expectations saved in ${path}\nFixture build log saved in ${logPath}`);
    });
  } else {
    assert.equal(process.argv.length, 4,
      "Usage: node scripts/check-target-storage-rehearsal.mjs EXPECTATIONS_JSON EVIDENCE_PARENT");
    await interruptible(async signal => {
      const { directory } = await checkTargetStorageRehearsal(root, command, args[0], { signal });
      console.log(`Target storage fixture evidence saved in ${directory}`);
      console.log(`Retain this result SHA-256 independently: ${sha(readRetainedFile(directory, "result.json"))}`);
    });
  }
}

async function interruptible(run) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  process.once("SIGINT", abort);
  process.once("SIGTERM", abort);
  try {
    await run(controller.signal);
  } finally {
    process.removeListener("SIGINT", abort);
    process.removeListener("SIGTERM", abort);
  }
}
