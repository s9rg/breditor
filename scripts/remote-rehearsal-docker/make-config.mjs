#!/usr/bin/env node
/**
 * Writes the relay configuration and the rehearsal tokens inside the disposable systemd host of the
 * Docker stand-in (scripts/remote-rehearsal-docker/run.mjs). Runs as root in the host container:
 *
 *   node make-config.mjs ADDRESS ETC_DIR TOKENS_DIR
 *
 * The relay runs the reference command unchanged: TLS from a private CA made for this run, `--public`
 * and JWT identity whose keys are a local JWKS file (`jwksFile`), so the four rehearsal principals
 * hold ES256 JWTs this script signs. The document API file is the one the runbook asks for
 * (docs/STORAGE_RESTORE_REHEARSAL.md, "Prerequisites"), with decode isolation on as in a public
 * deployment. Nothing here leaves the container; the tokens file is 0600.
 */
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { chmodSync, chownSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [address, etc, tokensDir] = process.argv.slice(2);
if (!address || !etc || !tokensDir) throw Error("usage: make-config.mjs ADDRESS ETC_DIR TOKENS_DIR");
const ORIGIN = "https://app.breditor-rehearsal.test";
const ISSUER = "https://idp.breditor-rehearsal.test";
const AUDIENCE = "breditor-relay";
const SERVERNAME = "relay.breditor-rehearsal.test";
const group = Number(execFileSync("getent", ["group", "breditor"], { encoding: "utf8" }).split(":")[2]);

const tls = join(etc, "tls");
mkdirSync(tls, { recursive: true });
mkdirSync(tokensDir, { recursive: true, mode: 0o700 });
const work = join(tokensDir, "ca-work");
mkdirSync(work, { mode: 0o700 });
const ssl = args => execFileSync("openssl", args, { cwd: work, stdio: ["ignore", "pipe", "pipe"] });
ssl(["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-keyout", "ca.key", "-out", "ca.pem",
  "-days", "2", "-subj", "/CN=breditor rehearsal CA", "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign"]);
ssl(["req", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-keyout", "key.pem", "-out", "leaf.csr", "-subj", `/CN=${SERVERNAME}`]);
writeFileSync(join(work, "leaf.ext"), `subjectAltName=DNS:${SERVERNAME},IP:${address}\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n`);
ssl(["x509", "-req", "-in", "leaf.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial", "-out", "leaf.pem", "-days", "2", "-extfile", "leaf.ext"]);
writeFileSync(join(tls, "chain.pem"), Buffer.concat([readFileSync(join(work, "leaf.pem")), readFileSync(join(work, "ca.pem"))]));
writeFileSync(join(tls, "key.pem"), readFileSync(join(work, "key.pem")));
writeFileSync(join(tokensDir, "ca.pem"), readFileSync(join(work, "ca.pem")), { mode: 0o644 });
rmSync(work, { recursive: true, force: true });

const signer = generateKeyPairSync("ec", { namedCurve: "P-256" });
const kid = randomBytes(6).toString("hex");
const b64 = value => Buffer.from(value).toString("base64url");
// The runbook asks for access tokens valid for at least 30 minutes; these last six hours.
function jwt(subject) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64(JSON.stringify({ alg: "ES256", kid, typ: "JWT" }));
  const body = b64(JSON.stringify({ iss: ISSUER, aud: AUDIENCE, sub: subject, jti: randomBytes(6).toString("hex"), iat: now, exp: now + 6 * 3600 }));
  const signature = sign("sha256", Buffer.from(`${head}.${body}`), { key: signer.privateKey, dsaEncoding: "ieee-p1363" });
  return `${head}.${body}.${b64(signature)}`;
}
const files = {
  "keys.json": { keys: [{ ...signer.publicKey.export({ format: "jwk" }), kid, alg: "ES256", use: "sig" }] },
  "identity.json": {
    format: "breditor/relay-identity", formatVersion: 1,
    jwt: { oidc: { format: "breditor/relay-oidc", formatVersion: 1, issuer: ISSUER, audience: AUDIENCE }, keys: { jwksFile: join(etc, "keys.json") } },
  },
  "auth.json": { format: "breditor/relay-auth", formatVersion: 1, accounts: [], origins: [ORIGIN] },
  "api.json": {
    format: "breditor/relay-document-api", formatVersion: 1,
    servicePrincipal: "service:documents", creators: ["alice", "carol"], administrators: ["ops"],
    injection: { enabled: true, injectors: ["alice", "carol"] },
    versions: { restore: true, publish: true },
    review: { export: true },
    limits: { maxRooms: 32, maxRequestBytes: 1048576, maxCommands: 32 },
    tenants: {
      defaults: { maxRooms: 8, maxStoredBytes: 268435456 },
      groups: [
        { id: "acme", principals: ["alice", "bob"], limits: { messagesPerMinute: 100000, messageBurst: 10000 } },
        { id: "globex", principals: ["carol"] },
      ],
    },
    isolation: { decode: true },
  },
  "operations.json": {
    format: "breditor/relay-operations", formatVersion: 1,
    eventLog: { path: "/var/log/breditor/events.jsonl", maxFileBytes: 16777216, maxFiles: 8 },
  },
};
for (const [name, value] of Object.entries(files)) writeFileSync(join(etc, name), JSON.stringify(value, null, 2) + "\n");
// Installed as the unit's header describes: root:breditor, 0750 directories, 0640 files.
for (const path of [etc, tls]) { chownSync(path, 0, group); chmodSync(path, 0o750); }
for (const path of [...Object.keys(files).map(name => join(etc, name)), join(tls, "chain.pem"), join(tls, "key.pem")]) {
  chownSync(path, 0, group);
  chmodSync(path, 0o640);
}

const roles = {};
for (const [role, principal] of [["acmeOwner", "alice"], ["acmeEditor", "bob"], ["globexOwner", "carol"], ["administrator", "ops"]]) {
  roles[role] = { principal, token: jwt(principal) };
}
writeFileSync(join(tokensDir, "tokens.json"), JSON.stringify({ authentication: "identity", roles }, null, 2) + "\n", { mode: 0o600 });
process.stdout.write(JSON.stringify({ origin: ORIGIN, servername: SERVERNAME, issuer: ISSUER }) + "\n");
