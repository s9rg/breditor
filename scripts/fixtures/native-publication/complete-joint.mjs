import {originalJointSourceBytes,assertOriginalSourceRetirement} from '../native-joint-source/source_checkpoint_bytes.mjs';
import {gzipSync} from 'node:zlib';
/** Complete warm joint owner against the actual Rust HTTP activation and
 * publication controls. Seven real cold clients retain fourteen unsent lanes,
 * real image ACKs and future native histories. Browser storage is controlled. */
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {IDBFactory,forceCloseDatabase} from 'fake-indexeddb';
import {readFileSync,writeFileSync} from 'node:fs';import {join,dirname} from 'node:path';import {createHash} from 'node:crypto';
import * as native from '../../../packages/breditor-collaboration/dist/runtime/breditor_shared.js';
import {testMetadataMaterialization} from '../local-metadata/materialization.mjs';
import {withFixtureCleanup} from '../fixture-cleanup.mjs';
import {prepareColdJointSources} from '../local-metadata/cold-joint-sources.mjs';
import {nativePublicationPredecessorRoot} from './predecessor-root.mjs';
import {selectedDeliveryNativeHost} from '../selected-delivery/native-host.mjs';
import {prepareJointExecution} from './prepare-joint-execution.mjs';
import {nativePair} from '../native-room-retirement/session.mjs';
import {sourceByteSnapshots,assertSourceBytesUnchanged} from '../native-actor-custody/storage_bytes.mjs';
import {checkFutureNativeHistories} from '../local-metadata/future-native-histories.mjs';
import {PacketRasterFixtureImage} from '../local-metadata/packet-raster.mjs';
import {saveActualActivationIntent} from '../native-activation/intent-evidence.mjs';
import {nativeHandoverActivationRoot} from '../native-activation/handover-root.mjs';
import {handoverControls} from '../selected-delivery/cold-continuation.mjs';
import {assertHandoverPublicationWaiting,handoverPublicationRequester} from './sealed-handover.mjs';
import {nativeSealedProcessHost} from './process-host.mjs';
import {JointRoomActivationAttempt as Joint,withJointRoomActivationSources as sourceWork,withPublishedJointRoomSources as publishedWork} from '../../../packages/breditor-collaboration/dist/native_room_joint_activation/attempt.js';
import {withPublishedColdJointRoomSources,prepareColdJointHandoverRestart,confirmColdJointHandoverRestart,continueColdJointHandoverRestartMetadata,publishColdJointHandoverRestart} from '../../../packages/breditor-collaboration/dist/native_room_joint_activation/cold_attempt.js';
import {JointHandoverReassociationIntentStore} from '../../../packages/breditor-collaboration/dist/native_room_joint_reassociation/intent_store.js';
import {assertHandoverPathContinuation} from '../../../packages/breditor-collaboration/dist/room_native_handover_activation_intent/capture_binding.js';
import {reopenJointHandoverReplacement} from './cold-handover-replacement.mjs';
import {JointRoomActivationIntentStore as IntentStore} from '../../../packages/breditor-collaboration/dist/native_room_joint_activation/intent_store.js';
import {materializeSelectedSourceVersions} from '../../../packages/breditor-collaboration/dist/native_room_joint_activation/materialize_versions.js';
import {SharedDurableNativeActivationHost as Activation} from '../../../packages/breditor-collaboration/dist/native_activation_control/host.js';
import {SharedNativeRoomPublicationHost as Publication} from '../../../packages/breditor-collaboration/dist/native_publication_control/host.js';
import {SharedServerLogGenerationRecoveryHost as Host} from '../../../packages/breditor-collaboration/dist/generation_recovery_control/host.js';
import {SharedServerLogGenerationDeliveryRecoveryHost as DeliveryHost} from '../../../packages/breditor-collaboration/dist/generation_delivery_control/host.js';
import {SharedServerLogGenerationParticipantInventory as Inventory} from '../../../packages/breditor-collaboration/dist/server_generation_inventory/read.js';
import {SharedRelayAssets} from '../../../packages/breditor-collaboration/dist/index.js';
import {SelectedLocalReviewDelivery as Review} from '../../../packages/breditor-collaboration/dist/selected_local_review_delivery/coordinator.js';
import {SelectedLocalMetadataDelivery as Metadata,previewSelectedLocalMetadataResume} from '../../../packages/breditor-collaboration/dist/selected_local_metadata_delivery/coordinator.js';
import {previewMetadataContinuationPreparation,prepareMetadataContinuationDelivery,prepareHandoverMetadataContinuationDelivery} from '../../../packages/breditor-collaboration/dist/selected_delivery_preparation/coordinator.js';
import {independentHistoryNative} from '../../../packages/breditor-collaboration/dist/independent_history/native_port.js';
import {SharedWriterLease} from '../../../packages/breditor-collaboration/dist/persistence/writer_lease.js';
import {ReviewWriterLease} from '../../../packages/breditor-collaboration/dist/persistence/review_writer_lease.js';
import {retainSealedRestartChoices} from '../../candidate-release/sealed-restart-choices.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const save=(directory,name,value)=>{const bytes=Buffer.from(JSON.stringify(value,null,2)+'\n'),file=join(directory,name);writeFileSync(file,bytes,{flag:'wx',mode:0o600});assert.deepEqual(readFileSync(file),bytes);return{file,bytes:bytes.length,sha256:sha(bytes)};};
async function revokePublicationDecision(publish,input,database){
 const open=IDBFactory.prototype.open;
 const late=Promise.withResolvers();
 let connection,deadline,approvalCalls=0;
 IDBFactory.prototype.open=function(name,...args){
  const request=open.call(this,name,...args);
  if(name===database)request.addEventListener('success',()=>{connection=request.result;},{once:true});
  return request;
 };
 try{
  await assert.rejects(publish({...input,approvePublication(){
   approvalCalls++;
   assert.ok(connection);
   forceCloseDatabase(connection);
   // A regression must fail promptly rather than pin the live test forever.
   deadline=setTimeout(()=>late.resolve(true),5000);
   return late.promise;
  }}),{code:'asset_adoption_aborted'});
  assert.equal(approvalCalls,1);
 }finally{
  clearTimeout(deadline);late.resolve(true);IDBFactory.prototype.open=open;
 }
}
export function testCompleteJointActivation(handover=false,cold=false,sealedRestart=false){
 assert.ok(!sealedRestart||handover&&cold);
 const nativeHostRoot=handover?nativeHandoverActivationRoot:nativePublicationPredecessorRoot;
 const mode=handover?{nativeHandoverActivation:true,nativeHandoverPublication:true}:{nativePublication:true};
 return testMetadataMaterialization('local-only-content',{
  reconcileAssets:true,cacheCatalogPackets:false,verifyFutureHistories:true,nativeHostRoot,
  nativeHostFactory:sealedRestart?nativeSealedProcessHost:(root,options)=>selectedDeliveryNativeHost(root,{...options,nativeActivation:true,...mode}),
  onRetainedReconciliation:async input=>{
 let joint,run,stage,activation,publication,transport,inspection,current,delivery,inventory,sealed,offer,metadataCase,inspectionCase,activationChoice,continued,replacement,plan,restartChoice,restartEvidence;
 let commitRequests=0,publicationRequests=0,normalAcquisitions=0,lostCommit,lostPublication,loseCommit=true,losePublication=true,handedBack=false;
 const fetch=globalThis.fetch,image=Object.getOwnPropertyDescriptor(globalThis,'Image'),acquireDocument=SharedWriterLease.acquire,acquireReview=ReviewWriterLease.acquire;
 Object.defineProperty(globalThis,'Image',{configurable:true,value:PacketRasterFixtureImage});
 const held=async()=>{const descriptor=JSON.parse(input.fixture.inventoryJson);for(const client of input.fixture.clients){await assert.rejects(acquireDocument.call(SharedWriterLease,descriptor.room.document,client.writer),e=>e.code==='writer_in_use');await assert.rejects(acquireReview.call(ReviewWriterLease,descriptor.room.document,client.actor),e=>e.code==='review_writer_in_use');}};
 const noTake=()=>{assert.throws(()=>joint.takeOwner(),e=>e.code==='joint_activation_state'||e.code==='joint_activation_busy');assert.throws(()=>joint.publishedMetadata(),e=>e.code==='joint_activation_state'||e.code==='joint_activation_busy');};
 return withFixtureCleanup(async()=>{
  globalThis.fetch=async(url,options)=>{const address=String(url),commit=address.endsWith('/recovery/native-activation/v1/commit'),publish=address.endsWith('/recovery/native-publication/v1/publish');if(commit)commitRequests++;if(publish)publicationRequests++;const response=await fetch(url,options);if(commit&&loseCommit){loseCommit=false;assert.equal(response.status,200);lostCommit=JSON.parse(await response.text());throw Error('Test-owned lost actual joint Native commit reply');}if(publish&&losePublication){losePublication=false;assert.equal(response.status,200);lostPublication=JSON.parse(await response.text());throw Error('Test-owned lost actual joint publication reply');}return response;};
  stage=await prepareColdJointSources({...input,async materializeDependencies({scope,sources,metadata,check}){
   const before=await scope.retainCurrent(),bytes=Buffer.from(await before.current.file.arrayBuffer()),file=join(input.host.directory,'joint-before-version-materialization.archive');writeFileSync(file,bytes,{flag:'wx',mode:0o600});assert.deepEqual(readFileSync(file),bytes);const wire=input.requests.length;
   const result=await materializeSelectedSourceVersions(scope,metadata,{checkAuthority:check,async getToken(id,signal){const row=sources.find(row=>row.id===id),parent=row.source.parent;assert.notEqual(parent.kind,'independent-local');const source=parent.kind==='generation'?parent.source.session:parent.session,writer=source.reviewRelayIdentity().documentWriter,client=input.fixture.clients.find(row=>row.writer===writer);assert.ok(client);const auth=await input.host.authentication(client);return auth.getToken(signal);},approve(choice){assert.deepEqual(choice.before,before.current.selection);assert.equal(commitRequests,0);assert.equal(publicationRequests,0);save(input.host.directory,'joint-source-version-materialization-choice.json',choice);return true;}});
   check();assert.equal(input.requests.length,wire,'Body materialization cannot send document/comment/metadata publication frames');assert.ok(result.materialized>0);assert.equal(commitRequests,0);assert.equal(publicationRequests,0);save(input.host.directory,'joint-source-version-materialization.json',{choice:result.choice,materialized:result.materialized,before:{file,bytes:bytes.length,sha256:sha(bytes)},after:result.after.selection,actualNativeRequests:0,actualPublicationRequests:0,documentOrCommentFramesSubmitted:0});console.log('JOINT_COMPLETE_STEP actual-known-version-bodies-durable-before-final-reconstruction-cut');
  },async prepareReplacement(){run=await prepareJointExecution({...input,native},'actual-joint-complete');},async borrow(old,reads,visit){joint=handover?Joint.beginAcrossHandover(old,reads):Joint.begin(old,reads);await joint.ready();return sourceWork(joint,({scope,sources,check})=>visit(scope,sources,check));}});
  noTake();await held();const expected=new Map(stage.sources.map(row=>[row.id,{pair:nativePair(row.source.core),document:row.source.core.documentJson(),review:row.source.core.reviewSnapshot().view}]));
  console.log('JOINT_COMPLETE_STEP seven-cold-owners-and-fourteen-offline-lanes-held');
  await sourceWork(joint,async({scope,sources,check})=>{
   const retainChoice=value=>{
    assert.equal(commitRequests,0);assert.equal(publicationRequests,0);
    save(input.host.directory,'actual-joint-native-choice.json',value);
   };
   if(handover){
    const observed=await input.host.handover();
    assert.notDeepEqual(observed.selection.source.origin,input.first.selection.source.origin);
    offer=input.host.handoverActivationOffer();
    // The path must outlive source retirement. The coordinator supplies the
    // actual source or promoted target lifetime for each separate operation.
    sealed=await handoverControls(input.host,await input.host.refresh(),{check(){}});
    assert.deepEqual(offer.selection.current,sealed.actual.selection.source);
    await assertHandoverPublicationWaiting(input.host,offer);
    activation=Activation.configure({endpoint:offer.endpoint,expected:offer.selection,principal:'operator',getToken:()=>input.host.activationToken(offer),checkAuthority:check,signal:scope.signal});
    publication=handoverPublicationRequester(input.host,offer,()=>{});
    activationChoice=await stage.metadata.prepareNativeActivationAcrossHandover({
     database:'actual-joint-complete-native-intent',
     recovery:{host:sealed.delivery,path:sealed.path,server:sealed.server,inventory:sealed.inventory,transport:sealed.delivery},
     activation,retainChoice,
    });
    assert.deepEqual(activationChoice.handover,sealed.path.handoverSelection());
   }else{
   const first=input.host.initial,local=sources.find(row=>row.source.parent.kind==='independent-local'),identity=independentHistoryNative(local.source.parent.session).identity,client=input.fixture.clients.find(row=>row.writer===identity.native.writer&&row.actor===identity.review.actor),auth=await input.host.authentication(client);
   transport=new SharedRelayAssets({endpoint:first.clientEndpoint,principal:client.principal,getToken:auth.getToken,store:{resolve(){throw Error('No joint recovery cache read');},cacheRemote(){throw Error('No joint recovery cache insertion');}}});
   activationChoice=await stage.metadata.prepareNativeActivation({database:'actual-joint-complete-native-intent',recovery:{host:stage.fresh.previous,inventory:stage.fresh.inventory,server:stage.fresh.server,transport},async selectActivation(source){offer=await input.host.prepareJointActivationAfter(source,input.host.initial);metadataCase=offer.case;assert.equal(metadataCase.previousSequence,input.host.initial.sequence);assert.deepEqual(metadataCase.selection.source,source);check();activation=Activation.configure({endpoint:offer.endpoint,expected:offer.selection,principal:'operator',getToken:()=>input.host.activationToken(offer),checkAuthority:check,signal:scope.signal});
    // Publication has an independent operator lifetime. The joint coordinator
    // supplies its fresh target check/signal after old sources have retired.
    publication=Publication.configure({endpoint:offer.publication.endpoint,expected:offer.publication.selection,principal:'operator',getToken:()=>input.host.publicationToken(offer.publication),checkAuthority(){}});return activation;},retainChoice});
   }
   inspectionCase=await input.host.reconstruct(sealed?.actual??offer.case);
   inspection=await Host.open({endpoint:inspectionCase.endpoint,expected:inspectionCase.selection,principal:'operator',getToken:()=>input.host.operatorToken(inspectionCase),checkAuthority:check,signal:scope.signal});
  });
  // Preserve the complete real prepared graph before local descriptor
  // validation, so a refusal remains reproducible without another room run.
  const preparedEvidence=await sourceWork(joint,async()=>{assert.equal(commitRequests,0);assert.equal(publicationRequests,0);return saveActualActivationIntent(join(input.host.directory,'actual-joint-prepared-native-intent-evidence'),activationChoice);});
  save(input.host.directory,'actual-joint-prepared-association.json',{activation:activationChoice,execution:run.options.expected,publication:offer.publication.selection,destinations:{database:'actual-joint-complete-continuation',preparationDatabase:'actual-joint-complete-metadata-preparation',reviewDatabase:'actual-joint-complete-review',metadataDatabase:'actual-joint-complete-metadata'},preparedEvidence});
  plan=await joint.prepare({database:'actual-joint-complete-intent',metadata:stage.metadata,activation:activationChoice,execution:run.options.expected,publication,destinations:{database:'actual-joint-complete-continuation',preparationDatabase:'actual-joint-complete-metadata-preparation',reviewDatabase:'actual-joint-complete-review',metadataDatabase:'actual-joint-complete-metadata'},reads:run.reads,run:run.options,retainChoice(value){assert.equal(commitRequests,0);assert.equal(publicationRequests,0);noTake();save(input.host.directory,'actual-joint-complete-independent-plan.json',value);}});noTake();await held();
  const storeOptions={wasm:native,checkAuthority(){}};
  if(sealed){
   assert.equal(plan.format,'breditor/joint-native-handover-activation-intent');
   assert.deepEqual(plan.plan.origin.selection.activation,activationChoice);
   assert.throws(()=>new IntentStore(plan,storeOptions),{code:'joint_activation_intent_policy'});
  }
  const readPublication=async()=>{
   const store=restartChoice?new JointHandoverReassociationIntentStore(restartChoice,storeOptions):sealed?IntentStore.acrossHandover(plan,storeOptions):new IntentStore(plan,storeOptions);
   try{return await store.open();}finally{await store.close();}
  };
  assert.equal((await readPublication()).phase,'prepared');
  console.log('JOINT_COMPLETE_STEP complete-joint-descriptor-retained-before-native-request');
  const commit={activation,inspection,...(sealed?{path:sealed.path}:{})};
  await assert.rejects(joint.commitNative({...commit,approve:()=>false}));assert.equal(commitRequests,0);noTake();
  await assert.rejects(joint.commitNative({...commit,approve:()=>true}),e=>e.code==='activation_outcome_unknown');assert.equal(commitRequests,1);noTake();await held();
  await sourceWork(joint,async()=>{
   const saved=sealed?await stage.metadata.readNativeHandoverActivationIntent(activationChoice):await stage.metadata.readNativeActivationIntent(activationChoice);
   assert.equal(saved.state.phase,'request-started');assert.equal(saved.state.receipt,null);
  });
  const nativeResult=await joint.commitNative({...commit,approve:()=>true});assert.equal(commitRequests,2);assert.deepEqual(nativeResult.receipt,lostCommit);noTake();
  const nativeEvidence=await saveActualActivationIntent(join(input.host.directory,'actual-joint-complete-native-intent-evidence'),activationChoice);
  console.log('JOINT_COMPLETE_STEP same-native-owner-confirmed-after-real-lost-reply');
  const beforeStop=originalJointSourceBytes(await sourceByteSnapshots(),plan.plan),recover={approveRetirement:()=>true,approveExecution:()=>true,approvePromotion:()=>true,checkAssetAuthority(){}};
  await assert.rejects(joint.recoverReplacement({...recover,approveRetirement:()=>false}));noTake();await held();
  // Retirement must first checkpoint actual enlisted journals. Permit only
  // that one canonical revision advance; no content/packet/receipt may change.
  // The original source namespaces then become immutable through all targets,
  // metadata continuation, publication and ordinary delivery. Outcome journals
  // and new destination stores are not original source data.
  const stopped=await assertOriginalSourceRetirement(beforeStop,plan.plan);assert.ok(stopped.checkpoints.every(row=>row.revisionDelta===1));const oldBytes=stopped.after;
  const checkpointFiles=[];for(const[name,rows]of [['before',beforeStop],['after',oldBytes]]){const bytes=Buffer.from(JSON.stringify([...rows]));assert.ok(bytes.length<=128*1024*1024);const encoded=gzipSync(bytes,{level:6}),path=join(input.host.directory,'joint-original-source-checkpoint-'+name+'.json.gz');writeFileSync(path,encoded,{flag:'wx',mode:0o600});assert.deepEqual(readFileSync(path),encoded);checkpointFiles.push({name,file:path,bytes:encoded.length,sha256:sha(encoded)});}
  save(input.host.directory,'joint-original-source-checkpoint.json',{format:'breditor/test-joint-source-checkpoint',formatVersion:1,checkpoints:stopped.checkpoints,sourceNamespaces:[...oldBytes.keys()],files:checkpointFiles,allOriginalContentAndFactsPreserved:true,allOtherOriginalBytesExact:true});
  console.log('JOINT_COMPLETE_STEP actual-source-checkpoint-preserves-all-content-and-facts');
  if(cold){
   assert.ok(sealed);
   joint=await reopenJointHandoverReplacement({joint,plan,run,session:input.session,recover,native,restart:sealedRestart});
   noTake();await assertSourceBytesUnchanged(oldBytes);
   const observed=sealed.actual;
   sealed.close();activation.close();publication.close();inspection.close();
   if(sealedRestart){
    const originalOffer=offer,capsule=await input.host.prepareProcessRecovery(offer);
    offer=await input.host.crashAndReopen(capsule);
    restartEvidence=input.host.processRecoveryObservation();
    assert.equal(restartEvidence.actualOldProcessExited,true);
    assert.notEqual(restartEvidence.reopenedProcessId,restartEvidence.processId);
    assert.deepEqual(offer.selection.previous,originalOffer.selection.planned);
    assert.deepEqual(offer.selection.current,originalOffer.selection.current);
    assert.notEqual(offer.selection.instance,originalOffer.selection.instance);
    inspectionCase=await input.host.reconstruct(observed);
    sealed=await handoverControls(input.host,offer.case,{check(){}});
    assertHandoverPathContinuation(plan.plan.activation.handover,sealed.path.handoverSelection());
    console.log('COLD_HANDOVER_RESTART_STEP old-process-exited-and-sealed-controls-reopened');
   }else{
    sealed=await handoverControls(input.host,observed,{check(){}});
    assert.deepEqual(sealed.path.handoverSelection(),plan.plan.activation.handover);
   }
   activation=Activation.configure({endpoint:offer.endpoint,expected:offer.selection,principal:'operator',getToken:()=>input.host.activationToken(offer),checkAuthority(){}});
   publication=handoverPublicationRequester(input.host,offer,()=>{});
   inspection=await Host.open({endpoint:inspectionCase.endpoint,expected:inspectionCase.selection,principal:'operator',getToken:()=>input.host.operatorToken(inspectionCase),checkAuthority(){}});
   await joint.recoverReplacement({approveExecution:recover.approveExecution,approvePromotion:recover.approvePromotion,checkAssetAuthority:recover.checkAssetAuthority});
   noTake();await held();await assertSourceBytesUnchanged(oldBytes);
   console.log('COLD_HANDOVER_COMPLETE_STEP fresh-fourteen-actors-and-seven-private-targets-from-existing-intent');
   const freshCommit={activation,inspection,path:sealed.path};
   if(sealedRestart){
    restartChoice=await prepareColdJointHandoverRestart(joint,{
     database:'actual-restarted-joint-intent',nativeIntentDatabase:'actual-restarted-joint-native-intent',
     activation,path:sealed.path,publication,previous:null,prior:null,
     destinations:{database:'actual-restarted-continuation',preparationDatabase:'actual-restarted-preparation',reviewDatabase:'actual-restarted-review',metadataDatabase:'actual-restarted-metadata'},
     retainChoice(value){
      assert.equal(commitRequests,2);assert.equal(publicationRequests,0);noTake();
      assert.deepEqual(value.plan.original,plan);
      save(input.host.directory,'actual-restarted-joint-independent-plan.json',value);
     },
    });
    assert.equal((await readPublication()).phase,'prepared');noTake();
   }
   const confirm=approve=>sealedRestart?confirmColdJointHandoverRestart(joint,restartChoice,{...freshCommit,approve}):joint.confirmNative({...freshCommit,approve});
   await assert.rejects(confirm(()=>false));
   assert.equal(commitRequests,2);noTake();
   loseCommit=true;
   await assert.rejects(confirm(()=>true),{code:'activation_outcome_unknown'});
   assert.equal(commitRequests,3);noTake();await held();
   const confirmed=await confirm(()=>true);
   assert.equal(commitRequests,4);assert.deepEqual(confirmed.receipt,lostCommit);noTake();
   if(sealedRestart){
    assert.deepEqual(confirmed.receipt.selection,offer.selection);
    await saveActualActivationIntent(join(input.host.directory,'actual-restarted-joint-native-intent-evidence'),restartChoice.plan.activation);
   }else assert.deepEqual(confirmed.receipt,nativeResult.receipt);
   console.log('COLD_HANDOVER_COMPLETE_STEP saved-receipt-did-not-bypass-fresh-confirmation');
  }else{
   SharedWriterLease.acquire=async()=>{normalAcquisitions++;throw Error('No ordinary document writer acquisition during joint handoff');};
   ReviewWriterLease.acquire=async()=>{normalAcquisitions++;throw Error('No ordinary comment writer acquisition during joint handoff');};
   await assert.rejects(joint.recoverReplacement({...recover,approvePromotion:()=>false}));noTake();
   await joint.recoverReplacement(recover);noTake();assert.equal(normalAcquisitions,0);
   SharedWriterLease.acquire=acquireDocument;ReviewWriterLease.acquire=acquireReview;
   await held();await assertSourceBytesUnchanged(oldBytes);
   console.log('JOINT_COMPLETE_STEP all-fourteen-actors-transferred-without-reacquisition-target-private');
  }
  // Provision new controls for the catalogue predecessor during Native
  // preparation. Old services close and new snapshots remain frozen. Reopen
  // authenticated wrappers here; the retained selection grants no authority.
  if(sealed){
   await assertHandoverPublicationWaiting(input.host,offer);
   inventory=sealed.inventory;
   let approvals=0;
   const invalid={path:{},inventory,checkAuthority(){},approve(){approvals++;return true;}};
   await assert.rejects(sealedRestart?continueColdJointHandoverRestartMetadata(joint,invalid):joint.continueMetadata(invalid));
   assert.equal(approvals,0);
  }else{
   const actual=metadataCase;assert.ok(actual);
   current=await Host.open({endpoint:actual.endpoint,expected:actual.selection,principal:'operator',getToken:()=>input.host.operatorToken(actual),checkAuthority(){}});
   delivery=await DeliveryHost.open({endpoint:actual.deliveryEndpoint,expected:actual.deliverySelection,current,principal:'operator',getToken:()=>input.host.operatorToken(actual),checkAuthority(){}});
   inventory=await Inventory.read(new Blob([readFileSync(join(dirname(actual.path),'inventory.json'))]),actual.selection.source.participants);
  }
  const metadataInput={...(sealed?{path:sealed.path}:{host:delivery}),inventory,checkAuthority(){},approve:()=>true};
  continued=await(sealedRestart?continueColdJointHandoverRestartMetadata(joint,metadataInput):joint.continueMetadata(metadataInput));noTake();await held();await assertSourceBytesUnchanged(oldBytes);
  const continuation=sealed?continued.choice.continuation:continued.choice;
  assert.deepEqual(plan.plan.origin.selection.current,continuation.origin.current);
  assert.equal(continuation.execution.database,plan.plan.execution.database);
  if(sealed)assert.deepEqual(continued.choice.handover,(restartChoice??plan).plan.activation.handover);
  save(input.host.directory,'actual-joint-complete-continued-choice.json',continued.choice);
  console.log('JOINT_COMPLETE_STEP original-metadata-continued-before-normal-service-publication');
  const publish=provided=>sealedRestart?publishColdJointHandoverRestart(joint,publication,provided):cold?joint.publish(publication,provided):joint.publish(provided);
  const visitPublished=visit=>cold?withPublishedColdJointRoomSources(joint,(scope,sources)=>visit({scope,sources,check:scope.check})):publishedWork(joint,visit);
  await assert.rejects(publish({...metadataInput,approvePublication:()=>false}));assert.equal(publicationRequests,0);noTake();
  if(sealed){
   await revokePublicationDecision(publish,metadataInput,(restartChoice??plan).plan.database);
   assert.equal(publicationRequests,0);noTake();
   assert.equal((await readPublication()).phase,'prepared');
   console.log('JOINT_COMPLETE_STEP revoked-publication-decision-cannot-send-or-advance-intent');
  }
  await assert.rejects(publish({...metadataInput,approvePublication:()=>true}),e=>e.code==='publication_outcome_unknown');assert.equal(publicationRequests,1);noTake();await held();
  assert.equal((await readPublication()).phase,'request-started');
  await assert.rejects(visitPublished(async()=>{}),{code:'joint_activation_state'});
  const published=await publish({...metadataInput,approvePublication:()=>true});
  assert.equal(publicationRequests,2);assert.deepEqual(published,lostPublication);
  assert.deepEqual((await readPublication()).receipt,published);
  const publishedChoice=restartChoice??plan;
  assert.deepEqual(published.joint,{bytes:publishedChoice.bytes,sha256:[...Buffer.from(publishedChoice.sha256,'hex')]});
  const observed=await input.host.observePublication(offer);
  assert.deepEqual(observed.selection.source,offer.selection.current);
  await assertSourceBytesUnchanged(oldBytes);
  console.log('JOINT_COMPLETE_STEP actual-publication-confirmed-after-real-lost-reply');
  const prior=continued;continued=joint.publishedMetadata();assert.deepEqual(continued.choice,prior.choice);assert.notEqual(await continued.current.parent.delivery.file.text(),await prior.current.parent.delivery.file.text());
  await visitPublished(async({scope,sources,check})=>{
   let gate,review,metadata,finalProvider;
   try{
    for(const row of sources){
     const old=expected.get(row.id);
     assert.deepEqual(nativePair(row.source.core),old.pair);
     assert.equal(row.source.core.documentJson(),old.document);
     assert.deepEqual(row.source.core.reviewSnapshot().view,old.review);
    }
    const choice=sealed?continued.choice.continuation:continued.choice;
    if(sealed)gate=await prepareHandoverMetadataContinuationDelivery(scope,sealed.path,inventory,choice.prepared,continued.choice.handover,true);
    else{
     const prepared=await previewMetadataContinuationPreparation(scope,delivery,inventory,'actual-joint-complete-final-delivery-preparation');
     gate=await prepareMetadataContinuationDelivery(scope,delivery,inventory,prepared.choice);
    }
    review=await Review.reopen(scope,gate,continued.current.parent,{expected:choice.review,approve:()=>true,checkAuthority:check});
    const inputMetadata={choice:choice.metadata,bundle:continued.current,checkAuthority:check};
    const selected=await previewSelectedLocalMetadataResume(review,inputMetadata);
    metadata=await Metadata.reopen(review,{...inputMetadata,expected:selected,approve:()=>true});
    const delivered=await stage.settle({scope,sources,metadata,review,host:input.host,fixture:input.fixture,deliveryChoice:choice.metadata,adapters:input.adapters,contexts:input.contexts,cacheCatalogPackets:false});
    assert.equal(delivered.length,14);
    if(sealed){
     finalProvider=await handoverControls(input.host,await input.host.refresh(),scope);
     const reconciled=await metadata.captureServerPacketReconciliationAcrossHandover({
      host:finalProvider.delivery,path:finalProvider.path,inventory:finalProvider.inventory,
     });
     assert.equal(reconciled.read.kind,'checked');
     assert.deepEqual(reconciled.read.pending,[]);
     assert.equal(reconciled.read.currentProvider.uploads.length,14);
     assert.deepEqual(reconciled.read.currentProvider.read.missing,[]);
     save(input.host.directory,'joint-handover-final-provider.json',reconciled);
    }
    continued={...continued,current:await metadata.capture()};
   }finally{
    finalProvider?.close();
    await metadata?.close();await review?.close();await gate?.close();
   }
  });
  replacement=joint.takeOwner();assert.equal(replacement.clients.length,7);
  const chosenAssets=JSON.parse(readFileSync(join(input.host.directory,'joint-execution-asset-decisions.json'))),assetFields=['asset','mime','bytes','width','height','status','attempts','storageRef','failure'],expectedAssets=new Map();for(const edge of ['union','adoption'])for(const row of chosenAssets.observed.filter(row=>row.edge===edge))expectedAssets.set(JSON.stringify([row.id,row.conflict.asset]),{id:row.id,asset:row.conflict.asset,expected:row.actual});
  const finalAssetStates=[];for(const row of expectedAssets.values()){const info=await replacement.assets(row.id).get(row.asset);assert.ok(info);const actual=Object.fromEntries(assetFields.map(key=>[key,info[key]]));assert.deepEqual(actual,row.expected,'Every selected asset field must survive reconstruction and delivery');finalAssetStates.push({...row,actual});}assert.ok(finalAssetStates.length>0);save(input.host.directory,'joint-final-asset-states.json',{format:'breditor/test-joint-final-asset-states',formatVersion:1,fields:assetFields,rows:finalAssetStates});
  for(const row of replacement.clients){assert.ok(expected.has(row.id));const info=await replacement.assets(row.id).get(input.remoteAsset);if(info)assert.equal(info.status,'uploaded');}checkFutureNativeHistories(replacement.clients);await assertSourceBytesUnchanged(oldBytes);
  // The surrounding fixture now observes the actual returned replacement; its
  // original closure still cleans only its retired sources. No owner is faked.
  const close=input.session.close;Object.defineProperty(input.session,'owner',{configurable:true,get:()=>replacement});input.session.close=async()=>{await replacement?.discardAndClose();await close();};handedBack=true;
  const report={format:'breditor/joint-complete-native-observation',formatVersion:1,actualNativeParticipants:7,
   ...(cold?{actualFreshColdActors:14}:{actualTransferredActors:14,normalWriterAcquisitions:normalAcquisitions}),
   retainedOfflineLanes:14,actualLocalMetadataLanes:3,actualNativeRequests:commitRequests,actualPublicationRequests:publicationRequests,lostNativeReplyConfirmedBySameOwner:true,lostPublicationReplyConfirmedBySameOwner:true,independentPlanBeforeAllRequests:true,metadataContinuedBeforePublication:true,originalSourceContentPreserved:true,originalSourcesImmutableAfterCheckpoint:true,finalSelectedAssetStatesVerified:finalAssetStates.length,originalProtocolDeliveries:14,exactFutureDocumentAndCommentHistories:true,nativeEvidence,plan:{bytes:plan.bytes,sha256:plan.sha256},warmJointWorkflow:!cold,physicalDurabilityQualified:false,coldJointOwnerReconstructionQualified:cold,
   ...(sealed?{sealedHandover:true,finalProviderReconciled:true,revokedPublicationApproval:true}:{}),
   ...(sealedRestart?{
    sealedProcessRecovery:restartEvidence,
    restartPlan:{bytes:restartChoice.bytes,sha256:restartChoice.sha256},
    nativePublicationPlan:{bytes:published.joint.bytes,sha256:Buffer.from(published.joint.sha256).toString('hex')},
   }:{}),
  };
  console.log('JOINT_COMPLETE_NATIVE '+JSON.stringify(save(input.host.directory,'actual-joint-complete-observation.json',report)));
  if(handover&&cold&&!sealedRestart)retainSealedRestartChoices(fileURLToPath(new URL('../../../',import.meta.url)),input.host.directory);
 },
 ()=>{SharedWriterLease.acquire=acquireDocument;ReviewWriterLease.acquire=acquireReview;globalThis.fetch=fetch;},
 ()=>inspection?.close(),
 ()=>delivery?.close(),
 ()=>current?.close(),
 ()=>activation?.close(),
 ()=>publication?.close(),
 ()=>sealed?.close(),
 ()=>transport?.dispose(),
 ()=>stage?.fresh?.close(),
 ()=>!handedBack&&replacement?.discardAndClose(),
 ()=>joint?.close(),
 ()=>run?.close(),
 ()=>{if(image)Object.defineProperty(globalThis,'Image',image);else delete globalThis.Image;});
  },
 });
}
