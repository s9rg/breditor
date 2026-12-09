// Installed drill for the owner-approved V1 supported history limits (offline-recovery,
// docs/SUPPORTED_HISTORY_LIMITS.md): automatic rollover at the default 12 MiB / 750-entry
// policy, Undo/Redo across the current and one predecessor generation, exact cold reopen after
// automatic seals, and a visible refusal at the native 64 MiB archive bound that keeps the last
// durable cut.
//
// Workload: Alice types and undoes; Bob receives every frame. Each delivered full update frame
// is one replay entry for Bob, so Bob's archive grows fastest and rolls over automatically; Bob
// also keeps one authored edit across his next automatic seal to prove predecessor Undo/Redo.
import {createSharedProfile} from "@breditor/editor/collaboration";
import {SharedSegmentedPersistentSession,restoreSharedSegmentedEditor} from "@breditor/collaboration";
import {seed,range} from "./seed.mjs";

const check=(condition,message)=>{if(!condition)throw new Error(message);};
const WINDOW=25;
/** p50/p95 of one window of per-round timings (milliseconds, rounded to 0.1). */
function percentiles(values){
 if(!values.length)return null;
 const sorted=values.toSorted((a,b)=>a-b),at=fraction=>Math.round(sorted[Math.ceil(sorted.length*fraction)-1]*10)/10;
 return {samples:sorted.length,p50Ms:at(.5),p95Ms:at(.95),maxMs:Math.round(sorted.at(-1)*10)/10};
}
const MAX_ROUNDS=2000;
const MIN_AUTOMATIC_SEALS=3;

