import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {auditPath, catalogPath, finalRcManualChecks, finalRcWaivedChecks, main, readCatalogs, repository, summarizeAudit, summarizeUpstreamCatalog, upstreamCatalogPath, validateAudit, validateCatalogCases} from "./check-v1-readiness.mjs";

const load = () => JSON.parse(readFileSync(auditPath, "utf8"));
const loadCatalog = () => JSON.parse(readFileSync(catalogPath, "utf8"));
const catalogDir = join(repository, "docs/v1-catalog-cases");
const loadSupplementalCases = () => (existsSync(catalogDir) ? readdirSync(catalogDir) : [])
  .filter(name => name.endsWith(".json"))
  .flatMap(name => JSON.parse(readFileSync(join(catalogDir, name), "utf8")).cases);

test("the checked-in audit has resolvable sources and evidence and reports the ledger state", () => {
  const audit = load();
  assert.equal(validateAudit(audit), audit);
  const result = summarizeAudit(audit);
  assert.equal(result.ledgerComplete, result.featureGaps.length === 0 && result.openGates.length === 0);
  assert.equal(result.testsExecuted, false);
  assert.equal(result.coverage, "grouped-audit-not-exhaustive");
  assert.equal(Object.values(result.counts).reduce((sum, value) => sum + value, 0), audit.features.length);
  assert.deepEqual(
    result.openGates.map(row => row.id),
    audit.gates.filter(row => row.status === "open").map(row => row.id),
  );
  assert.deepEqual(
    result.featureGaps.map(row => row.id),
    audit.features.filter(row => row.status !== "implemented").map(row => row.id),
  );
});

test("the catalog defines versioned scenarios for the confirmed V1 scope", () => {
  const audit = load();
  const catalog = loadCatalog();
  assert.equal(validateCatalogCases(catalog, audit), catalog);
  const cases = new Map(catalog.cases.map(row => [row.id, row]));
  const untrustedInputCases = [
    "general-html-support", "arbitrary-html-embed", "full-page-html", "generic-inline-span-styles",
    "implicit-remote-image-loads", "image-insertion-by-url", "base64-image-upload", "ckbox-assets",
    "ckfinder-assets", "uploadcare-assets", "image-optimization", "email-layouts", "export-inline-styles",
  ];
  for (const id of untrustedInputCases) {
    assert.ok(cases.get(id)?.untrustedInput, `Missing untrusted-input case for ${id}`);
  }
  for (const id of ["xml-export", "detect-markdown-on-plain-text-paste", "whiteboards", "nested-tables", "measured-pagination"]) {
    assert.ok(cases.has(id), `Missing case for ${id}`);
  }
  const allCases = [...catalog.cases, ...loadSupplementalCases()];
  const result = summarizeAudit(audit);
  assert.equal(result.catalogCasesDefined, allCases.length);
  assert.equal(result.catalogFeatureGroupsWithCases, new Set(allCases.map(row => row.feature)).size);
});

test("the catalog requires stable case IDs across separate files", () => {
  const audit = load();
  const catalog = loadCatalog();
  const firstCase = catalog.cases[0];
  assert.throws(() => summarizeAudit(audit, [catalog, {...catalog, cases: [firstCase]}]),
    /combined catalog cases has duplicate ID/);
  const supplemental = {...catalog, cases: [{...firstCase, id: "new-case-for-audit"}]};
  assert.equal(summarizeAudit(audit, [catalog, supplemental]).catalogCasesDefined, catalog.cases.length + 1);
});

test("catalog loading refuses symlinked files and directories", () => {
  const directory = mkdtempSync(join(tmpdir(), "breditor-catalog-"));
  try {
    const siblingLink = join(directory, "external");
    symlinkSync(repository, siblingLink, "dir");
    assert.throws(() => readCatalogs(siblingLink), /must be a real directory/);
    symlinkSync(catalogPath, join(directory, "external.json"), "file");
    assert.throws(() => readCatalogs(directory), /must be a regular file/);
  } finally {
    rmSync(directory, {recursive: true, force: true});
  }
});

test("catalog definitions reject incomplete cases and unknown references", () => {
  const audit = load();
  for (const [patch, message] of [
    [{version: 0}, /positive case version/],
    [{feature: "unknown-feature"}, /unknown feature group/],
    [{sources: ["unknown-source"]}, /unknown comparison sources/],
    [{expected: []}, /expected observations/],
    [{untrustedInput: ""}, /blank untrusted-input scenario/],
  ]) {
    const catalog = loadCatalog();
    Object.assign(catalog.cases[0], patch);
    assert.throws(() => validateCatalogCases(catalog, audit), message);
  }
});

