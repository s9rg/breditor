/** Bind the installed generation measurements to the browser run and SDK archives. */
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {installedEditorReceiptPath} from "./installed-editor-browser-report.mjs";
import {performanceReference} from "./performance-reference.mjs";

export const installedGenerationStage = "installed-generation-memory";
export const installedGenerationPlaywrightReport = "target/editor-browser-generation-memory-report.json";
export const installedGenerationMemoryReport = "target/installed-generation-memory.json";

const hash = /^[a-f0-9]{64}$/u;
const isCounter = value => Number.isSafeInteger(value) && value >= 0;
const isPositiveCounter = value => isCounter(value) && value > 0;
const mib=1024*1024;

export function verifyGenerationBudgets(measurement,options){
 const reference=performanceReference(measurement,options);
 if(!reference)return;
 const {samples}=measurement;
 const peakRenderer=Math.max(...samples.map(({rss})=>rss.rendererRssBytes));
 assert.ok(peakRenderer<=1024*mib,`Generation soak renderer RSS ${peakRenderer} bytes exceeds the V1 budget of 1,024 MiB`);
 for(const {stage,wasmLinearBytes} of samples.filter(({stage})=>stage.endsWith("closed"))){
  assert.ok(wasmLinearBytes<=256*mib,`Generation soak Wasm at ${stage} ${wasmLinearBytes} bytes exceeds the V1 budget of 256 MiB`);
 }
 const {elapsedMs}=samples.at(-1);
 if(reference==="hosted")assert.ok(elapsedMs<=480_000,`Generation soak elapsed ${elapsedMs} ms exceeds the V1 budget of 480 s`);
}

function verifySamples(samples) {
 const expected = [
  ["start", 0, 0],
  ...Array.from({length: 4}, (_, index) =>
   ["active", "sealed", "reopened"].map(stage => [stage, index + 1, (index + 1) * 40])).flat(),
  ...["before-offline-reopen", "closed", "offline-recovered", "final-closed"].map(stage => [stage, 0, 160]),
 ];
 assert.deepEqual(samples.map(({stage, wave, completed}) => [stage, wave, completed]), expected,
  "Generation soak is missing measured lifecycle boundaries");
 let previousElapsed = 0;
 for (const {stage, elapsedMs, wasmLinearBytes, heap, dom, rss, peers} of samples) {
  assert.ok(isCounter(elapsedMs) && elapsedMs >= previousElapsed, `Invalid elapsed time at ${stage}`);
  previousElapsed = elapsedMs;
  assert.ok(isPositiveCounter(wasmLinearBytes) && wasmLinearBytes % 65_536 === 0, `Invalid Wasm memory at ${stage}`);
  const {usedSize, totalSize, embedderHeapUsedSize, backingStorageSize} = heap;
  assert.ok(isPositiveCounter(usedSize) && isPositiveCounter(totalSize) && totalSize >= usedSize &&
   [embedderHeapUsedSize, backingStorageSize].every(isCounter), `Invalid heap measurement at ${stage}`);
  assert.ok([dom.documents, dom.nodes, dom.jsEventListeners].every(isCounter), `Invalid DOM counters at ${stage}`);
  const {browserRssBytes, rendererRssBytes, summedRssBytes, sampledProcesses} = rss;
  assert.ok([browserRssBytes, rendererRssBytes, summedRssBytes].every(isPositiveCounter) &&
   summedRssBytes >= browserRssBytes + rendererRssBytes && isPositiveCounter(sampledProcesses) &&
   sampledProcesses >= 2, `Invalid browser process measurements at ${stage}`);
  assert.equal(peers.length, stage.endsWith("closed") ? 0 : 2, `Invalid open writer count at ${stage}`);
  for (const {capacity: {checkpointBytes: {used, limit}}} of peers) {
   assert.ok(isPositiveCounter(used) && isPositiveCounter(limit) && used <= limit, `Invalid journal bytes at ${stage}`);
  }
 }
}

