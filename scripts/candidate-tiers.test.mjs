import assert from "node:assert/strict";
import test from "node:test";
import {execFileSync} from "node:child_process";
import {chmodSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {candidateReleasePlan} from "./candidate-release/plan.mjs";
import {candidatePrerequisitePlan,candidateShardIds,candidateShardPlan} from "./candidate-release/shards.mjs";
import {candidateDispatchMatrix,candidateTierParallelism,candidateTiers,shardNeedsPrerequisites} from "./candidate-release/tiers.mjs";
import {loadPrebuilt,packPrebuilt,prebuiltFileList,prebuiltManifest,reusePrebuiltStage} from "./candidate-release/prebuilt.mjs";
import {fileEvidence,sourceEvidence} from "./candidate-release/evidence.mjs";
import {runCandidateChecks} from "./verify-candidate.mjs";

const full=candidateReleasePlan({profile:"full",environment:{}});
const workflow=JSON.parse(readFileSync(new URL("../.github/workflows/candidate-qualification.yml",import.meta.url),"utf8"));

test("nightly runs native, the numbered script contracts, native suggestion/revision delivery, the browser matrices and the pinned historical readers",()=>{
 const numbered=candidateShardIds.filter(id=>/^script-contracts-[0-9]+$/u.test(id));
 assert.ok(numbered.length>=1);
 const delivery=["native-suggestion-delivery","native-revision-delivery"];
 assert.deepEqual(candidateTiers.nightly.shards,["native",...numbered,...delivery]);
 // Both delivery shards stay in the release candidate too.
 assert.ok(delivery.every(id=>candidateTiers["release-candidate"].shards.includes(id)));
 assert.deepEqual(candidateTiers.nightly.profiles,["default-matrix","editor-browser-matrix","rich-browser-matrix","shared-browser-matrix","pinned-input-rule-historical-readers"]);
 const nightly=candidateDispatchMatrix({event:"schedule"});
 assert.equal(nightly.tier,"nightly");
 assert.deepEqual(nightly.direct.map(row=>[row.profile,row.shard]),[["full","native"],...candidateTiers.nightly.profiles.map(profile=>[profile,"none"])]);
 assert.deepEqual(nightly.prebuilt.map(row=>row.shard),[...numbered,...delivery]);
 assert.ok(nightly.direct.length<=candidateTierParallelism.direct+candidateTierParallelism.prebuilt);
 assert.ok(nightly.prebuilt.every(row=>row.prebuilt&&row.profile==="full"&&row.architecture==="x64"));
 assert.equal(nightly.prerequisites,"nightly");
 assert.deepEqual(candidateDispatchMatrix({event:"workflow_dispatch",tier:"nightly"}),nightly);
});

test("release candidate covers the full engineering plan and the portable relay cold-start stage",()=>{
 const {shards,profiles}=candidateTiers["release-candidate"];
 assert.deepEqual(shards,candidateShardIds);
 assert.equal(profiles.filter(profile=>profile==="portable-relay-recovery").length,1);
 const covered=new Set([
  ...shards.flatMap(id=>candidateShardPlan(full,id).checks.map(check=>check.id)),
  ...profiles.flatMap(profile=>candidateReleasePlan({profile,environment:{}}).checks.map(check=>check.id)),
 ]);
 const fullIds=new Set(full.checks.map(check=>check.id));
 assert.deepEqual([...fullIds].filter(id=>!covered.has(id)),["reviewed-v1-readiness"]);
 assert.deepEqual([...covered].filter(id=>!fullIds.has(id)),["portable-relay-cold-start"]);
 const matrix=candidateDispatchMatrix({event:"workflow_dispatch",tier:"release-candidate"});
 assert.equal(matrix.direct.length+matrix.prebuilt.length,shards.length+profiles.length);
 assert.deepEqual(matrix.direct.filter(row=>row.profile==="portable-relay-recovery"),
  [{profile:"portable-relay-recovery",shard:"none",architecture:"x64",prebuilt:false}]);
 assert.deepEqual(matrix.prebuilt.map(row=>row.shard),shards.filter(id=>shardNeedsPrerequisites(id,full)));
 assert.ok(matrix.direct.length<=candidateTierParallelism.direct+candidateTierParallelism.prebuilt);
});

test("the qualify tier runs exactly the release-candidate jobs and prepares its own prerequisites (owner decision 2026-12-24)",()=>{
 assert.deepEqual(candidateTiers.qualify,candidateTiers["release-candidate"]);
 assert.notEqual(candidateTiers.qualify,candidateTiers["release-candidate"]);
 assert.ok(Object.isFrozen(candidateTiers.qualify)&&Object.isFrozen(candidateTiers.qualify.profiles));
 const qualify=candidateDispatchMatrix({event:"workflow_dispatch",tier:"qualify"});
 const rc=candidateDispatchMatrix({event:"workflow_dispatch",tier:"release-candidate"});
 assert.deepEqual({...qualify,tier:"release-candidate",prerequisites:"release-candidate"},rc);
 assert.equal(qualify.tier,"qualify");assert.equal(qualify.prerequisites,"qualify");
 assert.equal(qualify.direct.length+qualify.prebuilt.length,candidateShardIds.length+candidateTiers.qualify.profiles.length);
 assert.deepEqual(candidatePrerequisitePlan(full,candidateTiers.qualify.shards.filter(id=>shardNeedsPrerequisites(id,full))).checks.map(check=>check.id),
  candidatePrerequisitePlan(full,rc.prebuilt.map(row=>row.shard)).checks.map(check=>check.id));
 assert.throws(()=>candidateDispatchMatrix({event:"workflow_dispatch",tier:"qualify",profile:"strict-csp"}),/leave profile, shard and architecture/);
});

test("tier jobs stay inside the hosted concurrency limit and the workflow reads it from the tier module",()=>{
 assert.ok(candidateTierParallelism.direct+candidateTierParallelism.prebuilt<=20);
 assert.equal(workflow.jobs.qualify.strategy["max-parallel"],candidateTierParallelism.direct);
 assert.equal(workflow.jobs["qualify-prebuilt"].strategy["max-parallel"],candidateTierParallelism.prebuilt);
 assert.ok(!JSON.stringify(workflow).includes("script-contracts-0"));
});

test("single dispatches keep profile, shard and architecture selection",()=>{
 assert.deepEqual(candidateDispatchMatrix({event:"workflow_dispatch",profile:"full",shard:"native"}),
  {tier:"none",direct:[{profile:"full",shard:"native",architecture:"x64",prebuilt:false}],prebuilt:[],prerequisites:""});
 assert.deepEqual(candidateDispatchMatrix({event:"workflow_dispatch",profile:"relay-tenant-staging",architecture:"arm64"}).direct,
  [{profile:"relay-tenant-staging",shard:"none",architecture:"arm64",prebuilt:false}]);
 for(const [input,message] of [
  [{tier:"weekly"},/known candidate qualification tier/],
  [{tier:"nightly",shard:"native"},/leave profile, shard and architecture/],
  [{tier:"nightly",profile:"strict-csp"},/leave profile, shard and architecture/],
  [{profile:"unknown"},/known candidate profile/],
  [{profile:"strict-csp",shard:"native"},/known shard/],
  [{profile:"full",shard:"native",architecture:"arm64"},/ARM64 is available only/],
  [{profile:"full",architecture:"armv7"},/known candidate runner architecture/],
 ])assert.throws(()=>candidateDispatchMatrix({event:"workflow_dispatch",...input}),message);
 assert.throws(()=>candidateDispatchMatrix({event:"push"}),/manual dispatch or the nightly schedule/);
});

test("the prerequisite plan builds each selected shard's setup once in full-plan order",()=>{
 const shards=candidateTiers.nightly.shards.filter(id=>shardNeedsPrerequisites(id,full));
 const plan=candidatePrerequisitePlan(full,shards);
 const ids=plan.checks.map(check=>check.id);
 const order=new Map(full.checks.map((check,index)=>[check.id,index]));
 assert.deepEqual(ids,[...ids].sort((a,b)=>order.get(a)-order.get(b)));
 const setup=shards.flatMap(id=>candidateShardPlan(full,id).shard.prerequisites);
 // A qualification job that leaves a fixture (the cold joint handover group) stays with its consumer shard.
 assert.ok(setup.includes("script-contracts-cold-joint-handover"));
 assert.deepEqual(new Set(ids),new Set(setup.filter(id=>!candidateShardIds.includes(id))));
 assert.deepEqual(plan.prerequisites,{shards,stages:ids});
 assert.equal(plan.shard,undefined);
 assert.throws(()=>candidatePrerequisitePlan(full,["native"]),/no build prerequisites/);
 assert.throws(()=>candidatePrerequisitePlan(full,["missing"]),/known, distinct shards/);
});

test("a shard reuses a prepared prerequisite only while its bundle, source and outputs match",async()=>{
 const root=mkdtempSync(join(tmpdir(),"breditor-prebuilt-")),git=args=>execFileSync("git",args,{cwd:root,stdio:"ignore"});
 // Inside a hosted job the verifier would record that job as the bundle's hosted run.
 const hostedVariables=["GITHUB_ACTIONS","GITHUB_RUN_ID","GITHUB_RUN_ATTEMPT"];
 const savedHosted=hostedVariables.map(name=>[name,process.env[name]]);
 for(const name of hostedVariables)delete process.env[name];
 try{
  git(["init","-q"]);
  writeFileSync(join(root,".gitignore"),"target/\n/packages/*/dist/\n");
  git(["add",".gitignore"]);
  git(["-c","user.name=Fixture","-c","user.email=fixture@example.test","commit","-qm","source"]);
  const build={id:"fixture-build",command:process.execPath,args:["-e","build"],env:{},timeoutMs:4000,
   artifacts:[{path:"target/fixture/build.json",retain:true}]};
  const consumer={id:"fixture-consumer",command:process.execPath,args:["-e","consume"],env:{},artifacts:[],timeoutMs:4000};
  const executed=[];
  const execute=async(check,{logPath})=>{
   executed.push(check.id);writeFileSync(logPath,`log ${check.id}\n`);
   if(check.id===build.id){
    mkdirSync(join(root,"target/fixture/private"),{recursive:true,mode:0o700});
    chmodSync(join(root,"target/fixture/private"),0o700);
    writeFileSync(join(root,"target/fixture/build.json"),JSON.stringify({built:true}));
    writeFileSync(join(root,"target/fixture/private/state.bin"),"state",{mode:0o600});
    mkdirSync(join(root,"packages/lib/dist"),{recursive:true});
    writeFileSync(join(root,"packages/lib/dist/index.js"),"export {};\n");
   }
   return {status:"passed",exitCode:0,signal:null};
  };
  const prepare=await runCandidateChecks({profile:"full",deferred:[],checks:[build],prerequisites:{shards:["fixture"],stages:[build.id]}},
   {root,report:()=>{},execute});
  assert.equal(prepare.exitCode,0,prepare.result.error);
  assert.deepEqual(prepare.result.prerequisites,{shards:["fixture"],stages:[build.id]});
  const bundle=join(root,"target/candidate-prebuilt");
  const packed=packPrebuilt(root,prepare.manifest,bundle);
  const listed=readFileSync(join(bundle,prebuiltFileList),"utf8").split("\0").filter(Boolean);
  assert.ok(listed.includes("target/fixture/private/state.bin")&&listed.includes("packages/lib/dist/index.js"));
  assert.ok(!listed.some(path=>path.startsWith("target/v1-candidate-runs")||path.startsWith("target/candidate-prebuilt")));
  assert.equal(packed.sha256,fileEvidence(bundle,prebuiltManifest).sha256);

  const shard={profile:"full",deferred:[],checks:[build,consumer],shard:{id:"fixture",prerequisites:[build.id],stages:[consumer.id]}};
  executed.length=0;
  const reused=await runCandidateChecks(shard,{root,report:()=>{},execute,prebuilt:{directory:"target/candidate-prebuilt",sha256:packed.sha256}});
  assert.equal(reused.exitCode,0,reused.result.error);
  assert.deepEqual(executed,[consumer.id]);
  const [adopted]=reused.result.stages;
  assert.deepEqual(adopted.prebuilt,{manifestSha256:packed.sha256});
  assert.equal(adopted.log.sha256,prepare.result.stages[0].log.sha256);
  assert.match(adopted.log.path,/\/01-fixture-build\.log$/u);
  assert.equal(adopted.artifacts[0].sha256,prepare.result.stages[0].artifacts[0].sha256);
  assert.equal(readFileSync(join(reused.manifest,"..","artifacts",build.id,"target/fixture/build.json"),"utf8"),JSON.stringify({built:true}));
  assert.deepEqual(reused.result.prebuilt,{manifestSha256:packed.sha256});

  // A changed output stops qualification; a different expected digest stops it before any stage.
  writeFileSync(join(root,"target/fixture/private/state.bin"),"other");
  assert.throws(()=>loadPrebuilt(root,bundle,sourceEvidence(root)),/Prepared file (?:is missing or resized|digest differs)/u);
  writeFileSync(join(root,"target/fixture/private/state.bin"),"state");
  assert.throws(()=>loadPrebuilt(root,bundle,sourceEvidence(root),"0".repeat(64)),/differs from the prepare job's digest/u);
  const refused=await runCandidateChecks(shard,{root,report:()=>{},execute,prebuilt:{directory:"target/candidate-prebuilt",sha256:"0".repeat(64)}});
  assert.equal(refused.exitCode,1);

  // Without a bundle the shard builds its own prerequisites.
  rmSync(bundle,{recursive:true});
  executed.length=0;
  const rebuilt=await runCandidateChecks(shard,{root,report:()=>{},execute,prebuilt:{directory:"target/candidate-prebuilt"}});
  assert.equal(rebuilt.exitCode,0,rebuilt.result.error);
  assert.deepEqual(executed,[build.id,consumer.id]);
  assert.equal(rebuilt.result.stages[0].prebuilt,undefined);
 }finally{
  for(const [name,value] of savedHosted)if(value!==undefined)process.env[name]=value;
  rmSync(root,{recursive:true,force:true});}
});

test("the installed interchange consumer is always built on the machine that uses it",()=>{
 const stages={get(){throw new Error("a machine-local stage must not consult the bundle");}};
 assert.equal(reusePrebuiltStage(".",".",{stages},{id:"installed-rich-interchange"},"",{}),undefined);
 assert.throws(()=>reusePrebuiltStage(".",".",{stages},{id:"collaboration-build"},"",{}),/must not consult/u);
});
