import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {randomUUID} from "node:crypto";
import {isDeepStrictEqual} from "node:util";

const scope="main-frame-renderer-process";
const method="chrome-frame-trace-and-macos-ps";
const identityReasons=new Set(["unsupported-host","identity-unavailable","identity-changed"]);
const missing=reason=>({bytes:null,reason});
const positiveInteger=value=>Number.isSafeInteger(value)&&value>0;

/** macOS ps reports RSS in KiB. Require a separate process birth fingerprint for the PID. */
export function parseRendererProcess(output,pid){
 const row=/^\s*(\d+)\s+(\d+)\s+([A-Z][a-z]{2}\s+[A-Z][a-z]{2}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\s+\d{4})\s*$/.exec(output);
 if(!row||Number(row[1])!==pid)return null;
 const bytes=Number(row[2])*1024;
 return positiveInteger(bytes)?{bytes,startedAt:row[3].replace(/\s+/g," ")}:null;
}

function readRendererProcess(pid){
 return parseRendererProcess(execFileSync("/bin/ps",["-p",String(pid),"-o","pid=","-o","rss=","-o","lstart="],{
  encoding:"utf8",env:{...process.env,LC_ALL:"C"},timeout:2000,stdio:["ignore","pipe","ignore"],
 }),pid);
}

export function timestampRendererPid(events,marker,frameId){
 const pids=new Set(events.filter(event=>event.name==="TimeStamp"&&event.args?.data?.message===marker
  &&event.args.data.frame===frameId&&positiveInteger(event.pid)).map(event=>event.pid));
 return pids.size===1?[...pids][0]:null;
}

async function traceRendererPid(browserSession,page,frameId){
 const marker=`breditor-rss-${randomUUID()}`,matches=[];
 let complete;
 const completion=new Promise(resolve=>{complete=resolve;});
 const collect=({value})=>{
  for(const event of value)if(event.name==="TimeStamp"&&event.args?.data?.message===marker)matches.push(event);
 };
 browserSession.on("Tracing.dataCollected",collect);
 browserSession.on("Tracing.tracingComplete",complete);
 let timer;
 try{
  await browserSession.send("Tracing.start",{transferMode:"ReportEvents",traceConfig:{includedCategories:["devtools.timeline"]}});
  try{await page.evaluate(value=>console.timeStamp(value),marker);}
  finally{await browserSession.send("Tracing.end");}
  const result=await Promise.race([completion,new Promise(resolve=>{timer=setTimeout(()=>resolve(null),5000);})]);
  return result&&!result.dataLossOccurred?timestampRendererPid(matches,marker,frameId):null;
 }finally{
  clearTimeout(timer);
  browserSession.off("Tracing.dataCollected",collect);
  browserSession.off("Tracing.tracingComplete",complete);
 }
}

async function mainFrameIdentity(pageSession){
 const {frameTree:{frame:{id:frameId,loaderId}}}=await pageSession.send("Page.getFrameTree");
 return {frameId,loaderId};
}

async function isRenderer(browserSession,pid){
 const {processInfo}=await browserSession.send("SystemInfo.getProcessInfo");
 return processInfo.some(entry=>entry.id===pid&&entry.type==="renderer");
}

async function identify(browserSession,pageSession,page){
 const frame=await mainFrameIdentity(pageSession);
 if(!frame.frameId||!frame.loaderId)return null;
 const pid=await traceRendererPid(browserSession,page,frame.frameId);
 if(!pid||!await isRenderer(browserSession,pid))return null;
 const process=readRendererProcess(pid);
 return process?{pid,...frame,processStartedAt:process.startedAt}:null;
}

/** Two brief traces bind the editor frame to the OS process outside the timed workload. */
export async function openRendererRss(browser,pageSession,page){
 let browserSession,initial=null,reason=null;
 if(process.platform!=="darwin")reason="unsupported-host";
 else{
  try{
   browserSession=await browser.newBrowserCDPSession();
   initial=await identify(browserSession,pageSession,page);
  }catch{/* Missing instrumentation does not invalidate editor or heap observations. */}
  if(!initial)reason="identity-unavailable";
 }
 const onNavigation=frame=>{if(frame===page.mainFrame()&&initial)reason="identity-changed";};
 const onCrash=()=>{if(initial)reason="identity-changed";};
 page.on("framenavigated",onNavigation);
 page.on("crash",onCrash);
 return {
  async read(){
   if(reason)return missing(reason);
   try{
    const frame=await mainFrameIdentity(pageSession);
    if(frame.frameId!==initial.frameId||frame.loaderId!==initial.loaderId||!await isRenderer(browserSession,initial.pid)){
     reason="identity-changed";
     return missing(reason);
    }
    const process=readRendererProcess(initial.pid);
    if(!process)return missing("process-reading-unavailable");
    if(process.startedAt!==initial.processStartedAt){
     reason="identity-changed";
     return missing(reason);
    }
    return {bytes:process.bytes,reason:null};
   }catch{return missing("process-reading-unavailable");}
  },
  async finish(observations){
   let final=null;
   try{
    if(!reason){
     final=await identify(browserSession,pageSession,page);
     if(!final)reason??="identity-unavailable";
     else if(!isDeepStrictEqual(initial,final))reason="identity-changed";
    }
   }catch{reason??="identity-unavailable";}
   finally{
    page.off("framenavigated",onNavigation);
    page.off("crash",onCrash);
    await browserSession?.detach().catch(()=>{});
   }
   // A changed or unverified identity disqualifies even earlier positive readings.
   if(reason)for(const observation of observations)observation.rendererRss=missing(reason);
   return {scope,method,initial,final,reason};
  },
 };
}

/** Validate the opt-in evidence and summarize only the available, identity-bound samples. */
export function verifyRendererRss(measured,enabled){
 const {rendererRss:binding,samples,afterClose}=measured;
 const readings=[...samples,afterClose].map(sample=>sample.rendererRss);
 if(!enabled){
  assert.equal(binding,undefined,"Unexpected renderer RSS collection");
  assert.ok(readings.every(value=>value===undefined),"Unexpected renderer RSS samples");
  return;
 }
 assert.equal(binding?.scope,scope,"Expected scoped renderer RSS collection");
 assert.equal(binding.method,method,"Expected macOS renderer RSS measurements");
 const {initial,final,reason}=binding;
 if(reason===null){
  assert.equal(measured.platform,"darwin","Renderer RSS binding requires macOS");
  assert.ok(positiveInteger(initial?.pid)&&[initial.frameId,initial.loaderId,initial.processStartedAt].every(value=>typeof value==="string"&&value),
   "Expected a complete renderer identity");
  assert.deepEqual(final,initial,"The renderer identity changed during the run");
  for(const reading of readings)assert.ok(reading&&(positiveInteger(reading.bytes)?reading.reason===null:
   reading.bytes===null&&reading.reason==="process-reading-unavailable"),"Invalid renderer RSS reading");
 }else{
  assert.ok(identityReasons.has(reason),"Unknown renderer identity failure");
  for(const reading of readings)assert.deepEqual(reading,missing(reason),"Unverified renderer identity cannot contribute RSS readings");
 }
 const observed=readings.slice(0,-1).filter(reading=>reading.bytes!==null);
 return {availableSamples:observed.length,missingSamples:samples.length-observed.length,
  peakBytes:observed.length?Math.max(...observed.map(reading=>reading.bytes)):null,afterCloseBytes:readings.at(-1).bytes};
}
