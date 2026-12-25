import assert from "node:assert/strict";
import {assertColdStartReferenceHost, coldStartMaximumResidentBytes, evaluateColdStartBudget} from './fixtures/relay-segment-cold-start-memory.mjs';
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {copyFileSync,mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,truncateSync,utimesSync,writeFileSync} from "node:fs";
import test from "node:test";
import {tmpdir} from "node:os";
import {dirname,join} from "node:path";
import {fileURLToPath} from "node:url";
import {candidateCheckProfiles,candidateReleasePlan} from "./candidate-release/plan.mjs";
import {candidateShardIds,candidateShardPlan} from "./candidate-release/shards.mjs";
import {candidateDispatchMatrix,candidateTierNames} from "./candidate-release/tiers.mjs";
import {retainCandidateBrowserReports} from "./retain-candidate-browser-reports.mjs";
import {richBrowserDiscoveryPath,richBrowserRunner} from "./candidate-release/rich-browser-report.mjs";
import {defaultReleaseBrowserPath} from "./candidate-release/default-release-browser-evidence.mjs";
import {installedEditorBrowserDiscoveryPath,installedEditorBrowserResultPath,installedEditorReceiptPath} from "./candidate-release/installed-editor-browser-report.mjs";
import {
 installedGenerationMemoryReport,installedGenerationPlaywrightReport,installedGenerationStage,
 readInstalledGenerationMeasurement,verifyInstalledGenerationStage,
} from "./candidate-release/installed-generation-report.mjs";
import {inputPlaywrightReport,installedInputReport,installedInputStage,installedInputWorkloads,verifyInputMeasurements,verifyInstalledInputStage} from "./candidate-release/installed-input-report.mjs";
import {installedInputBundle} from "./candidate-release/installed-input-bundle.mjs";
import {candidateInputEngines,pasteText,workloads} from "../experiments/editor-browser-latency/workloads.mjs";

const workflow=JSON.parse(readFileSync(new URL("../.github/workflows/candidate-qualification.yml",import.meta.url),"utf8"));
const job=workflow.jobs.qualify,steps=job.steps;
const named=name=>{const found=steps.filter(step=>step.name===name);assert.equal(found.length,1);return found[0];};

test("candidate qualification is manual or nightly, read-only and does not supersede earlier runs",()=>{
 assert.deepEqual(Object.keys(workflow.on),["workflow_dispatch","schedule"]);
 // The nightly tier runs on main; the release-candidate tier stays a manual pre-RC dispatch because of its runner cost.
 assert.deepEqual(workflow.on.schedule,[{cron:"0 6 * * *"}]);
 assert.deepEqual(Object.keys(workflow.jobs),["plan","prepare","qualify","qualify-prebuilt"]);
 assert.deepEqual(workflow.permissions,{contents:"read"});
 assert.equal(workflow.concurrency,undefined);
 for(const [name,row] of Object.entries(workflow.jobs)){
  assert.equal(row.concurrency,undefined,name);assert.deepEqual(row.defaults,{run:{shell:"bash"}},name);
  assert.equal(row.environment,undefined,name);assert.equal(row.secrets,undefined,name);
  assert.ok(row.steps.every(step=>step["continue-on-error"]===undefined),name);
 }
 // Both qualification jobs share one step list; only their inputs and dependencies differ.
 const prebuilt=workflow.jobs["qualify-prebuilt"];
 assert.deepEqual(prebuilt.steps,steps);
 for(const key of ["name","runs-on","timeout-minutes"])assert.deepEqual(prebuilt[key],job[key]);
 assert.equal(job.needs,"plan");assert.deepEqual(prebuilt.needs,["plan","prepare"]);
 assert.equal(workflow.jobs.prepare.needs,"plan");
 assert.equal(workflow.jobs.prepare.if,"${{ needs.plan.outputs.prerequisites != '' }}");
 assert.deepEqual(job.strategy,{"fail-fast":false,"max-parallel":6,matrix:{include:"${{ fromJSON(needs.plan.outputs.direct) }}"}});
 assert.deepEqual(prebuilt.strategy,{"fail-fast":false,"max-parallel":14,matrix:{include:"${{ fromJSON(needs.plan.outputs.prebuilt) }}"}});
 assert.deepEqual(job.env,{CARGO_TERM_COLOR:"never",BREDITOR_PREBUILT_SHA256:""});
 assert.deepEqual(prebuilt.env,{CARGO_TERM_COLOR:"never",BREDITOR_PREBUILT_SHA256:"${{ needs.prepare.outputs.prebuilt_sha256 }}"});
 const tier=workflow.on.workflow_dispatch.inputs.tier;
 assert.deepEqual({...tier,description:undefined},{description:undefined,required:false,default:"none",type:"choice",options:["none",...candidateTierNames]});
 const profile=workflow.on.workflow_dispatch.inputs.profile;
 assert.equal(profile.required,true);assert.equal(profile.default,"full");
 assert.equal(profile.type,"choice");assert.deepEqual(profile.options,candidateCheckProfiles);
 const shard=workflow.on.workflow_dispatch.inputs.shard;
 assert.equal(shard.default,"none");assert.equal(shard.type,"string");
 assert.equal(shard.required,false);assert.equal(shard.options,undefined);
 const {description, ...architecture}=workflow.on.workflow_dispatch.inputs.architecture;
 assert.match(description,/unsharded relay-tenant-staging/);
 assert.deepEqual(architecture,{required:false,default:"x64",type:"choice",options:["x64","arm64"]});
 assert.equal(job["runs-on"],"${{ matrix.architecture == 'arm64' && 'ubuntu-24.04-arm' || 'ubuntu-24.04' }}");
 assert.equal(job.name,"qualify (${{ matrix.profile }}${{ matrix.shard != 'none' && format(', {0}', matrix.shard) || '' }})");
 assert.match(workflow["run-name"],/inputs\.architecture == 'arm64' && ' \/ arm64'/u);
 assert.equal(job["timeout-minutes"],360);
});

test("the plan job emits the dispatch matrices from the tier module",()=>{
 const select=workflow.jobs.plan.steps.find(step=>step.id==="matrix");
 assert.deepEqual(select.env,{CANDIDATE_TIER:"${{ inputs.tier }}",CANDIDATE_PROFILE:"${{ inputs.profile }}",
  CANDIDATE_SHARD:"${{ inputs.shard }}",CANDIDATE_ARCHITECTURE:"${{ inputs.architecture }}"});
 const directory=mkdtempSync(join(tmpdir(),"breditor-ci-plan-"));
 try{
  const output=join(directory,"output");
  const run=(event,inputs)=>{
   writeFileSync(output,"");
   const result=spawnSync("bash",["-c",select.run],{cwd:fileURLToPath(new URL("..",import.meta.url)),encoding:"utf8",env:{
    ...process.env,GITHUB_OUTPUT:output,GITHUB_EVENT_NAME:event,CANDIDATE_TIER:"",CANDIDATE_PROFILE:"",CANDIDATE_SHARD:"",CANDIDATE_ARCHITECTURE:"",...inputs,
   }});
   return {status:result.status,stderr:result.stderr,output:Object.fromEntries(readFileSync(output,"utf8").trimEnd().split("\n").filter(Boolean).map(line=>{
    const at=line.indexOf("=");return [line.slice(0,at),line.slice(at+1)];
   }))};
  };
  const expected=matrix=>({tier:matrix.tier,direct:JSON.stringify(matrix.direct),prebuilt:JSON.stringify(matrix.prebuilt),prerequisites:matrix.prerequisites});
  assert.deepEqual(run("schedule",{}).output,expected(candidateDispatchMatrix({event:"schedule"})));
  const single={CANDIDATE_TIER:"none",CANDIDATE_PROFILE:"full",CANDIDATE_SHARD:"native",CANDIDATE_ARCHITECTURE:"x64"};
  assert.deepEqual(run("workflow_dispatch",single).output,expected(candidateDispatchMatrix({event:"workflow_dispatch",tier:"none",profile:"full",shard:"native"})));
  const rc=run("workflow_dispatch",{...single,CANDIDATE_TIER:"release-candidate",CANDIDATE_SHARD:"none"});
  assert.equal(rc.status,0,rc.stderr);assert.equal(rc.output.prerequisites,"release-candidate");
  const qualify=run("workflow_dispatch",{...single,CANDIDATE_TIER:"qualify",CANDIDATE_SHARD:"none"});
  assert.equal(qualify.status,0,qualify.stderr);assert.equal(qualify.output.tier,"qualify");assert.equal(qualify.output.prerequisites,"qualify");
  assert.equal(qualify.output.direct,rc.output.direct);assert.equal(qualify.output.prebuilt,rc.output.prebuilt);
  const refused=run("workflow_dispatch",{...single,CANDIDATE_TIER:"nightly"});
  assert.equal(refused.status,2);assert.match(refused.stderr,/leave profile, shard and architecture/u);
  assert.deepEqual(refused.output,{});
 }finally{rmSync(directory,{recursive:true,force:true});}
});

