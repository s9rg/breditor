/** Run the disposable joined restore with the operator's independently retained target selections. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync, statfsSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { nativeExecutableEvidence, saveEvidence, sourceEvidence } from "./candidate-release/evidence.mjs";
import { executeCandidateStage } from "./candidate-release/process.mjs";
import { fixtureArgs, parseNativeReceipt } from "./candidate-release/storage-filesystem-rehearsal.mjs";

const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const roles = ["data", "backup"];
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
  assert.ok(stat.isFile() && stat.size > 0 && stat.size <= 16 * 1024, "Select a small target expectations JSON file");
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
    assert.match(executable.sha256, /^[a-f0-9]{64}$/u, `Invalid ${role} executable SHA-256`);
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

export async function checkTargetStorageRehearsal(root, expectationsPath, evidenceParent, { signal } = {}) {
  const { value: expected, ...expectations } = readExpected(expectationsPath);
  const observed = observe(root, expected);
  const directory = mkdtempSync(join(realpathSync(evidenceParent), "breditor-target-storage-"));
  const result = {
    format: "breditor/target-storage-rehearsal", formatVersion: 1,
    scope: "Disposable joined storage fixture on operator-selected scratch filesystems",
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
    }, { root, logPath, signal, logLimit: 16 * 1024 });
    const log = readFileSync(logPath);
    result.run = { args: fixtureArgs, status, exitCode, signal: exitSignal, startedAt, finishedAt,
      log: { path: "fixture.log", bytes: log.length, sha256: sha(log) } };
    assert.equal(status, "passed", "The selected native fixture failed");
    assert.deepEqual(readExpected(expectationsPath), { value: expected, ...expectations }, "Target expectations changed during the rehearsal");
    assert.deepEqual(observe(root, expected), observed, "Observed target identities changed during the rehearsal");
    assert.ok(!signal?.aborted, "The target rehearsal was interrupted");
    const devices = Object.fromEntries(roles.map(role => [role, observed.scratch[role].device]));
    const receipt = parseNativeReceipt(log.toString("utf8"), devices, { requireRasterPrefix: true, requireDistinctDevices: false });
    writeFileSync(join(directory, "receipt.json"), receipt, { flag: "wx", mode: 0o600 });
    result.receipt = { path: "receipt.json", bytes: Buffer.byteLength(receipt), sha256: sha(receipt) };
    result.status = "passed";
    return { directory, result };
  } catch (error) {
    result.error = error.message;
    throw Error(`${error.message} (${directory})`, { cause: error });
  } finally {
    saveEvidence(join(directory, "result.json"), result);
  }
}

const script = fileURLToPath(import.meta.url);
if (process.argv[1] && realpathSync(process.argv[1]) === script) {
  assert.equal(process.argv.length, 4, "Usage: node scripts/check-target-storage-rehearsal.mjs EXPECTATIONS_JSON EVIDENCE_PARENT");
  const controller = new AbortController();
  const abort = () => controller.abort();
  process.once("SIGINT", abort);
  process.once("SIGTERM", abort);
  try {
    const { directory } = await checkTargetStorageRehearsal(dirname(dirname(script)), process.argv[2], process.argv[3], {
      signal: controller.signal,
    });
    console.log(`Target storage fixture evidence saved in ${directory}`);
  } finally {
    process.removeListener("SIGINT", abort);
    process.removeListener("SIGTERM", abort);
  }
}
