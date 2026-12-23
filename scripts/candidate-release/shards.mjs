/** Qualification ranges and their build dependencies from the full candidate plan. */
import {nativeColdCaseIds,nativeColdTests} from "../native-cold-restart-plan.mjs";
import {reconciledPacketCaseIds} from "../reconciled-packet-recovery-plan.mjs";
import {candidateScriptContractGroups} from "./plan.mjs";
import {sealedRestartChoicesStage,sealedRestartChoicesTest} from "./sealed-restart-choices.mjs";
const activationHostedBuilds = ["native-suggestion-room-host", "native-handover-activation-host-build"];
const jointHandoverBuilds = [...activationHostedBuilds, "joint-handover-cohort-host"];
const localMetadataBuilds = ["native-suggestion-room-host"];
const localRecoveryBuilds = ["selected-delivery-native-host", ...localMetadataBuilds];
const serverMetadataBuilds = ["server-metadata-native-host", "server-native-dependencies-host"];
const serverPacketBuilds = [...serverMetadataBuilds, "server-packet-inspection-native-host"];
const completeHistoryBuilds = ["native-complete-cohort", "native-complete-image-cohort"];
const roomInventoryBuilds = ["native-room-participant-inventory"];
const serverInventoryBuilds = ["native-server-generation-inventory"];
const segmentedHistoryBuilds = ["segmented-relay-native-host", "segmented-retained-native-host"];
const editorBuilds = ["editor-build"];
const scriptContractBuilds = [
 ...editorBuilds, ...segmentedHistoryBuilds, ...roomInventoryBuilds, ...serverInventoryBuilds, ...completeHistoryBuilds,
 ...localRecoveryBuilds, ...jointHandoverBuilds.slice(1), "metadata-reconciliation-root-host", ...serverPacketBuilds,
 "functional-native-fixtures", "sdk-native-publication-fixture",
];
/** Fixture stages a script-contract group builds first, keyed by the workspace tests that consume them. */
const scriptContractFixtures = [
 [sealedRestartChoicesStage, [sealedRestartChoicesTest]],
 ["sdk-native-activation-fixture", [
  "scripts/native-activation-coordinated.test.mjs",
  "scripts/native-joint-source-unknown-native.test.mjs",
 ]],
 ["native-cold-restart-native-host", nativeColdTests.map(name=>"scripts/"+name)],
 ["native-joint-process-fixture", [
  "scripts/joint-reassociation-complete-native.test.mjs",
  "scripts/joint-reassociation-repeated-native.test.mjs",
  "scripts/joint-reassociation-pending-repeated-native.test.mjs",
  "scripts/native-joint-process-recovery.test.mjs",
  "scripts/native-joint-process-refusal.test.mjs",
 ]],
 ["native-recovery-raster-fixture", ["scripts/generation-recovery-raster-native.test.mjs"]],
 ["native-process-recovery-fixture", [
  "scripts/native-process-recovery-direct.test.mjs",
  "scripts/native-process-recovery-failed-boot.test.mjs",
  "scripts/native-process-recovery-coordinated.test.mjs",
 ]],
 ["reconciled-packet-native-host", [
  "scripts/reconciled-packet-current-compat.test.mjs",
  "scripts/reconciled-packet-recovery-native.test.mjs",
 ]],
];
export const scriptContractFixtureConsumers = Object.freeze(Object.fromEntries(
 scriptContractFixtures.map(([stage,consumers])=>[stage,Object.freeze([...consumers])])));

/**
 * Build prerequisites of one script-contract group, derived only from that group's own files: the shared
 * script-contract builds plus the fixture of each consumer it holds. Moving a file between packed groups
 * therefore changes only the fixture part of those two groups.
 */
