#!/usr/bin/env node
/**
 * Relay reverse-proxy dry run: `serve-documents` behind real nginx and Caddy in a private Docker
 * network, using the configuration blocks of docs/PRIVATE_RELAY_DEPLOYMENT.md
 * ("Behind a reverse proxy") as written. Not a public deployment: nothing is published beyond
 * 127.0.0.1 and every container, volume and network it creates is removed at the end.
 *
 *   node scripts/relay-proxy-dry-run.mjs --relay-image IMAGE --native-client PATH [--out RECORD.json] [--keep]
 *
 * Images: IMAGE (built from experiments/relay/deploy/Dockerfile), nginx:stable, caddy:2 and
 * debian:bookworm-slim must already be present locally; the script never pulls. PATH is a host
 * build of experiments/relay/examples/rehearsal_native_client: it only holds the clients' native
 * replicas and never touches the network or the filesystem. See
 * experiments/relay/deploy/test/README for the preparation commands.
 *
 * Clients run on this host. Distinct client addresses come from small nginx `stream` (TCP)
 * forwarders, one container per simulated client, each with its own address in the network: the
 * edge proxy sees each forwarder as a separate client, and no forwarder adds a header.
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { Endpoint } from "./relay-proxy-dry-run/client.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const argv = process.argv.slice(2);
const option = name => { const at = argv.indexOf(name); return at < 0 ? undefined : argv[at + 1]; };
const relayImage = option("--relay-image") ?? "breditor-relay:dry-run";
const nativeClient = option("--native-client");
const outPath = option("--out");
const keep = argv.includes("--keep");
const only = option("--only")?.split(",");
if (!nativeClient) throw Error("--native-client PATH (a host build of rehearsal_native_client) is required");

const PREFIX = "brdry";
const NETWORK = `${PREFIX}-net`;
const SUBNET = "172.31.250.0/24";
const EDGE_IP = "172.31.250.2";
const RELAY_IP = "172.31.250.3";
const CLIENTS = { a: "172.31.250.11", b: "172.31.250.12", rogue: "172.31.250.13" };
const SERVERNAME = "relay.example.com";
const ORIGIN = "https://app.example.com";
const CAP = 3;
const MAX_REQUEST_BYTES = 262144;
const MAX_ASSET_BYTES = 10 * 1024 * 1024;
const IMAGES = { nginx: "nginx:stable", caddy: "caddy:2", debian: "debian:bookworm-slim" };

const checks = [];
const observations = [];
const created = { containers: new Set(), volumes: new Set(), networks: new Set() };
const pause = ms => new Promise(done => setTimeout(done, ms));
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

function check(scenario, name, passed, details = {}) {
  checks.push({ scenario, name, passed: Boolean(passed), ...details });
  console.log(`${passed ? "PASS" : "FAIL"} [${scenario}] ${name}${passed ? "" : ` ${JSON.stringify(details).slice(0, 600)}`}`);
  return Boolean(passed);
}
function observe(scenario, name, details) {
  observations.push({ scenario, name, ...details });
  console.log(`NOTE [${scenario}] ${name} ${JSON.stringify(details).slice(0, 400)}`);
}

function docker(args, { input, allowFailure = false } = {}) {
  try {
    return execFileSync("docker", args, { encoding: "utf8", input, stdio: [input ? "pipe" : "ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 }).trim();
  } catch (error) {
    if (allowFailure) return null;
    throw Error(`docker ${args.join(" ")} failed: ${error.stderr ?? error.message}`);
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

// ---------------------------------------------------------------- configuration and certificates
const scratch = mkdtempSync(join(tmpdir(), "breditor-proxy-dry-run-"));
const configDir = join(scratch, "config");
const tlsDir = join(configDir, "tls");
mkdirSync(tlsDir, { recursive: true, mode: 0o700 });

function certificates() {
  const ssl = args => execFileSync("openssl", args, { cwd: tlsDir, stdio: ["ignore", "pipe", "pipe"] });
  ssl(["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-keyout", "ca.key", "-out", "ca.pem",
    "-days", "2", "-subj", "/CN=breditor dry-run CA", "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign"]);
  ssl(["req", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-keyout", "key.pem", "-out", "leaf.csr", "-subj", `/CN=${SERVERNAME}`]);
  writeFileSync(join(tlsDir, "leaf.ext"), `subjectAltName=DNS:${SERVERNAME},IP:${RELAY_IP},IP:127.0.0.1\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n`);
  ssl(["x509", "-req", "-in", "leaf.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial", "-out", "leaf.pem", "-days", "2", "-extfile", "leaf.ext"]);
  writeFileSync(join(tlsDir, "chain.pem"), Buffer.concat([readFileSync(join(tlsDir, "leaf.pem")), readFileSync(join(tlsDir, "ca.pem"))]));
  for (const name of ["ca.key", "leaf.csr", "leaf.ext", "leaf.pem", "ca.srl"]) rmSync(join(tlsDir, name), { force: true });
}

const roles = {};
function relayConfiguration({ requestHeadTimeoutMillis = 30000 } = {}) {
  const accounts = [];
  for (const [role, principal] of [["owner", "alice"], ["editor", "bob"], ["administrator", "ops"]]) {
    const issued = JSON.parse(docker(["run", "--rm", "--network", "none", relayImage, "token"]));
    roles[role] = { principal, token: issued.token };
    accounts.push({ principal, tokenHash: issued.tokenHash });
  }
  writeFileSync(join(configDir, "auth.json"), JSON.stringify({ format: "breditor/relay-auth", formatVersion: 1, accounts, origins: [ORIGIN] }));
  writeFileSync(join(configDir, "api.json"), JSON.stringify({
    format: "breditor/relay-document-api", formatVersion: 1,
    servicePrincipal: "service:documents", creators: ["alice"], administrators: ["ops"],
    limits: { maxRooms: 64, maxRequestBytes: MAX_REQUEST_BYTES, maxCommands: 32, connectionsPerAddress: CAP, requestHeadTimeoutMillis },
    tenants: {
      defaults: { maxRooms: 32, maxStoredBytes: 268435456 },
      groups: [{ id: "acme", principals: ["alice", "bob"] }],
    },
    isolation: { decode: true },
  }));
  writeFileSync(join(configDir, "operations.json"), JSON.stringify({
    format: "breditor/relay-operations", formatVersion: 1,
    eventLog: { path: "/var/log/breditor/events.jsonl", maxFileBytes: 16777216, maxFiles: 8 },
  }));
}

/** A config volume owned by the relay user (uid 65532), key 0600, as the deployment doc asks. */
function configVolume() {
  const volume = `${PREFIX}-config`;
  docker(["volume", "create", volume]);
  created.volumes.add(volume);
  docker(["run", "--rm", "--network", "none", "-v", `${volume}:/cfg`, "-v", `${configDir}:/src:ro`, IMAGES.debian, "sh", "-c",
    "cp -R /src/. /cfg/ && chown -R 65532:65532 /cfg && chmod 0750 /cfg /cfg/tls && chmod 0600 /cfg/tls/key.pem"]);
  return volume;
}

