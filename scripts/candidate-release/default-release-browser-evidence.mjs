/** Retained case evidence for the candidate's default-package and strict-CSP browser checks. */
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {existsSync,readFileSync} from "node:fs";
import {resolve} from "node:path";
import {validateDefaultBrowserReport} from "./default-browser-report.mjs";
import {validatePlaywrightCaseInventory} from "./playwright-case-inventory.mjs";

const format="breditor/default-release-browser";
const marker="scripts/candidate-release/default-release-browser-evidence.mjs";
export const defaultReleaseBrowserChecks=Object.freeze(["browser-matrix","demo-matrix","csp-matrix"]);
export const strictCspProfile="strict-csp";
export const strictCspChecks=Object.freeze(["csp-test-types","csp-runtimes","csp-build","csp-matrix"]);
export const strictCspEngines=Object.freeze(["chromium","firefox","webkit"]);
export const strictCspLogLabel="verify-release-strict-csp";
export const strictCspCompletion=`${strictCspLogLabel}: all ${strictCspChecks.length} strict CSP checks passed.`;
export const defaultEditorProfile="default-editor-smoke";
export const defaultEditorLogLabel="verify-release-default-editor-smoke";
export const defaultEditorBrowserFiles=Object.freeze({
 "browser-matrix":Object.freeze(["clipboard-lifecycle.spec.ts","editor.spec.ts","long-document.spec.ts"]),
 "demo-matrix":Object.freeze(["autosave-observation.spec.ts","react-demo.spec.ts"]),
});
export const defaultEditorChecks=Object.freeze(["package-consumers","demo-production",...Object.keys(defaultEditorBrowserFiles)]);
export const defaultEditorCompletion=`${defaultEditorLogLabel}: all ${defaultEditorChecks.length} default editor checks passed.`;
export const defaultReleaseBrowserPath=id=>`target/default-release-browser-evidence/${id}.json`;
export const usesDefaultReleaseBrowserEvidence=root=>existsSync(resolve(root,marker));

export function defaultReleaseBrowserEvidence(check,discovery,report){
 return {format,formatVersion:1,check,discovery,...(report?{report}:{})};
}

function validateDesktopBrowserReport(discovery,report){
 for(const proof of [discovery,report]){
  const projects=proof.config?.projects?.map(project=>project.name)??[];
  assert.deepEqual([...projects].sort(),strictCspEngines,"The browser matrix must include Chromium, Firefox and WebKit");
 }
 return validatePlaywrightCaseInventory(discovery,report,discovery.config.projects.map(project=>project.name));
}

export function validateStrictCspBrowserReport(discovery,report){
 const {count,projects}=validateDesktopBrowserReport(discovery,report);
 return {count,projects};
}

export function validateDefaultEditorBrowserReport(check,discovery,report){
 const files=defaultEditorBrowserFiles[check];
 assert.ok(files,`Unknown default editor smoke check: ${check}`);
 const {count,projects,cases}=validateDesktopBrowserReport(discovery,report);
 const fileProjects=new Set(cases.map(([file,,project])=>`${file}:${project}`));
 assert.deepEqual([...fileProjects].sort(),files.flatMap(file=>projects.map(project=>`${file}:${project}`)).sort(),
  `The default editor ${check} must run exactly its selected fixtures in every browser`);
 return {count,projects};
}

export function strictCspMatrixLine(count,projects){
 return `${strictCspLogLabel}: csp-matrix verified ${count} passing results in ${projects.join(", ")}`;
}

function verifyStandaloneBrowserLog(directory,stage,label,checks,summary,completion){
 const log=readFileSync(resolve(directory,`01-${stage.id}.log`));
 const scope=stage.id===strictCspProfile?"strict CSP":"default editor smoke";
 assert.equal(createHash("sha256").update(log).digest("hex"),stage.log.sha256,`Retained ${scope} log changed`);
 const reported=log.toString("utf8").split(/\r?\n/u).filter(line=>line.startsWith(label+":"));
 const expected=checks.flatMap((id,index)=>[
  `${label}: [${index+1}/${checks.length}] ${id}`,...(summary.has(id)?[summary.get(id)]:[]),
 ]);
 assert.deepEqual(reported,[...expected,completion],
  `The standalone ${scope} log must record all checks in order, matching browser results and successful completion`);
}

export function verifyDefaultReleaseBrowserStage(root,directory,stage){
 const csp=stage.id===strictCspProfile,editor=stage.id===defaultEditorProfile;
 if(!csp&&!editor&&(stage.id!=="default-package-release-matrix"||!usesDefaultReleaseBrowserEvidence(root)))return;
 const selected=csp?["csp-matrix"]:editor?Object.keys(defaultEditorBrowserFiles):defaultReleaseBrowserChecks;
 const editorSummary=new Map();
 for(const check of selected){
  const path=defaultReleaseBrowserPath(check),retained=`artifacts/${stage.id}/${path}`;
  const artifact=stage.artifacts.find(row=>row.path===path);
  assert.ok(artifact?.retainedPath===retained,`Missing retained default release ${check} evidence`);
  const bytes=readFileSync(resolve(directory,retained));
  assert.equal(createHash("sha256").update(bytes).digest("hex"),artifact.sha256,`Retained default release ${check} evidence changed`);
  const evidence=JSON.parse(bytes);
  assert.ok(evidence.format===format&&evidence.formatVersion===1&&evidence.check===check&&evidence.discovery&&evidence.report,
   `Invalid retained default release ${check} evidence`);
  if(csp){
   const {count,projects}=validateStrictCspBrowserReport(evidence.discovery,evidence.report);
   verifyStandaloneBrowserLog(directory,stage,strictCspLogLabel,strictCspChecks,
    new Map([[check,strictCspMatrixLine(count,projects)]]),strictCspCompletion);
   return {stage:stage.id,gates:strictCspChecks.length,cspChecks:[...strictCspChecks],
    cspMatrixPassingResults:count,cspMatrixEngines:projects};
  }
  if(editor){
   const {count,projects}=validateDefaultEditorBrowserReport(check,evidence.discovery,evidence.report);
   editorSummary.set(check,`${defaultEditorLogLabel}: ${check} verified ${count} passing results in ${projects.join(", ")}`);
  }else validateDefaultBrowserReport(evidence.discovery,evidence.report);
 }
 if(editor)verifyStandaloneBrowserLog(directory,stage,defaultEditorLogLabel,defaultEditorChecks,editorSummary,defaultEditorCompletion);
}
