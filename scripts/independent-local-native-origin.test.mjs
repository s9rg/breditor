/** Real local native ancestry, exact persistence and readable-work boundaries. */
import test,{before,after}from'node:test';import assert from'node:assert/strict';import{IDBObjectStore}from'fake-indexeddb';
import*as api from'../packages/breditor-collaboration/dist/index.js';import*as rich from'@breditor/experimental-rich-content';
import{IndependentLocalNativeOperationOrigin as Origin,independentLocalNativeOriginReadGuard}from'../packages/breditor-collaboration/dist/independent_local_operation/native_origin.js';
import{openLocalNativeOriginVerifiedHistory as open,restoreLocalNativeOriginVerifiedHistory as restore}from'../packages/breditor-collaboration/dist/independent_local_operation/open_source.js';
import{localRecoveryUnitHost}from'./fixtures/independent-recovery/unit.mjs';import{localRecoveryOptions,localNativePair}from'./fixtures/independent-recovery/session.mjs';import{localOperationOrigin,localOperationOptions}from'./fixtures/independent-local-operation/origin.mjs';import{insertCleanupText}from'./fixtures/owned-core-cleanup/session.mjs';import{databaseValues,recoveryFaults}from'./fixtures/independent-delivery-recovery/storage.mjs';
const runtime=process.env.BREDITOR_LOCAL_NATIVE_ORIGIN_RUNTIME??new URL('../target/promoted-shared-web/',import.meta.url).pathname;let host;
before(async()=>{host=await localRecoveryUnitHost({api,rich,runtime,fixture:new URL('../crates/breditor-core/tests/fixtures/rich-local-root.json',import.meta.url)});});after(()=>host?.free());const fixture=extra=>host.fixture(extra);
test('local origin is a genuine private capability, not a constructor or public ready marker',async()=>{
 for(const name of['IndependentLocalNativeOperationOrigin','withIndependentLocalNativeOrigin','openLocalNativeOriginVerifiedHistory','restoreLocalNativeOriginVerifiedHistory'])assert.equal(name in api,false);
 assert.throws(()=>Reflect.construct(Origin,[]));assert.throws(()=>Reflect.construct(Origin,[{}]));const f=await fixture();try{const before=await indexedDB.databases();await assert.rejects(async()=>open(localOperationOptions(f),{check(){},verifyCore(){}}));assert.deepEqual(await indexedDB.databases(),before);}finally{await f.close();}
});
for(const documentSegmented of[false,true])for(const reviewSegmented of[false,true])test(`local ancestry and exact future Undo remain local document=${documentSegmented} review=${reviewSegmented}`,async()=>{
 const f=await fixture({documentSegmented,reviewSegmented});let origin,current,second;
 try{origin=await localOperationOrigin(f,Origin);const options=localOperationOptions(f);current=await restore(options,f.recovery,'host-reacquired',origin);assert.deepEqual(current.exportRecovery(),f.recovery);const source=api.captureSharedIndependentSource({session:current});try{f.backup.verifySource(source);}finally{source.dispose();}assert.throws(()=>api.captureSharedIndependentDeliverySource({session:current}));
  // Origin replay does not try to acquire this already held author or review lease.
  second=await localOperationOrigin(f,Origin);second.verifyCore(current.core,current.exportRecovery().versions);second.dispose();second=undefined;
  for(const[index,method]of['redo','undo','redo'].entries()){assert.equal(current.core[method](),true);assert.equal(current.core[method==='redo'?'redoReview':'undoReview']().kind,'committed');assert.deepEqual(localNativePair(current.core,reviewSegmented),f.future[index]);}await current.flush();const saved=current.exportRecovery();assert.deepEqual(saved.versions,f.recovery.versions);await current.close();
  current=await open({...options,readOnly:true,review:{...options.review,access:'read_only'}},origin);assert.deepEqual(current.exportRecovery(),saved);assert.throws(()=>insertCleanupText(current.core,'Forbidden'));assert.throws(()=>current.core.undoReview());assert.deepEqual(Object.keys(await databaseValues(options.database)),['history_files','history_heads']);assert.ok(f.backup.blob(f.reference.asset,f.reference.generation));
 }finally{await current?.discardAndClose();second?.dispose();origin?.dispose();await f.close();}
});
for(const documentSegmented of[false,true])for(const reviewSegmented of[false,true])for(const lane of['document','review'])test(`a valid local ${lane} fork is refused before autosave document=${documentSegmented} review=${reviewSegmented}`,async()=>{
 const f=await fixture({documentSegmented,reviewSegmented});let origin,foreign,seed,current,writes=0;const methods=['add','put'],saved=new Map(methods.map(key=>[key,IDBObjectStore.prototype[key]]));
 try{origin=await localOperationOrigin(f,Origin);foreign=await api.SharedIndependentHistoryPersistentSession.open(localOperationOptions(f,'foreign'));insertCleanupText(foreign.core,'Different authored document branch ');foreign.core.dispatchReview({kind:'create_thread',data:{anchorJson:foreign.core.captureReviewAnchor({kind:'document'}),body:'Different native review branch'}});await foreign.flush();const data=foreign.exportRecovery();await foreign.close();foreign=undefined;
  const options=localOperationOptions(f,'fork'),fork={...f.recovery,...(lane==='document'?{documentCheckpoint:data.documentCheckpoint}:{reviewCheckpoint:data.reviewCheckpoint})};seed=await api.SharedIndependentHistoryPersistentSession.restoreRecovery(options,fork,'host-reacquired');await seed.close();seed=undefined;const before=await databaseValues(options.database);
  for(const key of methods)IDBObjectStore.prototype[key]=function(...args){if(this.transaction.db.name===options.database)writes++;return saved.get(key).apply(this,args);};await assert.rejects(async()=>{current=await open(options,origin);});assert.equal(writes,0);assert.deepEqual(await databaseValues(options.database),before);
 }finally{for(const[key,value]of saved)IDBObjectStore.prototype[key]=value;await foreign?.discardAndClose();await seed?.discardAndClose();await current?.discardAndClose();origin?.dispose();await f.close();}
});
test('lost original versions refuse insert-only recovery before a head or native file is saved',async()=>{
 const f=await fixture();let origin,current;
 try{origin=await localOperationOrigin(f,Origin);const options=localOperationOptions(f);await assert.rejects(restore(options,{...f.recovery,versions:[]},'host-reacquired',origin),error=>error.code==='independent_local_operation_origin');const before=await databaseValues(options.database);assert.deepEqual(before.history_heads.values,[]);assert.deepEqual(before.history_files.values,[]);current=await restore(options,f.recovery,'host-reacquired',origin);assert.deepEqual(current.exportRecovery(),f.recovery);}finally{await current?.discardAndClose();origin?.dispose();await f.close();}
});
for(const documentSegmented of[false,true])for(const reviewSegmented of[false,true])test(`lifetime abort after native head success does not commit document=${documentSegmented} review=${reviewSegmented}`,async()=>{
 const f=await fixture({documentSegmented,reviewSegmented}),controller=new AbortController(),put=IDBObjectStore.prototype.put;let origin,current,hits=0,fresh;
 try{origin=await localOperationOrigin(f,Origin,{signal:controller.signal});const options=localOperationOptions(f);current=await restore(options,f.recovery,'host-reacquired',origin);const before=await databaseValues(options.database);
  IDBObjectStore.prototype.put=function(...args){const request=put.apply(this,args);if(this.transaction.db.name===options.database&&this.name==='history_heads')request.addEventListener('success',()=>{hits++;controller.abort();},{once:true});return request;};insertCleanupText(current.core,'Readable interrupted local work ');await assert.rejects(current.flush());assert.equal(hits,1);IDBObjectStore.prototype.put=put;assert.deepEqual(await databaseValues(options.database),before);const unsaved=current.exportRecovery();assert.notDeepEqual(unsaved,f.recovery);await current.discardAndClose();current=undefined;
  fresh=await localOperationOrigin(f,Origin);current=await restore(localOperationOptions(f,'readable-retry'),unsaved,'host-reacquired',fresh);assert.deepEqual(current.exportRecovery(),unsaved);
 }finally{IDBObjectStore.prototype.put=put;await current?.discardAndClose();fresh?.dispose();origin?.dispose();await f.close();}
});
test('current authority loss inside a local write aborts it and exact readable work retries',async()=>{
 const f=await fixture(),getAll=IDBObjectStore.prototype.getAll;let origin,current,allowed=true,hits=0,armed=false;
 try{origin=await localOperationOrigin(f,Origin,{checkAuthority(){if(!allowed)throw Error('Local grant ended');}});const options=localOperationOptions(f);current=await restore(options,f.recovery,'host-reacquired',origin);insertCleanupText(current.core,'Before transactional generation ');await current.flush();const before=await databaseValues(options.database);
  IDBObjectStore.prototype.getAll=function(...args){
   const request=getAll.apply(this,args);
   if(armed&&this.transaction.db.name===options.database&&this.name==='history_heads'&&this.transaction.mode==='readwrite'){
    armed=false;request.addEventListener('success',()=>{hits++;allowed=false;},{once:true});
   }
   return request;
  };
  armed=true;await assert.rejects(current.sealDocumentGeneration('local-transaction'),error=>error.code==='participant_authority');assert.equal(hits,1);assert.deepEqual(await databaseValues(options.database),before);const unsaved=current.exportRecovery();assert.notDeepEqual(unsaved,f.recovery);allowed=true;await current.retry();assert.deepEqual(current.exportRecovery(),unsaved);await current.close();current=await open(options,origin);assert.deepEqual(current.exportRecovery(),unsaved);
 }finally{IDBObjectStore.prototype.getAll=getAll;allowed=true;await current?.discardAndClose();origin?.dispose();await f.close();}
});
for(const kind of['lost-ack','authority-after-commit'])test(`committed local ${kind} retry does not rewrite the acknowledged native cut`,async()=>{
 const f=await fixture(),faults=recoveryFaults(),methods=['add','put'],saved=new Map(methods.map(key=>[key,IDBObjectStore.prototype[key]]));let origin,current,allowed=true,writes=0;
 try{origin=await localOperationOrigin(f,Origin,{checkAuthority(){if(!allowed)throw Error('Local grant ended');}});const options=localOperationOptions(f);current=await restore(options,f.recovery,'host-reacquired',origin);insertCleanupText(current.core,'Before committed generation ');await current.flush();const before=await databaseValues(options.database);
  faults.select(options.database,'history_heads',1,kind==='lost-ack'?'lost-ack':'cancel',()=>{allowed=false;});await assert.rejects(current.sealDocumentGeneration('local-after-commit'));const committed=await databaseValues(options.database);assert.notDeepEqual(committed,before);const readable=current.exportRecovery();faults.clear();allowed=true;
  for(const key of methods)IDBObjectStore.prototype[key]=function(...args){if(this.transaction.db.name===options.database)writes++;return saved.get(key).apply(this,args);};await current.retry();assert.equal(writes,0);assert.deepEqual(await databaseValues(options.database),committed);assert.deepEqual(current.exportRecovery(),readable);
 }finally{for(const[key,value]of saved)IDBObjectStore.prototype[key]=value;faults.restore();allowed=true;await current?.discardAndClose();origin?.dispose();await f.close();}
});
test('closing the local origin blocks later saves without closing or hiding the live source',async()=>{
 const f=await fixture();let origin,current;
 try{origin=await localOperationOrigin(f,Origin);const options=localOperationOptions(f);current=await restore(options,f.recovery,'host-reacquired',origin);const before=await databaseValues(options.database);origin.dispose();insertCleanupText(current.core,'Unsaved local recovery remains readable ');await assert.rejects(current.flush());assert.match(current.exportRecovery().documentCheckpoint,/Unsaved local recovery/);assert.deepEqual(await databaseValues(options.database),before);}finally{await current?.discardAndClose();origin?.dispose();await f.close();}
});
test('the original provider remains caller-owned; disposing it blocks writes but not unsaved export',async()=>{
 const f=await fixture();let origin,current;
 try{origin=await localOperationOrigin(f,Origin);const options=localOperationOptions(f);current=await restore(options,f.recovery,'host-reacquired',origin);const before=await databaseValues(options.database);f.backup.dispose();insertCleanupText(current.core,'Original provider disappeared ');await assert.rejects(current.flush());assert.match(current.exportRecovery().documentCheckpoint,/provider disappeared/);assert.deepEqual(await databaseValues(options.database),before);}finally{await current?.discardAndClose();origin?.dispose();await f.close();}
});
test('read-authorized native ancestry remains available after the independent write grant ends',async()=>{
 const f=await fixture();let origin,current,allowed=true;
 try{origin=await localOperationOrigin(f,Origin,{checkAuthority(){if(!allowed)throw Error('Local grant ended');}});current=await restore(localOperationOptions(f),f.recovery,'host-reacquired',origin);const read=independentLocalNativeOriginReadGuard(origin);allowed=false;assert.throws(()=>origin.check(),error=>error.code==='participant_authority');read.check();read.capture(current.core,current.exportRecovery().versions);assert.deepEqual(current.exportRecovery(),f.recovery);}finally{allowed=true;await current?.discardAndClose();origin?.dispose();await f.close();}
});
test('local source factories and policy are pinned before the first origin callback',async()=>{
 const f=await fixture({mask:7});let origin,current,armed=false,options;
 try{origin=await localOperationOrigin(f,Origin,{checkAuthority(){if(armed){armed=false;options.readOnly=true;options.review.actor='late';options.documentHistory.restoreSegmented=()=>{throw Error('late replacement');};options.reviewedHistory.binding='b'.repeat(64);}}});options={...localOperationOptions(f),review:{...f.options.review},documentHistory:{...f.options.documentHistory},reviewedHistory:{...f.options.reviewedHistory}};armed=true;current=await restore(options,f.recovery,'host-reacquired',origin);assert.deepEqual(current.exportRecovery(),f.recovery);assert.notEqual(current.core.view().readOnly,true);insertCleanupText(current.core,'Pinned editable local policy ');await current.flush();}finally{await current?.discardAndClose();origin?.dispose();await f.close();}
});
test('local origin replay factories are pinned before the first host callback',async()=>{
 const f=await fixture({mask:7});let origin;
 try{const input=localRecoveryOptions(f.options,f.backup,f.tag),session={...input.session,review:{...input.session.review},documentHistory:{...input.session.documentHistory},reviewedHistory:{...input.session.reviewedHistory}};let armed=true;origin=await Origin.read({backup:f.backup,expected:f.selection,session,checkAuthority(){if(armed){armed=false;session.review.actor='late';session.documentHistory.restoreSegmented=()=>{throw Error('late replacement');};session.reviewedHistory.binding='b'.repeat(64);}}});origin.check();assert.ok(f.backup.blob(f.reference.asset,f.reference.generation));}finally{origin?.dispose();await f.close();}
});
test('unreturned local origin factory owners are freed on late current-policy refusal',async()=>{
 const f=await fixture();let origin,allowed=true,frees=0;
 try{const input=localRecoveryOptions(f.options,f.backup,f.tag),restore=input.session.documentHistory.restoreSegmented;await assert.rejects(Origin.read({backup:f.backup,expected:f.selection,session:{...input.session,documentHistory:{...input.session.documentHistory,restoreSegmented:async checkpoint=>{const raw=restore(checkpoint),free=raw.free.bind(raw);raw.free=()=>{frees++;free();};await Promise.resolve();allowed=false;return raw;}}},checkAuthority(){if(!allowed)throw Error('Local grant ended');}}),error=>error.code==='participant_authority');assert.equal(frees,1);allowed=true;origin=await localOperationOrigin(f,Origin);origin.check();}finally{origin?.dispose();await f.close();}
});
test('unreturned local source factory owners are freed before autosave on late refusal',async()=>{
 const f=await fixture();let origin,current,allowed=true,frees=0;
 try{origin=await localOperationOrigin(f,Origin,{checkAuthority(){if(!allowed)throw Error('Local grant ended');}});const options=localOperationOptions(f),restoreFactory=options.documentHistory.restoreSegmented;await assert.rejects(restore({...options,documentHistory:{...options.documentHistory,restoreSegmented:async checkpoint=>{const raw=restoreFactory(checkpoint),free=raw.free.bind(raw);raw.free=()=>{frees++;free();};await Promise.resolve();allowed=false;return raw;}}},f.recovery,'host-reacquired',origin),error=>error.code==='participant_authority');assert.equal(frees,1);const before=await databaseValues(options.database);assert.deepEqual(before.history_heads.values,[]);assert.deepEqual(before.history_files.values,[]);allowed=true;current=await restore(options,f.recovery,'host-reacquired',origin);assert.deepEqual(current.exportRecovery(),f.recovery);}finally{allowed=true;await current?.discardAndClose();origin?.dispose();await f.close();}
});
test('canonical local native checks ignore replaced public editor/origin facades',async()=>{
 const f=await fixture(),nativeNames=['verifyRecoveryOrigin','verifySegmentedRecoveryOrigin'],originNames=['check','verifyCore'],savedNative=new Map(nativeNames.map(key=>[key,api.SharedRichEditor.prototype[key]])),savedOrigin=new Map(originNames.map(key=>[key,Origin.prototype[key]]));let origin,current,calls=0;
 try{origin=await localOperationOrigin(f,Origin);for(const key of nativeNames)api.SharedRichEditor.prototype[key]=()=>{calls++;throw Error('public native facade');};for(const key of originNames)Origin.prototype[key]=()=>{calls++;throw Error('public origin facade');};current=await restore(localOperationOptions(f),f.recovery,'host-reacquired',origin);insertCleanupText(current.core,'Canonical native local save ');await current.flush();assert.equal(calls,0);}finally{for(const[key,value]of savedNative)api.SharedRichEditor.prototype[key]=value;for(const[key,value]of savedOrigin)Origin.prototype[key]=value;await current?.discardAndClose();origin?.dispose();await f.close();}
});
for(const extra of[{signal:{aborted:false}},{checkAuthority:async()=>{}},{activate:true},{session:{readOnly:false}}])test('invalid local native origin policy reads no destination '+Object.keys(extra)[0],async()=>{
 const f=await fixture();let origin;try{const before=await indexedDB.databases();await assert.rejects(localOperationOrigin(f,Origin,extra).then(value=>{origin=value;}));assert.deepEqual(await indexedDB.databases(),before);}finally{origin?.dispose();await f.close();}
});