// ---------------------------------------------------------------- documented proxy configuration
const deploymentDoc = readFileSync(join(root, "docs/PRIVATE_RELAY_DEPLOYMENT.md"), "utf8");
const block = language => {
  const match = deploymentDoc.match(new RegExp("## Behind a reverse proxy[\\s\\S]*?```" + language + "\\n([\\s\\S]*?)```", "u"));
  if (!match) throw Error(`No ${language} block under "Behind a reverse proxy"`);
  return match[1];
};
const documentedRelayCommand = () => {
  const section = deploymentDoc.split("## Behind a reverse proxy")[1].split("## Host confinement")[0];
  const command = section.match(/```sh\n([\s\S]*?)```/u)[1].replace(/\\\n\s*/gu, " ").trim().split(/\s+/u);
  return command;
};

/** The documented Caddyfile with one test-only change: the site uses the run's certificate. */
function documentedCaddyfile() {
  const text = block("caddyfile");
  const lines = text.split("\n");
  const opener = lines.findIndex(line => line.trim().endsWith("{") && line.includes(SERVERNAME));
  if (opener < 0) throw Error("Caddyfile has no relay.example.com site");
  lines.splice(opener + 1, 0, "  tls /etc/breditor/tls/chain.pem /etc/breditor/tls/key.pem");
  return lines.join("\n");
}

// ---------------------------------------------------------------- containers
function network() {
  docker(["network", "create", "--subnet", SUBNET, NETWORK]);
  created.networks.add(NETWORK);
}

const ports = {};
function forwarders() {
  for (const [name, ip] of Object.entries(CLIENTS)) {
    const upstream = name === "rogue" ? `${RELAY_IP}:8443` : `${EDGE_IP}:443`;
    const conf = join(scratch, `forwarder-${name}.conf`);
    writeFileSync(conf, `worker_processes 1;\nevents {}\nstream {\n  server {\n    listen 9000;\n    proxy_pass ${upstream};\n    proxy_timeout 1h;\n  }\n}\n`);
    const container = `${PREFIX}-client-${name}`;
    run(container, ["--network", NETWORK, "--ip", ip, "-p", "127.0.0.1::9000", "-v", `${conf}:/etc/nginx/nginx.conf:ro`, IMAGES.nginx]);
    ports[name] = Number(docker(["port", container, "9000/tcp"]).split("\n")[0].split(":").pop());
  }
}

const securityFlags = ["--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges:true", "--user", "65532:65532",
  "--pids-limit", "512", "--memory", "4g", "--tmpfs", "/tmp:rw,noexec,nosuid,size=16m"];

