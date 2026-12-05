import {createSharedProfile} from "@breditor/editor/collaboration";
import {SharedSegmentedPersistentSession,restoreSharedSegmentedEditor} from "@breditor/collaboration";
import {seed,range} from "./seed.mjs";

const check=(condition,message)=>{if(!condition)throw new Error(message);};
export async function verifyAutomaticGenerationRollover(reportProgress){
 reportProgress("Loading the installed Wasm profile");
 const profile=await createSharedProfile(),document=seed(JSON.parse(profile.descriptor_json()));
 const database=`automatic-rollover-${crypto.randomUUID()}`,errors=[];
 let alice,bob;
 const options=writer=>({
  database:`${database}-${writer}`,room:"room",writer,richLanguage:1,history:"explicit",
  rangeEditing:"original",selectionEditing:"original",searchHistory:null,reviewedHistory:null,readOnly:false,
  initialGenerations:{root:"root",active:"first"},automaticRollover:{activeEntries:4,activeBytes:12*1024*1024},
  create:()=>writer==="101"?profile.create(document,writer):profile.join_frame("room",writer,alice.core.updateFrame()),
  restoreSegmented:checkpoint=>restoreSharedSegmentedEditor(profile,"room",checkpoint),onError:error=>errors.push(String(error)),
 });
 const send=(from,to)=>to.core.receiveFrame(from.core.updateFrame());
 const open=async()=>{
  alice=await SharedSegmentedPersistentSession.open(options("101"));
  bob=await SharedSegmentedPersistentSession.open(options("202"));
 };
 const flush=()=>Promise.all([alice.flush(),bob.flush()]);
 try{
  reportProgress("Opening the two IndexedDB writers");
  await open();
  const original=alice.core.documentJson();
  for(let round=0;round<4;round++){
   reportProgress(`Synchronizing edit and Undo ${round+1} of 4`);
   alice.core.select(range("deep-head",0));
   check(alice.core.type("automatic "),"Edit must publish");
   await send(alice,bob);
   check(bob.core.documentJson()===alice.core.documentJson(),"Edit must reach the second writer");
   check(alice.core.undo(),"Writer-local Undo must publish");
   await send(alice,bob);
   check(bob.core.documentJson()===original,"Undo must restore the converged document");
  }
  reportProgress("Saving both histories and checking their seals");
  await flush();
  const peers=[alice,bob];
  const sealed=peers.map(({core})=>JSON.parse(core.checkpointJson()).sealed.length);
  check(sealed.every(count=>count===2),`Expected two seals per writer, got ${sealed}; history: ${JSON.stringify(peers.map(({core})=>core.segmentedHistoryInfo()))}`);
  bob.core.select(range("first-head",0));
  check(bob.core.type("offline "),"An undelivered edit must publish locally");
  const offline=bob.core.documentJson();
  reportProgress("Saving the offline edit and reopening both writers");
  await flush();
  const checkpoints=peers.map(({core})=>core.checkpointJson());
  await Promise.all(peers.map(peer=>peer.close()));
  await open();
  check([alice,bob].every((peer,index)=>peer.recovered&&peer.core.checkpointJson()===checkpoints[index]),"Both saved cuts must reopen exactly");
  reportProgress("Delivering the offline edit and checking selective Undo and Redo");
  await send(bob,alice);
  await send(bob,alice);
  check(alice.core.documentJson()===offline,"Cold recovery must deliver the offline edit once");
  check(bob.core.undo(),"Reopened offline edit must Undo");
  await send(bob,alice);
  check(alice.core.documentJson()===original,"Reopened Undo must remove only the offline edit");
  check(bob.core.redo(),"Reopened offline edit must Redo");
  await send(bob,alice);await flush();
  check(alice.core.documentJson()===offline,"Reopened Redo must restore the offline document once");
  check(errors.length===0,errors.join("; "));
  return {passed:true,sealed,exactReopens:2,offlineUndoRedo:true};
 }finally{
  try{await Promise.all([alice?.discardAndClose(),bob?.discardAndClose()]);}finally{profile.free();}
 }
}
