/**
 * Login, limit, certificate and monitoring checks against the relay installed as a systemd service
 * on a disposable Linux host. Run by `scripts/relay-deploy-dry-run.mjs --host`, which installs the
 * reference unit, passes its helpers here and removes everything afterwards.
 *
 * Each simulated client has its own loopback source address, so one client's refusals never affect
 * another's checks. The limits are lowered so that each is reached by a handful of requests.
 */
import { spawn } from "node:child_process";
import { createHmac, generateKeyPairSync } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import net from "node:net";
import tls from "node:tls";

const METRICS = "127.0.0.1:9464";
const PROMETHEUS = "127.0.0.1:19090";
const SMALL_TENANTS = {
  carol: { maxRooms: 1 },
  dave: { requestsPerMinute: 1, requestBurst: 3 },
  erin: { maxConnections: 1 },
  frank: { maxStoredBytes: 4096 },
  gina: { roomCreationsPerHour: 1, roomCreationBurst: 1 },
  harry: { messagesPerMinute: 1, messageBurst: 2 },
};
const LIMITS = {
  maxRooms: 64, maxRequestBytes: 65536, connectionsPerAddress: 8, tlsHandshakesPerAddress: 4, tlsHandshakeTimeoutMillis: 2000,
  requestHeadTimeoutMillis: 2000, authFailuresPerMinute: 1, authFailureBurst: 5,
};

/** The documented alert rules: the guide's YAML block that starts with `groups:`. */
export function documentedRules(guide) {
  const block = /```yaml\n(groups:\n[\s\S]*?)```/u.exec(guide);
  if (!block) throw Error("the deployment guide has no alert rule block");
  return block[1];
}

