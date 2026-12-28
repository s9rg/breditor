#!/usr/bin/env node
/**
 * Deployment dry run of experiments/relay/deploy/: the Compose service (image built from the
 * Dockerfile) and the systemd unit booted in a disposable systemd container. Not a public
 * deployment: ports are published on 127.0.0.1 only and everything created is removed at the end.
 *
 *   node scripts/relay-deploy-dry-run.mjs --relay-image IMAGE --systemd-image IMAGE --native-client PATH [--out RECORD.json] [--keep]
 *
 * With --host the systemd scenario installs the unit on this machine instead of in a container, and
 * also runs the login, limit and monitoring checks of scripts/relay-deploy-controls.mjs. It needs a
 * disposable Linux host booted with systemd, root, and BREDITOR_DISPOSABLE_HOST=1:
 *
 *   node scripts/relay-deploy-dry-run.mjs --host --relay-binary PATH --native-client PATH [--out RECORD.json]
 *
 * Both run the reference command unchanged (`serve-documents ... --identity ... --tls-cert ...
 * --tls-key ... --public --operations ...`) with an identity file that reads a local JWKS
 * (`jwksFile`), so tokens are ES256 JWTs this script signs. See experiments/relay/deploy/test/README.
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { Endpoint } from "./relay-proxy-dry-run/client.mjs";
import { controls } from "./relay-deploy-controls.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const argv = process.argv.slice(2);
const option = name => { const at = argv.indexOf(name); return at < 0 ? undefined : argv[at + 1]; };
const relayImage = option("--relay-image") ?? "breditor-relay:dry-run";
const systemdImage = option("--systemd-image") ?? "breditor-relay-systemd:dry-run";
const nativeClient = option("--native-client");
const outPath = option("--out");
const keep = argv.includes("--keep");
const hostMode = argv.includes("--host");
const relayBinary = option("--relay-binary");
const only = hostMode ? ["systemd"] : option("--only")?.split(",");
if (!nativeClient) throw Error("--native-client PATH (a host build of rehearsal_native_client) is required");
if (hostMode) {
  if (process.platform !== "linux" || process.getuid() !== 0 || !existsSync("/run/systemd/system") || process.env.BREDITOR_DISPOSABLE_HOST !== "1") {
    throw Error("--host installs a system service: it needs root on a disposable Linux host booted with systemd, and BREDITOR_DISPOSABLE_HOST=1");
  }
  if (!relayBinary) throw Error("--host needs --relay-binary PATH");
  for (const path of ["/etc/breditor", "/var/lib/breditor", "/usr/local/bin/breditor-collab-relay", "/etc/systemd/system/breditor-relay.service"]) {
    if (existsSync(path)) throw Error(`${path} already exists: --host never touches an existing installation`);
  }
}

const PREFIX = "brdep";
const SERVERNAME = "relay.example.com";
const ORIGIN = "https://app.example.com";
const ISSUER = "https://login.example.test/";
const AUDIENCE = "breditor-documents";
const DEBIAN = "debian:bookworm-slim";
const checks = [];
const observations = [];
const created = { containers: new Set(), volumes: new Set(), networks: new Set(), projects: new Set() };
const pause = ms => new Promise(done => setTimeout(done, ms));
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

function check(scenario, name, passed, details = {}) {
  checks.push({ scenario, name, passed: Boolean(passed), ...details });
  console.log(`${passed ? "PASS" : "FAIL"} [${scenario}] ${name}${passed ? "" : ` ${JSON.stringify(details).slice(0, 800)}`}`);
  return Boolean(passed);
}
function observe(scenario, name, details) {
  observations.push({ scenario, name, ...details });
  console.log(`NOTE [${scenario}] ${name} ${JSON.stringify(details).slice(0, 600)}`);
}
function docker(args, { allowFailure = false, env } = {}) {
  try {
    return execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024, env: env ? { ...process.env, ...env } : undefined }).trim();
  } catch (error) {
    if (allowFailure) return null;
    throw Error(`docker ${args.join(" ")} failed: ${error.stderr ?? error.message}`);
  }
}
/** A shell command on this machine (--host), with dockerResult's shape. */
function localResult(script) {
  try {
    return { status: 0, stdout: execFileSync("sh", ["-c", script], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 }).trim(), stderr: "" };
  } catch (error) {
    return { status: error.status, stdout: String(error.stdout ?? "").trim(), stderr: String(error.stderr ?? "").trim() };
  }
}
function dockerResult(args, input) {
  try {
    return { status: 0, stdout: execFileSync("docker", args, { encoding: "utf8", input, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"] }).trim(), stderr: "" };
  } catch (error) {
    return { status: error.status, stdout: String(error.stdout ?? "").trim(), stderr: String(error.stderr ?? "").trim() };
  }
}
function run(name, args) {
  created.containers.add(name);
  return docker(["run", "-d", "--name", name, ...args]);
}
function remove(name) {
  docker(["rm", "-f", "-v", name], { allowFailure: true });
  created.containers.delete(name);
}
const port = (container, inner) => Number(docker(["port", container, inner]).split("\n")[0].split(":").pop());

// ---------------------------------------------------------------- configuration (identity mode)
const scratch = mkdtempSync(join(tmpdir(), "breditor-deploy-dry-run-"));
const configDir = join(scratch, "config");
const tlsDir = join(configDir, "tls");
mkdirSync(tlsDir, { recursive: true, mode: 0o700 });
const signer = generateKeyPairSync("ec", { namedCurve: "P-256" });
const kid = randomBytes(6).toString("hex");
const b64 = value => Buffer.from(value).toString("base64url");
/** An ES256 token for `subject`; `claims`, `header` and `key` override parts of it for refusal checks. */
function jwt(subject, { claims = {}, header = {}, key = signer.privateKey } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64(JSON.stringify({ alg: "ES256", kid, typ: "JWT", ...header }));
  const body = b64(JSON.stringify({ iss: ISSUER, aud: AUDIENCE, sub: subject, jti: randomBytes(6).toString("hex"), iat: now, exp: now + 7200, ...claims }));
  const signature = sign("sha256", Buffer.from(`${head}.${body}`), { key, dsaEncoding: "ieee-p1363" });
  return `${head}.${body}.${b64(signature)}`;
}
const roles = {};
function configuration(listenHosts) {
  const ssl = args => execFileSync("openssl", args, { cwd: tlsDir, stdio: ["ignore", "pipe", "pipe"] });
  ssl(["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-keyout", "ca.key", "-out", "ca.pem",
    "-days", "2", "-subj", "/CN=breditor dry-run CA", "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign"]);
  writeFileSync(join(tlsDir, "leaf.ext"), `subjectAltName=DNS:${SERVERNAME},${listenHosts.map(ip => `IP:${ip}`).join(",")}\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n`);
  // The second pair is the renewed certificate of the reload check.
  for (const prefix of ["", "renewed-"]) {
    ssl(["req", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-keyout", `${prefix}key.pem`, "-out", "leaf.csr", "-subj", `/CN=${SERVERNAME}`]);
    ssl(["x509", "-req", "-in", "leaf.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial", "-out", "leaf.pem", "-days", "2", "-extfile", "leaf.ext"]);
    writeFileSync(join(tlsDir, `${prefix}chain.pem`), Buffer.concat([readFileSync(join(tlsDir, "leaf.pem")), readFileSync(join(tlsDir, "ca.pem"))]));
  }
  for (const name of ["ca.key", "leaf.csr", "leaf.ext", "leaf.pem", "ca.srl"]) rmSync(join(tlsDir, name), { force: true });
  for (const [role, principal] of [["owner", "alice"], ["editor", "bob"], ["administrator", "ops"]]) roles[role] = { principal, token: jwt(principal) };
  const jwk = { ...signer.publicKey.export({ format: "jwk" }), kid, alg: "ES256", use: "sig" };
  writeFileSync(join(configDir, "keys.json"), JSON.stringify({ keys: [jwk] }));
  writeFileSync(join(configDir, "identity.json"), JSON.stringify({
    format: "breditor/relay-identity", formatVersion: 1,
    jwt: { oidc: { format: "breditor/relay-oidc", formatVersion: 1, issuer: ISSUER, audience: AUDIENCE }, keys: { jwksFile: "/etc/breditor/keys.json" } },
  }));
  writeFileSync(join(configDir, "auth.json"), JSON.stringify({ format: "breditor/relay-auth", formatVersion: 1, accounts: [], origins: [ORIGIN] }));
  writeFileSync(join(configDir, "api.json"), JSON.stringify({
    format: "breditor/relay-document-api", formatVersion: 1, servicePrincipal: "service:documents",
    creators: ["alice"], administrators: ["ops"],
    limits: { maxRooms: 64 },
    tenants: { defaults: { maxRooms: 32, maxStoredBytes: 268435456 }, groups: [{ id: "acme", principals: ["alice", "bob"] }] },
    isolation: { decode: true },
  }));
  writeFileSync(join(configDir, "operations.json"), JSON.stringify({
    format: "breditor/relay-operations", formatVersion: 1,
    eventLog: { path: "/var/log/breditor/events.jsonl", maxFileBytes: 16777216, maxFiles: 8 },
  }));
}

// ---------------------------------------------------------------- native client and helpers
class Native {
  constructor() {
    this.child = spawn(resolve(nativeClient), [], { stdio: ["pipe", "pipe", "pipe"] });
    this.lines = createInterface({ input: this.child.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]();
    this.queue = Promise.resolve();
  }
  request(value) {
    const next = this.queue.then(async () => {
      this.child.stdin.write(JSON.stringify(value) + "\n");
      const line = await this.lines.next();
      if (line.done) throw Error("native client exited");
      const reply = JSON.parse(line.value);
      if (!reply.ok) throw Error(`native ${value.op} failed: ${reply.error}`);
      return reply.result;
    });
    this.queue = next.catch(() => {});
    return next;
  }
  close() { this.child.stdin.end(); }
}
const profile = { format: "breditor/shared-rich-profile", formatVersion: 4, schema: { name: "example/deploy-dry-run", version: 4 }, extensions: [] };
const paragraph = (id, value) => ({ kind: "element", type: "breditor/paragraph", entityId: null, properties: { "breditor/block-id": id }, children: [{ kind: "text", text: value, formats: [] }] });
let native;
let fingerprint;
let clients = 0;
const endpoint = localPort => new Endpoint({ port: localPort, servername: SERVERNAME, ca: readFileSync(join(tlsDir, "ca.pem")), origin: ORIGIN, roles, identity: true });

async function createRoom(api, room, role = "owner") {
  const document = { format: "breditor/document", formatVersion: 2, schema: profile.schema, schemaFingerprint: fingerprint,
    root: { kind: "element", type: "breditor/document", entityId: null, properties: { "breditor/document-id": room }, children: [paragraph("intro", "Deployed.")] } };
  const reply = await api.request("POST", "/documents/v1/rooms", { role, json: { room, languageVersion: 4, configuration: profile, document } });
  if (reply.status === 201 && role === "owner") await api.expect(200, "PUT", `/documents/v1/rooms/${room}/members/bob`, { role: "owner", json: { role: "editor" } });
  return reply;
}
async function session(scenario, api, room) {
  const writers = [];
  for (const role of ["owner", "editor"]) {
    const { ws, authenticated, refused } = await api.roomSocket(room, role);
    if (refused) throw Error(`socket refused ${JSON.stringify(refused).slice(0, 200)}`);
    const registered = await ws.request({ kind: "register" });
    const client = `c${clients += 1}`;
    await native.request({ op: "join", client, configuration: profile, room, writer: registered.registration.lease.writer, frame: authenticated.frame });
    writers.push({ ws, client, acknowledged: "0" });
  }
  const deliver = async w => {
    const batch = await native.request({ op: "groups", client: w.client, after: w.acknowledged });
    for (const group of batch.groups) {
      const reply = await w.ws.request({ kind: "submit", group });
      if (reply?.kind !== "durable") throw Error(`submit: ${JSON.stringify(reply).slice(0, 200)}`);
    }
    if (batch.groups.length) w.acknowledged = batch.through;
  };
  const sync = async w => native.request({ op: "receive", client: w.client, frame: (await w.ws.request({ kind: "sync" })).frame });
  await native.request({ op: "apply", client: writers[0].client, commands: [{ kind: "insert_text", data: { block: "intro", offset: 0, text: "Alice: " } }] });
  await deliver(writers[0]);
  await sync(writers[1]);
  await native.request({ op: "apply", client: writers[1].client, commands: [{ kind: "insert_text", data: { block: "intro", offset: 16, text: " Bob." } }] });
  await deliver(writers[1]);
  const [a, b] = [await sync(writers[0]), await sync(writers[1])];
  const text = state => state.document.root.children[0].children.map(child => child.text).join("");
  check(scenario, "two JWT-authenticated writers edit over WSS and converge", text(a) === "Alice: Deployed. Bob." && JSON.stringify(a.document) === JSON.stringify(b.document), { alice: text(a), bob: text(b) });
  for (const w of writers) await w.ws.close();
}
function png(seed = 3, size = 32) {
  const chunk = (type, data) => { const tag = Buffer.from(type), head = Buffer.alloc(4), foot = Buffer.alloc(4); head.writeUInt32BE(data.length); foot.writeUInt32BE(crc32(Buffer.concat([tag, data]))); return Buffer.concat([head, tag, data, foot]); };
  const header = Buffer.alloc(13); header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header.set([8, 2, 0, 0, 0], 8);
  const rows = []; for (let y = 0; y < size; y += 1) { rows.push(0); for (let x = 0; x < size; x += 1) rows.push((seed * 37 + x * 11) & 255, (seed * 91 + y * 7) & 255, (x * y + seed) & 255); }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.from(rows))), chunk("IEND", Buffer.alloc(0))]);
}
async function workerJobs(scenario, api, room, { expectConfined }) {
  const created = await createRoom(api, room);
  const asset = png(room.length);
  const put = created.status === 201 ? await api.request("PUT", `/rooms/${room}/assets/sha256:${sha256(asset)}`, { role: "owner", bytes: asset, contentType: "image/png" }) : null;
  const workers = (await api.request("GET", "/documents/v1/workers", { role: "administrator" })).json;
  if (expectConfined) {
    check(scenario, "isolated decode workers (room creation, raster upload) succeed with the worker sandbox on by default", created.status === 201 && put?.status === 200
      && workers?.create?.admitted >= 1 && workers?.raster?.admitted >= 1 && workers.create.failed === 0 && workers.raster.failed === 0,
    { create: created.status, upload: put?.status, workers });
  } else {
    check(scenario, "with the seccomp system call denied, the worker refuses its job: 503 decode_unavailable, counted as failed (no unconfined fallback)",
      created.status === 503 && created.json?.code === "decode_unavailable" && workers?.create?.failed >= 1 && workers.create.admitted === 0,
    { create: created.status, body: created.json ?? created.text?.slice(0, 200), workers });
  }
  return { created, put, workers };
}
async function waitHealthy(api, seconds = 30) {
  const until = Date.now() + seconds * 1000;
  for (;;) {
    const reply = await api.request("GET", "/health", { timeout: 2000 });
    if (reply.status === 200) return true;
    if (Date.now() > until) return false;
    await pause(300);
  }
}

// ---------------------------------------------------------------- Compose service
const deployDir = join(root, "experiments/relay/deploy");
async function compose() {
  const scenario = "compose";
  const project = `${PREFIX}compose`;
  const volume = `${PREFIX}-compose-config`;
  docker(["volume", "create", volume]);
  created.volumes.add(volume);
  docker(["run", "--rm", "--network", "none", "-v", `${volume}:/cfg`, "-v", `${configDir}:/src:ro`, DEBIAN, "sh", "-c",
    "cp -R /src/. /cfg/ && chown -R 65532:65532 /cfg && chmod 0750 /cfg /cfg/tls && chmod 0600 /cfg/tls/key.pem"]);
  // Test-only override: the locally built image, the config volume above instead of ./config,
  // and the port on 127.0.0.1 with an ephemeral host port. Everything else is compose.yaml.
  const override = join(scratch, "compose.override.yaml");
  writeFileSync(override, `services:\n  relay:\n    image: ${relayImage}\n    ports: !override\n      - "127.0.0.1::8443"\n    volumes:\n      - ${volume}:/etc/breditor:ro\nvolumes:\n  ${volume}:\n    external: true\n`);
  const composeArgs = ["compose", "-p", project, "-f", join(deployDir, "compose.yaml"), "-f", override];
  created.projects.add(composeArgs);
  docker([...composeArgs, "up", "-d", "--no-build"]);
  const container = docker([...composeArgs, "ps", "-q", "relay"]);
  const api = endpoint(port(container, "8443/tcp"));
  const healthy = await waitHealthy(api);
  const logs = docker(["logs", container]);
  const listening = JSON.parse(logs.split("\n").find(line => line.includes('"kind":"listening"')) ?? "{}");
  const inspect = JSON.parse(docker(["inspect", container]))[0];
  check(scenario, "the Compose service starts the reference command: TLS, --public, JWT identity", healthy && listening.tls === true && listening.public === true && listening.identity === "jwt",
    { listening });
  check(scenario, "it runs as 65532 with a read-only root, no capabilities, no-new-privileges and restart on-failure",
    inspect.Config.User === "65532:65532" && inspect.HostConfig.ReadonlyRootfs === true && inspect.HostConfig.CapDrop?.includes("ALL")
      && inspect.HostConfig.SecurityOpt?.includes("no-new-privileges:true") && inspect.HostConfig.RestartPolicy.Name === "on-failure",
  { user: inspect.Config.User, readOnly: inspect.HostConfig.ReadonlyRootfs, capDrop: inspect.HostConfig.CapDrop, securityOpt: inspect.HostConfig.SecurityOpt, restart: inspect.HostConfig.RestartPolicy });
  const stderr = logs.split("\n").filter(line => !line.startsWith("{"));
  check(scenario, "no worker-sandbox opt-out warning at startup", !stderr.some(line => /SANDBOX/u.test(line)), { stderr: stderr.slice(0, 5) });
  await workerJobs(scenario, api, "compose-room", { expectConfined: true });
  await session(scenario, api, "compose-room");
  const modes = docker(["run", "--rm", "--network", "none", "-v", `${project}_rooms:/var/lib/breditor:ro`, "-v", `${project}_logs:/var/log/breditor:ro`, DEBIAN,
    "sh", "-c", "stat -c '%n %u:%g %a' /var/lib/breditor /var/lib/breditor/rooms /var/log/breditor /var/log/breditor/* /var/lib/breditor/rooms/* | head -12"]);
  check(scenario, "the rooms directory in the rooms volume is owned by 65532 with mode 0700", /\/var\/lib\/breditor\/rooms 65532:65532 700/u.test(modes), { modes: modes.split("\n") });
  // Restart on failure: SIGKILL the relay process from the Docker host's PID namespace. (`docker
  // kill` counts as a manual stop, which restart policies ignore by design.)
  const before = Number(docker(["inspect", "-f", "{{.RestartCount}}", container]));
  const hostPid = docker(["inspect", "-f", "{{.State.Pid}}", container]);
  docker(["run", "--rm", "--pid=host", "--privileged", "--network", "none", DEBIAN, "sh", "-c", `kill -KILL ${hostPid}`]);
  await pause(3000);
  // A restarted container gets a new ephemeral host port.
  let mapped = null;
  for (let i = 0; i < 60 && !mapped; i += 1) {
    mapped = docker(["port", container, "8443/tcp"], { allowFailure: true });
    if (!mapped) await pause(500);
  }
  const again = endpoint(Number(String(mapped).split("\n")[0].split(":").pop()));
  const restarted = await waitHealthy(again, 30);
  const afterCount = Number(docker(["inspect", "-f", "{{.RestartCount}}", container]));
  const back = restarted ? await again.request("GET", "/documents/v1/rooms/compose-room", { role: "owner" }) : null;
  check(scenario, "restart policy on-failure restarts the killed relay and the room survives", restarted && afterCount === before + 1 && back?.status === 200, { before, after: afterCount, read: back?.status });
  // Graceful stop with a socket open.
  const { ws } = await endpoint(port(container, "8443/tcp")).roomSocket("compose-room", "owner");
  const started = Date.now();
  docker([...composeArgs, "stop", "relay"]);
  const code = await Promise.race([ws.closed, pause(10_000).then(() => "no close")]);
  const exit = docker(["inspect", "-f", "{{.State.ExitCode}}", container]);
  check(scenario, "docker compose stop drains: close 1001 to the open socket, exit 0", code === 1001 && exit === "0", { closeCode: code, exit, seconds: (Date.now() - started) / 1000 });
  docker([...composeArgs, "down", "-v"]);
  created.projects.delete(composeArgs);

  // The same image and flags under a seccomp profile that denies `seccomp` itself.
  const profilePath = join(scratch, "deny-seccomp.json");
  writeFileSync(profilePath, JSON.stringify({ defaultAction: "SCMP_ACT_ALLOW", syscalls: [{ names: ["seccomp"], action: "SCMP_ACT_ERRNO", errnoRet: 1 }] }));
  const rooms = `${PREFIX}-deny-rooms`;
  docker(["volume", "create", rooms]);
  created.volumes.add(rooms);
  const flags = ["--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges:true", `--security-opt=seccomp=${profilePath}`, "--user", "65532:65532",
    "--tmpfs", "/tmp:rw,noexec,nosuid,size=16m", "-v", `${volume}:/etc/breditor:ro`, "-v", `${rooms}:/var/lib/breditor`,
    "--tmpfs", "/var/log/breditor:rw,size=16m,uid=65532,gid=65532,mode=0700", "-p", "127.0.0.1::8443"];
  const denied = `${PREFIX}-seccomp-denied`;
  run(denied, [...flags, relayImage]);
  const deniedApi = endpoint(port(denied, "8443/tcp"));
  if (await waitHealthy(deniedApi)) await workerJobs("compose-seccomp-denied", deniedApi, "denied-room", { expectConfined: false });
  else check("compose-seccomp-denied", "relay started under the denying profile", false, { logs: docker(["logs", denied]) });
  remove(denied);
  // The worker itself, run directly: under the denying profile it exits 78 before reading its
  // request; under Docker's default profile it installs its filter and goes on to read (and here
  // reject) the request.
  const workerFlags = ["run", "--rm", "-i", "--network", "none", "--cap-drop=ALL", "--security-opt=no-new-privileges:true", "--user", "65532:65532"];
  const refusedWorker = dockerResult([...workerFlags, `--security-opt=seccomp=${profilePath}`, relayImage, "document-worker-v1", "create"], "{}\n");
  const defaultWorker = dockerResult([...workerFlags, relayImage, "document-worker-v1", "create"], "{}\n");
  check("compose-seccomp-denied", "a worker that cannot install its seccomp filter exits 78 before reading; under Docker's default profile it installs the filter and reads the request",
    refusedWorker.status === 78 && /worker sandbox could not be established/u.test(refusedWorker.stderr) && defaultWorker.status !== 78 && !/sandbox/u.test(defaultWorker.stderr),
  { denied: { exit: refusedWorker.status, stderr: refusedWorker.stderr }, dockerDefault: { exit: defaultWorker.status, stderr: defaultWorker.stderr.slice(0, 200) } });
  // --public refuses the development opt-out.
  const optOut = dockerResult(["run", "--rm", "--name", `${PREFIX}-optout`, ...flags.filter(flag => !flag.includes("seccomp=")), "-e", "BREDITOR_RELAY_WORKER_SANDBOX=0", relayImage]);
  check("compose-opt-out", "--public with BREDITOR_RELAY_WORKER_SANDBOX=0 refuses to start", optOut.status !== 0 && /SANDBOX|sandbox/u.test(optOut.stderr),
    { exit: optOut.status, stderr: optOut.stderr.split("\n").slice(-3) });
}

// ---------------------------------------------------------------- systemd unit
async function systemd() {
  const scenario = "systemd";
  const container = `${PREFIX}-systemd`;
  const bin = join(scratch, "bin");
  mkdirSync(bin, { recursive: true });
  if (hostMode) return systemdHost(scenario, null, bin);
  const extract = `${PREFIX}-extract`;
  created.containers.add(extract);
  docker(["create", "--name", extract, relayImage]);
  docker(["cp", `${extract}:/usr/local/bin/breditor-collab-relay`, join(bin, "breditor-collab-relay")]);
  remove(extract);
  return systemdHost(scenario, container, bin);
}
/** Install and check the unit in `container`, or on this machine when it is null (--host). */
async function systemdHost(scenario, container, bin) {
  if (!container) cpSync(resolve(relayBinary), join(bin, "breditor-collab-relay"));
  const binarySha256 = sha256(readFileSync(join(bin, "breditor-collab-relay")));
  if (container) run(container, ["--privileged", "--cgroupns=private", "--tmpfs", "/run", "--tmpfs", "/run/lock", "-p", "127.0.0.1::8443",
    "-v", `${bin}:/opt/stage/bin:ro`, "-v", `${configDir}:/opt/stage/config:ro`, "-v", `${join(deployDir, "breditor-relay.service")}:/opt/stage/breditor-relay.service:ro`, systemdImage]);
  else {
    mkdirSync("/opt/stage", { recursive: true });
    cpSync(bin, "/opt/stage/bin", { recursive: true });
    cpSync(configDir, "/opt/stage/config", { recursive: true });
    cpSync(join(deployDir, "breditor-relay.service"), "/opt/stage/breditor-relay.service");
  }
  const shResult = script => container ? dockerResult(["exec", container, "sh", "-c", script]) : localResult(script);
  const sh = (script, allowFailure = false) => {
    const result = shResult(script);
    if (result.status === 0) return result.stdout;
    if (allowFailure) return null;
    throw Error(`${script.slice(0, 200)} failed (${result.status}): ${result.stderr || result.stdout}`);
  };
  let state = "";
  for (let i = 0; i < 60; i += 1) {
    state = sh("systemctl is-system-running 2>/dev/null || true");
    if (/running|degraded/u.test(state)) break;
    await pause(500);
  }
  observe(scenario, "systemd boot state", { state, failedUnits: sh("systemctl --failed --no-legend --plain || true") });
  const ip = sh("hostname -I").split(/\s+/u)[0];
  // Install exactly as the unit's header describes; replace 10.0.0.5:8443 with the address to serve.
  sh(`set -e
useradd --system --no-create-home --shell /usr/sbin/nologin breditor
install -o root -g root -m 0755 /opt/stage/bin/breditor-collab-relay /usr/local/bin/breditor-collab-relay
install -d -o root -g breditor -m 0750 /etc/breditor /etc/breditor/tls
for f in auth.json api.json identity.json operations.json keys.json; do install -o root -g breditor -m 0640 /opt/stage/config/$f /etc/breditor/$f; done
install -o root -g breditor -m 0640 /opt/stage/config/tls/chain.pem /etc/breditor/tls/chain.pem
install -o root -g breditor -m 0640 /opt/stage/config/tls/key.pem /etc/breditor/tls/key.pem
sed 's/10\\.0\\.0\\.5:8443/${ip}:8443/' /opt/stage/breditor-relay.service > /etc/systemd/system/breditor-relay.service
systemctl daemon-reload`);
  const verify = shResult("systemd-analyze verify /etc/systemd/system/breditor-relay.service 2>&1");
  check(scenario, "systemd-analyze verify accepts the unit", verify.status === 0 && !/breditor-relay/u.test(verify.stdout), { output: verify.stdout.split("\n").slice(0, 8) });
  const security = shResult("systemd-analyze security --no-pager breditor-relay.service 2>&1 | tail -1");
  observe(scenario, "systemd-analyze security (loaded unit)", { summary: security.stdout });
  const enable = shResult("systemctl enable --now breditor-relay 2>&1");
  await pause(2000);
  const show = () => Object.fromEntries(sh("systemctl show breditor-relay -p ActiveState,SubState,MainPID,NRestarts,ExecMainStatus,Result,User").split("\n").map(line => line.split("=")));
  const shown = show();
  const journal = () => sh("journalctl -u breditor-relay -o cat --no-pager");
  const listeningLine = journal().split("\n").find(line => line.includes('"kind":"listening"'));
  const listening = listeningLine ? JSON.parse(listeningLine) : null;
  check(scenario, "the unit starts serve-documents with --public, TLS and JWT identity; its stdout reaches journald", shown.ActiveState === "active" && listening?.public === true && listening?.tls === true && listening?.identity === "jwt",
    { enable: enable.stdout.split("\n").slice(-2), shown, listening });
  const pid = shown.MainPID;
  check(scenario, "the relay runs as the breditor user", sh(`ps -o user= -p ${pid}`) === "breditor", { user: sh(`ps -o user= -p ${pid}`) });
  const modes = sh("stat -c '%n %U:%G %a' /var/lib/breditor /var/lib/breditor/rooms /var/log/breditor /etc/breditor /etc/breditor/tls/key.pem");
  roomsFilesystem = sh("findmnt -no FSTYPE -T /var/lib/breditor/rooms", true);
  check(scenario, "StateDirectory/LogsDirectory: rooms and log directories owned by breditor, mode 0700", /\/var\/lib\/breditor breditor:breditor 700/u.test(modes) && /\/var\/lib\/breditor\/rooms breditor:breditor 700/u.test(modes) && /\/var\/log\/breditor breditor:breditor 700/u.test(modes),
    { modes: modes.split("\n") });
  observe(scenario, "relay process confinement as seen in /proc", { status: sh(`grep -E '^(NoNewPrivs|Seccomp|Seccomp_filters|CapEff|CapBnd)' /proc/${pid}/status`).split("\n") });
  const connect = (overrides = {}) => new Endpoint({ host: container ? "127.0.0.1" : ip, port: container ? port(container, "8443/tcp") : 8443,
    servername: SERVERNAME, ca: readFileSync(join(tlsDir, "ca.pem")), origin: ORIGIN, roles, identity: true, ...overrides });
  const api = connect();
  check(scenario, "health over TLS from the host", await waitHealthy(api), {});
  const jobs = await workerJobs(scenario, api, "unit-room", { expectConfined: true });
  observe(scenario, "worker report after confined jobs", { workers: jobs.workers });
  await session(scenario, api, "unit-room");
  check(scenario, "operations event log written under LogsDirectory", sh("stat -c '%U %a' /var/log/breditor/events.jsonl", true)?.startsWith("breditor"), { stat: sh("stat -c '%U %a %s' /var/log/breditor/events.jsonl", true) });
  // Reload (SIGHUP) keeps serving.
  sh("systemctl reload breditor-relay");
  await pause(1000);
  check(scenario, "systemctl reload (SIGHUP) keeps the same process serving", show().MainPID === pid && await waitHealthy(api, 5), { mainPid: show().MainPID });
  // Restart on failure.
  const restartsBefore = Number(show().NRestarts);
  sh("systemctl kill -s SIGKILL breditor-relay");
  await pause(4000);
  const afterKill = show();
  check(scenario, "Restart=on-failure restarts the relay after SIGKILL", afterKill.ActiveState === "active" && afterKill.MainPID !== pid && Number(afterKill.NRestarts) === restartsBefore + 1 && await waitHealthy(api, 10),
    { afterKill });
  const read = await api.request("GET", "/documents/v1/rooms/unit-room", { role: "owner" });
  check(scenario, "the room survives the kill and restart", read.status === 200, { status: read.status });
  // A worker that cannot install its filter refuses: deny `seccomp` for the service.
  sh("mkdir -p /etc/systemd/system/breditor-relay.service.d && printf '[Service]\\nSystemCallFilter=~seccomp\\n' > /etc/systemd/system/breditor-relay.service.d/deny-seccomp.conf && systemctl daemon-reload && systemctl restart breditor-relay");
  await pause(2000);
  if (await waitHealthy(api, 10)) {
    const denied = await workerJobs("systemd-seccomp-denied", api, "denied-room", { expectConfined: false });
    observe("systemd-seccomp-denied", "worker report with seccomp denied", { workers: denied.workers });
  } else check("systemd-seccomp-denied", "relay started with seccomp denied to the service", false, { journal: journal().split("\n").slice(-5) });
  sh("rm /etc/systemd/system/breditor-relay.service.d/deny-seccomp.conf");
  // --public refuses the development opt-out.
  sh("printf '[Service]\\nEnvironment=BREDITOR_RELAY_WORKER_SANDBOX=0\\n' > /etc/systemd/system/breditor-relay.service.d/opt-out.conf && systemctl daemon-reload && systemctl restart breditor-relay || true");
  await pause(3000);
  const optOut = show();
  const optJournal = journal().split("\n").filter(line => /SANDBOX/u.test(line)).slice(-2);
  check("systemd-opt-out", "with BREDITOR_RELAY_WORKER_SANDBOX=0 the unit's --public relay refuses to start", optOut.ActiveState !== "active" || optOut.SubState === "auto-restart",
    { shown: optOut, journal: optJournal });
  sh("rm /etc/systemd/system/breditor-relay.service.d/opt-out.conf && systemctl daemon-reload && systemctl reset-failed breditor-relay; systemctl restart breditor-relay");
  await pause(2000);
  await waitHealthy(api, 10);
  if (hostMode) {
    await controls({ check, observe, sh, shResult, show, journal, connect, waitHealthy, createRoom, jwt, roles, png, sha256, pause, ip,
      api, guide: readFileSync(join(root, "docs/PRIVATE_RELAY_DEPLOYMENT.md"), "utf8") });
    await waitHealthy(api, 10);
  }
  // Stop drains an open socket.
  const { ws } = await api.roomSocket("unit-room", "owner");
  const started = Date.now();
  sh("systemctl stop breditor-relay");
  const code = await Promise.race([ws.closed, pause(10_000).then(() => "no close")]);
  const stopped = show();
  check(scenario, "systemctl stop drains: the open socket gets close 1001, the service exits 0 (Result=success)", code === 1001 && stopped.ExecMainStatus === "0" && stopped.Result === "success",
    { closeCode: code, stopped, seconds: (Date.now() - started) / 1000 });
  observe(scenario, "last journal lines", { tail: journal().split("\n").slice(-4) });
  return { binarySha256, kernel: sh("uname -srm"), systemd: sh("systemctl --version | head -1") };
}

function cleanup() {
  native?.close();
  for (const args of created.projects) docker([...args, "down", "-v"], { allowFailure: true });
  for (const name of [...created.containers]) remove(name);
  for (const volume of created.volumes) docker(["volume", "rm", "-f", volume], { allowFailure: true });
  if (hostMode && !keep) {
    localResult("systemctl disable --now breditor-relay; rm -rf /etc/systemd/system/breditor-relay.service /etc/systemd/system/breditor-relay.service.d /opt/stage /etc/breditor /var/lib/breditor /var/log/breditor /usr/local/bin/breditor-collab-relay; systemctl daemon-reload; userdel breditor");
  }
  if (!keep) rmSync(scratch, { recursive: true, force: true });
}

let failure;
let systemdInfo = null;
let roomsFilesystem;
const startedAt = new Date();
try {
  for (const image of hostMode ? [] : [relayImage, systemdImage, DEBIAN]) {
    if (docker(["image", "inspect", image], { allowFailure: true }) === null) throw Error(`image ${image} is not present locally (this script never pulls)`);
  }
  configuration(["127.0.0.1", "172.17.0.2", "172.17.0.3", "172.17.0.4", "172.17.0.5"]);
  chmodSync(join(tlsDir, "key.pem"), 0o600);
  native = new Native();
  fingerprint = await native.request({ op: "fingerprint", configuration: profile });
  for (const [name, body] of [["compose", compose], ["systemd", async () => { systemdInfo = await systemd(); }]]) {
    if (only && !only.includes(name)) continue;
    try { await body(); } catch (error) { check(name, "scenario completed", false, { error: String(error.stack ?? error).slice(0, 1500) }); }
  }
} catch (error) {
  failure = error;
} finally {
  const environment = (() => {
    if (hostMode) return { host: "this machine (--host)", arch: process.arch, cpu: localResult("lscpu | sed -n 's/^Model name: *//p'").stdout, virtualization: localResult("systemd-detect-virt").stdout,
      os: localResult(". /etc/os-release && echo \"$PRETTY_NAME\"").stdout, roomsFilesystem: roomsFilesystem ?? null, systemdHost: systemdInfo };
    try {
      return {
        docker: docker(["version", "-f", "{{.Server.Version}} {{.Server.Os}}/{{.Server.Arch}}"]),
        relayImage: docker(["image", "inspect", "-f", "{{.Id}}", relayImage]),
        systemdImage: docker(["image", "inspect", "-f", "{{.Id}}", systemdImage]),
        debian: docker(["image", "inspect", "-f", "{{index .RepoDigests 0}}", DEBIAN]),
        systemdHost: systemdInfo,
      };
    } catch (error) { return { error: String(error) }; }
  })();
  cleanup();
  const record = {
    format: "breditor/relay-deploy-dry-run", formatVersion: 1, startedAt: startedAt.toISOString(), finishedAt: new Date().toISOString(),
    source: { commit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(), dirty: execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).length > 0 },
    environment, checks, observations,
    passed: !failure && checks.length > 0 && checks.every(entry => entry.passed),
    error: failure ? String(failure.stack ?? failure) : undefined,
  };
  if (outPath) writeFileSync(outPath, JSON.stringify(record, null, 1) + "\n");
  console.log(`${checks.filter(entry => entry.passed).length}/${checks.length} checks passed${failure ? `; stopped: ${failure.message}` : ""}`);
  process.exitCode = record.passed ? 0 : 1;
}
