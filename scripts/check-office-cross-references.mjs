/**
 * Live LibreOffice Writer and Microsoft Word (macOS) check of the `targets-v1` cross-reference fields and the
 * numbered captions Breditor writes to DOCX and ODT (`document-utilities`, docs/RICH_LANGUAGE_V6.md).
 *
 * The fixture (scripts/fixtures/office-cross-reference-fixture.mjs) holds heading, bookmark, footnote, endnote,
 * table-caption and image-caption targets with text, number, page and above/below displays. This script exports
 * it with the built interchange package into a new scratch folder as `BreditorFixtureXref.docx` and `.odt`, lets
 * each application open the file and update every field, and compares the updated field results and caption
 * numbers with Breditor's values. Only those generated files are opened. Nothing is saved: Writer runs headless
 * with a scratch profile and loads the file read-only; Word closes the document without saving and is quit only
 * when this script launched it (macOS asks the owner once to allow automation of Word). The scratch folder is
 * deleted afterwards.
 *
 * Usage (after `npm run build --workspace @breditor/interchange`):
 *   node scripts/check-office-cross-references.mjs [writer|word|all] [--record <file.json>]
 * Writer reads both DOCX and ODT; Word reads DOCX (its ODT import is recorded too, for information only).
 */
import {execFile, execFileSync, spawn} from "node:child_process";
import {createHash} from "node:crypto";
import {once} from "node:events";
import {mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {createServer} from "node:net";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";
import {promisify} from "node:util";
import {crc32, deflateSync} from "node:zlib";
import {exportDocx} from "../packages/breditor-interchange/dist/docx.js";
import {exportOdt} from "../packages/breditor-interchange/dist/odt.js";
import {sofficePath} from "./convert-document.mjs";
import {captions, compareParagraphs, fixtureDocument, probes} from "./fixtures/office-cross-reference-fixture.mjs";

const run = promisify(execFile);
const args = process.argv.slice(2), recordAt = args.indexOf("--record");
const recordPath = recordAt >= 0 ? args.splice(recordAt, 2)[1] : undefined;
const which = args[0] ?? "all";
if (args.length > 1 || !["writer", "word", "all"].includes(which) || (recordAt >= 0 && !recordPath)) {
  console.error("Usage: node scripts/check-office-cross-references.mjs [writer|word|all] [--record <file.json>]");
  process.exit(2);
}
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

/** A small opaque PNG so both images are real embedded pictures. */
function png(width, height) {
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0); out.write(type, 4, "latin1"); Buffer.from(data).copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.alloc(height * (1 + 3 * width), 0x80))), chunk("IEND", Buffer.alloc(0))]);
}

const scratch = mkdtempSync(join(tmpdir(), "breditor-office-xref-"));
const picture = png(16, 8), source = fixtureDocument();
const files = {};
for (const [format, exporter] of [["docx", exportDocx], ["odt", exportOdt]]) {
  const out = exporter(source, {image: () => picture});
  if (!out.ok) throw new Error(`${format} export failed: ${out.error}`);
  const path = join(scratch, `BreditorFixtureXref.${format}`);
  writeFileSync(path, out.value);
  files[format] = {path, file: `BreditorFixtureXref.${format}`, bytes: out.value.length, sha256: sha256(out.value), losses: out.losses};
}

async function writer(format) {
  const office = sofficePath(), reservation = createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const {port} = reservation.address();
  await promisify(reservation.close.bind(reservation))();
  const endpoint = `socket,host=127.0.0.1,port=${port};urp;StarOffice.ComponentContext`;
  const app = spawn(office, ["--headless", "--nologo", "--nodefault", "--norestore",
    `-env:UserInstallation=${pathToFileURL(join(scratch, `profile-${format}`)).href}`, `--accept=${endpoint}`], {stdio: "ignore"});
  const stopped = new Promise(resolve => app.once("close", resolve));
  const failed = new Promise((_, reject) => app.once("error", reject));
  const unoJar = process.env.BREDITOR_LIBREOFFICE_UNO_JAR ?? (process.platform === "darwin"
    ? "/Applications/LibreOffice.app/Contents/Resources/java/libreoffice.jar" : "/usr/share/java/libreoffice.jar");
  const probe = fileURLToPath(new URL("./fixtures/LibreOfficeCrossReferenceProbe.java", import.meta.url));
  try {
    const {stdout} = await Promise.race([run(process.env.BREDITOR_JAVA ?? "java", ["-Djava.awt.headless=true", "-cp", unoJar,
      probe, `uno:${endpoint}`, files[format].path], {timeout: 60_000}), failed]);
    const lines = stdout.split("\n").filter(Boolean).map(line => line.split("\t"));
    const fields = Number(lines.find(([kind]) => kind === "fields")?.[1]);
    const of = kind => lines.filter(([prefix]) => prefix === kind).map(([, ...rest]) => rest.join(" "));
    return {fields, cached: compareParagraphs(of("cached")), updated: compareParagraphs(of("updated"))};
  } finally {
    const deadline = setTimeout(() => app.kill("SIGKILL"), 5_000);
    app.kill();
    await stopped;
    clearTimeout(deadline);
  }
}