for (const [name, mutate] of [
  ["wrong format", value => {value.formatVersion = 2;}],
  ["invalid date", value => {value.reviewedAt = "2026-02-30";}],
  ["missing date", value => {delete value.reviewedAt;}],
  ["short baseline", value => {value.baselineCommit = "85b21d1";}],
  ["exhaustive claim", value => {value.coverage = "full-parity";}],
  ["no features", value => {value.features = [];}],
  ["no release gates", value => {value.gates = [];}],
  ["duplicate feature", value => {value.features.push(value.features[0]);}],
  ["unknown status", value => {value.features[0].status = "ready";}],
  ["unknown source", value => {value.features[0].sources = ["uninspected-blog"];}],
  ["duplicate source", value => {value.sources.push(value.sources[0]);}],
  ["HTTP source", value => {value.sources[0].url = "http://example.org";}],
  ["empty acceptance", value => {value.features[0].acceptance = " ";}],
  ["missing evidence", value => {value.features[0].evidence = ["docs/not-a-real-evidence-file.md"];}],
  ["outside evidence", value => {value.features[0].evidence = ["../other-project/README.md"];}],
  ["absolute evidence", value => {value.features[0].evidence = [auditPath];}],
  ["run without commit", value => {value.gates[0].evidence = [{run: 1, workflow: "CI", commit: "", summary: "passed"}];}],
  ["run with short commit", value => {value.gates[0].evidence = [{run: 1, workflow: "CI", commit: "85b21d1", summary: "passed"}];}],
  ["run with invalid ID", value => {value.gates[0].evidence = [{run: "1", workflow: "CI", commit: "a".repeat(40), summary: "passed"}];}],
  ["run without workflow", value => {value.gates[0].evidence = [{run: 1, workflow: " ", commit: "a".repeat(40), summary: "passed"}];}],
  ["run without summary", value => {value.gates[0].evidence = [{run: 1, workflow: "CI", commit: "a".repeat(40), summary: ""}];}],
  ["run with artifact digest", value => {value.gates[0].evidence = [{run: 1, workflow: "CI", commit: "a".repeat(40), summary: "passed", digest: "sha256:0"}];}],
  ["duplicate run", value => {
    const run = {run: 1, workflow: "CI", commit: "a".repeat(40), summary: "passed"};
    value.gates[0].evidence = [run, {...run}];
  }],
  ["duplicate gate", value => {value.gates.push(value.gates[0]);}],
  ["unknown gate state", value => {value.gates[0].status = "skipped";}],
]) {
  test(`invalid ledger rejects ${name} instead of claiming a pass`, () => {
    const audit = load();
    mutate(audit);
    assert.throws(() => validateAudit(audit));
  });
}

test("hosted results are cited as run references without committed artifacts", () => {
  const audit = load();
  const runs = [...audit.features, ...audit.gates].flatMap(row => row.evidence.filter(entry => typeof entry === "object"));
  assert.ok(runs.length > 0);
  for (const run of runs) assert.deepEqual(Object.keys(run), ["run", "workflow", "commit", "summary"]);
  audit.gates[0].evidence = [{run: 46741762618, workflow: "Candidate qualification / default-matrix",
    commit: "775619ca419e53a2f5071beb09756e88970051dc", summary: "Strict CSP stages passed in three engines."}];
  assert.equal(validateAudit(audit), audit);
});

test("docs/qualification is frozen to the historical inputs that scripts still read", () => {
  // New results are recorded as run references in docs/v1-readiness.json, not as committed files.
  // Earlier records live in docs/archive/qualification/.
  assert.deepEqual(readdirSync(join(repository, "docs/qualification")).sort(), [
    "2026-10-18-exclusive-input-rules-sdk.json",
    "2026-10-18-native-input-rules.json",
    "2026-10-21-live-history-staging.json",
    "2026-10-21-physical-room-client-operation.json",
    "2026-12-04-integrated-native-safari.json",
    "2026-12-04-integrated-performance-workloads.json",
    "README.md",
  ]);
});

test("complete feature labels cannot hide an open qualification gate", () => {
  const audit = load();
  for (const row of audit.features) row.status = "implemented";
  audit.gates.find(row => row.id === "final-rc").status = "open";
  const result = summarizeAudit(audit);
  assert.equal(result.featureGaps.length, 0);
  assert.equal(result.ledgerComplete, false);
  assert.ok(result.openGates.length > 0);
});

