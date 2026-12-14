/** Run the same installed generation soak on the repository's locked Chromium build. */
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFileSync,realpathSync,rmSync} from "node:fs";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {installedBrowserEnvironment} from "./check-editor-browser.mjs";
import {fileEvidence,saveEvidence,sourceEvidence} from "./candidate-release/evidence.mjs";

import {installedEditorReceiptPath} from "./candidate-release/installed-editor-browser-report.mjs";
import {
 installedGenerationMemoryReport, installedGenerationPlaywrightReport, readInstalledGenerationMeasurement, verifyGenerationBudgets,
} from "./candidate-release/installed-generation-report.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));

if(process.argv[1]&&realpathSync(process.argv[1])===fileURLToPath(import.meta.url)){
 assert.equal(process.argv.length,2,"Usage: node scripts/record-installed-generation-memory.mjs");
 const source=sourceEvidence(root);
 assert.equal(source.dirty,false,"Generation benchmark requires the clean candidate source");
 const options={cwd:root,stdio:"inherit"};
 execFileSync(process.execPath,["scripts/check-editor-package.mjs"],{...options,env:{...process.env,BREDITOR_EDITOR_ROLLOVER:"1"}});
 const receipt=fileEvidence(root,installedEditorReceiptPath);
 const installed=JSON.parse(readFileSync(resolve(root,installedEditorReceiptPath),"utf8"));
 fileEvidence(installed.consumer,"dist/shared-generation-rollover.html");
 const {browsers}=JSON.parse(readFileSync(resolve(root,"node_modules/playwright-core/browsers.json"),"utf8"));
 const browserVersion=browsers.find(browser=>browser.name==="chromium").browserVersion;
 const reportPath=resolve(root,installedGenerationPlaywrightReport);
 rmSync(reportPath,{force:true});
 execFileSync(process.execPath,["node_modules/@playwright/test/cli.js","test","-c","experiments/editor-browser-rollover/playwright.config.mjs"],{
  ...options,env:installedBrowserEnvironment(installed,{...process.env,BREDITOR_EDITOR_ROLLOVER_MEMORY:"1",BREDITOR_EDITOR_ROLLOVER_CHROMIUM:"1"}),
 });
 const measurement=readInstalledGenerationMeasurement(JSON.parse(readFileSync(reportPath,"utf8")),{source,receipt:installed,receiptSha256:receipt.sha256,browserVersion});
 assert.deepEqual(fileEvidence(root,installedEditorReceiptPath),receipt,"Installed SDK receipt changed during the generation soak");
 assert.deepEqual(sourceEvidence(root),source,"Candidate source changed during the generation soak");
 saveEvidence(resolve(root,installedGenerationMemoryReport),measurement);
 verifyGenerationBudgets(measurement,{requireHosted:process.env.GITHUB_ACTIONS==="true"});
}