const osascript = (script, seconds = 90) => execFileSync("osascript", ["-e", script], {encoding: "utf8", timeout: seconds * 1000}).trim();
const wordRunning = () => osascript(`tell application "System Events" to return (exists process "Microsoft Word")`) === "true";

/** Open the file in Word, read the body paragraphs, update every main-story field twice, read them again. */
function word(format) {
  const {path, file} = files[format];
  const separator = "(ASCII character 31)";
  const inDocument = body => osascript(`set AppleScript's text item delimiters to ${separator}\ntell application "Microsoft Word"\nset d to document "${file}"\n${body}\nend tell`);
  const paragraphs = () => inDocument(`set out to {}\nrepeat with i from 1 to (count of paragraphs of d)\nset end of out to (content of text object of paragraph i of d)\nend repeat\nreturn out as text`).split("\u001f");
  // An `open` sent while Word is still starting is dropped, so Word is launched and asked first.
  osascript(`tell application "Microsoft Word" to launch`, 120);
  for (let waited = 0; ; waited++) {
    try { osascript(`tell application "Microsoft Word" to return count of documents`, 30); break; }
    catch (error) { if (waited >= 60) throw error; execFileSync("sleep", ["1"]); }
  }
  osascript(`tell application "Microsoft Word" to open POSIX file "${path}"`, 240);
  try {
    // Wait until the document has its content (Word can take a minute to lay out a new file).
    for (let waited = 0; ; waited++) {
      let count = 0;
      try { count = Number(inDocument("return count of paragraphs of d")); } catch { /* not open yet */ }
      if (count > 1) break;
      if (waited >= 180) throw new Error(`Word did not load ${file}`);
      execFileSync("sleep", ["1"]);
    }
    execFileSync("sleep", ["2"]);
    const fields = Number(inDocument("return count of fields of d"));
    const codes = inDocument(`set out to {}\nrepeat with i from 1 to (count of fields of d)\nset end of out to (content of field code of field i of d)\nend repeat\nreturn out as text`).split("\u001f").map(code => code.trim());
    const cached = compareParagraphs(paragraphs());
    inDocument(`repeat 2 times\nrepeat with i from 1 to (count of fields of d)\nupdate field (field i of d)\nend repeat\nend repeat`);
    return {fields, codes, cached, updated: compareParagraphs(paragraphs())};
  } finally {
    try { osascript(`tell application "Microsoft Word" to close document "${file}" saving no`); }
    catch (error) { console.error(`could not close ${file}: ${error.message}`); }
  }
}

const version = command => { try { return command(); } catch { return null; } };
const record = {
  format: "breditor/office-cross-reference-check", formatVersion: 1,
  source: "scripts/check-office-cross-references.mjs", fixture: "scripts/fixtures/office-cross-reference-fixture.mjs",
  capturedAt: new Date().toISOString().slice(0, 10),
  os: `macOS ${version(() => execFileSync("sw_vers", ["-productVersion"], {encoding: "utf8"}).trim())}`,
  files: Object.fromEntries(Object.entries(files).map(([format, {file, bytes, sha256: hash, losses}]) => [format, {file, bytes, sha256: hash, losses}])),
  expected: {probes: probes.map(({label, target, display, expected}) => ({probe: label, target, display, expected})), captions},
  applications: {},
};
try {
  if (which !== "word") {
    const office = sofficePath();
    record.applications.writer = {application: "libreoffice-writer",
      version: version(() => execFileSync(office, ["--version"], {encoding: "utf8", timeout: 20_000}).trim()), results: {}};
    for (const format of ["docx", "odt"]) record.applications.writer.results[format] = await writer(format);
  }
  if (which !== "writer") {
    const launched = !wordRunning();
    record.applications.word = {application: "microsoft-word", platform: "macos",
      version: version(() => execFileSync("mdls", ["-raw", "-name", "kMDItemVersion", "/Applications/Microsoft Word.app"], {encoding: "utf8"}).trim()), results: {}};
    try {
      record.applications.word.results.docx = word("docx");
      // Information only: Word's own ODF import, not a Breditor DOCX/ODT contract.
      try { record.applications.word.results.odtInformational = word("odt"); }
      catch (error) { record.applications.word.results.odtInformational = {error: error.message}; }
    } finally {
      if (launched && osascript(`tell application "Microsoft Word" to return count of documents`) === "0") osascript(`tell application "Microsoft Word" to quit`);
    }
  }
} finally {
  rmSync(scratch, {recursive: true, force: true});
}
const contractual = [...Object.entries(record.applications.writer?.results ?? {}), ...(record.applications.word ? [["docx", record.applications.word.results.docx]] : [])];
record.passed = contractual.length > 0 && contractual.every(([, result]) => result?.updated?.passed === true);
// Every mismatch is a probe with a recorded open issue (heading number references, an owner decision).
record.passedExceptOpenIssues = contractual.length > 0 && contractual.every(([, result]) => result?.updated?.passedExceptOpenIssues === true);
if (recordPath) writeFileSync(recordPath, `${JSON.stringify(record, null, 2)}\n`);
console.log(JSON.stringify(record, null, 2));
if (!record.passedExceptOpenIssues) process.exitCode = 1;
