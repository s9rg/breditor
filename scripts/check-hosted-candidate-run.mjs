/**
 * Confirm saved hosted candidate runs: authenticated coverage (optionally complete) and the strict
 * Content Security Policy evidence from the default matrix or the standalone CSP profile.
 *
 *   node scripts/check-hosted-candidate-run.mjs [--require-complete] [--require-csp] <owner/repo> <run-id | artifacts.json>...
 *
 * A run ID is saved first: the GitHub API records of its latest attempt and of each candidate
 * artifact, the artifact ZIP and its extraction go to target/hosted-candidate-runs/<run-id>/
 * together with an artifacts.json list (which must not exist yet). An artifacts.json operand
 * re-checks a run saved earlier, or any list in the check-hosted-candidate-coverage format.
 * Every archive is authenticated by check-hosted-candidate-coverage (ZIP digest against the
 * artifact API, successful attempt of the candidate workflow, stage evidence against the plan),
 * so run this from a clean checkout of the candidate commit. It never writes outside target/.
 */
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {existsSync,mkdirSync,readdirSync,readFileSync,realpathSync,writeFileSync} from "node:fs";
import {dirname,join,relative,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {repository as candidateRoot} from "./candidate-release/plan.mjs";
import {githubRepositoryName,verifiedGitHubArchive} from "./candidate-release/github-artifact.mjs";
import {defaultReleaseBrowserPath,strictCspChecks as cspChecks,strictCspEngines as cspEngines} from "./candidate-release/default-release-browser-evidence.mjs";
import {validateDefaultBrowserReport} from "./candidate-release/default-browser-report.mjs";
import {verifyHostedCandidateCoverage} from "./check-hosted-candidate-coverage.mjs";

export const cspStage="default-package-release-matrix";
export {cspChecks,cspEngines};

/** The CSP checks ran in order inside a verify-release run that reported every gate passed. */
export function strictCspFromLog(text){
 const headers=[...text.matchAll(/^verify-release: \[(\d+)\/(\d+)\] ([a-z0-9-]+)$/gmu)]
  .map(([,index,total,id])=>({index:Number(index),total:Number(total),id}));
 assert.ok(headers.length>0,"The default release matrix log has no verify-release steps");
 const total=headers[0].total;
 assert.ok(headers.every((header,position)=>header.total===total&&header.index===position+1),
  "The verify-release steps in the log are incomplete or out of order");
 assert.equal(headers.length,total,"The verify-release log stops before its last gate");
 const ids=headers.map(header=>header.id),positions=cspChecks.map(id=>ids.indexOf(id));
 assert.ok(positions.every(position=>position>=0),`The log is missing strict CSP steps: ${cspChecks.filter((_,i)=>positions[i]<0).join(", ")}`);
 assert.ok(positions.every((position,i)=>i===0||position>positions[i-1]),"The strict CSP steps ran out of order");
 assert.ok(!/^verify-release: FAILED /mu.test(text),"verify-release reported a failed gate");
 assert.match(text,new RegExp(`^verify-release: all ${total} gates passed for default packages`,"mu"),
  "verify-release did not report that every gate passed");
 return {gates:total,cspChecks:[...cspChecks]};
}

/**
 * Check the strict CSP stage of each authenticated receipt that ran the default release matrix.
 * Call only after verifyHostedCandidateCoverage: it has matched these extracted files to the ZIP.
 */
export function strictCspEvidence(manifests){
 const runs=[];
 for(const manifest of manifests){
  const receipt=JSON.parse(readFileSync(manifest,"utf8"));
  const index=receipt.stages.findIndex(stage=>stage.id===cspStage);
  if(index<0)continue;
  const directory=dirname(manifest);
  const fromLog=strictCspFromLog(readFileSync(join(directory,`${String(index+1).padStart(2,"0")}-${cspStage}.log`),"utf8"));
  const evidence=JSON.parse(readFileSync(join(directory,"artifacts",cspStage,defaultReleaseBrowserPath("csp-matrix")),"utf8"));
  const {count,projects}=validateDefaultBrowserReport(evidence.discovery,evidence.report);
  assert.deepEqual([...projects].sort(),[...cspEngines],`The strict CSP matrix did not pass in every engine (${projects.join(", ")})`);
  runs.push({manifest:relative(candidateRoot,manifest),...fromLog,cspMatrixPassingResults:count,cspMatrixEngines:projects});
 }
 return runs;
}

export function parseArguments(args){
 const flags=args.filter(arg=>arg.startsWith("--"));
 assert.ok(new Set(flags).size===flags.length&&flags.every((flag,index)=>flag===args[index]
  &&["--require-complete","--require-csp"].includes(flag)),"Unknown, repeated or misplaced option");
 const [repository,...operands]=args.slice(flags.length);
 assert.match(repository??"",githubRepositoryName,"Specify the expected GitHub repository as owner/name");
 assert.ok(operands.length>0,"Supply at least one run ID or saved artifacts.json");
 assert.ok(operands.every(operand=>/^[1-9][0-9]{0,19}$/u.test(operand)||operand.endsWith(".json")),
  "Each operand must be a run ID or an artifacts.json list");
 return {requireComplete:flags.includes("--require-complete"),requireCsp:flags.includes("--require-csp"),repository,operands};
}

const gh=(args,options={})=>execFileSync("gh",args,{cwd:candidateRoot,maxBuffer:1024*1024*1024,...options});

/** Archive members must be plain relative paths, so extraction stays inside its directory. */
export function safeArchiveMembers(names){
 for(const name of names){
  assert.ok(name&&!name.startsWith("/")&&!/^[a-z]:/iu.test(name)&&!name.includes("\\")&&!name.split("/").includes(".."),
   `Unsafe archive member: ${name}`);
 }
 return names;
}

/**
 * Save one run's API records, candidate ZIPs and extractions; return its artifacts.json path.
 * Each artifact is bound to the attempt that produced it (its name suffix) and to that attempt's
 * jobs record, so a passing matrix job keeps its evidence when a sibling fails or is re-run.
 */
export async function saveHostedRun(repository,runId){
 const directory=resolve(candidateRoot,"target/hosted-candidate-runs",runId);
 assert.ok(!existsSync(directory),`${relative(candidateRoot,directory)} already exists; pass its artifacts.json instead`);
 mkdirSync(directory,{recursive:true});
 const api=path=>JSON.parse(gh(["api",`repos/${repository}/${path}`],{encoding:"utf8"}));
 const save=(name,value)=>writeFileSync(join(directory,name),JSON.stringify(value,null,2)+"\n");
 // A release-candidate tier run holds more than one page of jobs and artifacts.
 const pages=(path,key)=>{
  const rows=[];let total;
  for(let page=1;total===undefined||rows.length<total;page++){
   const listing=api(`${path}?per_page=100&page=${page}`);
   total=listing.total_count;rows.push(...listing[key]);
   assert.ok(listing[key].length||rows.length>=total,`Run ${runId} listing ended before its ${total} ${key}`);
  }
  return {total_count:total,[key]:rows};
 };
 const listing=pages(`actions/runs/${runId}/artifacts`,"artifacts");
 // Prerequisite bundles and their build logs feed shard jobs; they are not qualification results.
 const candidates=listing.artifacts.map(artifact=>({artifact,attempt:/^candidate-(?!browser-failures-|prerequisite).*-([1-9][0-9]*)$/u.exec(artifact.name)?.[1]}))
  .filter(({attempt})=>attempt!==undefined);
 assert.ok(candidates.length>0,`Run ${runId} has no candidate artifact`);
 const inputs=[],attempts=new Set();
 for(const {artifact:{id},attempt} of candidates){
  if(!attempts.has(attempt)){
   attempts.add(attempt);
   save(`run-attempt-${attempt}.json`,api(`actions/runs/${runId}/attempts/${attempt}`));
   save(`run-attempt-${attempt}-jobs.json`,pages(`actions/runs/${runId}/attempts/${attempt}/jobs`,"jobs"));
  }
  const metadata=api(`actions/artifacts/${id}`),archive=join(directory,`artifact-${id}.zip`);
  save(`artifact-${id}.json`,metadata);
  writeFileSync(archive,gh(["api",`repos/${repository}/actions/artifacts/${id}/zip`]));
  // Check size and digest against the API record and the member list before extracting.
  await verifiedGitHubArchive(archive,metadata);
  safeArchiveMembers(execFileSync("unzip",["-Z1",archive],{encoding:"utf8",maxBuffer:1024*1024}).split("\n").filter(Boolean));
  const extracted=join(directory,`extracted-${id}`);
  execFileSync("unzip",["-q",archive,"-d",extracted]);
  const runs=readdirSync(extracted).filter(name=>/^run-[a-z0-9]+$/iu.test(name)&&existsSync(join(extracted,name,"result.json")));
  assert.equal(runs.length,1,`Artifact ${id} must hold exactly one run-*/result.json`);
  inputs.push({artifactMetadata:`artifact-${id}.json`,runMetadata:`run-attempt-${attempt}.json`,
   jobsMetadata:`run-attempt-${attempt}-jobs.json`,archive:`artifact-${id}.zip`,manifest:`extracted-${id}/${runs[0]}/result.json`});
 }
 const list=join(directory,"artifacts.json");
 writeFileSync(list,JSON.stringify(inputs,null,2)+"\n");
 return list;
}

/** Inputs of one artifacts.json list, resolved beside it (the check-hosted-candidate-coverage format). */
export function readArtifactList(path){
 const file=resolve(path),directory=dirname(file);
 const inputs=JSON.parse(readFileSync(file,"utf8"));
 assert.ok(Array.isArray(inputs)&&inputs.length,`${path} lists no hosted candidate archives`);
 return inputs.map(item=>{
  const fields=["artifactMetadata","runMetadata","archive","manifest",...(item?.jobsMetadata===undefined?[]:["jobsMetadata"])];
  return Object.fromEntries(fields.map(field=>{
   assert.ok(typeof item?.[field]==="string"&&item[field],`${path} is missing ${field}`);
   return [field,resolve(directory,item[field])];
  }));
 });
}

async function main(){
 const args=process.argv.slice(2);
 if(args.length===1&&args[0]==="--help"){
  console.log("Usage: node scripts/check-hosted-candidate-run.mjs [--require-complete] [--require-csp] <owner/repo> <run-id | artifacts.json>...");
  return;
 }
 try{
  const {requireComplete,requireCsp,repository,operands}=parseArguments(args);
  const lists=[];
  for(const operand of operands)lists.push(operand.endsWith(".json")?operand:await saveHostedRun(repository,operand));
  const inputs=lists.flatMap(readArtifactList);
  const coverage=await verifyHostedCandidateCoverage(candidateRoot,repository,inputs);
  const csp=coverage.evidence.flatMap(({path,strictCsp})=>strictCsp
   ? [{manifest:relative(candidateRoot,path),...strictCsp}]
   : strictCspEvidence([path]));
  console.log(JSON.stringify({format:"breditor/hosted-candidate-check",formatVersion:1,source:coverage.source,
   saved:lists.map(list=>relative(candidateRoot,resolve(list))),
   runs:coverage.evidence.map(({profile,shard,hosted,githubArtifact})=>({profile,shard,event:hosted.event,runId:hosted.runId,
    runAttempt:hosted.runAttempt,artifact:githubArtifact})),
   coverage:{requiredStages:coverage.requiredStages,coveredStages:coverage.coveredStages,complete:coverage.complete,missing:coverage.missing},
   strictCsp:csp},null,2));
  const failures=[];
  if(requireComplete&&!coverage.complete)failures.push(`${coverage.missing.length} of ${coverage.requiredStages} required stages have no passing hosted evidence`);
  if(requireCsp&&!csp.length)failures.push("no authenticated default matrix or strict-csp run includes passing strict CSP evidence");
  for(const failure of failures)console.error(`check-hosted-candidate-run: ${failure}`);
  if(failures.length)process.exitCode=1;
 }catch(error){
  console.error(`check-hosted-candidate-run: ${error.message}`);
  process.exitCode=2;
 }
}

if(process.argv[1]&&realpathSync(process.argv[1])===fileURLToPath(import.meta.url))await main();
