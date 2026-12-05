/** Retained case evidence for the candidate's default-package and strict-CSP browser checks. */
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {existsSync,readFileSync} from "node:fs";
import {resolve} from "node:path";
import {validateDefaultBrowserReport} from "./default-browser-report.mjs";

const format="breditor/default-release-browser";
const marker="scripts/candidate-release/default-release-browser-evidence.mjs";
export const defaultReleaseBrowserChecks=Object.freeze(["browser-matrix","demo-matrix","csp-matrix"]);
export const strictCspProfile="strict-csp";
export const strictCspChecks=Object.freeze(["csp-test-types","csp-runtimes","csp-build","csp-matrix"]);
export const strictCspEngines=Object.freeze(["chromium","firefox","webkit"]);
export const strictCspLogLabel="verify-release-strict-csp";
export const strictCspCompletion=`${strictCspLogLabel}: all ${strictCspChecks.length} strict CSP checks passed.`;
export const defaultReleaseBrowserPath=id=>`target/default-release-browser-evidence/${id}.json`;
export const usesDefaultReleaseBrowserEvidence=root=>existsSync(resolve(root,marker));

export function defaultReleaseBrowserEvidence(check,discovery,report){
 return {format,formatVersion:1,check,discovery,...(report?{report}:{})};
}

export function validateStrictCspBrowserReport(discovery,report){
 for(const proof of [discovery,report]){
  const projects=proof.config?.projects?.map(project=>project.name)??[];
  assert.deepEqual([...projects].sort(),strictCspEngines,"The strict CSP matrix must include Chromium, Firefox and WebKit");
 }
 return validateDefaultBrowserReport(discovery,report);
}

export function strictCspMatrixLine(count,projects){
 return `${strictCspLogLabel}: csp-matrix verified ${count} passing results in ${projects.join(", ")}`;
}

function verifyStrictCspLog(directory,stage,count,projects){
 const log=readFileSync(resolve(directory,`01-${strictCspProfile}.log`));
 assert.equal(createHash("sha256").update(log).digest("hex"),stage.log.sha256,"Retained strict CSP log changed");
 const reported=log.toString("utf8").split(/\r?\n/u).filter(line=>line.startsWith(strictCspLogLabel+":"));
 assert.deepEqual(reported,[
  ...strictCspChecks.map((id,index)=>`${strictCspLogLabel}: [${index+1}/${strictCspChecks.length}] ${id}`),
  strictCspMatrixLine(count,projects),
  strictCspCompletion,
 ],"The standalone strict CSP log must record all checks in order, matching browser results and successful completion");
}

export function verifyDefaultReleaseBrowserStage(root,directory,stage){
 const standalone=stage.id===strictCspProfile;
 if(!standalone&&(stage.id!=="default-package-release-matrix"||!usesDefaultReleaseBrowserEvidence(root)))return;
 for(const check of standalone?["csp-matrix"]:defaultReleaseBrowserChecks){
  const path=defaultReleaseBrowserPath(check),retained=`artifacts/${stage.id}/${path}`;
  const artifact=stage.artifacts.find(row=>row.path===path);
  assert.ok(artifact?.retainedPath===retained,`Missing retained default release ${check} evidence`);
  const bytes=readFileSync(resolve(directory,retained));
  assert.equal(createHash("sha256").update(bytes).digest("hex"),artifact.sha256,`Retained default release ${check} evidence changed`);
  const evidence=JSON.parse(bytes);
  assert.ok(evidence.format===format&&evidence.formatVersion===1&&evidence.check===check&&evidence.discovery&&evidence.report,
   `Invalid retained default release ${check} evidence`);
  if(standalone){
   const {count,projects}=validateStrictCspBrowserReport(evidence.discovery,evidence.report);
   verifyStrictCspLog(directory,stage,count,projects);
   return {stage:stage.id,gates:strictCspChecks.length,cspChecks:[...strictCspChecks],
    cspMatrixPassingResults:count,cspMatrixEngines:projects};
  }
  validateDefaultBrowserReport(evidence.discovery,evidence.report);
 }
}
