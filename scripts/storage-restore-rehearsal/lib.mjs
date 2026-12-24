/** Pure helpers for the coordinated storage restore rehearsal (docs/STORAGE_RESTORE_REHEARSAL.md). */
import { createHash, randomBytes } from "node:crypto";
import { closeSync, fsyncSync, lstatSync, openSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

export const RECORD_FORMAT = "breditor/storage-restore-rehearsal";
export const RECORD_VERSION = 1;
export const MANIFEST_FORMAT = "breditor/storage-restore-manifest";
/** The single-file relay room log's durable record cap (experiments/relay/src/log.rs). */
export const ROOM_LOG_RECORDS = 4096;
/**
 * A document-server room's original document history allows 1,000 journal entries
 * (docs/COMPATIBILITY.md, "Document history"). It is the first limit an editing room reaches,
 * well before the room log's record cap, and a single-file room has no rollover past it.
 */
export const DOCUMENT_HISTORY_ENTRIES = 1000;
/** Default journal fill: writer groups authored into the near-limit room. */
export const DEFAULT_JOURNAL_ENTRIES = 950;
/** Roles the remote tokens file must name; each is `{ "principal", "token" }`. */
export const ROLES = ["acmeOwner", "acmeEditor", "globexOwner", "administrator"];

export const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

/** A short lowercase run identity usable inside relay room names (`[a-z0-9][a-z0-9-]{0,63}`). */
export function runIdentity(now = new Date(), random = randomBytes(3)) {
  const date = now.toISOString().slice(0, 10).replaceAll("-", "");
  return `r${date}${Buffer.from(random).toString("hex")}`;
}

/** The rehearsal's room names; every name is valid for `serve-documents`. */
export function roomNames(run) {
  const names = {
    handbook: `${run}-acme-handbook`,
    journal: `${run}-acme-journal`,
    review: `${run}-acme-review`,
    plan: `${run}-globex-plan`,
  };
  for (const name of Object.values(names)) {
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(name)) throw Error(`Invalid rehearsal room name: ${name}`);
  }
  return names;
}

const flagNames = new Map([
  ["--out", "out"], ["--journal-entries", "journalEntries"], ["--relay", "relay"],
  ["--native-client", "nativeClient"], ["--scratch", "scratch"],
]);

/**
 * Parse `[--local|--remote] [--out PATH] [--journal-entries N] [--relay PATH] [--native-client PATH] [--scratch DIR] [--keep]`,
 * or `--check-restore MANIFEST_JSON ROOMS_DIR` alone.
 */
export function parseArguments(argv) {
  const options = { mode: "local", keep: false };
  let mode;
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === "--local" || flag === "--remote") {
      if (mode) throw Error("Choose exactly one of --local and --remote");
      mode = flag.slice(2);
    } else if (flag === "--check-restore") {
      const [manifest, directory] = argv.slice(index + 1, index + 3);
      if (!manifest || !directory || argv.length !== 3) throw Error("Usage: --check-restore MANIFEST_JSON ROOMS_DIR");
      return { mode: "check-restore", manifest, directory };
    } else if (flag === "--keep") {
      options.keep = true;
    } else if (flagNames.has(flag)) {
      const key = flagNames.get(flag);
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) throw Error(`${flag} needs a value`);
      if (key in options) throw Error(`${flag} was given twice`);
      options[key] = value;
      index += 1;
    } else {
      throw Error(`Unsupported argument: ${flag}`);
    }
  }
  options.mode = mode ?? "local";
  if (options.journalEntries !== undefined) {
    const value = Number(options.journalEntries);
    if (!Number.isSafeInteger(value) || value < 16 || value > DOCUMENT_HISTORY_ENTRIES - 2) {
      throw Error(`--journal-entries must be 16 to ${DOCUMENT_HISTORY_ENTRIES - 2}`);
    }
    options.journalEntries = value;
  } else {
    options.journalEntries = DEFAULT_JOURNAL_ENTRIES;
  }
  if (options.mode === "remote" && (options.relay || options.scratch)) {
    throw Error("--relay and --scratch apply to --local only; a remote target is configured by environment");
  }
  return options;
}