export function readInstalledGenerationMeasurement(report, {source, receipt, receiptSha256, browserVersion}) {
 const {expected, skipped, unexpected, flaky} = report.stats;
 assert.deepEqual([expected, skipped, unexpected, flaky], [1, 0, 0, 0], "Expected one successful generation soak");
 const tests = report.suites.flatMap(suite => suite.specs.flatMap(spec => spec.tests));
 assert.deepEqual(tests.map(test => test.projectName), ["chromium"]);
 const [attempt] = tests[0].results;
 assert.deepEqual(tests[0].results.map(({status, retry}) => [status, retry]), [["passed", 0]]);
 const attachments = attempt.attachments.filter(attachment => attachment.name === "shared-generation-memory");
 assert.equal(attachments.length, 1, "Missing generation soak measurement");
 assert.equal(attachments[0].contentType, "application/json");
 const measurement = JSON.parse(Buffer.from(attachments[0].body, "base64"));
 assert.equal(measurement.format, "breditor/installed-generation-memory");
 assert.equal(measurement.formatVersion, 1);
 assert.deepEqual(measurement.source, source, "Generation soak source differs from the candidate");
 assert.match(receiptSha256, hash);
 assert.equal(measurement.installedReceiptSha256, receiptSha256, "Generation soak used a different installed SDK receipt");
 assert.match(measurement.browser, /^\d+(?:\.\d+)+$/u);
 if (browserVersion !== undefined) {
  assert.equal(measurement.browser, browserVersion, "Generation soak used a different Chromium build");
 }
 const {cpu, logicalCpus, memoryBytes, osRelease, osVersion} = measurement.host;
 assert.ok([cpu, osRelease, osVersion, measurement.platform, measurement.arch].every(value =>
  typeof value === "string" && value.trim()), "Missing benchmark host identity");
 assert.ok([logicalCpus, memoryBytes].every(isPositiveCounter));
 const archives = receipt.archiveEvidence.map(({name, filename, sha256}) => ({name, filename, sha256}));
 assert.ok(archives.some(({name}) => name === "@breditor/collaboration") &&
  archives.every(({sha256}) => hash.test(sha256)), "Missing verified SDK archive digests");
 assert.deepEqual(measurement.archives, archives, "Generation soak used different SDK archives");
 assert.match(receipt.collaborationBoundary.sharedWasmSha256, hash);
 assert.equal(measurement.sharedWasmSha256, receipt.collaborationBoundary.sharedWasmSha256,
  "Generation soak loaded different shared Wasm bytes");
 const {passed, rounds, seals, exactReopens, offlineEditPreserved, waveTimes} = measurement.result;
 assert.deepEqual([passed, rounds, seals, exactReopens, offlineEditPreserved], [true, 160, 10, 10, true]);
 assert.ok(waveTimes.length === 4 && waveTimes.every(isPositiveCounter), "Missing generation wave timings");
 verifySamples(measurement.samples);
 return measurement;
}

function readRetained(directory, stage, path) {
 const retainedPath = `artifacts/${stage.id}/${path}`;
 const artifact = stage.artifacts.find(item => item.path === path);
 assert.equal(artifact?.retainedPath, retainedPath, `Missing retained generation evidence for ${path}`);
 const bytes = readFileSync(resolve(directory, retainedPath));
 const sha256 = createHash("sha256").update(bytes).digest("hex");
 assert.equal(sha256, artifact.sha256, `Retained generation evidence changed for ${path}`);
 return {sha256, value: JSON.parse(bytes)};
}

export function verifyInstalledGenerationStage(directory, stage, source, options) {
 const {sha256: receiptSha256, value: receipt} = readRetained(directory, stage, installedEditorReceiptPath);
 const {value: report} = readRetained(directory, stage, installedGenerationPlaywrightReport);
 const {value: summary} = readRetained(directory, stage, installedGenerationMemoryReport);
 const measurement = readInstalledGenerationMeasurement(report, {source, receipt, receiptSha256});
 assert.deepEqual(summary, measurement, "Generation summary differs from the retained Playwright measurement");
 verifyGenerationBudgets(measurement,options);
}