export function scriptContractGroupPrerequisites(id, files) {
 if (id==="script-contracts-record-cut-snapshot") return ["native-complete-image-cohort"];
 return [
  ...scriptContractBuilds,
  ...scriptContractFixtures.filter(([,consumers])=>consumers.some(file=>files.includes(file))).map(([stage])=>stage),
 ];
}
const completeHistoryPairs = [
 "complete-history-provider",
 "room-record-cut",
 "room-asset-approval",
 "retained-native-continuation",
 "selected-owner",
 "selected-reconciliation",
];
const nativeRoomPairs = [
 "native-room-execution",
 "native-room-actor-routes",
 "native-actor-transfer-intrinsics",
 "native-room-run",
 "native-room-promotion",
 "cold-room-recovery",
 "completed-room-inspection",
 "journal-source-opening",
 "cold-room-execution",
];
function sourceAndInstalledShards(ids, prerequisites) {
 return ids.flatMap(id=>[
  [id+"-source", id, prerequisites],
  [id+"-installed", "installed-"+id, prerequisites],
 ]);
}
const boundaries = [
 ["native", "independent-native-consumer"],
 ["runtime-packages", "collaboration-build"],
 ["local-history", "installed-flat-local-participant"],
 ["participant-cohorts", "installed-independent-operation-portable"],
 ["restored-history", "installed-reader-runtime"],
 ["record-readers", "installed-fresh-delivery-history"],
 ["owner-lifecycle", "canonical-source-readers"],
 ["managed-sdk", "native-history-read"],
 ["segmented-relay", "shared-asset-archive-history", ["editor-build"]],
 ["participant-recovery", "retained-owner-save-retries", ["editor-build"]],
 ["physical-room-catalogs", "installed-physical-catalog-v3", ["editor-build"]],
 ["physical-operation-custody", "installed-relay-quiescence", [
  "editor-build", "segmented-relay-native-host", "native-room-participant-inventory", "native-server-generation-inventory",
 ]],
 ["selected-delivery", "installed-local-review-restore", ["editor-build", ...segmentedHistoryBuilds]],
 ["metadata-handover", "handover-native-activation-native", [
  "editor-build", "segmented-relay-native-host", "segmented-retained-native-host", "selected-delivery-native-host",
 ]],
 ["native-handover-activation-installed", "installed-handover-native-activation", activationHostedBuilds],
 ["joint-handover-source", "joint-handover-native", activationHostedBuilds],
 ["joint-handover-installed", "installed-joint-handover", jointHandoverBuilds],
 ["cold-joint-handover-source", "cold-joint-handover-native", jointHandoverBuilds],
 ["cold-joint-handover-installed", "installed-cold-joint-handover", jointHandoverBuilds],
 ["sealed-joint-recovery-source", "sealed-joint-process-recovery-native", jointHandoverBuilds],
 ["sealed-joint-recovery-installed", "installed-sealed-joint-process-recovery", jointHandoverBuilds],
 ["native-suggestion-delivery", "installed-native-suggestion-delivery", ["metadata-native-hosts", "native-suggestion-room-host"]],
 ["native-revision-delivery", "installed-native-revision-delivery", ["metadata-native-hosts", "native-suggestion-room-host"]],
 ["local-metadata-records", "installed-local-metadata-assets-records", localMetadataBuilds],
 ["local-metadata-references", "installed-local-metadata-room-references", localMetadataBuilds],
 ["local-metadata-availability", "installed-local-metadata-availability", localMetadataBuilds],
 ["local-metadata-materialization", "installed-local-metadata-materialization", localRecoveryBuilds],
 ["recoverable-metadata", "installed-recoverable-metadata", localRecoveryBuilds],
 ["metadata-server-bytes", "installed-metadata-server-bytes", localRecoveryBuilds],
 ["server-metadata", "installed-server-metadata", ["metadata-reconciliation-root-host"]],
 ["server-native-dependencies", "installed-server-native-dependencies", ["server-metadata-native-host"]],
 ["local-metadata-receipt-containment", "installed-local-metadata-receipt-containment", ["server-metadata-native-host"]],
 ["local-metadata-packet-recovery", "installed-local-metadata-packet-recovery", ["server-metadata-native-host"]],
 ["server-packet-recovery", "installed-server-packet-recovery", serverMetadataBuilds],
 ["current-server-packet-reconciliation", "installed-current-server-packet-reconciliation", serverPacketBuilds],
 ["independent-current-reconciliation", "installed-independent-current-reconciliation", serverPacketBuilds],
 ...nativeColdCaseIds.flatMap((id,index)=>[
  ["native-cold-restart-"+id+"-source", "native-cold-restart-source-"+id, index===0?[]:["native-cold-restart-native-host"]],
  ["native-cold-restart-"+id+"-installed", "installed-native-cold-restart-"+id, ["native-cold-restart-native-host"]],
 ]),
 ...reconciledPacketCaseIds.flatMap((id,index)=>[
  ["reconciled-packet-"+id+"-source", "reconciled-packet-recovery-source-"+id, index===0?[]:["reconciled-packet-native-host"]],
  ["reconciled-packet-"+id+"-installed", "installed-reconciled-packet-recovery-"+id, ["reconciled-packet-native-host"]],
 ]),
 ["metadata-reconciliation-source","metadata-reconciliation-native",localMetadataBuilds],
 ["metadata-reconciliation-installed","installed-metadata-reconciliation",[...localMetadataBuilds,"metadata-reconciliation-companion-hosts"]],
 ["native-version-delivery","installed-native-version-delivery",["segmented-relay-native-host","selected-delivery-native-host"]],
 ["held-metadata","installed-held-metadata",["selected-delivery-native-host"]],
 ["metadata-work","installed-metadata-work",["editor-build","metadata-native-hosts"]],
 ["selected-room-storage","installed-selected-room-storage",["selected-delivery-native-host"]],
 ["generation-component-reconstruction-source","generation-component-reconstruction",["native-complete-cohort","native-complete-image-cohort"]],
 ["generation-component-reconstruction-installed","installed-generation-component-reconstruction",["native-complete-cohort","native-complete-image-cohort"]],
 ["generation-native-reconstruction-source","generation-native-reconstruction",["native-complete-cohort","native-complete-image-cohort"]],
 ["generation-native-reconstruction-installed","installed-generation-native-reconstruction",["native-complete-cohort","native-complete-image-cohort"]],
 ["generation-native-execution-source","generation-native-execution"],
 ["generation-native-execution-installed","installed-generation-native-execution"],
 ...sourceAndInstalledShards(["selected-generation-reconciliation", "generation-history-provider"], []),
 ...sourceAndInstalledShards(completeHistoryPairs, completeHistoryBuilds),
 ["accepted-native", "installed-accepted-native", completeHistoryBuilds],
 ["native-recovery", "installed-native-recovery", completeHistoryBuilds],
 ["native-import-input", "installed-native-import-input", completeHistoryBuilds],
 ["native-execution", "installed-native-execution", completeHistoryBuilds],
 ...sourceAndInstalledShards(["native-reconstruction"], completeHistoryBuilds),
 ["native-actor-root", "installed-native-actor-root", completeHistoryBuilds],
 ["native-actor-retirement", "installed-native-actor-retirement", completeHistoryBuilds],
 ...sourceAndInstalledShards(nativeRoomPairs, completeHistoryBuilds),
 ["physical-room-catalog-and-staging", "physical-room-stage", serverInventoryBuilds],
 ["physical-room-operation", "physical-room-operation", serverInventoryBuilds],
 ["physical-room-recovery-control", "physical-recovery-control", completeHistoryBuilds],
 ["physical-room-recovery-assets", "physical-recovery-assets", completeHistoryBuilds],
 ["room-custody-and-startup", "initial-read-only-recovery", roomInventoryBuilds],
 ["room-catalog-and-owner-handoffs", "retained-room-owner-handoffs", roomInventoryBuilds],
 ["room-replay-and-catalog", "room-recovery-catalog", roomInventoryBuilds],
 ["room-catalog-v2", "room-operational-recovery-v2", roomInventoryBuilds],
 ["editor-session-and-search", "search-managed-startup", editorBuilds],
 ["editor-source-controls", "fullscreen-sdk-and-controls", editorBuilds],
 ["editor-types-and-pairing", "installed-editor-pairing", editorBuilds],
 ["editor-installed-workflows", "installed-session-backups", editorBuilds],
 ["installed-core-history", "installed-read-only-history"],
 ["installed-independent-history", "installed-native-history-read"],
 ["installed-segmented-delivery", "installed-independent-delivery-recovery", segmentedHistoryBuilds],
 ["installed-generation-room-storage", "installed-generation-room", ["segmented-retained-native-host"]],
 ["installed-physical-room-catalogs", "installed-physical-room-operation", serverInventoryBuilds],
 ["installed-recovery-control", "installed-canonical-source-readers", completeHistoryBuilds],
 ["installed-room-recovery-v2", "installed-room-operational-recovery-v2", roomInventoryBuilds],
 ["installed-archives-and-portable-relay", "portable-relay-legacy-handover"],
 ["installed-distribution", "installed-assets-comments-versions", ["installed-rich-interchange", "functional-native-fixtures"]],
 ["typescript-contracts", "typescript-diagnostics-tests", editorBuilds],
 ["script-contract-native-fixtures", "native-process-recovery-fixture"],
 ...candidateScriptContractGroups.map(({id,files},index)=>[
  id, index===candidateScriptContractGroups.length-1?"readiness-inventory":id,
  scriptContractGroupPrerequisites(id,files),
 ]),
];
const sdkPrerequisites = [
 "default-typescript-build",
 "paired-local-runtime",
 "paired-shared-runtime",
 "rich-browser-build",
 "collaboration-build",
];
export const candidateShardIds = Object.freeze(boundaries.map(([id]) => id));