async function startRelay({ name, ip, address, extra = [], rooms, config }) {
  const args = ["--network", NETWORK, "--ip", ip, ...securityFlags,
    "-v", `${config}:/etc/breditor:ro`, "-v", `${rooms}:/var/lib/breditor`, "--tmpfs", "/var/log/breditor:rw,size=16m,uid=65532,gid=65532,mode=0700",
    relayImage, "serve-documents", "/var/lib/breditor/rooms", "/etc/breditor/auth.json", "/etc/breditor/api.json", address,
    "--operations", "/etc/breditor/operations.json", ...extra];
  run(name, args);
  return waitListening(name);
}
/** The `listening` event after `seen` earlier ones (a restarted container keeps its old output). */
async function waitListening(name, seen = 0) {
  const until = Date.now() + 30_000;
  for (;;) {
    const logs = docker(["logs", name], { allowFailure: true }) ?? "";
    const lines = logs.split("\n").filter(entry => entry.includes('"kind":"listening"'));
    if (lines.length > seen) return JSON.parse(lines[seen]);
    const state = docker(["inspect", "-f", "{{.State.Status}} {{.State.ExitCode}}", name], { allowFailure: true });
    if (state && !state.startsWith("running")) throw Error(`${name} stopped (${state}): ${docker(["logs", name], { allowFailure: true })}`);
    if (Date.now() > until) throw Error(`${name} did not report listening`);
    await pause(200);
  }
}
function roomsVolume(scenario) {
  const volume = `${PREFIX}-rooms-${scenario}`;
  docker(["volume", "create", volume]);
  created.volumes.add(volume);
  return volume;
}
function startNginx(name, conf, networkArgs) {
  const path = join(scratch, `${name}.conf`);
  writeFileSync(path, conf);
  run(name, [...networkArgs, "-v", `${path}:/etc/nginx/conf.d/default.conf:ro`, "-v", `${tlsDir}:/etc/breditor/tls:ro`, IMAGES.nginx]);
}
function startCaddy(name, caddyfile, networkArgs) {
  const path = join(scratch, `${name}.Caddyfile`);
  writeFileSync(path, caddyfile);
  run(name, [...networkArgs, "-v", `${path}:/etc/caddy/Caddyfile:ro`, "-v", `${tlsDir}:/etc/breditor/tls:ro`, IMAGES.caddy]);
}
async function waitEdge(endpoint) {
  const until = Date.now() + 30_000;
  for (;;) {
    const reply = await endpoint.request("GET", "/health", { timeout: 3000 });
    if (reply.status === 200 && reply.text.startsWith("breditor-relay")) return reply;
    if (Date.now() > until) throw Error(`edge not healthy: ${JSON.stringify(reply).slice(0, 300)}`);
    await pause(300);
  }
}

