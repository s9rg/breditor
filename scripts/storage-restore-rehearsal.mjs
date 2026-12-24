#!/usr/bin/env node
/**
 * Coordinated storage restore rehearsal for the document server (`serve-documents`).
 *
 * Seeds a realistic multi-tenant data set, takes a fenced cold backup, writes into the RPO window,
 * wipes the rooms directory, restores it, proves the restored bytes before serving, restarts and
 * verifies documents, assets, history, comment threads, review proposals, versions, the root-set
 * manifest, quotas and writer and comment-author resume from pre-backup client state. Runbook: docs/STORAGE_RESTORE_REHEARSAL.md.
 *
 *   node scripts/storage-restore-rehearsal.mjs --local [--out RECORD.json] [--keep]
 *   node scripts/storage-restore-rehearsal.mjs --remote --out RECORD.json   (BREDITOR_REHEARSAL_* env)
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { arch, hostname, platform, release } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { saveEvidence, sourceEvidence } from "./candidate-release/evidence.mjs";
import { NativeClients, Rest, RoomSocket } from "./storage-restore-rehearsal/clients.mjs";
import {
  buildRecord, compareManifests, jsonDifferences, parseArguments, parseTokens, recoveryObjectives,
  anchorMismatches, blockText, DOCUMENT_HISTORY_ENTRIES, remoteConfiguration, ROOM_LOG_RECORDS, roomNames, runIdentity, sha256, summaryLines, threadSummary, Timeline, treeManifest,
  withAnchorText,
} from "./storage-restore-rehearsal/lib.mjs";
import { backupStorage, filesystem, LocalTarget, RemoteTarget, wipeDirectory } from "./storage-restore-rehearsal/target.mjs";
import { Reviewer } from "./storage-restore-rehearsal/reviewer.mjs";
import { Writer } from "./storage-restore-rehearsal/writer.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const nativeTarget = join(root, "target", "storage-restore-rehearsal-native", "release");
const buildCommand = "CARGO_TARGET_DIR=target/storage-restore-rehearsal-native cargo build --manifest-path experiments/relay/Cargo.toml " +
  "--locked --release --features server --bin breditor-collab-relay --example rehearsal_native_client";

const configuration = {
  format: "breditor/shared-rich-profile", formatVersion: 4,
  schema: { name: "example/storage-rehearsal", version: 4 }, extensions: [],
};
const strong = { type: "breditor/strong", properties: {} };
const text = (kind, id, value) => ({
  kind: "element", type: `breditor/${kind}`, entityId: null,
  properties: { "breditor/block-id": id }, children: [{ kind: "text", text: value, formats: [] }],
});
const heading = (id, value, level) => {
  const node = text("heading", id, value);
  node.properties["breditor/level"] = level;
  return node;
};
const image = (id, asset, alt) => ({
  kind: "element", type: "breditor/image", entityId: null,
  properties: {
    "breditor/block-id": id, "breditor/image-id": `${id}-image`, "breditor/asset-id": asset,
    "breditor/asset-generation": "original", "breditor/decorative": false, "breditor/alt-text": alt,
  },
  children: [],
});
const insertText = (block, offset, value) => ({ kind: "insert_text", data: { block, offset, text: value } });
/** Native `ReviewAnchorTarget`s: a directional text range inside one block, and one block node. */
const textRangeTarget = (block, from, to) => ({
  kind: "selection",
  selection: { kind: "text", anchor: { block, offset: String(from), affinity: "after" }, focus: { block, offset: String(to), affinity: "before" } },
});
const nodeTarget = block => ({ kind: "selection", selection: { kind: "node", block } });
/** A native grid `ReviewAnchorTarget`: a directional rectangle between two base cells. */
const gridTarget = (anchor, focus = anchor) => ({ kind: "selection", selection: { kind: "grid", anchor, focus } });
/** A table whose rows each hold one paragraph per column; `rows` is `[rowId, [cellText...]]`. */
const table = (id, tableId, columns, rows) => ({
  kind: "element", type: "breditor/table", entityId: null,
  properties: {
    "breditor/block-id": id, "breditor/table-id": tableId,
    "breditor/columns": columns.map(column => ({ id: column, width: 160 })), "breditor/merges": [], "breditor/retracted-merges": [],
  },
  children: rows.map(([row, values]) => ({
    kind: "element", type: "breditor/table-row", entityId: null,
    properties: { "breditor/block-id": `${id}-${row}`, "breditor/row-id": row },
    children: values.map((value, index) => ({
      kind: "element", type: "breditor/table-cell", entityId: null,
      properties: { "breditor/block-id": `${id}-${row}-${columns[index]}`, "breditor/column-id": columns[index], "breditor/header": false },
      children: [text("paragraph", `${id}-${row}-${columns[index]}-text`, value)],
    })),
  })),
});
/** Each thread's anchors read through `read` (resolution, original quote, covered text), keyed by thread identity. */
async function anchorsOf(threads, read) {
  const out = {};
  for (const thread of threads) out[JSON.stringify(thread.id)] = await read(thread.anchors);
  return out;
}

/** A small valid RGB PNG whose bytes depend on `seed`. */
function png(seed, size = 8) {
  const chunk = (type, data) => {
    const tag = Buffer.from(type), head = Buffer.alloc(4), foot = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    foot.writeUInt32BE(crc32(Buffer.concat([tag, data])));
    return Buffer.concat([head, tag, data, foot]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = [];
  for (let y = 0; y < size; y += 1) {
    rows.push(0);
    for (let x = 0; x < size; x += 1) rows.push((seed * 37 + x * 11) & 255, (seed * 91 + y * 7) & 255, (x * y + seed) & 255);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.from(rows))), chunk("IEND", Buffer.alloc(0)),
  ]);
}

const options = parseArguments(process.argv.slice(2));
if (options.mode === "check-restore") {
  // Manual recovery aid: compare a restored rooms directory with a backup-time manifest.
  const differences = compareManifests(JSON.parse(readFileSync(options.manifest, "utf8")), treeManifest(resolve(options.directory)));
  console.log(differences.length ? JSON.stringify(differences, null, 1) : "Restored rooms directory matches the backup manifest exactly.");
  process.exit(differences.length ? 1 : 0);
}
const timeline = new Timeline();
const checks = [];
const notes = [];
const check = (name, passed, details = {}) => {
  checks.push({ name, passed: Boolean(passed), ...details });
  if (!passed) console.error(`FAILED: ${name} ${JSON.stringify(details).slice(0, 2000)}`);
  return Boolean(passed);
};
const require = (name, passed, details) => {
  if (!check(name, passed, details)) throw Error(`Rehearsal stopped: ${name}`);
};
const run = runIdentity();
const rooms = roomNames(run);
const date = new Date().toISOString().slice(0, 10);
const cleanups = [];
let target;
let native;
let record;
let verifications = 0;

function hashFile(path) {
  return { path, sha256: sha256(readFileSync(path)), bytes: statSync(path).size };
}

function executable(path, name) {
  if (!existsSync(path)) throw Error(`Missing ${name} at ${path}. Build it first:\n  ${buildCommand}`);
  return path;
}