test("the hosted release-candidate tier checks V1 readiness before starting qualification jobs",()=>{
 const {steps:planSteps}=workflow.jobs.plan;
 const matrix=planSteps.findIndex(step=>step.id==="matrix");
 const preflight=planSteps.findIndex(step=>step.run==="node scripts/check-v1-readiness.mjs --require-pre-rc");
 assert.ok(matrix>=0 && preflight>matrix);
 assert.equal(planSteps[preflight].if,"${{ steps.matrix.outputs.tier == 'release-candidate' }}");
 assert.equal(workflow.jobs.prepare.needs,"plan");
 assert.equal(workflow.jobs.qualify.needs,"plan");
 assert.ok(workflow.jobs["qualify-prebuilt"].needs.includes("plan"));
});

test("the qualify tier runs the plain readiness audit, never the strict pre-RC check (owner decision 2026-12-24)",()=>{
 const {steps:planSteps}=workflow.jobs.plan;
 const matrix=planSteps.findIndex(step=>step.id==="matrix");
 const audits=planSteps.filter(step=>typeof step.run==="string"&&step.run.startsWith("node scripts/check-v1-readiness.mjs"));
 assert.deepEqual(audits.map(step=>[step.if,step.run]),[
  ["${{ steps.matrix.outputs.tier == 'release-candidate' }}","node scripts/check-v1-readiness.mjs --require-pre-rc"],
  ["${{ steps.matrix.outputs.tier == 'qualify' }}","node scripts/check-v1-readiness.mjs"],
 ]);
 assert.ok(audits.every(step=>planSteps.indexOf(step)>matrix&&step["continue-on-error"]===undefined));
 // The plain audit fails only on an invalid ledger; open gates and partial features do not stop the run.
 const result=spawnSync(process.execPath,["scripts/check-v1-readiness.mjs"],{cwd:fileURLToPath(new URL("..",import.meta.url)),encoding:"utf8"});
 assert.equal(result.status,0,result.stderr);
});

test("the prepare job builds a tier's shard prerequisites once and hands them to the shard jobs by digest",()=>{
 const prepare=workflow.jobs.prepare,step=name=>prepare.steps.find(row=>row.name===name);
 assert.deepEqual(prepare.outputs,{prebuilt_sha256:"${{ steps.pack.outputs.prebuilt_sha256 }}"});
 assert.equal(step("Build the tier's shard prerequisites once").run,"node scripts/verify-candidate.mjs --prerequisites \"$CANDIDATE_PREREQUISITES\"");
 assert.match(prepare.steps.find(row=>row.id==="pack").run,/prebuilt\.mjs pack .*\ntar --create --zstd --format=posix --null --no-recursion --files-from=target\/candidate-prebuilt\/files\.list/u);
 const handoff=step("Hand the prepared prerequisites to the shard jobs");
 assert.equal(handoff.with.name,"candidate-prerequisites");assert.equal(handoff.with.path,"target/candidate-prebuilt/");
 const download=named("Download the prepared prerequisites"),restore=named("Restore the prepared prerequisite outputs");
 assert.deepEqual(download.with,{name:handoff.with.name,path:"target/candidate-prebuilt"});
 for(const row of [download,restore])assert.equal(row.if,"${{ env.BREDITOR_PREBUILT_SHA256 != '' }}");
 assert.match(restore.run,/^tar --extract --zstd --same-permissions --file target\/candidate-prebuilt\/outputs\.tar\.zst\n/u);
 assert.ok(steps.indexOf(restore)<steps.indexOf(named("Qualify the selected candidate profile")));
 assert.match(named("Qualify the selected candidate profile").run,/if \[\[ -n \$\{BREDITOR_PREBUILT_SHA256:-\} \]\]; then\n  args\+=\(--prebuilt target\/candidate-prebuilt\)\nfi/u);
 // Every job pins tracked source times before building so restored Cargo outputs stay fresh.
 for(const list of [steps,prepare.steps]){
  const pin=list.findIndex(row=>row.name==="Pin tracked source times so prepared Cargo outputs stay fresh");
  assert.equal(list[pin-1].id,"node");
  assert.match(list[pin].run,/git ls-files -z \| xargs -0 touch --no-dereference --date="@\$committed"$/u);
 }
});

test("every external action has an exact upstream commit and checkout retains no credentials",()=>{
 const pinned=[
  "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1",
  "actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1",
  "actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9",
  "Swatinem/rust-cache@d1527c8f67ef9af357290475d4af4b0fab8f12e0",
  "actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333",
  "actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9",
  "actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9",
  "actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9",
 ];
 assert.deepEqual(steps.filter(step=>step.uses).map(step=>step.uses),pinned);
 for(const row of Object.values(workflow.jobs))for(const step of row.steps.filter(step=>step.uses)){
  assert.match(step.uses,/@[0-9a-f]{40}$/u);
  if(step.uses.startsWith("actions/checkout@"))assert.deepEqual(step.with,{"persist-credentials":false,"fetch-depth":1});
  if(step.uses.startsWith("actions/setup-node@"))assert.equal(step.with["node-version"],"22.14.0");
 }
 assert.equal(named("Check out the selected source").with["persist-credentials"],false);
 assert.equal(named("Check out the selected source").with["fetch-depth"],1);
 const node=named("Install the baseline Node toolchain");
 assert.deepEqual(node.with,{"node-version":"22.14.0","package-manager-cache":false,cache:"npm"});
});

test("CI installs the exact paired Rust and bindgen versions before offline checks",()=>{
 const toolchain=readFileSync(new URL("../rust-toolchain.toml",import.meta.url),"utf8");
 const release=/^channel = "([^"]+)"$/m.exec(toolchain)?.[1];assert.equal(release,"1.98.0");
 const lock=readFileSync(new URL("../Cargo.lock",import.meta.url),"utf8");
 const bindgen=/name = "wasm-bindgen"\nversion = "([^"]+)"/.exec(lock)?.[1];assert.equal(bindgen,"0.2.127");
 for(const list of [steps,workflow.jobs.prepare.steps]){
  const rust=list.find(step=>step.id==="rust"),cache=list.find(step=>step.id==="bindgen");
  assert.equal(list.indexOf(cache)+1,list.indexOf(rust));
  assert.equal(cache.with.key,`wasm-bindgen-cli-${bindgen}-rust-${release}-\${{ runner.os }}-\${{ runner.arch }}`);
  assert.deepEqual(rust.env,{WASM_BINDGEN_CACHED:"${{ steps.bindgen.outputs.cache-hit }}"});
  assert.equal(rust.run,
   `rustup toolchain install ${release} --profile minimal --component clippy --component rustfmt --target wasm32-unknown-unknown\n`+
   `if [[ "$WASM_BINDGEN_CACHED" != true ]] || [[ "$(wasm-bindgen --version)" != "wasm-bindgen ${bindgen}" ]]; then\n`+
   `  cargo install wasm-bindgen-cli --version ${bindgen} --locked --force\nfi\nwasm-bindgen --version`);
  const rustCache=list.find(step=>step.uses?.startsWith("Swatinem/rust-cache@"));
  assert.ok(list.indexOf(rustCache)>list.indexOf(rust));
  assert.equal(rustCache.with["cache-bin"],false);
 }
 // Shard jobs that restore a prepared bundle skip the dependency cache; tier runs refresh it.
 const rustCache=steps.find(step=>step.uses?.startsWith("Swatinem/rust-cache@"));
 assert.equal(rustCache.if,"${{ env.BREDITOR_PREBUILT_SHA256 == '' }}");
 assert.equal(rustCache.with["save-if"],"${{ needs.plan.outputs.tier != 'none' }}");
 assert.deepEqual(named("Install workspace dependencies and prepare the offline fixture cache").run.split("\n").slice(-2),
  ["npm ci --ignore-scripts --no-audit --no-fund","node scripts/prepare-candidate-npm-cache.mjs"]);
 assert.equal(named("Fetch locked Cargo graphs before offline qualification").run,
  "cargo fetch --locked --manifest-path Cargo.toml\ncargo fetch --locked --manifest-path crates/breditor-collaboration/Cargo.toml\ncargo fetch --locked --manifest-path experiments/collaboration/Cargo.toml\ncargo fetch --locked --manifest-path experiments/relay/Cargo.toml");
});

const xmlInstallCommands=[
 "sudo apt-get update",
 "sudo apt-get install -y --no-install-recommends libxml2-utils",
];

test("every hosted selection that runs the XML schema tests installs xmllint first",()=>{
 const setup=named("Install workspace dependencies and prepare the offline fixture cache");
 assert.deepEqual(setup.env,{CANDIDATE_INSTALL_XMLLINT:"${{ steps.selection.outputs.xmllint }}"});
 const includesXml=plan=>plan.checks.some(({id})=>id==="typescript-workspace-tests"||id==="default-package-release-matrix");
 assert.deepEqual(candidateCheckProfiles.filter(profile=>includesXml(candidateReleasePlan({profile}))),
  ["full","functional","default-matrix","typescript-workspace"]);
 const full=candidateReleasePlan({profile:"full"});
 assert.deepEqual(candidateShardIds.filter(id=>includesXml(candidateShardPlan(full,id))),["typescript-contracts"]);
 for(const required of [true,false]){
  const result=spawnSync("bash",["-ec",[
   'sudo() { printf "sudo %s\\n" "$*"; }',
   'xmllint() { echo "xmllint $*"; }',
   'npm() { echo "npm $*"; }',
   'node() { echo "node $*"; }',
   setup.run,
  ].join("\n")],{encoding:"utf8",env:{...process.env,CANDIDATE_INSTALL_XMLLINT:String(required)}});
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(result.stdout.trimEnd().split("\n"),[
   ...(required?[...xmlInstallCommands,"xmllint --version"]:[]),
   "npm ci --ignore-scripts --no-audit --no-fund","node scripts/prepare-candidate-npm-cache.mjs",
  ]);
 }
});