export function candidateShardSelectionIds(selection) {
 if (typeof selection !== "string") return [];
 const endpoints = selection.split("..");
 const first = candidateShardIds.indexOf(endpoints[0]);
 if (endpoints.length === 1) return first < 0 ? [] : [endpoints[0]];
 const last = candidateShardIds.indexOf(endpoints[1]);
 return endpoints.length === 2 && first >= 0 && last > first ? candidateShardIds.slice(first, last + 1) : [];
}

export function candidateShardPlan(plan, id) {
 const selected = candidateShardSelectionIds(id);
 if (plan.profile !== "full" || !selected.length) {
  throw Error("Choose a known shard or forward shard range of the full candidate profile");
 }
 const positions = new Map(plan.checks.map((check,index) => [check.id,index]));
 const endIndexes = boundaries.map(([, end]) => positions.get(end));
 if (endIndexes.some((end, index) => end === undefined || end <= (endIndexes[index - 1] ?? -1))) {
  throw Error("Candidate shard boundaries diverged from the full plan");
 }
 const first = candidateShardIds.indexOf(selected[0]);
 const start = (endIndexes[first - 1] ?? -1) + 1;
 const checks = plan.checks.slice(start, endIndexes[first + selected.length - 1] + 1);
 const prerequisiteIds = new Set();
 for (const [offset, shard] of selected.entries()) {
  const index = first + offset;
  if (index < 2) continue;
  for (const prerequisite of [...sdkPrerequisites, ...(boundaries[index][2] ?? [])]) {
   const position = positions.get(prerequisite);
   if (position === undefined || position > endIndexes[index - 1]) {
    throw Error(`Candidate shard ${shard} is missing a preceding build prerequisite`);
   }
   if (position < start) prerequisiteIds.add(prerequisite);
  }
 }
 const setup = plan.checks.slice(0, start).filter(check => prerequisiteIds.has(check.id));
 return {
  ...plan,
  deferred:["full-candidate-qualification"],
  checks:[...setup, ...checks],
  shard:{id, prerequisites:setup.map(check => check.id), stages:checks.map(check => check.id)},
 };
}