// ---------------------------------------------------------------- native replicas (client side)
class Native {
  constructor() {
    this.child = spawn(resolve(nativeClient), [], { stdio: ["pipe", "pipe", "pipe"] });
    this.lines = createInterface({ input: this.child.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]();
    this.queue = Promise.resolve();
    this.stderr = "";
    this.child.stderr.on("data", bytes => { this.stderr = (this.stderr + bytes).slice(-4096); });
  }
  request(value) {
    const next = this.queue.then(async () => {
      this.child.stdin.write(JSON.stringify(value) + "\n");
      const line = await this.lines.next();
      if (line.done) throw Error(`native client exited: ${this.stderr}`);
      const reply = JSON.parse(line.value);
      if (!reply.ok) throw Error(`native ${value.op} failed: ${reply.error}`);
      return reply.result;
    });
    this.queue = next.catch(() => {});
    return next;
  }
  close() { this.child.stdin.end(); }
}

const configuration = { format: "breditor/shared-rich-profile", formatVersion: 4, schema: { name: "example/proxy-dry-run", version: 4 }, extensions: [] };
const paragraph = (id, value) => ({ kind: "element", type: "breditor/paragraph", entityId: null, properties: { "breditor/block-id": id }, children: [{ kind: "text", text: value, formats: [] }] });
let native;
let fingerprint;
let clientCounter = 0;

async function createRoom(endpoint, room) {
  const document = {
    format: "breditor/document", formatVersion: 2, schema: configuration.schema, schemaFingerprint: fingerprint,
    root: { kind: "element", type: "breditor/document", entityId: null, properties: { "breditor/document-id": room }, children: [paragraph("intro", "Shared through a proxy.")] },
  };
  await endpoint.expect(201, "POST", "/documents/v1/rooms", { role: "owner", json: { room, languageVersion: 4, configuration, document } });
  await endpoint.expect(200, "PUT", `/documents/v1/rooms/${room}/members/bob`, { role: "owner", json: { role: "editor" } });
}

/** One writer: an authenticated socket plus its native replica. */
async function writer(endpoint, room, role) {
  const { ws, authenticated, refused } = await endpoint.roomSocket(room, role);
  if (refused) throw Error(`socket refused: ${JSON.stringify(refused).slice(0, 300)}`);
  const registered = await ws.request({ kind: "register" });
  const lease = registered?.registration?.lease?.writer;
  if (!lease) throw Error(`register failed: ${JSON.stringify(registered).slice(0, 300)}`);
  const client = `c${clientCounter += 1}`;
  await native.request({ op: "join", client, configuration, room, writer: lease, frame: authenticated.frame });
  let acknowledged = "0";
  return {
    ws,
    async edit(commands) { await native.request({ op: "apply", client, commands }); },
    async deliver() {
      let count = 0;
      for (;;) {
        const batch = await native.request({ op: "groups", client, after: acknowledged });
        for (const group of batch.groups) {
          const reply = await ws.request({ kind: "submit", group });
          if (reply?.kind !== "durable") throw Error(`submit not durable: ${JSON.stringify(reply).slice(0, 300)}`);
          count += 1;
        }
        if (batch.groups.length) acknowledged = batch.through;
        if (!batch.hasMore) return count;
      }
    },
    async sync() {
      const reply = await ws.request({ kind: "sync" });
      if (reply?.kind !== "catchup") throw Error(`sync failed: ${JSON.stringify(reply).slice(0, 300)}`);
      return native.request({ op: "receive", client, frame: reply.frame });
    },
  };
}
const introText = state => state.document.root.children.find(node => node.properties["breditor/block-id"] === "intro").children.map(child => child.text).join("");

/** Two writers through two different client addresses edit, deliver and converge. */
async function collaborate(scenario, a, b, room) {
  const alice = await writer(a, room, "owner");
  const bob = await writer(b, room, "editor");
  await alice.edit([{ kind: "insert_text", data: { block: "intro", offset: 0, text: "Alice: " } }]);
  const aliceGroups = await alice.deliver();
  const bobView = await bob.sync();
  await bob.edit([{ kind: "insert_text", data: { block: "intro", offset: introText(bobView).length, text: " Bob was here." } }]);
  const bobGroups = await bob.deliver();
  const aliceView = await alice.sync();
  const bobFinal = await bob.sync();
  const snapshot = await a.expect(200, "GET", `/documents/v1/rooms/${room}`, { role: "owner" });
  const restText = snapshot.json.document.root.children.find(node => node.properties["breditor/block-id"] === "intro").children.map(child => child.text).join("");
  const expected = "Alice: Shared through a proxy. Bob was here.";
  check(scenario, "WebSocket upgrade and a two-writer collaborative session through the proxy converge", introText(aliceView) === expected && introText(bobFinal) === expected
    && JSON.stringify(aliceView.document) === JSON.stringify(bobFinal.document) && aliceGroups > 0 && bobGroups > 0,
  { alice: introText(aliceView), bob: introText(bobFinal), aliceGroups, bobGroups });
  check(scenario, "document REST read through the proxy returns the collaborative edits", restText === expected, { restText });
  await alice.ws.close();
  await bob.ws.close();
}

/** A valid RGB PNG of about `bytes` bytes (incompressible pixels). */
function png(bytes, seed = 1) {
  const side = Math.ceil(Math.sqrt(bytes / 3));
  const chunk = (type, data) => {
    const tag = Buffer.from(type), head = Buffer.alloc(4), foot = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    foot.writeUInt32BE(crc32(Buffer.concat([tag, data])));
    return Buffer.concat([head, tag, data, foot]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const raw = Buffer.alloc((side * 3 + 1) * side);
  let state = seed * 2654435761 >>> 0;
  for (let i = 0; i < raw.length; i += 1) {
    if (i % (side * 3 + 1) === 0) { raw[i] = 0; continue; }
    state = (state * 1664525 + 1013904223) >>> 0;
    raw[i] = state >>> 24;
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw, { level: 0 })), chunk("IEND", Buffer.alloc(0))]);
}

async function usage(endpoint) {
  const reply = await endpoint.expect(200, "GET", "/documents/v1/tenants/usage", { role: "administrator" });
  return reply.json.addresses;
}

/** Hold `CAP` authenticated sockets from one client address; return them. */
async function holdCap(endpoint, room, headers) {
  const held = [];
  for (let i = 0; i < CAP; i += 1) {
    const { ws, refused } = await endpoint.roomSocket(room, "owner", { headers });
    if (refused) throw Error(`socket ${i + 1} of ${CAP} refused: ${JSON.stringify(refused).slice(0, 300)}`);
    held.push(ws);
  }
  return held;
}
async function release(held) {
  for (const ws of held) await ws.close();
  await pause(300);
}
const spoof = { "X-Forwarded-For": "198.51.100.7", Forwarded: "for=198.51.100.7" };

