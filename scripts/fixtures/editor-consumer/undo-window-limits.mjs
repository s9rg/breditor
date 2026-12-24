// Installed drill for the shared Undo/Redo window (docs/SUPPORTED_HISTORY_LIMITS.md, approved 2026-12-08):
// Undo/Redo is guaranteed across the current generation and one predecessor seal; deeper history is best
// effort. Bob keeps one authored edit while automatic rollover seals his history around it.
//
// - At the limit: once the kept edit sits in Bob's predecessor generation, Undo and Redo of it are timed and must be
//   exact on both writers, also after a cold reopen of both IndexedDB writers.
// - One past: once a second seal puts the kept edit two generations back, one more Undo is attempted. It must either
//   remove exactly the kept edit, or be refused without changing either document; the outcome is recorded.
//
// The seal mechanics are those of the default policy, but the active-generation entry threshold is lowered to 96 so
// each seal takes about 48 rounds; the default 12 MiB / 750-entry policy is drilled by supported-history-limits.mjs.
// The timed Undo/Redo samples (26 entries per batch) stay below that threshold, so no seal interrupts them.
import {createSharedProfile} from "@breditor/editor/collaboration";
import {SharedSegmentedPersistentSession,restoreSharedSegmentedEditor,sharedNativeErrorCode} from "@breditor/collaboration";
import {seed,range} from "./seed.mjs";

const check=(condition,message)=>{if(!condition)throw new Error(message);};
export const undoWindowPolicy=Object.freeze({activeEntries:96,activeBytes:12*1024*1024});
const SAMPLES=12,MAX_ROUNDS=400;
function percentiles(values){
 const sorted=values.toSorted((a,b)=>a-b),at=fraction=>Math.round(sorted[Math.ceil(sorted.length*fraction)-1]*100)/100;
 return {samples:sorted.length,p50Ms:at(.5),p95Ms:at(.95),maxMs:at(1)};
}