/**
 * Prerequisites a script-contract group's shard would build for `files`, in full-plan order: the same rule
 * candidateShardPlan applies, usable for a hypothetical packing (tests add files to check stability).
 */
export function scriptContractShardPrerequisites(plan, id, files) {
 const needed = new Set([...sdkPrerequisites, ...scriptContractGroupPrerequisites(id, files)]);
 const start = plan.checks.findIndex(check => check.id === id);
 if (start < 0) throw Error(`Unknown script-contract group ${id}`);
 if ([...needed].some(stage => !plan.checks.slice(0, start).some(check => check.id === stage))) {
  throw Error(`Candidate shard ${id} is missing a preceding build prerequisite`);
 }
 return plan.checks.slice(0, start).filter(check => needed.has(check.id)).map(check => check.id);
}

/**
 * The union of the selected shards' build prerequisites, once each in full-plan order. A prepare job
 * runs this plan and hands the outputs to the shard jobs (see prebuilt.mjs); it qualifies nothing itself.
 */
export function candidatePrerequisitePlan(plan, ids) {
 if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length || ids.some(id => !candidateShardIds.includes(id))) {
  throw Error("Choose known, distinct shards of the full candidate profile");
 }
 // A prerequisite that is itself a qualification job (a script-contract group whose run leaves a
 // fixture) stays with the one shard that consumes it, so it never serializes the whole fan-out.
 const needed = new Set(ids.flatMap(id => candidateShardPlan(plan, id).shard.prerequisites)
  .filter(stage => !candidateShardIds.includes(stage)));
 if (!needed.size) throw Error("The selected shards have no build prerequisites to prepare");
 const checks = plan.checks.filter(check => needed.has(check.id));
 return {
  ...plan,
  deferred:["full-candidate-qualification"],
  checks,
  prerequisites:{shards:[...ids], stages:checks.map(check => check.id)},
 };
}