/** Trusted proxy: each client has its own cap, a spoofed header does not move the client. */
async function attribution(scenario, a, b, room, { header }) {
  const before = await usage(b);
  const held = await holdCap(a, room, spoof);
  const over = await a.upgrade(`/rooms/${room}/ws`, { headers: spoof });
  check(scenario, `client A's socket past connectionsPerAddress (${CAP}) gets 429 connectionsPerAddress through the proxy`,
    over.status === 429 && over.json?.quota === "connectionsPerAddress" && over.headers["retry-after"] === "1",
  { status: over.status, body: over.json ?? over.text?.slice(0, 200), retryAfter: over.headers?.["retry-after"] });
  const restA = await a.request("GET", `/documents/v1/rooms/${room}`, { role: "owner", headers: { "X-Forwarded-For": "198.51.100.8" } });
  check(scenario, "client A's REST call at its cap is refused the same way, whatever X-Forwarded-For it sends", restA.status === 429 && restA.json?.quota === "connectionsPerAddress", { status: restA.status, body: restA.json ?? restA.text?.slice(0, 200) });
  const restB = await b.request("GET", `/documents/v1/rooms/${room}`, { role: "editor" });
  const socketB = await b.roomSocket(room, "editor");
  check(scenario, "client B (another address behind the same proxy) is unaffected", restB.status === 200 && Boolean(socketB.ws), { restB: restB.status, socketB: socketB.refused?.status ?? 101 });
  await socketB.ws?.close();
  await release(held);
  const recovered = await a.request("GET", `/documents/v1/rooms/${room}`, { role: "owner" });
  check(scenario, "client A recovers once its sockets close", recovered.status === 200, { status: recovered.status });
  const after = await usage(b);
  const proxies = after.trustedProxies;
  check(scenario, "the administrator address report shows the trusted proxy, the header read and forwarded requests",
    proxies?.header === header && proxies.forwardedRequests > (before.trustedProxies?.forwardedRequests ?? 0)
      && after.refusals.connectionsPerAddress >= before.refusals.connectionsPerAddress + 2,
  { trustedProxies: proxies, refusals: after.refusals.connectionsPerAddress });
}

/** Untrusted proxy: every client shares the proxy's address and its cap. */
async function sharedLimit(scenario, a, b, room, edge) {
  const held = [];
  for (const [endpoint, role] of [[a, "owner"], [a, "owner"], [b, "editor"]]) {
    const { ws, refused } = await endpoint.roomSocket(room, role, { headers: spoof });
    if (refused) throw Error(`setup socket refused: ${JSON.stringify(refused).slice(0, 200)}`);
    held.push(ws);
  }
  const restB = await b.request("GET", `/documents/v1/rooms/${room}`, { role: "editor" });
  const socketB = await b.upgrade(`/rooms/${room}/ws`);
  check(scenario, "without --trusted-proxies, clients A and B share the proxy's cap: B's next request fails once A and B hold 3", restB.status !== 200 && socketB.status !== 101,
    { restB: restB.status, restBody: restB.text?.slice(0, 120), socketB: socketB.status });
  observe(scenario, "what a client sees when the relay refuses the proxy's connection at accept", { proxy: edge, rest: restB.status, upgrade: socketB.status });
  await release(held);
  const after = await usage(b);
  check(scenario, "the address report has no trustedProxies section and counts accept refusals", after.trustedProxies === undefined && after.refusals.connectionsPerAddress >= 2,
    { trustedProxies: after.trustedProxies ?? null, refusals: after.refusals.connectionsPerAddress });
}

/** A peer outside the trusted network connecting straight to the relay cannot claim addresses. */
async function rogue(scenario, relayEndpoint, b, room) {
  const before = await usage(b);
  const held = [];
  for (let i = 0; i < CAP; i += 1) {
    const forged = { "X-Forwarded-For": `198.51.100.${20 + i}`, Forwarded: `for=198.51.100.${20 + i}` };
    const { ws, refused } = await relayEndpoint.roomSocket(room, "owner", { headers: forged });
    if (refused) throw Error(`rogue socket ${i + 1} refused: ${JSON.stringify(refused).slice(0, 200)}`);
    held.push(ws);
  }
  const over = await relayEndpoint.upgrade(`/rooms/${room}/ws`, { headers: { "X-Forwarded-For": "198.51.100.99", Forwarded: "for=198.51.100.99" } });
  check(scenario, "a direct peer outside --trusted-proxies sending a fresh forged address per connection still hits its own cap (closed at accept)", over.status === 0, { status: over.status, error: over.error });
  const viaProxy = await b.request("GET", `/documents/v1/rooms/${room}`, { role: "editor" });
  check(scenario, "the trusted proxy's clients are unaffected meanwhile", viaProxy.status === 200, { status: viaProxy.status });
  await release(held);
  const after = await usage(b);
  check(scenario, "the forged headers were never read: forwarded and fallback counters moved only for proxied requests",
    after.trustedProxies.fallbackRequests === before.trustedProxies.fallbackRequests,
  { before: before.trustedProxies, after: after.trustedProxies });
}

