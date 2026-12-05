/** Actual native owners, durable intent, complete stores and later selective Undo/Redo. */
import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {realpathSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {promisify} from "node:util";
import {SharedParticipantRecovery,SharedParticipantBackup,OperationalSharedParticipant,SharedRichEditor,createSharedDocumentEditor} from "../packages/breditor-collaboration/dist/index.js";
import {readRichAssetBackup} from "../packages/breditor-experimental-rich-content/index.js";
import {probeParticipantRecovery} from "./probe-participant-recovery.mjs";
import {probeDocumentParticipantRecovery} from "./probe-document-participant-recovery.mjs";
import {operationAsset,operationPixel,OperationFixtureImage} from "./fixtures/participant-recovery/operation-pixels.mjs";
import {checkParticipantOperationFaults} from "./fixtures/participant-recovery/operation-faults.mjs";
import {checkParticipantHandoffBoundaries} from "./fixtures/participant-recovery/handoff-boundaries.mjs";
import {checkParticipantManagedHandoffs} from "./fixtures/participant-recovery/managed-handoffs.mjs";

async function storeSnapshot(parts,paired){const archive=await readRichAssetBackup(await parts.uploads.exportBackup());try{return{document:parts.session.core.checkpointJson(),review:paired?parts.session.core.reviewCheckpoint():null,paired:paired?parts.session.exportRecovery():null,suggestions:parts.sources.suggestions?.exportRecovery()??null,revisions:parts.sources.revisions?.exportRecovery()??null,versions:parts.sources.versions?.exportRecovery()??null,uploads:archive.entries()};}finally{archive.dispose();}}
async function closeParts(parts){await parts.sources.revisions?.close();await parts.sources.suggestions?.close();await parts.sources.versions?.close();await parts.session.close();parts.uploads.close();}
async function discardParts(parts){try{await parts.sources.revisions?.discardAndClose();}finally{try{await parts.sources.suggestions?.discardAndClose();}finally{try{await parts.sources.versions?.discardAndClose();}finally{try{await parts.session.discardAndClose();}finally{parts.uploads.close();}}}}}
async function measureParticipantOperation(directory,family="all"){
 const counts={cases:0,custodyTransfers:0,borrowedBackupDisposals:0,coldReopens:0,readonlyReopens:0,peerImports:0,futureDocumentCheckpoints:0,futureReviewCheckpoints:0,newQueuedProposals:0,newQueuedVersions:0,retainedUploads:0,networkCalls:0};let faults;
 const handoffBoundaries={nativeFamilies:0,readyAuthority:0,readyAbort:0,readyCallbackAbort:0,operationalAuthority:0,operationalAbort:0,operationalCallbackAbort:0,coldReopens:0,futureDocumentCheckpoints:0,futureReviewCheckpoints:0};
 const managedHandoffs={nativeFamilies:0,readySourceUpgrade:0,operationalSourceUpgrade:0,readyCoreRetire:0,operationalCoreRetire:0,readableSourceExports:0,unchangedStoredRecords:0,freshRecoveries:0,futureDocumentCheckpoints:0,futureReviewCheckpoints:0};
 const check=async({input,recovered,config,restore,profile})=>{
  await recovered.close();const paired=input.session.kind.includes("paired"),natural=input.expected.identity.source.history==="typing-v1",tag=`${input.database}-operation`,destinations=Object.fromEntries(Object.entries(input.destinations).map(([k,v])=>[k,`${v}-operation`])),oldImage=Object.getOwnPropertyDescriptor(globalThis,"Image");Object.defineProperty(globalThis,"Image",{value:OperationFixtureImage,configurable:true});
  let backup,attempt,ready,operation,parts,reference,peer;
  try{
   const boundaries=await checkParticipantHandoffBoundaries(input,restore);for(const[key,value]of Object.entries(boundaries))handoffBoundaries[key]+=value;handoffBoundaries.nativeFamilies++;
   const managed=await checkParticipantManagedHandoffs(input,restore);for(const[key,value]of Object.entries(managed))managedHandoffs[key]+=value;managedHandoffs.nativeFamilies++;
   if(counts.cases===0||(family==="all"&&counts.cases===30)){const callbacks=await checkParticipantHandoffBoundaries(input,restore,{faults:["callback-abort"]});for(const[key,value]of Object.entries(callbacks))handoffBoundaries[key]+=value;}
   const expected=input.expected,originalRecords=input.backup.records();backup=await SharedParticipantBackup.read(input.backup.file(),expected);const selected={...input,database:`${tag}-recovery`,destinations,backup};attempt=await SharedParticipantRecovery.begin(selected);ready=await attempt.finish();await attempt.close();attempt=undefined;
   const coreOptions={...(selected.session.options.reviewedHistory?{reviewedHistory:selected.session.options.reviewedHistory}:{}),...(expected.identity.source.searchHistory?{searchHistory:"search-v1"}:{})},document=backup.records().find(r=>r.kind==="document").json;
   reference=expected.identity.source.selectionEditing==="document-v1"?createSharedDocumentEditor(restore(document),coreOptions):new SharedRichEditor(restore(document),coreOptions);if(paired)reference.enableReview(selected.session.options.review,JSON.parse(backup.records().find(r=>r.kind==="paired-session").json).reviewCheckpointJson);
   operation=await OperationalSharedParticipant.begin({database:tag,recovered:ready,expected,checkAuthority(){}});assert.deepEqual(operation.origin(),expected);assert.deepEqual(await operation.progress(),{phase:"operational"});await ready.close();ready=undefined;counts.custodyTransfers++;backup.dispose();backup=undefined;await operation.check();counts.borrowedBackupDisposals++;
   const {backup:_backup,database:recoveryDatabase,...base}=selected,resume={...base,database:tag,recoveryDatabase,currentPolicy:{documentReadOnly:false,reviewAccess:paired?selected.session.options.review.access:null}};
   await assert.rejects(OperationalSharedParticipant.resume(resume),e=>e.code==="operation_admission");parts=await operation.intoParts();operation=undefined;const core=parts.session.core;core.setReadOnly(false);reference.setReadOnly(false);
   const block=paired?"p":"z-intro",point={block,offset:"0",affinity:"after"};for(const editor of [core,reference]){editor.select({kind:"text",anchor:point,focus:point});if(natural)editor.typeUser("Operation🙂","10000");else editor.type("Operation🙂");}
   peer=new SharedRichEditor(profile.join_frame("room","987",core.updateFrame()));peer.dispatch({commands:[{kind:"insert_text",data:{block,offset:0,text:"Peer "}}]});const frame=peer.updateFrame();await core.receiveFrame(frame);await reference.receiveFrame(frame);counts.peerImports++;
   if(paired){const anchorJson=core.captureReviewAnchor({kind:"document"}),action={kind:"create_thread",data:{anchorJson,body:"Operational comment"}};core.dispatchReview(action);reference.dispatchReview(action);}
   if(parts.sources.suggestions){parts.sources.suggestions.propose("Operational pending","10001",{scope:"commands",edit:{kind:"commands",data:[{kind:"insert_text",data:{block,offset:0,text:"Proposed only"}}]}});await parts.sources.suggestions.flush();counts.newQueuedProposals++;}
   if(parts.sources.versions){parts.sources.versions.saveVersion("Operational version","10002");await parts.sources.versions.flush();counts.newQueuedVersions++;}
   await parts.uploads.ingest(new Blob([operationPixel],{type:"image/png"}));await parts.uploads.cancel(operationAsset);await parts.uploads.retry(operationAsset);await parts.session.flush();assert.equal(core.checkpointJson(),reference.checkpointJson());if(paired)assert.equal(core.reviewCheckpoint(),reference.reviewCheckpoint());
   const saved=await storeSnapshot(parts,paired);await closeParts(parts);parts=undefined;
   operation=await OperationalSharedParticipant.resume({...resume,currentPolicy:{documentReadOnly:true,reviewAccess:paired?"read_only":null}});await operation.check();parts=await operation.intoParts();operation=undefined;assert.equal(parts.session.core.view().readOnly,true);assert.deepEqual(await storeSnapshot(parts,paired),saved);assert.throws(()=>parts.session.core.type("Denied"));if(paired)assert.throws(()=>parts.session.core.dispatchReview({kind:"create_thread",data:{anchorJson:parts.session.core.captureReviewAnchor({kind:"document"}),body:"Denied"}}));assert.deepEqual(await storeSnapshot(parts,paired),saved);counts.readonlyReopens++;counts.coldReopens++;await closeParts(parts);parts=undefined;
   operation=await OperationalSharedParticipant.resume(resume);await operation.check();parts=await operation.intoParts();operation=undefined;assert.deepEqual(await storeSnapshot(parts,paired),saved);counts.coldReopens++;
   for(const method of ["undo","redo","undo"]){parts.session.core[method]();reference[method]();assert.equal(parts.session.core.checkpointJson(),reference.checkpointJson());assert.ok(parts.session.core.documentJson().includes("Peer "));counts.futureDocumentCheckpoints++;if(paired){parts.session.core[`${method}Review`]();reference[`${method}Review`]();assert.equal(parts.session.core.reviewCheckpoint(),reference.reviewCheckpoint());counts.futureReviewCheckpoints++;}}
   await parts.session.flush();const pending=await storeSnapshot(parts,paired);await closeParts(parts);parts=undefined;operation=await OperationalSharedParticipant.resume(resume);parts=await operation.intoParts();operation=undefined;assert.deepEqual(await storeSnapshot(parts,paired),pending);counts.coldReopens++;
   parts.session.core.redo();reference.redo();assert.equal(parts.session.core.checkpointJson(),reference.checkpointJson());counts.futureDocumentCheckpoints++;if(paired){parts.session.core.redoReview();reference.redoReview();assert.equal(parts.session.core.reviewCheckpoint(),reference.reviewCheckpoint());counts.futureReviewCheckpoints++;}
   assert.deepEqual(new Uint8Array(await(await parts.uploads.blob(operationAsset)).arrayBuffer()),new Uint8Array(operationPixel));counts.retainedUploads+=(await parts.uploads.list()).length;assert.deepEqual(input.backup.records(),originalRecords);await closeParts(parts);parts=undefined;if(counts.cases===0&&family!=="document")faults=await checkParticipantOperationFaults(input,profile);counts.cases++;
  }catch(error){console.error("Operational participant case",config);throw error;}
  finally{if(parts)await discardParts(parts);await operation?.discardAndClose();await ready?.discardAndClose();await attempt?.close();backup?.dispose();reference?.dispose();peer?.dispose();if(oldImage)Object.defineProperty(globalThis,"Image",oldImage);else delete globalThis.Image;}
 };
 const paired=family==="document"?null:await probeParticipantRecovery(directory,{onRecovered:check});
 const document=family==="paired"?null:await probeDocumentParticipantRecovery(directory,{onRecovered:check});
 return {counts,handoffBoundaries,managedHandoffs,faults,paired,document};
}

function completeParticipantOperation({counts,handoffBoundaries,managedHandoffs,faults,paired,document}){
 assert.equal(paired.passed,true);
 assert.equal(document.passed,true);
 assert.ok(faults);
 assert.equal(counts.cases,66);assert.equal(counts.custodyTransfers,66);assert.equal(counts.borrowedBackupDisposals,66);assert.equal(counts.coldReopens,198);assert.equal(counts.readonlyReopens,66);assert.equal(counts.peerImports,66);assert.equal(counts.futureDocumentCheckpoints,264);assert.equal(counts.futureReviewCheckpoints,120);assert.equal(counts.newQueuedProposals,30);assert.equal(counts.newQueuedVersions,30);assert.equal(counts.retainedUploads,156);assert.equal(counts.networkCalls,0);
 assert.deepEqual(handoffBoundaries,{nativeFamilies:66,readyAuthority:66,readyAbort:66,readyCallbackAbort:2,operationalAuthority:66,operationalAbort:66,operationalCallbackAbort:2,coldReopens:268,futureDocumentCheckpoints:536,futureReviewCheckpoints:244});
 assert.deepEqual(managedHandoffs,{nativeFamilies:66,readySourceUpgrade:66,operationalSourceUpgrade:66,readyCoreRetire:66,operationalCoreRetire:66,readableSourceExports:264,unchangedStoredRecords:264,freshRecoveries:264,futureDocumentCheckpoints:528,futureReviewCheckpoints:240});
 return{format:"breditor/participant-operation-probe",formatVersion:1,passed:true,...counts,handoffBoundaries,managedHandoffs,faults,paired,document,scope:"Actual original native families and durable operation/source records, custody transfer and three current-state cold reopens, fresh readonly policy, local+peer edits, saved Redo, pending proposals/versions and whole old+new raster queues. After-release authority/cancellation refusals cover all66 families, including four in-callback aborts, and268 cold resumes with future document/review history. Native source-upgrade and direct retirement add264 refused handoffs and fresh exact recoveries, readable exports, unchanged stored records and future528document/240review checkpoints. All prior participant assertions retained. Node storage/lock/raster fixtures; not browser/process durability, parent catalog activation, current provider/auth closure or a generation bridge."};
}

export async function probeParticipantOperation(directory){
 return completeParticipantOperation(await measureParticipantOperation(directory));
}

// The recovery fixtures replace IndexedDB, browser globals and lease prototype
// methods. Each family needs a separate process to run concurrently.
async function runOperationFamilies(directory){
 const run=promisify(execFile);
 const probes=await Promise.allSettled(["paired","document"].map(async family=>{
  const {stdout}=await run(process.execPath,[fileURLToPath(import.meta.url),directory,family],{
   encoding:"utf8",timeout:360000,maxBuffer:1024*1024,
  });
  return JSON.parse(stdout);
 }));
 for(const probe of probes)if(probe.status==="rejected")throw probe.reason;
 const [paired,document]=probes.map(probe=>probe.value);
 assert.equal(paired.counts.cases,30);
 assert.equal(document.counts.cases,36);
 assert.equal(paired.document,null);
 assert.equal(document.paired,null);
 assert.equal(document.faults,undefined);
 const combine=(left,right)=>Object.fromEntries(Object.keys(left).map(key=>[key,left[key]+right[key]]));
 return completeParticipantOperation({
  counts:combine(paired.counts,document.counts),
  handoffBoundaries:combine(paired.handoffBoundaries,document.handoffBoundaries),
  managedHandoffs:combine(paired.managedHandoffs,document.managedHandoffs),
  faults:paired.faults,paired:paired.paired,document:document.document,
 });
}

if(process.argv[1]&&realpathSync(process.argv[1])===fileURLToPath(import.meta.url)){
 const [, ,directory,family,...extra]=process.argv;
 if(!directory||extra.length||(family!==undefined&&!["paired","document","--split-families"].includes(family)))throw Error("Expected current shared Wasm runtime directory and optional family selection");
 const result=family==="--split-families"?await runOperationFamilies(directory):
  family===undefined?await probeParticipantOperation(directory):await measureParticipantOperation(directory,family);
 console.log(JSON.stringify(result,null,2));
}
