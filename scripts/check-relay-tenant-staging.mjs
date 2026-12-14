/** Source-bound HTTPS/WSS qualification with disposable tenants on loopback. */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { homedir } from "node:os";
import { dirname, join, relative } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { Agent, WebSocket } from "undici";
import { nativeExecutableEvidence, saveEvidence, sourceEvidence } from "./candidate-release/evidence.mjs";

if (process.argv.length !== 2) throw Error("Usage: node scripts/check-relay-tenant-staging.mjs");
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const source = sourceEvidence(root);
const target = join(root, "target", "owned-history-relay-native");
const resultPath = join(root, "target", "relay-tenant-staging.json");
const embedder = "identity_staging_functional";
const workerName = "breditor-collab-relay";
const cargo = process.env.BREDITOR_CARGO ?? join(homedir(), ".cargo", "bin", "cargo");
execFileSync(cargo, [
  "build", "--manifest-path", "experiments/relay/Cargo.toml", "--features", "server",
  "--locked", "--offline", "--release", "--bin", workerName, "--example", embedder,
], { cwd: root, env: { ...process.env, CARGO_TARGET_DIR: target }, stdio: "inherit", timeout: 1_200_000 });
const binary = join(target, "release", "examples", embedder);
const worker = join(target, "release", workerName);
const binaryEvidence = path => nativeExecutableEvidence(root, relative(root, path)).sha256;
const binaries = { relayEmbedderSha256: binaryEvidence(binary), rasterWorkerSha256: binaryEvidence(worker) };
const scratch = mkdtempSync(join(root, "target", "relay-tenant-staging-"));
const names = ["alpha.breditor.test", "beta.breditor.test"];
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const rows = [];
const hosts = new Map();
const sessions = [];
const sockets = new Set();
let proxy;
let dispatcher;
async function deadline(promise, operation) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(Error(operation + " timed out")), 15_000); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