/** Proxy body limit vs the relay's maxRequestBytes and 10 MiB asset limit. */
async function bodies(scenario, a, room) {
  const big = Buffer.alloc(MAX_REQUEST_BYTES + 1024, 0x20);
  const json = Buffer.concat([Buffer.from('{"room":"oversize","pad":"'), big, Buffer.from('"}')]);
  const overRelay = await a.request("POST", "/documents/v1/rooms", { role: "owner", bytes: json, contentType: "application/json" });
  check(scenario, `a JSON body over the relay's maxRequestBytes (${MAX_REQUEST_BYTES}) gets the relay's 413 through the proxy`, overRelay.status === 413, { status: overRelay.status, server: overRelay.headers?.server ?? null });
  const asset = png(2 * 1024 * 1024);
  const id = `sha256:${sha256(asset)}`;
  const put = await a.request("PUT", `/rooms/${room}/assets/${id}`, { role: "owner", bytes: asset, contentType: "image/png" });
  check(scenario, `a ${(asset.length / 1048576).toFixed(1)} MiB PNG asset (relay limit 10 MiB) is accepted through the proxy`, put.status === 200, { status: put.status, bytes: asset.length, body: put.text?.slice(0, 160) });
  const tooBig = Buffer.alloc(MAX_ASSET_BYTES + 1, 1);
  const refused = await a.request("PUT", `/rooms/${room}/assets/sha256:${sha256(tooBig)}`, { role: "owner", bytes: tooBig, contentType: "image/png" });
  check(scenario, "an asset one byte over 10 MiB is refused with a clean 413 (by the proxy or the relay)", refused.status === 413, { status: refused.status, server: refused.headers?.server ?? null, body: refused.text?.slice(0, 80) });
}

/** An idle authenticated socket stays open through the proxy past nginx's 60 s default timeout. */
async function idle(scenario, a, room, seconds, expectOpen) {
  const { ws } = await a.roomSocket(room, "owner");
  let closedAt = null;
  const started = Date.now();
  ws.closed.then(code => { closedAt = { code, seconds: (Date.now() - started) / 1000 }; });
  await pause(seconds * 1000);
  let alive = false;
  if (!closedAt) {
    try { alive = (await ws.request({ kind: "sync" }))?.kind === "catchup"; } catch { alive = false; }
  }
  check(scenario, `an idle room socket ${expectOpen ? "stays open" : "is closed by the proxy"} after ${seconds} s through the proxy`, alive === expectOpen,
    { alive, closed: closedAt, relayPingsReceived: ws.pings ?? 0 });
  if (alive) await ws.close(); else ws.destroy();
}

/** Graceful SIGTERM drain while a socket is open through the proxy, then restart and read back. */
async function drain(scenario, a, room, relayName) {
  const { ws } = await a.roomSocket(room, "owner");
  const started = Date.now();
  docker(["stop", "-t", "30", relayName]);
  const stopSeconds = (Date.now() - started) / 1000;
  const code = await Promise.race([ws.closed, pause(10_000).then(() => "no close")]);
  const exit = docker(["inspect", "-f", "{{.State.ExitCode}}", relayName]);
  const logs = docker(["logs", relayName], { allowFailure: true }) ?? "";
  const downAt = Date.now();
  const during = await a.request("GET", `/documents/v1/rooms/${room}`, { role: "owner", timeout: 75_000 });
  const downSeconds = (Date.now() - downAt) / 1000;
  check(scenario, "SIGTERM drain: the proxied socket receives close 1001 and the relay exits 0", code === 1001 && exit === "0", { closeCode: code, exit, stopSeconds });
  // A stopped container's address stops answering, so the proxy waits out its connect timeout
  // (nginx 60 s -> 504, Caddy's 3 s dial timeout -> 502). A stopped process on a live host is
  // refused at once instead.
  check(scenario, "while the relay is down the proxy answers a clean 502/503/504", [502, 503, 504].includes(during.status),
    { status: during.status, seconds: downSeconds, server: during.headers?.server ?? null });
  observe(scenario, "relay shutdown output (last lines)", { tail: logs.split("\n").slice(-3) });
  docker(["start", relayName]);
  await waitListening(relayName, 1);
  await pause(1000);
  const after = await a.request("GET", `/documents/v1/rooms/${room}`, { role: "owner" });
  const text = after.json?.document?.root?.children?.[0]?.children?.map(child => child.text).join("");
  check(scenario, "after restart the room reads back through the same proxy", after.status === 200 && text?.includes("Alice:"), { status: after.status, text });
}