test("reviewed readiness refuses removed or renamed required release gates", () => {
  const audit = load();
  for (const row of audit.features) row.status = "implemented";
  for (const row of audit.gates) row.status = "passed";
  const remaining = audit.gates.filter(row => row.id !== "public-relay-hardening");
  assert.throws(() => summarizeAudit({...audit, gates: remaining}), /missing required release gate public-relay-hardening$/);
  const renamed = audit.gates.map(row => row.id === "storage-lifecycle" ? {...row, id: "storage-lifecycle-draft"} : row);
  assert.throws(() => summarizeAudit({...audit, gates: renamed}), /missing required release gate storage-lifecycle$/);
});

test("passed gates cannot hide missing feature groups", () => {
  const audit = load();
  for (const row of audit.gates) row.status = "passed";
  audit.features[0].status = "partial";
  assert.equal(summarizeAudit(audit).ledgerComplete, false);
});

test("pre-RC review allows only final approval to remain open", () => {
  const audit = load();
  for (const row of audit.features) row.status = "implemented";
  for (const row of audit.gates) row.status = row.id === "final-rc" ? "open" : "passed";
  const summary = summarizeAudit(audit);
  assert.equal(summary.preRcLedgerComplete, true);
  assert.equal(summary.ledgerComplete, false);
  assert.equal(summary.testsExecuted, false);
  assert.deepEqual(summary.openGates.map(row => row.id), ["final-rc"]);

  const remainingGate = audit.gates.find(row => row.id === "release-ci");
  remainingGate.status = "open";
  assert.equal(summarizeAudit(audit).preRcLedgerComplete, false);
  remainingGate.status = "passed";
  audit.features[0].status = "partial";
  assert.equal(summarizeAudit(audit).preRcLedgerComplete, false);
});

test("final-rc acceptance keeps naming the manual device, OS-input and native Safari checks", () => {
  for (const check of finalRcManualChecks) {
    const audit = load();
    const finalRc = audit.gates.find(row => row.id === "final-rc");
    assert.ok(finalRc.acceptance.includes(check), `checked-in final-rc acceptance names ${check}`);
    finalRc.acceptance = finalRc.acceptance.replaceAll(check, "a device");
    assert.throws(() => validateAudit(audit), new RegExp(`final-rc acceptance must name the manual release check: ${check}$`));
  }
});

test("final-rc acceptance states the owner's waivers (Windows IME 2026-12-23, macOS dictation 2026-12-27)", () => {
  assert.ok(!finalRcManualChecks.includes("Windows IME"), "Windows IME is waived, not a required manual check");
  assert.ok(!finalRcManualChecks.includes("macOS dictation"), "macOS dictation is waived, not a required manual check");
  for (const waiver of finalRcWaivedChecks) {
    const audit = load();
    const finalRc = audit.gates.find(row => row.id === "final-rc");
    assert.ok(finalRc.acceptance.includes(waiver), `checked-in final-rc acceptance states ${waiver}`);
    finalRc.acceptance = finalRc.acceptance.replaceAll(waiver, "the check is required");
    assert.throws(() => validateAudit(audit), new RegExp(`final-rc acceptance must state the owner waiver: ${waiver}$`));
  }
});

