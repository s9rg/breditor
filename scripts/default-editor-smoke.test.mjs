import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname,join} from "node:path";
import test from "node:test";
import {
 defaultEditorBrowserFiles,defaultEditorChecks,defaultEditorCompletion,defaultEditorProfile,
 defaultReleaseBrowserPath,validateDefaultEditorBrowserReport,verifyDefaultReleaseBrowserStage,
} from "./candidate-release/default-release-browser-evidence.mjs";
import {candidateReleasePlan} from "./candidate-release/plan.mjs";
import {repository,runReleaseChecks} from "./verify-release.mjs";

function preview(...args){
 return spawnSync(process.execPath,[join(repository,"scripts/verify-release.mjs"),...args,"--dry-run"],{encoding:"utf8"});
}

const profiles=["chromium","firefox","webkit"];
function report(files){
 return {
  config:{projects:profiles.map(name=>({name}))},
  errors:[],stats:{expected:files.length*profiles.length,skipped:0,unexpected:0,flaky:0},
  suites:files.map(file=>({file,specs:[{id:file,tests:profiles.map(name=>({
   projectId:name,projectName:name,status:"expected",expectedStatus:"passed",results:[{status:"passed"}],
  }))}]})),
 };
}

const sha=value=>createHash("sha256").update(value).digest("hex");

test("the standalone stage selects only its explicit editor fixtures and retains both reports",()=>{
 const run=preview("--default-editor-smoke");
 assert.equal(run.status,0,run.stderr);
 const {executed,scope,checks}=JSON.parse(run.stdout);
 assert.equal(executed,false);
 assert.equal(scope,defaultEditorProfile);
 assert.deepEqual(checks.map(check=>check.id),["package-consumers","demo-production","browser-matrix","demo-matrix"]);
 assert.deepEqual(checks[2].args.slice(2),[
  "tests/browser/clipboard-lifecycle\\.spec\\.ts$","tests/browser/editor\\.spec\\.ts$","tests/browser/long-document\\.spec\\.ts$",
 ]);
 assert.deepEqual(checks[3].args.slice(4),["tests/demo/autosave-observation\\.spec\\.ts$","tests/demo/react-demo\\.spec\\.ts$"]);
 assert.equal(preview("--default-editor-smoke","--strict-csp").status,2);
 const plan=candidateReleasePlan({profile:defaultEditorProfile});
 assert.deepEqual(plan.checks.map(check=>check.id),[defaultEditorProfile]);
 assert.deepEqual(plan.checks[0].args,["scripts/verify-release.mjs","--default-editor-smoke","--candidate-evidence"]);
 assert.deepEqual(plan.checks[0].artifacts.map(row=>row.path),[
  defaultReleaseBrowserPath("browser-matrix"),defaultReleaseBrowserPath("demo-matrix"),
 ]);
 assert.equal(candidateReleasePlan({profile:"full"}).checks.some(check=>check.id===defaultEditorProfile),false);
});

test("standalone verification fails if a configured file omits any browser",()=>{
 const check="browser-matrix",valid=report(defaultEditorBrowserFiles[check]);
 assert.deepEqual(validateDefaultEditorBrowserReport(check,valid,valid),{count:9,projects:profiles});
 const incomplete=structuredClone(valid);
 incomplete.suites[0].specs[0].tests.pop();
 incomplete.stats.expected--;
 assert.throws(()=>validateDefaultEditorBrowserReport(check,incomplete,incomplete),/exactly its selected fixtures in every browser/);
 const extra=report([...defaultEditorBrowserFiles[check],"extra.spec.ts"]);
 assert.throws(()=>validateDefaultEditorBrowserReport(check,extra,extra),/exactly its selected fixtures in every browser/);
});

test("the retained smoke run binds both case inventories and its ordered log",t=>{
 const directory=mkdtempSync(join(tmpdir(),"breditor-default-editor-smoke-"));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const checks=JSON.parse(preview("--default-editor-smoke").stdout).checks;
 const outputs=[];
 assert.equal(runReleaseChecks(checks,(_command,args,options)=>{
  const check=args.some(arg=>arg.endsWith("/editor\\.spec\\.ts$"))?"browser-matrix"
   :args.includes("playwright.demo.config.ts")?"demo-matrix":undefined;
  if(check)writeFileSync(options.env.PLAYWRIGHT_JSON_OUTPUT_FILE,JSON.stringify(report(defaultEditorBrowserFiles[check])));
  return {status:0};
 },message=>outputs.push(message),{evidenceRoot:directory,editorSmoke:true}),0);
 assert.match(outputs.at(-1),new RegExp(defaultEditorCompletion));
 const stage={id:defaultEditorProfile,artifacts:[]};
 for(const check of Object.keys(defaultEditorBrowserFiles)){
  const path=defaultReleaseBrowserPath(check),retainedPath=`artifacts/${stage.id}/${path}`;
  const evidence=readFileSync(join(directory,path));
  mkdirSync(dirname(join(directory,retainedPath)),{recursive:true});
  writeFileSync(join(directory,retainedPath),evidence);
  stage.artifacts.push({path,retainedPath,sha256:sha(evidence)});
 }
 const logPath=join(directory,`01-${stage.id}.log`);
 const log=outputs.join("\n")+"\n";
 writeFileSync(logPath,log);
 stage.log={sha256:sha(log)};
 assert.doesNotThrow(()=>verifyDefaultReleaseBrowserStage(directory,directory,stage));
 const wrong=log.replace(`[1/4] ${defaultEditorChecks[0]}`,"[1/4] unrelated-check");
 writeFileSync(logPath,wrong);
 stage.log.sha256=sha(wrong);
 assert.throws(()=>verifyDefaultReleaseBrowserStage(directory,directory,stage),/must record all checks in order/);
});
