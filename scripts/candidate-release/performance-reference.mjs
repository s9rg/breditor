/** Reference host selection for the approved V1 performance budgets. */
import assert from "node:assert/strict";

export function performanceReference({platform,arch,host},{requireHosted=false}={}){
 const hosted=platform==="linux"&&arch==="x64"&&host.logicalCpus===4&&
  /\b(?:EPYC|Xeon)\b/iu.test(host.cpu);
 if(requireHosted)assert.ok(hosted,"Performance qualification requires a four-vCPU x86-64 Linux EPYC or Xeon runner");
 if(hosted)return "hosted";
 if(platform==="darwin"&&arch==="arm64"&&host.cpu==="Apple M1 Pro")return "desktop";
}
