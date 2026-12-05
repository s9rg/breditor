import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdirSync,mkdtempSync,readFileSync,rmSync,utimesSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename,dirname,join} from "node:path";
import {test} from "node:test";
import {verifyHostedCandidateArtifact} from "./check-hosted-candidate-artifact.mjs";
import {verifyHostedContext} from "./candidate-release/hosted-context.mjs";
import {candidateReleasePlan,repository} from "./candidate-release/plan.mjs";
import {runCandidateChecks} from "./verify-candidate.mjs";

test("hosted native ARM64 coverage authenticates only the unsharded relay staging profile",async t=>{
 const root=mkdtempSync(join(tmpdir(),"breditor-relay-arm64-"));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 const workflowPath=".github/workflows/candidate-qualification.yml";
 const profile="relay-tenant-staging",repoName="s9rg/breditor";
 const workflow=JSON.parse(readFileSync(join(repository,workflowPath),"utf8"));
 const nodeVersion=workflow.jobs.qualify.steps.find(step=>step.id==="node").with["node-version"];
 const git=args=>execFileSync("git",args,{cwd:root,stdio:"ignore"});
 git(["init","-q"]);
 mkdirSync(dirname(join(root,workflowPath)),{recursive:true});
 writeFileSync(join(root,workflowPath),JSON.stringify(workflow));
 writeFileSync(join(root,".gitignore"),"target/\n");
 git(["add",".gitignore",workflowPath]);
 git(["-c","user.name=Candidate Fixture","-c","user.email=fixture@example.test","commit","-qm","Candidate source"]);
 const plan=candidateReleasePlan({profile,environment:{}});
 const run=await runCandidateChecks(plan,{root,report:()=>{},execute:async(check,{logPath})=>{
  assert.equal(check.id,"relay-tenant-staging");
  writeFileSync(logPath,"Synthetic staging output\n");
  for(const artifact of check.artifacts){
   const output=join(root,artifact.path);
   mkdirSync(dirname(output),{recursive:true});
   writeFileSync(output,JSON.stringify({synthetic:true}));
   const now=Date.now()/1000;
   utimesSync(output,now+2,now+2);
  }
  return {status:"passed",exitCode:0,signal:null};
 }});
 assert.equal(run.exitCode,0,run.result.error);
 const receipt=JSON.parse(readFileSync(run.manifest,"utf8"));
 receipt.environment={...receipt.environment,platform:"linux",arch:"arm64",node:"v"+nodeVersion};
 writeFileSync(run.manifest,JSON.stringify(receipt));
 const resultDirectory=dirname(run.manifest),artifactDirectory=dirname(resultDirectory);
 const contextPath=join(artifactDirectory,"runner-context.tsv");
 const context={format:"1",repository:repoName,workflow:repoName+"/"+workflowPath+"@refs/heads/main",
  event:"workflow_dispatch",revision:receipt.source.commit,profile,shard:"none",runId:"123",runAttempt:"2",
  os:"Linux",arch:"ARM64",checkout:"success",node:"success",rust:"success",npm:"success",
  cargo:"success",browsers:"skipped",candidate:"success"};
 const writeContext=(overrides={})=>writeFileSync(contextPath,
  Object.entries({...context,...overrides}).map(([key,value])=>key+"\t"+value+"\n").join(""));
 writeContext();
 const archive=join(root,"target","candidate.zip");
 execFileSync("zip",["-qr",archive,"runner-context.tsv",basename(resultDirectory)],{cwd:artifactDirectory});
 const archiveBytes=readFileSync(archive),gitHubRepo={id:42,full_name:repoName};
 const runMetadata={id:Number(context.runId),run_attempt:Number(context.runAttempt),repository:gitHubRepo,head_repository:gitHubRepo,
  head_sha:receipt.source.commit,path:workflowPath,event:"workflow_dispatch",status:"completed",conclusion:"success"};
 const artifactMetadata={id:456,expired:false,url:"https://api.github.com/repos/"+repoName+"/actions/artifacts/456",
  name:"candidate-"+receipt.source.commit+"-"+profile+"-"+context.runAttempt,size_in_bytes:archiveBytes.length,
  digest:"sha256:"+createHash("sha256").update(archiveBytes).digest("hex"),
  workflow_run:{id:123,repository_id:42,head_repository_id:42,head_sha:receipt.source.commit}};
 const artifactPath=join(root,"target","artifact.json"),runPath=join(root,"target","run.json");
 const jobsPath=join(root,"target","jobs.json");
 writeFileSync(artifactPath,JSON.stringify(artifactMetadata));
 writeFileSync(runPath,JSON.stringify(runMetadata));
 const verifyArtifact=jobsMetadata=>verifyHostedCandidateArtifact(root,{repository:repoName,artifactMetadata:artifactPath,
  runMetadata:runPath,jobsMetadata,archive,manifest:run.manifest});
 const job={name:`qualify (${profile})`,run_id:runMetadata.id,run_attempt:runMetadata.run_attempt,
  head_sha:runMetadata.head_sha,status:"completed",conclusion:"success",labels:["ubuntu-24.04-arm"]};
 const writeJobs=jobs=>writeFileSync(jobsPath,JSON.stringify({total_count:jobs.length,jobs}));
 await assert.rejects(verifyArtifact(),/needs the GitHub run-attempt jobs record/);
 writeJobs([job]);
 const authenticated=await verifyArtifact(jobsPath);
 assert.equal(authenticated.coveredStages,1);
 assert.equal(authenticated.evidence[0].environment.arch,"arm64");
 assert.equal(authenticated.evidence[0].profile,profile);
 assert.equal(authenticated.githubArtifact.id,456);
 for(const [jobs,message] of [
  [[],/no single qualify job/],
  [[{...job,name:"qualify (editor-browser-matrix)"}],/no single qualify job/],
  [[job,job],/no single qualify job/],
  [[{...job,run_id:runMetadata.id+1}],/different run attempt/],
  [[{...job,run_attempt:runMetadata.run_attempt-1}],/different run attempt/],
  [[{...job,head_sha:"0".repeat(40)}],/different run attempt/],
  [[{...job,status:"in_progress",conclusion:null}],/did not succeed/],
  [[{...job,conclusion:"failure"}],/did not succeed/],
  [[{...job,labels:["ubuntu-24.04"]}],/must use the ubuntu-24.04-arm runner/],
  [[{...job,labels:undefined}],/must use the ubuntu-24.04-arm runner/],
 ]){
  writeJobs(jobs);
  await assert.rejects(verifyArtifact(jobsPath),message);
 }

 const verify=(changes={},selection=plan)=>verifyHostedContext(root,resultDirectory,{...receipt,...changes},selection);
 const x64={...receipt.environment,arch:"x64"};
 assert.throws(()=>verify({environment:x64}),/agree on a supported Linux architecture/);
 writeContext({arch:"X64"});
 assert.equal(verify({environment:x64}).runId,context.runId);
 assert.throws(()=>verify(),/agree on a supported Linux architecture/);
 writeContext({os:"macOS"});
 assert.throws(()=>verify(),/agree on a supported Linux architecture/);
 writeContext({event:"schedule"});
 assert.throws(()=>verify(),/requires an unsharded relay-tenant-staging dispatch/);
 writeContext({shard:"native"});
 assert.throws(()=>verify({shard:{id:"native"}}),/requires an unsharded relay-tenant-staging dispatch/);
 writeContext({profile:"editor-browser-matrix"});
 assert.throws(()=>verify({profile:"editor-browser-matrix"},candidateReleasePlan({profile:"editor-browser-matrix"})),
  /requires an unsharded relay-tenant-staging dispatch/);
 writeContext();
 assert.throws(()=>verify({}, {...plan,checks:[...plan.checks,{id:"relay-native"}]}),
  /requires an unsharded relay-tenant-staging dispatch/);
});