// ---------------------------------------------------------------- scenarios
const endpoints = () => ({
  a: new Endpoint({ port: ports.a, servername: SERVERNAME, ca: readFileSync(join(tlsDir, "ca.pem")), origin: ORIGIN, roles }),
  b: new Endpoint({ port: ports.b, servername: SERVERNAME, ca: readFileSync(join(tlsDir, "ca.pem")), origin: ORIGIN, roles }),
  rogue: new Endpoint({ port: ports.rogue, servername: SERVERNAME, ca: readFileSync(join(tlsDir, "ca.pem")), origin: ORIGIN, roles }),
});

/** The documented same-host layout: proxy and relay share one network namespace, relay on 127.0.0.1:8080. */
async function sameHost(scenario, proxy, { trusted = true, idleSeconds = 0, nginxConf } = {}) {
  const config = `${PREFIX}-config`;
  const relay = `${PREFIX}-relay-${scenario}`;
  const command = documentedRelayCommand();
  const at = command.indexOf("--trusted-proxies");
  const documentedFlags = trusted ? command.slice(at) : [];
  const listening = await startRelay({ name: relay, ip: EDGE_IP, address: command[5], extra: documentedFlags, rooms: roomsVolume(scenario), config });
  const proxyName = `${PREFIX}-${proxy}-${scenario}`;
  if (proxy === "nginx") startNginx(proxyName, nginxConf ?? block("nginx"), ["--network", `container:${relay}`]);
  else startCaddy(proxyName, documentedCaddyfile(), ["--network", `container:${relay}`]);
  const { a, b } = endpoints();
  await waitEdge(a);
  check(scenario, "relay listening event reports the documented trusted-proxy settings", trusted
    ? listening.trustedProxies === 2 && listening.trustedProxyHeader === "x-forwarded-for" && listening.public === false
    : listening.trustedProxies === undefined, { listening });
  const room = `room-${scenario}`;
  await createRoom(a, room);
  if (trusted) {
    await collaborate(scenario, a, b, room);
    await attribution(scenario, a, b, room, { header: "x-forwarded-for" });
    await bodies(scenario, a, room);
    if (idleSeconds) await idle(scenario, a, room, idleSeconds, true);
  } else {
    await sharedLimit(scenario, a, b, room, proxy);
  }
  remove(proxyName);
  remove(relay);
}

/** The documented cross-host layout: the proxy reaches the relay over TLS, only its address is trusted. */
async function crossHost(scenario, proxy, { header }) {
  const config = `${PREFIX}-config`;
  const relay = `${PREFIX}-relay-${scenario}`;
  const listening = await startRelay({
    name: relay, ip: RELAY_IP, address: "0.0.0.0:8443", rooms: roomsVolume(scenario), config,
    extra: ["--tls-cert", "/etc/breditor/tls/chain.pem", "--tls-key", "/etc/breditor/tls/key.pem", "--public",
      "--trusted-proxies", `${EDGE_IP}/32`, "--trusted-proxy-header", header],
  });
  const proxyName = `${PREFIX}-${proxy}-${scenario}`;
  const net = ["--network", NETWORK, "--ip", EDGE_IP];
  if (proxy === "nginx") {
    // Inner-proxy form from the doc: append to X-Forwarded-For; the relay walks from the right.
    startNginx(proxyName, `map $http_upgrade $connection_upgrade { default upgrade; "" close; }
server {
  listen 443 ssl;
  server_name ${SERVERNAME};
  ssl_certificate     /etc/breditor/tls/chain.pem;
  ssl_certificate_key /etc/breditor/tls/key.pem;
  client_max_body_size 10m;
  location / {
    proxy_pass https://${RELAY_IP}:8443;
    proxy_ssl_verify on;
    proxy_ssl_trusted_certificate /etc/breditor/tls/ca.pem;
    proxy_ssl_server_name on;
    proxy_ssl_name ${SERVERNAME};
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header Forwarded "";
    proxy_read_timeout 1h;
  }
}
`, net);
  } else {
    startCaddy(proxyName, `${SERVERNAME} {
  tls /etc/breditor/tls/chain.pem /etc/breditor/tls/key.pem
  reverse_proxy https://${RELAY_IP}:8443 {
    header_up Forwarded "for={remote_host}"
    transport http {
      tls_trust_pool file /etc/breditor/tls/ca.pem
      tls_server_name ${SERVERNAME}
    }
  }
}
`, net);
  }
  const { a, b, rogue: direct } = endpoints();
  await waitEdge(a);
  check(scenario, "relay listening event: TLS, --public, one trusted network and the selected header", listening.tls === true && listening.public === true
    && listening.trustedProxies === 1 && listening.trustedProxyHeader === header, { listening });
  const room = `room-${scenario}`;
  await createRoom(a, room);
  await collaborate(scenario, a, b, room);
  await attribution(scenario, a, b, room, { header });
  await rogue(scenario, direct, b, room);
  await drain(scenario, a, room, relay);
  remove(proxyName);
  remove(relay);
}

