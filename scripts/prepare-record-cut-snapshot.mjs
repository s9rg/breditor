/** Generate the persisted seven-family input for the record-cut snapshot contracts. */
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {PhysicalRoomRecordCutArchive} from "../packages/breditor-collaboration/dist/physical_room_record_cut/archive.js";
import {completeHistoryFixture} from "./fixtures/operation-read/history-session.mjs";
import {completeControlFixtures} from "./fixtures/physical-recovery-control/complete-fixtures.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const [directory] = process.argv.slice(2);
assert.ok(directory && process.argv.length === 3, "Supply an output directory");

const fixtures = await completeControlFixtures(root);
try {
 const fixture = await completeHistoryFixture({
  fixtures, tag:"candidate-record-cut-snapshot", documentSegmented:false, reviewSegmented:false,
 });
 try {
  fixture.endOldJob();
  const options = {wasm:fixtures.native, checkAuthority(){}};
  const {file, selection} = await fixture.owner.captureRecordCut({reads:fixture.reads, checkAuthority:options.checkAuthority});
  const bytes = Buffer.from(await file.arrayBuffer());
  assert.equal(bytes.length, selection.bytes);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), selection.sha256);
  const archive = await PhysicalRoomRecordCutArchive.read(file, selection, options);
  try {
   const {participants, unreconciledParticipants} = archive.metadata();
   assert.equal(participants.length, 7);
   assert.equal(new Set(participants.map(row=>row.family)).size, 7);
   assert.deepEqual(unreconciledParticipants, []);
  } finally {
   archive.dispose();
  }

  await mkdir(directory, {recursive:true});
  await writeFile(join(directory, "cut.archive"), bytes, {mode:0o600});
  await writeFile(join(directory, "selection.json"), JSON.stringify(selection)+"\n", {mode:0o600});
  console.log(JSON.stringify(selection));
 } finally {
  await fixture.close();
 }
} finally {
 await fixtures.close();
}
