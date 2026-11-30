/** Full workspace script coverage with bounded jobs and isolated long-running native flows. */
import {readdirSync} from "node:fs";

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
const files = readdirSync(new URL("../",import.meta.url)).filter(name=>name.endsWith(".test.mjs")).sort();
const isolatedFiles = new Set(Object.values(isolated));
const remaining = files.filter(name=>!isolatedFiles.has(name));
const maximumFilesPerGroup = 24;
const groupCount = Math.ceil(remaining.length/maximumFilesPerGroup);
const groups = Array.from({length:groupCount},()=>[]);
// Spread related file families across jobs instead of concentrating them alphabetically.
for(const [index,file] of remaining.entries())groups[index%groupCount].push(file);

export const candidateScriptContractGroups = Object.freeze([
 ...Object.entries(isolated).map(([id,file])=>({id,files:[file]})),
 ...groups.map((files,index)=>({id:`script-contracts-${String(index+1).padStart(2,"0")}`,files})),
].map(({id,files})=>Object.freeze({id,files:Object.freeze(files.map(name=>"scripts/"+name))})));
