/** Actual seven-family source binding, durable clone creation and cold retry.
 * All storage/locks are explicit functional fixtures; no room activates. */
import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {IDBObjectStore} from 'fake-indexeddb';
import {RichAssetStore} from '@breditor/experimental-rich-content';
import {PhysicalRoomAssetAdoption as Adoption} from '../packages/breditor-collaboration/dist/physical_room_asset_adoption/coordinator.js';
import {completeImageNativeFixtures} from './fixtures/physical-operation-v3/image-seven-native.mjs';
import {completeHistoryFixture} from './fixtures/operation-read/history-session.mjs';
import {roomAssetChoices,fileHash} from './fixtures/room-asset-adoption/bases.mjs';
import {pixelAsset,secondAsset} from './fixtures/review-assets/pixels.mjs';
const root=new URL('../',import.meta.url).pathname;let fixtures;
before(async()=>{fixtures=await completeImageNativeFixtures(root);});after(async()=>{await fixtures?.close();});
const present=async name=>(await indexedDB.databases()).some(row=>row.name===name);
test('asset adoption retains only the verified bytes and leaves a rejected selection retryable',async()=>{
 const tag='adoption-exact-retention',f=await completeHistoryFixture({fixtures,tag,subset:['original']});
 const database=tag+'-selection',NativeBlob=globalThis.Blob,read=NativeBlob.prototype.arrayBuffer;
 let job;
 try{
  const {participants}=await roomAssetChoices(f.owner,tag),chosen=participants[0],literal=new Uint8Array(await read.call(chosen.base.file));
  const options={database,participants,checkAuthority(){}};
  let choiceFile,selectionFile,corruptSelection=true,corrupted=0,rawReads=0;
  try{
   globalThis.Blob=new Proxy(NativeBlob,{
    construct(target,args,newTarget){
     const file=Reflect.construct(target,args,newTarget),[parts]=args;
     if(parts?.length===1&&parts[0]===chosen.base.file)choiceFile=file;
     else if(parts?.length===1&&choiceFile&&parts[0]===choiceFile)selectionFile=file;
     return file;
    },
   });
   NativeBlob.prototype.arrayBuffer=async function(){
    const buffer=await read.call(this);
    // A whole-buffer read of the chosen base itself or of its bounded archive copy is a raw read; only the
    // chunked digest (slices) and the verified selection copy may read the bytes.
    if(this===chosen.base.file||this===choiceFile)rawReads++;
    if(this===choiceFile||(this===selectionFile&&corruptSelection)){
     const bytes=new Uint8Array(buffer);
     assert.deepEqual(bytes,literal);
     bytes[0]^=1;
     corrupted++;
    }
    return buffer;
   };
   // Keep an unexpected owner reachable for cleanup even when the rejection assertion fails.
   await assert.rejects(async()=>{job=await Adoption.begin(f.owner,options);},error=>error.code==='asset_adoption_diverged');
   assert.equal(corrupted,1);
   assert.equal(rawReads,0);
   assert.equal(await present(database),false);
   assert.equal(await present(chosen.targetDatabase),false);
   corruptSelection=false;
   corrupted=0;
   try{job=await Adoption.begin(f.owner,options);}
   catch(error){
    assert.equal(await present(database),false,'the selection database was created before the retained bytes were verified');
    throw error;
   }
  }finally{NativeBlob.prototype.arrayBuffer=read;globalThis.Blob=NativeBlob;}
  assert.equal(rawReads,0,'the accepted selection must never fetch a separate raw buffer for storage');
  assert.equal(corrupted,0);
  assert.equal(await fileHash(await job.baseFile(chosen.id)),chosen.base.sha256);
  assert.equal((await job.check()).phase,'prepared');
  assert.equal(await present(chosen.targetDatabase),false);
 }finally{await job?.close();await f.close();}
});
for(const[documentSegmented,reviewSegmented]of[[false,false],[false,true],[true,false],[true,true]])test('room-bound selected assets stage and cold-resume all seven native families '+documentSegmented+'/'+reviewSegmented,async()=>{
 const tag='room-adopt-'+Number(documentSegmented)+Number(reviewSegmented),f=await completeHistoryFixture({fixtures,tag,documentSegmented,reviewSegmented});let job,alias,parts;const options={database:tag+'-selection',checkAuthority(){}};
 try{const selected=await roomAssetChoices(f.owner,tag),oldInputs=new Map(await Promise.all(f.f.rows.map(async row=>[row.id,await fileHash(row.file)])));job=await Adoption.begin(f.owner,{...options,participants:selected.participants});assert.equal((await job.check()).phase,'prepared');for(const row of selected.participants)assert.equal(await present(row.targetDatabase),false);const ready=await job.finish();assert.equal(ready.phase,'ready');assert.equal(ready.participants.length,7);assert.equal(ready.participants.every(row=>row.state==='complete'),true);assert.deepEqual(ready.source,selected.captured.source);assert.ok(Object.isFrozen(ready.participants[0].native.document));assert.equal('intoParts'in job,false);assert.equal('activate'in job,false);
  for(const row of ready.participants){alias=await RichAssetStore.openRetained(row.targetDatabase);assert.equal((await alias.get(pixelAsset)).storageRef,'adopted-local/'+row.id);await assert.rejects(alias.cancel(secondAsset),e=>e.code==='asset_custody_busy');alias.close();alias=undefined;const original=selected.participants.find(p=>p.id===row.id);assert.equal(await fileHash(await job.baseFile(row.id)),original.base.sha256);}
  const unchanged=await Adoption.capture(f.owner,{checkAuthority(){}});assert.deepEqual(unchanged.source,selected.captured.source);assert.deepEqual(unchanged.participants.map(p=>[p.id,p.native,p.uploadsSha256]),selected.captured.participants.map(p=>[p.id,p.native,p.uploadsSha256]));for(const row of f.f.rows)assert.equal(await fileHash(row.file),oldInputs.get(row.id));await job.close();job=undefined;await f.cold();job=await Adoption.resume(f.owner,options);assert.deepEqual(await job.finish(),ready);await job.close();job=undefined;parts=await f.take();for(const row of parts.participants){const core=row.family==='original'?row.parts.session.core:row.parts.source.session.core;assert.equal(core.redo(),true);assert.equal(core.undo(),true);assert.equal(core.redoReview().kind,'committed');assert.equal(core.undoReview().kind,'committed');}assert.equal(f.f.counts.networkCalls,0);
 }finally{alias?.close();await job?.close();await f.close();}
});
for(const lost of['started','complete','ready'])test('actual '+lost+' commit before acknowledgement cold-resumes without repeating completed clone writes',async()=>{
 const tag='adoption-ack-'+lost,f=await completeHistoryFixture({fixtures,tag}),options={database:tag+'-selection',checkAuthority(){}};let job,hit=false,writes=0;const put=IDBObjectStore.prototype.put,add=IDBObjectStore.prototype.add;
 try{const selected=await roomAssetChoices(f.owner,tag);job=await Adoption.begin(f.owner,{...options,participants:selected.participants});IDBObjectStore.prototype.put=function(...args){const q=put.apply(this,args),value=args[0];if(this.transaction.db.name===options.database&&this.name==='selection'&&!hit&&(lost==='ready'?value.phase==='ready':value.participants[0].state===lost)){hit=true;const tx=this.transaction;tx.oncomplete=()=>tx.onabort?.call(tx,new Event('abort'));}return q;};await assert.rejects(job.finish());IDBObjectStore.prototype.put=put;assert.equal(hit,true);await job.close();job=undefined;await f.cold();job=await Adoption.resume(f.owner,options);const wrap=method=>function(...args){if(this.name==='assets'&&selected.participants.some(row=>row.targetDatabase===this.transaction.db.name))writes++;return method.apply(this,args);};IDBObjectStore.prototype.put=wrap(put);IDBObjectStore.prototype.add=wrap(add);assert.equal((await job.finish()).phase,'ready');if(lost==='ready')assert.equal(writes,0,'Ready retry must only verify existing selected stores');assert.equal((await job.check()).participants.length,7);}
 finally{IDBObjectStore.prototype.put=put;IDBObjectStore.prototype.add=add;await job?.close();await f.close();}
});
async function change(name,table,work){const db=await new Promise((resolve,reject)=>{const r=indexedDB.open(name);r.onupgradeneeded=()=>r.transaction.abort();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});try{await new Promise((resolve,reject)=>{const tx=db.transaction(table,'readwrite');work(tx.objectStore(table));tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});}finally{db.close();}}
for(const fault of['missing','changed'])test('a '+fault+' completed selected store refuses cold resume without repair or placeholder',async()=>{const tag='adoption-'+fault,f=await completeHistoryFixture({fixtures,tag}),options={database:tag+'-selection',checkAuthority(){}};let job;try{const selected=await roomAssetChoices(f.owner,tag);job=await Adoption.begin(f.owner,{...options,participants:selected.participants});await job.finish();await job.close();job=undefined;const target=selected.participants[0];if(fault==='missing')await new Promise((resolve,reject)=>{const r=indexedDB.deleteDatabase(target.targetDatabase);r.onsuccess=resolve;r.onerror=()=>reject(r.error);});else await change(target.targetDatabase,'assets',s=>{const q=s.get(pixelAsset);q.onsuccess=()=>s.put({...q.result,epoch:q.result.epoch+1});});await f.cold();job=await Adoption.resume(f.owner,options);await assert.rejects(job.finish(),e=>e.code===(fault==='missing'?'asset_adoption_missing':'asset_adoption_diverged'));assert.equal(await present(target.targetDatabase),fault!=='missing');assert.equal(await fileHash(await job.baseFile(target.id)),target.base.sha256);}finally{await job?.close();await f.close();}});
test('a UI choice captured before a real original-store mutation cannot be rebound to the later room cut',async()=>{const tag='adoption-stale',f=await completeHistoryFixture({fixtures,tag});let alias,job;try{const selected=await roomAssetChoices(f.owner,tag),source=selected.captured.participants.find(p=>p.family==='original');alias=await RichAssetStore.openRetained(source.sourceDatabase);const old=await alias.get(secondAsset);if(old.status==='cancelled')await alias.retry(secondAsset);else await alias.cancel(secondAsset);const changed=await fileHash(await alias.exportBackup());assert.notEqual(changed,source.uploadsSha256);await assert.rejects(async()=>{job=await Adoption.begin(f.owner,{database:tag+'-selection',participants:selected.participants,checkAuthority(){}});},e=>e.code==='asset_adoption_diverged');assert.equal(await present(tag+'-selection'),false);assert.equal(await fileHash(await alias.exportBackup()),changed);}finally{alias?.close();await job?.close();await f.close();}});
test('an occupied selected namespace is refused before selection creation and its exact bytes survive',async()=>{const tag='adoption-occupied',f=await completeHistoryFixture({fixtures,tag});let foreign,job;try{const selected=await roomAssetChoices(f.owner,tag);foreign=await RichAssetStore.restoreBackup(selected.participants[0].targetDatabase,selected.captured.participants[0].uploads,{uploadState:'preserve'});const before=await fileHash(await foreign.exportBackup());await assert.rejects(async()=>{job=await Adoption.begin(f.owner,{database:tag+'-selection',participants:selected.participants,checkAuthority(){}});},e=>e.code==='asset_adoption_exists');assert.equal(await present(tag+'-selection'),false);assert.equal(await fileHash(await foreign.exportBackup()),before);}finally{foreign?.close();await job?.close();await f.close();}});
test('all seven original upload stores and the real root are reserved before the first fresh authority callback',async()=>{const tag='adoption-callback',f=await completeHistoryFixture({fixtures,tag}),aliases=[],refusals=[];let job,arm=true;try{const selected=await roomAssetChoices(f.owner,tag);for(const row of selected.captured.participants)aliases.push(await RichAssetStore.openRetained(row.sourceDatabase));job=await Adoption.begin(f.owner,{database:tag+'-selection',participants:selected.participants,checkAuthority(){if(arm){arm=false;for(const store of aliases)refusals.push(assert.rejects(store.retry(secondAsset),e=>e.code==='asset_custody_busy'));refusals.push(assert.rejects(f.owner.intoParts(),e=>e.code==='physical_operation_v3_in_use'));}}});await Promise.all(refusals);assert.equal(arm,false);assert.equal(refusals.length,8);assert.equal((await job.check()).phase,'prepared');}finally{await Promise.allSettled(refusals);for(const store of aliases)store.close();await job?.close();await f.close();}});
test('a partial root retains every unselected historical copy explicitly instead of claiming full room settlement',async()=>{const tag='adoption-partial',f=await completeHistoryFixture({fixtures,tag,subset:['original']});let job;try{const selected=await roomAssetChoices(f.owner,tag);assert.equal(selected.captured.participants.length,1);assert.equal(selected.captured.unreconciledParticipants.length,6);job=await Adoption.begin(f.owner,{database:tag+'-selection',participants:selected.participants,checkAuthority(){}});const ready=await job.finish();assert.equal(ready.participants.length,1);assert.equal(ready.unreconciledParticipants.length,6);assert.equal('activate'in ready,false);assert.equal('registeredStreamsCovered'in ready,false);for(const id of ready.unreconciledParticipants)assert.ok(f.f.rows.some(row=>row.id===id));}finally{await job?.close();await f.close();}});
test('an aborted first target insertion cold-resumes its exact empty staged destination without touching original clients',async()=>{const tag='adoption-target-abort',f=await completeHistoryFixture({fixtures,tag}),options={database:tag+'-selection',checkAuthority(){}};let job,hit=false;const add=IDBObjectStore.prototype.add;try{const selected=await roomAssetChoices(f.owner,tag),first=selected.participants[0];job=await Adoption.begin(f.owner,{...options,participants:selected.participants});IDBObjectStore.prototype.add=function(...args){const q=add.apply(this,args);if(this.transaction.db.name===first.targetDatabase&&this.name==='assets'&&!hit){hit=true;const tx=this.transaction;queueMicrotask(()=>{try{tx.abort();}catch{}});}return q;};await assert.rejects(job.finish());IDBObjectStore.prototype.add=add;assert.equal(hit,true);assert.equal(await present(first.targetDatabase),true);const empty=await RichAssetStore.openRetained(first.targetDatabase);try{assert.deepEqual(await empty.list(),[]);}finally{empty.close();}await job.close();job=undefined;await f.cold();job=await Adoption.resume(f.owner,options);assert.equal((await job.finish()).phase,'ready');const current=await Adoption.capture(f.owner,{checkAuthority(){}});assert.deepEqual(current.participants.map(p=>[p.id,p.native,p.uploadsSha256]),selected.captured.participants.map(p=>[p.id,p.native,p.uploadsSha256]));}finally{IDBObjectStore.prototype.add=add;await job?.close();await f.close();}});
