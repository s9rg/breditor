/** Check DOCX contents in Writer through real UNO index loading and update in a private headless profile. */
import assert from "node:assert/strict";
import {execFile, execFileSync, spawn} from "node:child_process";
import {createHash} from "node:crypto";
import {once} from "node:events";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {createServer} from "node:net";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";
import {promisify} from "node:util";
import {exportDocx} from "../packages/breditor-interchange/dist/docx.js";
import {sofficePath} from "./convert-document.mjs";
import {contentsEntries, contentsExportDocument, renamedContentsEntry} from "./fixtures/contents-export-document.mjs";

const run = promisify(execFile);
const fixture = new URL("./fixtures/LibreOfficeContentsProbe.java", import.meta.url);
const report = new URL("../target/libreoffice-contents.json", import.meta.url);
const java = process.env.BREDITOR_JAVA ?? "java";
const unoJar = process.env.BREDITOR_LIBREOFFICE_UNO_JAR ?? (process.platform === "darwin"
  ? "/Applications/LibreOffice.app/Contents/Resources/java/libreoffice.jar"
  : "/usr/share/java/libreoffice.jar");
const soffice = sofficePath();
const version = execFileSync(soffice, ["--version"], {encoding: "utf8", timeout: 10_000}).trim();

const result = exportDocx(contentsExportDocument());
assert.ok(result.ok, `DOCX export failed: ${result.error}`);

const portReservation = createServer();
portReservation.listen(0, "127.0.0.1");
await once(portReservation, "listening");
const {port} = portReservation.address();
await promisify(portReservation.close.bind(portReservation))();

const scratch = mkdtempSync(join(tmpdir(), "breditor-writer-contents-"));
const path = join(scratch, "contents.docx");
const endpoint = `socket,host=127.0.0.1,port=${port};urp;StarOffice.ComponentContext`;
writeFileSync(path, result.value);
const writer = spawn(soffice, ["--headless", "--nologo", "--nodefault", "--norestore",
  `-env:UserInstallation=${pathToFileURL(join(scratch, "profile")).href}`, `--accept=${endpoint}`], {stdio: "ignore"});
const stopped = new Promise(resolve => writer.once("close", resolve));
const strings = value => value.split("|").map(text => text.replace(/\t\d+$/, "").trim()).filter(Boolean);

try {
  const {stdout} = await Promise.race([
    run(java, ["-Djava.awt.headless=true", "-cp", unoJar, fileURLToPath(fixture), `uno:${endpoint}`, path,
      contentsEntries[1], renamedContentsEntry], {encoding: "utf8", timeout: 90_000}),
    new Promise((_, reject) => writer.once("error", reject)),
  ]);
  const lines = Object.fromEntries(stdout.trim().split("\n").map(line => line.split("=")));
  const record = {
    format: "breditor/libreoffice-contents-check",
    formatVersion: 1,
    producer: {application: "libreoffice-writer", version, platform: process.platform},
    docx: {bytes: result.value.byteLength, sha256: createHash("sha256").update(result.value).digest("hex")},
    tablesOfContents: Number(lines.count),
    indexService: lines.service,
    maxLevel: Number(lines.maxLevel),
    cachedEntries: strings(lines.cached),
    entriesAfterHeadingEdit: strings(lines.beforeUpdate),
    updatedEntries: strings(lines.updated),
    updatedPageNumbers: lines.updated.split("|").map(entry => Number(/\t(\d+)$/.exec(entry)?.[1])),
  };
  assert.equal(record.tablesOfContents, 1);
  assert.equal(record.indexService, "com.sun.star.text.ContentIndex");
  assert.equal(record.maxLevel, 2);
  assert.deepEqual(record.cachedEntries, contentsEntries);
  assert.deepEqual(record.entriesAfterHeadingEdit, contentsEntries);
  assert.deepEqual(record.updatedEntries, [contentsEntries[0], renamedContentsEntry, contentsEntries[2]]);
  assert.deepEqual(record.updatedPageNumbers, [1, 1, 1]);
  const json = JSON.stringify(record, null, 2) + "\n";
  mkdirSync(new URL("../target/", import.meta.url), {recursive: true});
  writeFileSync(report, json);
  process.stdout.write(json);
} finally {
  const timeout = setTimeout(() => writer.kill("SIGKILL"), 5_000);
  writer.kill();
  await stopped;
  clearTimeout(timeout);
  rmSync(scratch, {recursive: true, force: true});
}