const required = (env, key) => {
  const value = env[key];
  if (!value) throw Error(`Remote rehearsal needs ${key}`);
  return value;
};

/** Validate the remote target's environment. Paths must be absolute; the wipe must be confirmed. */
export function remoteConfiguration(env, { realpath = path => path } = {}) {
  const endpoint = new URL(required(env, "BREDITOR_REHEARSAL_ENDPOINT"));
  if (!["http:", "https:"].includes(endpoint.protocol) || endpoint.pathname !== "/" || endpoint.search || endpoint.hash) {
    throw Error("BREDITOR_REHEARSAL_ENDPOINT must be an http(s) origin without a path, for example https://relay.example.com:8443");
  }
  if (endpoint.protocol === "http:" && !["127.0.0.1", "localhost", "[::1]"].includes(endpoint.hostname)) {
    throw Error("A non-loopback BREDITOR_REHEARSAL_ENDPOINT must use https");
  }
  const paths = {};
  for (const [key, name] of [["roomsDirectory", "BREDITOR_REHEARSAL_ROOMS_DIR"], ["backupDirectory", "BREDITOR_REHEARSAL_BACKUP_DIR"], ["tokens", "BREDITOR_REHEARSAL_TOKENS"]]) {
    const value = required(env, name);
    if (!isAbsolute(value)) throw Error(`${name} must be an absolute path`);
    paths[key] = resolve(value);
  }
  const rooms = realpath(paths.roomsDirectory);
  const backup = realpath(paths.backupDirectory);
  if (rooms === backup || backup.startsWith(rooms + sep) || rooms.startsWith(backup + sep)) {
    throw Error("BREDITOR_REHEARSAL_BACKUP_DIR must be outside BREDITOR_REHEARSAL_ROOMS_DIR and vice versa");
  }
  if (env.BREDITOR_REHEARSAL_CONFIRM_WIPE !== rooms) {
    throw Error(`The rehearsal deletes every file in ${rooms} and restores it from the backup. ` +
      `Set BREDITOR_REHEARSAL_CONFIRM_WIPE=${rooms} to confirm.`);
  }
  const hooks = {};
  for (const [key, name] of [["stop", "BREDITOR_REHEARSAL_STOP_COMMAND"], ["start", "BREDITOR_REHEARSAL_START_COMMAND"]]) {
    hooks[key] = required(env, name);
  }
  for (const [key, name] of [["backup", "BREDITOR_REHEARSAL_BACKUP_COMMAND"], ["restore", "BREDITOR_REHEARSAL_RESTORE_COMMAND"]]) {
    if (env[name]) hooks[key] = env[name];
  }
  if (Boolean(hooks.backup) !== Boolean(hooks.restore)) {
    throw Error("Set both BREDITOR_REHEARSAL_BACKUP_COMMAND and BREDITOR_REHEARSAL_RESTORE_COMMAND, or neither");
  }
  const relay = env.BREDITOR_REHEARSAL_RELAY_BINARY;
  if (relay && !isAbsolute(relay)) throw Error("BREDITOR_REHEARSAL_RELAY_BINARY must be an absolute path");
  return {
    endpoint: endpoint.origin,
    origin: required(env, "BREDITOR_REHEARSAL_ORIGIN"),
    roomsDirectory: rooms,
    backupDirectory: backup,
    tokens: paths.tokens,
    hooks,
    relayBinary: relay ? resolve(relay) : null,
    target: env.BREDITOR_REHEARSAL_TARGET_LABEL ?? null,
  };
}

/** Parse the owner-only tokens file: `{ "authentication": "accounts"|"identity", "roles": { ROLE: { principal, token } } }`. */
export function parseTokens(text, mode = 0o600) {
  if ((mode & 0o077) !== 0) throw Error("The tokens file must not be readable by group or others (chmod 600)");
  const value = JSON.parse(text);
  if (!["accounts", "identity"].includes(value?.authentication)) {
    throw Error('The tokens file needs "authentication": "accounts" or "identity"');
  }
  const roles = {};
  for (const role of ROLES) {
    const entry = value.roles?.[role];
    if (typeof entry?.principal !== "string" || !entry.principal || typeof entry.token !== "string" || !entry.token) {
      throw Error(`The tokens file needs roles.${role}.principal and roles.${role}.token`);
    }
    roles[role] = { principal: entry.principal, token: entry.token };
  }
  const principals = new Set(Object.values(roles).map(entry => entry.principal));
  if (principals.size !== ROLES.length) throw Error("Each rehearsal role needs its own principal");
  return { authentication: value.authentication, roles };
}