export async function controls(context) {
  const { check, sh, journal, waitHealthy, api, jwt, roles } = context;
  // With an event log configured, events after `listening` go there instead of stdout.
  const eventLog = () => sh("cat /var/log/breditor/events.jsonl*");
  let last = 10;
  /** A client with its own source address. */
  const client = () => context.connect({ localAddress: `127.0.1.${last += 1}` });
  for (const name of Object.keys(SMALL_TENANTS)) roles[name] = { principal: name, token: jwt(name) };
  const install = (path, text) => {
    mkdirSync("/opt/stage/next", { recursive: true, mode: 0o700 });
    writeFileSync("/opt/stage/next/file", text, { mode: 0o600 });
    // Installed beside the target and renamed, so the relay never reads half a file.
    sh(`install -o root -g breditor -m 0640 /opt/stage/next/file ${path}.new && mv ${path}.new ${path}`);
  };
  const revoke = subjects => install("/etc/breditor/revocations.json",
    JSON.stringify({ format: "breditor/relay-revocations", formatVersion: 1, subjects, tokenIds: [], sessions: [] }));

  // Reconfigure: low limits, a revocation file, a one-second recheck and the metrics listener.
  const apiConfig = JSON.parse(sh("cat /etc/breditor/api.json"));
  apiConfig.creators = ["alice", ...Object.keys(SMALL_TENANTS)];
  apiConfig.limits = LIMITS;
  apiConfig.tenants.groups.push(...Object.entries(SMALL_TENANTS).map(([id, limits]) => ({ id, principals: [id], limits })));
  install("/etc/breditor/api.json", JSON.stringify(apiConfig));
  const identity = JSON.parse(sh("cat /etc/breditor/identity.json"));
  identity.jwt.oidc.clockSkewSeconds = 0;
  identity.recheckSeconds = 1;
  identity.revocationFile = "/etc/breditor/revocations.json";
  install("/etc/breditor/identity.json", JSON.stringify(identity));
  revoke([]);
  sh(`mkdir -p /etc/systemd/system/breditor-relay.service.d
{ echo '[Service]'; echo 'ExecStart='; sed -n 's|^ExecStart=.*|& --metrics-listen ${METRICS}|p' /etc/systemd/system/breditor-relay.service; } > /etc/systemd/system/breditor-relay.service.d/metrics.conf
systemctl daemon-reload && systemctl restart breditor-relay`);
  if (!check("controls", "the relay starts with low limits, a revocation file and the metrics listener", await waitHealthy(api), { journal: journal().split("\n").slice(-5) })) return;

  for (const [name, body] of [["login", login], ["limits", limits], ["revocation", revocation], ["certificate", certificate], ["monitoring", monitoring]]) {
    try { await body(name); } catch (error) { check(name, "scenario completed", false, { error: String(error.stack ?? error).slice(0, 1500) }); }
  }

  async function login(scenario) {
    const now = Math.floor(Date.now() / 1000);
    const other = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
    const [head, body, signature] = jwt("alice").split(".");
    const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
    const header = JSON.parse(Buffer.from(head, "base64url"));
    const hmacInput = `${encode({ ...header, alg: "HS256" })}.${body}`;
    const publicKey = sh("cat /etc/breditor/keys.json");
    const refused = {
      "no token": undefined,
      "an expired token": jwt("alice", { claims: { iat: now - 7200, exp: now - 60 } }),
      "a token without an expiry": jwt("alice", { claims: { exp: undefined } }),
      "a token not valid yet": jwt("alice", { claims: { nbf: now + 600 } }),
      "a token for another audience": jwt("alice", { claims: { aud: "another-service" } }),
      "a token from another issuer": jwt("alice", { claims: { iss: "https://other.example.test/" } }),
      "a token naming an unknown key": jwt("alice", { header: { kid: "unknown" } }),
      "a token signed by another key": jwt("alice", { key: other }),
      "an unsigned token (alg none)": `${encode({ ...header, alg: "none" })}.${body}.`,
      "a token signed with the public key as a shared secret (HS256)": `${hmacInput}.${createHmac("sha256", publicKey).update(hmacInput).digest("base64url")}`,
      "a token whose subject was changed after signing": `${head}.${encode({ ...JSON.parse(Buffer.from(body, "base64url")), sub: "ops" })}.${signature}`,
    };
    const read = (token, from) => from.request("GET", "/documents/v1/rooms/unit-room", { headers: token ? { authorization: `Bearer ${token}` } : {} });
    const good = await read(roles.owner.token, client());
    check(scenario, "a valid token reads its own room", good.status === 200, { status: good.status });
    for (const [name, token] of Object.entries(refused)) {
      const reply = await read(token, client());
      check(scenario, `${name} is refused with 401`, reply.status === 401 && !reply.text.includes("Deployed."), { status: reply.status, body: reply.text?.slice(0, 200) });
    }
    const foreign = await client().request("GET", "/documents/v1/rooms/unit-room", { role: "carol" });
    check(scenario, "a valid user of another tenant cannot read the room", foreign.status === 403 && !foreign.text.includes("Deployed."), { status: foreign.status });
    const usage = await client().request("GET", "/documents/v1/tenants/usage", { role: "owner" });
    check(scenario, "an ordinary user cannot read the administrator report", usage.status === 403, { status: usage.status });
    const socket = await openSocket(client(), "unit-room", { principal: "alice", token: refused["an expired token"] });
    check(scenario, "a live socket refuses an expired token", socket.reply?.code === "unauthenticated" || socket.reply?.code === "permission_denied", { reply: socket.reply });
    const short = await openSocket(client(), "unit-room", { principal: "alice", token: jwt("alice", { claims: { exp: Math.floor(Date.now() / 1000) + 4 } }) });
    const closed = await within(short.ws.closed, 10_000);
    check(scenario, "an open socket is closed soon after its token expires", short.reply?.kind === "authenticated" && closed !== "open", { first: short.reply?.kind, closed });
  }

  async function limits(scenario) {
    const create = (from, room, role) => context.createRoom(from, room, role);
    const carol = client();
    const rooms = [await create(carol, "carol-one", "carol"), await create(carol, "carol-two", "carol")];
    check(scenario, "maxRooms: the second room is refused", rooms[0].status === 201 && rooms[1].status === 403 && rooms[1].json?.quota === "rooms", { statuses: rooms.map(r => [r.status, r.json]) });
    const gina = client();
    const created = [await create(gina, "gina-one", "gina"), await create(gina, "gina-two", "gina")];
    check(scenario, "roomCreations: the second creation is rate limited", created[0].status === 201 && created[1].status === 429 && created[1].json?.quota === "roomCreations", { statuses: created.map(r => [r.status, r.json]) });
    const dave = client();
    const calls = [];
    for (let i = 0; i < 4; i += 1) calls.push(await dave.request("GET", "/documents/v1/usage", { role: "dave" }));
    check(scenario, "requests: the call past the burst gets 429 with Retry-After", calls.slice(0, 3).every(r => r.status === 200) && calls[3].status === 429 && calls[3].json?.quota === "requests" && Number(calls[3].headers["retry-after"]) >= 1,
      { statuses: calls.map(r => r.status), last: calls[3].json });
    const frank = client();
    const room = await create(frank, "frank-one", "frank");
    const upload = seed => { const bytes = context.png(seed, 64); return frank.request("PUT", `/rooms/frank-one/assets/sha256:${context.sha256(bytes)}`, { role: "frank", bytes, contentType: "image/png" }); };
    const uploads = [await upload(1), await upload(2)];
    check(scenario, "storedBytes: a write past the tenant's storage is refused", room.status === 201 && uploads[1].status === 403 && uploads[1].json?.quota === "bytes", { create: room.status, uploads: uploads.map(r => [r.status, r.json]) });
    const erin = client();
    await create(erin, "erin-one", "erin");
    const first = await openSocket(erin, "erin-one", roles.erin);
    const second = await openSocket(erin, "erin-one", roles.erin);
    check(scenario, "connections: the tenant's second socket is refused", first.reply?.kind === "authenticated" && second.reply?.code === "quota_exceeded" && second.reply?.quota === "connections", { second: second.reply });
    await first.ws?.close();
    const harry = client();
    await create(harry, "harry-one", "harry");
    const talk = await openSocket(harry, "harry-one", roles.harry);
    const messages = [];
    for (let i = 0; i < 3; i += 1) messages.push(await talk.ws.send({ kind: "sync" }));
    check(scenario, "messages: a socket message past the burst is rate limited and the socket stays open", messages[2]?.code === "rate_limited" && messages[2]?.quota === "messages" && !talk.ws.socket.destroyed, { last: messages[2], kinds: messages.map(m => m?.kind) });
    await talk.ws.close();
    const big = await client().request("POST", "/documents/v1/rooms", { role: "owner", json: { padding: "x".repeat(LIMITS.maxRequestBytes) } });
    check(scenario, "maxRequestBytes: an oversized body gets 413", big.status === 413, { status: big.status });

    const attacker = client();
    const guesses = [];
    for (let i = 0; i < LIMITS.authFailureBurst; i += 1) guesses.push((await attacker.request("GET", "/documents/v1/usage", { headers: { authorization: "Bearer wrong" } })).status);
    const blocked = await attacker.request("GET", "/documents/v1/usage", { role: "owner" });
    const neighbour = await client().request("GET", "/documents/v1/usage", { role: "owner" });
    check(scenario, "authFailures: repeated bad logins block that address, even with a valid token, and no other address",
      guesses.every(status => status === 401) && blocked.status === 429 && blocked.json?.quota === "authFailures" && neighbour.status === 200, { guesses, blocked: [blocked.status, blocked.json], neighbour: neighbour.status });

    // Silent TCP connections fill the handshake budget; the next one is closed at once, the rest in time.
    const slow = client();
    const silent = [];
    for (let i = 0; i < LIMITS.tlsHandshakesPerAddress; i += 1) silent.push(await rawConnection(slow));
    await context.pause(200);
    const over = await rawConnection(slow);
    const overClosed = await within(over.closed, 1000);
    const early = silent.filter(entry => entry.socket.destroyed).length;
    const timedOut = await within(Promise.all(silent.map(entry => entry.closed)), 6000);
    check(scenario, "tlsHandshakes: one more unfinished handshake is closed at once and the others time out", overClosed !== "open" && early === 0 && timedOut !== "open", { overClosed, early, timedOut: timedOut !== "open" });

    const crowd = client();
    const idle = [];
    for (let i = 0; i < LIMITS.connectionsPerAddress; i += 1) idle.push(await tlsConnection(crowd));
    const extra = await crowd.request("GET", "/health", { timeout: 3000 });
    const elsewhere = await client().request("GET", "/health", { timeout: 3000 });
    const idleClosed = await within(Promise.all(idle.map(entry => entry.closed)), 8000);
    const recovered = await crowd.request("GET", "/health", { timeout: 3000 });
    check(scenario, "connectionsPerAddress: a connection past the cap is closed, another address is served, and idle ones are closed so the client recovers",
      extra.status === 0 && elsewhere.status === 200 && idleClosed !== "open" && recovered.status === 200, { extra: extra.status, elsewhere: elsewhere.status, idleClosed: idleClosed !== "open", recovered: recovered.status });
    const alive = await client().request("GET", "/documents/v1/rooms/unit-room", { role: "owner" });
    check(scenario, "an ordinary user is still served after all refusals", alive.status === 200, { status: alive.status });
  }

  async function revocation(scenario) {
    const bob = client();
    const open = await openSocket(bob, "unit-room", roles.editor);
    const alice = await openSocket(client(), "unit-room", roles.owner);
    revoke(["bob"]);
    sh("systemctl reload breditor-relay");
    const closed = await within(open.ws.closed, 5000);
    const read = await bob.request("GET", "/documents/v1/rooms/unit-room", { role: "editor" });
    check(scenario, "revoking a user and reloading closes their open socket and refuses their token", open.reply?.kind === "authenticated" && closed !== "open" && read.status === 401, { closed, read: read.status });
    check(scenario, "another user's socket stays open", !alice.ws.socket.destroyed, {});
    install("/etc/breditor/revocations.json", "{ not json");
    sh("systemctl reload breditor-relay");
    await context.pause(1000);
    const still = await bob.request("GET", "/documents/v1/rooms/unit-room", { role: "editor" });
    check(scenario, "a damaged revocation file is reported and the previous list stays in force", still.status === 401 && eventLog().includes('"kind":"revocations-reload-failed"'), { status: still.status });
    revoke([]);
    sh("systemctl reload breditor-relay");
    await context.pause(1000);
    const back = await client().request("GET", "/documents/v1/rooms/unit-room", { role: "editor" });
    check(scenario, "a reinstated user is served again", back.status === 200, { status: back.status });
    await alice.ws.close();
  }

  async function certificate(scenario) {
    const serial = async () => { const entry = await tlsConnection(client()); const value = entry.socket.getPeerCertificate().serialNumber; entry.socket.destroy(); return value; };
    const swap = (chain, key) => { for (const [from, to] of [[chain, "chain"], [key, "key"]]) sh(`install -o root -g breditor -m 0640 /opt/stage/config/tls/${from}.pem /etc/breditor/tls/${to}.pem`); };
    const before = await serial();
    const held = await openSocket(client(), "unit-room", roles.owner);
    swap("renewed-chain", "renewed-key");
    sh("systemctl reload breditor-relay");
    await context.pause(1000);
    const renewed = await serial();
    check(scenario, "a renewed certificate is served after a reload and open sockets stay up", renewed !== before && !held.ws.socket.destroyed, { before, renewed });
    swap("renewed-chain", "key");
    sh("systemctl reload breditor-relay");
    await context.pause(1000);
    check(scenario, "a mismatched key is reported and the working certificate stays in use", await serial() === renewed && eventLog().includes('"kind":"tls-certificate-reload-failed"'), {});
    swap("renewed-chain", "renewed-key");
    sh("systemctl reload breditor-relay");
    await held.ws.close();
  }

  async function monitoring(scenario) {
    const scrape = await fetch(`http://${METRICS}/metrics`);
    const text = await scrape.text();
    check(scenario, "the metrics listener answers on loopback and names no user or room", scrape.status === 200 && text.includes("breditor_relay_build_info") && !/alice|bob|carol|unit-room|acme/u.test(text), { status: scrape.status });
    const outside = await client().request("GET", "/metrics");
    check(scenario, "the public listener does not serve metrics", outside.status === 404, { status: outside.status });
    const value = (name, label) => Number(new RegExp(`^breditor_relay_${name}\\{[^}]*"${label}"[^}]*\\} (\\d+)`, "mu").exec(text)?.[1] ?? NaN);
    const counted = Object.fromEntries([["quota_refusals_total", ["rooms", "bytes", "connections", "requests", "messages", "room_creations"]],
      ["address_refusals_total", ["connections_per_address", "authentication_failures", "blocked_requests", "tls_handshakes_per_address", "tls_handshakes_timed_out"]]]
      .flatMap(([family, labels]) => labels.map(label => [label, value(family, label)])));
    check(scenario, "the metrics count every refusal the limit checks caused", Object.values(counted).every(count => count >= 1), { counted });

    const directory = "/opt/stage/prometheus";
    mkdirSync(directory, { recursive: true });
    writeFileSync(`${directory}/rules.yml`, documentedRules(context.guide));
    // Two worker kinds failing together must raise one alert, not an evaluation error.
    const failing = family => `      - series: 'breditor_relay_${family}_outcomes_total{instance="r",outcome="failed"}'\n        values: '0+1x40'\n`;
    writeFileSync(`${directory}/test.yml`, `rule_files: [rules.yml]\nevaluation_interval: 1m\ntests:\n  - interval: 1m\n    input_series:\n${failing("edit_mirror")}${failing("raster_worker")}`
      + `    alert_rule_test:\n      - eval_time: 30m\n        alertname: BreditorRelayWorkerFailuresRising\n        exp_alerts:\n          - exp_labels: {instance: r}\n            exp_annotations: {summary: "Supervised decode, raster or mirror workers keep crashing or timing out."}\n`);
    const tested = context.shResult(`cd ${directory} && promtool check rules rules.yml 2>&1 && promtool test rules test.yml 2>&1`);
    check(scenario, "promtool accepts the documented alert rules and the worker failure alert fires", tested.status === 0, { output: tested.stdout.slice(-800) });
    writeFileSync(`${directory}/prometheus.yml`, `global: {scrape_interval: 1s, evaluation_interval: 1s}\nrule_files: [rules.yml]\nscrape_configs:\n  - job_name: breditor-relay\n    static_configs: [{targets: ["${METRICS}"]}]\n`);
    const server = spawn("prometheus", [`--config.file=${directory}/prometheus.yml`, `--storage.tsdb.path=${directory}/data`, `--web.listen-address=${PROMETHEUS}`], { stdio: "ignore" });
    try {
      const query = async path => { try { return (await (await fetch(`http://${PROMETHEUS}/api/v1/${path}`)).json()).data; } catch { return null; } };
      const until = async (seconds, test) => { for (let i = 0; i < seconds * 2; i += 1) { const found = await test(); if (found) return found; await context.pause(500); } return null; };
      const ruleList = async () => (await query("rules"))?.groups?.flatMap(group => group.rules) ?? [];
      const up = await until(30, async () => (await query("targets"))?.activeTargets?.find(target => target.health === "up"));
      check(scenario, "a real Prometheus server scrapes the deployed relay", Boolean(up), { lastError: up?.lastError });
      const healthy = await until(20, async () => { const rules = await ruleList(); return rules.length && rules.every(rule => rule.health === "ok") ? rules : null; });
      check(scenario, "it evaluates every documented alert rule without an error", healthy?.length === 7, { rules: (await ruleList()).map(rule => [rule.name, rule.health, rule.lastError]) });
      const stored = await query("query?query=sum(breditor_relay_quota_refusals_total)");
      check(scenario, "the stored refusal count matches the relay's", Number(stored?.result?.[0]?.value?.[1]) >= 6, { stored: stored?.result });
      const state = async name => (await ruleList()).find(rule => rule.name === name)?.state;
      sh("systemctl restart breditor-relay");
      check(scenario, "restarting the relay raises BreditorRelayRestarted", await until(20, async () => await state("BreditorRelayRestarted") === "firing"), { state: await state("BreditorRelayRestarted") });
      sh("systemctl stop breditor-relay");
      check(scenario, "stopping the relay starts BreditorRelayDown (it fires after its two-minute wait)", await until(20, async () => await state("BreditorRelayDown") === "pending"), { state: await state("BreditorRelayDown") });
    } finally {
      server.kill();
      sh("systemctl start breditor-relay");
    }
    check(scenario, "the relay serves again afterwards", await waitHealthy(api, 15), {});
  }
}

/** Resolves the promise's value, or "open" after `ms`. */
const within = (promise, ms) => Promise.race([promise.then(value => value ?? "closed"), new Promise(done => setTimeout(done, ms, "open"))]);

/** A room socket and the relay's reply to its first (authentication) message. */
async function openSocket(from, room, { principal, token }) {
  const opened = await from.upgrade(`/rooms/${room}/ws`);
  if (opened.status !== 101) return { reply: opened.json, status: opened.status };
  const reply = await opened.ws.send({ kind: "authenticate", principal, token, capabilities: [] });
  return { ws: opened.ws, reply };
}

function connection(socket, ready) {
  const closed = new Promise(done => socket.on("close", () => done("closed")));
  socket.on("error", () => {});
  socket.resume();
  return new Promise(done => { socket.once(ready, () => done({ socket, closed })); socket.once("close", () => done({ socket, closed })); });
}
const rawConnection = from => connection(net.connect({ host: from.host, port: from.port, localAddress: from.localAddress }), "connect");
const tlsConnection = from => connection(tls.connect({ host: from.host, port: from.port, localAddress: from.localAddress, servername: from.servername, ca: from.ca }), "secureConnect");