async function setUp() {
  const nativeClient = executable(resolve(options.nativeClient ?? join(nativeTarget, "examples", "rehearsal_native_client")), "the native rehearsal client");
  if (options.mode === "local") {
    const relay = executable(resolve(options.relay ?? join(nativeTarget, "breditor-collab-relay")), "the relay");
    const parent = options.scratch ? resolve(options.scratch) : join(root, "target", "storage-restore-rehearsal");
    mkdirSync(parent, { recursive: true });
    const scratch = mkdtempSync(join(parent, `${run}-`));
    if (!options.keep) cleanups.push(() => rmSync(scratch, { recursive: true, force: true }));
    const roomsDirectory = join(scratch, "rooms");
    const backupDirectory = join(scratch, "backup");
    const configDirectory = join(scratch, "config");
    for (const path of [roomsDirectory, backupDirectory, configDirectory]) mkdirSync(path, { mode: 0o700 });
    const origin = "http://127.0.0.1:49830";
    const roles = {};
    const accounts = [];
    for (const [role, principal] of [["acmeOwner", "alice"], ["acmeEditor", "bob"], ["globexOwner", "carol"], ["administrator", "ops"]]) {
      const issued = JSON.parse(execFileSync(relay, ["token"], { encoding: "utf8" }));
      roles[role] = { principal, token: issued.token };
      accounts.push({ principal, tokenHash: issued.tokenHash });
    }
    const auth = join(configDirectory, "auth.json");
    const api = join(configDirectory, "api.json");
    writeFileSync(auth, JSON.stringify({ format: "breditor/relay-auth", formatVersion: 1, accounts, origins: [origin] }), { mode: 0o600 });
    writeFileSync(api, JSON.stringify({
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
    }), { mode: 0o600 });
    const rest = new Rest({ endpoint: "http://127.0.0.1:0", origin, roles, accounts: true });
    return {
      rest, roomsDirectory, backupDirectory, nativeClient,
      target: new LocalTarget({ relay, roomsDirectory, auth, api, rest }),
      storage: backupStorage({ roomsDirectory }),
      relay: hashFile(relay),
      label: "local loopback relay",
    };
  }
  const settings = remoteConfiguration(process.env, { realpath: path => realpathSync(path) });
  const tokens = parseTokens(readFileSync(settings.tokens, "utf8"), statSync(settings.tokens).mode);
  const rest = new Rest({ endpoint: settings.endpoint, origin: settings.origin, roles: tokens.roles, accounts: tokens.authentication === "accounts" });
  return {
    rest, roomsDirectory: settings.roomsDirectory, backupDirectory: settings.backupDirectory, nativeClient,
    target: new RemoteTarget({ hooks: settings.hooks, roomsDirectory: settings.roomsDirectory, rest }),
    storage: backupStorage({ hooks: settings.hooks, roomsDirectory: settings.roomsDirectory }),
    relay: settings.relayBinary ? hashFile(settings.relayBinary) : null,
    label: settings.target ?? settings.endpoint,
  };
}

/** Everything the restored server must reproduce, read through the public API. */
async function capture(rest, writers, assets, serviceWriters, reviewers) {
  const state = { rooms: {}, listings: {}, assets: {}, usage: {}, clocks: {}, rootSet: null, catchup: {}, denials: {}, review: null, reviewClocks: {}, anchors: null };
  const owners = { [rooms.handbook]: "acmeOwner", [rooms.journal]: "acmeOwner", [rooms.review]: "acmeOwner", [rooms.plan]: "globexOwner" };
  for (const [room, role] of Object.entries(owners)) {
    const base = `/documents/v1/rooms/${room}`;
    const read = async path => (await rest.expect(role, "GET", path, 200)).text;
    const entry = {
      snapshot: await read(base),
      html: await read(`${base}?format=html`),
      markdown: await read(`${base}?format=markdown`),
      threads: await read(`${base}/threads`),
      members: await read(`${base}/members`),
      reviewLane: await read(`${base}/review`),
    };
    const versions = (await rest.expect(role, "GET", `${base}/versions`, 200)).json;
    entry.versions = { enabled: versions.enabled, versions: versions.versions };
    entry.versionBodies = {};
    for (const version of versions.versions) entry.versionBodies[version.id] = await read(`${base}/versions/${encodeURIComponent(version.id)}`);
    if (room === rooms.review) entry.reviewExport = await read(`${base}/review-export`);
    state.rooms[room] = entry;
    const socket = await RoomSocket.open(rest, room, role, room === rooms.handbook ? ["rootSetManifestV1", "reviewV1"] : room === rooms.review ? ["writerTransportV2"] : []);
    try {
      if (room === rooms.handbook) {
        state.rootSet = (await socket.request({ kind: "rootSetManifestRead" })).state;
        // The review lane's whole accepted history, in original acceptance order with each batch's
        // relay-verified source, and every comment author's clock.
        const batches = [];
        let cursor = null;
        for (;;) {
          const reply = await socket.request({ kind: "reviewSync", cursor });
          if (reply?.kind !== "reviewCatchup") throw Error(`Review catchup failed: ${JSON.stringify(reply)}`);
          batches.push(...reply.page.batches);
          cursor = reply.page.cursor;
          if (!reply.page.more) break;
        }
        state.review = {
          descriptor: socket.authenticated.reviewDescriptor, cursor, batches: batches.length,
          sources: batches.map(batch => ({ sequence: batch.sequence, ...batch.source })),
          sha256: sha256(JSON.stringify(batches)),
        };
        for (const reviewer of reviewers) {
          const reply = await socket.request({ kind: "reviewClock", actor: reviewer.actor });
          if (reply?.kind !== "reviewClock") throw Error(`Review clock of ${reviewer.actor} failed: ${JSON.stringify(reply)}`);
          state.reviewClocks[reviewer.actor] = reply.clock;
        }
      }
      const catchup = await socket.request({ kind: "sync" });
      state.catchup[room] = { sha256: sha256(catchup.frame), bytes: catchup.frame.length };
      if (room !== rooms.review) {
        // An independent replica joined from the catchup alone reaches the REST revision.
        const client = `verify-${room}-${verifications += 1}`;
        const replica = await native.request({ op: "join", client, configuration, room, writer: "4242", frame: catchup.frame });
        state.catchup[room].revision = replica.causalVersion;
        state.catchup[room].matchesSnapshot = replica.causalVersion === JSON.parse(entry.snapshot).revision &&
          jsonDifferences(JSON.parse(entry.snapshot).document, replica.document).length === 0;
        if (room === rooms.handbook) {
          // The relay's stored opaque anchors, resolved against a replica joined from the relay's
          // own catchup: current block and range positions, the original quote and the covered text.
          state.anchors = await anchorsOf(JSON.parse(entry.threads).threads, async anchors =>
            withAnchorText(replica.document, await native.request({ op: "anchorRead", client, anchors })));
        }
      }
      for (const writer of [...writers.filter(w => w.room === room).map(w => w.writer), ...(serviceWriters[room] ? [serviceWriters[room]] : [])]) {
        const reply = await socket.request({ kind: "clock", writer });
        state.clocks[`${room}/${writer}`] = reply.clock ?? reply;
      }
    } finally {
      await socket.close();
    }
  }
  for (const role of ["acmeOwner", "acmeEditor", "globexOwner"]) {
    state.listings[role] = (await rest.expect(role, "GET", "/documents/v1/rooms", 200)).json.rooms
      .filter(room => room.room?.startsWith(run) || room.name?.startsWith(run))
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  }
  for (const [room, list] of Object.entries(assets)) {
    for (const { asset, sha } of list) {
      const reply = await rest.call(owners[room], "GET", `/rooms/${room}/assets/${asset}`);
      state.assets[`${room}/${asset}`] = { status: reply.status, sha256: sha256(reply.raw), expected: sha };
    }
  }
  const usage = (await rest.expect("administrator", "GET", "/documents/v1/tenants/usage", 200)).json;
  for (const tenant of usage.tenants ?? []) state.usage[tenant.tenant] = { rooms: tenant.usage.rooms, storedBytes: tenant.usage.storedBytes };
  state.usage = Object.fromEntries(Object.entries(state.usage).sort());
  state.denials.globexReadsAcme = (await rest.call("globexOwner", "GET", `/documents/v1/rooms/${rooms.handbook}`)).status;
  state.denials.acmeEditorReadsGlobex = (await rest.call("acmeEditor", "GET", `/documents/v1/rooms/${rooms.plan}`)).status;
  return state;
}

