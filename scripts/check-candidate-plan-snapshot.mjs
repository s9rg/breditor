/** Committed, reviewable snapshot of the candidate plan: profiles, stage commands and shard map.
 * Plan edits update it with `node scripts/check-candidate-plan-snapshot.mjs --update`. */
import {readFileSync,realpathSync,writeFileSync} from "node:fs";
import {homedir} from "node:os";
import {basename} from "node:path";
import {fileURLToPath} from "node:url";
import {candidateCheckProfiles,candidateReleasePlan,candidateScriptContractGroups,repository} from "./candidate-release/plan.mjs";
import {candidatePrerequisitePlan,candidateShardIds,candidateShardPlan,scriptContractFixtureConsumers} from "./candidate-release/shards.mjs";
import {candidateTierNames,candidateTiers,shardNeedsPrerequisites} from "./candidate-release/tiers.mjs";

export const candidatePlanSnapshotPath = "scripts/fixtures/candidate-plan-snapshot.json";
const toolKeys = new Set(["CARGO_BIN","BREDITOR_CARGO","RUSTC_BIN","BREDITOR_RUSTC","RUSTC","WASM_BINDGEN_BIN",
 "BREDITOR_WASM_BINDGEN","WASM_BINDGEN_TEST_RUNNER_BIN","NPM_BIN","NODE_BIN"]);
const groupIds = new Set(candidateScriptContractGroups.map(group=>group.id));

/** Packed, duration-balanced groups whose file lists move whenever a workspace test is added or removed. */
export const isPackedScriptContractGroup = id => /^script-contracts-[0-9]+$/u.test(id);
/** Stands for the consumer fixtures of a packed group's files; candidate-plan-snapshot.test.mjs checks them exactly. */
export const packedFixturesMarker = "<fixtures of packed workspace tests>";
const fixtureStages = new Set(Object.keys(scriptContractFixtureConsumers));
/**
 * Snapshot form of one shard's prerequisites. A packed group keeps its shared builds; the fixtures that follow
 * its files (scriptContractFixtures below) collapse to one marker, so adding an unrelated test file, which may
 * repack the groups, leaves the snapshot unchanged.
 */
export function snapshotShardPrerequisites(id, prerequisites) {
 if(!isPackedScriptContractGroup(id))return prerequisites;
 return [...prerequisites.filter(stage=>!fixtureStages.has(stage)),packedFixturesMarker];
}

const portable = value => value.split(repository).join("<repository>").split(homedir()).join("<home>").replace(/\.exe$/u,"");
function command(value) {
 return value===process.execPath?"node":basename(value).replace(/\.exe$/u,"");
}
/** Machine-independent stage shape. Packed script-contract file lists are derived and checked by invariants instead. */
function stageRow(check) {
 const tools=Object.keys(check.env).filter(key=>toolKeys.has(key));
 if(tools.length!==toolKeys.size)throw Error(`Stage ${check.id} does not receive the selected toolchain`);
 const args=groupIds.has(check.id)?[...check.args.filter(arg=>!arg.endsWith(".test.mjs")),"<packed workspace tests>"]:check.args.map(portable);
 return {
  id:check.id,command:command(check.command),args,
  env:Object.fromEntries(Object.entries(check.env).filter(([key])=>!toolKeys.has(key)).map(([key,value])=>[key,portable(value)])),
  artifacts:check.artifacts.map(artifact=>({...artifact,path:portable(artifact.path)})),
  timeoutMs:check.timeoutMs,
  ...(check.requiresSharedRuntime?{requiresSharedRuntime:true}:{}),
 };
}