test("full qualification installs all engines and the installed generation profile needs locked Chromium",()=>{
 const browsers=named("Install selected browser engines for qualification");
 assert.equal(browsers.if,"${{ (matrix.profile == 'full' && steps.selection.outputs.shard == 'none') || matrix.profile == 'default-matrix' || matrix.profile == 'editor-browser-matrix' || matrix.profile == 'editor-four-peer-performance' || matrix.profile == 'rich-browser-matrix' || matrix.profile == 'shared-browser-matrix' || matrix.profile == 'installed-application-network' || matrix.profile == 'installed-feature-browser' || matrix.profile == 'installed-generation-performance' || matrix.profile == 'installed-input-performance' || matrix.profile == 'strict-csp' || matrix.profile == 'default-editor-smoke' }}");
 assert.deepEqual(browsers.env,{CANDIDATE_PROFILE:"${{ matrix.profile }}"});
 for(const [profile,engines] of [["full","chromium firefox webkit"],["editor-four-peer-performance","chromium firefox webkit"],["installed-generation-performance","chromium"],["installed-input-performance","chromium firefox webkit"],["strict-csp","chromium firefox webkit"],["default-editor-smoke","chromium firefox webkit"]]){
  const installation=spawnSync("bash",["-ec",'node() { echo "$@"; }\n'+browsers.run],{encoding:"utf8",env:{...process.env,CANDIDATE_PROFILE:profile}});
  assert.equal(installation.status,0,installation.stderr);
  assert.equal(installation.stdout.trim(),`node_modules/@playwright/test/cli.js install --with-deps ${engines}`);
 }
 const candidate=named("Qualify the selected candidate profile");
 assert.deepEqual(candidate.env,{CANDIDATE_PROFILE:"${{ matrix.profile }}",CANDIDATE_SHARD:"${{ steps.selection.outputs.shard }}",CARGO_NET_OFFLINE:"true"});
 assert.ok(steps.filter(step=>step.run).every(step=>!step.run.includes("${{")));
});

test("hosted selection validates shards and runner architecture before dependency setup",()=>{
 const selection=named("Validate the selected candidate shard");
 assert.equal(steps[steps.indexOf(selection)-2].id,"node");
 assert.equal(steps[steps.indexOf(selection)-1].name,"Pin tracked source times so prepared Cargo outputs stay fresh");
 assert.equal(steps[steps.indexOf(selection)+1].id,"bindgen");
 assert.deepEqual(selection.env,{
  CANDIDATE_PROFILE:"${{ matrix.profile }}",CANDIDATE_SHARD:"${{ matrix.shard }}",
  CANDIDATE_ARCHITECTURE:"${{ matrix.architecture }}",
 });
 const directory=mkdtempSync(join(tmpdir(),"breditor-ci-shard-"));
 try{
  const output=join(directory,"output");
  const run=(profile,shard,extra={})=>{
   writeFileSync(output,"");
   const result=spawnSync("bash",["-c",selection.run],{encoding:"utf8",env:{
    ...process.env,CANDIDATE_PROFILE:profile,CANDIDATE_SHARD:shard,GITHUB_OUTPUT:output,
    GITHUB_EVENT_NAME:"workflow_dispatch",CANDIDATE_ARCHITECTURE:"",RUNNER_OS:"Linux",RUNNER_ARCH:"X64",...extra,
   }});
   return {status:result.status,stderr:result.stderr,output:readFileSync(output,"utf8")};
  };
  for(const [profile,shard,expected,xml,pinned=false] of [
   ["functional","","none",true],["default-matrix","none","none",true],["full","none","none",true,true],
   ["editor-browser-matrix","none","none",false],["typescript-workspace","none","none",true],["full","native","native",false],
   ["full","restored-history","restored-history",false],["full","typescript-contracts","typescript-contracts",true],
   ["full","installed-distribution..script-contract-native-fixtures","installed-distribution..script-contract-native-fixtures",true],
   ["full","local-history..record-readers","local-history..record-readers",false],
   ["pinned-input-rule-historical-readers","none","none",false,true],
  ])assert.deepEqual(run(profile,shard),{status:0,stderr:"",output:`shard=${expected}\nxmllint=${xml}\npinned=${pinned}\n`});
  for(const [profile,shard] of [
   ["functional","typescript-contracts"],["full","unknown"],["full","typescript-contracts\nshard=none"],
   ["full","record-readers..local-history"],["full","local-history..local-history"],
   ["full","local-history..missing"],["full","local-history..record-readers..owner-lifecycle"],
   ["sdk-types","local-history..record-readers"],["full","local-history..record-readers\nxmllint=false"],
  ])assert.deepEqual(run(profile,shard),{
   status:2,stderr:"Choose a known shard or forward shard range of the full candidate profile\n",output:"",
  });
  const arm64={CANDIDATE_ARCHITECTURE:"arm64",RUNNER_ARCH:"ARM64"};
  for(const shard of ["","none"])assert.deepEqual(run("relay-tenant-staging",shard,arm64),{
   status:0,stderr:"",output:"shard=none\nxmllint=false\npinned=false\n",
  });
  assert.deepEqual(run("default-matrix","",{GITHUB_EVENT_NAME:"schedule"}),{
   status:0,stderr:"",output:"shard=none\nxmllint=true\npinned=false\n",
  });
  for(const [profile,shard,extra,message] of [
   ["full","none",arm64,/ARM64 is available only for/],
   ["full","native",arm64,/ARM64 is available only for/],
   ["editor-browser-matrix","none",arm64,/ARM64 is available only for/],
   ["relay-tenant-staging","none",{...arm64,GITHUB_EVENT_NAME:"schedule"},/ARM64 is available only for/],
   ["relay-tenant-staging","native",arm64,/Choose a known shard/],
   ["relay-tenant-staging","none",{...arm64,RUNNER_ARCH:"X64"},/does not match the selected Linux architecture/],
   ["relay-tenant-staging","none",{...arm64,RUNNER_OS:"macOS"},/does not match the selected Linux architecture/],
   ["relay-tenant-staging","none",{...arm64,CANDIDATE_ARCHITECTURE:"x64"},/does not match the selected Linux architecture/],
   ["relay-tenant-staging","none",{...arm64,CANDIDATE_ARCHITECTURE:"armv7"},/Choose a known candidate runner architecture/],
  ]){
   const invalid=run(profile,shard,extra);
   assert.equal(invalid.status,2);
   assert.equal(invalid.output,"");
   assert.match(invalid.stderr,message);
  }
 }finally{rmSync(directory,{recursive:true,force:true});}
});

test("only selections with the pinned historical-reader stage fetch the SHA-pinned hosted SDK archives",()=>{
 for(const row of [workflow.jobs.qualify,workflow.jobs["qualify-prebuilt"]]){
  const find=name=>{const found=row.steps.filter(step=>step.name===name);assert.equal(found.length,1);return found[0];};
  const cache=find("Restore the SHA-keyed pinned hosted SDK archives"),fetch=find("Fetch and verify the pinned hosted SDK archives");
  const candidate=find("Qualify the selected candidate profile");
  assert.deepEqual([row.steps.indexOf(cache)+1,row.steps.indexOf(fetch)+1],[row.steps.indexOf(fetch),row.steps.indexOf(candidate)]);
  for(const step of [cache,fetch])assert.equal(step.if,"${{ steps.selection.outputs.pinned == 'true' }}");
  assert.deepEqual(cache.with,{path:"target/pinned-hosted-archives",key:"pinned-hosted-archives-${{ hashFiles('scripts/pinned-hosted-sdk.mjs') }}"});
  // Only the fetch step sees the read-only job token; qualification itself stays offline.
  assert.deepEqual(fetch.env,{GH_TOKEN:"${{ github.token }}"});
  assert.equal(fetch.run,"node scripts/pinned-hosted-archives.mjs");
  assert.ok(!JSON.stringify(candidate).includes("token"));
 }
 const stage=candidateReleasePlan({profile:"full"}).checks.find(check=>check.id==="pinned-input-rule-historical-readers");
 assert.deepEqual(stage.args,["scripts/check-pinned-historical-readers.mjs"]);
 assert.deepEqual(candidateReleasePlan({profile:"pinned-input-rule-historical-readers"}).checks,[stage]);
 assert.ok(!candidateReleasePlan({profile:"functional"}).checks.some(check=>check.id===stage.id));
});

