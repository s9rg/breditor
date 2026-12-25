/** Hosted qualification tiers: which full-plan shards and focused profiles one dispatch runs.
 * The candidate workflow reads these sets through candidateDispatchMatrix; it never lists them itself. */
import {candidateCheckProfiles,candidateReleasePlan,pinnedHistoricalReadersStage} from "./plan.mjs";
import {candidateShardIds,candidateShardPlan,candidateShardSelectionIds} from "./shards.mjs";
import {supportsHostedArm64} from "./hosted-context.mjs";

const browserMatrices = ["default-matrix","editor-browser-matrix","rich-browser-matrix","shared-browser-matrix"];
/** Focused profiles the release-candidate tier runs alongside its shards. */
const releaseProfiles = [
 ...browserMatrices,
 "installed-application-network","installed-feature-browser","installed-generation-performance","installed-input-performance",
 "portable-relay-recovery",pinnedHistoricalReadersStage,
];
const numberedScriptContracts = candidateShardIds.filter(id=>/^script-contracts-[0-9]+$/u.test(id));
/** Native-held suggestion and revision delivery (docs/NATIVE_SUGGESTION_DELIVERY.md): run nightly as well. */
const nativeDelivery = ["native-suggestion-delivery","native-revision-delivery"];

export const candidateTiers = Object.freeze({
 // Daily on main: Rust format/lint/tests with the relay suite, the packed workspace script tests, the browser
 // matrices and the native-held suggestion and revision delivery qualifications (tracked-changes evidence on
 // every main commit, not only a manual release candidate; the delivery path itself stays private).
 // The pinned hosted SDK upgrade and rollback probe also runs nightly.
 nightly:Object.freeze({shards:Object.freeze(["native",...numberedScriptContracts,...nativeDelivery]),profiles:Object.freeze([...browserMatrices,pinnedHistoricalReadersStage])}),
 // Manual before a release candidate: the whole sharded full plan and every browser/performance profile.
 "release-candidate":Object.freeze({shards:candidateShardIds,profiles:Object.freeze(releaseProfiles)}),
 // Owner decision 2026-12-24: the frozen pre-tag qualification run. Same shards, profiles and prepared
 // prerequisites as release-candidate, but its plan job runs the plain (non-failing) readiness audit instead of
 // --require-pre-rc, because the open gates close from this run's own results. The strict check and the
 // release-candidate tier still guard the final tag.
 qualify:Object.freeze({shards:candidateShardIds,profiles:Object.freeze([...releaseProfiles])}),
});
export const candidateTierNames = Object.freeze(Object.keys(candidateTiers));
/** Concurrent qualification jobs per dispatch, inside the account's twenty-job hosted limit. */
export const candidateTierParallelism = Object.freeze({direct:6,prebuilt:14});

function entry(profile,shard="none",architecture="x64",prebuilt=false){
 return {profile,shard,architecture,prebuilt};
}

/** Shards whose plan carries build prerequisites from earlier shards; only those reuse the prepared bundle. */
export function shardNeedsPrerequisites(id,full=candidateReleasePlan({profile:"full",environment:{}})){
 return candidateShardPlan(full,id).shard.prerequisites.length>0;
}

/**
 * One dispatch becomes up to two job matrices: `direct` jobs build their own inputs, `prebuilt` jobs
 * start after the prepare job and reuse its prerequisite bundle. `prerequisites` names the tier whose
 * shard prerequisites the prepare job builds, or is empty when nothing needs preparing.
 */
export function candidateDispatchMatrix({event,tier="none",profile="full",shard="none",architecture="x64"}){
 tier=tier||"none";shard=shard||"none";architecture=architecture||"x64";
 if(event==="schedule")tier="nightly";
 else if(event!=="workflow_dispatch")throw Error("Candidate qualification runs on a manual dispatch or the nightly schedule");
 if(tier!=="none"){
  if(!Object.hasOwn(candidateTiers,tier))throw Error("Choose a known candidate qualification tier");
  if(event==="workflow_dispatch"&&(profile!=="full"||shard!=="none"||architecture!=="x64")){
   throw Error("A tier dispatch selects its own profiles and shards; leave profile, shard and architecture at their defaults");
  }
  const full=candidateReleasePlan({profile:"full",environment:{}});
  const {shards,profiles}=candidateTiers[tier];
  const prepared=shards.filter(id=>shardNeedsPrerequisites(id,full));
  return {
   tier,
   direct:[...shards.filter(id=>!prepared.includes(id)).map(id=>entry("full",id)),...profiles.map(name=>entry(name))],
   prebuilt:prepared.map(id=>entry("full",id,"x64",true)),
   prerequisites:prepared.length?tier:"",
  };
 }
 if(!candidateCheckProfiles.includes(profile))throw Error("Choose a known candidate profile");
 if(shard!=="none"&&(profile!=="full"||!candidateShardSelectionIds(shard).length)){
  throw Error("Choose a known shard or forward shard range of the full candidate profile");
 }
 if(!["x64","arm64"].includes(architecture))throw Error("Choose a known candidate runner architecture");
 if(architecture==="arm64"){
  const base=candidateReleasePlan({profile,environment:{}});
  const plan=shard==="none"?base:candidateShardPlan(base,shard);
  if(!supportsHostedArm64({profile,shard,event},plan))throw Error("ARM64 is available only for the unsharded relay-tenant-staging dispatch");
 }
 return {tier,direct:[entry(profile,shard,architecture)],prebuilt:[],prerequisites:""};
}
