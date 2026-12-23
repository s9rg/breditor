/** One reviewable snapshot of the candidate plan plus the invariants that guard real behavior.
 * After an intended plan edit run `node scripts/check-candidate-plan-snapshot.mjs --update`. */
import assert from "node:assert/strict";
import {existsSync,readFileSync,readdirSync} from "node:fs";
import {dirname,join,resolve} from "node:path";
import test from "node:test";
import {
 candidatePlanSnapshot,candidatePlanSnapshotPath,formatCandidatePlanSnapshot,isPackedScriptContractGroup,snapshotShardPrerequisites,
} from "./check-candidate-plan-snapshot.mjs";
import {candidateReleasePlan,candidateScriptContractGroups,dedicatedScriptTests,repository} from "./candidate-release/plan.mjs";
import {candidateShardPlan,scriptContractFixtureConsumers,scriptContractShardPrerequisites} from "./candidate-release/shards.mjs";
import {
 packScriptContractGroups,scriptContractGroupSeconds,scriptContractHostedScale,scriptContractProducerSeconds,scriptContractSeconds,
 scriptContractTargetSeconds,scriptContractWallSeconds,
} from "./candidate-release/script-contract-groups.mjs";
import {sealedRestartChoicesTest} from "./candidate-release/sealed-restart-choices.mjs";

// The hosted qualification job stops after 360 minutes.
const jobLimitMs=6*3600000;

test("the candidate plan matches its committed snapshot",()=>{
 const committed=readFileSync(join(repository,candidatePlanSnapshotPath),"utf8");
 assert.ok(committed===formatCandidatePlanSnapshot(candidatePlanSnapshot()),
  `The candidate plan differs from ${candidatePlanSnapshotPath}; run node scripts/check-candidate-plan-snapshot.mjs to see the change and --update to accept it`);
});

// The snapshot shows packed groups' fixtures as one marker, so this test checks them exactly instead.
test("packed script-contract groups build exactly the fixtures their own files consume",()=>{
 const full=candidateReleasePlan({profile:"full",environment:{}});
 const workspace=new Set(readdirSync(join(repository,"scripts")).filter(name=>name.endsWith(".test.mjs")).map(name=>"scripts/"+name));
 const fixtures=Object.entries(scriptContractFixtureConsumers);
 for(const [stage,consumers] of fixtures){
  assert.ok(full.checks.some(check=>check.id===stage),stage);
  for(const file of consumers)assert.ok(workspace.has(file),`${stage} consumer ${file} is not a workspace test`);
 }
 const packed=candidateScriptContractGroups.filter(({id})=>isPackedScriptContractGroup(id));
 assert.ok(packed.length>=1);
 const shared=new Set();
 for(const {id,files} of packed){
  const {prerequisites}=candidateShardPlan(full,id).shard;
  assert.deepEqual(scriptContractShardPrerequisites(full,id,files),prerequisites,id);
  const fixtureStages=prerequisites.filter(stage=>Object.hasOwn(scriptContractFixtureConsumers,stage));
  assert.deepEqual(fixtureStages.sort(),fixtures.filter(([,consumers])=>consumers.some(file=>files.includes(file))).map(([stage])=>stage).sort(),id);
  shared.add(JSON.stringify(prerequisites.filter(stage=>!fixtureStages.includes(stage))));
 }
 // Every packed group shares the same builds, so the snapshot rows differ only in what the marker hides.
 assert.equal(shared.size,1);
 // A packed consumer always finds its fixture in its own group's shard.
 for(const [stage,consumers] of fixtures){
  for(const file of consumers){
   const group=packed.find(({files})=>files.includes(file));
   if(group)assert.ok(candidateShardPlan(full,group.id).shard.prerequisites.includes(stage),`${group.id} runs ${file} without ${stage}`);
  }
 }
});

test("adding an unrelated workspace test leaves the committed plan snapshot unchanged",()=>{
 const full=candidateReleasePlan({profile:"full",environment:{}});
 const groupIds=new Set(candidateScriptContractGroups.map(group=>group.id));
 const dedicated=dedicatedScriptTests(full.checks.filter(check=>!groupIds.has(check.id)));
 const names=readdirSync(join(repository,"scripts"));
 const committed=JSON.parse(readFileSync(join(repository,candidatePlanSnapshotPath),"utf8"));
 const rows=new Map(committed.shards.map(row=>[row.id,row]));
 const exact=groups=>JSON.stringify(groups.map(({id,files})=>scriptContractShardPrerequisites(full,id,files)));
 let reshuffled=0;
 for(const extra of [["aaa-unrelated-fake.test.mjs"],["zzz-unrelated-fake.test.mjs"],["aaa-unrelated-fake.test.mjs","mmm-unrelated-fake.test.mjs"]]){
  const groups=packScriptContractGroups(dedicated,[...names,...extra]);
  // Still the same jobs, and every test (the new ones included) in exactly one of them.
  assert.deepEqual(groups.map(({id})=>id),candidateScriptContractGroups.map(({id})=>id),extra.join());
  const files=groups.flatMap(group=>group.files);
  assert.equal(new Set(files).size,files.length);
  assert.deepEqual([...files].sort(),[...candidateScriptContractGroups.flatMap(group=>group.files),...extra.map(name=>"scripts/"+name)].sort());
  for(const {files:names} of groups)assert.ok(scriptContractGroupSeconds(names.map(file=>file.slice("scripts/".length)))<=Math.max(14400,scriptContractTargetSeconds));
  if(exact(groups)!==exact(candidateScriptContractGroups))reshuffled++;
  for(const {id,files:groupFiles} of groups){
   if(!isPackedScriptContractGroup(id))continue;
   assert.deepEqual(snapshotShardPrerequisites(id,scriptContractShardPrerequisites(full,id,groupFiles)),rows.get(id).prerequisites,`${extra.join()}: ${id}`);
  }
 }
 // At least one added file moves a fixture consumer between groups, the case that used to need --update.
 assert.ok(reshuffled>0);
});