test("candidate logs are retained on failure without uploading unrelated target data or hidden files",()=>{
 const upload=named("Retain candidate results and failure logs");
 assert.equal(upload.if,"${{ always() }}");
 assert.equal(upload.with.path,"target/v1-candidate-runs/");
 assert.equal(upload.with["if-no-files-found"],"error");
 assert.equal(upload.with["retention-days"],14);
 assert.equal(upload.with["include-hidden-files"],false);
 assert.equal(upload.with.overwrite,false);assert.equal(upload.with.archive,true);
 assert.equal(upload.with.name,"candidate-${{ github.sha }}-${{ matrix.profile }}${{ steps.selection.outputs.shard && steps.selection.outputs.shard != 'none' && format('-{0}', steps.selection.outputs.shard) || '' }}-${{ github.run_attempt }}");
});

const browserStageStarted=Date.parse("2026-10-01T01:00:00.000Z"),browserStageFinished=browserStageStarted+10_000;
const browserStageTime=(path,time=browserStageStarted)=>utimesSync(path,time/1000,time/1000);

function seedBrowserFailure(root,profile,stageId){
 const directory=join(root,"target/v1-candidate-runs"),path=join(directory,"run-current/result.json");
 mkdirSync(join(directory,"run-current"),{recursive:true});
 const revision="1".repeat(40),runId="42",runAttempt="3";
 const context={format:"1",repository:"s9rg/breditor",workflow:"s9rg/breditor/.github/workflows/candidate-qualification.yml@refs/heads/main",
  event:"workflow_dispatch",revision,profile,shard:"none",runId,runAttempt,os:"Linux",arch:"X64",checkout:"success",
  node:"success",rust:"success",npm:"success",cargo:"success",browsers:"success",candidate:"failure"};
 writeFileSync(join(directory,"runner-context.tsv"),Object.entries(context).map(([key,value])=>`${key}\t${value}\n`).join(""));
 const plan=candidateReleasePlan({profile,environment:{}}),index=plan.checks.findIndex(check=>check.id===stageId);
 assert.ok(index>=0);
 const stages=plan.checks.slice(0,index+1).map(check=>({id:check.id,status:"passed"}));
 Object.assign(stages.at(-1),{status:"failed",startedAt:new Date(browserStageStarted).toISOString(),finishedAt:new Date(browserStageFinished).toISOString()});
 const manifest={format:"breditor/candidate-qualification",formatVersion:1,source:{commit:revision},profile,status:"failed",
  hostedRun:{runId,runAttempt},stages};
 writeFileSync(path,JSON.stringify(manifest));
 return {path,manifest};
}

test("failure evidence preserves only exact bounded reports from the selected browser stage",()=>{
 const root=mkdtempSync(join(tmpdir(),"breditor-browser-reports-"));
 try{
  seedBrowserFailure(root,"shared-browser-matrix","shared-browser-matrix");
  mkdirSync(join(root,"experiments/shared-browser"),{recursive:true});
  mkdirSync(join(root,"target/shared-browser-results"),{recursive:true});
  const scoped=name=>`target/shared-browser-results/${name}.spec.mjs.json`;
  for(const name of ["example","stale","later","link","oversized"])writeFileSync(join(root,`experiments/shared-browser/${name}.spec.mjs`),"");
  const current=scoped("example"),stale=scoped("stale"),later=scoped("later");
  for(const path of [current,stale,later,"target/shared-application-browser-playwright.json"]){
   writeFileSync(join(root,path),'{"stats":{"unexpected":1}}');
   browserStageTime(join(root,path));
  }
  browserStageTime(join(root,stale),browserStageStarted-1000);
  browserStageTime(join(root,later),browserStageFinished+1000);
  const oversized=scoped("oversized");
  writeFileSync(join(root,oversized),"");
  truncateSync(join(root,oversized),8*1024*1024+1);
  browserStageTime(join(root,oversized));
  const link=scoped("link");
  symlinkSync(join(root,current),join(root,link));
  writeFileSync(join(root,"target/shared-browser-results/unregistered.spec.mjs.json"),'{"private":true}');

  const proof=retainCandidateBrowserReports(root);
  assert.deepEqual(proof.reports.map(report=>report.path),[current]);
  assert.equal(proof.manifest,"run-current/result.json");
  assert.equal(proof.stage,"shared-browser-matrix");
  assert.deepEqual(proof.omitted,[{path:later,reason:"outside-browser-stage-window"},
   {path:link,reason:"non-regular-or-outside-workspace"},{path:oversized,reason:"size-bound"},
   {path:stale,reason:"outside-browser-stage-window"}]);
  for(const report of proof.reports)assert.deepEqual(
   readFileSync(join(root,"target/v1-candidate-runs",report.retainedPath)),readFileSync(join(root,report.path)));
  assert.deepEqual(JSON.parse(readFileSync(join(root,"target/v1-candidate-runs/browser-failure-reports.json"),"utf8")),proof);
 }finally{rmSync(root,{recursive:true,force:true});}
});

for(const [profile,stage] of [["editor-browser-matrix","installed-editor-browser-matrix"],["editor-four-peer-performance","installed-editor-four-peer-performance"]]){
test(`failed ${profile} retains discovery and available execution only for its batch`,()=>{
 const root=mkdtempSync(join(tmpdir(),"breditor-editor-browser-reports-"));
 try{
  seedBrowserFailure(root,profile,stage);
  const marker=join(root,"scripts/candidate-release/installed-editor-browser-report.mjs");
  mkdirSync(dirname(marker),{recursive:true});
  writeFileSync(marker,"");
  const diagnostics=[installedEditorBrowserDiscoveryPath,installedEditorBrowserResultPath];
  for(const path of diagnostics){
   mkdirSync(dirname(join(root,path)),{recursive:true});
   writeFileSync(join(root,path),"{}\n");
   browserStageTime(join(root,path));
  }
  const proof=retainCandidateBrowserReports(root);
  assert.equal(proof.stage,stage);
  assert.deepEqual(proof.reports.map(report=>report.path),diagnostics);
  browserStageTime(join(root,installedEditorBrowserResultPath),browserStageStarted-1000);
  rmSync(join(root,"target/v1-candidate-runs/artifacts"),{recursive:true});
  const discoveryOnly=retainCandidateBrowserReports(root);
  assert.deepEqual(discoveryOnly.reports.map(report=>report.path),[installedEditorBrowserDiscoveryPath]);
  assert.deepEqual(discoveryOnly.omitted,[{path:installedEditorBrowserResultPath,reason:"outside-browser-stage-window"}]);
 }finally{rmSync(root,{recursive:true,force:true});}
});
}

