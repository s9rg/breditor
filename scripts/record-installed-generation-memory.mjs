/** Run the same installed generation soak on the repository's locked Chromium build. */
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFileSync,realpathSync,rmSync} from "node:fs";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {installedBrowserEnvironment} from "./check-editor-browser.mjs";
import {fileEvidence,saveEvidence,sourceEvidence} from "./candidate-release/evidence.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
const installedReceipt="target/editor-installed-consumer.json";
export const installedGenerationPlaywrightReport="target/editor-browser-generation-memory-report.json";
export const installedGenerationMemoryReport="target/installed-generation-memory.json";

export function readInstalledGenerationMeasurement(report,{source,receiptSha256,browserVersion}){
 const {expected,skipped,unexpected,flaky}=report.stats;
 assert.deepEqual([expected,skipped,unexpected,flaky],[1,0,0,0],"Expected one successful generation soak");
 const tests=report.suites.flatMap(suite=>suite.specs.flatMap(spec=>spec.tests));
 assert.deepEqual(tests.map(test=>test.projectName),["chromium"]);
 const result=tests[0].results;
 assert.deepEqual(result.map(attempt=>[attempt.status,attempt.retry]),[["passed",0]]);
 const attachments=result[0].attachments.filter(attachment=>attachment.name==="shared-generation-memory");
 assert.equal(attachments.length,1,"Missing generation soak measurement");
 assert.equal(attachments[0].contentType,"application/json");
 const measurement=JSON.parse(Buffer.from(attachments[0].body,"base64"));
 assert.equal(measurement.format,"breditor/installed-generation-memory");
 assert.equal(measurement.formatVersion,1);
 assert.deepEqual(measurement.source,source,"Generation soak source differs from the candidate");
 assert.equal(measurement.installedReceiptSha256,receiptSha256,"Generation soak used a different installed SDK receipt");
 assert.equal(measurement.browser,browserVersion,"Generation soak used a different Chromium build");
 const {cpu,logicalCpus,memoryBytes,osRelease,osVersion}=measurement.host;
 assert.ok([cpu,osRelease,osVersion,measurement.platform,measurement.arch].every(value=>typeof value==="string"&&value.trim()),"Missing benchmark host identity");
 assert.ok([logicalCpus,memoryBytes].every(value=>Number.isSafeInteger(value)&&value>0));
 assert.match(measurement.sharedWasmSha256,/^[a-f0-9]{64}$/u);
 const {passed,rounds,seals,exactReopens,offlineEditPreserved,waveTimes}=measurement.result;
 assert.deepEqual([passed,rounds,seals,exactReopens,offlineEditPreserved],[true,160,10,10,true]);
 assert.equal(waveTimes.length,4);
 assert.deepEqual(measurement.samples.map(sample=>sample.stage),[
  "start",...Array.from({length:4},()=>["active","sealed","reopened"]).flat(),
  "before-offline-reopen","closed","offline-recovered","final-closed",
 ]);
 return measurement;
}

if(process.argv[1]&&realpathSync(process.argv[1])===fileURLToPath(import.meta.url)){
 assert.equal(process.argv.length,2,"Usage: node scripts/record-installed-generation-memory.mjs");
 const source=sourceEvidence(root);
 assert.equal(source.dirty,false,"Generation benchmark requires the clean candidate source");
 const options={cwd:root,stdio:"inherit"};
 execFileSync(process.execPath,["scripts/check-editor-package.mjs"],{...options,env:{...process.env,BREDITOR_EDITOR_ROLLOVER:"1"}});
 const receipt=fileEvidence(root,installedReceipt);
 const installed=JSON.parse(readFileSync(resolve(root,installedReceipt),"utf8"));
 fileEvidence(installed.consumer,"dist/shared-generation-rollover.html");
 const {browsers}=JSON.parse(readFileSync(resolve(root,"node_modules/playwright-core/browsers.json"),"utf8"));
 const browserVersion=browsers.find(browser=>browser.name==="chromium").browserVersion;
 const reportPath=resolve(root,installedGenerationPlaywrightReport);
 rmSync(reportPath,{force:true});
 execFileSync(process.execPath,["node_modules/@playwright/test/cli.js","test","-c","experiments/editor-browser-rollover/playwright.config.mjs"],{
  ...options,env:installedBrowserEnvironment(installed,{...process.env,BREDITOR_EDITOR_ROLLOVER_MEMORY:"1",BREDITOR_EDITOR_ROLLOVER_CHROMIUM:"1"}),
 });
 const measurement=readInstalledGenerationMeasurement(JSON.parse(readFileSync(reportPath,"utf8")),{source,receiptSha256:receipt.sha256,browserVersion});
 assert.deepEqual(fileEvidence(root,installedReceipt),receipt,"Installed SDK receipt changed during the generation soak");
 assert.deepEqual(sourceEvidence(root),source,"Candidate source changed during the generation soak");
 saveEvidence(resolve(root,installedGenerationMemoryReport),measurement);
}
