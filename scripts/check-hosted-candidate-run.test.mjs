import assert from "node:assert/strict";
import {execFileSync,spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdirSync,mkdtempSync,readFileSync,rmSync,utimesSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename,dirname,join} from "node:path";
import {test} from "node:test";
import {cspChecks,parseArguments,readArtifactList,safeArchiveMembers,strictCspFromLog} from "./check-hosted-candidate-run.mjs";
import {defaultReleaseBrowserPath} from "./candidate-release/default-release-browser-evidence.mjs";
import {candidateReleasePlan,repository} from "./candidate-release/plan.mjs";
import {verifyHostedCandidateCoverage} from "./check-hosted-candidate-coverage.mjs";
import {runCandidateChecks} from "./verify-candidate.mjs";
import {releaseChecks,runReleaseChecks} from "./verify-release.mjs";

// Shape of a real hosted default-package-release-matrix log (run 46741762618: 26 gates).
const gates=["gate-tests",...Array.from({length:17},(_,i)=>`gate-${i+2}`),...cspChecks,"framework-examples-build","browser-matrix","demo-matrix","csp-tail"];
const log=(ids=gates,{total=ids.length,passed=true,extra=""}={})=>[
 ...ids.flatMap((id,i)=>[`verify-release: [${i+1}/${total}] ${id}`,"> some output",""]),
 extra,
 passed?`verify-release: all ${total} gates passed for default packages; opt-in nested lists, physical input and nested budget acceptance are not qualified; nothing published.`:"",
].join("\n");

test("a complete verify-release log with the four strict CSP steps in order passes",()=>{
 assert.deepEqual(strictCspFromLog(log()),{gates:26,cspChecks:[...cspChecks]});
});

test("missing, reordered, failed or truncated CSP evidence is refused",()=>{
 assert.throws(()=>strictCspFromLog(log(gates.filter(id=>id!=="csp-build"))),/missing strict CSP steps: csp-build/);
 const swapped=[...gates],a=swapped.indexOf("csp-runtimes"),b=swapped.indexOf("csp-build");
 [swapped[a],swapped[b]]=[swapped[b],swapped[a]];
 assert.throws(()=>strictCspFromLog(log(swapped)),/out of order/);
 assert.throws(()=>strictCspFromLog(log(gates,{extra:"verify-release: FAILED csp-matrix; later gates were not run."})),/failed gate/);
 assert.throws(()=>strictCspFromLog(log(gates.slice(0,20),{total:26,passed:false})),/stops before its last gate/);
 assert.throws(()=>strictCspFromLog(log(gates,{passed:false})),/did not report that every gate passed/);
 assert.throws(()=>strictCspFromLog("no verify-release output"),/no verify-release steps/);
});

test("options come first, then the repository and run IDs or saved lists",()=>{
 assert.deepEqual(parseArguments(["--require-csp","s9rg/breditor","123"]),
  {requireComplete:false,requireCsp:true,repository:"s9rg/breditor",operands:["123"]});
 assert.deepEqual(parseArguments(["--require-complete","--require-csp","s9rg/breditor","1","saved/artifacts.json"]),
  {requireComplete:true,requireCsp:true,repository:"s9rg/breditor",operands:["1","saved/artifacts.json"]});
 assert.throws(()=>parseArguments(["s9rg/breditor","123","--require-csp"]),/misplaced/);
 assert.throws(()=>parseArguments(["--require-csp","--require-csp","s9rg/breditor","1"]),/repeated/);
 assert.throws(()=>parseArguments(["--strict","s9rg/breditor","1"]),/Unknown/);
 assert.throws(()=>parseArguments(["123"]),/owner\/name/);
 assert.throws(()=>parseArguments(["s9rg/breditor"]),/at least one/);
 assert.throws(()=>parseArguments(["s9rg/breditor","extracted/dir"]),/run ID or an artifacts.json/);
});

