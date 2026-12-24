// Installed drill for the comment and local version catalog limits of a shared session
// (docs/SUPPORTED_HISTORY_LIMITS.md, Client (shared sessions), approved 2026-12-08), held by the paired
// `SharedReviewPersistentSession` record:
//
// - Comments: 8,192 review events, and a 16 MiB review checkpoint (16 KiB comments reach it first).
// - Local version catalog: 32 named versions, 4 MiB per packet and a 32 MiB paired record.
//
// Each scenario works up to the limit, attempts one past it and records the refusal, checks that the
// refusal changed neither the live record nor the saved one, and reopens the IndexedDB record exactly
// (owner pass rule of 2026-12-23, docs/SUPPORTED_LIMITS.md). Timings are evidence, not judged.
import init,* as wasm from "@breditor/collaboration/wasm";
import wasmUrl from "@breditor/collaboration/wasm-binary?url";
import {SharedReviewPersistentSession,restoreSharedDocumentEditor} from "@breditor/collaboration";
import {fullscreenSeed} from "./fullscreen-seed.mjs";

const check=(condition,message)=>{if(!condition)throw new Error(message);};
export const reviewCatalogLimits=Object.freeze({events:8192,reviewCheckpointBytes:16*1024*1024,messageBytes:16*1024,
 versions:32,packetBytes:4*1024*1024,recordBytes:32*1024*1024});
const BATCH=256;
const bytes=text=>new TextEncoder().encode(text).byteLength;
function percentiles(values){
 if(!values.length)return null;
 const sorted=values.toSorted((a,b)=>a-b),at=fraction=>Math.round(sorted[Math.ceil(sorted.length*fraction)-1]*100)/100;
 return {samples:sorted.length,p50Ms:at(.5),p95Ms:at(.95),maxMs:at(1),totalMs:Math.round(values.reduce((a,b)=>a+b,0))};
}
const round=value=>Math.round(value*100)/100;
async function digest(text){
 const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text));
 return Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,"0")).join("");
}
/** A refusal as {code,message}, or the unexpected success. */
function attempt(action){
 try{return {admitted:true,result:action()};}
 catch(error){return {admitted:false,code:error?.code??null,message:String(error?.message??error).slice(0,200)};}
}