async function main() {
  const setup = await setUp();
  const { rest, roomsDirectory, backupDirectory, storage } = setup;
  target = setup.target;
  native = new NativeClients(setup.nativeClient);
  const fingerprint = await native.request({ op: "fingerprint", configuration });
  const documentOf = (id, children) => ({
    format: "breditor/document", formatVersion: 2, schema: configuration.schema, schemaFingerprint: fingerprint,
    root: { kind: "element", type: "breditor/document", entityId: null, properties: { "breditor/document-id": id }, children },
  });
  const create = (role, room, children, extra = {}) => rest.expect(role, "POST", "/documents/v1/rooms", 201, {
    json: { room, languageVersion: 4, configuration, document: documentOf(room, children), serviceAccess: true, ...extra },
  });
  const revision = async (role, room) => (await rest.expect(role, "GET", `/documents/v1/rooms/${room}`, 200)).json.revision;
  const inject = async (role, room, commands) => (await rest.expect(role, "POST", `/documents/v1/rooms/${room}/injections`, 200, {
    json: { baseRevision: await revision(role, room), commands },
  })).json;
  const publish = async (role, room, name) => (await rest.expect(role, "POST", `/documents/v1/rooms/${room}/versions`, 201, { json: { name } })).json;
  const upload = async (role, room, bytes) => {
    const asset = `sha256:${sha256(bytes)}`;
    await rest.expect(role, "PUT", `/rooms/${room}/assets/${asset}`, 200, { bytes, contentType: "image/png" });
    return { asset, sha: sha256(bytes), bytes: bytes.length };
  };
  const writers = [];
  const writer = (name, room, role) => {
    const value = new Writer({ name, rest, native, room, role, configuration });
    writers.push(value);
    return value;
  };
  const reviewers = [];
  const reviewer = (name, room, role, nativeWriter) => {
    const value = new Reviewer({ name, rest, native, room, role, configuration, writer: nativeWriter });
    reviewers.push(value);
    return value;
  };
  const assets = { [rooms.handbook]: [], [rooms.plan]: [] };
  const serviceWriters = {};
  const host = {
    platform: platform(), release: release(), arch: arch(), node: process.version,
    hostname: options.mode === "remote" ? hostname() : "local",
    uid: process.getuid?.(), gid: process.getgid?.(),
  };

  await timeline.phase("preflight", async () => {
    if (options.mode === "local") await target.start();
    require("relay serves /health before the rehearsal", await rest.healthy());
    for (const role of ["acmeOwner", "acmeEditor", "globexOwner", "administrator"]) {
      const reply = await rest.call(role, "GET", "/documents/v1/usage");
      require(`${role} authenticates to the document API`, reply.status === 200, { status: reply.status });
    }
    host.rooms = filesystem(roomsDirectory);
    host.backup = filesystem(backupDirectory);
    check("backup storage has room for a full copy of the rooms directory",
      host.backup.freeBytes > treeManifest(roomsDirectory, { owner: false }).bytes * 2 + 64 * 1024 * 1024,
      { freeBytes: host.backup.freeBytes });
    if (host.rooms.device === host.backup.device) notes.push("The rooms and backup directories share one device; the target layout should separate them.");
  });

  // A native client replica authors at most 1,000 journal entries, so each journal session stops at
  // 900 groups and a new one joins from the current catchup, as a reopened editor would.
  const journalSessions = [];
  const appendJournal = async (count, label) => {
    const delivered = [];
    while (delivered.length < count) {
      if (journal.submitted.length >= 900) {
        await journal.disconnect();
        journal = writer(`alice-journal-${journalSessions.length + 1}`, rooms.journal, "acmeOwner");
        journalSessions.push(journal);
        await journal.connect();
        await journal.register();
      }
      const batch = Math.min(64, count - delivered.length, 900 - journal.submitted.length);
      for (let index = 0; index < batch; index += 1) await journal.edit([insertText("body", 0, `${label} ${delivered.length + index + 1}. `)]);
      delivered.push(...await journal.deliver({ pipeline: true }));
    }
    return delivered;
  };

  // ---------------------------------------------------------------- seed
  const alice = writer("alice-handbook", rooms.handbook, "acmeOwner");
  const bob = writer("bob-handbook", rooms.handbook, "acmeEditor");
  let journal = writer("alice-journal-1", rooms.journal, "acmeOwner");
  const carol = writer("carol-plan", rooms.plan, "globexOwner");
  const expected = { bobOffline: "Offline note by bob. ", alicePostCut: "Post-backup note by alice. ", lostInjection: "Lost service note. ", lostVersion: "Lost version", lostComment: "Lost post-backup reply.", lostAnchored: "Lost post-backup anchored comment." };
  // Comment threads seeded through the review lane: the restored relay must reproduce them exactly.
  const aliceReview = reviewer("alice-review", rooms.handbook, "acmeOwner", "4243");
  const bobReview = reviewer("bob-review", rooms.handbook, "acmeEditor", "4244");
  const threads = {};
  let lastBobReview;
  const alicePrincipal = rest.roles.acmeOwner.principal;
  const bobPrincipal = rest.roles.acmeEditor.principal;
  const comment = {
    leave: "Please confirm the leave policy before we publish.", confirmed: "Confirmed with HR.", thanks: "Thanks, resolving.",
    calendar: "Should the handbook list the holiday calendar?", nextQuarter: "Yes, next quarter.",
    days: "Is twenty days right for part-time staff?", proRata: "Part-time staff get it pro rata.",
    pension: "This section needs the pension details.",
    probation: "Is three months the same for contractors?", probationReply: "Contractors have no probation.",
    annualDays: "Say working days or calendar days?", carer: "Is carer's leave paid?", carerReply: "Unpaid for now.",
    relocation: "Do we still offer relocation support?", relocationReply: "No, we are dropping this section.",
    sick: "Ten days per year or per absence?", sickReply: "Per year.", pending: "Who signs this off?",
    afterRestore: "Still tracked after restore.",
  };
  // Anchored threads: a text range inside the leave paragraph (whose text is then edited around and
  // inside the range) and the benefits heading as a block. The leave paragraph and the heading are
  // not edited after the backup, so their anchors must resolve to the same positions throughout.
  const leaveBlock = "leave-policy";
  const leaveText = { seeded: "Leave policy: twenty days per year.", prefix: "Annual ", inside: "working " };
  // Orphaned anchors: a range whose text is then deleted (the product orphans a formerly nonempty
  // range that collapses) and a block node that is then deleted. Table anchors: a text range inside
  // one cell (its cell text is then edited before the range), a single-cell grid, a row grid whose
  // row is then deleted and a range inside a cell whose column is then deleted. Each orphaned thread
  // is retained with its original anchor and quote, never attached to a neighbouring target.
  const orphanText = { probation: "Probation lasts three months for new staff.", relocation: "Relocation support is reviewed yearly." };
  const grid = { block: "leave-table", table: "leave-grid", columns: ["c-type", "c-days", "c-notes"] };
  const cellOf = (row, column) => ({ table: grid.table, row, column });
  const cellBlock = (row, column) => `${grid.block}-${row}-${column}-text`;
  const cellPrefix = "About ";
  // The relay materializes messages in native event-identity order (actor, then counter), not in
  // arrival order: alice's actor sorts before bob's.
  const expectedThreads = [
    {
      author: alicePrincipal, state: "resolved", hidden: false, anchors: 1,
      messages: [
        { author: alicePrincipal, text: [comment.leave] },
        { author: alicePrincipal, text: [comment.thanks] },
        { author: bobPrincipal, text: [comment.confirmed] },
      ],
    },
    {
      author: alicePrincipal, state: "open", hidden: false, anchors: 1,
      messages: [
        { author: alicePrincipal, text: [comment.days] },
        { author: bobPrincipal, text: [comment.proRata] },
      ],
    },
    {
      author: alicePrincipal, state: "open", hidden: false, anchors: 1,
      messages: [
        { author: alicePrincipal, text: [comment.probation] },
        { author: bobPrincipal, text: [comment.probationReply] },
      ],
    },
    {
      author: alicePrincipal, state: "open", hidden: false, anchors: 1,
      messages: [{ author: alicePrincipal, text: [comment.annualDays] }],
    },
    {
      author: alicePrincipal, state: "open", hidden: false, anchors: 1,
      messages: [
        { author: alicePrincipal, text: [comment.carer] },
        { author: bobPrincipal, text: [comment.carerReply] },
      ],
    },
    {
      author: bobPrincipal, state: "open", hidden: false, anchors: 1,
      messages: [
        { author: alicePrincipal, text: [comment.nextQuarter] },
        { author: bobPrincipal, text: [comment.calendar] },
      ],
    },
    {
      author: bobPrincipal, state: "open", hidden: false, anchors: 1,
      messages: [{ author: bobPrincipal, text: [comment.pension] }],
    },
    {
      author: bobPrincipal, state: "resolved", hidden: false, anchors: 1,
      messages: [
        { author: alicePrincipal, text: [comment.relocationReply] },
        { author: bobPrincipal, text: [comment.relocation] },
      ],
    },
    {
      author: bobPrincipal, state: "open", hidden: false, anchors: 1,
      messages: [
        { author: alicePrincipal, text: [comment.sickReply] },
        { author: bobPrincipal, text: [comment.sick] },
      ],
    },
    {
      author: bobPrincipal, state: "resolved", hidden: false, anchors: 1,
      messages: [{ author: bobPrincipal, text: [comment.pending] }],
    },
  ];
  // The orphaned and table-cell threads, by name, in the order their expectations appear above.
  const extraThreads = { collapsed: 2, cellRange: 3, row: 4, relocation: 7, cell: 8, column: 9 };
  const blocks = {};
  const dataSet = { rooms, tenants: { acme: ["acmeOwner", "acmeEditor"], globex: ["globexOwner"] } };

  await timeline.phase("seed", async () => {
    await create("acmeOwner", rooms.handbook, [
      heading("title", "Employee handbook", 1), text("paragraph", "intro", "Welcome to the team."),
      text("paragraph", "body", "Policies follow."),
    ]);
    await rest.expect("acmeOwner", "PUT", `/documents/v1/rooms/${rooms.handbook}/members/${rest.roles.acmeEditor.principal}`, 200, { json: { role: "editor" } });
    await rest.expect("acmeOwner", "POST", `/documents/v1/rooms/${rooms.handbook}/versions/catalog`, 201);
    assets[rooms.handbook].push(await upload("acmeOwner", rooms.handbook, png(1, 16)));
    assets[rooms.handbook].push(await upload("acmeOwner", rooms.handbook, png(2, 24)));

    await alice.connect(["rootSetManifestV1"]);
    await alice.register();
    await alice.edit([insertText("intro", 0, "Hello and ")]);
    await alice.edit([{ kind: "set_format", data: { block: "title", offset: 0, length: 8, format: strong, enabled: true } }]);
    await alice.edit([{ kind: "insert_blocks", data: { parent: null, before: null, nodes: [text("paragraph", "benefits", "Benefits overview"), image("logo", assets[rooms.handbook][0].asset, "Company logo")] } }]);
    await alice.edit([{ kind: "set_heading", data: { block: "benefits", level: 2 } }]);
    await alice.edit([{ kind: "insert_blocks", data: { parent: null, before: null, nodes: [image("chart", assets[rooms.handbook][1].asset, "Leave chart")] } }]);
    await alice.deliver();
    const enabled = await alice.socket.request({ kind: "rootSetManifestEnable", set: "handbook" });
    require("owner enables the relay-owned root-set manifest", enabled?.kind === "rootSetManifest", { reply: enabled });
    const binding = enabled.state.manifest.descriptor.binding;
    for (const operation of [
      { kind: "add", root: "front", label: "Front matter", after: null, attributes: { audience: "all" } },
      { kind: "add", root: "policies", label: "Policies", after: "front" },
    ]) {
      const applied = await alice.socket.request({ kind: "rootSetManifestApply", binding, operation });
      require(`root-set manifest applies ${operation.root}`, applied?.admission?.applied === true, { reply: applied });
    }
    const draft = await publish("acmeOwner", rooms.handbook, "Draft 1");
    const injected = await inject("acmeOwner", rooms.handbook, [insertText("body", 0, "Temporary service text. ")]);
    serviceWriters[rooms.handbook] = injected.receipt.receipt.writer;
    const restoreReply = await rest.expect("acmeOwner", "POST", `/documents/v1/rooms/${rooms.handbook}/versions/${encodeURIComponent(draft.id)}/restore`, 200, {
      json: { baseRevision: await revision("acmeOwner", rooms.handbook) },
    });
    require("version restore is a forward edit before the backup", restoreReply.json.kind === "restored", { reply: restoreReply.json });
    // Restore authors the version's blocks under a fresh identity namespace: address them by text.
    const blockOf = async prefix => {
      const { document } = (await rest.expect("acmeOwner", "GET", `/documents/v1/rooms/${rooms.handbook}`, 200)).json;
      const block = document.root.children.find(node => node.children?.[0]?.text?.startsWith(prefix));
      if (!block) throw Error(`No handbook block starts with ${prefix}`);
      return block.properties["breditor/block-id"];
    };
    blocks.body = await blockOf("Policies");
    blocks.intro = await blockOf("Hello and ");
    dataSet.restoredBlockIds = { ...blocks };
    await inject("acmeOwner", rooms.handbook, [insertText(blocks.body, 0, "Service note. ")]);

    await bob.connect();
    await bob.register();
    await bob.edit([insertText(blocks.body, 0, "Reviewed by bob. ")]);
    await bob.edit([insertText(blocks.intro, 0, "Hi! ")]);
    await bob.deliver();
    await publish("acmeOwner", rooms.handbook, "Draft 2");
    await alice.sync();
    // Bob goes offline with one authored edit that the relay has never seen.
    await bob.sync();
    await bob.edit([insertText(blocks.intro, 0, expected.bobOffline)]);
    await bob.disconnect();

    // Comment threads through the review lane: the owner enables it and grants the editor a
    // comment role over REST, then both author threads, replies and a resolution over sockets.
    const lane = await rest.expect("acmeOwner", "POST", `/documents/v1/rooms/${rooms.handbook}/review`, 201);
    require("owner enables the review (comment) lane over REST", lane.json?.enabled === true, { reply: lane.json });
    const granted = await rest.expect("acmeOwner", "PUT", `/documents/v1/rooms/${rooms.handbook}/members/${bobPrincipal}/review-role`, 200, { json: { role: "comment" } });
    require("owner grants the editor a comment role over REST", granted.json?.role === "comment", { reply: granted.json });
    await aliceReview.connect();
    await aliceReview.register("alice.handbook.comments", "moderator");
    await bobReview.connect();
    await bobReview.register("bob.handbook.comments", "comment");
    threads.leave = await aliceReview.act({ kind: "create", body: comment.leave });
    await aliceReview.deliver();
    await bobReview.sync();
    await bobReview.act({ kind: "reply", thread: threads.leave, body: comment.confirmed });
    threads.calendar = await bobReview.act({ kind: "create", body: comment.calendar });
    lastBobReview = await bobReview.deliver();
    await aliceReview.sync();
    await aliceReview.act({ kind: "reply", thread: threads.leave, body: comment.thanks });
    await aliceReview.act({ kind: "resolve", thread: threads.leave });
    await aliceReview.act({ kind: "reply", thread: threads.calendar, body: comment.nextQuarter });
    await aliceReview.deliver();
    await bobReview.sync();

    // Anchored threads. Alice adds the leave paragraph; both authors' replicas follow the document.
    await alice.edit([{ kind: "insert_blocks", data: { parent: null, before: null, nodes: [text("paragraph", leaveBlock, leaveText.seeded)] } }]);
    await alice.deliver();
    blocks.benefits = await blockOf("Benefits");
    await aliceReview.syncDocument();
    await bobReview.syncDocument();
    const range = { from: leaveText.seeded.indexOf("twenty days") };
    range.to = range.from + "twenty days".length;
    threads.days = await aliceReview.act({ kind: "create", body: comment.days, target: textRangeTarget(leaveBlock, range.from, range.to) });
    await aliceReview.deliver();
    threads.pension = await bobReview.act({ kind: "create", body: comment.pension, target: nodeTarget(blocks.benefits) });
    lastBobReview = await bobReview.deliver();
    // The commented text is then edited before and inside the range: the anchor has to track both.
    await alice.edit([insertText(leaveBlock, 0, leaveText.prefix)]);
    await alice.edit([insertText(leaveBlock, leaveText.prefix.length + leaveText.seeded.indexOf("days"), leaveText.inside)]);
    await alice.deliver();
    await aliceReview.syncDocument();
    await bobReview.syncDocument();
    await bobReview.sync();
    await bobReview.act({ kind: "reply", thread: threads.days, body: comment.proRata });
    lastBobReview = await bobReview.deliver();
    await aliceReview.sync();

    // Orphaned and table-cell threads. Alice adds two paragraphs and a three-column leave table.
    await alice.edit([{ kind: "insert_blocks", data: { parent: null, before: null, nodes: [
      text("paragraph", "probation", orphanText.probation), text("paragraph", "relocation", orphanText.relocation),
      table(grid.block, grid.table, grid.columns, [
        ["r-annual", ["Annual leave", "Twenty working days", "Pro rata for part-time staff"]],
        ["r-sick", ["Sick leave", "Ten days", "Pending HR review"]],
        ["r-carer", ["Carer's leave", "Five days", "Unpaid"]],
      ]),
    ] } }]);
    await alice.deliver();
    await aliceReview.syncDocument();
    await bobReview.syncDocument();
    const months = { from: orphanText.probation.indexOf("three months") };
    months.to = months.from + "three months".length;
    const working = { from: "Twenty working days".indexOf("working days") };
    working.to = working.from + "working days".length;
    threads.collapsed = await aliceReview.act({ kind: "create", body: comment.probation, target: textRangeTarget("probation", months.from, months.to) });
    threads.cellRange = await aliceReview.act({ kind: "create", body: comment.annualDays, target: textRangeTarget(cellBlock("r-annual", "c-days"), working.from, working.to) });
    threads.row = await aliceReview.act({ kind: "create", body: comment.carer, target: gridTarget(cellOf("r-carer", "c-type"), cellOf("r-carer", "c-days")) });
    await aliceReview.deliver();
    await bobReview.sync();
    threads.relocation = await bobReview.act({ kind: "create", body: comment.relocation, target: nodeTarget("relocation") });
    threads.cell = await bobReview.act({ kind: "create", body: comment.sick, target: gridTarget(cellOf("r-sick", "c-days")) });
    threads.column = await bobReview.act({ kind: "create", body: comment.pending, target: textRangeTarget(cellBlock("r-sick", "c-notes"), 0, "Pending".length) });
    await bobReview.act({ kind: "reply", thread: threads.collapsed, body: comment.probationReply });
    await bobReview.act({ kind: "reply", thread: threads.row, body: comment.carerReply });
    lastBobReview = await bobReview.deliver();
    await aliceReview.sync();
    await aliceReview.act({ kind: "reply", thread: threads.relocation, body: comment.relocationReply });
    await aliceReview.act({ kind: "resolve", thread: threads.relocation });
    await aliceReview.act({ kind: "reply", thread: threads.cell, body: comment.sickReply });
    await aliceReview.act({ kind: "resolve", thread: threads.column });
    await aliceReview.deliver();
    await bobReview.sync();
    // Then the document edits: delete the commented range's text and the commented paragraph, edit
    // the commented cell before its range, delete the commented row and the commented column.
    await alice.edit([{ kind: "delete_text", data: { block: "probation", offset: months.from, length: months.to - months.from } }]);
    await alice.edit([{ kind: "delete_block", data: { block: "relocation" } }]);
    await alice.edit([insertText(cellBlock("r-annual", "c-days"), 0, cellPrefix)]);
    await alice.edit([{ kind: "delete_block", data: { block: `${grid.block}-r-carer` } }]);
    await alice.edit([{ kind: "delete_column", data: { block: grid.block, column: "c-notes" } }]);
    await alice.deliver();
    await aliceReview.syncDocument();
    await bobReview.syncDocument();
    const edited = leaveText.prefix + leaveText.seeded.replace("days", `${leaveText.inside}days`);
    const expectedAnchors = {
      [JSON.stringify(threads.days)]: {
        block: leaveBlock, from: range.from + leaveText.prefix.length, to: range.to + leaveText.prefix.length + leaveText.inside.length,
        quote: "twenty days", text: "twenty working days",
      },
      [JSON.stringify(threads.pension)]: { block: blocks.benefits, quote: "Benefits overview", text: "Benefits overview" },
      [JSON.stringify(threads.collapsed)]: { orphaned: "range_collapsed", quote: "three months" },
      [JSON.stringify(threads.relocation)]: { orphaned: "target_deleted", quote: orphanText.relocation },
      [JSON.stringify(threads.cellRange)]: {
        block: cellBlock("r-annual", "c-days"), from: working.from + cellPrefix.length, to: working.to + cellPrefix.length,
        quote: "working days", text: "working days",
      },
      [JSON.stringify(threads.cell)]: { grid: { anchor: cellOf("r-sick", "c-days"), focus: cellOf("r-sick", "c-days") }, quote: "Ten days", text: "Ten days" },
      [JSON.stringify(threads.row)]: { orphaned: "target_deleted", quote: "Carer's leave\tFive days" },
      [JSON.stringify(threads.column)]: { orphaned: "target_deleted", quote: "Pending" },
    };
    const seededDocument = (await alice.sync()).document;
    require("the edited leave paragraph reads as expected", blockText(seededDocument, leaveBlock) === edited, { edited });
    const probationEdited = orphanText.probation.replace("three months", "");
    const tableLeft = {
      probation: blockText(seededDocument, "probation"), relocation: blockText(seededDocument, "relocation"),
      annualDays: blockText(seededDocument, cellBlock("r-annual", "c-days")),
      carerRow: blockText(seededDocument, `${grid.block}-r-carer`), notesColumn: blockText(seededDocument, cellBlock("r-sick", "c-notes")),
    };
    require("the orphaning and table edits leave the expected document",
      tableLeft.probation === probationEdited && tableLeft.relocation === null && tableLeft.annualDays === `${cellPrefix}Twenty working days` &&
      tableLeft.carerRow === null && tableLeft.notesColumn === null, { tableLeft });
    dataSet.anchoredComments = { leaveBlock, benefitsBlock: blocks.benefits, seeded: leaveText.seeded, edited, expected: expectedAnchors };
    dataSet.orphanedAndTableComments = {
      threads: Object.fromEntries(Object.keys(extraThreads).map(name => [name, threads[name]])),
      paragraphs: { seeded: orphanText, probationEdited },
      table: { block: grid.block, table: grid.table, columns: grid.columns, deletedRow: "r-carer", deletedColumn: "c-notes" },
    };
    const seeded = (await rest.expect("acmeOwner", "GET", `/documents/v1/rooms/${rooms.handbook}/threads`, 200)).json;
    require("the relay materializes the seeded comment threads, replies and resolution", jsonDifferences(expectedThreads, threadSummary(seeded.threads)).length === 0,
      { differences: jsonDifferences(expectedThreads, threadSummary(seeded.threads)) });
    dataSet.comments = {
      room: rooms.handbook, threads: expectedThreads.length, resolved: expectedThreads.filter(thread => thread.state === "resolved").length,
      messages: expectedThreads.reduce((sum, thread) => sum + thread.messages.length, 0),
      authors: reviewers.map(item => ({ name: item.name, role: item.role, actor: item.actor, frames: item.submitted.length })),
    };

    // The near-limit journal: writer groups fill the room's original document history close to its
    // 1,000-entry limit (the first limit an editing room reaches; a single-file room has no rollover).
    await create("acmeOwner", rooms.journal, [heading("title", "Operations journal", 1), text("paragraph", "body", "Log.")]);
    journalSessions.push(journal);
    await journal.connect();
    await journal.register();
    const delivered = await appendJournal(options.journalEntries, "Entry");
    const entries = delivered.length;
    const sequence = Math.max(...delivered.map(item => Number(item.sequence)));
    dataSet.journal = {
      entries, historyEntryLimit: DOCUMENT_HISTORY_ENTRIES, entryHeadroom: DOCUMENT_HISTORY_ENTRIES - entries,
      lastSequence: sequence, roomLogRecordCap: ROOM_LOG_RECORDS, writerSessions: journalSessions.length,
    };

    // Review proposals in a writer-transport V2 room (the agent proposal API).
    await create("acmeOwner", rooms.review, [heading("title", "Release checklist", 1), text("paragraph", "body", "Ship it.")], { writerTransport: "atomic-v2" });
    await rest.call("acmeOwner", "POST", `/documents/v1/rooms/${rooms.review}/suggestions`).then(reply => {
      require("owner enables the suggestion lane", [200, 201].includes(reply.status), { status: reply.status, body: reply.text.slice(0, 256) });
    });
    const proposals = [];
    for (const [title, value] of [["Add owner", "Owner: ops. "], ["Add date", "Date: TBD. "]]) {
      const reply = await rest.call("acmeOwner", "POST", `/documents/v1/rooms/${rooms.review}/suggestions/proposals`, {
        json: { baseRevision: await revision("acmeOwner", rooms.review), title, commands: [insertText("body", 0, value)] },
      });
      require(`agent proposal "${title}" is published`, [200, 201].includes(reply.status), { status: reply.status, body: reply.text.slice(0, 256) });
      proposals.push(reply.json);
    }
    dataSet.proposals = proposals.length;

    // The second tenant's room.
    await create("globexOwner", rooms.plan, [heading("title", "Launch plan", 1), text("paragraph", "body", "Milestones.")]);
    await rest.expect("globexOwner", "POST", `/documents/v1/rooms/${rooms.plan}/versions/catalog`, 201);
    assets[rooms.plan].push(await upload("globexOwner", rooms.plan, png(3, 32)));
    await carol.connect();
    await carol.register();
    await carol.edit([{ kind: "insert_blocks", data: { parent: null, before: null, nodes: [image("roadmap", assets[rooms.plan][0].asset, "Roadmap")] } }]);
    await carol.edit([insertText("body", 0, "Q1: beta. ")]);
    await carol.deliver();
    const planInjection = await inject("globexOwner", rooms.plan, [insertText("title", 0, "Draft: ")]);
    serviceWriters[rooms.plan] = planInjection.receipt.receipt.writer;
    await publish("globexOwner", rooms.plan, "Plan v1");
    await carol.sync();

    dataSet.writers = writers.map(w => ({ name: w.name, room: w.room, role: w.role, groups: w.submitted.length }));
    dataSet.assets = Object.fromEntries(Object.entries(assets).map(([room, list]) => [room, list.map(({ asset, bytes }) => ({ asset, bytes }))]));
  });

  // ---------------------------------------------------------------- backup
  const before = await timeline.phase("capture-before-backup", () => capture(rest, writers, assets, serviceWriters, reviewers));
  // Every thread's anchors as each comment author's own replica resolves them.
  const clientAnchors = async author => anchorsOf(await author.view(), anchors => author.anchors(anchors));
  check("before the backup the relay's anchors resolve to the commented block, the tracked ranges, the table cell and the document threads, and the orphaned anchors are retained with their reasons and quotes",
    Object.keys(before.anchors).length === expectedThreads.length && anchorMismatches(before.anchors, dataSet.anchoredComments.expected).length === 0,
    { mismatches: anchorMismatches(before.anchors, dataSet.anchoredComments.expected) });
  // The resolutions (not the opaque packets) go into the record as evidence.
  dataSet.anchoredComments.resolvedBeforeBackup = before.anchors;
  for (const author of [aliceReview, bobReview]) {
    const anchors = await clientAnchors(author);
    check(`before the backup ${author.name}'s replica resolves every anchor exactly as the relay does`, jsonDifferences(before.anchors, anchors).length === 0,
      { differences: jsonDifferences(before.anchors, anchors) });
  }
  dataSet.rooms = Object.fromEntries(Object.entries(rooms).map(([key, room]) => [key, {
    room, versions: before.rooms[room].versions.versions.length, snapshotBytes: before.rooms[room].snapshot.length,
  }]));
  const lastAliceGroup = alice.submitted.at(-1);
  const cut = join(backupDirectory, run);
  let sourceManifest;
  await timeline.phase("backup-stop-and-fence", async () => {
    await alice.disconnect();
    await journal.disconnect();
    await carol.disconnect();
    await aliceReview.disconnect();
    await bobReview.disconnect();
    await target.stop();
    timeline.mark("backupCut");
    require("source relay is fenced (stopped, /health refused) before the backup is taken", await target.fenced());
  });
  await timeline.phase("backup-copy", async () => {
    sourceManifest = treeManifest(roomsDirectory);
    mkdirSync(cut, { mode: 0o700 });
    storage.backup(cut);
    writeFileSync(join(cut, "manifest.json"), JSON.stringify(sourceManifest, null, 1), { mode: 0o600 });
    if (storage.mechanism === "cold-copy") {
      const copied = treeManifest(join(cut, "rooms"));
      const differences = compareManifests(sourceManifest, copied);
      require("backup copy matches the fenced rooms directory byte for byte, with modes and owners", differences.length === 0, { differences: differences.slice(0, 16) });
    }
    check("rooms directory did not change while the relay was fenced", compareManifests(sourceManifest, treeManifest(roomsDirectory)).length === 0);
  });
  const usageOf = async () => {
    const usage = (await rest.expect("administrator", "GET", "/documents/v1/tenants/usage", 200)).json;
    return Object.fromEntries((usage.tenants ?? []).map(tenant => [tenant.tenant, { rooms: tenant.usage.rooms, storedBytes: tenant.usage.storedBytes }]));
  };
  let coldUsage;
  await timeline.phase("backup-restart", async () => {
    await target.start();
    // A cold start re-measures every room from its files: the reference figure for the restored relay.
    coldUsage = await usageOf();
  });

  // ---------------------------------------------------------------- RPO window
  await timeline.phase("writes-after-backup", async () => {
    await alice.connect(["rootSetManifestV1"]);
    require("alice resumes after the backup restart", (await alice.resume())?.kind === "resumed");
    await alice.edit([insertText(blocks.intro, 0, expected.alicePostCut)]);
    const delivered = await alice.deliver();
    require("alice's post-backup group is acknowledged durably", delivered.length === 1 && !delivered[0].duplicate);
    await alice.disconnect();
    await inject("globexOwner", rooms.plan, [insertText("body", 0, expected.lostInjection)]);
    await publish("acmeOwner", rooms.handbook, expected.lostVersion);
    // A comment author that exists only after the cut reopens the resolved thread and replies.
    const late = new Reviewer({ name: "alice-review-late", rest, native, room: rooms.handbook, role: "acmeOwner", configuration, writer: "4245" });
    await late.connect();
    await late.register("alice.handbook.late", "moderator");
    await late.sync();
    await late.act({ kind: "reopen", thread: threads.leave });
    await late.act({ kind: "reply", thread: threads.leave, body: expected.lostComment });
    const lateLeave = blockText((await native.request({ op: "state", client: late.name })).document, leaveBlock);
    const perYear = lateLeave.indexOf("per year");
    threads.lost = await late.act({ kind: "create", body: expected.lostAnchored, target: textRangeTarget(leaveBlock, perYear, perYear + "per year".length) });
    require("the post-backup comment frame is acknowledged durably", (await late.deliver())?.duplicate === false);
    await late.disconnect();
  });

  // ---------------------------------------------------------------- loss and restore
  await timeline.phase("loss", async () => {
    await target.stop();
    timeline.mark("loss");
    require("relay is fenced before the loss", await target.fenced());
    wipeDirectory(roomsDirectory);
    check("rooms directory is empty after the loss", treeManifest(roomsDirectory).entries.length === 0);
  });
  let restoredManifest;
  await timeline.phase("restore", async () => {
    storage.restore(cut);
    restoredManifest = treeManifest(roomsDirectory);
    const recorded = JSON.parse(readFileSync(join(cut, "manifest.json"), "utf8"));
    const differences = compareManifests(recorded, restoredManifest);
    require("restored rooms directory matches the backup manifest byte for byte, with modes and owners, before serving", differences.length === 0, { differences: differences.slice(0, 16) });
  });
  await timeline.phase("restart", async () => {
    await target.start();
    timeline.mark("restoredServing");
  });

  // ---------------------------------------------------------------- verification
  const after = await timeline.phase("verify-server-state", () => capture(rest, writers, assets, serviceWriters, reviewers));
  for (const room of Object.values(rooms)) {
    for (const key of Object.keys(before.rooms[room])) {
      const left = before.rooms[room][key];
      const right = after.rooms[room][key];
      const same = typeof left === "string" ? left === right : jsonDifferences(left, right).length === 0;
      check(`${room}: ${key} is identical after restore`, same, same ? {} : { differences: typeof left === "string" ? [{ expected: sha256(left), actual: sha256(right ?? "") }] : jsonDifferences(left, right) });
    }
    check(`${room}: catchup replays to the same revision`, before.catchup[room].revision === after.catchup[room].revision, { before: before.catchup[room], after: after.catchup[room] });
    if (room !== rooms.review) check(`${room}: a replica joined from the restored catchup equals the snapshot`, after.catchup[room].matchesSnapshot === true);
    if (before.catchup[room].sha256 !== after.catchup[room].sha256) notes.push(`${room}: catchup frame bytes differ after restore while the replayed revision is ${before.catchup[room].revision === after.catchup[room].revision ? "identical" : "different"}.`);
  }
  for (const [key, value] of Object.entries(before.assets)) {
    check(`asset ${key} has its original bytes after restore`, value.status === 200 && after.assets[key]?.status === 200 && after.assets[key].sha256 === value.expected && value.sha256 === value.expected);
  }
  check("writer clocks are the pre-backup clocks", jsonDifferences(before.clocks, after.clocks).length === 0, { differences: jsonDifferences(before.clocks, after.clocks) });
  check("root-set manifest is identical after restore", jsonDifferences(before.rootSet, after.rootSet).length === 0, { differences: jsonDifferences(before.rootSet, after.rootSet) });
  check("room listings are identical after restore", jsonDifferences(before.listings, after.listings).length === 0, { differences: jsonDifferences(before.listings, after.listings) });
  check("tenant room counts and stored bytes after restore equal a cold start on the backed-up files", jsonDifferences(coldUsage, after.usage).length === 0, { cold: coldUsage, after: after.usage });
  check("tenant room counts are unchanged by restore", Object.keys(before.usage).every(tenant => before.usage[tenant].rooms === after.usage[tenant]?.rooms), { before: before.usage, after: after.usage });
  // Every storage-changing action re-measures its room, so the live figure needs no cold start.
  check("the live relay's tenant stored bytes before the backup equal a cold start on the same files", jsonDifferences(before.usage, coldUsage).length === 0, { live: before.usage, cold: coldUsage });
  check("tenant isolation is unchanged after restore", jsonDifferences(before.denials, after.denials).length === 0 && before.denials.globexReadsAcme !== 200 && before.denials.acmeEditorReadsGlobex !== 200, { before: before.denials, after: after.denials });
  check("the post-backup service injection is absent (inside the RPO window)", !after.rooms[rooms.plan].snapshot.includes(expected.lostInjection));
  check("the post-backup version is absent (inside the RPO window)", !after.rooms[rooms.handbook].versions.versions.some(v => v.name === expected.lostVersion));
  const restoredThreads = JSON.parse(after.rooms[rooms.handbook].threads);
  check("comment threads, replies, authors and resolved state are exactly the seeded ones after restore",
    restoredThreads.enabled === true && jsonDifferences(expectedThreads, threadSummary(restoredThreads.threads)).length === 0,
    { differences: jsonDifferences(expectedThreads, threadSummary(restoredThreads.threads ?? [])) });
  check("the post-backup reopen and reply are absent (inside the RPO window)", !after.rooms[rooms.handbook].threads.includes(expected.lostComment));
  check("the post-backup anchored thread is absent (inside the RPO window)",
    !after.rooms[rooms.handbook].threads.includes(expected.lostAnchored) && !(JSON.stringify(threads.lost) in after.anchors) && restoredThreads.threads?.length === expectedThreads.length);
  check("after restore the relay's anchors resolve to exactly the pre-backup blocks, ranges, quotes and covered text",
    jsonDifferences(before.anchors, after.anchors).length === 0 && anchorMismatches(after.anchors, dataSet.anchoredComments.expected).length === 0,
    { differences: jsonDifferences(before.anchors, after.anchors) });
  check("the review lane's accepted history (order, sources and frames) is identical after restore", jsonDifferences(before.review, after.review).length === 0, { differences: jsonDifferences(before.review, after.review) });
  check("comment authors' review clocks are the pre-backup clocks", jsonDifferences(before.reviewClocks, after.reviewClocks).length === 0, { differences: jsonDifferences(before.reviewClocks, after.reviewClocks) });
  timeline.mark("verifiedServing");

  // ---------------------------------------------------------------- clients resume
  let recoveredClientGroups = 0;
  let unrecoveredClientGroups = 0;
  await timeline.phase("client-resume", async () => {
    await alice.connect(["rootSetManifestV1"]);
    require("alice resumes with her pre-backup credential", (await alice.resume())?.kind === "resumed");
    const clock = await alice.clock();
    check("alice's restored clock is her pre-backup clock", jsonDifferences(before.clocks[`${rooms.handbook}/${alice.writer}`], clock).length === 0, { clock });
    const retry = await alice.socket.request({ kind: "submit", group: lastAliceGroup.group });
    check("alice's last pre-backup group is answered as a duplicate with its original sequence",
      retry?.kind === "durable" && retry.duplicate === true && retry.sequence === lastAliceGroup.sequence, { retry, original: lastAliceGroup.sequence });
    alice.acknowledged = clock.through;
    const redelivered = await alice.deliver();
    recoveredClientGroups += redelivered.filter(entry => !entry.duplicate).length;
    unrecoveredClientGroups += redelivered.length === 1 ? 0 : 1;
    check("alice redelivers her acknowledged post-backup group from client state", redelivered.length === 1 && redelivered[0].duplicate === false, { delivered: redelivered.length });

    await bob.connect();
    require("bob resumes with his pre-backup credential", (await bob.resume())?.kind === "resumed");
    const bobClock = await bob.clock();
    check("bob's restored clock is his pre-backup clock", jsonDifferences(before.clocks[`${rooms.handbook}/${bob.writer}`], bobClock).length === 0);
    bob.acknowledged = bobClock.through;
    const offline = await bob.deliver();
    check("bob's offline edit from before the backup is delivered after restore", offline.length === 1 && offline[0].duplicate === false);
    await bob.history("undo");
    const undo = await bob.deliver();
    check("bob's Undo after restore is admitted", undo.length === 1);
    await bob.sync();
    const undone = JSON.stringify(bob.state.document);
    check("Undo removed bob's offline edit", !undone.includes(expected.bobOffline));
    await bob.history("redo");
    const redo = await bob.deliver();
    check("bob's Redo after restore is admitted", redo.length === 1);

    await alice.sync();
    await bob.sync();
    const snapshot = (await rest.expect("acmeOwner", "GET", `/documents/v1/rooms/${rooms.handbook}`, 200)).json;
    check("alice, bob and the restored relay converge on one document",
      jsonDifferences(snapshot.document, alice.state.document).length === 0 && jsonDifferences(snapshot.document, bob.state.document).length === 0 &&
      alice.state.causalVersion === snapshot.revision && bob.state.causalVersion === snapshot.revision);
    const final = JSON.stringify(snapshot.document);
    check("the converged document holds the redelivered and offline edits", final.includes(expected.alicePostCut) && final.includes(expected.bobOffline));

    const newcomer = writer("bob-new-writer", rooms.handbook, "acmeEditor");
    await newcomer.connect();
    await newcomer.register();
    await newcomer.edit([insertText(blocks.body, 0, "Fresh writer after restore. ")]);
    check("a new writer registers and edits in the restored room", (await newcomer.deliver()).length === 1);
    await newcomer.disconnect();

    await journal.connect();
    require("the last journal writer session resumes", (await journal.resume())?.kind === "resumed");
    await journal.edit([insertText("body", 0, "After restore. ")]);
    const appended = await journal.deliver();
    check("the near-limit journal accepts its next record after restore", appended.length === 1 && Number(appended[0].sequence) === dataSet.journal.lastSequence + 1, { sequence: appended[0]?.sequence });
    // The restored room counts its history exactly: it fills to the documented limit and refuses the next entry.
    const filled = await appendJournal(DOCUMENT_HISTORY_ENTRIES - dataSet.journal.entries - 1, "Late");
    await journal.edit([insertText("body", 0, "Beyond the limit. ")]);
    const beyond = await journal.deliver().then(() => null, error => error.message);
    check(`the restored journal reaches exactly ${DOCUMENT_HISTORY_ENTRIES} history entries and refuses the next`,
      filled.length === DOCUMENT_HISTORY_ENTRIES - dataSet.journal.entries - 1 && /group_rejected/.test(beyond ?? ""), { filled: filled.length, beyond });
    await journal.disconnect();

    // Comment authors resume with their pre-backup review credentials.
    await bobReview.connect();
    require("bob's comment author resumes with its pre-backup review credential", (await bobReview.resume())?.kind === "reviewResumed");
    const retried = await bobReview.socket.request({ kind: "reviewSubmit", frame: lastBobReview.frame });
    check("bob's last pre-backup comment frame is answered as a duplicate with its original sequence",
      retried?.admission?.kind === "durable" && retried.admission.duplicate === true && retried.admission.sequence === lastBobReview.sequence, { retried, original: lastBobReview.sequence });
    await bobReview.sync();
    await bobReview.syncDocument();
    await aliceReview.connect();
    require("alice's comment author resumes with its pre-backup review credential", (await aliceReview.resume())?.kind === "reviewResumed");
    await aliceReview.sync();
    await aliceReview.syncDocument();
    // Both authors now hold the restored document plus every post-restore edit (none touches the
    // commented paragraph or heading): their anchors must still resolve exactly as before the backup.
    for (const author of [aliceReview, bobReview]) {
      const anchors = await clientAnchors(author);
      check(`after restore ${author.name}'s replica resolves every pre-backup anchor to the same block, range, quote and text`,
        jsonDifferences(before.anchors, anchors).length === 0, { differences: jsonDifferences(before.anchors, anchors) });
    }
    await bobReview.act({ kind: "reply", thread: threads.calendar, body: "Calendar added after restore." });
    const restoredLeave = blockText((await native.request({ op: "state", client: bobReview.name })).document, leaveBlock);
    const perYear = restoredLeave.indexOf("per year");
    threads.perYear = await bobReview.act({ kind: "create", body: "Per year or per calendar year?", target: textRangeTarget(leaveBlock, perYear, perYear + "per year".length) });
    const replied = await bobReview.deliver();
    check("bob replies and creates a range-anchored thread in the restored lane with his pre-backup comment role", replied?.duplicate === false, { replied });
    await aliceReview.sync();
    await aliceReview.act({ kind: "reopen", thread: threads.leave });
    check("alice reopens the restored resolved thread", (await aliceReview.deliver())?.duplicate === false);
    // The orphaned and table-cell threads still take a reply and a resolution after restore: alice
    // reopens the resolved ones, bob replies on all six, then alice resolves all six.
    for (const name of Object.keys(extraThreads)) {
      if (expectedThreads[extraThreads[name]].state === "resolved") await aliceReview.act({ kind: "reopen", thread: threads[name] });
    }
    check("alice reopens the restored resolved orphaned and table-cell threads", (await aliceReview.deliver())?.duplicate === false);
    await bobReview.sync();
    for (const name of Object.keys(extraThreads)) await bobReview.act({ kind: "reply", thread: threads[name], body: comment.afterRestore });
    check("bob replies on every restored orphaned and table-cell thread", (await bobReview.deliver())?.duplicate === false);
    await aliceReview.sync();
    for (const name of Object.keys(extraThreads)) await aliceReview.act({ kind: "resolve", thread: threads[name] });
    check("alice resolves every restored orphaned and table-cell thread", (await aliceReview.deliver())?.duplicate === false);
    const relayThreads = (await rest.expect("acmeOwner", "GET", `/documents/v1/rooms/${rooms.handbook}/threads`, 200)).json.threads;
    await bobReview.sync();
    const aliceView = await aliceReview.view();
    const bobView = await bobReview.view();
    check("both comment authors and the restored relay materialize the same threads",
      jsonDifferences(relayThreads, aliceView).length === 0 && jsonDifferences(relayThreads, bobView).length === 0,
      { alice: jsonDifferences(relayThreads, aliceView).slice(0, 8), bob: jsonDifferences(relayThreads, bobView).slice(0, 8) });
    const byId = thread => relayThreads.find(item => JSON.stringify(item.id) === JSON.stringify(thread));
    check("after restore the reopened thread is open with the new reply on the other",
      byId(threads.leave)?.state === "open" && byId(threads.calendar)?.messages.length === expectedThreads.find(item => item.messages.some(m => m.text[0] === comment.calendar)).messages.length + 1);
    const extraAfter = Object.fromEntries(Object.entries(extraThreads).map(([name, index]) => {
      const thread = byId(threads[name]);
      const added = thread?.messages.filter(message => !expectedThreads[index].messages.some(seeded => seeded.text[0] === message.versions[0]?.text));
      return [name, {
        state: thread?.state, messages: thread?.messages.length, expected: expectedThreads[index].messages.length + 1,
        added: added?.map(message => ({ author: message.author, text: message.versions.map(version => version.text) })),
      }];
    }));
    check("after restore every orphaned and table-cell thread keeps its seeded messages, takes bob's reply and is resolved",
      Object.values(extraAfter).every(entry => entry.state === "resolved" && entry.messages === entry.expected &&
        jsonDifferences([{ author: bobPrincipal, text: [comment.afterRestore] }], entry.added).length === 0), { extraAfter });
    // The new anchored thread resolves identically on the relay (a replica joined from its catchup)
    // and in both authors' replicas, and every older anchor still resolves as before the backup.
    const catchup = await bobReview.socket.request({ kind: "sync" });
    const verifier = `verify-resumed-${verifications += 1}`;
    const resumed = await native.request({ op: "join", client: verifier, configuration, room: rooms.handbook, writer: "4242", frame: catchup.frame });
    const relayAnchors = await anchorsOf(relayThreads, async anchors => withAnchorText(resumed.document, await native.request({ op: "anchorRead", client: verifier, anchors })));
    const newAnchor = relayAnchors[JSON.stringify(threads.perYear)]?.[0];
    check("the new range-anchored thread after restore resolves on the relay to its range and quote",
      newAnchor?.resolution?.target?.selection?.anchor?.block === leaveBlock && Number(newAnchor.resolution.target.selection.anchor.offset) === perYear &&
      newAnchor.quote?.plainText === "per year" && newAnchor.text === "per year", { newAnchor });
    const older = Object.fromEntries(Object.keys(before.anchors).map(key => [key, relayAnchors[key]]));
    check("after resume the relay still resolves every pre-backup anchor exactly as before the backup", jsonDifferences(before.anchors, older).length === 0,
      { differences: jsonDifferences(before.anchors, older) });
    await aliceReview.syncDocument();
    await bobReview.syncDocument();
    for (const author of [aliceReview, bobReview]) {
      const anchors = await clientAnchors(author);
      check(`after resume ${author.name}'s replica resolves every anchor, including the new one, as the relay does`,
        jsonDifferences(relayAnchors, anchors).length === 0, { differences: jsonDifferences(relayAnchors, anchors) });
    }
    await aliceReview.disconnect();
    await bobReview.disconnect();

    await carol.connect();
    require("carol resumes in the other tenant", (await carol.resume())?.kind === "resumed");
    await carol.sync();
    const plan = (await rest.expect("globexOwner", "GET", `/documents/v1/rooms/${rooms.plan}`, 200)).json;
    check("carol's replica matches the restored plan room", plan.revision === carol.state.causalVersion);
    await carol.disconnect();
    await alice.disconnect();
    await bob.disconnect();
  });

  const objectives = recoveryObjectives(timeline.marks, { lostServerWrites: 4, recoveredClientGroups, unrecoveredClientGroups });
  record = buildRecord({
    date, mode: options.mode, target: setup.label,
    source: sourceEvidence(root),
    relay: setup.relay, nativeClient: hashFile(setup.nativeClient), host,
    dataSet,
    checks, timeline, objectives,
    manifests: {
      backupMechanism: storage.mechanism,
      source: { files: sourceManifest.files, bytes: sourceManifest.bytes, sha256: sourceManifest.sha256 },
      restored: { files: restoredManifest.files, bytes: restoredManifest.bytes, sha256: restoredManifest.sha256 },
    },
    notes,
  });
  if (options.mode === "local") await target.stop();
}

let failure;
try {
  await main();
} catch (error) {
  failure = error;
  console.error(error.stack ?? error);
} finally {
  await native?.close().catch(() => {});
  if (options.mode === "local") await target?.kill().catch(() => {});
}
if (!record) {
  record = buildRecord({
    date, mode: options.mode, target: null, source: sourceEvidence(root), relay: null, nativeClient: null, host: null,
    dataSet: null, checks: [...checks, { name: "rehearsal completed", passed: false, error: String(failure?.message ?? failure) }],
    timeline, objectives: null, manifests: null, notes,
  });
}
const out = resolve(options.out ?? join(root, "target", "storage-restore-rehearsal", `${date}-${options.mode}-${run}.json`));
mkdirSync(dirname(out), { recursive: true });
saveEvidence(out, record);
for (const cleanup of cleanups) cleanup();
for (const line of summaryLines(record)) console.log(line);
console.log(`Record: ${out}`);
console.log(`Record SHA-256: ${sha256(readFileSync(out))}`);
process.exitCode = record.passed ? 0 : 1;
