/** Static checks of the Docker stand-in for the V1 `--remote` storage restore rehearsal (no Docker needed). */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ARCHES, environmentPath, IMAGES, parseArguments } from "./remote-rehearsal-docker/run.mjs";

const read = name => readFileSync(new URL(`./remote-rehearsal-docker/${name}`, import.meta.url), "utf8");

test("arguments: the commit and a JSON record path are required", () => {
  assert.deepEqual(parseArguments(["--commit", "abc", "--out", "r.json"]), { commit: "abc", out: "r.json", keep: false, keepHostImage: false, arch: "amd64" });
  assert.deepEqual(parseArguments(["--commit", "abc", "--out", "r.json", "--build-lock", "/l", "--journal-entries", "40", "--keep", "--keep-host-image"]),
    { commit: "abc", out: "r.json", buildLock: "/l", journalEntries: "40", keep: true, keepHostImage: true, arch: "amd64" });
  assert.equal(parseArguments(["--commit", "abc", "--out", "r.json", "--arch", "arm64"]).arch, "arm64");
  assert.throws(() => parseArguments(["--commit", "abc", "--out", "r.json", "--arch", "riscv64"]), /amd64 or arm64/u);
  assert.throws(() => parseArguments(["--out", "r.json"]), /--commit/u);
  assert.throws(() => parseArguments(["--commit", "abc"]), /--out/u);
  assert.throws(() => parseArguments(["--commit", "abc", "--out", "r.txt"]), /--out/u);
  assert.throws(() => parseArguments(["--commit", "--out", "r.json"]), /needs a value/u);
  assert.throws(() => parseArguments(["--commit", "abc", "--out", "r.json", "--journal-entries", "0"]), /positive/u);
  assert.throws(() => parseArguments(["--commit", "abc", "--out", "r.json", "--prune"]), /Unknown/u);
  assert.equal(environmentPath("/a/2026-12-24-x.json"), "/a/2026-12-24-x.environment.json");
});

test("images: Docker Hub official images and the approved minio/minio, each pinned by digest", () => {
  for (const [name, { reference }] of Object.entries(IMAGES)) {
    assert.match(reference, /@sha256:[0-9a-f]{64}$/u, name);
    assert.ok(reference.startsWith("docker.io/library/") || reference.startsWith("docker.io/minio/minio@"), `${name}: ${reference}`);
  }
  for (const name of ["debian", "rust", "node"]) assert.equal(IMAGES[name].platform, "linux/amd64");
});

test("the privileged systemd hosts never run systemd-binfmt (it flushes the Docker VM's Rosetta/QEMU handlers)", () => {
  for (const text of [read("provision-host.sh"), readFileSync(new URL("../experiments/relay/deploy/test/systemd.Dockerfile", import.meta.url), "utf8")]) {
    assert.match(text, /systemctl mask[^\n]*(\\\n[^\n]*)*systemd-binfmt\.service/u);
    assert.match(text, /proc-sys-fs-binfmt_misc\.automount/u);
  }
});

test("resources are labelled and never pruned", () => {
  const runner = read("run.mjs");
  assert.match(runner, /const LABEL = "breditor-rehearsal=1"/u);
  assert.doesNotMatch(runner, /"prune"|system prune|builder prune|volume prune|image prune/u);
  for (const kind of ['"volume", "create", ...labels', '"network", "create", ...labels', '"run", "-d", "--name", full, ...labels', '"--rm", ...labels']) assert.ok(runner.includes(kind), kind);
});

test("backup and restore hooks: strict shell, digest checked against the object store before restore", () => {
  const backup = read("backup-to-s3.sh");
  const restore = read("restore-from-s3.sh");
  for (const text of [backup, restore]) assert.match(text, /^#!\/bin\/bash\n[\s\S]*set -euo pipefail/u);
  assert.match(backup, /--numeric-owner/u);
  assert.match(backup, /head-object/u);
  assert.match(restore, /got_sha" != "\$sha"/u);
  assert.match(restore, /--numeric-owner --same-permissions --same-owner/u);
  assert.match(restore, /is not empty/u);
});

test("the target installs the reference unit with only the documented address change", () => {
  const setup = read("setup-target.sh");
  assert.match(setup, /sed "s\/10\\\\\.0\\\\\.0\\\\\.5:8443\/\$\{address\}:8443\/" \/opt\/breditor\/src\/experiments\/relay\/deploy\/breditor-relay\.service/u);
  assert.match(setup, /systemd-analyze verify/u);
});

test("only an emulated amd64 run gets the Rosetta drop-in, which lifts exactly three settings", () => {
  assert.deepEqual(Object.fromEntries(Object.entries(ARCHES).map(([name, { rosettaDropIn }]) => [name, rosettaDropIn])), { amd64: true, arm64: false });
  const setup = read("setup-target.sh");
  const dropIn = setup.match(/printf '\[Service\]\\n(.*?)' \\/u)?.[1].split("\\n").filter(Boolean);
  assert.deepEqual(dropIn, ["ProcSubset=all", "ProtectKernelTunables=no", "MemoryDenyWriteExecute=no"]);
  assert.match(setup, /if \[ "\$\{BREDITOR_REHEARSAL_ROSETTA_DROPIN:-\}" = 1 \]; then/u);
  const run = read("run.mjs");
  assert.match(run, /const rosetta = arch\.rosettaDropIn && !native;/u);
  assert.match(run, /rosetta \? \["-e", "BREDITOR_REHEARSAL_ROSETTA_DROPIN=1"\] : \[\]/u);
});
