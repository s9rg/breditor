/** Metadata planning uses explicit native stubs here; real native owners run in the SDK probe. */
import test from "node:test";
import assert from "node:assert/strict";
import {registerManagedCore} from "../packages/breditor-collaboration/dist/managed_custody.js";
import {reconcileRetainedVersionRecord as merge} from "../packages/breditor-collaboration/dist/versions/reconcile_retained.js";
import {VersionCatalogSync} from "../packages/breditor-collaboration/dist/versions/sync.js";
const identity={endpoint:"ws://127.0.0.1:1/ws",principal:"alice",room:"room",binding:"a".repeat(64),documentWriter:"101",writerTransport:"atomic-v2"};
const info=n=>({id:`sha256:${n.toString(16).padStart(64,"0")}`,name:`Version ${n}`,author:"alice",createdAtMs:String(n)}),packet=n=>JSON.stringify(info(n)),entry=n=>({sequence:String(n+1),version:info(n)}),row=(n,extra={})=>({packet:packet(n),origin:"local",publish:true,accepted:null,...extra}),record=(packets=[],catalog=null)=>({format:"breditor/shared-version-catalog-cache",formatVersion:1,identity:{...identity},catalog,packets});
const core={readVersion:text=>JSON.parse(text),verifyVersionSource:()=>({kind:"verified"})},freeze=x=>{if(x&&typeof x==="object"){for(const v of Object.values(x))freeze(v);Object.freeze(x);}return x;};
test("reconciliation retains ordered current and historical packets with exact pending flags",()=>{const a=freeze(record([row(1)])),b=freeze(record([row(2)])),out=merge(core,a,b);assert.deepEqual(out.record.packets,[row(1),row(2)]);assert.deepEqual(out.result,{added:1,updated:0,unchanged:1,retained:2,queued:2,accepted:0,catalogAdvanced:false});assert.ok(Object.isFrozen(out.result));});
test("reconciliation is idempotent and copies all retained input metadata",()=>{const a=record([row(1)]),b=record([row(2)]),once=merge(core,a,b),twice=merge(core,once.record,b);assert.deepEqual(twice.record,once.record);assert.equal(twice.result.added,0);assert.equal(twice.result.unchanged,2);once.record.packets[0].packet="changed";assert.equal(a.packets[0].packet,packet(1));});
test("compatible immutable catalogs retain the newer full prefix in either direction",()=>{const a=record([row(1,{publish:false,accepted:entry(1)})],{through:"2",entries:[entry(1)]}),b=record([row(2,{publish:false,accepted:entry(2)})],{through:"3",entries:[entry(1),entry(2)]});for(const[x,y]of[[a,b],[b,a]]){const out=merge(core,x,y);assert.deepEqual(out.record.catalog,b.catalog);assert.equal(out.result.accepted,2);assert.equal(out.result.queued,0);}});
test("a retained acceptance resolves an older pending retry without publishing twice",()=>{const out=merge(core,record([row(1)]),record([row(1,{publish:false,accepted:entry(1)})]));assert.equal(out.record.packets[0].publish,false);assert.deepEqual(out.record.packets[0].accepted,entry(1));assert.equal(out.result.updated,1);});
test("a chosen full catalog fills an already cached packet receipt",()=>{const out=merge(core,record([row(1)]),record([],{through:"2",entries:[entry(1)]}));assert.equal(out.result.updated,1);assert.equal(out.record.packets[0].publish,false);});
test("opposing retry choices refuse atomically in both directions",()=>{for(const[a,b]of[[true,false],[false,true]]){const left=freeze(record([row(1,{publish:a})])),right=freeze(record([row(2),row(1,{publish:b})]));assert.throws(()=>merge(core,left,right),e=>e.code==="version_recovery_intent_conflict");assert.equal(left.packets.length,1);assert.equal(right.packets.length,2);}});
test("forked catalog prefixes and conflicting original receipts refuse",()=>{const a=record([],{through:"2",entries:[entry(1)]}),b=record([],{through:"3",entries:[entry(2)]});assert.throws(()=>merge(core,a,b),e=>e.code==="version_recovery_conflict");assert.throws(()=>merge(core,record([row(1,{publish:false,accepted:entry(1)})]),record([row(1,{publish:false,accepted:{...entry(1),sequence:"4"}})])),e=>e.code==="version_recovery_conflict");});
test("one authenticated server sequence cannot belong to two different retained versions",()=>{const a=record([row(1,{publish:false,accepted:entry(1)})]),b=record([row(2,{publish:false,accepted:{...entry(2),sequence:"2"}})]);assert.throws(()=>merge(core,a,b),e=>e.code==="version_recovery_conflict");});
test("different immutable bytes under one native ID refuse instead of deduplicating approximately",()=>{assert.throws(()=>merge(core,record([row(1)]),record([row(1,{packet:packet(1)+" "})])),e=>e.code==="version_recovery_conflict");});
test("foreign cache identities and duplicate packets refuse before output",()=>{assert.throws(()=>merge(core,record(),{...record([row(1)]),identity:{...identity,binding:"b".repeat(64)}}),e=>e.code==="version_cache_identity");assert.throws(()=>merge(core,record(),record([row(1),row(1)])),e=>e.code==="version_cache_duplicate");});
test("union exceeding the original 32-packet limit refuses without eviction or a cap increase",()=>{const a=freeze(record(Array.from({length:16},(_,n)=>row(n+1)))),b=freeze(record(Array.from({length:17},(_,n)=>row(n+17))));assert.throws(()=>merge(core,a,b),e=>e.code==="version_cache_budget");assert.equal(a.packets.length,16);assert.equal(b.packets.length,17);});
test("native local-author and source admission are mandatory before a merge",()=>{const missing={...core,verifyVersionSource:()=>({kind:"missing"})};assert.throws(()=>merge(missing,record(),record([row(1)])),e=>e.code==="version_local_source_missing");const foreign={...core,readVersion:()=>({...info(1),author:"bob"})};assert.throws(()=>merge(foreign,record(),record([row(1)])),e=>e.code==="version_local_source_missing");});
function sync(getToken=()=>{throw Error("UNEXPECTED_TOKEN");}){
 const subscribe=()=>()=>{};
 const native={subscribe,supportsWriterTransportV2:()=>true};
 // The sync adapter checks managed custody before entering the token callback.
 registerManagedCore(native,()=>{},()=>({documentRevision:"0",reviewRevision:"0"}));
 const store={
  options:{identity,storage:{core:native},getToken,autoConnect:false},
  queued:()=>[],subscribe,flush:async()=>{},
  state:()=>({pending:false,failed:false,closed:false,queued:0,catalogEntries:0,cachedPackets:0}),
 };
 return new VersionCatalogSync(store);
}
test("local recovery reserves all network entry points and releases idempotently",async()=>{const s=sync(),release=s.reserveLocalRecovery();try{assert.throws(()=>s.reserveLocalRecovery(),e=>e.code==="version_recovery_in_use");for(const work of[()=>s.connect(),()=>s.refresh(),()=>s.loadVersion("unknown"),()=>s.flushShared()])await assert.rejects(work,e=>e.code==="version_recovery_in_use");s.disconnect();assert.throws(()=>s.reserveLocalRecovery());}finally{release();release();const end=s.reserveLocalRecovery();end();s.dispose();}});
test("disconnect does not make queued native/token work quiescent synchronously",async()=>{
 let started,resolveToken;
 const reached=new Promise(resolve=>{started=resolve;});
 const token=new Promise(resolve=>{resolveToken=resolve;});
 const s=sync(()=>{started();return token;});
 const connecting=s.connect();
 try{
  await Promise.race([reached,connecting.then(()=>assert.fail("Connection settled before token acquisition"))]);
  s.disconnect();
  assert.throws(()=>s.reserveLocalRecovery(),{code:"version_recovery_in_use"});
  const waiting=s.waitForDisconnected();
  resolveToken("e".repeat(64));
  await assert.rejects(connecting,{code:"disconnected"});
  await waiting;
  const release=s.reserveLocalRecovery();
  release();
 }finally{
  resolveToken("e".repeat(64));
  s.dispose();
 }
});
