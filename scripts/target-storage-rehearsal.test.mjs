/** Exercise local evidence binding with disposable paths and a synthetic V3 fixture transcript. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statfsSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fixtureArgs, testName } from "./candidate-release/storage-filesystem-rehearsal.mjs";
import { checkTargetStorageRehearsal } from "./check-target-storage-rehearsal.mjs";

const sha = bytes => createHash("sha256").update(bytes).digest("hex");

function fixture(t, change = "") {
  const parent = mkdtempSync(join(realpathSync(tmpdir()), "breditor-target-storage-contract-"));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const [root, evidence, data, backup] = ["source", "evidence", "data scratch", "backup scratch"].map(name => join(parent, name));
  for (const path of [root, evidence, data, backup]) mkdirSync(path, { mode: 0o700 });
  const git = args => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  git(["init", "--quiet"]);
  writeFileSync(join(root, "fixture-source"), "selected source\n");
  git(["add", "fixture-source"]);
  git(["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "--quiet", "-m", "Select fixture source"]);

  const scratchIdentity = path => ({ path, device: statSync(path).dev, filesystemType: statfsSync(path).type });
  const scratch = { data: scratchIdentity(data), backup: scratchIdentity(backup) };
  const digest = Array.from({ length: 32 }, (_, index) => index);
  const receipt = JSON.stringify({
    format: "breditor/joined-restore-filesystem-rehearsal", formatVersion: 3,
    archiveBytes: 500, archiveSha256: digest, selectedCutSha256: digest, completionSha256: digest,
    devices: { data: scratch.data.device, backup: scratch.backup.device },
    interruption: {
      stage: "raster-record-append", assetWriteDenied: true, completeAssets: 1, completionRecord: false,
      publishedLogBytes: 100, publishedLogSha256: digest, publishedRasterRecordBytes: 82, publishedRasterRecordSha256: digest,
      seededRasterPrefixBytes: 25, seededRasterPrefixSha256: digest, completedStagedRasterBytes: 50, completedStagedRasterSha256: digest,
    },
  }) + "\n";
  const log = `\nrunning 1 test\n${receipt}test ${testName} ... ok\n\ntest result: ok. 1 passed; 0 failed; 0 ignored;\n`;
  const relay = join(parent, "installed relay");
  const binary = join(parent, "approved test fixture");
  writeFileSync(relay, "#!/bin/sh\nexit 9\n", { mode: 0o700 });
  writeFileSync(binary, `#!/usr/bin/env node
const assert = require('node:assert/strict');
const fs = require('node:fs');
assert.deepEqual(process.argv.slice(2), ${JSON.stringify(fixtureArgs)});
assert.equal(process.env.BREDITOR_REHEARSAL_DATA_PARENT, ${JSON.stringify(data)});
assert.equal(process.env.BREDITOR_REHEARSAL_BACKUP_PARENT, ${JSON.stringify(backup)});
${change}
process.stdout.write(${JSON.stringify(log)});
`, { mode: 0o700 });
  const expected = {
    sourceCommit: git(["rev-parse", "HEAD"]).trim(), account: { uid: process.geteuid(), gid: process.getegid() }, scratch,
    relay: { path: relay, sha256: sha(readFileSync(relay)) }, fixture: { path: binary, sha256: sha(readFileSync(binary)) },
  };
  const settings = join(parent, "settings.json");
  const save = value => writeFileSync(settings, JSON.stringify(value));
  save(expected);
  return { root, evidence, settings, expected, save, receipt, log };
}

test("binds the retained fixture output to the selected files and actual same-device scratch parents", async t => {
  const f = fixture(t);
  const { directory, result } = await checkTargetStorageRehearsal(f.root, f.settings, f.evidence);
  assert.equal(result.status, "passed");
  assert.equal(result.aggregateStageCredit, 0);
  assert.equal(result.observed.source.commit, f.expected.sourceCommit);
  assert.deepEqual(result.observed.account, f.expected.account);
  assert.equal(result.observed.relay.sha256, f.expected.relay.sha256);
  assert.equal(result.observed.fixture.sha256, f.expected.fixture.sha256);
  assert.equal(result.observed.scratch.data.device, result.observed.scratch.backup.device);
  assert.notEqual(result.observed.scratch.data.inode, result.observed.scratch.backup.inode);
  assert.equal(result.expectations.sha256, sha(readFileSync(f.settings)));
  assert.equal(result.run.log.sha256, sha(f.log));
  assert.equal(result.receipt.sha256, sha(f.receipt));
  assert.equal(readFileSync(join(directory, "receipt.json"), "utf8"), f.receipt);
  assert.deepEqual(JSON.parse(readFileSync(join(directory, "result.json"))), result);
});

test("refuses changed candidate, service account, scratch device and installed relay before launch", async t => {
  const f = fixture(t);
  const e = f.expected;
  for (const [expected, error] of [
    [{ ...e, sourceCommit: "a".repeat(40) }, /retained candidate commit/],
    [{ ...e, account: { ...e.account, uid: e.account.uid + 1 } }, /selected service account/],
    [{ ...e, scratch: { ...e.scratch, data: { ...e.scratch.data, device: e.scratch.data.device + 1 } } }, /filesystem differs/],
    [{ ...e, scratch: { ...e.scratch, backup: { ...e.scratch.backup, filesystemType: e.scratch.backup.filesystemType + 1 } } }, /filesystem differs/],
    [{ ...e, scratch: { ...e.scratch, backup: e.scratch.data } }, /different scratch directories/],
    [{ ...e, relay: { ...e.relay, sha256: "a".repeat(64) } }, /relay executable differs/],
    [{ ...e, fixture: { ...e.fixture, sha256: "b".repeat(64) } }, /fixture executable differs/],
  ]) {
    f.save(expected);
    await assert.rejects(checkTargetStorageRehearsal(f.root, f.settings, f.evidence), error);
  }
  assert.deepEqual(readdirSync(f.evidence), []);
});

test("retains the fixture log without a passing receipt when a scratch parent changes during the run", async t => {
  const f = fixture(t, "fs.chmodSync(process.env.BREDITOR_REHEARSAL_BACKUP_PARENT, 0o750);");
  await assert.rejects(checkTargetStorageRehearsal(f.root, f.settings, f.evidence), /target identities changed/);
  const [directory] = readdirSync(f.evidence).map(name => join(f.evidence, name));
  assert.deepEqual(readdirSync(directory).sort(), ["fixture.log", "result.json"]);
  const result = JSON.parse(readFileSync(join(directory, "result.json")));
  assert.equal(result.status, "failed");
  assert.equal(result.run.log.sha256, sha(f.log));
});
