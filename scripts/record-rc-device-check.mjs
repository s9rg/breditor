// Turn RC device check results (from scripts/rc-device-check.mjs) into one dated qualification record:
//
//   node scripts/record-rc-device-check.mjs target/rc-device-check/results
//   node scripts/record-rc-device-check.mjs a.json b.json --date 2027-01-05 --waive os-input-ios-keyboard="Owner waiver 2027-01-04: reason"
//
// The Windows IME item carries a standing owner waiver (2026-12-23, `windowsImeWaiver` in steps.mjs),
// and so does the macOS dictation item (2026-12-27, `macosDictationWaiver`).
//
// The record goes to docs/archive/qualification/<date>-rc-device-check.json. The tester's outcome is
// the result of each step. The editor check is recomputed here from the recorded editor state with the
// same code the page used (experiments/rc-device-check/steps.mjs); a disagreement is listed for triage.
// The record does not change any readiness status; the reviewer cites it in the final-rc row.
import {createHash} from "node:crypto";
import {existsSync,readFileSync,readdirSync,realpathSync,statSync,writeFileSync} from "node:fs";
import {join,relative,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {parseArgs} from "node:util";
import {
 validateResult,runCheck,profileSteps,releaseChecklist,recordFormat,recordFormatVersion,
} from "../experiments/rc-device-check/steps.mjs";

const repository=resolve(fileURLToPath(new URL("..",import.meta.url)));
const sha256=text=>createHash("sha256").update(text).digest("hex");
const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"
 ?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;

/** Count input events by type (and input type), so the record keeps the shape of the input without the log. */
function eventSummary(events=[]){
 const summary={};
 for(const event of events){
  const key=event.type==="beforeinput"||event.type==="input"?`${event.type}:${event.inputType??""}`:event.type;
  summary[key]=(summary[key]??0)+1;
 }
 return Object.fromEntries(Object.entries(summary).sort(([a],[b])=>a.localeCompare(b)));
}

function deviceRecord(result,source){
 const entries=new Map(result.steps.map(entry=>[entry.id,entry]));
 const counts={pass:0,fail:0,note:0,skip:0,missing:0};
 const steps=profileSteps(result.profile).map(step=>{
  const entry=entries.get(step.id);
  if(!entry){counts.missing++;return {id:step.id,outcome:"missing"};}
  counts[entry.outcome]++;
  const check=entry.after?runCheck(step.id,entry.after):null;
  const out={id:step.id,outcome:entry.outcome};
  if(entry.note)out.note=entry.note;
  if(check){out.check=check;out.testerAgreesWithCheck=(entry.outcome==="pass")===check.ok;}
  if(entry.helpers?.length)out.helpers=entry.helpers;
  if(entry.errors?.length)out.errors=entry.errors;
  if(entry.continued)out.continued=true;
  if(entry.after){
   out.after={documentSha256:sha256(JSON.stringify(canonical(entry.after.document))),selection:entry.after.selection??null,
    undoDepth:entry.after.undoDepth??null,redoDepth:entry.after.redoDepth??null};
   if(entry.after.caretInView!==undefined&&entry.after.caretInView!==null)out.after.caretInView=entry.after.caretInView;
   // Keep the whole document only where someone has to look at it.
   if(entry.outcome!=="pass"||check?.ok===false)out.after.document=entry.after.document;
  }
  if(entry.events?.length)out.events=eventSummary(entry.events);
  return out;
 });
 const build=result.build??{};
 return {profile:result.profile,label:result.device.label,tester:result.tester||null,userAgent:result.device.userAgent,
  toolbar:result.toolbar??null,isSecureContext:result.device.isSecureContext??null,viewport:result.device.viewport??null,
  build:{builtCommit:build.builtCommit??null,builtDirty:build.builtDirty??null,bundleSha256:build.bundleSha256??null},
  startedAt:result.startedAt,finishedAt:result.finishedAt,source,
  pageErrors:result.pageErrors??[],counts,steps};
}

/** Status of one release checklist item across every device of its profile. */
function checklistStatus(item,devices,waivers){
 const relevant=devices.filter(device=>device.profile===item.profile);
 const outcomes=relevant.map(device=>item.steps.map(id=>device.steps.find(step=>step.id===id)?.outcome??"missing"));
 const passedBy=relevant.filter((_,index)=>outcomes[index].every(outcome=>outcome==="pass")).map(device=>device.label);
 const failedBy=relevant.filter((_,index)=>outcomes[index].includes("fail")).map(device=>device.label);
 const out={id:item.id,title:item.title,profile:item.profile,steps:item.steps};
 if(failedBy.length)return {...out,status:"failed",failedBy,passedBy};
 if(passedBy.length)return {...out,status:"passed",passedBy};
 // An explicit --waive reason wins over the item's standing owner waiver.
 const waiver=waivers.get(item.id)??item.waiver;
 if(waiver)return {...out,status:"waived",waiver};
 return {...out,status:"open",reason:relevant.length?"No device passed every step (see notes, skips and missing steps)":"No device of this kind was checked"};
}

/**
 * Build the record from parsed results. `sources` names each result (a file path) in the record.
 * Throws on an invalid result or an unknown waiver.
 */
export function buildRecord(results,{date,waivers=new Map(),sources=[]}={}){
 if(!results.length)throw new TypeError("No results to record");
 if(!/^\d{4}-\d{2}-\d{2}$/u.test(date??""))throw new TypeError("Expected --date YYYY-MM-DD");
 for(const id of waivers.keys())if(!releaseChecklist.some(item=>item.id===id))throw new TypeError(`Unknown checklist item ${id}`);
 for(const [index,result] of results.entries()){
  try{validateResult(result);}catch(error){throw new TypeError(`${sources[index]??`Result ${index+1}`}: ${error.message}`);}
 }
 const devices=results.map((result,index)=>deviceRecord(result,sources[index]??null))
  .sort((a,b)=>a.profile.localeCompare(b.profile)||a.startedAt.localeCompare(b.startedAt));
 const commits=[...new Set(devices.map(device=>device.build.builtCommit))];
 const bundles=[...new Set(devices.map(device=>device.build.bundleSha256))];
 const issues=[];
 if(commits.length!==1||commits[0]===null)issues.push(`Results come from ${commits.length} builds (${commits.map(commit=>commit?.slice(0,12)??"unknown").join(", ")}); an RC record needs one build.`);
 else if(bundles.length!==1)issues.push("Results come from different served bundles of the same commit.");
 if(devices.some(device=>device.build.builtDirty!==false))issues.push("At least one result comes from a build with uncommitted changes or unknown state.");
 for(const device of devices){
  if(device.isSecureContext===false)issues.push(`${device.label}: the page was not a secure context.`);
  if(device.pageErrors.length)issues.push(`${device.label}: ${device.pageErrors.length} page error(s).`);
  for(const step of device.steps){
   if(step.outcome==="fail")issues.push(`${device.label}: ${step.id} failed${step.note?`: ${step.note}`:""}.`);
   if(step.outcome==="note")issues.push(`${device.label}: ${step.id} has a note to triage: ${step.note}.`);
   if(step.testerAgreesWithCheck===false)issues.push(`${device.label}: ${step.id} recorded ${step.outcome}, but the editor check says ${step.check.ok?"it looks right":`"${step.check.detail}"`}.`);
   if(step.errors?.length)issues.push(`${device.label}: ${step.id} reported editor errors.`);
  }
 }
 const checklist=releaseChecklist.map(item=>checklistStatus(item,devices,waivers));
 const verdict=checklist.some(item=>item.status==="failed")?"failed"
  :checklist.every(item=>item.status==="passed"||item.status==="waived")&&commits.length===1&&commits[0]!==null&&bundles.length===1&&!devices.some(device=>device.build.builtDirty!==false)?"passed":"open";
 return {format:recordFormat,formatVersion:recordFormatVersion,date,
  scope:"Release-candidate checks on real devices: docs/RC_DEVICE_CHECKLIST.md, the real-device touch and OS input items in docs/V1_RELEASE_PLAN.md (the iOS Simulator stands in for an iPhone or iPad under the owner decision of 2026-12-24, and an agent may run it). Each run's device label says what ran it; the tester's outcome is the result. Editor checks were recomputed from the recorded editor state by experiments/rc-device-check/steps.mjs.",
  build:{commit:commits.length===1?commits[0]:null,commits,bundleSha256:bundles.length===1?bundles[0]:null,clean:!devices.some(device=>device.build.builtDirty!==false)},
  verdict,checklist,issues,devices};
}

/** Expand file and directory arguments into result files (directories: their *.json files, sorted). */
export function resultFiles(paths){
 return paths.flatMap(path=>statSync(path).isDirectory()
  ?readdirSync(path).filter(name=>name.endsWith(".json")).sort().map(name=>join(path,name)):[path]);
}

function parseWaivers(list){
 const waivers=new Map();
 for(const value of list){
  const split=value.indexOf("=");
  if(split<1||!value.slice(split+1).trim())throw new TypeError(`Expected --waive <checklist id>=<owner decision>, got ${value}`);
  waivers.set(value.slice(0,split),value.slice(split+1).trim());
 }
 return waivers;
}

async function main(args){
 const {values,positionals}=parseArgs({args,allowPositionals:true,options:{
  date:{type:"string"},out:{type:"string",default:join(repository,"docs/archive/qualification")},
  waive:{type:"string",multiple:true,default:[]},force:{type:"boolean",default:false},
 }});
 if(!positionals.length)throw new TypeError("Usage: node scripts/record-rc-device-check.mjs <result.json|directory>... [--date YYYY-MM-DD] [--waive id=reason] [--force]");
 const files=resultFiles(positionals.map(path=>resolve(path)));
 const results=files.map(file=>JSON.parse(readFileSync(file,"utf8")));
 const date=values.date??results.map(result=>String(result.finishedAt??"")).sort().at(-1).slice(0,10);
 const record=buildRecord(results,{date,waivers:parseWaivers(values.waive),
  sources:files.map(file=>relative(repository,file).startsWith("..")?file:relative(repository,file))});
 const output=join(resolve(values.out),`${date}-rc-device-check.json`);
 if(existsSync(output)&&!values.force)throw Error(`${output} exists; pass --force to replace it`);
 writeFileSync(output,`${JSON.stringify(record,null,1)}\n`);
 console.log(`Wrote ${output}`);
 console.log(`Verdict: ${record.verdict}. Build ${record.build.commit?.slice(0,12)??"mixed or unknown"}${record.build.clean?"":" (not clean)"}.`);
 for(const item of record.checklist)console.log(`  ${item.status.padEnd(7)} ${item.title}`);
 for(const issue of record.issues)console.log(`  - ${issue}`);
}

const entry=process.argv[1];
if(entry&&existsSync(entry)&&realpathSync(entry)===realpathSync(fileURLToPath(import.meta.url))){
 try{await main(process.argv.slice(2));}
 catch(error){console.error(error.message);process.exitCode=1;}
}
