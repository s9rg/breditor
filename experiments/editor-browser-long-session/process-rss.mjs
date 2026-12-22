// Resident set size of the Playwright browser's processes, read with macOS ps, for engines that expose no
// Chromium renderer binding (Firefox, WebKit) and, for comparison, Chromium. Each reading is the sum of every
// attributed process plus a per-process breakdown. RSS counts shared pages in each process, so the sum overstates
// unique memory; it is not Chromium's single renderer RSS and is not directly comparable with it.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";

const positiveInteger=value=>Number.isSafeInteger(value)&&value>0;
const missing=reason=>({bytes:null,reason});
const identityReasons=new Set(["unsupported-host","identity-unavailable","identity-changed"]);
export const processTreeScope="playwright-browser-process-tree";
export const processTreeMethod="macos-ps-rss-sum";

/** Parse `ps -axo pid=,ppid=,rss=,lstart=,command=` with RSS in KiB and a five-field start time. */
export function parseProcessTable(output){
 const rows=[];
 for(const line of output.split("\n")){
  const row=/^\s*(\d+)\s+(\d+)\s+(\d+)\s+([A-Z][a-z]{2}\s+[A-Z][a-z]{2}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\s+\d{4})\s+(.*)$/.exec(line);
  if(row)rows.push({pid:Number(row[1]),ppid:Number(row[2]),bytes:Number(row[3])*1024,startedAt:row[4].replace(/\s+/g," "),command:row[5]});
 }
 return rows;
}

function readProcessTable(){
 return parseProcessTable(execFileSync("/bin/ps",["-axo","pid=,ppid=,rss=,lstart=,command="],{
  encoding:"utf8",env:{...process.env,LC_ALL:"C"},timeout:5000,maxBuffer:16*1024*1024,stdio:["ignore","pipe","ignore"],
 }));
}

/** A short role for each process: the Firefox child type argument, or the executable name. */
export function processRole(engine,command){
 // Executable paths can contain spaces (Google Chrome for Testing.app), so match known markers instead of splitting.
 if(engine==="firefox")return /\/plugin-container(?:\s|$)/u.test(command)?`content:${command.trim().split(/\s+/).at(-1)}`:"browser";
 if(engine==="webkit"){
  const service=/\/com\.apple\.WebKit\.(\w+)(?:\.Development)?(?:\s|$)/u.exec(command)?.[1];
  return service??(/\/Playwright\.app\/Contents\/MacOS\/Playwright(?:\s|$)/u.test(command)?"UIProcess":"launcher");
 }
 return /--type=([a-z-]+)/u.exec(command)?.[1]??"browser";
}

function descendants(rows,root){
 const children=new Map();
 for(const row of rows){if(!children.has(row.ppid))children.set(row.ppid,[]);children.get(row.ppid).push(row);}
 const found=[],queue=[root];
 while(queue.length)for(const child of children.get(queue.shift())??[]){found.push(child);queue.push(child.pid);}
 return found;
}

const startSeconds=startedAt=>Date.parse(startedAt)/1000;

/**
 * Attribute the browser's processes: every descendant of this Playwright worker that is not a ps helper, and for
 * WebKit the launchd-owned XPC services (WebContent, GPU, Networking) of the same pinned Playwright WebKit build
 * that started within 60 s after its UI process. Attribution fails if any service kind is ambiguous.
 */
export function attributeBrowserProcesses(rows,engine,worker){
 const tree=descendants(rows,worker).filter(row=>!/^\/bin\/(?:ps|sh)\b/u.test(row.command)&&!row.command.startsWith("ps "));
 if(engine!=="webkit")return tree.length?tree:null;
 const ui=tree.find(row=>/\/Playwright\.app\/Contents\/MacOS\/Playwright(?:\s|$)/u.test(row.command));
 if(!ui)return null;
 const install=ui.command.slice(0,ui.command.indexOf("/Playwright.app/"));
 const started=startSeconds(ui.startedAt);
 const services=rows.filter(row=>row.ppid===1&&row.command.startsWith(`${install}/com.apple.WebKit.`)
  &&startSeconds(row.startedAt)>=started&&startSeconds(row.startedAt)<=started+60);
 for(const kind of ["WebContent","GPU","Networking"]){
  if(services.filter(row=>processRole(engine,row.command)===kind).length!==1)return null;
 }
 return [...tree,...services];
}

