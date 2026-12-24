/** Driver logic of the coordinated storage restore rehearsal, without a relay or native build. */
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  anchorMismatches, anchorText, blockText, buildRecord, cellText, compareManifests, DEFAULT_JOURNAL_ENTRIES, DOCUMENT_HISTORY_ENTRIES, jsonDifferences, parseArguments, parseTokens,
  recoveryObjectives, remoteConfiguration, roomNames, runIdentity, summaryLines, threadSummary, Timeline, treeManifest, withAnchorText,
} from "./storage-restore-rehearsal/lib.mjs";
import { backupStorage, copyTree, wipeDirectory } from "./storage-restore-rehearsal/target.mjs";
import { Reviewer } from "./storage-restore-rehearsal/reviewer.mjs";
import { Writer } from "./storage-restore-rehearsal/writer.mjs";

function scratch(t) {
  const path = mkdtempSync(join(realpathSync(tmpdir()), "breditor-restore-rehearsal-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

function roomsTree(path) {
  mkdirSync(join(path, "notes.log.assets", "originals"), { recursive: true });
  writeFileSync(join(path, "notes.log"), "durable log bytes");
  writeFileSync(join(path, "notes.service.json"), "{\"writer\":\"7\"}", { mode: 0o600 });
  writeFileSync(join(path, "notes.log.assets", "originals", "a.png"), Buffer.from([137, 80, 78, 71]));
  mkdirSync(join(path, "webhook-outbox"));
  writeFileSync(join(path, "webhook-outbox", "wal"), "");
  symlinkSync("notes.log", join(path, "alias"));
}

test("arguments select one mode, bound the journal fill and refuse local-only flags remotely", () => {
  assert.deepEqual(parseArguments([]), { mode: "local", keep: false, journalEntries: DEFAULT_JOURNAL_ENTRIES });
  assert.deepEqual(parseArguments(["--remote", "--out", "r.json"]), { mode: "remote", keep: false, out: "r.json", journalEntries: DEFAULT_JOURNAL_ENTRIES });
  assert.equal(parseArguments(["--journal-entries", "100"]).journalEntries, 100);
  assert.throws(() => parseArguments(["--local", "--remote"]), /exactly one/);
  assert.throws(() => parseArguments(["--journal-entries", String(DOCUMENT_HISTORY_ENTRIES - 1)]), /must be 16 to 998/);
  assert.throws(() => parseArguments(["--journal-entries", "1.5"]), /must be 16 to/);
  assert.throws(() => parseArguments(["--out"]), /needs a value/);
  assert.throws(() => parseArguments(["--out", "a", "--out", "b"]), /twice/);
  assert.throws(() => parseArguments(["--remote", "--relay", "/bin/relay"]), /--local only/);
  assert.throws(() => parseArguments(["--force"]), /Unsupported argument/);
  assert.deepEqual(parseArguments(["--check-restore", "m.json", "/rooms"]), { mode: "check-restore", manifest: "m.json", directory: "/rooms" });
  assert.throws(() => parseArguments(["--check-restore", "m.json"]), /Usage/);
  assert.throws(() => parseArguments(["--local", "--check-restore", "m.json", "/rooms"]), /Usage/);
});

test("room names are run-scoped and valid relay room names", () => {
  const run = runIdentity(new Date("2026-12-22T10:00:00Z"), Buffer.from([1, 2, 255]));
  assert.equal(run, "r202612220102ff");
  const names = roomNames(run);
  assert.deepEqual(Object.keys(names), ["handbook", "journal", "review", "plan"]);
  for (const name of Object.values(names)) assert.match(name, /^r202612220102ff-[a-z-]+$/);
  assert.throws(() => roomNames("Bad"), /Invalid rehearsal room name/);
});

test("remote configuration needs every setting, separate directories and an exact wipe confirmation", () => {
  const env = {
    BREDITOR_REHEARSAL_ENDPOINT: "https://relay.example.test:8443",
    BREDITOR_REHEARSAL_ORIGIN: "https://app.example.test",
    BREDITOR_REHEARSAL_ROOMS_DIR: "/var/lib/breditor/rooms",
    BREDITOR_REHEARSAL_BACKUP_DIR: "/srv/backup/breditor",
    BREDITOR_REHEARSAL_TOKENS: "/etc/breditor/rehearsal-tokens.json",
    BREDITOR_REHEARSAL_STOP_COMMAND: "systemctl stop breditor-relay",
    BREDITOR_REHEARSAL_START_COMMAND: "systemctl start breditor-relay",
    BREDITOR_REHEARSAL_CONFIRM_WIPE: "/var/lib/breditor/rooms",
  };
  const settings = remoteConfiguration(env);
  assert.equal(settings.endpoint, "https://relay.example.test:8443");
  assert.equal(settings.roomsDirectory, "/var/lib/breditor/rooms");
  assert.deepEqual(settings.hooks, { stop: env.BREDITOR_REHEARSAL_STOP_COMMAND, start: env.BREDITOR_REHEARSAL_START_COMMAND });
  assert.equal(settings.relayBinary, null);
  for (const key of Object.keys(env)) {
    const missing = { ...env };
    delete missing[key];
    assert.throws(() => remoteConfiguration(missing), key === "BREDITOR_REHEARSAL_CONFIRM_WIPE" ? /CONFIRM_WIPE/ : new RegExp(key));
  }
  assert.throws(() => remoteConfiguration({ ...env, BREDITOR_REHEARSAL_CONFIRM_WIPE: "/var/lib/breditor" }), /CONFIRM_WIPE=\/var\/lib\/breditor\/rooms/);
  assert.throws(() => remoteConfiguration({ ...env, BREDITOR_REHEARSAL_ENDPOINT: "http://relay.example.test" }), /must use https/);
  assert.equal(remoteConfiguration({ ...env, BREDITOR_REHEARSAL_ENDPOINT: "http://127.0.0.1:8080" }).endpoint, "http://127.0.0.1:8080");
  assert.throws(() => remoteConfiguration({ ...env, BREDITOR_REHEARSAL_ENDPOINT: "https://relay.example.test/api" }), /without a path/);
  assert.throws(() => remoteConfiguration({ ...env, BREDITOR_REHEARSAL_BACKUP_DIR: "/var/lib/breditor/rooms/backup" }), /outside/);
  assert.throws(() => remoteConfiguration({ ...env, BREDITOR_REHEARSAL_ROOMS_DIR: "rooms", BREDITOR_REHEARSAL_CONFIRM_WIPE: "rooms" }), /absolute/);
  assert.throws(() => remoteConfiguration({ ...env, BREDITOR_REHEARSAL_BACKUP_COMMAND: "restic backup" }), /both/);
  const hooked = remoteConfiguration({ ...env, BREDITOR_REHEARSAL_BACKUP_COMMAND: "b", BREDITOR_REHEARSAL_RESTORE_COMMAND: "r" });
  assert.equal(hooked.hooks.backup, "b");
  // The confirmation names the resolved directory, so a symbolic link cannot redirect the wipe.
  assert.throws(() => remoteConfiguration(env, { realpath: path => path.replace("/var/lib", "/data") }), /CONFIRM_WIPE=\/data\/breditor\/rooms/);
});

test("the tokens file is owner-only and names four distinct principals", () => {
  const roles = {
    acmeOwner: { principal: "alice", token: "a" }, acmeEditor: { principal: "bob", token: "b" },
    globexOwner: { principal: "carol", token: "c" }, administrator: { principal: "ops", token: "d" },
  };
  const text = JSON.stringify({ authentication: "accounts", roles });
  assert.deepEqual(parseTokens(text, 0o100600), { authentication: "accounts", roles });
  assert.throws(() => parseTokens(text, 0o100640), /chmod 600/);
  assert.throws(() => parseTokens(JSON.stringify({ authentication: "password", roles })), /authentication/);
  assert.throws(() => parseTokens(JSON.stringify({ authentication: "identity", roles: { ...roles, administrator: { principal: "ops" } } })), /administrator/);
  assert.throws(() => parseTokens(JSON.stringify({ authentication: "identity", roles: { ...roles, administrator: { principal: "alice", token: "x" } } })), /own principal/);
});

test("the manifest records content, modes and links, and any change is reported by path", t => {
  const root = scratch(t);
  roomsTree(root);
  const manifest = treeManifest(root);
  assert.equal(manifest.files, 4);
  assert.equal(manifest.bytes, 17 + 14 + 4);
  assert.deepEqual(manifest.entries.map(entry => [entry.path, entry.kind]), [
    ["alias", "symlink"], ["notes.log", "file"], ["notes.log.assets", "directory"],
    ["notes.log.assets/originals", "directory"], ["notes.log.assets/originals/a.png", "file"],
    ["notes.service.json", "file"], ["webhook-outbox", "directory"], ["webhook-outbox/wal", "file"],
  ]);
  assert.deepEqual(compareManifests(manifest, treeManifest(root)), []);

  writeFileSync(join(root, "notes.log"), "durable log byteZ");
  chmodSync(join(root, "notes.service.json"), 0o644);
  rmSync(join(root, "webhook-outbox", "wal"));
  writeFileSync(join(root, "stray"), "x");
  assert.deepEqual(compareManifests(manifest, treeManifest(root)), [
    { path: "notes.log", change: "changed", fields: ["sha256"] },
    { path: "notes.service.json", change: "changed", fields: ["mode"] },
    { path: "webhook-outbox/wal", change: "missing" },
    { path: "stray", change: "unexpected" },
  ]);
});

test("cold copy, wipe and restore reproduce the rooms directory exactly", t => {
  const parent = scratch(t);
  const rooms = join(parent, "rooms");
  const cut = join(parent, "backup", "run");
  mkdirSync(rooms);
  mkdirSync(cut, { recursive: true });
  roomsTree(rooms);
  const before = treeManifest(rooms);
  const storage = backupStorage({ roomsDirectory: rooms });
  assert.equal(storage.mechanism, "cold-copy");
  storage.backup(cut);
  assert.deepEqual(compareManifests(before, treeManifest(join(cut, "rooms"))), []);
  wipeDirectory(rooms);
  assert.deepEqual(treeManifest(rooms).entries, []);
  storage.restore(cut);
  assert.deepEqual(compareManifests(before, treeManifest(rooms)), []);
  assert.equal(readFileSync(join(rooms, "notes.log"), "utf8"), "durable log bytes");
  assert.throws(() => copyTree(rooms, join(cut, "rooms")), /EEXIST/);
});

test("owner backup and restore commands receive the rooms directory and the cut", t => {
  const parent = scratch(t);
  const rooms = join(parent, "rooms");
  const cut = join(parent, "cut");
  mkdirSync(rooms);
  mkdirSync(cut);
  roomsTree(rooms);
  const storage = backupStorage({
    roomsDirectory: rooms,
    hooks: {
      backup: 'tar -C "$BREDITOR_REHEARSAL_ROOMS_DIR" -cf "$BREDITOR_REHEARSAL_BACKUP_TARGET/rooms.tar" .',
      restore: 'tar -C "$BREDITOR_REHEARSAL_ROOMS_DIR" -xpf "$BREDITOR_REHEARSAL_BACKUP_TARGET/rooms.tar"',
    },
  });
  assert.equal(storage.mechanism, "owner-commands");
  const before = treeManifest(rooms);
  storage.backup(cut);
  wipeDirectory(rooms);
  storage.restore(cut);
  assert.deepEqual(compareManifests(before, treeManifest(rooms)), []);
  assert.throws(() => backupStorage({ roomsDirectory: rooms, hooks: { backup: "exit 3", restore: "true" } }).backup(cut), /Command failed \(3\)/);
});

test("JSON differences name the first diverging paths", () => {
  assert.deepEqual(jsonDifferences({ a: [1, { b: 2 }], c: "x" }, { a: [1, { b: 3 }], c: "x" }), [{ path: "$.a[1].b", expected: 2, actual: 3 }]);
  assert.deepEqual(jsonDifferences({ a: 1 }, { b: 1 }), [{ path: "$.a", change: "missing" }, { path: "$.b", change: "unexpected" }]);
  assert.deepEqual(jsonDifferences([1, 2], [1]), [{ path: "$.length", expected: 2, actual: 1 }]);
  assert.deepEqual(jsonDifferences(null, {}), [{ path: "$", expected: "null", actual: "object" }]);
  assert.equal(jsonDifferences(Array(100).fill(0), Array(100).fill(1)).length, 32);
});

test("timings and recovery objectives come from ordered marks", async () => {
  let now = 1000;
  const timeline = new Timeline(() => now);
  await timeline.phase("backup", async () => { now += 250; timeline.mark("backupCut"); });
  now += 5000;
  timeline.mark("loss");
  now += 700;
  timeline.mark("restoredServing");
  now += 300;
  timeline.mark("verifiedServing");
  assert.equal(timeline.duration("backup"), 250);
  assert.throws(() => timeline.duration("restore"), /Unknown phase/);
  const objectives = recoveryObjectives(timeline.marks, { lostServerWrites: 2, recoveredClientGroups: 1, unrecoveredClientGroups: 0 });
  assert.deepEqual(objectives.rpo.windowMilliseconds, 5000);
  assert.deepEqual(objectives.rto, { restoreToServingMilliseconds: 700, lossToVerifiedMilliseconds: 1000 });
  assert.match(objectives.rpo.statement, /redelivered by its client/);
  assert.throws(() => recoveryObjectives({ ...timeline.marks, loss: 0 }, {}), /out of order/);
  assert.throws(() => recoveryObjectives({ backupCut: 1 }, {}), /Missing timeline mark loss/);

  const record = buildRecord({
    date: "2026-12-22", mode: "local", target: "t", source: {}, relay: null, nativeClient: null, host: {}, dataSet: {},
    checks: [{ name: "a", passed: true }, { name: "b", passed: false }], timeline, objectives, manifests: {}, notes: [],
  });
  assert.equal(record.passed, false);
  assert.deepEqual(record.checks, { total: 2, failed: 1, rows: [{ name: "a", passed: true }, { name: "b", passed: false }] });
  assert.deepEqual(summaryLines(record), [
    "Storage restore rehearsal (local) FAILED: 1/2 checks",
    "RPO window 5000 ms; lost server writes 2; client groups redelivered 1",
    "RTO loss-to-serving 700 ms; loss-to-verified 1000 ms",
    "FAILED: b",
  ]);
});

test("a writer delivers from its acknowledged boundary and retries out-of-order pipelined groups", async () => {
  const windows = ["g1", "g2", "g3"];
  const native = {
    async request(value) {
      assert.equal(value.op, "groups");
      const start = Number(value.after);
      return { groups: windows.slice(start, start + 2), through: String(Math.min(start + 2, windows.length)), hasMore: start + 2 < windows.length };
    },
  };
  const sent = [];
  const socket = {
    async send(request) {
      sent.push(["send", request.group]);
      // A pipelined group that overtakes its predecessor is pending until retried.
      return request.group === "g2" ? { kind: "pending" } : this.admit(request.group);
    },
    async request(request) {
      sent.push(["request", request.group]);
      return this.admit(request.group);
    },
    admit(group) {
      return { kind: "durable", sequence: String(10 + Number(group.slice(1))), receipt: { writer: "7" }, duplicate: false };
    },
  };
  const writer = new Writer({ name: "w", native, room: "r", role: "acmeOwner" });
  writer.socket = socket;
  const delivered = await writer.deliver({ pipeline: true });
  assert.deepEqual(delivered.map(entry => entry.sequence), ["11", "12", "13"]);
  assert.equal(writer.acknowledged, "3");
  assert.deepEqual(sent, [["send", "g1"], ["send", "g2"], ["request", "g2"], ["send", "g3"]]);
  assert.deepEqual(await writer.deliver(), []);

  const refusing = new Writer({ name: "x", native, room: "r", role: "acmeOwner" });
  refusing.socket = { request: async () => ({ kind: "error", code: "permission_denied" }) };
  await assert.rejects(refusing.deliver(), /not durable/);
});

test("a comment author submits only events after its acknowledged counter and needs a durable answer", async () => {
  const frames = [];
  const native = {
    async request(value) {
      if (value.op === "reviewAct") return { event: { actor: "a", counter: String(frames.length + 1) }, counter: String(frames.length + 1) };
      assert.equal(value.op, "reviewFrame");
      frames.push(value.after);
      return `frame-after-${value.after}`;
    },
  };
  const reviewer = new Reviewer({ name: "r", native, room: "r", role: "acmeOwner", rest: {}, writer: "1" });
  reviewer.socket = { request: async request => ({ kind: "reviewAdmission", admission: { kind: "durable", sequence: "9", duplicate: false, frame: request.frame } }) };
  assert.equal(await reviewer.deliver(), null);
  assert.deepEqual(await reviewer.act({ kind: "create", body: "x" }), { actor: "a", counter: "1" });
  assert.deepEqual(await reviewer.deliver(), { frame: "frame-after-0", sequence: "9", duplicate: false });
  assert.equal(reviewer.acknowledged, "1");
  assert.equal(await reviewer.deliver(), null);
  await reviewer.act({ kind: "reply", thread: {}, body: "y" });
  reviewer.socket = { request: async () => ({ kind: "reviewAdmission", admission: { kind: "pending", missing: [] } }) };
  await assert.rejects(reviewer.deliver(), /not durable/);
  assert.equal(reviewer.acknowledged, "1");
  assert.deepEqual(frames, ["0", "1"]);
});

test("thread summaries keep authors, state, anchor counts and every message version", () => {
  const view = [{
    id: { actor: "a", counter: "1" }, author: "alice", anchors: ["opaque"], state: "resolved", hidden: false,
    messages: [
      { id: { actor: "a", counter: "1" }, author: "alice", versions: [{ event: {}, principal: "alice", text: "Hi" }] },
      { id: { actor: "b", counter: "1" }, author: "bob", versions: [{ event: {}, principal: "bob", text: null }] },
    ],
  }];
  assert.deepEqual(threadSummary(view), [{
    author: "alice", state: "resolved", hidden: false, anchors: 1,
    messages: [{ author: "alice", text: ["Hi"] }, { author: "bob", text: [null] }],
  }]);
});

test("anchor text reads a resolved range's UTF-16 slice or a node's text, never a guess", async () => {
  const run = (value, formats = []) => ({ kind: "text", text: value, formats });
  const document = {
    root: {
      kind: "element", type: "breditor/document", properties: {}, children: [
        { kind: "element", type: "breditor/heading", properties: { "breditor/block-id": "h" }, children: [run("Bene", ["strong"]), run("fits")] },
        { kind: "element", type: "breditor/paragraph", properties: { "breditor/block-id": "p" }, children: [run("A 🙂 twenty working days")] },
      ],
    },
  };
  assert.equal(blockText(document, "h"), "Benefits");
  assert.equal(blockText(document, "missing"), null);
  const range = (anchor, focus, block = "p", other = block) => ({
    kind: "resolved",
    target: { kind: "selection", selection: { kind: "text", anchor: { block, offset: String(anchor), affinity: "after" }, focus: { block: other, offset: String(focus), affinity: "before" } } },
  });
  assert.equal(anchorText(document, range(5, 24)), "twenty working days");
  assert.equal(anchorText(document, range(24, 5)), "twenty working days", "a backward range covers the same text");
  assert.equal(anchorText(document, range(0, 4)), "A 🙂", "offsets are UTF-16");
  assert.equal(anchorText(document, range(0, 2, "p", "h")), null, "a cross-block range is not sliced");
  assert.equal(anchorText(document, { kind: "resolved", target: { kind: "selection", selection: { kind: "node", block: "h" } } }), "Benefits");
  assert.equal(anchorText(document, { kind: "resolved", target: { kind: "document" } }), null);
  assert.equal(anchorText(document, { kind: "orphaned", reason: "target_deleted" }), null);
  assert.equal(anchorText(document, { kind: "pending" }), null);
  assert.deepEqual(withAnchorText(document, [{ resolution: range(5, 11), quote: { kind: "quoted", plainText: "twenty" } }]),
    [{ resolution: range(5, 11), quote: { kind: "quoted", plainText: "twenty" }, text: "twenty" }]);

  const requests = [];
  const native = {
    async request(value) {
      requests.push(value.op);
      if (value.op === "state") return { document };
      assert.equal(value.op, "anchorRead");
      assert.deepEqual(value.anchors, ["opaque"]);
      return [{ resolution: range(5, 11), quote: { kind: "quoted", plainText: "twenty" } }];
    },
  };
  const reviewer = new Reviewer({ name: "r", native, room: "r", role: "acmeOwner", rest: {}, writer: "1" });
  assert.equal((await reviewer.anchors(["opaque"]))[0].text, "twenty");
  assert.deepEqual(requests, ["state", "anchorRead"]);
});

test("anchor text reads a single-cell grid's cell by table entity, row and column IDs, never a neighbour", () => {
  const cell = (column, value) => ({
    kind: "element", type: "breditor/table-cell", properties: { "breditor/block-id": `cell-${column}`, "breditor/column-id": column },
    children: [{ kind: "element", type: "breditor/paragraph", properties: { "breditor/block-id": `p-${column}` }, children: [{ kind: "text", text: value, formats: [] }] }],
  });
  const document = {
    root: {
      kind: "element", type: "breditor/document", properties: {}, children: [{
        kind: "element", type: "breditor/table", properties: { "breditor/block-id": "tb", "breditor/table-id": "t" }, children: [
          { kind: "element", type: "breditor/table-row", properties: { "breditor/block-id": "rb", "breditor/row-id": "r" }, children: [cell("a", "Sick leave"), cell("b", "Ten days")] },
        ],
      }],
    },
  };
  const at = (row, column, table = "t") => ({ table, row, column });
  assert.equal(cellText(document, at("r", "b")), "Ten days");
  assert.equal(cellText(document, at("r", "missing")), null, "a deleted column is not read from a neighbour");
  assert.equal(cellText(document, at("gone", "b")), null, "a deleted row is not read from a neighbour");
  assert.equal(cellText(document, at("r", "b", "tb")), null, "cells are addressed by table entity ID, not block ID");
  const grid = (anchor, focus = anchor) => ({ kind: "resolved", target: { kind: "selection", selection: { kind: "grid", anchor, focus } } });
  assert.equal(anchorText(document, grid(at("r", "a"))), "Sick leave");
  assert.equal(anchorText(document, grid(at("r", "a"), at("r", "b"))), null, "a multi-cell rectangle is not guessed");
});

test("anchor mismatches accept exact ranges, nodes, grids, documents and retained orphans only", () => {
  const point = (block, offset) => ({ block, offset: String(offset), affinity: "after" });
  const resolved = selection => ({ kind: "resolved", target: { kind: "selection", selection } });
  const quoted = plainText => ({ kind: "quoted", plainText });
  const cell = { table: "t", row: "r", column: "c" };
  const reads = {
    range: [{ resolution: resolved({ kind: "text", anchor: point("p", 13), focus: point("p", 25) }), quote: quoted("working days"), text: "working days" }],
    node: [{ resolution: resolved({ kind: "node", block: "h" }), quote: quoted("Benefits"), text: "Benefits" }],
    grid: [{ resolution: resolved({ kind: "grid", anchor: cell, focus: cell }), quote: quoted("Ten days"), text: "Ten days" }],
    collapsed: [{ resolution: { kind: "orphaned", reason: "range_collapsed" }, quote: quoted("three months"), text: null }],
    deleted: [{ resolution: { kind: "orphaned", reason: "target_deleted" }, quote: quoted("Pending"), text: null }],
    document: [{ resolution: { kind: "resolved", target: { kind: "document" } }, quote: { kind: "document" }, text: null }],
  };
  const expected = {
    range: { block: "p", from: 13, to: 25, quote: "working days", text: "working days" },
    node: { block: "h", quote: "Benefits", text: "Benefits" },
    grid: { grid: { anchor: cell, focus: cell }, quote: "Ten days", text: "Ten days" },
    collapsed: { orphaned: "range_collapsed", quote: "three months" },
    deleted: { orphaned: "target_deleted", quote: "Pending" },
  };
  assert.deepEqual(anchorMismatches(reads, expected), []);
  const wrong = (key, change) => anchorMismatches({ [key]: [change(structuredClone(reads[key][0]))] }, expected).length;
  assert.equal(wrong("range", entry => { entry.resolution.target.selection.focus.offset = "24"; return entry; }), 1, "a shifted range endpoint");
  assert.equal(wrong("node", entry => { entry.resolution.target.selection.block = "intro"; return entry; }), 1, "another node");
  assert.equal(wrong("grid", entry => { entry.resolution.target.selection.focus = { ...cell, column: "d" }; return entry; }), 1, "a neighbouring cell");
  assert.equal(wrong("grid", entry => { entry.text = "Five days"; return entry; }), 1, "other covered cell text");
  assert.equal(wrong("collapsed", entry => { entry.resolution.reason = "target_deleted"; return entry; }), 1, "another orphan reason");
  assert.equal(wrong("collapsed", entry => { entry.quote = quoted("three"); return entry; }), 1, "a lost original quote");
  assert.equal(wrong("deleted", () => reads.grid[0]), 1, "an orphan reattached to another target");
  assert.equal(wrong("deleted", entry => { entry.text = "Pending"; return entry; }), 1, "an orphan that claims current text");
  assert.equal(wrong("document", entry => { entry.resolution = { kind: "orphaned", reason: "target_deleted" }; return entry; }), 1, "an orphaned document thread");
  assert.equal(anchorMismatches({ range: [...reads.range, ...reads.range] }, expected).length, 1, "a thread with two anchors");
  assert.equal(anchorMismatches({ range: [{ resolution: { kind: "pending" }, quote: { kind: "pending" }, text: null }] }, expected).length, 1, "a pending anchor");
});