test("the pre-RC CLI succeeds when the strict ledger still requires final approval", () => {
  const root = mkdtempSync(join(tmpdir(), "breditor-pre-rc-"));
  try {
    const script = join(root, "scripts/check-v1-readiness.mjs");
    mkdirSync(join(root, "scripts"));
    mkdirSync(join(root, "docs"));
    cpSync(join(repository, "scripts/check-v1-readiness.mjs"), script);
    cpSync(catalogPath, join(root, "docs/v1-catalog-cases.json"));
    cpSync(catalogDir, join(root, "docs/v1-catalog-cases"), {recursive: true});
    cpSync(upstreamCatalogPath, join(root, "docs/v1-catalog-upstream.json"));
    const audit = load();
    for (const row of [...audit.features, ...audit.gates]) row.evidence = ["docs/v1-catalog-cases.json"];
    for (const row of audit.features) row.status = "implemented";
    for (const row of audit.gates) row.status = row.id === "final-rc" ? "open" : "passed";
    const ledger = join(root, "docs/v1-readiness.json");
    const bytes = JSON.stringify(audit);
    writeFileSync(ledger, bytes);

    for (const [flag, status] of [["--require-pre-rc", 0], ["--require-ready", 1]]) {
      const result = spawnSync(process.execPath, [script, "--json", flag], {cwd: root, encoding: "utf8"});
      assert.equal(result.status, status, result.stderr);
      const report = JSON.parse(result.stdout);
      assert.equal(report.preRcLedgerComplete, true);
      assert.equal(report.ledgerComplete, false);
      assert.deepEqual(report.openGates.map(row => row.id), ["final-rc"]);
    }
    assert.equal(readFileSync(ledger, "utf8"), bytes);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});

test("even a fully reviewed ledger explicitly does not execute behavioral tests", () => {
  const audit = load();
  for (const row of audit.features) row.status = "implemented";
  for (const row of audit.gates) row.status = "passed";
  const result = summarizeAudit(audit);
  assert.equal(result.ledgerComplete, true);
  assert.equal(result.testsExecuted, false);
});

test("CLI is cwd-independent, read-only and machine readable; the readiness gate follows the ledger", () => {
  const script = join(repository, "scripts/check-v1-readiness.mjs");
  const before = readFileSync(auditPath, "utf8");
  const report = spawnSync(process.execPath, [script, "--json"], {cwd: "/tmp", encoding: "utf8"});
  assert.equal(report.status, 0, report.stderr);
  const summary = JSON.parse(report.stdout);
  const complete = summary.featureGaps.length === 0 && summary.openGates.length === 0;
  assert.equal(summary.ledgerComplete, complete);
  assert.equal(summary.catalogCasesDefined, loadCatalog().cases.length + loadSupplementalCases().length);
  const gate = spawnSync(process.execPath, [script, "--json", "--require-ready"], {cwd: "/tmp", encoding: "utf8"});
  assert.equal(gate.status, complete ? 0 : 1, gate.stderr);
  assert.equal(JSON.parse(gate.stdout).testsExecuted, false);
  const preRc = spawnSync(process.execPath, [script, "--json", "--require-pre-rc"], {cwd: "/tmp", encoding: "utf8"});
  // Passes while at most final approval is open; the refusal itself is tested above on edited ledgers.
  const preRcReady = summary.featureGaps.length === 0 && summary.openGates.every(row => row.id === "final-rc");
  assert.equal(preRc.status, preRcReady ? 0 : 1, preRc.stderr);
  const preRcSummary = JSON.parse(preRc.stdout);
  assert.equal(preRcSummary.preRcLedgerComplete, preRcReady);
  assert.equal(preRcSummary.testsExecuted, false);
  assert.equal(readFileSync(auditPath, "utf8"), before);
});

test("pinned upstream entries reference the combined catalog", () => {
  const index = JSON.parse(readFileSync(upstreamCatalogPath, "utf8"));
  const cases = [...loadCatalog().cases, ...loadSupplementalCases()];
  const summary = summarizeUpstreamCatalog(index, cases);
  assert.deepEqual(summary.map(row => [row.id, row.entries, row.unmapped.length]), [
    ["tiptap", 93, 0],
    ["ckeditor5", 160, 0],
  ]);
  const [tiptap, ckeditor] = index.catalogs;
  assert.throws(() => summarizeUpstreamCatalog({...index, catalogs: [tiptap]}, cases),
    /include both comparison catalogs/);
  const differentSource = {...tiptap, source: tiptap.source.replace("ueberdosis/tiptap-docs", "other/repo")};
  assert.throws(() => summarizeUpstreamCatalog({...index, catalogs: [differentSource, ckeditor]}, cases),
    /pinned upstream commit/);
  const entry = tiptap.entries[0];
  const [caseId, version] = entry.cases[0].split("@");
  entry.cases = [];
  assert.deepEqual(summarizeUpstreamCatalog(index, cases)[0].unmapped, [entry.id]);
  entry.cases = [`${caseId}@${Number(version) + 1}`];
  assert.throws(() => summarizeUpstreamCatalog(index, cases), /unknown case versions/);
  entry.cases = [];
  index.catalogs[0].entries.push(entry);
  assert.throws(() => summarizeUpstreamCatalog(index, cases), /duplicate upstream entry/);
});

test("help and invalid options do not run a gate or hide errors", () => {
  const reports = [], errors = [];
  assert.equal(main(["--help"], value => reports.push(value), value => errors.push(value)), 0);
  assert.match(reports[0], /Does not run tests/);
  for (const args of [["--skip"], ["--help", "--require-ready"], ["--json", "--json"], ["--require-ready", "--require-pre-rc"]]) {
    assert.equal(main(args, value => reports.push(value), value => errors.push(value)), 2);
  }
  assert.equal(errors.length, 4);
});

test("workspace scripts expose both reporting and fail-closed qualification guards", () => {
  const {scripts} = JSON.parse(readFileSync(join(repository, "package.json"), "utf8"));
  assert.equal(scripts["audit:v1"], "node scripts/check-v1-readiness.mjs");
  assert.equal(scripts["check:v1"], "node scripts/check-v1-readiness.mjs --require-ready");
  assert.ok(scripts["test:scripts"].includes("scripts/*.test.mjs"));
});