/**
 * Inventory a directory tree: every entry's relative path, kind, permission bits, owner and, for
 * files, size and SHA-256. Symbolic links are recorded with their target and never followed.
 */
export function treeManifest(root, { owner = true } = {}) {
  const entries = [];
  const visit = directory => {
    for (const name of readdirSync(directory).sort()) {
      const full = join(directory, name);
      const path = relative(root, full).split(sep).join("/");
      const stat = lstatSync(full);
      const entry = { path, mode: stat.mode & 0o7777 };
      if (owner) Object.assign(entry, { uid: stat.uid, gid: stat.gid });
      if (stat.isDirectory()) {
        entries.push({ ...entry, kind: "directory" });
        visit(full);
      } else if (stat.isFile()) {
        entries.push({ ...entry, kind: "file", bytes: stat.size, sha256: sha256(readFileSync(full)) });
      } else if (stat.isSymbolicLink()) {
        entries.push({ ...entry, kind: "symlink", target: readlinkSync(full) });
      } else {
        throw Error(`Unsupported file type in the rooms directory: ${path}`);
      }
    }
  };
  visit(root);
  const files = entries.filter(entry => entry.kind === "file");
  return {
    format: MANIFEST_FORMAT, formatVersion: 1,
    entries,
    files: files.length,
    bytes: files.reduce((sum, entry) => sum + entry.bytes, 0),
    sha256: sha256(JSON.stringify(entries)),
  };
}

/** Exact differences between two manifests, by path. Empty when the trees are identical. */
export function compareManifests(expected, actual) {
  const differences = [];
  const index = manifest => new Map(manifest.entries.map(entry => [entry.path, entry]));
  const left = index(expected);
  const right = index(actual);
  for (const [path, entry] of left) {
    const other = right.get(path);
    if (!other) {
      differences.push({ path, change: "missing" });
      continue;
    }
    const fields = [...new Set([...Object.keys(entry), ...Object.keys(other)])].sort()
      .filter(key => JSON.stringify(entry[key]) !== JSON.stringify(other[key]));
    if (fields.length) differences.push({ path, change: "changed", fields });
  }
  for (const path of right.keys()) if (!left.has(path)) differences.push({ path, change: "unexpected" });
  return differences;
}

