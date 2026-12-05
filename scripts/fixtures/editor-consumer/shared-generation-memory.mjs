import {createSharedProfile} from "@breditor/editor/collaboration";
import {SharedSegmentedPersistentSession,restoreSharedSegmentedEditor} from "@breditor/collaboration";
import initializeSharedWasm from "@breditor/collaboration/wasm";
import {seed,range} from "./seed.mjs";

const writers=["101","202"];
const generations=4,roundsPerGeneration=40;
const rootGeneration="root",initialGeneration="active-1";
const require=(ok,message)=>{if(!ok)throw new Error(message);};
const encoder=new TextEncoder();
async function digest(text){
 const bytes=new Uint8Array(await crypto.subtle.digest("SHA-256",encoder.encode(text)));
 return Array.from(bytes,byte=>byte.toString(16).padStart(2,"0")).join("");
}

export async function verifySharedGenerationMemory(sample){
 const profile=await createSharedProfile();
 const {memory}=await initializeSharedWasm();
 const document=seed(JSON.parse(profile.descriptor_json()));
 const database="shared-generation-memory-"+crypto.randomUUID();
 const peers=[],errors=[],waveTimes=[];
 let completed=0,seals=0,exactReopens=0;
 const options=writer=>({
  database:database+"-"+writer,room:"room",writer,richLanguage:1,history:"explicit",
  rangeEditing:"original",selectionEditing:"original",searchHistory:null,reviewedHistory:null,readOnly:false,
  initialGenerations:{root:rootGeneration,active:initialGeneration},
  create:()=>writer===writers[0]?profile.create(document,writer):
   profile.join_frame("room",writer,peers[0].core.updateFrame()),
  restore:s=>profile.restore("room",s),
  restoreSegmented:s=>restoreSharedSegmentedEditor(profile,"room",s),
  onError:error=>errors.push(String(error)),
 });
 const open=async()=>{
  for(const writer of writers)peers.push(await SharedSegmentedPersistentSession.open(options(writer)));
 };
 const close=async()=>{
  await Promise.all(peers.map(peer=>peer.close()));
  peers.length=0;
 };
 const flush=()=>Promise.all(peers.map(peer=>peer.flush()));
 const checkpointDigests=()=>Promise.all(peers.map(peer=>digest(peer.core.checkpointJson())));
 const reopen=async expected=>{
  await open();
  require(peers.every(peer=>peer.recovered),"Both writers must recover from IndexedDB");
  const actual=await checkpointDigests();
  require(actual.every((value,index)=>value===expected[index]),"Both reopened checkpoints must match the saved bytes");
  exactReopens+=actual.length;
 };
 const sync=async()=>{
  const [a,b]=peers.map(peer=>peer.core);
  const outboundA=a.updateFrame(),outboundB=b.updateFrame();
  await a.receiveFrame(outboundB);
  await b.receiveFrame(outboundA);
  require(a.documentJson()===b.documentJson(),"Editors must converge after exchanging frames");
 };
 const report=async(stage,wave=0)=>{
  require(errors.length===0,errors[0]??"Shared writer failed");
  await sample({
   stage,wave,completed,wasmLinearBytes:memory.buffer.byteLength,
   peers:peers.map(({core})=>({history:core.segmentedHistoryInfo(),capacity:core.documentHistoryCapacity()})),
  });
 };
 const edit=(core,block,content)=>{
  core.select(range(block,0));
  require(core.type(content),"Native writer must commit the edit");
 };
 try{
  await open();
  const original=peers[0].core.documentJson();
  edit(peers[0].core,"intro","retained ");
  await sync();
  const baseline=peers[0].core.documentJson();
  require(baseline!==original&&baseline.includes("retained SDK heading"),"The first generation must retain a distinct edit");
  await flush();
  await report("start");
  for(let wave=1;wave<=generations;wave++){
   const author=(wave-1)%peers.length,start=performance.now();
   const peer=peers[author].core;
   for(let round=0;round<roundsPerGeneration;round++){
    edit(peer,"deep-head","x");
    await sync();
    require(peers[1-author].core.documentJson().includes("xNested idea"),"The second writer must receive the edit");
    require(peer.undo(),"Author-local Undo must commit");
    await sync();
    require(peer.documentJson()===baseline,"Undo must restore the complete agreed document");
    completed++;
   }
   await flush();
   waveTimes.push(Math.round(performance.now()-start));
   await report("active",wave);

   const next="active-"+(wave+1);
   await Promise.all(peers.map(peer=>peer.sealGeneration(next)));
   seals+=peers.length;
   require(peers.every(({core})=>core.segmentedHistoryInfo().activeGeneration===next),"Both active generations must advance");
   await report("sealed",wave);
   const expected=await checkpointDigests();
   await close();
   await reopen(expected);
   await report("reopened",wave);

   const recovered=peers[author].core;
   require(recovered.redo(),"Author-local Redo must survive the seal and cold reopen");
   await sync();
   require(peers[1-author].core.documentJson().includes("xNested idea"),"Both restored editors must receive Redo");
   require(recovered.undo(),"The restored author must still be able to Undo");
   await sync();
   require(recovered.documentJson()===baseline,"Restored Undo must recover the complete agreed document");
  }

  // Keep this edit in the second writer's IndexedDB journal while it is
  // disconnected, then prove delivery and selective history after both reopen.
  edit(peers[1].core,"first-head","offline ");
  const offlineDocument=peers[1].core.documentJson();
  require(offlineDocument!==peers[0].core.documentJson(),"The offline writer must diverge before closing");
  await flush();
  await Promise.all(peers.map(peer=>peer.sealGeneration("offline-cut")));
  seals+=peers.length;
  await report("before-offline-reopen");
  const offlineCut=await checkpointDigests();
  await close();
  await report("closed");
  await reopen(offlineCut);
  const [alice,bob]=peers.map(peer=>peer.core);
  const pendingFrame=bob.updateFrame();
  require(await alice.receiveFrame(pendingFrame),"The recovered offline frame must be accepted");
  require(alice.documentJson()===offlineDocument,"The recovered offline edit must reach the other writer");
  const delivered=await digest(alice.checkpointJson());
  require(!await alice.receiveFrame(pendingFrame)&&await digest(alice.checkpointJson())===delivered,"A duplicate must leave the exact journal unchanged");
  require(alice.undo(),"The earliest author-local edit must remain undoable");
  await sync();
  require(alice.documentJson().includes("offline ")&&!alice.documentJson().includes("retained SDK heading"),"Undo must keep the other writer's edit");
  require(alice.redo(),"The earliest author-local edit must remain redoable");
  await sync();
  require(alice.documentJson()===offlineDocument,"Redo must recover the complete offline document");
  await flush();
  await report("offline-recovered");
  await close();
  await report("final-closed");
  return {passed:true,rounds:completed,seals,exactReopens,waveTimes,offlineEditPreserved:true};
 }finally{
  await Promise.all(peers.map(peer=>peer.discardAndClose()));
  profile.free();
 }
}
