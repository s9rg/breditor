/** Standalone hosted native rehearsal. Its receipt carries zero aggregate candidate stages. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { dirname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { fileEvidence, nativeExecutableEvidence, saveEvidence, sourceEvidence } from "./candidate-release/evidence.mjs";
import { executeCandidateStage } from "./candidate-release/process.mjs";
import {
  buildArgs, fixtureArgs, fixtureSources, hostedContext, parseNativeReceipt, rustTarget, rustToolchain,
  selectTestExecutable,
} from "./candidate-release/storage-filesystem-rehearsal.mjs";

assert.equal(process.argv.length, 2, "Run the manual storage filesystem workflow without inputs");
const root = realpathSync(dirname(dirname(fileURLToPath(import.meta.url))));
const resultDirectory = join(root, "target", "storage-filesystem-rehearsal");
mkdirSync(dirname(resultDirectory), { recursive: true });
mkdirSync(resultDirectory, { mode: 0o700 });
const result = {
  format: "breditor/hosted-storage-filesystem-rehearsal",
  formatVersion: 1,
  aggregateStageCredit: 0,
  status: "failed",
  phase: "runner",
};

const controller = new AbortController();
const interrupt = () => controller.abort();
const scratch = [];
function allocate(parent, role) {
  const path = mkdtempSync(join(realpathSync(parent), `breditor-${role}-`));
  scratch.push(path);
  return path;
}

async function runStage(id, command, args, env, timeoutMs, logLimit) {
  const logPath = join(resultDirectory, `${id}.log`);
  const outcome = await executeCandidateStage({ id, command, args, env, timeoutMs }, {
    root, logPath, signal: controller.signal, logLimit,
  });
  const bytes = readFileSync(logPath);
  const log = { bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
  const { status, exitCode, signal, startedAt, finishedAt } = outcome;
  result[id] = { args, status, exitCode, signal, startedAt, finishedAt, log };
  const text = bytes.toString("utf8");
  if (status !== "passed") {
    throw Error(`${id} ${status}${outcome.error ? ` (${outcome.error})` : ""}\n${text.slice(-4096)}`);
  }
  return text;
}

async function rehearse() {
  const hosted = hostedContext(process.env);
  assert.deepEqual([process.platform, process.arch, process.version], ["linux", "x64", "v22.14.0"]);
  const rustc = execFileSync("rustc", [`+${rustToolchain}`, "--version", "--verbose"], {
    cwd: root, encoding: "utf8", timeout: 10_000, maxBuffer: 4096,
  }).trim();
  assert.ok(rustc.startsWith(`rustc ${rustToolchain} `) && rustc.split("\n").includes(`host: ${rustTarget}`),
    "Rust toolchain differs from the pinned native runner");
  result.hosted = { ...hosted, node: process.version, rustc };

  result.phase = "source";
  const source = sourceEvidence(root);
  assert.equal(source.commit, hosted.commit, "The checkout differs from this workflow attempt");
  assert.equal(source.dirty, false, "The hosted checkout must be clean");
  result.source = source;
  result.fixtureSources = fixtureSources.map(path => fileEvidence(root, path));
  result.cargoLock = fileEvidence(root, "experiments/relay/Cargo.lock");

  result.phase = "scratch";
  const runnerTemp = process.env.RUNNER_TEMP ?? "";
  assert.ok(isAbsolute(runnerTemp), "Missing runner temp directory");
  const data = allocate(runnerTemp, "data");
  const backup = allocate("/dev/shm", "backup");
  const devices = { data: statSync(data).dev, backup: statSync(backup).dev };
  result.scratch = { data: "runner-temp", backup: "runner-dev-shm", devices };
  assert.ok(Object.values(devices).every(Number.isSafeInteger) && devices.data !== devices.backup,
    "The runner temp directory and /dev/shm must use different devices");

  result.phase = "build";
  const target = join(resultDirectory, "build-target");
  const build = await runStage("build", "cargo", buildArgs, {
    CARGO_TARGET_DIR: target, CARGO_NET_OFFLINE: "true", CARGO_TERM_COLOR: "never",
  }, 25 * 60_000, 8 * 1024 * 1024);
  const binary = selectTestExecutable(build, root, target);
  assert.equal(realpathSync(binary), binary, "The selected test executable path must be canonical");
  const executable = nativeExecutableEvidence(root, relative(root, binary));
  result.executable = executable;

  result.phase = "fixture";
  const log = await runStage("fixture", binary, fixtureArgs, {
    BREDITOR_REHEARSAL_DATA_PARENT: data, BREDITOR_REHEARSAL_BACKUP_PARENT: backup,
  }, 2 * 60_000, 16 * 1024);
  const receipt = parseNativeReceipt(log, devices, { requirePublishedLog: true });
  assert.deepEqual(nativeExecutableEvidence(root, executable.path), executable, "The selected test executable changed");
  assert.deepEqual(sourceEvidence(root), source, "The selected source changed during the rehearsal");
  for (const parent of scratch) assert.deepEqual(readdirSync(parent), [], "Fixture did not clean up its scratch child");
  const receiptPath = join(resultDirectory, "receipt.json");
  writeFileSync(receiptPath, receipt, { flag: "wx", mode: 0o600 });
  result.receipt = fileEvidence(root, relative(root, receiptPath));
  result.phase = "cleanup";
}

process.once("SIGINT", interrupt);
process.once("SIGTERM", interrupt);
try {
  try {
    await rehearse();
  } finally {
    await Promise.all(scratch.map(path => rm(path, { recursive: true, force: true })));
  }
  assert.equal(controller.signal.aborted, false, "The hosted rehearsal was interrupted");
  result.status = "passed";
  delete result.phase;
  console.log(`Joined restore passed on data device ${result.scratch.devices.data} and backup device ${result.scratch.devices.backup}`);
} finally {
  process.removeListener("SIGINT", interrupt);
  process.removeListener("SIGTERM", interrupt);
  saveEvidence(join(resultDirectory, "result.json"), result);
}
