/** One reviewable snapshot of the candidate plan plus the invariants that guard real behavior.
 * After an intended plan edit run `node scripts/check-candidate-plan-snapshot.mjs --update`. */
import assert from "node:assert/strict";
import {existsSync,readFileSync,readdirSync} from "node:fs";
import {dirname,join,resolve} from "node:path";
import test from "node:test";
import {candidatePlanSnapshot,candidatePlanSnapshotPath,formatCandidatePlanSnapshot} from "./check-candidate-plan-snapshot.mjs";
import {candidateReleasePlan,candidateScriptContractGroups,dedicatedScriptTests,repository} from "./candidate-release/plan.mjs";
import {
 scriptContractGroupSeconds,scriptContractHostedScale,scriptContractProducerSeconds,scriptContractSeconds,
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

test("native metadata fixture executables use the native evidence budget",()=>{
 const {checks}=candidateReleasePlan({profile:"full"});
 for(const id of ["server-metadata-native-host","server-native-dependencies-host","server-packet-inspection-native-host"]){
  const artifacts=checks.find(check=>check.id===id).artifacts;
  const binaries=artifacts.filter(artifact=>artifact.path.includes("/release/examples/"));
  assert.equal(binaries.length,2,id);
  assert.ok(binaries.every(artifact=>artifact.nativeExecutable===true),id);
  assert.ok(artifacts.filter(artifact=>artifact.path.endsWith(".json")).every(artifact=>!artifact.nativeExecutable),id);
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