function environment() {
  const digest = image => docker(["image", "inspect", "-f", "{{if .RepoDigests}}{{index .RepoDigests 0}}{{else}}{{.Id}}{{end}}", image]);
  return {
    docker: docker(["version", "-f", "{{.Server.Version}} {{.Server.Os}}/{{.Server.Arch}}"]),
    kernel: docker(["run", "--rm", "--network", "none", IMAGES.debian, "uname", "-srm"]),
    images: { relay: docker(["image", "inspect", "-f", "{{.Id}}", relayImage]), nginx: digest(IMAGES.nginx), caddy: digest(IMAGES.caddy), debian: digest(IMAGES.debian) },
    caddyVersion: docker(["run", "--rm", "--network", "none", IMAGES.caddy, "caddy", "version"]),
    nativeClientSha256: sha256(readFileSync(nativeClient)),
  };
}
function nginxVersion() {
  try {
    const result = execFileSync("docker", ["run", "--rm", "--network", "none", IMAGES.nginx, "sh", "-c", "nginx -v 2>&1"], { encoding: "utf8" });
    return result.trim();
  } catch { return null; }
}

function cleanup() {
  native?.close();
  for (const name of [...created.containers]) remove(name);
  for (const volume of created.volumes) docker(["volume", "rm", "-f", volume], { allowFailure: true });
  for (const name of created.networks) docker(["network", "rm", name], { allowFailure: true });
  if (!keep) rmSync(scratch, { recursive: true, force: true });
}

const scenarios = [
  ["nginx-same-host", () => sameHost("nginx-same-host", "nginx", { idleSeconds: 75 })],
  ["caddy-same-host", () => sameHost("caddy-same-host", "caddy", { idleSeconds: 75 })],
  ["nginx-untrusted", () => sameHost("nginx-untrusted", "nginx", { trusted: false })],
  ["nginx-cross-host-tls", () => crossHost("nginx-cross-host-tls", "nginx", { header: "x-forwarded-for" })],
  ["caddy-cross-host-forwarded", () => crossHost("caddy-cross-host-forwarded", "caddy", { header: "forwarded" })],
  ["nginx-default-read-timeout", async () => {
    const conf = block("nginx").replace(/\n\s*proxy_read_timeout[^\n]*/u, "");
    const scenario = "nginx-default-read-timeout";
    const relay = `${PREFIX}-relay-${scenario}`;
    const command = documentedRelayCommand();
    await startRelay({ name: relay, ip: EDGE_IP, address: command[5], extra: command.slice(command.indexOf("--trusted-proxies")), rooms: roomsVolume(scenario), config: `${PREFIX}-config` });
    startNginx(`${PREFIX}-nginx-${scenario}`, conf, ["--network", `container:${relay}`]);
    const { a } = endpoints();
    await waitEdge(a);
    await createRoom(a, `room-${scenario}`);
    await idle(scenario, a, `room-${scenario}`, 75, false);
    remove(`${PREFIX}-nginx-${scenario}`);
    remove(relay);
  }],
];

let failure;
const started = new Date();
try {
  for (const image of [relayImage, ...Object.values(IMAGES)]) {
    if (docker(["image", "inspect", image], { allowFailure: true }) === null) throw Error(`image ${image} is not present locally (this script never pulls)`);
  }
  certificates();
  relayConfiguration();
  configVolume();
  network();
  forwarders();
  native = new Native();
  fingerprint = await native.request({ op: "fingerprint", configuration });
  for (const [name, body] of scenarios) {
    if (only && !only.includes(name)) continue;
    try { await body(); } catch (error) {
      check(name, "scenario completed", false, { error: String(error.stack ?? error).slice(0, 1500) });
      for (const container of [...created.containers]) if (container.endsWith(name)) remove(container);
    }
  }
} catch (error) {
  failure = error;
} finally {
  const env = (() => { try { return { ...environment(), nginxVersion: nginxVersion() }; } catch (error) { return { error: String(error) }; } })();
  cleanup();
  const record = {
    format: "breditor/relay-proxy-dry-run", formatVersion: 1,
    startedAt: started.toISOString(), finishedAt: new Date().toISOString(),
    source: { commit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(), dirty: execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).length > 0 },
    environment: env,
    relayLimits: { connectionsPerAddress: CAP, maxRequestBytes: MAX_REQUEST_BYTES, assetBytes: MAX_ASSET_BYTES, isolationDecode: true },
    checks, observations,
    passed: !failure && checks.length > 0 && checks.every(entry => entry.passed),
    error: failure ? String(failure.stack ?? failure) : undefined,
  };
  if (outPath) writeFileSync(outPath, JSON.stringify(record, null, 1) + "\n");
  console.log(`${checks.filter(entry => entry.passed).length}/${checks.length} checks passed${failure ? `; stopped: ${failure.message}` : ""}`);
  process.exitCode = record.passed ? 0 : 1;
}