export async function verifySupportedHistoryLimits(reportProgress){
 reportProgress("Loading the installed Wasm profile");
 const profile=await createSharedProfile(),document=seed(JSON.parse(profile.descriptor_json()));
 const database=`supported-limits-${crypto.randomUUID()}`,errors=[];
 let alice,bob;
 const options=writer=>({
  database:`${database}-${writer}`,room:"room",writer,richLanguage:1,history:"explicit",
  rangeEditing:"original",selectionEditing:"original",searchHistory:null,reviewedHistory:null,readOnly:false,
  initialGenerations:{root:"root",active:"first"},automaticRollover:true,
  create:()=>writer==="101"?profile.create(document,writer):profile.join_frame("room",writer,alice.core.updateFrame()),
  restoreSegmented:checkpoint=>restoreSharedSegmentedEditor(profile,"room",checkpoint),onError:error=>errors.push(String(error)),
 });
 const send=(from,to)=>to.core.receiveFrame(from.core.updateFrame());
 const open=async()=>{
  alice=await SharedSegmentedPersistentSession.open(options("101"));
  bob=await SharedSegmentedPersistentSession.open(options("202"));
 };
 const flush=()=>Promise.all([alice.flush(),bob.flush()]);
 const info=peer=>peer.core.segmentedHistoryInfo();
 const capacity=peer=>peer.core.documentHistoryCapacity();
 const seals=[];
 const started=performance.now();
 const close=()=>Promise.all([alice,bob].filter(Boolean).map(peer=>peer.close().catch(()=>{})));
 try{
  reportProgress("Opening the two IndexedDB writers");
  await open();
  const initialSealed=[info(alice).sealedGenerations,info(bob).sealedGenerations];
  let round=0,lastSealed=[...initialSealed],marker=null,predecessorChecked=false,refusal=null;
  // Local typing and Undo time the author's synchronous core calls; receive times the receiver's
  // admission of each full update frame (whose size grows with total history in this workload).
  const latency=[],timings={typing:[],undo:[],receive:[]};
  const closeWindow=()=>{
   if(!timings.typing.length)return;
   latency.push({lastRound:round,authorActiveEntries:capacity(alice).activeEntries.used,receiverActiveEntries:capacity(bob).activeEntries.used,receiverSealed:lastSealed[1]-initialSealed[1],
    typing:percentiles(timings.typing),undo:percentiles(timings.undo),receive:percentiles(timings.receive)});
   for(const list of Object.values(timings))list.length=0;
  };
  while(round<MAX_ROUNDS){
   round++;
   if(round%10===0)reportProgress(`Round ${round}, automatic seals ${lastSealed[0]-initialSealed[0]}/${lastSealed[1]-initialSealed[1]}`);
   try{
    alice.core.select(range("deep-head",0));
    let at=performance.now();
    if(!alice.core.type("supported "))throw new Error("edit refused");
    timings.typing.push(performance.now()-at);
    at=performance.now();await send(alice,bob);timings.receive.push(performance.now()-at);
    at=performance.now();
    if(!alice.core.undo())throw new Error("undo refused");
    timings.undo.push(performance.now()-at);
    at=performance.now();await send(alice,bob);timings.receive.push(performance.now()-at);
    await flush();
   }catch(error){
    refusal={round,error:String(error)};
    break;
   }
   const sealed=[info(alice).sealedGenerations,info(bob).sealedGenerations];
   for(const [index,peer] of [alice,bob].entries()){
    if(sealed[index]>lastSealed[index]){
     const usage=capacity(peer);
     seals.push({writer:index===0?"author":"receiver",round,sealedGenerations:sealed[index]-initialSealed[index],
      checkpointBytes:usage.checkpointBytes.used,checkpointLimit:usage.checkpointBytes.limit,elapsedMs:Math.round(performance.now()-started)});
    }
   }
   lastSealed=sealed;
   if(round%WINDOW===0)closeWindow();
   const bobSeals=sealed[1]-initialSealed[1];
   // After Bob's second automatic seal, Bob authors one edit he keeps across his next seal.
   if(bobSeals>=2&&marker===null){
    const before=bob.core.documentJson();
    bob.core.select(range("first-head",0));
    check(bob.core.type("kept "),"The kept edit must publish");
    await send(bob,alice);await flush();
    marker={round,generation:info(bob).activeGeneration,before,after:bob.core.documentJson()};
   }
   if(marker&&!predecessorChecked&&info(bob).activeGeneration!==marker.generation){
    // The kept edit is now in Bob's predecessor generation: Undo and Redo it, cold reopen both
    // writers from their saved cuts, and repeat.
    reportProgress("Checking Undo/Redo across the predecessor generation");
    check(bob.core.documentJson()===marker.after,"The kept edit must still be present");
    check(bob.core.undo(),"Predecessor Undo must publish");
    check(bob.core.documentJson()===marker.before,"Predecessor Undo must remove exactly the kept edit");
    await send(bob,alice);
    check(alice.core.documentJson()===marker.before,"Predecessor Undo must converge on the peer");
    check(bob.core.redo(),"Predecessor Redo must publish");
    await send(bob,alice);await flush();
    check(alice.core.documentJson()===marker.after&&bob.core.documentJson()===marker.after,"Redo must restore the kept edit everywhere");
    const checkpoints=[alice,bob].map(({core})=>core.checkpointJson());
    reportProgress("Cold reopening after automatic seals");
    await close();
    await open();
    check([alice,bob].every((peer,index)=>peer.recovered&&peer.core.checkpointJson()===checkpoints[index]),"Both saved cuts must reopen exactly");
    check(bob.core.undo(),"Predecessor Undo must survive a cold reopen");
    await send(bob,alice);
    check(alice.core.documentJson()===marker.before,"Reopened Undo must converge");
    check(bob.core.redo(),"Predecessor Redo must survive a cold reopen");
    await send(bob,alice);await flush();
    check(bob.core.documentJson()===marker.after&&alice.core.documentJson()===marker.after,"Peers must converge after the reopened Undo/Redo");
    predecessorChecked=true;
   }
  }
  closeWindow();
  const automatic=seals.length;
  check(automatic>=MIN_AUTOMATIC_SEALS,`Expected at least ${MIN_AUTOMATIC_SEALS} automatic seals, got ${automatic}`);
  check(predecessorChecked,"The predecessor Undo/Redo check must have run");
  check(refusal,"The workload must reach the native archive bound");
  // The refusal is visible and the refused input never reached durable state: both writers
  // reopen exactly at their current (last durable) cuts.
  reportProgress("Checking the refusal keeps the last durable cut");
  const states=[alice,bob].map(peer=>peer.state().status);
  const usage=[alice,bob].map(peer=>capacity(peer));
  const current=[alice,bob].map(({core})=>core.checkpointJson());
  await close();
  await open();
  const exact=[alice,bob].map((peer,index)=>peer.recovered&&peer.core.checkpointJson()===current[index]);
  check(exact.every(Boolean),"Both writers must reopen at their last durable cut after the refusal");
  const result={passed:true,rounds:refusal.round,seals,predecessorUndoRedo:true,
   refusal:{...refusal,saveStatus:states},reopenedLastDurable:true,latency,
   finalCheckpointBytes:usage.map(u=>u.checkpointBytes),generationFiles:usage.map(u=>u.generationFiles),
   errorsReported:errors.length,elapsedMs:Math.round(performance.now()-started)};
  await close();
  return result;
 }catch(error){
  await close();
  return {passed:false,reason:String(error),seals,errors:errors.slice(0,5)};
 }
}