/** Sync a file or directory to stable storage. */
export function syncPath(path) {
  const descriptor = openSync(path, "r");
  try {
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
}

/** Deep structural difference paths between two JSON values, capped for the record. */
export function jsonDifferences(expected, actual, path = "$", out = [], limit = 32) {
  if (out.length >= limit) return out;
  if (Object.is(expected, actual)) return out;
  const kind = value => (Array.isArray(value) ? "array" : value === null ? "null" : typeof value);
  if (kind(expected) !== kind(actual)) {
    out.push({ path, expected: kind(expected), actual: kind(actual) });
    return out;
  }
  if (kind(expected) === "array") {
    if (expected.length !== actual.length) out.push({ path: `${path}.length`, expected: expected.length, actual: actual.length });
    for (let index = 0; index < Math.min(expected.length, actual.length); index += 1) {
      jsonDifferences(expected[index], actual[index], `${path}[${index}]`, out, limit);
    }
    return out;
  }
  if (kind(expected) === "object") {
    for (const key of [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort()) {
      if (!(key in actual)) out.push({ path: `${path}.${key}`, change: "missing" });
      else if (!(key in expected)) out.push({ path: `${path}.${key}`, change: "unexpected" });
      else jsonDifferences(expected[key], actual[key], `${path}.${key}`, out, limit);
    }
    return out;
  }
  out.push({ path, expected, actual });
  return out;
}

/** Ordered named phases with millisecond durations. */
export class Timeline {
  constructor(clock = () => Date.now()) {
    this.clock = clock;
    this.phases = [];
    this.marks = {};
  }
  mark(name) {
    this.marks[name] = this.clock();
    return this.marks[name];
  }
  async phase(name, run) {
    const startedAt = this.clock();
    try {
      return await run();
    } finally {
      this.phases.push({ name, startedAt: new Date(startedAt).toISOString(), milliseconds: this.clock() - startedAt });
    }
  }
  duration(name) {
    const phase = this.phases.find(entry => entry.name === name);
    if (!phase) throw Error(`Unknown phase ${name}`);
    return phase.milliseconds;
  }
}

/** A comment thread as the seed authored it: author, state and each message's author and text. */
export function threadSummary(threads) {
  return threads.map(thread => ({
    author: thread.author, state: thread.state, hidden: thread.hidden, anchors: thread.anchors.length,
    messages: thread.messages.map(message => ({ author: message.author, text: message.versions.map(version => version.text) })),
  }));
}

/** The first element under `node` (depth first) that satisfies `match`, or null. */
function findElement(node, match) {
  if (node?.kind === "element" && match(node)) return node;
  for (const child of node?.children ?? []) {
    const found = findElement(child, match);
    if (found) return found;
  }
  return null;
}
const collectText = node => node.kind === "text" ? node.text : (node.children ?? []).map(collectText).join("");

/** The plain text of the block with `id` (its text descendants, concatenated), or null. */
export function blockText(document, id) {
  const block = findElement(document?.root, node => node.properties?.["breditor/block-id"] === id);
  return block ? collectText(block) : null;
}

/**
 * The plain text of one table cell, addressed like a native grid `CellTarget` by its table's entity
 * ID, its logical row ID and its logical column ID; null when the table, row or cell is absent.
 */
export function cellText(document, { table, row, column }) {
  const grid = findElement(document?.root, node => node.type === "breditor/table" && node.properties?.["breditor/table-id"] === table);
  const line = (grid?.children ?? []).find(node => node.type === "breditor/table-row" && node.properties?.["breditor/row-id"] === row);
  const cell = (line?.children ?? []).find(node => node.type === "breditor/table-cell" && node.properties?.["breditor/column-id"] === column);
  return cell ? collectText(cell) : null;
}

/**
 * The current text a resolved native review anchor covers: a text range's UTF-16 slice (one block),
 * a node's whole text or a single-cell grid's cell text; null for a document anchor, a multi-cell
 * grid (its merged closure is the core's to compute) or an unresolved anchor.
 */
export function anchorText(document, resolution) {
  if (resolution?.kind !== "resolved" || resolution.target?.kind !== "selection") return null;
  const selection = resolution.target.selection;
  if (selection.kind === "node") return blockText(document, selection.block);
  if (selection.kind === "grid") {
    const same = ["table", "row", "column"].every(key => selection.anchor?.[key] === selection.focus?.[key]);
    return same ? cellText(document, selection.anchor) : null;
  }
  if (selection.kind !== "text" || selection.anchor.block !== selection.focus.block) return null;
  const [from, to] = [Number(selection.anchor.offset), Number(selection.focus.offset)].sort((a, b) => a - b);
  return blockText(document, selection.anchor.block)?.slice(from, to) ?? null;
}

/** Attach each anchor's current covered text to the native `anchorRead` answers. */
export function withAnchorText(document, read) {
  return read.map(entry => ({ ...entry, text: anchorText(document, entry.resolution) }));
}

/**
 * Each thread's single anchor read (`anchorRead` plus covered text, keyed by thread identity) that
 * differs from `expected` (keyed the same way). An expectation is one of:
 * - `{ block, from, to, quote, text }`: a resolved text range in one block at exact UTF-16 offsets;
 * - `{ block, quote, text }`: a resolved node;
 * - `{ grid: { anchor, focus }, quote, text }`: a resolved grid with exact cell coordinates;
 * - `{ orphaned: reason, quote }`: an orphaned anchor that still reads its original quote and covers
 *   no current text (the product retains it and never attaches it elsewhere);
 * - absent: a document-wide anchor.
 */
export function anchorMismatches(anchors, expected) {
  const sameCell = (left, right) => ["table", "row", "column"].every(key => left?.[key] === right?.[key]);
  const matches = (entry, want) => {
    const resolution = entry?.resolution;
    const target = resolution?.target;
    const selection = target?.selection;
    if (!want) return resolution?.kind === "resolved" && target?.kind === "document" && entry.quote?.kind === "document" && entry.text === null;
    if (entry.quote?.kind !== "quoted" || entry.quote.plainText !== want.quote) return false;
    if (want.orphaned !== undefined) return resolution?.kind === "orphaned" && resolution.reason === want.orphaned && entry.text === null;
    if (resolution?.kind !== "resolved" || target?.kind !== "selection" || entry.text !== want.text) return false;
    if (want.grid) return selection.kind === "grid" && sameCell(selection.anchor, want.grid.anchor) && sameCell(selection.focus, want.grid.focus);
    if (want.from === undefined) return selection.kind === "node" && selection.block === want.block;
    return selection.kind === "text" && selection.anchor.block === want.block && selection.focus.block === want.block &&
      Number(selection.anchor.offset) === want.from && Number(selection.focus.offset) === want.to;
  };
  return Object.entries(anchors).flatMap(([thread, read]) =>
    read.length === 1 && matches(read[0], expected[thread]) ? [] : [{ thread, read, expected: expected[thread] ?? "document" }]);
}

/**
 * Recovery objectives from the run's marks.
 * - RPO: wall time between the consistent backup cut and the loss. Acknowledged server writes in
 *   that window are lost unless a client still holds them; the counts say which happened.
 * - RTO: wall time from the loss to verified serving of the restored state.
 */
export function recoveryObjectives(marks, { lostServerWrites, recoveredClientGroups, unrecoveredClientGroups }) {
  for (const name of ["backupCut", "loss", "restoredServing", "verifiedServing"]) {
    if (!Number.isFinite(marks[name])) throw Error(`Missing timeline mark ${name}`);
  }
  if (!(marks.backupCut <= marks.loss && marks.loss <= marks.restoredServing && marks.restoredServing <= marks.verifiedServing)) {
    throw Error("Timeline marks are out of order");
  }
  return {
    rpo: {
      windowMilliseconds: marks.loss - marks.backupCut,
      lostServerWrites,
      recoveredClientGroups,
      unrecoveredClientGroups,
      statement: unrecoveredClientGroups === 0
        ? "Every acknowledged client group after the backup cut was redelivered by its client; only server-side writes in the window were lost."
        : "Some acknowledged client groups after the backup cut were not redelivered.",
    },
    rto: {
      restoreToServingMilliseconds: marks.restoredServing - marks.loss,
      lossToVerifiedMilliseconds: marks.verifiedServing - marks.loss,
    },
  };
}

/** The dated qualification record. `checks` rows are `{ name, passed, ... }`; all must pass. */
export function buildRecord({ date, mode, target, source, relay, nativeClient, host, dataSet, checks, timeline, objectives, manifests, notes }) {
  const failed = checks.filter(check => check.passed !== true);
  return {
    format: RECORD_FORMAT, formatVersion: RECORD_VERSION,
    date, mode, target, passed: failed.length === 0,
    source, relay, nativeClient, host, dataSet,
    checks: { total: checks.length, failed: failed.length, rows: checks },
    timings: { phases: timeline.phases },
    objectives,
    manifests,
    notes,
  };
}

/** Human summary lines printed at the end of a run. */
export function summaryLines(record) {
  const lines = [
    `Storage restore rehearsal (${record.mode}) ${record.passed ? "PASSED" : "FAILED"}: ${record.checks.total - record.checks.failed}/${record.checks.total} checks`,
  ];
  if (record.objectives) {
    lines.push(`RPO window ${record.objectives.rpo.windowMilliseconds} ms; lost server writes ${record.objectives.rpo.lostServerWrites}; client groups redelivered ${record.objectives.rpo.recoveredClientGroups}`);
    lines.push(`RTO loss-to-serving ${record.objectives.rto.restoreToServingMilliseconds} ms; loss-to-verified ${record.objectives.rto.lossToVerifiedMilliseconds} ms`);
  }
  for (const check of record.checks.rows.filter(row => row.passed !== true)) lines.push(`FAILED: ${check.name}`);
  return lines;
}