export async function verifyUndoWindowLimits(reportProgress){
 reportProgress("Loading the installed Wasm profile");
 const profile=await createSharedProfile(),document=seed(JSON.parse(profile.descriptor_json()));
 const database=`undo-window-${crypto.randomUUID()}`,errors=[];
 let alice,bob;
 const options=writer=>({
  database:`${database}-${writer}`,room:"room",writer,richLanguage:1,history:"explicit",
  rangeEditing:"original",selectionEditing:"original",searchHistory:null,reviewedHistory:null,readOnly:false,
  initialGenerations:{root:"root",active:"first"},automaticRollover:undoWindowPolicy,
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
 const timed=action=>{const started=performance.now(),result=action();return [result,performance.now()-started];};
 // One round: Alice types and undoes; Bob receives both frames, so his active generation grows by two entries.
 let round=0;
 const advance=async()=>{
  round++;
  alice.core.select(range("deep-head",0));
  check(alice.core.type("window "),"Alice's edit must publish");
  await send(alice,bob);
  check(alice.core.undo(),"Alice's Undo must publish");
  await send(alice,bob);
  await flush();
 };
 const sealsAfter=async(generation,seals)=>{
  const start=info(bob).sealedGenerations;
  while(info(bob).sealedGenerations<start+seals||info(bob).activeGeneration===generation){
   check(round<MAX_ROUNDS,`No automatic seal within ${MAX_ROUNDS} rounds`);
   await advance();
  }
  return info(bob).sealedGenerations-start;
 };
 // Undo then Redo of Bob's newest own edit, timed, converging on Alice after each.
 const undoRedoSamples=async marker=>{
  const undo=[],redo=[];
  for(let index=0;index<=SAMPLES;index++){
   const [undone,undoMs]=timed(()=>bob.core.undo());
   check(undone&&bob.core.documentJson()===marker.before,"Undo must remove exactly the kept edit");
   await send(bob,alice);
   check(alice.core.documentJson()===marker.before,"Undo must converge on the peer");
   const [redone,redoMs]=timed(()=>bob.core.redo());
   check(redone&&bob.core.documentJson()===marker.after,"Redo must restore exactly the kept edit");
   await send(bob,alice);
   check(alice.core.documentJson()===marker.after,"Redo must converge on the peer");
   if(index>0){undo.push(undoMs);redo.push(redoMs);}
  }
  await flush();
  return {undo:percentiles(undo),redo:percentiles(redo)};
 };
 const started=performance.now();
 try{
  reportProgress("Opening the two IndexedDB writers");
  await open();
  const initialSealed=info(bob).sealedGenerations;
  // Reference: Undo/Redo of an edit in Bob's current generation.
  bob.core.select(range("first-head",0));
  const before=bob.core.documentJson();
  check(bob.core.type("kept "),"The kept edit must publish");
  await send(bob,alice);await flush();
  const marker={before,after:bob.core.documentJson(),generation:info(bob).activeGeneration};
  reportProgress("Timing Undo/Redo in the current generation");
  const current=await undoRedoSamples(marker);

  reportProgress("Sealing the kept edit into Bob's predecessor generation");
  await sealsAfter(marker.generation,1);
  const predecessorInfo=info(bob);
  check(bob.core.documentJson()===marker.after,"The kept edit must still be present after one seal");
  reportProgress("Timing Undo/Redo across the predecessor generation");
  const predecessor=await undoRedoSamples(marker);
  reportProgress("Cold reopening both writers with the kept edit in the predecessor");
  const checkpoints=[alice,bob].map(({core})=>core.checkpointJson());
  await Promise.all([alice,bob].map(peer=>peer.close()));
  const reopenStarted=performance.now();
  await open();
  const reopenMs=performance.now()-reopenStarted;
  check([alice,bob].every((peer,index)=>peer.recovered&&peer.core.checkpointJson()===checkpoints[index]),"Both saved cuts must reopen exactly");
  const predecessorAfterReopen=await undoRedoSamples(marker);
  // The timed Undo/Redo entries stay below the threshold, so the kept edit is still exactly one seal back.
  check(info(bob).sealedGenerations===predecessorInfo.sealedGenerations,"The predecessor samples must not trigger another seal");

  reportProgress("Sealing again: the kept edit is now two generations back");
  const generation=info(bob).activeGeneration;
  await sealsAfter(generation,1);
  const beyondInfo=info(bob);
  check(beyondInfo.sealedGenerations-predecessorInfo.sealedGenerations>=1,"A second seal must follow the predecessor check");
  const beyond=async()=>{
   const [bobBefore,aliceBefore]=[bob.core.documentJson(),alice.core.documentJson()];
   let result=null,code=null,message=null;
   const startedUndo=performance.now();
   try{result=bob.core.undo();}catch(error){message=String(error?.message??error);code=error?.code??sharedNativeErrorCode(message)??null;}
   const undoMs=performance.now()-startedUndo;
   const after=bob.core.documentJson();
   let outcome;
   if(result===true){
    check(after===marker.before,"A best-effort Undo two seals back must remove exactly the kept edit");
    await send(bob,alice);
    check(alice.core.documentJson()===marker.before,"A best-effort Undo must converge on the peer");
    check(bob.core.redo()&&bob.core.documentJson()===marker.after,"Redo after the best-effort Undo must restore the kept edit");
    await send(bob,alice);
    check(alice.core.documentJson()===marker.after,"Redo must converge on the peer");
    outcome="exact-undo";
   }else{
    check(after===bobBefore&&alice.core.documentJson()===aliceBefore,"A refused Undo must change neither document");
    outcome=result===false?"no-op":"refused";
   }
   await flush();
   return {outcome,returned:result,code,message,undoMs:Math.round(undoMs*100)/100};
  };
  reportProgress("Attempting Undo two generations back");
  const twoBack=await beyond();
  const checkpointsBeyond=[alice,bob].map(({core})=>core.checkpointJson());
  await Promise.all([alice,bob].map(peer=>peer.close()));
  await open();
  check([alice,bob].every((peer,index)=>peer.recovered&&peer.core.checkpointJson()===checkpointsBeyond[index]),"Both saved cuts must reopen exactly after the attempt");
  reportProgress("Attempting Undo two generations back after a cold reopen");
  const twoBackAfterReopen=await beyond();
  check(errors.length===0,errors.join("; "));
  const usage=peer=>peer.core.documentHistoryCapacity();
  const result={passed:true,policy:undoWindowPolicy,rounds:round,
   sealsBeforeKeptEdit:initialSealed,predecessor:{sealedGenerations:predecessorInfo.sealedGenerations-initialSealed},
   twoBack:{sealedGenerations:beyondInfo.sealedGenerations-initialSealed},
   latency:{current,predecessor,predecessorAfterReopen},coldReopenMs:Math.round(reopenMs*100)/100,exactReopens:2,
   beyondWindow:{firstAttempt:twoBack,afterColdReopen:twoBackAfterReopen},
   activeEntries:[usage(alice).activeEntries,usage(bob).activeEntries],
   elapsedMs:Math.round(performance.now()-started)};
  return result;
 }catch(error){
  return {passed:false,reason:String(error),rounds:round,errors:errors.slice(0,5)};
 }finally{
  try{await Promise.all([alice?.discardAndClose(),bob?.discardAndClose()]);}finally{profile.free();}
 }
}