try {
  const cert = name => join(scratch, name);
  const openssl = (...args) => execFileSync(process.env.BREDITOR_OPENSSL ?? "openssl", args, {
    cwd: scratch, encoding: "utf8", timeout: 30_000, maxBuffer: 64 * 1024,
  });
  openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=Breditor qualification CA",
    "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign,cRLSign",
    "-keyout", "ca.key", "-out", "ca.pem");
  openssl("req", "-new", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=" + names[0],
    "-keyout", "leaf.key", "-out", "leaf.csr");
  writeFileSync(cert("leaf.ext"), "subjectAltName=DNS:" + names.join(",DNS:") + "\nextendedKeyUsage=serverAuth\n");
  openssl("x509", "-req", "-in", "leaf.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial",
    "-days", "2", "-extfile", "leaf.ext", "-out", "leaf.pem");
  const ca = readFileSync(cert("ca.pem"));
  const leaf = readFileSync(cert("leaf.pem"));

  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = { ...publicKey.export({ format: "jwk" }), use: "sig", alg: "ES256", kid: "v1-qualification" };
  writeFileSync(cert("jwks.json"), JSON.stringify({ keys: [jwk] }));
  const makeToken = (issuer, audience) => {
    const now = Math.floor(Date.now() / 1000);
    const encode = data => Buffer.from(JSON.stringify(data)).toString("base64url");
    const message = encode({ alg: "ES256", kid: jwk.kid }) + "." +
      encode({ iss: issuer, aud: audience, sub: "alice", iat: now, exp: now + 600 });
    return message + "." + sign("sha256", Buffer.from(message), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url");
  };

  const route = request => {
    const name = request.socket.servername;
    const expected = name + ":" + proxy.address().port;
    return request.headers.host === expected && request.url?.startsWith("/") ? hosts.get(name) : undefined;
  };
  const upstreamOptions = (request, tenant) => ({
    host: "127.0.0.1", port: tenant.port, path: request.url,
    method: request.method, headers: request.headers, agent: false,
  });
  const forwardRequest = (request, response) => {
    const tenant = route(request);
    if (!tenant) {
      response.writeHead(421, { "content-type": "text/plain" }).end("Unknown tenant");
      return;
    }
    const upstream = http.request(upstreamOptions(request, tenant), remote => {
      response.writeHead(remote.statusCode, remote.headers);
      remote.pipe(response);
    });
    upstream.on("error", () => response.destroy());
    response.once("close", () => upstream.destroy());
    if (request.headers.expect === "100-continue") {
      // Acknowledge the request only when the relay begins reading its body.
      upstream.once("continue", () => response.writeContinue());
      upstream.flushHeaders();
    }
    request.pipe(upstream);
  };
  proxy = https.createServer({ key: readFileSync(cert("leaf.key")), cert: leaf, minVersion: "TLSv1.2" }, forwardRequest);
  proxy.on("checkContinue", forwardRequest);
  proxy.on("connection", socket => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  proxy.on("upgrade", (request, client, firstBytes) => {
    const tenant = route(request);
    if (!tenant) {
      client.end("HTTP/1.1 421 Misdirected Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
      return;
    }
    const upstream = http.request(upstreamOptions(request, tenant));
    upstream.on("response", response => {
      response.resume();
      client.end("HTTP/1.1 " + response.statusCode + " Refused\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    });
    upstream.on("upgrade", (response, socket, remoteBytes) => {
      const headers = [];
      for (let i = 0; i < response.rawHeaders.length; i += 2) {
        headers.push(response.rawHeaders[i] + ": " + response.rawHeaders[i + 1]);
      }
      client.write(["HTTP/1.1 101 Switching Protocols", ...headers, "", ""].join("\r\n"));
      if (remoteBytes.length) client.write(remoteBytes);
      if (firstBytes.length) socket.write(firstBytes);
      socket.on("error", () => client.destroy());
      client.on("error", () => socket.destroy());
      client.once("close", () => socket.destroy());
      client.pipe(socket).pipe(client);
    });
    upstream.on("error", () => client.destroy());
    upstream.end();
  });

  const startTenant = async name => {
    const directory = join(scratch, name);
    mkdirSync(directory, { recursive: true });
    const tenant = {
      name, origin: "https://" + name + ":" + proxy.address().port,
      issuer: "https://issuer." + name + "/", audience: "document-api:" + name,
    };
    const child = spawn(binary, [directory, tenant.origin, tenant.issuer, tenant.audience, cert("jwks.json"), worker], { stdio: ["ignore", "pipe", "pipe"] });
    const closed = new Promise(resolve => child.once("close", (code, signal) => resolve({ code, signal })));
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    let error = "";
    child.on("error", failure => { error = failure.message; });
    child.stderr.on("data", bytes => { error = (error + bytes.toString()).slice(-4096); });
    const session = { child, closed, lines, get error() { return error; } };
    sessions.push(session);
    const first = await deadline(lines.next(), "Relay launch");
    assert.equal(first.done, false, error);
    const report = JSON.parse(first.value);
    assert.ok(Number.isInteger(report.listening) && report.listening > 0 && report.listening <= 65535);
    Object.assign(tenant, report, { port: report.listening, session, token: makeToken(tenant.issuer, tenant.audience) });
    hosts.set(name, tenant);
    return tenant;
  };
  const stopTenants = async (tenants, expectedDecode, phase) => {
    for (const socket of sockets) socket.destroy();
    const reports = await Promise.all(tenants.map(async tenant => {
      const session = tenant.session;
      assert.equal(session.child.kill("SIGINT"), true, session.error);
      const [summary, { code, signal }] = await deadline(
        Promise.all([session.lines.next(), session.closed]),
        "Relay drain",
      );
      assert.equal(signal, null, session.error);
      assert.equal(code, 0, session.error);
      assert.equal(summary.done, false, session.error);
      return JSON.parse(summary.value);
    }));
    const documentDecodeStats = reports.map(report => report.documentDecodeStats);
    assert.deepEqual(documentDecodeStats, expectedDecode);
    for (const tenant of tenants) {
      rows.push({ name: `${tenant.name} reports final decode outcomes at shutdown (${phase})`, kind: "document-workers-drained" });
    }
    return { workerStats: reports.map(report => report.workerStats), documentDecodeStats };
  };

  const request = (tenant, method, path, { token, data, contentType, overrideHost } = {}) => new Promise((resolve, reject) => {
    const headers = { host: overrideHost ?? new URL(tenant.origin).host, origin: tenant.origin };
    if (token) headers.authorization = "Bearer " + token;
    if (data) {
      headers["content-type"] = contentType;
      headers["content-length"] = data.length;
    }
    const client = https.request({
      host: "127.0.0.1", port: proxy.address().port, servername: tenant.name, ca,
      method, path, headers, agent: false, timeout: 10000,
    }, response => {
      const protocol = response.socket.getProtocol();
      const authorized = response.socket.authorized;
      const parts = [];
      response.on("data", part => parts.push(part));
      response.on("end", () => {
        const body = Buffer.concat(parts);
        resolve({ status: response.statusCode, headers: response.headers, body, protocol, authorized });
      });
      response.on("error", reject);
    });
    client.on("timeout", () => client.destroy(Error("HTTPS request timed out")));
    client.on("error", reject);
    client.end(data);
  });

  const lookup = (_host, options, callback) => {
    if (options.all) callback(null, [{ address: "127.0.0.1", family: 4 }]);
    else callback(null, "127.0.0.1", 4);
  };
  dispatcher = new Agent({ connect: { ca, lookup } });
  const authSocket = async (tenant, token) => {
    const ws = new WebSocket(tenant.origin.replace("https:", "wss:") + "/rooms/notes/ws", {
      dispatcher, headers: { origin: tenant.origin },
    });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { ws.close(); reject(Error("WSS authentication timed out")); }, 10000);
      const terminate = (callback, value) => {
        clearTimeout(timer);
        ws.close();
        callback(value);
      };
      ws.addEventListener("error", event => terminate(reject, Error("WSS connection failed", { cause: event.error })), { once: true });
      ws.addEventListener("open", () => ws.send(JSON.stringify({
        format: "breditor/relay", formatVersion: 1, id: "auth",
        request: { kind: "authenticate", principal: "alice", token, capabilities: [] },
      })), { once: true });
      ws.addEventListener("message", event => {
        const frame = JSON.parse(event.data);
        if (frame.id === "auth") terminate(resolve, frame.result);
      });
    });
  };

  const png = color => {
    const chunk = (type, data) => {
      const tag = Buffer.from(type), head = Buffer.alloc(4), foot = Buffer.alloc(4);
      head.writeUInt32BE(data.length);
      foot.writeUInt32BE(crc32(Buffer.concat([tag, data])));
      return Buffer.concat([head, tag, data, foot]);
    };
    const header = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
    return Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header),
      chunk("IDAT", deflateSync(Buffer.from([0, ...color]))), chunk("IEND", Buffer.alloc(0)),
    ]);
  };
  const doc = (tenant, text) => Buffer.from(JSON.stringify({
    room: "notes", languageVersion: 4, configuration: tenant.configuration, serviceAccess: true,
    document: {
      format: "breditor/document", formatVersion: 2, schema: tenant.configuration.schema,
      schemaFingerprint: tenant.fingerprint,
      root: {
        kind: "element", type: "breditor/document", entityId: null,
        properties: { "breditor/document-id": "notes" },
        children: [{
          kind: "element", type: "breditor/paragraph", entityId: null,
          properties: { "breditor/block-id": "body" },
          children: [{ kind: "text", text, formats: [] }],
        }],
      },
    },
  }));
  const verifyStatus = (name, reply, expected) => {
    rows.push({ name, status: reply.status, tls: reply.protocol, verifiedCertificate: reply.authorized });
    assert.equal(reply.authorized, true, name);
    assert.ok(["TLSv1.2", "TLSv1.3"].includes(reply.protocol), name);
    assert.equal(reply.status, expected, name);
  };
  const decodeWorkers = async (tenant, phase, expected) => {
    const response = await request(tenant, "GET", "/documents/v1/workers", { token: tenant.token });
    verifyStatus(`${tenant.name} reports its isolated workers ${phase}`, response, 200);
    const report = JSON.parse(response.body);
    assert.equal(report.kind, "workers");
    assert.equal(report.isolation.decode, true);
    for (const [kind, counters] of Object.entries(expected)) {
      assert.deepEqual(report[kind], counters, `${tenant.name} ${kind} ${phase}`);
    }
    return report;
  };
  const workerCounts = (admitted, refused = 0) => ({ admitted, refused, timedOut: 0, failed: 0 });
  const waitForStatus = async (name, makeRequest, expected) => {
    let reply;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      reply = await makeRequest();
      if (reply.status === expected) break;
      await delay(100);
    }
    verifyStatus(name, reply, expected);
    return reply;
  };

  const incompleteUpload = (tenant, path, bytes) => {
    const client = https.request({
      host: "127.0.0.1", port: proxy.address().port, servername: tenant.name, ca,
      method: "PUT", path, agent: false,
      headers: {
        host: new URL(tenant.origin).host, origin: tenant.origin,
        authorization: "Bearer " + tenant.token,
        "content-type": "image/png", "content-length": bytes.length, expect: "100-continue",
      },
    });
    const admitted = new Promise((resolve, reject) => {
      client.once("continue", resolve);
      client.on("error", reject);
      client.once("response", response => {
        response.resume();
        reject(Error(`Relay ended the incomplete upload with HTTP ${response.statusCode}`));
      });
    });
    client.flushHeaders();
    return { client, admitted };
  };

  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  const [alpha, beta] = await Promise.all(names.map(startTenant));
  const room = "/documents/v1/rooms/notes";
  const inject = (tenant, baseRevision, commands, token = tenant.token) => request(tenant, "POST", `${room}/injections`, {
    token, data: Buffer.from(JSON.stringify({ baseRevision, commands })),
    contentType: "application/json",
  });
  const documentText = body => JSON.parse(body).document.root.children[0].children[0].text;
  const applyText = async (tenant, snapshot, phase) => {
    const { revision, document } = JSON.parse(snapshot);
    const text = `Staged edit for ${tenant.name} ${phase}. `;
    const injection = await inject(tenant, revision, [{
      kind: "insert_text", data: { block: "body", offset: 0, text },
    }]);
    verifyStatus(`${tenant.name} applies an isolated text command ${phase}`, injection, 200);
    const applied = JSON.parse(injection.body);
    assert.equal(applied.kind, "injected");
    assert.equal(applied.author, "service:documents");
    assert.equal(typeof applied.revision, "string");
    assert.notEqual(applied.revision, revision);
    const edited = await request(tenant, "GET", room, { token: tenant.token });
    verifyStatus(`${tenant.name} reads the isolated edit ${phase}`, edited, 200);
    const editedSnapshot = JSON.parse(edited.body);
    assert.equal(editedSnapshot.revision, applied.revision);
    const leaf = document.root.children[0].children[0];
    leaf.text = text + leaf.text;
    assert.deepEqual(editedSnapshot.document, document);
    return edited;
  };
  const snapshots = new Map();
  for (const tenant of [alpha, beta]) {
    const value = "Notes for " + tenant.name;
    const data = doc(tenant, value);
    verifyStatus(tenant.name + " creates its room", await request(tenant, "POST", "/documents/v1/rooms", {
      token: tenant.token, data, contentType: "application/json",
    }), 201);
    const snapshot = await request(tenant, "GET", room, { token: tenant.token });
    verifyStatus(tenant.name + " reads its room", snapshot, 200);
    assert.equal(documentText(snapshot.body), value);
    const edited = await applyText(tenant, snapshot.body, "before restart");
    snapshots.set(tenant.name, edited.body);
  }
  const alphaBeforeRefusal = snapshots.get(alpha.name);
  const emptyBatch = await inject(alpha, JSON.parse(alphaBeforeRefusal).revision, []);
  verifyStatus("Tenant A's worker refuses an empty command batch", emptyBatch, 400);
  assert.equal(JSON.parse(emptyBatch.body).code, "command_budget");
  const unchanged = await request(alpha, "GET", room, { token: alpha.token });
  verifyStatus("Tenant A retains its exact revision and document after refusal", unchanged, 200);
  assert.deepEqual(unchanged.body, alphaBeforeRefusal);
  const betaBeforeDenial = snapshots.get(beta.name);
  const deniedEdit = await inject(beta, JSON.parse(betaBeforeDenial).revision, [{
    kind: "insert_text", data: { block: "body", offset: 0, text: "Tenant A draft. " },
  }], alpha.token);
  verifyStatus("Tenant B refuses an injection from Tenant A's credential", deniedEdit, 401);
  const betaAfterDenial = await request(beta, "GET", room, { token: beta.token });
  verifyStatus("Tenant B retains its exact revision and document after the denial", betaAfterDenial, 200);
  assert.deepEqual(betaAfterDenial.body, betaBeforeDenial);
  verifyStatus("Tenant B refuses Tenant A credentials", await request(beta, "GET", room, { token: alpha.token }), 401);
  verifyStatus("Tenant A refuses Tenant B credentials", await request(alpha, "GET", room, { token: beta.token }), 401);
  verifyStatus("Tenant B scopes issuer even when audience matches", await request(beta, "GET", room, { token: makeToken(alpha.issuer, beta.audience) }), 401);
  verifyStatus("Tenant B scopes audience even when issuer matches", await request(beta, "GET", room, { token: makeToken(beta.issuer, alpha.audience) }), 401);
  verifyStatus("TLS name and HTTP host must select the same tenant", await request(alpha, "GET", room, {
    token: beta.token, overrideHost: new URL(beta.origin).host,
  }), 421);
  await assert.rejects(request({ ...alpha, name: "wrong.breditor.test" }, "GET", room, {
    token: alpha.token,
  }), { code: "ERR_TLS_CERT_ALTNAME_INVALID" });
  rows.push({ name: "Client refuses a name outside the certificate", code: "ERR_TLS_CERT_ALTNAME_INVALID" });

  const aPng = png([11, 22, 33]);
  const bPng = png([77, 88, 99]);
  const asset = bytes => "/rooms/notes/assets/sha256:" + sha(bytes);
  const aPath = asset(aPng), bPath = asset(bPng);
  const upload = (tenant, path, bytes, token) => request(tenant, "PUT", path, { token, data: bytes, contentType: "image/png" });
  verifyStatus("Wrong tenant cannot upload through Tenant B", await upload(beta, aPath, aPng, alpha.token), 401);
  verifyStatus("Anonymous upload refused", await upload(alpha, aPath, aPng), 401);
  verifyStatus("Tenant A raster admitted", await upload(alpha, aPath, aPng, alpha.token), 200);
  verifyStatus("Tenant B raster admitted", await upload(beta, bPath, bPng, beta.token), 200);
  const aRead = await request(alpha, "GET", aPath, { token: alpha.token });
  const bRead = await request(beta, "GET", bPath, { token: beta.token });
  verifyStatus("Tenant A's exact raster survives TLS download", aRead, 200);
  verifyStatus("Tenant B's exact raster survives TLS download", bRead, 200);
  assert.deepEqual(aRead.body, aPng);
  assert.deepEqual(bRead.body, bPng);
  verifyStatus("Tenant A raster is absent from Tenant B storage", await request(beta, "GET", aPath, { token: beta.token }), 404);
  verifyStatus("Tenant B raster is absent from Tenant A storage", await request(alpha, "GET", bPath, { token: alpha.token }), 404);

  const partial = incompleteUpload(alpha, aPath, aPng);
  const ownAlpha = () => request(alpha, "GET", aPath, { token: alpha.token });
  try {
    await deadline(partial.admitted, "Relay admits Tenant A's incomplete upload");
    partial.client.write(aPng.subarray(0, 8));
    verifyStatus("An interrupted Tenant A upload reserves its only transfer slot", await ownAlpha(), 503);
    const independent = await request(beta, "GET", bPath, { token: beta.token });
    verifyStatus("Tenant B can still read during Tenant A transfer contention", independent, 200);
    assert.deepEqual(independent.body, bPng);
  } finally {
    partial.client.destroy();
  }
  const resumed = await waitForStatus("Tenant A releases its slot after the client disconnects", ownAlpha, 200);
  assert.deepEqual(resumed.body, aPng);

  for (const tenant of [alpha, beta]) {
    const result = await authSocket(tenant, tenant.token);
    rows.push({ name: tenant.name + " authenticates over WSS", kind: result.kind });
    assert.equal(result.kind, "authenticated");
  }
  const refused = await authSocket(beta, alpha.token);
  rows.push({ name: "Tenant B refuses Tenant A credentials over WSS", kind: refused.kind, code: refused.code });
  assert.equal(refused.kind, "error");
  assert.equal(refused.code, "unauthenticated");

  const initialDecode = [
    await decodeWorkers(alpha, "before restart", {
      create: workerCounts(1), inject: workerCounts(1, 1), raster: workerCounts(1),
    }),
    await decodeWorkers(beta, "before restart", {
      create: workerCounts(1), inject: workerCounts(1), raster: workerCounts(1),
    }),
  ];
  const initialShutdown = await stopTenants([alpha, beta], initialDecode, "before restart");
  for (const stats of initialShutdown.workerStats) {
    assert.deepEqual(stats, { admitted: 1, rejected: 0, timed_out: 0, failed: 0 });
  }
  const [reopenedAlpha, reopenedBeta] = await Promise.all(names.map(startTenant));
  assert.notEqual(reopenedAlpha.session.child.pid, alpha.session.child.pid);
  assert.notEqual(reopenedBeta.session.child.pid, beta.session.child.pid);
  for (const [tenant, original, path, originalBytes] of [
    [reopenedAlpha, alpha, aPath, aPng], [reopenedBeta, beta, bPath, bPng],
  ]) {
    const snapshot = await request(tenant, "GET", room, { token: original.token });
    verifyStatus(tenant.name + " retains its exact room and revision after drain and cold restart", snapshot, 200);
    assert.deepEqual(snapshot.body, snapshots.get(tenant.name));
    const raster = await request(tenant, "GET", path, { token: original.token });
    verifyStatus(tenant.name + " retains its exact raster after cold restart", raster, 200);
    assert.deepEqual(raster.body, originalBytes);
    const websocket = await authSocket(tenant, original.token);
    rows.push({ name: tenant.name + " reconnects over WSS with its original credential", kind: websocket.kind });
    assert.equal(websocket.kind, "authenticated");
  }
  verifyStatus("Cold Tenant B still refuses Tenant A credentials", await request(reopenedBeta, "GET", room, {
    token: alpha.token,
  }), 401);
  verifyStatus("Cold Tenant B still has no Tenant A raster", await request(reopenedBeta, "GET", aPath, {
    token: beta.token,
  }), 404);
  const duplicate = await upload(reopenedAlpha, aPath, aPng, alpha.token);
  verifyStatus("Cold Tenant A accepts an exact raster retry", duplicate, 200);
  assert.equal(JSON.parse(duplicate.body).duplicate, true);
  await applyText(reopenedAlpha, snapshots.get(alpha.name), "after restart");
  const independent = await request(reopenedBeta, "GET", room, { token: beta.token });
  verifyStatus("Cold Tenant B retains its document and revision after Tenant A's edit", independent, 200);
  assert.deepEqual(independent.body, snapshots.get(beta.name));

  const finalDecode = [
    await decodeWorkers(reopenedAlpha, "after restart", {
      create: workerCounts(0), inject: workerCounts(1), raster: workerCounts(1),
    }),
    await decodeWorkers(reopenedBeta, "after restart", {
      create: workerCounts(0), inject: workerCounts(0), raster: workerCounts(0),
    }),
  ];
  const finalShutdown = await stopTenants([reopenedAlpha, reopenedBeta], finalDecode, "after restart");
  assert.deepEqual(finalShutdown.workerStats, [
    { admitted: 1, rejected: 0, timed_out: 0, failed: 0 },
    { admitted: 0, rejected: 0, timed_out: 0, failed: 0 },
  ]);
  const workerStats = { initial: initialShutdown.workerStats, afterRestart: finalShutdown.workerStats };
  const documentDecodeStats = {
    initial: initialDecode,
    afterRestart: finalDecode,
    afterInitialShutdown: initialShutdown.documentDecodeStats,
    afterRestartShutdown: finalShutdown.documentDecodeStats,
  };
  assert.equal(rows.length, 52);
  assert.deepEqual(sourceEvidence(root), source);
  assert.equal(binaryEvidence(binary), binaries.relayEmbedderSha256);
  assert.equal(binaryEvidence(worker), binaries.rasterWorkerSha256);
  const report = {
    format: "breditor/relay-tenant-staging", formatVersion: 1, passed: true, source,
    ...binaries, caSha256: sha(ca), leafSha256: sha(leaf), node: process.version,
    openssl: openssl("version").trim(),
    rows, workerStats, documentDecodeStats,
  };
  saveEvidence(resultPath, report);
  console.log(JSON.stringify({ checks: rows.length, tls: rows[0].tls, workerStats, commit: source.commit }));
} finally {
  for (const socket of sockets) socket.destroy();
  proxy?.close();
  for (const { child } of sessions) {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
  try {
    await dispatcher?.destroy();
    await deadline(Promise.all(sessions.map(session => session.closed)), "Relay cleanup");
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