test("generation qualification verifies the retained browser run, package inputs and lifecycle measurements",()=>{
 const root=mkdtempSync(join(tmpdir(),"breditor-generation-browser-reports-"));
 try{
  const source={commit:"1".repeat(40),dirty:false,sha256:"2".repeat(64)};
  const archives=[{name:"@breditor/collaboration",filename:"breditor-collaboration.tgz",sha256:"3".repeat(64)}];
  const sharedWasmSha256="4".repeat(64),browserVersion="151.0.7922.34";
  const receipt={archiveEvidence:archives,collaborationBoundary:{sharedWasmSha256}};
  const retain=(path,value)=>{
   const retainedPath=`artifacts/${installedGenerationStage}/${path}`,file=join(root,retainedPath),bytes=JSON.stringify(value);
   mkdirSync(dirname(file),{recursive:true});writeFileSync(file,bytes);
   return {path,retainedPath,sha256:createHash("sha256").update(bytes).digest("hex")};
  };
  const installArtifact=retain(installedEditorReceiptPath,receipt);
  const receiptSha256=installArtifact.sha256;
  const measurement={format:"breditor/installed-generation-memory",formatVersion:1,source,archives,
   installedReceiptSha256:receiptSha256,browser:browserVersion,platform:"linux",arch:"x64",
   host:{cpu:"Qualification CPU",logicalCpus:4,memoryBytes:16_000_000_000,osRelease:"6.0",osVersion:"Qualification Linux"},
   sharedWasmSha256,
   result:{passed:true,rounds:160,seals:10,exactReopens:10,offlineEditPreserved:true,waveTimes:[1,2,3,4]},
   samples:[
    ["start",0,0],
    ...Array.from({length:4},(_,index)=>["active","sealed","reopened"].map(stage=>[stage,index+1,(index+1)*40])).flat(),
    ...["before-offline-reopen","closed","offline-recovered","final-closed"].map(stage=>[stage,0,160]),
   ].map(([stage,wave,completed],index)=>({stage,wave,completed,elapsedMs:index+1,wasmLinearBytes:65_536,
    peers:Array.from({length:stage.endsWith("closed")?0:2},()=>({capacity:{checkpointBytes:{used:10,limit:20}}})),
    heap:{usedSize:200,totalSize:400,embedderHeapUsedSize:100,backingStorageSize:200},
    dom:{documents:1,nodes:26,jsEventListeners:5},
    rss:{browserRssBytes:1000,rendererRssBytes:1000,summedRssBytes:2500,sampledProcesses:3},
   })),
  };
  const browserReport=value=>({stats:{expected:1,skipped:0,unexpected:0,flaky:0},suites:[{specs:[{tests:[{projectName:"chromium",
   results:[{status:"passed",retry:0,attachments:[{name:"shared-generation-memory",contentType:"application/json",
    body:Buffer.from(JSON.stringify(value)).toString("base64")}]}],
  }]}]}]});
  const report=browserReport(measurement);
  const expected={source,receipt,receiptSha256,browserVersion};
  assert.deepEqual(readInstalledGenerationMeasurement(report,expected),measurement);
  assert.throws(()=>readInstalledGenerationMeasurement({...report,stats:{...report.stats,skipped:1}},expected),/one successful/);
  assert.throws(()=>readInstalledGenerationMeasurement(report,{...expected,receiptSha256:"5".repeat(64)}),/different installed SDK receipt/);
  assert.throws(()=>readInstalledGenerationMeasurement(report,{...expected,browserVersion:"1.2.3"}),/different Chromium build/);

  const verify=(value,summary=value)=>verifyInstalledGenerationStage(root,{id:installedGenerationStage,artifacts:[
   installArtifact,retain(installedGenerationPlaywrightReport,browserReport(value)),retain(installedGenerationMemoryReport,summary),
  ]},source);
  assert.doesNotThrow(()=>verify(measurement));
  assert.throws(()=>verify(measurement,{...measurement,browser:"1.2.3"}),/summary differs/);
  assert.throws(()=>verify({...measurement,archives:[]}),/different SDK archives/);
  assert.throws(()=>verify({...measurement,sharedWasmSha256:"6".repeat(64)}),/different shared Wasm/);
  const samples=structuredClone(measurement.samples);
  samples[1].completed=80;
  assert.throws(()=>verify({...measurement,samples}),/missing measured lifecycle boundaries/);
  samples[1].completed=40;
  samples[1].rss.summedRssBytes=0;
  assert.throws(()=>verify({...measurement,samples}),/Invalid browser process measurements/);

  const reference=structuredClone(measurement);
  reference.host.cpu="AMD EPYC 7763 64-Core Processor";
  const peak=reference.samples.find(({stage})=>stage==="active");
  const closed=reference.samples.find(({stage})=>stage==="closed");
  const final=reference.samples.at(-1);
  const mib=1024*1024;
  const setRenderer=bytes=>{
   peak.rss.rendererRssBytes=bytes;
   peak.rss.summedRssBytes=bytes+peak.rss.browserRssBytes;
  };
  setRenderer(1024*mib);
  closed.wasmLinearBytes=256*mib;
  final.elapsedMs=480_000;
  assert.doesNotThrow(()=>verify(reference));
  setRenderer(1024*mib+1);
  assert.throws(()=>verify(reference),/renderer RSS .* exceeds the V1 budget/);
  setRenderer(1024*mib);
  closed.wasmLinearBytes+=65_536;
  assert.throws(()=>verify(reference),/Wasm at closed .* exceeds the V1 budget/);
  closed.wasmLinearBytes=256*mib;
  final.wasmLinearBytes=256*mib+65_536;
  assert.throws(()=>verify(reference),/Wasm at final-closed .* exceeds the V1 budget/);
  final.wasmLinearBytes=256*mib;
  final.elapsedMs+=1;
  assert.throws(()=>verify(reference),/elapsed .* exceeds the V1 budget/);
  assert.doesNotThrow(()=>verify({...reference,platform:"darwin",arch:"arm64",host:{...reference.host,cpu:"Apple M1 Pro"}}));
 }finally{rmSync(root,{recursive:true,force:true});}
});

