/**
 * Candidate stage: shared input-rule upgrade and rollback between the pinned original hosted f715175
 * reader and the pinned hosted d7349e41 writer (scripts/probe-pinned-shared-input-rules.mjs).
 * Uses only SHA-verified local or cached archives and never downloads; fetch them first with
 * `node scripts/pinned-hosted-archives.mjs`. Writes target/pinned-input-rule-historical-readers.json.
 */
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdirSync,writeFileSync} from "node:fs";
import {dirname,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {resolvePinnedArchive} from "./pinned-hosted-archives.mjs";
import {pinnedHostedArchive,pinnedInputRuleReader,pinnedInputRuleWriter,sha256} from "./pinned-hosted-sdk.mjs";

const repository=resolve(dirname(fileURLToPath(import.meta.url)),"..");
const pinnedHistoricalReadersReport="target/pinned-input-rule-historical-readers.json";

const args=process.argv.slice(2);
if(args.length){
 console.error("Usage: node scripts/check-pinned-historical-readers.mjs");
 process.exit(2);
}
const [reader,writer]=[await resolvePinnedArchive(pinnedHostedArchive(pinnedInputRuleReader)),await resolvePinnedArchive(pinnedHostedArchive(pinnedInputRuleWriter))];
const output=execFileSync(process.execPath,["scripts/probe-pinned-shared-input-rules.mjs",reader.path,writer.path],
 {cwd:repository,encoding:"utf8",maxBuffer:64*1024*1024,timeout:600000,stdio:["ignore","pipe","inherit"]});
const probe=JSON.parse(output);
assert.equal(probe.format,"breditor/pinned-shared-input-rule-reader");
assert.equal(probe.artifacts.pinned.zipSha256,pinnedInputRuleReader.zipSha256);
assert.equal(probe.artifacts.pinned.wasmSha256,pinnedInputRuleReader.wasmSha256);
assert.equal(probe.artifacts.current.zipSha256,pinnedInputRuleWriter.zipSha256);
assert.equal(probe.artifacts.current.wasmSha256,pinnedInputRuleWriter.wasmSha256);
assert.equal(probe.artifacts.current.commit,pinnedInputRuleWriter.commit);
const report={format:"breditor/pinned-input-rule-historical-readers",formatVersion:1,
 archives:[reader,writer].map(({filename,zipSha256,source})=>({filename,zipSha256,source})),
 probeSha256:sha256(output),probe};
const path=resolve(repository,pinnedHistoricalReadersReport);
mkdirSync(dirname(path),{recursive:true});
writeFileSync(path,JSON.stringify(report,null,2)+"\n");
console.log(`Pinned f715175 reader and d7349e41 writer passed upgrade, rollback and mixed-room checks; wrote ${pinnedHistoricalReadersReport}`);
