import {expect,test} from "@playwright/test";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {readFileSync,realpathSync} from "node:fs";
import {cpus,release,totalmem,version} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {sourceEvidence} from "../../scripts/candidate-release/evidence.mjs";

test.use({trace:"off"});
const repository=fileURLToPath(new URL("../..",import.meta.url));
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");

async function chromeMemory(browserSession){
 const {processInfo}=await browserSession.send("SystemInfo.getProcessInfo");
 const processes=processInfo.filter(({id})=>Number.isSafeInteger(id)&&id>0);
 const output=execFileSync("ps",["-o","pid=,rss=","-p",processes.map(({id})=>id).join(",")],{encoding:"utf8"});
 const rss=new Map(output.trim().split("\n").map(line=>line.trim().split(/\s+/).map(Number)));
 const measured=processes.filter(({id})=>Number.isSafeInteger(rss.get(id))&&rss.get(id)>0);
 const sum=predicate=>1024*measured.filter(predicate).reduce((total,{id})=>total+rss.get(id),0);
 const browserRssBytes=sum(({type})=>type==="browser"),rendererRssBytes=sum(({type})=>type==="renderer");
 // Chrome can retire a utility process between enumeration and ps.
 expect(browserRssBytes).toBeGreaterThan(0);
 expect(rendererRssBytes).toBeGreaterThan(0);
 return {browserRssBytes,rendererRssBytes,summedRssBytes:sum(()=>true),sampledProcesses:measured.length};
}

test("measure installed shared editor memory across repeated native journal generations",async({page,browser},testInfo)=>{
 const source=sourceEvidence(repository);
 expect(source.dirty).toBe(false);
 const receipt=readFileSync(join(repository,"target/editor-installed-consumer.json"));
 const installed=JSON.parse(receipt),consumer=realpathSync(installed.consumer);
 expect(realpathSync(process.env.BREDITOR_EDITOR_CONSUMER??consumer)).toBe(consumer);
 const archives=()=>installed.archiveEvidence.map(({name,filename,sha256},index)=>{
  const actual=hash(readFileSync(installed.archives[index]));
  expect(actual).toBe(sha256);
  return {name,filename,sha256:actual};
 });
 const packedArchives=archives();
 const sharedWasm=hash(readFileSync(join(consumer,"node_modules/@breditor/collaboration/dist/runtime/breditor_shared_bg.wasm")));
 const browserSession=await browser.newBrowserCDPSession();
 const pageSession=await page.context().newCDPSession(page);
 const samples=[],started=performance.now();
 await page.exposeBinding("sampleSharedGenerationMemory",async(binding,state)=>{
  expect(binding.frame).toBe(page.mainFrame());
  await pageSession.send("HeapProfiler.collectGarbage");
  const heap=await pageSession.send("Runtime.getHeapUsage");
  const dom=await pageSession.send("Memory.getDOMCounters");
  const rss=await chromeMemory(browserSession);
  samples.push({...state,elapsedMs:Math.round(performance.now()-started),heap,dom,rss});
  console.log("breditor-generation-memory "+JSON.stringify({
   stage:state.stage,wave:state.wave,completed:state.completed,elapsedMs:samples.at(-1).elapsedMs,wasmLinearBytes:state.wasmLinearBytes,
   rendererRssBytes:rss.rendererRssBytes,
  }));
 });
 let result;
 try{
  const fixture=new URL("/shared-generation-rollover.html?memorySoak=1",testInfo.project.use.baseURL);
  const [response]=await Promise.all([
   page.waitForResponse(value=>{
    const url=new URL(value.url());
    return value.ok()&&url.origin===fixture.origin&&/^\/assets\/breditor_shared_bg-[^/]+\.wasm$/u.test(url.pathname);
   },{timeout:30_000}),
   page.goto(fixture.href).then(navigation=>{
    expect(navigation?.ok(),"Installed rollover fixture must be available").toBe(true);
   }),
  ]);
  // The loopback server derives this ETag from the response bytes, without the inspector body cache.
  expect(response.headers().etag,"Installed rollover fixture must serve the packed shared Wasm").toBe(`"sha256-${sharedWasm}"`);
  const terminal=page.locator("#result");
  await expect(terminal).toContainText('"passed"',{timeout:testInfo.timeout-30_000});
  result=JSON.parse(await terminal.textContent());
  expect(result,result.reason).toMatchObject({passed:true,rounds:160,seals:10,exactReopens:10,offlineEditPreserved:true});
  expect(result.waveTimes).toHaveLength(4);
  expect(samples.map(({stage,wave,completed})=>[stage,wave,completed])).toEqual([
   ["start",0,0],
   ...Array.from({length:4},(_,index)=>["active","sealed","reopened"].map(stage=>[stage,index+1,(index+1)*40])).flat(),
   ...["before-offline-reopen","closed","offline-recovered","final-closed"].map(stage=>[stage,0,160]),
  ]);
  for(const {wasmLinearBytes,peers,rss,heap,stage} of samples){
   expect(wasmLinearBytes).toBeGreaterThan(0);
   expect(rss.summedRssBytes).toBeGreaterThanOrEqual(rss.browserRssBytes+rss.rendererRssBytes);
   expect(heap.usedSize).toBeGreaterThan(0);
   expect(peers).toHaveLength(stage.endsWith("closed")?0:2);
   for(const peer of peers)expect(peer.capacity?.checkpointBytes.used).toBeGreaterThan(0);
  }
  expect(archives()).toEqual(packedArchives);
  expect(sourceEvidence(repository)).toEqual(source);
 }finally{
  const report={
   format:"breditor/installed-generation-memory",formatVersion:1,source,installedReceiptSha256:hash(receipt),
   archives:packedArchives,sharedWasmSha256:sharedWasm,result,samples,
   browser:browser.version(),platform:process.platform,arch:process.arch,
   host:{cpu:cpus()[0]?.model,logicalCpus:cpus().length,memoryBytes:totalmem(),osRelease:release(),osVersion:version()},
  };
  await testInfo.attach("shared-generation-memory",{contentType:"application/json",body:JSON.stringify(report,null,2)});
  await Promise.allSettled([browserSession.detach(),pageSession.detach()]);
 }
});
