/** Workspace script tests that no dedicated stage runs, packed into bounded jobs by measured duration. */
import {readdirSync,readFileSync} from "node:fs";

const isolated = {
 "script-contracts-record-cut-snapshot": "record-cut-snapshot.test.mjs",
 "script-contracts-joint-activation": "joint-activation-complete-native.test.mjs",
 "script-contracts-joint-handover": "joint-handover-activation-complete-native.test.mjs",
 "script-contracts-joint-reassociation": "joint-reassociation-complete-native.test.mjs",
 "script-contracts-joint-reassociation-repeated": "joint-reassociation-repeated-native.test.mjs",
 "script-contracts-joint-reassociation-pending-repeated": "joint-reassociation-pending-repeated-native.test.mjs",
 "script-contracts-cold-joint-activation": "cold-joint-activation-complete-native.test.mjs",
 "script-contracts-cold-joint-handover": "cold-joint-handover-activation-complete-native.test.mjs",
 "script-contracts-sealed-joint-recovery": "sealed-joint-process-recovery-complete-native.test.mjs",
};
export const scriptContractConcurrency = 2;
/** Estimated wall time per packed group, well under the four-hour stage timeout. */
export const scriptContractTargetSeconds = 9000;
const durations = JSON.parse(readFileSync(new URL("./script-contract-durations.json",import.meta.url),"utf8")).seconds;
const measured = Object.values(durations).sort((a,b)=>a-b);
const unknownSeconds = measured[Math.floor(measured.length/2)];

/** Measured seconds for one workspace test file; unmeasured files count as the median. */
export function scriptContractSeconds(name) {
 return Object.hasOwn(durations,name)?durations[name]:unknownSeconds;
}

/** Estimated wall time when node --test starts the files in order on the bounded workers. */
export function scriptContractWallSeconds(names) {
 const workers = Array(scriptContractConcurrency).fill(0);
 for (const name of names) {
  const next = workers.indexOf(Math.min(...workers));
  workers[next] += scriptContractSeconds(name);
 }
 return Math.max(...workers);
}

const slowestFirst = (a,b) => scriptContractSeconds(b)-scriptContractSeconds(a) || (a<b?-1:a>b?1:0);

function pack(files, count) {
 const groups = Array.from({length:count},()=>({seconds:0,files:[]}));
 for (const file of [...files].sort(slowestFirst)) {
  const group = groups.reduce((best,row)=>row.seconds<best.seconds?row:best);
  group.seconds += scriptContractSeconds(file);
  group.files.push(file);
 }
 return groups.map(group=>group.files.sort(slowestFirst));
}

/** Every workspace test outside `dedicated` (repository-relative paths) runs in exactly one group. */
export function packScriptContractGroups(dedicated) {
 const isolatedFiles = new Set(Object.values(isolated));
 const remaining = readdirSync(new URL("../",import.meta.url))
  .filter(name=>name.endsWith(".test.mjs")&&!isolatedFiles.has(name)&&!dedicated.has("scripts/"+name)).sort();
 const total = remaining.reduce((sum,name)=>sum+scriptContractSeconds(name),0);
 let count = Math.max(1,Math.ceil(total/(scriptContractConcurrency*scriptContractTargetSeconds)));
 let groups = pack(remaining,count);
 while (count < remaining.length && groups.some(files=>scriptContractWallSeconds(files)>scriptContractTargetSeconds)) {
  groups = pack(remaining,++count);
 }
 return Object.freeze([
  ...Object.entries(isolated).map(([id,file])=>({id,files:[file]})),
  ...groups.map((files,index)=>({id:`script-contracts-${String(index+1).padStart(2,"0")}`,files})),
 ].map(({id,files})=>Object.freeze({id,files:Object.freeze(files.map(name=>"scripts/"+name))})));
}