test("candidate native fixtures use the executable budget without reclassifying reports",()=>{
 const {checks}=candidateReleasePlan({profile:"full"});
 const functional=checks.find(check=>check.id==="functional-native-fixtures").artifacts;
 assert.equal(functional.length,5);
 assert.ok(functional.some(artifact=>/\/relay_segment_functional(?:\.exe)?$/u.test(artifact.path)));
 for(const {id,artifacts} of checks){
  for(const artifact of artifacts){
   assert.equal(artifact.nativeExecutable===true,artifact.path.includes("/release/examples/"),`${id}: ${artifact.path}`);
  }
 }
});

test("every workspace script test runs exactly once outside its dedicated stages",()=>{
 const workspace=readdirSync(join(repository,"scripts")).filter(name=>name.endsWith(".test.mjs")).map(name=>"scripts/"+name).sort();
 const groupIds=new Set(candidateScriptContractGroups.map(group=>group.id));
 for(const profile of ["full","functional"]){
  const {checks}=candidateReleasePlan({profile});
  const groups=checks.filter(check=>groupIds.has(check.id));
  assert.equal(groups.length,groupIds.size,profile);
  const grouped=groups.flatMap(check=>check.args.filter(arg=>arg.endsWith(".test.mjs")));
  const dedicated=dedicatedScriptTests(checks.filter(check=>!groupIds.has(check.id)));
  assert.equal(new Set(grouped).size,grouped.length,`${profile}: a test file runs in two script-contract groups`);
  assert.deepEqual(grouped.filter(file=>dedicated.has(file)),[],`${profile}: a dedicated test also runs in a group`);
  assert.deepEqual([...new Set([...grouped,...dedicated])].sort(),workspace,`${profile}: union of dedicated and grouped tests`);
  for(const file of dedicated)assert.ok(existsSync(join(repository,file)),file);
  const readiness=checks.findIndex(check=>check.id==="readiness-inventory");
  for(const group of groups){
   assert.deepEqual(group.args.slice(0,2),["--test","--test-concurrency=2"],group.id);
   assert.equal(group.requiresSharedRuntime,true,group.id);
   assert.ok(checks.indexOf(group)<readiness,group.id);
  }
 }
});

test("script-contract groups stay within their duration target and the job limit",()=>{
 // Expected hosted seconds already carry the measured hosted scale.
 assert.ok(scriptContractHostedScale>=1);
 const consumers=candidateScriptContractGroups.filter(({files})=>files.includes(sealedRestartChoicesTest));
 assert.equal(consumers.length,1);
 for(const {id,files} of candidateScriptContractGroups){
  const names=files.map(file=>file.slice("scripts/".length));
  // The sealed-choice consumer's job also runs the cold handover producer before its own files.
  const wall=scriptContractGroupSeconds(names);
  assert.equal(wall,scriptContractWallSeconds(names)+(consumers[0].id===id?scriptContractProducerSeconds:0));
  const limit=names.length===1?14400:scriptContractTargetSeconds;
  assert.ok(wall<=limit,`${id} is estimated at ${wall}s`);
  // With a few minutes of prepared setup every job ends well inside the hosted job limit.
  assert.ok(wall+600<=4.5*3600,`${id} is estimated at ${wall}s`);
  // Files start slowest first so the two workers finish together.
  assert.deepEqual(names,[...names].sort((a,b)=>scriptContractSeconds(b)-scriptContractSeconds(a)||(a<b?-1:a>b?1:0)),id);
 }
 for(const profile of ["full","functional"]){
  for(const check of candidateReleasePlan({profile}).checks)assert.ok(check.timeoutMs<=jobLimitMs,check.id);
 }
});

/** Installed consumers must use the packed archives, never a registry or lifecycle scripts. */
test("installed consumer checks install offline without lifecycle scripts",()=>{
 // Framework examples resolve third-party framework dependencies with --prefer-offline.
 const networkInstalls=new Set(["scripts/check-framework-examples-installed.mjs"]);
 const closure=(file,seen=new Set())=>{
  if(seen.has(file)||!existsSync(file))return seen;
  seen.add(file);
  for(const match of readFileSync(file,"utf8").matchAll(/from\s*['"](\.{1,2}\/[^'"]+\.mjs)['"]/g))closure(resolve(dirname(file),match[1]),seen);
  return seen;
 };
 const scripts=new Set(candidateReleasePlan().checks.filter(check=>check.command===process.execPath)
  .map(check=>check.args[0]).filter(arg=>/^scripts\/check-.*-installed\.mjs$/.test(arg)));
 assert.ok(scripts.size>100);
 for(const script of scripts){
  const text=[...closure(join(repository,script))].map(file=>readFileSync(file,"utf8")).join("\n");
  assert.match(text,/--ignore-scripts/,script);
  if(!networkInstalls.has(script))assert.match(text,/--offline/,script);
 }
});