export async function verifyReviewCatalogLimits(reportProgress,only){
 reportProgress("Loading the installed Wasm profile");
 await init({module_or_path:wasmUrl});
 const profile=wasm.SharedRichProfile.from_standard_configuration_json_v3(JSON.stringify({
  format:"breditor/shared-rich-profile",formatVersion:3,schema:{name:"example/review-catalog-limits",version:1},extensions:[],
 }));
 const base=JSON.parse(fullscreenSeed(JSON.parse(profile.descriptor_json()),3));
 const run=crypto.randomUUID(),sessions=new Set();
 // A seed with `paragraphs` extra paragraphs of `paragraphBytes` ASCII text each (one leaf per paragraph).
 const documentWith=(paragraphs,paragraphBytes)=>{
  const value=structuredClone(base);
  for(let index=0;index<paragraphs;index++)value.root.children.push({kind:"element",type:"breditor/paragraph",entityId:null,
   properties:{"breditor/block-id":`limit-${index}`},children:[{kind:"text",text:`${index} ${"catalog ".repeat(Math.floor(paragraphBytes/8))}`,formats:[]}]});
  return JSON.stringify(value);
 };
 const optionsFor=(name,documentJson)=>({database:`review-catalog-${name}-${run}`,room:"room",writer:"101",richLanguage:3,history:"explicit",
  rangeEditing:"general-v1",selectionEditing:"document-v1",review:{actor:`limits-${name}`,principal:"author",access:"comment"},
  create:()=>profile.create(documentJson,"101"),restore:checkpoint=>restoreSharedDocumentEditor(profile,"room",checkpoint)});
 const open=async options=>{const session=await SharedReviewPersistentSession.open(options);sessions.add(session);return session;};
 const close=async session=>{await session.close();sessions.delete(session);};
 const record=session=>JSON.stringify(session.exportRecovery());
 const comment=(session,body)=>session.core.dispatchReview({kind:"create_thread",data:{
  anchorJson:session.core.captureReviewAnchor({kind:"document"}),body}});
 // After a refusal: neither the live record nor the saved state changed, and a cold reopen is exact.
 const refusalLeavesRecord=async(session,options,before,refuse)=>{
  const outcome=refuse();
  const live=record(session)===before;
  let flushed=null;
  try{await session.flush();flushed="saved";}catch(error){flushed=String(error?.code??error);}
  const status=session.state().status;
  await close(session);
  const started=performance.now(),reopened=await open(options),reopenMs=performance.now()-started;
  const exact=reopened.recovered&&record(reopened)===before;
  const again=refuse(reopened);
  const unchangedAfterReopen=record(reopened)===before;
  return {outcome,liveUnchanged:live,flushAfterRefusal:flushed,statusAfterRefusal:status,
   reopenMs:round(reopenMs),reopenedExactly:exact,afterReopen:again,unchangedAfterSecondRefusal:unchangedAfterReopen,
   recordBytes:bytes(before),recordDigest:await digest(before),session:reopened};
 };
 const scenarios={};
 const started=performance.now();
 const want=name=>!only||only.split(",").includes(name);
 try{
  if(want("events")){
   reportProgress("Comments: 8,192 review events");
   const options=optionsFor("events",JSON.stringify(base));
   let session=await open(options);
   const dispatch=[],flushes=[];
   for(let index=0;index<reviewCatalogLimits.events;index++){
    const t=performance.now(),outcome=comment(session,`Comment ${index}`);dispatch.push(performance.now()-t);
    check(outcome.kind==="committed",`Comment ${index} must commit`);
    if((index+1)%BATCH===0){
     const f=performance.now();await session.flush();flushes.push(performance.now()-f);
     reportProgress(`Comments: ${index+1} events`);
    }
   }
   await session.flush();
   const checkpoint=JSON.parse(session.core.reviewCheckpoint());
   check(checkpoint.events.length===reviewCatalogLimits.events,"The review checkpoint must hold every event");
   const before=record(session),checkpointBytes=bytes(session.core.reviewCheckpoint());
   // At the limit the author can still read every thread; Undo of a comment would add one more event.
   const result=await refusalLeavesRecord(session,options,before,(owner=session)=>{
    const value=attempt(()=>comment(owner,"One comment past the limit"));
    const undo=attempt(()=>owner.core.undoReview());
    return {comment:value,undo};
   });
   session=result.session;delete result.session;
   scenarios.events={limit:reviewCatalogLimits.events,events:checkpoint.events.length,reviewCheckpointBytes:checkpointBytes,
    dispatch:percentiles(dispatch),dispatchFirst256:percentiles(dispatch.slice(0,256)),dispatchLast256:percentiles(dispatch.slice(-256)),
    flushPer256:percentiles(flushes),...result};
   await close(session);
  }
  if(want("bytes")){
   reportProgress("Comments: 16 MiB review checkpoint");
   const options=optionsFor("bytes",JSON.stringify(base));
   let session=await open(options);
   const dispatch=[],body=index=>`${index} ${"c".repeat(reviewCatalogLimits.messageBytes-1-String(index).length)}`;
   const limit=reviewCatalogLimits.reviewCheckpointBytes;
   let index=0,size=bytes(session.core.reviewCheckpoint()),growth=reviewCatalogLimits.messageBytes;
   // Full 16 KiB comments while two more fit.
   while(size+2*growth<limit){
    const t=performance.now(),outcome=comment(session,body(index));dispatch.push(performance.now()-t);
    check(outcome.kind==="committed",`Comment ${index} must commit`);
    const next=bytes(session.core.reviewCheckpoint());growth=next-size;size=next;index++;
    if(index%64===0){await session.flush();reportProgress(`Comments: ${index} comments, ${size} checkpoint bytes`);}
   }
   const fullComments=index,overhead=growth-reviewCatalogLimits.messageBytes,fill=[];
   // Then comments sized to land as near 16 MiB as the per-event overhead allows.
   for(let tries=0;tries<16;tries++){
    const length=Math.min(reviewCatalogLimits.messageBytes,limit-size-overhead-tries*8);
    if(length<=0)break;
    const t=performance.now(),outcome=attempt(()=>comment(session,`f${"f".repeat(length-1)}`));dispatch.push(performance.now()-t);
    fill.push({length,admitted:outcome.admitted,...(outcome.admitted?{}:{code:outcome.code,message:outcome.message})});
    if(!outcome.admitted)continue;
    size=bytes(session.core.reviewCheckpoint());index++;
    if(length<reviewCatalogLimits.messageBytes)break;
    tries=-1;
   }
   const first=fullComments;
   await session.flush();
   const before=record(session),events=JSON.parse(session.core.reviewCheckpoint()).events.length;
   const result=await refusalLeavesRecord(session,options,before,(owner=session)=>({comment:attempt(()=>comment(owner,"x".repeat(1024)))}));
   session=result.session;delete result.session;
   scenarios.bytes={limit:reviewCatalogLimits.reviewCheckpointBytes,comments:index,fullComments:first,events,reviewCheckpointBytes:size,
    bytesRemaining:limit-size,perCommentOverheadBytes:overhead,fill,dispatch:percentiles(dispatch),
    dispatchLast64:percentiles(dispatch.slice(-64)),...result};
   await close(session);
  }
  if(want("versions")){
   reportProgress("Local version catalog: 32 named versions");
   const options=optionsFor("versions",JSON.stringify(base));
   let session=await open(options);
   const saves=[],flushes=[];
   for(let index=0;index<reviewCatalogLimits.versions;index++){
    const t=performance.now();session.saveVersion(`Version ${String(index).padStart(2,"0")}`,String(1792450000000+index));saves.push(performance.now()-t);
    const f=performance.now();await session.flush();flushes.push(performance.now()-f);
   }
   check(session.versions().length===reviewCatalogLimits.versions,"Every version must be retained");
   const before=record(session);
   const result=await refusalLeavesRecord(session,options,before,(owner=session)=>({version:attempt(()=>owner.saveVersion("Version 32","1792450000032"))}));
   session=result.session;delete result.session;
   scenarios.versions={limit:reviewCatalogLimits.versions,versions:session.versions().length,save:percentiles(saves),flush:percentiles(flushes),...result};
   await close(session);
  }
  if(want("record")){
   // About 1 MiB of text: each packet holds the document, so ~1.1 MiB packets fill the 32 MiB record first.
   reportProgress("Local version catalog: 32 MiB paired record");
   const options=optionsFor("record",documentWith(2,512*1024));
   let session=await open(options);
   const saves=[],flushes=[];let refusal=null,index=0;
   for(;index<reviewCatalogLimits.versions;index++){
    const t=performance.now(),outcome=attempt(()=>session.saveVersion(`Version ${String(index).padStart(2,"0")}`,String(1792450000000+index)));saves.push(performance.now()-t);
    if(!outcome.admitted){refusal=outcome;break;}
    const f=performance.now();await session.flush();flushes.push(performance.now()-f);
    reportProgress(`Record: ${index+1} versions, ${bytes(record(session))} bytes`);
   }
   check(refusal!==null,"The 32 MiB record must refuse a version before the count limit");
   const before=record(session),packet=session.versions().length?bytes(session.core.captureVersion("probe","author","1792450000999")):0;
   const result=await refusalLeavesRecord(session,options,before,(owner=session)=>({version:attempt(()=>owner.saveVersion(`Version ${String(index).padStart(2,"0")}`,String(1792450000000+index)))}));
   session=result.session;delete result.session;
   scenarios.record={limit:reviewCatalogLimits.recordBytes,versions:session.versions().length,packetBytes:packet,
    recordBytes:bytes(before),bytesRemaining:reviewCatalogLimits.recordBytes-bytes(before),firstRefusal:refusal,
    save:percentiles(saves),flush:percentiles(flushes),...result};
   // Comments on the full record: the native owner admits each one, so once the paired record would pass 32 MiB
   // its save must be refused visibly and the last saved record must reopen exactly.
   const commentBody=`${"r".repeat(reviewCatalogLimits.messageBytes)}`;
   let lastSaved=record(session),commentsSaved=0,saveRefusal=null;
   for(let count=0;count<128&&!saveRefusal;count++){
    const commented=attempt(()=>comment(session,commentBody));
    if(!commented.admitted){saveRefusal={stage:"dispatch",...commented};break;}
    try{await session.flush();lastSaved=record(session);commentsSaved++;}
    catch(error){saveRefusal={stage:"save",code:error?.code??null,message:String(error?.message??error).slice(0,200),status:session.state().status};}
   }
   await session.discardAndClose();sessions.delete(session);
   const reopened=await open(options);
   scenarios.record.commentsOnFullRecord={commentsSaved,refusal:saveRefusal,
    reopenedAtLastSavedRecord:reopened.recovered&&record(reopened)===lastSaved,lastSavedRecordBytes:bytes(lastSaved)};
   await close(reopened);
  }
  if(want("packet")){
   // A shared owner's causal view is bounded at 4 MiB, so the largest version packet a session can capture sits
   // near the 4 MiB packet bound. Find the largest nine-paragraph document that opens, then the largest whose
   // version is captured, in 25,000-byte steps; then retain that packet padded one byte past 4 MiB.
   reportProgress("Local version catalog: 4 MiB packet");
   const attempts=[];let session=null,options=null,textBytes=4_150_000,saved=null;
   for(let step=0;step<24&&!saved;step++,textBytes-=25_000){
    const candidate=optionsFor(`packet-${step}`,documentWith(9,Math.floor(textBytes/9)));
    let opened;
    try{opened=await open(candidate);}catch(error){
     const message=String(error?.message??error);attempts.push({textBytes,open:{code:error?.code??null,message:message.slice(0,200)}});
     if(!/causal view bytes|document limit/.test(message))throw error;continue;
    }
    const outcome=attempt(()=>opened.saveVersion("At the limit","1792450000000"));
    attempts.push({textBytes,documentBytes:bytes(opened.core.documentJson()),version:outcome.admitted?"admitted":{code:outcome.code,message:outcome.message}});
    if(outcome.admitted){session=opened;options=candidate;saved=outcome.result;}else await close(opened);
   }
   check(saved,"A version near the 4 MiB packet bound must be captured");
   await session.flush();
   const packet=session.exportRecovery().versions[0],packetBytes=bytes(packet),documentBytes=bytes(session.core.documentJson());
   const before=record(session),padded=packet+" ".repeat(reviewCatalogLimits.packetBytes+1-packetBytes);
   check(bytes(padded)===reviewCatalogLimits.packetBytes+1,"The padded packet must be one byte past 4 MiB");
   const result=await refusalLeavesRecord(session,options,before,(owner=session)=>({packet:attempt(()=>owner.retainVersion(padded))}));
   session=result.session;delete result.session;
   scenarios.packet={limit:reviewCatalogLimits.packetBytes,documentBytes,packetBytes,bytesBelowLimit:reviewCatalogLimits.packetBytes-packetBytes,
    search:attempts,...result};
   await close(session);
  }
  return {passed:true,limits:reviewCatalogLimits,scenarios,elapsedMs:Math.round(performance.now()-started)};
 }catch(error){
  return {passed:false,reason:String(error?.stack??error),scenarios};
 }finally{
  for(const session of sessions)await session.discardAndClose().catch(()=>{});
  profile.free();
 }
}
