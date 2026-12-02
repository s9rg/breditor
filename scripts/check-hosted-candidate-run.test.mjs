import assert from "node:assert/strict";
import {mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {cspChecks,parseArguments,readArtifactList,safeArchiveMembers,strictCspFromLog} from "./check-hosted-candidate-run.mjs";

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