export function candidatePlanSnapshot() {
 const plan=profile=>candidateReleasePlan({profile,environment:{}});
 const full=plan("full");
 const fullRows=new Map(full.checks.map(check=>[check.id,JSON.stringify(stageRow(check))]));
 const profiles={},extraStages=[];
 for(const profile of candidateCheckProfiles){
  const selected=plan(profile);
  const ids=selected.checks.map(check=>check.id);
  for(const check of selected.checks){
   const row=JSON.stringify(stageRow(check));
   if(fullRows.get(check.id)!==row){
    if(fullRows.has(check.id))throw Error(`Profile ${profile} changes the full-plan stage ${check.id}`);
    extraStages.push(JSON.parse(row));
   }
  }
  profiles[profile]={deferred:[...selected.deferred],
   ...(profile==="full"?{stages:ids.length}:ids.length>full.checks.length/2
    ?{omits:full.checks.map(check=>check.id).filter(id=>!ids.includes(id))}:{stages:ids})};
 }
 const shards=candidateShardIds.map(id=>{
  const {shard}=candidateShardPlan(full,id);
  return {id,first:shard.stages[0],last:shard.stages.at(-1),stages:shard.stages.length,
   prerequisites:snapshotShardPrerequisites(id,shard.prerequisites)};
 });
 // Hosted tiers: the shards and profiles one dispatch fans out, and the prerequisites its prepare job builds once.
 const tiers=Object.fromEntries(candidateTierNames.map(name=>{
  const {shards:ids,profiles:names}=candidateTiers[name];
  const prepared=ids.filter(id=>shardNeedsPrerequisites(id,full));
  return [name,{shards:ids.length===candidateShardIds.length?"all":ids,profiles:names,
   prerequisites:candidatePrerequisitePlan(full,prepared).prerequisites.stages}];
 }));
 return {
  format:"breditor/candidate-plan-snapshot",formatVersion:2,
  toolEnvironment:[...toolKeys],
  scriptContractFixtures:scriptContractFixtureConsumers,
  tiers,profiles,shards,extraStages,
  stages:full.checks.map(stageRow),
 };
}

/** One stage or shard per line so plan diffs stay reviewable. */
export function formatCandidatePlanSnapshot(snapshot) {
 const lines=list=>list.map((row,index)=>"  "+JSON.stringify(row)+(index<list.length-1?",":"")).join("\n");
 const {stages,shards,extraStages,profiles,...head}=snapshot;
 return [
  "{",
  ...Object.entries(head).map(([key,value])=>` ${JSON.stringify(key)}: ${JSON.stringify(value)},`),
  ` "profiles": {`,
  Object.entries(profiles).map(([key,value])=>`  ${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(",\n"),
  " },",
  ` "shards": [`,lines(shards)," ],",
  ` "extraStages": [`,lines(extraStages)," ],",
  ` "stages": [`,lines(stages)," ]",
  "}",
  "",
 ].filter(line=>line!=="").join("\n")+"\n";
}

export function main(args) {
 if(args.length>1||(args.length===1&&!["--update","--help"].includes(args[0]))){
  console.error("Usage: node scripts/check-candidate-plan-snapshot.mjs [--update]");return 2;
 }
 if(args[0]==="--help"){console.log("Compare the candidate plan with "+candidatePlanSnapshotPath+"; --update rewrites it after an intended plan edit.");return 0;}
 const path=new URL("../"+candidatePlanSnapshotPath,import.meta.url);
 const current=formatCandidatePlanSnapshot(candidatePlanSnapshot());
 if(args[0]==="--update"){writeFileSync(path,current);console.log("Updated "+candidatePlanSnapshotPath);return 0;}
 let committed="";
 try{committed=readFileSync(path,"utf8");}catch{}
 if(committed===current){console.log("Candidate plan matches "+candidatePlanSnapshotPath);return 0;}
 const before=committed.split("\n"),after=current.split("\n");
 const removed=before.filter(line=>!after.includes(line)),added=after.filter(line=>!before.includes(line));
 for(const line of removed.slice(0,20))console.error("- "+line);
 for(const line of added.slice(0,20))console.error("+ "+line);
 console.error(`Candidate plan differs from ${candidatePlanSnapshotPath}. If the change is intended, run node scripts/check-candidate-plan-snapshot.mjs --update and review the diff.`);
 return 1;
}
if(process.argv[1]&&realpathSync(process.argv[1])===fileURLToPath(import.meta.url))process.exitCode=main(process.argv.slice(2));
