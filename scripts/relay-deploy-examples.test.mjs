// Static checks of the relay's reference host confinement (experiments/relay/deploy), and
// `systemd-analyze verify` / `security --offline` where systemd-analyze is installed.
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {documentedRules} from "./relay-deploy-controls.mjs";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const unitText = read("experiments/relay/deploy/breditor-relay.service");
const dockerfile = read("experiments/relay/deploy/Dockerfile");
const compose = read("experiments/relay/deploy/compose.yaml");
const ignore = read("experiments/relay/deploy/Dockerfile.dockerignore");
const relayMain = read("experiments/relay/src/main.rs");
const deploymentDoc = read("docs/PRIVATE_RELAY_DEPLOYMENT.md");

/** `[Service]` directives as name -> list of values (repeated directives accumulate). */
function directives(text, section) {
 const values = new Map();
 let current;
 for (const raw of text.split("\n")) {
  const line = raw.trim();
  if (!line || line.startsWith("#")) continue;
  if (/^\[.+\]$/u.test(line)) { current = line.slice(1, -1); continue; }
  if (current !== section) continue;
  const at = line.indexOf("=");
  assert.ok(at > 0, `not a directive: ${line}`);
  const name = line.slice(0, at);
  values.set(name, [...(values.get(name) ?? []), line.slice(at + 1)]);
 }
 return values;
}
const service = directives(unitText, "Service");
const one = name => {
 const values = service.get(name);
 assert.equal(values?.length, 1, `${name} is set once`);
 return values[0];
};

/** The flags the relay CLI's usage line documents for `serve-documents`. */
function serveDocumentsFlags() {
 const usage = relayMain.match(/\| serve-documents ROOMS_DIR AUTH_JSON DOCUMENT_API_JSON ADDRESS ([^|]*)\|/u);
 assert.ok(usage, "serve-documents usage line");
 return new Set(usage[1].match(/--[a-z-]+/gu));
}

/** Command arguments with the listen address (4th operand) removed. */
const withoutAddress = args => args.filter((_, index) => index !== 4);

const execArgs = one("ExecStart").split(/\s+/u);
const cmdArgs = JSON.parse(dockerfile.match(/^CMD (\[.*\])$/mu)[1]);