test("a saved artifacts.json resolves every input beside the list and rejects missing fields",()=>{
 const root=mkdtempSync(join(tmpdir(),"breditor-hosted-check-"));
 try{
  const list=join(root,"artifacts.json");
  writeFileSync(list,JSON.stringify([{artifactMetadata:"artifact-1.json",runMetadata:"run-attempt.json",archive:"artifact-1.zip",
   manifest:"extracted-1/run-abc/result.json"}]));
  assert.deepEqual(readArtifactList(list),[{artifactMetadata:join(root,"artifact-1.json"),runMetadata:join(root,"run-attempt.json"),
   archive:join(root,"artifact-1.zip"),manifest:join(root,"extracted-1/run-abc/result.json")}]);
  writeFileSync(list,JSON.stringify([{artifactMetadata:"a.json",runMetadata:"r.json",archive:"a.zip"}]));
  assert.throws(()=>readArtifactList(list),/missing manifest/);
  writeFileSync(list,"[]");
  assert.throws(()=>readArtifactList(list),/lists no hosted candidate archives/);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test("archive members must stay inside the extraction directory",()=>{
 assert.deepEqual(safeArchiveMembers(["runner-context.tsv","run-abc/result.json"]),["runner-context.tsv","run-abc/result.json"]);
 for(const name of ["/etc/passwd","../escape","run-abc/../../x","C:/x","a\\b"])assert.throws(()=>safeArchiveMembers([name]),/Unsafe archive member/);
});

test("a saved list may bind each archive to its attempt's jobs record",()=>{
 const root=mkdtempSync(join(tmpdir(),"breditor-hosted-check-"));
 try{
  const list=join(root,"artifacts.json");
  writeFileSync(list,JSON.stringify([{artifactMetadata:"a.json",runMetadata:"run-attempt-1.json",jobsMetadata:"run-attempt-1-jobs.json",
   archive:"a.zip",manifest:"x/run-a/result.json"}]));
  assert.equal(readArtifactList(list)[0].jobsMetadata,join(root,"run-attempt-1-jobs.json"));
 }finally{rmSync(root,{recursive:true,force:true});}
});

test("the standalone CSP preview reuses the ordered release checks without changing the full stage",()=>{
 const preview=(script,...args)=>{
  const result=spawnSync(process.execPath,[join(repository,"scripts",script),...args,"--dry-run"],
   {cwd:tmpdir(),encoding:"utf8"});
  assert.equal(result.status,0,result.stderr);
  return JSON.parse(result.stdout);
 };
 const {checks,executed,scope}=preview("verify-release.mjs","--strict-csp");
 assert.equal(executed,false);
 assert.equal(scope,"strict-csp");
 const fullRelease=preview("verify-release.mjs");
 assert.deepEqual(checks,fullRelease.checks.filter(check=>cspChecks.includes(check.id)));
 assert.deepEqual(checks.map(check=>check.id),cspChecks);
 const candidate=preview("verify-candidate.mjs","--strict-csp");
 assert.equal(candidate.executed,false);
 assert.equal(candidate.v1Ready,false);
 assert.deepEqual(candidate.checks.map(check=>check.id),["strict-csp"]);
 assert.deepEqual(candidate.checks[0].args,["scripts/verify-release.mjs","--strict-csp","--candidate-evidence"]);
 const full=candidateReleasePlan({profile:"full"});
 assert.equal(full.checks.some(check=>check.id==="strict-csp"),false);
 assert.deepEqual(full.checks.find(check=>check.id==="default-package-release-matrix").args,
  ["scripts/verify-release.mjs","--candidate-evidence"]);
});

test("the hosted CSP archive authenticates the standalone proof and rejects false browser or log claims",async t=>{
 const root=mkdtempSync(join(tmpdir(),"breditor-hosted-strict-csp-"));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 const profile="strict-csp",repoName="s9rg/breditor",workflowPath=".github/workflows/candidate-qualification.yml";
 const workflow=JSON.parse(readFileSync(join(repository,workflowPath),"utf8"));
 const nodeVersion=workflow.jobs.qualify.steps.find(step=>step.id==="node").with["node-version"];
 const git=(...args)=>execFileSync("git",args,{cwd:root,stdio:"ignore"});
 git("init","-q");
 mkdirSync(dirname(join(root,workflowPath)),{recursive:true});
 writeFileSync(join(root,workflowPath),JSON.stringify(workflow));
 writeFileSync(join(root,".gitignore"),"target/\n");
 git("add",".gitignore",workflowPath);
 git("-c","user.name=Candidate Fixture","-c","user.email=fixture@example.test","commit","-qm","Candidate source");

 const projects=["chromium","firefox","webkit"];
 const browserReport=listed=>({
  config:{projects:projects.map(name=>({name}))},errors:[],
  stats:{expected:projects.length,skipped:0,unexpected:0,flaky:0},
  suites:[{file:"strict-csp.spec.ts",specs:[{id:"editing",tests:projects.map(name=>({
   projectId:name,projectName:name,expectedStatus:"passed",status:"expected",
   results:listed?[]:[{status:"passed"}],
  }))}]}],
 });
 const plan=candidateReleasePlan({profile,environment:{}});
 const checks=releaseChecks({}).filter(check=>cspChecks.includes(check.id));
 const run=await runCandidateChecks(plan,{root,report:()=>{},execute:async(check,{logPath})=>{
  assert.equal(check.id,profile);
  const lines=[];
  const status=runReleaseChecks(checks,(_command,args,{env})=>{
   if(env.PLAYWRIGHT_JSON_OUTPUT_FILE&&args.includes("playwright.csp.config.ts")){
    writeFileSync(env.PLAYWRIGHT_JSON_OUTPUT_FILE,JSON.stringify(browserReport(args.includes("--list"))));
   }
   return {status:0};
  },line=>lines.push(line),{evidenceRoot:root,strictCsp:true});
  writeFileSync(logPath,lines.join("\n")+"\n");
  const report=join(root,defaultReleaseBrowserPath("csp-matrix")),now=Date.now()/1000;
  utimesSync(report,now+2,now+2);
  return {status:status===0?"passed":"failed",exitCode:status,signal:null};
 }});
 assert.equal(run.exitCode,0,run.result.error);
 const receipt=run.result;
 receipt.environment={platform:"linux",arch:"x64",node:"v"+nodeVersion};
 receipt.hostedRun={runId:"123",runAttempt:"2"};
 const runDirectory=dirname(run.manifest),artifactDirectory=dirname(runDirectory);
 const logPath=join(runDirectory,"01-strict-csp.log");
 const reportPath=join(runDirectory,receipt.stages[0].artifacts[0].retainedPath);
 const validLog=readFileSync(logPath,"utf8"),validReport=JSON.parse(readFileSync(reportPath,"utf8"));
 const contextPath=join(artifactDirectory,"runner-context.tsv");
 const context={format:"1",repository:repoName,workflow:repoName+"/"+workflowPath+"@refs/heads/main",
  event:"workflow_dispatch",revision:receipt.source.commit,profile,shard:"none",...receipt.hostedRun,
  os:"Linux",arch:"X64",checkout:"success",node:"success",rust:"success",npm:"success",cargo:"success",
  browsers:"success",candidate:"success"};
 const writeContext=(browsers="success")=>writeFileSync(contextPath,
  Object.entries({...context,browsers}).map(([key,value])=>key+"\t"+value+"\n").join(""));
 const githubRepo={id:42,full_name:repoName};
 const archive=join(root,"target","candidate.zip");
 const artifactMetadata=join(root,"target","artifact.json"),runMetadata=join(root,"target","attempt.json");
 const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
 writeFileSync(runMetadata,JSON.stringify({id:123,run_attempt:2,repository:githubRepo,head_repository:githubRepo,
  head_sha:receipt.source.commit,path:workflowPath,event:"workflow_dispatch",status:"completed",conclusion:"success"}));
 function rearchive({report=validReport,log=validLog}={}){
  const results=JSON.stringify(report);
  writeFileSync(logPath,log);
  writeFileSync(reportPath,results);
  Object.assign(receipt.stages[0].log,{bytes:Buffer.byteLength(log),sha256:hash(log)});
  Object.assign(receipt.stages[0].artifacts[0],{bytes:Buffer.byteLength(results),sha256:hash(results)});
  writeFileSync(run.manifest,JSON.stringify(receipt));
  rmSync(archive,{force:true});
  execFileSync("zip",["-qr",archive,"runner-context.tsv",basename(runDirectory)],{cwd:artifactDirectory});
  const bytes=readFileSync(archive);
  writeFileSync(artifactMetadata,JSON.stringify({id:456,expired:false,
   url:"https://api.github.com/repos/"+repoName+"/actions/artifacts/456",
   name:"candidate-"+receipt.source.commit+"-"+profile+"-2",size_in_bytes:bytes.length,digest:"sha256:"+hash(bytes),
   workflow_run:{id:123,repository_id:42,head_repository_id:42,head_sha:receipt.source.commit}}));
 }
 const verify=()=>verifyHostedCandidateCoverage(root,repoName,[{artifactMetadata,runMetadata,archive,manifest:run.manifest}]);
 writeContext();
 rearchive();
 const proof=await verify();
 assert.equal(proof.coveredStages,0);
 assert.equal(proof.complete,false);
 assert.ok(proof.missing.includes("default-package-release-matrix"));
 assert.deepEqual(proof.evidence[0].strictCsp,{stage:profile,gates:checks.length,cspChecks:[...cspChecks],
  cspMatrixPassingResults:projects.length,cspMatrixEngines:projects});

 writeFileSync(reportPath,JSON.stringify({...validReport,check:"demo-matrix"}));
 await assert.rejects(verify,/retained file (?:length|digest) changed/i);
 for(const log of [
  validLog.replace("verify-release-strict-csp: [3/4] csp-build\n",""),
  validLog.replace("[2/4] csp-runtimes","[2/4] csp-build").replace("[3/4] csp-build","[3/4] csp-runtimes"),
  validLog.replace("3 passing results","4 passing results"),
  validLog.replace("all 4 strict CSP checks passed.","all 4 gates passed for default packages"),
  validLog+"verify-release-strict-csp: FAILED csp-matrix\n",
 ]){
  rearchive({log});
  await assert.rejects(verify,/standalone strict CSP log/);
 }
 rearchive({report:{...validReport,check:"demo-matrix"}});
 await assert.rejects(verify,/Invalid retained default release csp-matrix evidence/);
 const missingEngine=structuredClone(validReport);
 for(const report of [missingEngine.discovery,missingEngine.report]){
  report.config.projects.pop();
  report.suites[0].specs[0].tests.pop();
  report.stats.expected--;
 }
 rearchive({report:missingEngine});
 await assert.rejects(verify,/must include Chromium, Firefox and WebKit/);
 const incomplete=structuredClone(validReport);
 incomplete.report.suites[0].specs[0].tests[0].results[0].status="skipped";
 rearchive({report:incomplete});
 await assert.rejects(verify,/did not pass exactly once/);
 writeContext("skipped");
 rearchive();
 await assert.rejects(verify,/browser setup differs/);
});
