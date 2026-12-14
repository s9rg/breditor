/** Exercise one live heading REF in LibreOffice Writer and re-import its saved file. */
import assert from "node:assert/strict";
import {execFile, execFileSync, spawn} from "node:child_process";
import {createHash} from "node:crypto";
import {once} from "node:events";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {createServer} from "node:net";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";
import {promisify} from "node:util";
import {exportDocx} from "../packages/breditor-interchange/dist/docx.js";
import {importDocx} from "../packages/breditor-interchange/dist/docx_import.js";
import {exportOdt} from "../packages/breditor-interchange/dist/odt.js";
import {sofficePath} from "./convert-document.mjs";

const run = promisify(execFile);
const format = process.argv[2] ?? "docx";
const scope = process.argv[3] ?? "body";
assert.ok(process.argv.length <= 4 && (format === "docx" || format === "odt") && (scope === "body" || scope === "note"),
  "Usage: node scripts/check-libreoffice-heading-references.mjs [docx|odt] [body|note]");
const original = "Rate plan", edited = "Rite plan";
const runText = (text, formats = []) => ({kind: "text", text, formats});
const block = (type, id, children, properties = {}) => ({kind: "element", type: `breditor/${type}`,
  entityId: null, properties: {"breditor/block-id": id, ...properties}, children});
const heading = block("heading", "heading", [runText(original)], {"breditor/level": 1});
const noteMark = {type: "breditor/note-reference", properties: {"breditor/note-id": "target-note", "breditor/note-kind": 1}};
const targets = scope === "body" ? [heading] : [
  block("paragraph", "call", [runText("Target note"), runText(".", [noteMark])]),
  block("notes", "breditor-notes", [block("note", "note-body", [heading], noteMark.properties)]),
];
const root = {kind: "element", type: "breditor/document", entityId: null, properties: {"breditor/document-id": "field-probe"}, children: [
  block("paragraph", "field", [runText("Heading: "), runText("Old cache", [{type: "breditor/cross-reference", properties: {
    "breditor/xref-target": "heading:heading", "breditor/xref-display": 1, "breditor/xref-cached": "Old cache",
  }}])]),
  ...targets,
]};
const emitted = (format === "odt" ? exportOdt : exportDocx)(JSON.stringify(root));
assert.ok(emitted.ok, `${format} export failed: ${emitted.error}`);
const reference = format === "odt" ? /text:ref-name="(_BreditorXref[0-9]+)"/u : / REF (_BreditorXref[0-9]+) \\h /u;
const name = reference.exec(new TextDecoder().decode(emitted.value))?.[1];
assert.ok(name, "Expected a heading field with a generated bookmark");
const scratch = mkdtempSync(join(tmpdir(), "breditor-heading-ref-"));
const input = join(scratch, `${basename(scratch)}.${format}`), output = join(scratch, `${basename(scratch)}-saved.${format}`);
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

async function writerProbe() {
  const office = sofficePath(), portReservation = createServer();
  portReservation.listen(0, "127.0.0.1");
  await once(portReservation, "listening");
  const {port} = portReservation.address();
  await promisify(portReservation.close.bind(portReservation))();
  const endpoint = `socket,host=127.0.0.1,port=${port};urp;StarOffice.ComponentContext`;
  const app = spawn(office, ["--headless", "--nologo", "--nodefault", "--norestore",
    `-env:UserInstallation=${pathToFileURL(join(scratch, "profile")).href}`, `--accept=${endpoint}`], {stdio: "ignore"});
  const stopped = new Promise(resolve => app.once("close", resolve));
  const started = new Promise((_, reject) => app.once("error", reject));
  const unoJar = process.env.BREDITOR_LIBREOFFICE_UNO_JAR ?? (process.platform === "darwin"
    ? "/Applications/LibreOffice.app/Contents/Resources/java/libreoffice.jar" : "/usr/share/java/libreoffice.jar");
  const fixture = fileURLToPath(new URL("./fixtures/LibreOfficeHeadingReferenceProbe.java", import.meta.url));
  try {
    const {stdout} = await Promise.race([run(process.env.BREDITOR_JAVA ?? "java", ["-Djava.awt.headless=true", "-cp", unoJar,
      fixture, `uno:${endpoint}`, input, output, name, original, format === "odt" ? "writer8" : "MS Word 2007 XML"], {timeout: 45_000}), started]);
    const [cached, updated, reopened, reopenedHeading] = stdout.trim().split("\n");
    const version = execFileSync(office, ["--version"], {encoding: "utf8", timeout: 10_000}).trim();
    return {cached, updated, reopened, reopenedHeading, version};
  } finally {
    const deadline = setTimeout(() => app.kill("SIGKILL"), 5_000);
    app.kill();
    await stopped;
    clearTimeout(deadline);
  }
}

try {
  writeFileSync(input, emitted.value);
  const observed = await writerProbe();
  assert.deepEqual([observed.cached, observed.updated, observed.reopened, observed.reopenedHeading], [original, edited, edited, edited]);
  const saved = readFileSync(output);
  if (format === "docx") {
    const imported = await importDocx({
      supportsClipboardInterchange: () => true,
      supportsCrossReferences: () => true,
      supportsBookmarks: () => true,
      supportsNotes: () => scope === "note",
      admitClipboardRoot: (kind, structuredJson) => ({format: "breditor/rich-clipboard-transfer", formatVersion: 1, kind, structuredJson, plainText: ""}),
    }, saved);
    assert.ok(imported.ok, `DOCX re-import failed: ${imported.error}`);
    const [paragraph, bodyHeading, notes] = JSON.parse(imported.value.structuredJson).children;
    const heading = scope === "body" ? bodyHeading : notes?.children[0]?.children[0];
    assert.equal(heading?.type, "breditor/heading");
    const marks = paragraph.children.flatMap(run => run.formats).filter(mark => mark.type === "breditor/cross-reference");
    assert.deepEqual(marks.map(mark => mark.properties), [{"breditor/xref-target": `heading:${heading.properties["breditor/block-id"]}`,
      "breditor/xref-display": 1, "breditor/xref-cached": edited}]);
  }
  console.log(JSON.stringify({application: "libreoffice-writer", format, scope, ...observed, emittedSha256: sha256(emitted.value),
    savedSha256: sha256(saved), ...(format === "docx" ? {savedReferenceReimported: true} : {})}, null, 2));
} finally {
  rmSync(scratch, {recursive: true, force: true});
}
