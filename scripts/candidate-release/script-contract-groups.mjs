/** Workspace script tests that no dedicated stage runs, packed into bounded jobs by measured duration. */
import {readdirSync,readFileSync} from "node:fs";
import {sealedRestartChoicesStage,sealedRestartChoicesTest} from "./sealed-restart-choices.mjs";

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
/**
 * Expected hosted wall time per packed group, including a fixture producer it runs first. With a few
 * minutes of prepared setup this keeps every script-contract job well under the six-hour job limit.
 */
export const scriptContractTargetSeconds = 12600;
const record = JSON.parse(readFileSync(new URL("./script-contract-durations.json",import.meta.url),"utf8"));
/** Per-file seconds understate a hosted node --test stage; the record carries the observed factor. */
export const scriptContractHostedScale = record.hostedScale;
const durations = record.seconds;
const measured = Object.values(durations).sort((a,b)=>a-b);
const unknownSeconds = measured[Math.floor(measured.length/2)];

/** Expected hosted seconds for one workspace test file; unmeasured files count as the median. */
export function scriptContractSeconds(name) {
 return Math.round((Object.hasOwn(durations,name)?durations[name]:unknownSeconds)*scriptContractHostedScale);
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

const consumer = sealedRestartChoicesTest.slice("scripts/".length);
/** The group holding the sealed-choice consumer first runs the cold handover group that writes its fixture. */
export const scriptContractProducerSeconds = scriptContractSeconds(isolated[sealedRestartChoicesStage]);

/** Estimated wall time of a packed group's job: its fixture producer, if any, then its own files. */
export function scriptContractGroupSeconds(names) {
 return (names.includes(consumer)?scriptContractProducerSeconds:0)+scriptContractWallSeconds(names);
}

const slowestFirst = (a,b) => scriptContractSeconds(b)-scriptContractSeconds(a) || (a<b?-1:a>b?1:0);

function pack(files, count) {
 const groups = Array.from({length:count},()=>({seconds:0,files:[]}));
 // The producer occupies both workers' time budget in the consumer's group, so that group packs fewer files.
 const seeded = files.includes(consumer);
 if (seeded) groups[0].seconds = scriptContractConcurrency*scriptContractProducerSeconds;
 for (const file of [...files].sort(slowestFirst)) {
  const group = seeded&&file===consumer?groups[0]:groups.reduce((best,row)=>row.seconds<best.seconds?row:best);
  group.seconds += scriptContractSeconds(file);
  group.files.push(file);
 }
 return groups.map(group=>group.files.sort(slowestFirst));
}

/**
 * Every workspace test outside `dedicated` (repository-relative paths) runs in exactly one group.
 * `names` defaults to the `scripts/*.test.mjs` file names on disk; tests pass a changed set to check stability.
 */
export function packScriptContractGroups(dedicated, names=readdirSync(new URL("../",import.meta.url))) {
 const isolatedFiles = new Set(Object.values(isolated));
 const remaining = [...names]
  .filter(name=>name.endsWith(".test.mjs")&&!isolatedFiles.has(name)&&!dedicated.has("scripts/"+name)).sort();
 const total = remaining.reduce((sum,name)=>sum+scriptContractSeconds(name),0)+
  (remaining.includes(consumer)?scriptContractConcurrency*scriptContractProducerSeconds:0);
 let count = Math.max(1,Math.ceil(total/(scriptContractConcurrency*scriptContractTargetSeconds)));
 let groups = pack(remaining,count);
 while (count < remaining.length && groups.some(files=>scriptContractGroupSeconds(files)>scriptContractTargetSeconds)) {
  groups = pack(remaining,++count);
 }
 return Object.freeze([
  ...Object.entries(isolated).map(([id,file])=>({id,files:[file]})),
  ...groups.map((files,index)=>({id:`script-contracts-${String(index+1).padStart(2,"0")}`,files})),
 ].map(({id,files})=>Object.freeze({id,files:Object.freeze(files.map(name=>"scripts/"+name))})));
}