const identity=processes=>processes.map(({pid,startedAt})=>`${pid}@${startedAt}`).sort().join(",");

/** Opt-in process-tree RSS: bind the attributed processes once, then read their RSS at each sample. */
export function openProcessTreeRss(engine,{worker=process.pid,read=readProcessTable}={}){
 let reason=null,initial=null;
 if(process.platform!=="darwin")reason="unsupported-host";
 else{
  try{initial=attributeBrowserProcesses(read(),engine,worker);}catch{/* Missing instrumentation does not invalidate the run. */}
  if(!initial)reason="identity-unavailable";
 }
 const bound=initial?identity(initial):null;
 return {
  read(){
   if(reason)return missing(reason);
   try{
    const rows=read(),byPid=new Map(rows.map(row=>[row.pid,row]));
    const current=initial.map(({pid})=>byPid.get(pid));
    if(current.some((row,index)=>!row||row.startedAt!==initial[index].startedAt)){
     reason="identity-changed";
     return missing(reason);
    }
    const processes=current.map(row=>({pid:row.pid,role:processRole(engine,row.command),bytes:row.bytes}));
    return {bytes:processes.reduce((sum,row)=>sum+row.bytes,0),processes,reason:null};
   }catch{return missing("process-reading-unavailable");}
  },
  finish(observations){
   let final=null;
   if(!reason){
    try{
     const attributed=attributeBrowserProcesses(read(),engine,worker);
     final=attributed?identity(attributed):null;
     // New helper processes may start during the run; only the bound processes must survive unchanged.
     if(!final||!initial.every(row=>final.includes(`${row.pid}@${row.startedAt}`)))reason="identity-changed";
    }catch{reason="identity-unavailable";}
   }
   if(reason)for(const observation of observations)observation.processTreeRss=missing(reason);
   return {scope:processTreeScope,method:processTreeMethod,engine,
    processes:initial?.map(row=>({pid:row.pid,role:processRole(engine,row.command),startedAt:row.startedAt}))??null,
    identity:bound,reason};
  },
 };
}

/** Validate process-tree readings and summarize the total and the largest content process. */
export function verifyProcessTreeRss(measured,enabled){
 const {processTreeRss:binding,samples,afterClose}=measured;
 const readings=[...samples,afterClose].map(sample=>sample.processTreeRss);
 if(!enabled){
  assert.equal(binding,undefined,"Unexpected process-tree RSS collection");
  assert.ok(readings.every(value=>value===undefined),"Unexpected process-tree RSS samples");
  return undefined;
 }
 assert.equal(binding?.scope,processTreeScope,"Expected process-tree RSS collection");
 assert.equal(binding.method,processTreeMethod,"Expected macOS ps RSS");
 if(binding.reason===null){
  for(const reading of readings)assert.ok(reading&&(positiveInteger(reading.bytes)
   ?reading.reason===null&&Array.isArray(reading.processes)&&reading.processes.reduce((sum,row)=>sum+row.bytes,0)===reading.bytes
   :reading.bytes===null&&reading.reason==="process-reading-unavailable"),"Invalid process-tree RSS reading");
 }else{
  assert.ok(identityReasons.has(binding.reason),"Unknown process-tree identity failure");
  for(const reading of readings)assert.deepEqual(reading,missing(binding.reason),"Unbound processes cannot contribute RSS readings");
 }
 const observed=readings.slice(0,-1).filter(reading=>reading.bytes!==null);
 const content=reading=>Math.max(0,...reading.processes.filter(row=>/^(?:content:tab|WebContent|renderer)$/u.test(row.role)).map(row=>row.bytes));
 return {availableSamples:observed.length,missingSamples:samples.length-observed.length,
  peakTotalBytes:observed.length?Math.max(...observed.map(reading=>reading.bytes)):null,
  peakLargestContentProcessBytes:observed.length?Math.max(...observed.map(content)):null,
  afterCloseTotalBytes:readings.at(-1).bytes};
}