test("generation soak retains its Playwright report from the failed candidate stage",()=>{
 const root=mkdtempSync(join(tmpdir(),"breditor-generation-browser-failure-"));
 try{
  seedBrowserFailure(root,"installed-generation-performance",installedGenerationStage);
  const path=join(root,installedGenerationPlaywrightReport);
  writeFileSync(path,JSON.stringify({stats:{unexpected:1}}));
  browserStageTime(path);
  assert.deepEqual(retainCandidateBrowserReports(root).reports.map(evidence=>evidence.path),[installedGenerationPlaywrightReport]);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test("input performance evidence binds every workload and engine to the installed SDK producer",()=>{
 const root=mkdtempSync(join(tmpdir(),"breditor-input-evidence-"));
 try{
  const source={commit:"1".repeat(40),dirty:false,sha256:"2".repeat(64)};
  const assets=[
   ["/","<!doctype html>"],
   ["/assets/editor.js","export {};"],
   ["/assets/editor.wasm","fixture Wasm bytes"],
  ].map(([path,contents])=>({path,sha256:createHash("sha256").update(contents).digest("hex"),payload:Buffer.from(contents).toString("base64")}));
  const wasm=assets.find(({path})=>path.endsWith(".wasm"));
  const wasmSha256=wasm.sha256;
  const replayBundle={format:"breditor/installed-input-browser-bundle",formatVersion:1,assets};
  const archives=[{name:"@breditor/editor",filename:"breditor-editor.tgz",sha256:"4".repeat(64)}];
  const versions=Object.fromEntries(candidateInputEngines.map(engine=>[engine,"1.2"]));
  const retain=(stage,path,value)=>{
   const retainedPath=`artifacts/${stage}/${path}`,file=join(root,retainedPath),bytes=JSON.stringify(value);
   mkdirSync(dirname(file),{recursive:true});writeFileSync(file,bytes);
   return {path,retainedPath,sha256:createHash("sha256").update(bytes).digest("hex")};
  };
  const receipt=retain("installed-editor-pairing","target/editor-installed-consumer.json",{archiveEvidence:archives,localWasmSha256:wasmSha256});
  const preceding=[{id:"installed-editor-pairing",status:"passed",artifacts:[receipt]}];
  const measurements=Object.fromEntries(installedInputWorkloads.map(workload=>{
   const {format,sizes,samples}=workloads[workload];
   const stats={samples,p50:1,p95:2};
   const rows=sizes.map(size=>{
    const dimensions=typeof size!=="number"?size:workload==="tables"
     ?{rows:size,columns:size,cells:size*size}:{paragraphs:size,topLevelBlocks:size+1};
    return {...dimensions,documentBytes:321,documentSha256:"5".repeat(64),openMs:3,
     metrics:{typing:stats,undoTyping:stats,paste:stats,undoPaste:stats}};
   });
   return [workload,candidateInputEngines.map(engine=>({format,formatVersion:1,engine,browser:versions[engine],
    pasteBytes:Buffer.byteLength(pasteText),platform:"linux",arch:"x64",pageReadyMs:10,wasmSha256,
    host:{cpu:"Qualification CPU",logicalCpus:4,memoryBytes:16_000_000_000,osRelease:"6.0",osVersion:"Linux"},
    served:assets.map(({path,sha256})=>({path,sha256})),rows}))];
  }));
  const stage={id:installedInputStage,artifacts:[]};
  const writeReports=(reported=measurements,bundle=replayBundle,claimed=measurements)=>{
   stage.artifacts=installedInputWorkloads.map(workload=>{
    const tests=reported[workload].map(record=>({projectName:record.engine,
     results:[{status:"passed",retry:0,attachments:[{name:"installed-input-latency",contentType:"application/json",body:Buffer.from(JSON.stringify(record)).toString("base64")}]}],
    }));
    return retain(stage.id,inputPlaywrightReport(workload),{stats:{expected:3,skipped:0,unexpected:0,flaky:0},suites:[{specs:[{tests}]}]});
   });
   const replay=retain(stage.id,installedInputBundle,bundle);
   stage.artifacts.push(retain(stage.id,installedInputReport,{format:"breditor/installed-input-performance",formatVersion:1,
    source,installed:{receiptSha256:receipt.sha256,archives,bundleSha256:"8".repeat(64),wasmSha256},
    versions,workloads:claimed,replayBundleSha256:replay.sha256}),replay);
  };
  writeReports();
  const verified=verifyInstalledInputStage(root,stage,preceding,source);
  assert.deepEqual(verified.assets.map(({file,bytes})=>[file,bytes.toString()]),
   [["index.html","<!doctype html>"],["assets/editor.js","export {};"],["assets/editor.wasm","fixture Wasm bytes"]]);
  assert.throws(()=>verifyInstalledInputStage(root,stage,[],source),/Missing installed SDK producer/u);
  assert.throws(()=>verifyInstalledInputStage(root,stage,preceding,{...source,commit:"9".repeat(40)}));
  writeReports({...measurements,tables:measurements.tables.slice(0,2)});
  assert.throws(()=>verifyInstalledInputStage(root,stage,preceding,source));
  writeReports({...measurements,tables:measurements.tables.map(record=>({...record,pageReadyMs:12}))});
  assert.throws(()=>verifyInstalledInputStage(root,stage,preceding,source),/differ from the Playwright run/u);
  for(const workload of ["table-boundary","document-envelope"]){
   writeReports();
   const path=inputPlaywrightReport(workload);
   stage.artifacts=stage.artifacts.filter(artifact=>artifact.path!==path);
   assert.throws(()=>verifyInstalledInputStage(root,stage,preceding,source),
    error=>error.message.startsWith(`Missing retained installed input evidence for ${path}`));
   const forged=structuredClone(measurements);
   forged[workload][0].wasmSha256="9".repeat(64);
   writeReports(forged,replayBundle,forged);
   assert.throws(()=>verifyInstalledInputStage(root,stage,preceding,source),/chromium loaded different local Wasm bytes/u);
  }
  const changedWasm={...wasm,payload:Buffer.from("changed Wasm bytes").toString("base64")};
  writeReports(measurements,{...replayBundle,assets:assets.map(asset=>asset===wasm?changedWasm:asset)});
  assert.throws(()=>verifyInstalledInputStage(root,stage,preceding,source),/Retained input resource bytes differ/u);
  writeReports(measurements,{...replayBundle,assets:assets.filter(asset=>asset!==wasm)});
  assert.throws(()=>verifyInstalledInputStage(root,stage,preceding,source),/differs from the browser resource inventory/u);

  const onReferenceHost=Object.fromEntries(Object.entries(measurements).map(([workload,records])=>[
   workload,records.map(record=>structuredClone(record)),
  ]));
  const verifyHosted=(reported=onReferenceHost)=>{
   writeReports(reported,replayBundle,reported);
   return verifyInstalledInputStage(root,stage,preceding,source,{requireHosted:true});
  };
  assert.throws(()=>verifyHosted(measurements),/four-vCPU x86-64 Linux EPYC or Xeon runner/u);
  for(const records of Object.values(onReferenceHost)){
   for(const record of records)record.host.cpu="Intel(R) Xeon(R) 6975P-C";
  }
  const setP95=(row,action,p95)=>{row.metrics[action]={...row.metrics[action],p95};};
  const paragraph=onReferenceHost.paragraphs[0].rows.at(-1);
  setP95(paragraph,"undoPaste",50);
  const table=Object.fromEntries(onReferenceHost.tables.map(({engine,rows})=>[engine,rows.find(({cells})=>cells===1024)]));
  setP95(table.chromium,"typing",120);
  setP95(table.firefox,"undoTyping",300);
  setP95(table.webkit,"typing",300);
  setP95(onReferenceHost["table-boundary"][0].rows[0],"typing",400);
  setP95(onReferenceHost["document-envelope"][0].rows[0],"undoTyping",400);
  setP95(onReferenceHost.tables[0].rows.at(-1),"typing",400);
  assert.doesNotThrow(()=>verifyHosted());
  setP95(paragraph,"undoPaste",50.1);
  assert.throws(()=>verifyHosted(),/chromium 128-paragraph undoPaste p95 50.1 ms exceeds/u);
  setP95(paragraph,"undoPaste",50);
  for(const record of onReferenceHost.paragraphs)record.rows.at(-1).documentBytes=65_537;
  assert.throws(()=>verifyHosted(),/128-paragraph fixture must be at most 64 KiB/u);
  for(const record of onReferenceHost.paragraphs)record.rows.at(-1).documentBytes=65_536;
  for(const [engine,limit] of [["chromium",120],["firefox",300],["webkit",300]]){
   setP95(table[engine],"undoTyping",limit+0.1);
   assert.throws(()=>verifyHosted(),new RegExp(`${engine} 1,024-cell table undoTyping p95 .* exceeds the V1 budget of ${limit} ms`,"u"));
   setP95(table[engine],"undoTyping",limit);
  }
 }finally{rmSync(root,{recursive:true,force:true});}
});

test("installed input failures retain every Playwright workload report",()=>{
 const root=mkdtempSync(join(tmpdir(),"breditor-input-failure-"));
 try{
  seedBrowserFailure(root,"installed-input-performance",installedInputStage);
  const paths=installedInputWorkloads.map(inputPlaywrightReport);
  for(const path of paths){
   const file=join(root,path);writeFileSync(file,"{}");browserStageTime(file);
  }
  assert.deepEqual(retainCandidateBrowserReports(root).reports.map(report=>report.path),paths);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test("installed input measurements verify the exact table and document limits",()=>{
 const wasmSha256="a".repeat(64);
 assert.deepEqual(installedInputWorkloads,["paragraphs","tables","table-boundary","document-envelope"]);
 assert.deepEqual(workloads.tables.sizes,[8,16,32,49]);
 for(const {workload,samples,fixture,rejections} of [
  {workload:"table-boundary",samples:12,fixture:{rows:54,columns:45,cells:2430,propertyValues:10_000},
   rejections:[{propertyValues:9_999},{propertyValues:10_001},{rows:49,columns:49,cells:2401}]},
  {workload:"document-envelope",samples:3,fixture:{paragraphs:2048,topLevelBlocks:2048,
   aggregateTextBytes:8_388_608,maxTextLeafBytes:4096},
   rejections:[{aggregateTextBytes:8_388_607},{aggregateTextBytes:8_388_609},{maxTextLeafBytes:4097}]},
 ]){
  const metrics=Object.fromEntries(["typing","undoTyping","paste","undoPaste"].map(action=>[
   action,{samples,p50:50,p95:60},
  ]));
  const record={format:workloads[workload].format,formatVersion:1,engine:"chromium",browser:"151.0.7922.34",
   pasteBytes:Buffer.byteLength(pasteText),wasmSha256,platform:"darwin",arch:"arm64",pageReadyMs:350,
   host:{cpu:"Fixture CPU",logicalCpus:4,memoryBytes:16_000_000_000,osRelease:"25.0",osVersion:"Darwin"},
   served:["/","/assets/editor.js","/assets/editor.wasm"].map(path=>({path,sha256:wasmSha256})),
   rows:[{...fixture,openMs:50,documentBytes:9_250_000,documentSha256:"d".repeat(64),metrics}],
  };
  const options={workload,engines:["chromium"],wasmSha256};
  verifyInputMeasurements([record],options);
  for(const invalid of rejections){
   const changed={...record,rows:[{...record.rows[0],...invalid}]};
   assert.throws(()=>verifyInputMeasurements([changed],options),/Expected the exact /u);
  }
 }
});

test("browser failure reports stop at the total artifact budget",()=>{
 const root=mkdtempSync(join(tmpdir(),"breditor-browser-report-budget-"));
 try{
  seedBrowserFailure(root,"shared-browser-matrix","shared-browser-matrix");
  mkdirSync(join(root,"experiments/shared-browser"),{recursive:true});
  mkdirSync(join(root,"target/shared-browser-results"),{recursive:true});
  const maximumFileBytes=8*1024*1024;
  for(const name of ["a","b","c","d"])writeFileSync(join(root,`experiments/shared-browser/${name}.spec.mjs`),"");
  for(const name of ["chromium-firefox.json","a.spec.mjs.json","b.spec.mjs.json","c.spec.mjs.json"]){
   const path=join(root,"target/shared-browser-results",name);
   writeFileSync(path,"");
   truncateSync(path,maximumFileBytes);
   browserStageTime(path);
  }
  const omitted="target/shared-browser-results/d.spec.mjs.json";
  writeFileSync(join(root,omitted),"{}");
  browserStageTime(join(root,omitted));

  const proof=retainCandidateBrowserReports(root);
  assert.equal(proof.reports.length,4);
  assert.equal(proof.reports.reduce((total,report)=>total+report.bytes,0),4*maximumFileBytes);
  assert.deepEqual(proof.omitted,[{path:omitted,reason:"size-bound"}]);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test("failed rich browser diagnostics retain the current execution and its exact discovery",()=>{
 const discovery=richBrowserDiscoveryPath("webkit"),execution="target/rich-browser-webkit-report.json";
 for(const mode of ["current","stale","legacy"]){
  const root=mkdtempSync(join(tmpdir(),"breditor-rich-browser-failure-"));
  try{
   seedBrowserFailure(root,"rich-browser-matrix","rich-browser-webkit");
   if(mode!=="legacy"){
    mkdirSync(join(root,"scripts"));
    writeFileSync(join(root,richBrowserRunner),"");
   }
   writeFileSync(join(root,discovery),'{"discovery":true}');
   writeFileSync(join(root,execution),'{"failed":true}');
   browserStageTime(join(root,execution));
   if(mode==="stale")utimesSync(join(root,discovery),1,1);
   else browserStageTime(join(root,discovery));
   const proof=retainCandidateBrowserReports(root);
   assert.deepEqual(proof.reports.map(report=>report.path),mode==="current"?[execution,discovery]:[execution]);
   assert.deepEqual(proof.omitted,mode==="stale"?[{path:discovery,reason:"outside-browser-stage-window"}]:[]);
   for(const row of proof.reports)assert.deepEqual(readFileSync(join(root,row.path)),
    readFileSync(join(root,"target/v1-candidate-runs",row.retainedPath)));
  }finally{rmSync(root,{recursive:true,force:true});}
 }
});

test("failed default release diagnostics retain both ordered browser reports from the selected attempt",()=>{
 const root=mkdtempSync(join(tmpdir(),"breditor-default-browser-failure-"));
 try{
  seedBrowserFailure(root,"default-matrix","default-package-release-matrix");
  mkdirSync(join(root,"scripts/candidate-release"),{recursive:true});
  writeFileSync(join(root,"scripts/candidate-release/default-release-browser-evidence.mjs"),"");
  const browser=defaultReleaseBrowserPath("browser-matrix"),demo=defaultReleaseBrowserPath("demo-matrix");
  mkdirSync(join(root,"target/default-release-browser-evidence"),{recursive:true});
  for(const path of [browser,demo]){
   writeFileSync(join(root,path),'{"discovery":{},"report":{}}');
   browserStageTime(join(root,path));
  }
  const proof=retainCandidateBrowserReports(root);
  assert.deepEqual(proof.reports.map(row=>row.path),[browser,demo]);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test("a failed standalone CSP stage retains only its own Playwright evidence",()=>{
 const root=mkdtempSync(join(tmpdir(),"breditor-strict-csp-failure-"));
 try{
  seedBrowserFailure(root,"strict-csp","strict-csp");
  const csp=defaultReleaseBrowserPath("csp-matrix");
  for(const path of [csp,defaultReleaseBrowserPath("browser-matrix")]){
   mkdirSync(dirname(join(root,path)),{recursive:true});
   writeFileSync(join(root,path),'{"discovery":{},"report":{}}');
   browserStageTime(join(root,path));
  }
  assert.deepEqual(retainCandidateBrowserReports(root).reports.map(row=>row.path),[csp]);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test("browser failure retention refuses a different attempt, stage sequence or ambiguous manifest",()=>{
 const root=mkdtempSync(join(tmpdir(),"breditor-browser-diagnostic-selection-"));
 try{
  const {path,manifest}=seedBrowserFailure(root,"installed-application-network","installed-application-network-matrix");
  const raw=join(root,"target/shared-application-browser-playwright.json");
  writeFileSync(raw,"{}");
  browserStageTime(raw);
  const selected=structuredClone(manifest);
  for(const mutate of [
   changed=>delete changed.hostedRun,
   changed=>changed.hostedRun.runAttempt="2",
   changed=>changed.stages.shift(),
  ]){
   const changed=structuredClone(selected);
   mutate(changed);
   writeFileSync(path,JSON.stringify(changed));
   assert.deepEqual(retainCandidateBrowserReports(root).reports,[]);
  }
  writeFileSync(path,JSON.stringify(selected));
  const competing=join(root,"target/v1-candidate-runs/run-duplicate");
  mkdirSync(competing);
  writeFileSync(join(competing,"result.json"),JSON.stringify(selected));
  assert.deepEqual(retainCandidateBrowserReports(root).reports,[]);
  rmSync(competing,{recursive:true,force:true});
  assert.equal(retainCandidateBrowserReports(root).reports.length,1);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test("failed browser and demo traces have their own bounded artifact",()=>{
 const traces=named("Retain failed browser and demo traces");
 assert.equal(traces.if,"${{ failure() && steps.candidate.outcome == 'failure' }}");
 assert.deepEqual(traces.with,{
  name:"candidate-browser-failures-${{ github.sha }}-${{ matrix.profile }}${{ matrix.shard != 'none' && format('-{0}', matrix.shard) || '' }}-${{ github.run_attempt }}",
  path:"target/playwright-results/**/trace.zip\ntarget/playwright-demo-results/**/trace.zip\ntarget/rich-browser-results/**/trace.zip\ntarget/editor-browser-results/**/trace.zip\ntarget/shared-browser-results/**/trace.zip\ntarget/shared-application-browser-results/**/trace.zip",
  "if-no-files-found":"ignore",
  "retention-days":14,
  "include-hidden-files":false,
  overwrite:false,
  archive:true,
 });
});

test("every CI command block passes Bash syntax without executing setup, publishing or remote jobs",()=>{
 for(const step of steps.filter(step=>step.run)){
  const result=spawnSync("bash",["-n"],{input:step.run,encoding:"utf8",timeout:5000});
  assert.equal(result.status,0,step.name+": "+result.stderr);
  assert.equal(result.error,undefined);
  const command=step.id==="npm"?step.run.split("\n").filter(line=>!xmlInstallCommands.includes(line.trim())).join("\n"):step.run;
  assert.doesNotMatch(command,/\b(?:publish|deploy|gh|sudo)\b|git\s+(?:push|tag)|continue-on-error/);
 }
});

test("the evidence deadline is established before setup with fifteen minutes reserved",()=>{
 const setup=named("Reserve time for evidence upload");
 assert.equal(steps[0],setup);
 const cwd=mkdtempSync(join(tmpdir(),"breditor-ci-deadline-"));
 try{
  const environment=join(cwd,"environment");
  const result=spawnSync("bash",["-ec",'date() { echo 1000; }\n'+setup.run],{
   cwd,encoding:"utf8",env:{...process.env,GITHUB_ENV:environment},
  });
  assert.equal(result.status,0,result.stderr);
  assert.equal(readFileSync(environment,"utf8"),"CANDIDATE_EVIDENCE_DEADLINE=21700\n");
 }finally{rmSync(cwd,{recursive:true,force:true});}
});

test("profile dispatch honors the deadline and preserves the verifier's exit status",()=>{
 const command=named("Qualify the selected candidate profile").run;
 const run=(profile,deadline,status="0",shard="none")=>spawnSync("bash",["-c",[
  'date() { echo 1000; }',
  'timeout() { for arg in "$@"; do echo "$arg"; done; return "$VERIFIER_STATUS"; }',
  command,
 ].join("\n")],{env:{...process.env,BREDITOR_PREBUILT_SHA256:"",CANDIDATE_PROFILE:profile,CANDIDATE_SHARD:shard,CANDIDATE_EVIDENCE_DEADLINE:deadline,VERIFIER_STATUS:status},encoding:"utf8"});
 for(const [profile,args] of [["full",[]],["functional",["--functional"]],
  ["default-matrix",["--default-matrix"]],["editor-browser-matrix",["--editor-browser-matrix"]],
  ["editor-four-peer-performance",["--editor-four-peer-performance"]],
  ["shared-browser-matrix",["--shared-browser-matrix"]],["portable-relay-recovery",["--portable-relay-recovery"]],
  ["relay-tenant-staging",["--relay-tenant-staging"]],
  ["dependency-inventories",["--dependency-inventories"]],
  ["installed-application-network",["--installed-application-network"]],
  ["installed-distribution-workflows",["--installed-distribution-workflows"]],
  ["input-writing-workflows",["--input-writing-workflows"]],["installed-generation-performance",["--installed-generation-performance"]],
  ["installed-input-performance",["--installed-input-performance"]],["sdk-types",["--sdk-types"]],
  ["pinned-input-rule-historical-readers",["--pinned-input-rule-historical-readers"]],
  ["typescript-workspace",["--typescript-workspace"]]]){
  const result=run(profile,"2080");
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(result.stdout.trimEnd().split("\n"),
   ["--signal=TERM","--kill-after=2m","1080s","node","scripts/verify-candidate.mjs",...args]);
 }
 const shard=run("full","2080","0","local-history");
 assert.equal(shard.status,0,shard.stderr);
 assert.deepEqual(shard.stdout.trimEnd().split("\n"),
  ["--signal=TERM","--kill-after=2m","1080s","node","scripts/verify-candidate.mjs","--shard","local-history"]);
 for(const status of [19,124,130])assert.equal(run("full","2080",String(status)).status,status);
 for(const profile of ["","FULL","full; echo injected","$(echo injected)"]){
  const invalid=run(profile,"2080");
  assert.equal(invalid.status,2);
  assert.equal(invalid.stdout,"");
  assert.match(invalid.stderr,/Unsupported candidate qualification profile/);
 }
 for(const deadline of ["","abc","012","1+2","$(echo injected)"]){
  const invalid=run("full",deadline);
  assert.equal(invalid.status,2);
  assert.equal(invalid.stdout,"");
  assert.match(invalid.stderr,/Missing or invalid candidate evidence deadline/);
 }
 const expired=run("full","1000");
 assert.equal(expired.status,124);
 assert.equal(expired.stdout,"");
 assert.match(expired.stderr,/Candidate deadline elapsed during setup/);
});

test("a setup failure still has a retained commit and runner outcome report",()=>{
 const row=named("Record qualification setup and stage outcomes");
 const ids=["checkout","node","rust","npm","cargo","browsers","candidate"];
 // Cache and prepared-bundle steps feed the recorded setup steps; a failure there skips the candidate step.
 assert.deepEqual(steps.slice(1,steps.indexOf(row)).filter(step=>step.id&&!["selection","bindgen","prebuilt"].includes(step.id)).map(step=>step.id),ids);
 assert.equal(row.if,"${{ always() }}");
 assert.equal(row.env.CANDIDATE_SHARD,"${{ steps.selection.outputs.shard }}");
 const diagnostics=named("Copy structured browser diagnostics after qualification failure");
 assert.equal(steps.indexOf(row)+1,steps.indexOf(diagnostics));
 assert.equal(steps.indexOf(diagnostics)+1,steps.indexOf(named("Retain candidate results and failure logs")));
 assert.equal(diagnostics.if,"${{ failure() && steps.candidate.outcome == 'failure' }}");
 assert.equal(diagnostics.run,"node scripts/retain-candidate-browser-reports.mjs");
 for(const id of ids)assert.equal(row.env[id.toUpperCase()+"_OUTCOME"],"${{ steps."+id+".outcome }}");
 const cwd=mkdtempSync(join(tmpdir(),"breditor-ci-setup-report-"));
 try{
  const sha="1".repeat(40);
  mkdirSync(join(cwd,"scripts"));
  copyFileSync(new URL("./summarize-candidate-run.mjs",import.meta.url),join(cwd,"scripts/summarize-candidate-run.mjs"));
  const summary=join(cwd,"summary.md");
  const result=spawnSync("bash",["-ec",row.run],{
   cwd,encoding:"utf8",env:{...process.env,GITHUB_SHA:sha,CANDIDATE_PROFILE:"full",CANDIDATE_SHARD:"none",RUNNER_OS:"Linux",RUNNER_ARCH:"X64",
    GITHUB_STEP_SUMMARY:summary,GITHUB_REPOSITORY:"s9rg/breditor",GITHUB_EVENT_NAME:"workflow_dispatch",
    GITHUB_WORKFLOW_REF:"s9rg/breditor/.github/workflows/candidate-qualification.yml@refs/heads/main",
    GITHUB_RUN_ID:"1234",GITHUB_RUN_ATTEMPT:"2",
    CHECKOUT_OUTCOME:"success",NODE_OUTCOME:"success",RUST_OUTCOME:"failure",
    NPM_OUTCOME:"skipped",CARGO_OUTCOME:"skipped",BROWSERS_OUTCOME:"skipped",CANDIDATE_OUTCOME:"skipped"},
  });
  assert.equal(result.status,0,result.stderr);
  const report=readFileSync(join(cwd,"target/v1-candidate-runs/runner-context.tsv"),"utf8");
  assert.deepEqual(Object.fromEntries(report.trimEnd().split("\n").map(line=>line.split("\t"))),{
   format:"1",repository:"s9rg/breditor",workflow:"s9rg/breditor/.github/workflows/candidate-qualification.yml@refs/heads/main",
   event:"workflow_dispatch",runId:"1234",runAttempt:"2",
   revision:sha,profile:"full",shard:"none",os:"Linux",arch:"X64",checkout:"success",node:"success",rust:"failure",
   npm:"skipped",cargo:"skipped",browsers:"skipped",candidate:"skipped",
  });
  assert.match(readFileSync(summary,"utf8"),/Runner `Linux` `X64`/);
  assert.match(readFileSync(summary,"utf8"),/Runner step `rust` reported `failure`/);
  assert.match(readFileSync(summary,"utf8"),/The verifier did not record a candidate result/);
 }finally{rmSync(cwd,{recursive:true,force:true});}
});

test("candidate summary points to the failed stage log in a downloaded artifact",()=>{
 const directory=mkdtempSync(join(tmpdir(),"breditor-candidate-summary-"));
 try{
  const run=join(directory,"run-ABC123");mkdirSync(run);
  const revision="2".repeat(40);
  writeFileSync(join(directory,"runner-context.tsv"),`revision\t${revision}\nprofile\tfull\ncandidate\tfailure\n`);
  writeFileSync(join(run,"result.json"),JSON.stringify({
   format:"breditor/candidate-qualification",formatVersion:1,profile:"full",status:"failed",source:{commit:revision},
   stages:[{id:"workspace-native",status:"passed"},{id:"relay-native",status:"failed",exitCode:101}],
  }));
  writeFileSync(join(run,"02-relay-native.log"),"redacted test log");
  const executable=fileURLToPath(new URL("./summarize-candidate-run.mjs",import.meta.url));
  const result=spawnSync(process.execPath,[executable,directory],{encoding:"utf8"});
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,new RegExp(revision));
  assert.match(result.stdout,/Candidate result `failed` with 1 passed stage/);
  assert.match(result.stdout,/Last stage `relay-native` recorded `failed` and exit code 101/);
  assert.match(result.stdout,/`run-ABC123\/02-relay-native\.log`/);
  assert.match(result.stdout,/V1 release approval is reviewed separately/);
  const reportPath=join(run,"result.json"),report=JSON.parse(readFileSync(reportPath,"utf8"));
  Object.assign(report.stages[1],{status:"timeout",exitCode:null,signal:"SIGTERM"});
  writeFileSync(reportPath,JSON.stringify(report));
  const timedOut=spawnSync(process.execPath,[executable,directory],{encoding:"utf8"});
  assert.equal(timedOut.status,0,timedOut.stderr);
  assert.match(timedOut.stdout,/Last stage `relay-native` recorded `timeout` and signal `SIGTERM`/);
  assert.doesNotMatch(timedOut.stdout,/exit code null/);
  writeFileSync(join(directory,"runner-context.tsv"),`revision\t${revision}\nprofile\tfull\nshard\tnative\n`);
  const mismatch=spawnSync(process.execPath,[executable,directory],{encoding:"utf8"});
  assert.match(mismatch.stdout,/Could not read a candidate result matching/);
  writeFileSync(reportPath,JSON.stringify({...report,shard:{id:"native"}}));
  const matched=spawnSync(process.execPath,[executable,directory],{encoding:"utf8"});
  assert.match(matched.stdout,/Selected full-profile shard `native`/);
  assert.match(matched.stdout,/Candidate result `failed`/);
 }finally{rmSync(directory,{recursive:true,force:true});}
});

const referenceHost = {platform: 'darwin', arch: 'arm64', cpu: 'Apple M1 Pro'};
const sample = overrides => ({walFiles: 129, listeningMs: 250, exactWalReplay: true,
  exactHistoriesAndReceipts: true, replayedWithoutSubmissions: true, ...overrides});
const reports = (source, installed) => ({source: {coldStartMemory: source}, installed: {coldStartMemory: installed}});

test('the V1 cold-start reference check accepts the named macOS and hosted Linux environments', () => {
  assert.doesNotThrow(() => assertColdStartReferenceHost(referenceHost));
  const linux = {platform: 'linux', arch: 'x64', cpu: 'AMD EPYC 7763 64-Core Processor', logicalCpus: 4,
    githubActions: true, runnerEnvironment: 'github-hosted'};
  assert.doesNotThrow(() => assertColdStartReferenceHost(linux));
  assert.doesNotThrow(() => assertColdStartReferenceHost({...linux, cpu: 'Intel(R) Xeon(R) Platinum 8370C CPU @ 2.80GHz'}));
  for (const [host, overrides] of [[referenceHost, [{arch: 'x64'}, {cpu: 'Apple M1 Max'}, {platform: 'linux'}]],
    [linux, [{arch: 'arm64'}, {logicalCpus: 2}, {logicalCpus: 8}, {cpu: 'AMD Ryzen'}, {cpu: undefined},
      {githubActions: false}, {runnerEnvironment: 'self-hosted'}]]]) {
    for (const override of overrides) {
      assert.throws(() => assertColdStartReferenceHost({...host, ...override}), /requires Apple M1 Pro macOS or a four-vCPU/);
    }
  }
});

test('the native cold-start meter normalizes GNU time KiB and macOS bytes', () => {
  assert.equal(coldStartMaximumResidentBytes('linux', 'relay log\nbreditor-maximum-resident-kib=17280\n'), 17_694_720);
  assert.equal(coldStartMaximumResidentBytes('darwin', '0.05 real\n 17694720  maximum resident set size\n'), 17_694_720);
  for (const output of ['', 'breditor-maximum-resident-kib=0', 'breditor-maximum-resident-kib=8796093022208',
    'breditor-maximum-resident-kib=1\nbreditor-maximum-resident-kib=2', ' 17694720  maximum resident set size']) {
    assert.throws(() => coldStartMaximumResidentBytes('linux', output), /Missing or invalid native peak RSS/);
  }
});

test('both cold-start receipts must meet the inclusive budget with the exact WAL count', () => {
  assert.deepEqual(evaluateColdStartBudget(reports(sample(), sample())), {
    walFiles: 129, maxListeningMs: 250, passed: true, failures: [],
  });
  const overBudget = evaluateColdStartBudget(reports(sample({listeningMs: 250.001}), sample({walFiles: 128})));
  assert.equal(overBudget.passed, false);
  assert.deepEqual(overBudget.failures, [
    'source cold start took 250.001 ms, expected a positive duration up to 250 ms',
    'installed cold-start fixture had 128 WAL files, expected 129',
  ]);
});

test('missing receipts, malformed timings, and incomplete replays fail the budget check', () => {
  for (const listeningMs of [0, -1, NaN, Infinity, '200']) {
    const result = evaluateColdStartBudget(reports(sample({listeningMs}), sample()));
    assert.equal(result.passed, false);
    assert.match(result.failures[0], /source cold start took/);
  }
  for (const flag of ['exactWalReplay', 'exactHistoriesAndReceipts', 'replayedWithoutSubmissions']) {
    const result = evaluateColdStartBudget(reports(undefined, sample({[flag]: false})));
    assert.equal(result.passed, false);
    assert.deepEqual(result.failures, ['source cold-start receipt is missing', 'installed cold start lacks exact replay evidence']);
  }
});
