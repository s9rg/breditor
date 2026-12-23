/**
 * Candidate stage: historical readers between the pinned original hosted f715175 reader and the pinned
 * hosted d7349e41 writer.
 *
 * 1. Shared input-rule upgrade and rollback (scripts/probe-pinned-shared-input-rules.mjs), written to
 *    target/pinned-input-rule-historical-readers.json.
 * 2. Ordinary shared V3 journals in all three modes of scripts/probe-pinned-shared-sdk-compatibility.mjs
 *    (mixed-runtime reopen and frame exchange, explicit profile re-seeding, offline writer handoff). Each
 *    probe is deterministic (its clock is fixed), so its output must equal the retained record
 *    docs/archive/qualification/2026-12-23-pinned-shared-ordinary-journal-readers.json byte-for-byte.
 *    Written to target/pinned-shared-journal-historical-readers.json.
 *
 * Uses only SHA-verified local or cached archives and never downloads; fetch them first with
 * `node scripts/pinned-hosted-archives.mjs`.
 *
 * `--write-record` rewrites the retained ordinary-journal record from a fresh run instead of comparing.
 */
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdirSync,readFileSync,writeFileSync} from "node:fs";
import {dirname,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {resolvePinnedArchive} from "./pinned-hosted-archives.mjs";
import {pinnedHostedArchive,pinnedInputRuleReader,pinnedInputRuleWriter,sha256} from "./pinned-hosted-sdk.mjs";
import {ordinaryJournalModes,probeOrdinaryJournals} from "./probe-pinned-shared-sdk-compatibility.mjs";

const repository=resolve(dirname(fileURLToPath(import.meta.url)),"..");
const pinnedHistoricalReadersReport="target/pinned-input-rule-historical-readers.json";
export const ordinaryJournalReport="target/pinned-shared-journal-historical-readers.json";
export const ordinaryJournalRecord="docs/archive/qualification/2026-12-23-pinned-shared-ordinary-journal-readers.json";
const formats={"default":"breditor/pinned-shared-sdk-compatibility","--profile-reseed":"breditor/pinned-shared-profile-reseed",
 "--offline-v3-handoff":"breditor/pinned-shared-v3-offline-handoff"};

const args=process.argv.slice(2);
const writeRecord=args.length===1&&args[0]==="--write-record";
if(args.length&&!writeRecord){
 console.error("Usage: node scripts/check-pinned-historical-readers.mjs [--write-record]");
 process.exit(2);
}
const [reader,writer]=[await resolvePinnedArchive(pinnedHostedArchive(pinnedInputRuleReader)),await resolvePinnedArchive(pinnedHostedArchive(pinnedInputRuleWriter))];
const archives=[reader,writer].map(({filename,zipSha256,source})=>({filename,zipSha256,source}));
const save=(relative,value)=>{
 const path=resolve(repository,relative);
 mkdirSync(dirname(path),{recursive:true});
 writeFileSync(path,JSON.stringify(value,null,2)+"\n");
};
const checkArtifacts=({older,current})=>{
 assert.equal(older.zipSha256,pinnedInputRuleReader.zipSha256);
 assert.equal(older.wasmSha256,pinnedInputRuleReader.wasmSha256);
 assert.equal(older.commit,pinnedInputRuleReader.commit);
 assert.equal(current.zipSha256,pinnedInputRuleWriter.zipSha256);
 assert.equal(current.wasmSha256,pinnedInputRuleWriter.wasmSha256);
 assert.equal(current.commit,pinnedInputRuleWriter.commit);
 assert.notEqual(older.wasmSha256,current.wasmSha256,"The two sides must be different runtimes");
};

// 1. Ordinary shared V3 journals, compared with the retained record.
const probes={};
for(const mode of ordinaryJournalModes){
 const report=await probeOrdinaryJournals(reader.path,writer.path,mode);
 assert.equal(report.format,formats[mode]);
 checkArtifacts(report.artifacts);
 const text=JSON.stringify(report,null,2);
 probes[mode]={sha256:sha256(text),report};
}
if(writeRecord){
 save(ordinaryJournalRecord,{format:"breditor/pinned-shared-ordinary-journal-readers",formatVersion:1,recordedAt:new Date().toISOString().slice(0,10),
  scope:"Ordinary shared V3 journals between two retained original hosted SDK archives: the f715175 reader and the d7349e41 writer, which ship different Wasm. Each probe fixes its clock, so a rerun from the same archive bytes must reproduce each report exactly; check-pinned-historical-readers.mjs compares every rerun with this record. The 2026-12-05 records used the e7957392 archive, which was not retained.",
  archives:archives.map(({filename,zipSha256})=>({filename,zipSha256})),
  wasm:{older:pinnedInputRuleReader.wasmSha256,current:pinnedInputRuleWriter.wasmSha256},
  probes:Object.fromEntries(Object.entries(probes).map(([mode,{sha256:digest,report}])=>[mode,{reportSha256:digest,report}]))});
 console.log(`Wrote ${ordinaryJournalRecord}`);
}
const retained=JSON.parse(readFileSync(resolve(repository,ordinaryJournalRecord),"utf8"));
assert.equal(retained.format,"breditor/pinned-shared-ordinary-journal-readers");
assert.deepEqual(retained.archives,archives.map(({filename,zipSha256})=>({filename,zipSha256})));
assert.deepEqual(Object.keys(retained.probes),[...ordinaryJournalModes]);
for(const mode of ordinaryJournalModes){
 const kept=retained.probes[mode];
 assert.equal(sha256(JSON.stringify(kept.report,null,2)),kept.reportSha256,`The retained ${mode} report does not match its own digest`);
 assert.equal(probes[mode].sha256,kept.reportSha256,`The ${mode} probe no longer reproduces the retained record`);
}
save(ordinaryJournalReport,{format:"breditor/pinned-shared-journal-historical-readers",formatVersion:1,archives,
 retainedRecord:{path:ordinaryJournalRecord,sha256:sha256(readFileSync(resolve(repository,ordinaryJournalRecord)))},
 probes:Object.fromEntries(Object.entries(probes).map(([mode,{sha256:digest}])=>[mode,{reportSha256:digest,matchesRetained:true}]))});
console.log(`Ordinary shared V3 journals reproduced the retained record in all ${ordinaryJournalModes.length} modes; wrote ${ordinaryJournalReport}`);

// 2. Shared input rules.
const output=execFileSync(process.execPath,["scripts/probe-pinned-shared-input-rules.mjs",reader.path,writer.path],
 {cwd:repository,encoding:"utf8",maxBuffer:64*1024*1024,timeout:600000,stdio:["ignore","pipe","inherit"]});
const probe=JSON.parse(output);
assert.equal(probe.format,"breditor/pinned-shared-input-rule-reader");
checkArtifacts({older:probe.artifacts.pinned,current:{...probe.artifacts.current,commit:probe.artifacts.current.commit}});
save(pinnedHistoricalReadersReport,{format:"breditor/pinned-input-rule-historical-readers",formatVersion:1,
 archives,probeSha256:sha256(output),probe});
console.log(`Pinned f715175 reader and d7349e41 writer passed upgrade, rollback and mixed-room checks; wrote ${pinnedHistoricalReadersReport}`);