test("the unit runs serve-documents as a dedicated user with every hardening directive", () => {
 assert.equal(execArgs[0], "/usr/local/bin/breditor-collab-relay");
 assert.equal(execArgs[1], "serve-documents");
 const flags = serveDocumentsFlags();
 for (const flag of execArgs.filter(arg => arg.startsWith("--"))) assert.ok(flags.has(flag), `${flag} is a serve-documents flag`);
 for (const flag of ["--tls-cert", "--tls-key", "--public", "--identity", "--operations"]) assert.ok(execArgs.includes(flag), flag);
 assert.equal(one("User"), "breditor");
 assert.equal(one("Group"), "breditor");
 const required = {
  NoNewPrivileges: "yes", ProtectSystem: "strict", ProtectHome: "yes", PrivateTmp: "yes", PrivateDevices: "yes",
  ProtectKernelTunables: "yes", ProtectKernelModules: "yes", ProtectKernelLogs: "yes", ProtectControlGroups: "yes",
  ProtectClock: "yes", ProtectHostname: "yes", ProtectProc: "invisible", ProcSubset: "pid", RestrictSUIDSGID: "yes",
  LockPersonality: "yes", MemoryDenyWriteExecute: "yes", RestrictRealtime: "yes", RestrictNamespaces: "yes",
  RemoveIPC: "yes", CapabilityBoundingSet: "", AmbientCapabilities: "", SystemCallArchitectures: "native",
  UMask: "0077", LimitCORE: "0", KillSignal: "SIGTERM",
 };
 for (const [name, value] of Object.entries(required)) assert.equal(one(name), value, name);
 assert.deepEqual(one("RestrictAddressFamilies").split(/\s+/u).sort(), ["AF_INET", "AF_INET6", "AF_UNIX"]);
 for (const name of ["MemoryMax", "TasksMax", "LimitNOFILE", "CPUQuota"]) assert.ok(one(name), name);
 // Only the rooms directory and the event log are writable (ProtectSystem=strict covers the rest).
 assert.equal(service.get("ReadWritePaths"), undefined);
 assert.deepEqual(one("StateDirectory").split(/\s+/u), ["breditor", "breditor/rooms"]);
 assert.equal(one("LogsDirectory"), "breditor");
 assert.equal(execArgs[2], "/var/lib/breditor/rooms");
 for (const path of execArgs.filter(arg => arg.startsWith("/etc/"))) assert.match(path, /^\/etc\/breditor\//u);
});

test("the unit's system-call filter keeps what the relay's own workers need", () => {
 const [allow, deny, ...rest] = service.get("SystemCallFilter");
 assert.equal(rest.length, 0);
 const allowed = allow.split(/\s+/u);
 // Workers lower their rlimits (@resources is in @system-service) and install their own seccomp filter.
 assert.ok(allowed.includes("@system-service") && allowed.includes("seccomp"), allow);
 assert.ok(deny.startsWith("~"), deny);
 const denied = deny.slice(1).split(/\s+/u);
 assert.ok(denied.includes("@privileged"), deny);
 for (const needed of ["@resources", "@process", "@system-service", "seccomp", "prctl"]) assert.ok(!denied.includes(needed), needed);
 assert.equal(one("SystemCallErrorNumber"), "EPERM");
});

test("the container runs the same command unprivileged on a read-only root", () => {
 assert.equal(dockerfile.match(/^USER (.+)$/mu)[1], "65532:65532");
 assert.match(dockerfile, /^ENTRYPOINT \["\/usr\/local\/bin\/breditor-collab-relay"\]$/mu);
 assert.deepEqual(withoutAddress(cmdArgs), withoutAddress(execArgs.slice(1)));
 assert.equal(cmdArgs[4], "[::]:8443");
 assert.match(dockerfile, /cargo build --locked --release --features server/u);
 // Base images are referenced through overridable build arguments, never vendored.
 assert.match(dockerfile, /^ARG RUST_IMAGE=docker\.io\/library\/rust:1\.98\.0-/mu);
 assert.match(dockerfile, /^ARG RUNTIME_IMAGE=.+:nonroot$/mu);
 assert.doesNotMatch(dockerfile, /:latest\b/u);
 // The binary stays root-owned; only the state directories belong to the relay user.
 assert.match(dockerfile, /^COPY --from=build \/out\/usr\/local\/bin\/breditor-collab-relay /mu);
 for (const pattern of ["**/target", "**/node_modules", ".git", "**/*.key", "**/*.pem"]) assert.ok(ignore.split("\n").includes(pattern), pattern);
 for (const line of ["read_only: true", "user: \"65532:65532\"", "- ALL", "- no-new-privileges:true", "dockerfile: experiments/relay/deploy/Dockerfile", "- ./config:/etc/breditor:ro"]) {
  assert.ok(compose.split("\n").some(row => row.trim() === line), line);
 }
 assert.match(compose, /^ {4}cap_drop:\n {6}- ALL$/mu);
 assert.match(compose, /^ {4}pids_limit: \d+$/mu);
 assert.match(compose, /^ {4}mem_limit: \S+$/mu);
});

test("the deployment guide documents the reference files", () => {
 const section = deploymentDoc.split("\n## Host confinement\n")[1]?.split("\n## ")[0];
 assert.ok(section, "PRIVATE_RELAY_DEPLOYMENT.md has a Host confinement section");
 for (const file of ["breditor-relay.service", "Dockerfile", "compose.yaml", "relay-deploy-examples.test.mjs"]) assert.ok(section.includes(file), file);
});

test("no alert rule takes a rate over several metric names at once", () => {
 // rate() and increase() drop the metric name, so two families with equal labels collide and the rule never evaluates.
 const rules = documentedRules(deploymentDoc);
 assert.equal(rules.match(/^ {6}- alert: /gmu).length, 7);
 for (const [, names] of rules.matchAll(/(?:increase|rate)\(\{__name__=~"([^"]+)"/gu)) assert.equal(names, "breditor_relay_(address|quota)_refusals_total", names);
});

const analyze = spawnSync("systemd-analyze", ["--version"], {encoding: "utf8"});
test("systemd-analyze accepts the unit and rates its exposure low", {skip: analyze.status === 0 ? false : "systemd-analyze is not installed"}, t => {
 const directory = mkdtempSync(join(tmpdir(), "breditor-relay-unit-"));
 try {
  // `verify` requires ExecStart's binary to exist; substitute one that does.
  const unit = join(directory, "breditor-relay.service");
  writeFileSync(unit, unitText.replaceAll("/usr/local/bin/breditor-collab-relay", "/bin/true"));
  const verify = spawnSync("systemd-analyze", ["verify", unit], {encoding: "utf8"});
  assert.equal(verify.status, 0, `${verify.stdout}${verify.stderr}`);
  const security = spawnSync("systemd-analyze", ["security", "--offline=true", "--no-pager", unit], {encoding: "utf8"});
  const output = `${security.stdout}${security.stderr}`;
  const level = output.match(/Overall exposure level for \S+: (\d+(?:\.\d+)?)/u);
  assert.ok(level, output);
  assert.ok(Number(level[1]) < 3, `exposure ${level[1]}\n${output}`);
  t.diagnostic(`systemd-analyze verify passed; security --offline exposure ${level[1]} (< 3.0)`);
 } finally {
  rmSync(directory, {recursive: true, force: true});
 }
});
