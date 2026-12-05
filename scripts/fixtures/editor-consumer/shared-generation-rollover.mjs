import {createSharedProfile} from "@breditor/editor/collaboration";
import {SharedPersistentSession,SharedSegmentedPersistentSession,SharedIndependentHistoryPersistentSession,restoreSharedSegmentedEditor} from "@breditor/collaboration";
import {seed,range} from "./seed.mjs";
import {verifyOccupiedGenerationFile} from "./generation-file-occupancy.mjs";

const check=(ok,stage)=>{if(!ok)throw new Error(stage);};
async function verify(){
 const peer=await createSharedProfile();
 const document=seed(JSON.parse(peer.descriptor_json()));
 let alice,bob;
 let completed=0, segmented=false, legacy;
 const progress=[],started=performance.now();
 const mark=stage=>{
  const entry={stage,round:completed,elapsedMs:Math.round(performance.now()-started)};
  progress.push(entry);
  console.info("breditor-rollover "+JSON.stringify(entry));
 };
 let segmentedDatabase="native-rollover-";
 const options=writer=>({
  database:(segmented?segmentedDatabase:"original-before-rollover-")+writer,room:"room",writer,richLanguage:1,history:"explicit",
  rangeEditing:"original",selectionEditing:"original",searchHistory:null,reviewedHistory:null,
  readOnly:false,initialGenerations:{root:"root",active:"one"},
  create:()=>segmented?peer.restore("room",legacy[writer==="101"?0:1]):
   writer==="101"?peer.create(document,writer):peer.join_frame("room",writer,alice.core.updateFrame()),
  restore:s=>peer.restore("room",s),
  restoreSegmented:s=>restoreSharedSegmentedEditor(peer,"room",s),
 });
 const sync=async()=>{
  const outgoingA=alice.core.updateFrame(),outgoingB=bob.core.updateFrame();
  await alice.core.receiveFrame(outgoingB);
  await bob.core.receiveFrame(outgoingA);
  check(alice.core.documentJson()===bob.core.documentJson(),"Peered documents must converge");
 };
 const open=async()=>{
  const store=segmented?SharedSegmentedPersistentSession:SharedPersistentSession;
  alice=await store.open(options("101"));
  bob=await store.open(options("202"));
 };
 const close=async()=>{await Promise.all([alice.close(),bob.close()]);};
 const restore=(writer,recovery,overrides={})=>SharedSegmentedPersistentSession.restoreRecovery({
  ...options(writer),database:"restored-rollover-"+writer,recovery,writerRecovery:"host-reacquired",...overrides,
 });
 const matchesRecovery=(session,recovery)=>session.recovered&&JSON.stringify(session.exportRecovery())===JSON.stringify(recovery);
 const expectRestoreRefusal=async(writer,recovery,expected)=>{
  let replayed=false,error;
  try{
   const session=await restore(writer,recovery,{restoreSegmented:()=>{
    replayed=true;
    throw new Error("A refused restore must stop before native replay");
   }});
   await session.discardAndClose();
  }catch(caught){error=caught;}
  check(!replayed&&error?.code===expected,`Restore of writer ${writer} must stop with ${expected} before replay, got ${error?.code}`);
 };
 const reopenExactly=async()=>{
  await Promise.all([alice.flush(),bob.flush()]);
  const saved=[alice.core.checkpointJson(),bob.core.checkpointJson()];
  await close();
  await open();
  check(alice.recovered&&bob.recovered,"Both peers must reopen persisted storage");
  check(alice.core.checkpointJson()===saved[0]&&bob.core.checkpointJson()===saved[1],"Both reopen checkpoints must match byte-for-byte");
  return saved;
 };
 try{
  await open();
  mark("legacy-opened");
  const original=alice.core.documentJson();
  const edit=async()=>{
   alice.core.select(range("deep-head",0));
   check(alice.core.type("x"),"Native edit must commit");
   await sync();
   check(bob.core.documentJson().includes("xNested idea"),"Peer must receive edit");
  };
  const round=async()=>{
   await edit();
   check(alice.core.undo(),"Native Undo must commit");
   await sync();
   check(alice.core.documentJson()===original,"Native Undo must recover the complete original document");
   completed++;
   if(completed%10===0)mark("rounds");
  };
  while(completed<105)await round();
  mark("legacy-rounds-completed");
  await edit();
  const firstEdit=alice.core.documentJson();
  alice.core.select(range("first-head",0));
  check(alice.core.type("y"),"The second legacy edit must commit");
  const secondEdit=alice.core.documentJson();
  alice.core.select(range("deep-head",0));
  check(alice.core.type("w"),"The third legacy edit must commit");
  const thirdEdit=alice.core.documentJson();
  check(alice.core.undo()&&alice.core.documentJson()===secondEdit,"Undo must place the third edit on the legacy Redo stack");
  check(alice.core.undo()&&alice.core.documentJson()===firstEdit,"Undo must place the second edit ahead of the third Redo");
  bob.core.select(range("intro",0));
  check(bob.core.type("offline "),"Disconnected peer must durably author its edit");
  const offlineEdit=bob.core.documentJson();
  const offlineFrame=bob.core.updateFrame();
  await Promise.all([alice.flush(),bob.flush()]);
  legacy=[alice.core.checkpointJson(),bob.core.checkpointJson()];
  await close();
  segmented=true;
  await open();
  check(JSON.parse(alice.core.checkpointJson()).rootCheckpoint===legacy[0]&&
   JSON.parse(bob.core.checkpointJson()).rootCheckpoint===legacy[1],"Exact legacy journals must become immutable roots");
  await reopenExactly();
  mark("roots-cold-reopened");
  const frontier=()=>{
   const {undoItems,redoItems}=alice.core.segmentedHistoryInfo();
   return [undoItems,redoItems];
  };
  const preCutFrontier=frontier();
  check(preCutFrontier[0]>0&&preCutFrontier[1]===2,"The recovered legacy cut must have an Undo and both Redo items");
  for(const [index,next] of ["two","three"].entries()){
   // Populate each segment without touching the deeper Redo or delivering the offline edit.
   check(alice.core.redo()&&alice.core.documentJson()===secondEdit,"The pre-cut Redo must replay the second edit");
   check(alice.core.undo()&&alice.core.documentJson()===firstEdit,"Undo must restore the pre-cut Redo frontier");
   bob.core.select(range("second-head",0));
   check(bob.core.type("z")&&bob.core.undo()&&bob.core.documentJson()===offlineEdit,"The peer keeps its unsubmitted edit while filling its segment");
   await Promise.all([alice.sealGeneration(next),bob.sealGeneration(next)]);
   for(const {core} of [alice,bob]){
    const info=core.segmentedHistoryInfo();
    check(info.activeGeneration===next&&info.sealedGenerations===index+2,"Both owners must seal the actual active segment");
   }
   mark("sealed-"+next);
  }
  const sourceCut=await reopenExactly();
  check(frontier().every((count,index)=>count===preCutFrontier[index]),"Cold open after two seals must preserve the pre-cut frontier");
  check(alice.core.documentJson()===firstEdit&&bob.core.documentJson()===offlineEdit,"The peer must still be offline after the second seal");
  mark("sealed-cut-cold-reopened");
  const recovery=structuredClone([alice.exportRecovery(),bob.exportRecovery()]);
  check(recovery.every((backup,index)=>backup.checkpoint===sourceCut[index]),"Portable backups must carry both exact source cuts");
  await expectRestoreRefusal("101",recovery[0],"writer_in_use");
  await expectRestoreRefusal("202",recovery[1],"writer_in_use");
  await close();
  alice=await restore("101",recovery[0]);
  bob=await restore("202",recovery[1]);
  segmentedDatabase="restored-rollover-";
  check([alice,bob].every((session,index)=>matchesRecovery(session,recovery[index])),
   "Each fresh destination must restore the entire exact recovery record");
  check(frontier().every((count,index)=>count===preCutFrontier[index]),"Portable recovery must preserve the exact history frontier");
  check(alice.core.documentJson()===firstEdit&&bob.core.documentJson()===offlineEdit,"Portable recovery must preserve each offline document");
  mark("destinations-restored");
  check(await alice.core.receiveFrame(offlineFrame),"The exact pre-cut frame must deliver after two seals");
  check(alice.core.documentJson()===offlineEdit,"The pre-cut frame must restore the offline edit");
  const afterDelivery=alice.core.checkpointJson();
  check(!await alice.core.receiveFrame(offlineFrame)&&alice.core.checkpointJson()===afterDelivery,
   "Repeating the exact frame must leave the complete checkpoint unchanged");
  await sync();
  const withOffline=document=>document.replace('"SDK heading"','"offline SDK heading"');
  check(withOffline(original)!==original,"The seeded heading must be present");
  check(alice.core.redo(),"The pre-cut Redo must survive both sealed segments and a cold open");
  await sync();
  check(bob.core.documentJson()===withOffline(secondEdit),"Pre-cut Redo must restore the second edit without changing the offline edit");
  check(alice.core.redo(),"The untouched pre-cut Redo must survive both sealed segments and a cold open");
  await sync();
  check(bob.core.documentJson()===withOffline(thirdEdit),"The untouched Redo must restore the third edit alongside the offline edit");
  check(alice.core.undo(),"Undo must reverse the third edit");
  await sync();
  check(bob.core.documentJson()===withOffline(secondEdit),"Undo of the third edit must leave both other edits intact");
  check(alice.core.undo(),"Undo must reverse the second edit");
  await sync();
  check(bob.core.documentJson()===offlineEdit,"Undo of the second edit must leave the rest of the shared document intact");
  check(alice.core.undo(),"Pre-boundary Undo must survive the generation and reopen");
  await sync();
  check(alice.core.documentJson()===withOffline(original),"Pre-cut Undo must keep the other author's offline edit");
  check(bob.core.undo(),"The offline edit must retain author-local Undo across rollover");
  await sync();
  check(alice.core.documentJson()===original,"Both author-local Undos must restore the original document");
  check(alice.core.redo(),"Pre-boundary Redo must survive the generation and reopen");
  await sync();
  check(bob.core.documentJson().includes("xNested idea"),"Peer must receive cross-boundary Redo");
  check(alice.core.undo(),"Completing the cross-boundary round must preserve Undo");
  await sync();
  check(alice.core.documentJson()===original,"Cross-boundary Undo must recover the original document");
  completed++;
  mark("offline-frame-and-history-verified");
  while(completed<115)await round();
  const retained=await reopenExactly();
  await close();
  mark("restored-cut-cold-reopened");
  check(retained.every((checkpoint,index)=>checkpoint!==sourceCut[index]),"Both restored destinations must have newer contents");
  await expectRestoreRefusal("101",recovery[0],"segmented_destination_exists");
  await expectRestoreRefusal("202",recovery[1],"segmented_destination_exists");
  await open();
  check([alice,bob].every((session,index)=>session.recovered&&session.core.checkpointJson()===retained[index]),
   "Refusing overwrites must preserve each newer recovery destination byte-for-byte");
  await close();
  mark("newer-destinations-verified");
  segmentedDatabase="native-rollover-";
  await open();
  check([alice,bob].every((session,index)=>matchesRecovery(session,recovery[index])),
   "Recovering into new destinations must preserve the exact recovery records of both segmented sources");
  await close();
  segmented=false;
  await open();
  check(alice.recovered&&bob.recovered&&alice.core.checkpointJson()===legacy[0]&&bob.core.checkpointJson()===legacy[1],
   "The original databases must remain available for exact recovery");
  await close();
  mark("sources-cold-reopened");
  return {passed:true,rounds:completed,exactLegacyRoots:2,explicitSeals:4,exactPeerReopens:6,legacyDatabasesReopened:2,
   portableRecoveryRestores:2,heldWriterRefusals:2,occupiedDestinationRefusals:2,unchangedSegmentedSources:2,
   legacyBytes:legacy.map(value=>new TextEncoder().encode(value).length),
   offlineEditPreserved:true,preCutRedoItemsRestored:2,preBoundaryUndoAndRedoPreserved:true,
   archiveBytes:retained.map(value=>new TextEncoder().encode(value).length),progress};
 }finally{
  await Promise.all([alice?.discardAndClose(),bob?.discardAndClose()]);
  peer.free();
 }
}
function generationDatabase(name,version){
 return new Promise((resolve,reject)=>{
  const request=indexedDB.open(name,version);
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error);
  request.onblocked=()=>reject(Error("Generation database upgrade was blocked"));
 });
}
async function generationRows(db,stores=["generation_heads","generation_files"]){
 return new Promise((resolve,reject)=>{
  const transaction=db.transaction(stores,"readonly");
  const rows=stores.map(name=>{
   const store=transaction.objectStore(name);
   return [store.getAllKeys(),store.getAll()];
  });
  transaction.oncomplete=()=>resolve(rows.map(store=>store.map(request=>request.result)));
  transaction.onabort=()=>reject(transaction.error);
 });
}
async function verifyIndependentHeadAdmission(){
 const profile=await createSharedProfile(),document=seed(JSON.parse(profile.descriptor_json()));
 const key=["room","101"],database=`independent-head-admission-${crypto.randomUUID()}`,actor="independent-head-comments";
 const Session=SharedIndependentHistoryPersistentSession;
 let owner,db,raceDb,creates=0,replays=0;
 const options={database,room:key[0],writer:key[1],richLanguage:1,history:"explicit",rangeEditing:"original",selectionEditing:"original",searchHistory:null,reviewedHistory:null,
  readOnly:false,review:{actor,principal:"alice",access:"comment"},
  documentHistory:{kind:"segmented-v1",initialGenerations:{root:"root",active:"one"},restoreSegmented:checkpoint=>{replays++;return restoreSharedSegmentedEditor(profile,key[0],checkpoint);}},
  reviewHistory:{kind:"segmented-v1",initialGenerations:{root:"root",active:"one"}},
  create:()=>{creates++;return profile.create(document,key[1]);},
 };
 const stores=["history_heads","history_files"];
 const rows=database=>generationRows(database,stores);
 const ownsBoth=async()=>{
  const {held}=await navigator.locks.query(),names=new Set(held.map(lock=>lock.name));
  return [`breditor:shared-writer:${JSON.stringify(key)}`,`breditor:review-writer:${JSON.stringify([key[0],actor])}`].filter(name=>names.has(name)).length;
 };
 const put=(database,value)=>new Promise((resolve,reject)=>{
  const tx=database.transaction("history_heads","readwrite");tx.objectStore("history_heads").put(value,key);
  tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error);
 });
 const refuses=async operation=>{try{const opened=await operation();await opened.discardAndClose();return null;}catch(error){return error.code??error.name;}};
 try{
  owner=await Session.open(options);
  check(!owner.recovered&&creates===1&&await ownsBoth()===2,"A genuinely absent key must create a native owner holding both real leases");
  owner.core.select(range("intro",0));
  check(owner.core.type("Independent retained "),"An exact independent document must commit");
  const anchorJson=owner.core.captureReviewAnchor({kind:"document"});
  check(owner.core.dispatchReview({kind:"create_thread",data:{anchorJson,body:"Independent retained comment"}}).kind==="committed","The independent review must commit");
  await owner.sealDocumentGeneration("two");
  const exact=owner.exportRecovery();await owner.close();owner=undefined;
  db=await generationDatabase(database,1);
  const original=await rows(db),[[, [head]]]=original;
  await put(db,undefined);
  const occupied=await rows(db),[[keys,values]]=occupied;
  check(JSON.stringify(keys)===JSON.stringify([key])&&values.length===1&&values[0]===undefined,"The key must contain an actual structured-cloned undefined value");
  const outcomes=[];
  for(const attempt of [()=>Session.open(options),()=>Session.restoreRecovery(options,exact,"host-reacquired")]){
   outcomes.push(await refuses(attempt));
   check(await ownsBoth()===0,"Malformed-head refusal must release both writer leases");
   check(JSON.stringify(await rows(db))===JSON.stringify(occupied),"Malformed-head refusal must preserve exact head and both lanes' files");
  }
  check(outcomes.every(code=>code==="independent_history_storage")&&creates===1&&replays===0,
   `Occupied malformed heads must refuse before native creation or replay, got ${outcomes.join("/")} and ${creates-1}/${replays} factory calls`);
  await put(db,head);
  check(JSON.stringify(await rows(db))===JSON.stringify(original),"The exact original cut must remain recoverable");
  owner=await Session.open(options);
  check(owner.recovered&&JSON.stringify(owner.exportRecovery())===JSON.stringify(exact),"A cold reopen must preserve both independent histories byte-for-byte");
  check(owner.core.undo()&&owner.core.undoReview().kind==="committed","Both recovered lanes must remain reversible");
  await owner.close();owner=undefined;

  const raceDatabase=database+"-race";
  const add=IDBObjectStore.prototype.add;
  let race,fileWriteAttempts=0;
  try{
   IDBObjectStore.prototype.add=function(...args){
    if(this.name==="history_files"&&this.transaction.db.name===raceDatabase)fileWriteAttempts++;
    return add.apply(this,args);
   };
   race=await refuses(()=>Session.open({...options,database:raceDatabase,create:async()=>{
    raceDb=await generationDatabase(raceDatabase,1);
    await put(raceDb,undefined);
    return options.create();
   }}));
  }finally{IDBObjectStore.prototype.add=add;}
  check(raceDb&&race==="independent_history_storage","The insert-only path must refuse an occupied head created after the empty read");
  const [[raceKeys,raceValues],[files]]=await rows(raceDb);
  check(JSON.stringify(raceKeys)===JSON.stringify([key])&&raceValues.length===1&&raceValues[0]===undefined&&files.length===0&&fileWriteAttempts===0,
   "The concurrent malformed row must survive and refuse before issuing any immutable file writes");
  check(await ownsBoth()===0,"The competing insert refusal must release both leases");
  return {passed:true,malformedHeadRefusals:2,insertOnlyRaceRefusal:true,exactRecoveredLanes:2};
 }finally{db?.close();raceDb?.close();await owner?.discardAndClose();profile.free();}
}
async function verifyIndependentUpgrade(rejectDigest){
 const profile=await createSharedProfile(),document=seed(JSON.parse(profile.descriptor_json()));
 const database=`independent-history-upgrade-${crypto.randomUUID()}`,writer="101",actor="upgrade-comments",errors=[];
 const options={database,room:"room",writer,richLanguage:1,history:"explicit",rangeEditing:"original",selectionEditing:"original",searchHistory:null,reviewedHistory:null,
  readOnly:false,review:{actor,principal:"alice",access:"comment"},create:()=>profile.create(document,writer),
  documentHistory:{kind:"segmented-v1",initialGenerations:{root:"root",active:"one"},restoreSegmented:checkpoint=>restoreSharedSegmentedEditor(profile,"room",checkpoint)},
  reviewHistory:{kind:"segmented-v1",initialGenerations:{root:"root",active:"one"}},onError:error=>errors.push(error?.code??error?.name),
 };
 const stores=["history_heads","history_files"],digest=SubtleCrypto.prototype.digest,transaction=IDBDatabase.prototype.transaction;
 const ownsBoth=async()=>{
  const {held}=await navigator.locks.query(),names=new Set(held.map(lock=>lock.name));
  return [`breditor:shared-writer:${JSON.stringify(["room",writer])}`,`breditor:review-writer:${JSON.stringify(["room",actor])}`].filter(name=>names.has(name)).length;
 };
 const settle=operation=>Promise.resolve().then(operation).then(()=>null,error=>error?.code??error?.name);
 let session,restored,db,started,release,reject,obsolete=0,obsoleteAttempts=false;
 const reached=new Promise(resolve=>{started=resolve;}),held=new Promise((resolve,fail)=>{release=resolve;reject=fail;});
 try{
  session=await SharedIndependentHistoryPersistentSession.open(options);
  session.core.select(range("intro",0));
  check(session.core.type("Durable independent "),"An initial independent edit must commit");
  await session.sealDocumentGeneration("two");
  const saved=session.state();
  db=await generationDatabase(database,1);
  const before=JSON.stringify(await generationRows(db,stores));db.close();db=undefined;
  IDBDatabase.prototype.transaction=function(...args){
   if(obsoleteAttempts&&this.name===database&&this.version===1&&args[1]==="readwrite")obsolete++;
   return transaction.apply(this,args);
  };
  SubtleCrypto.prototype.digest=function(...args){
   SubtleCrypto.prototype.digest=digest;
   started();
   return held.then(()=>digest.apply(this,args));
  };
  check(session.core.type("Offline independent "),"The held checkpoint needs a distinct local document edit");
  const edited=session.core.documentJson();
  check(session.core.undo(),"The local document edit must be on the redo frontier");
  const anchorJson=session.core.captureReviewAnchor({kind:"document"});
  check(session.core.dispatchReview({kind:"create_thread",data:{anchorJson,body:"Offline independent comment"}}).kind==="committed","The held history needs a distinct local comment");
  check(session.core.undoReview().kind==="committed","The local review edit must be on the redo frontier");
  await reached;
  const unsaved=session.exportRecovery(),pending=settle(()=>session.flush());
  db=await generationDatabase(database,2);obsoleteAttempts=true;
  const versionchange="independent_history_versionchange";
  check(db.version===2&&await ownsBoth()===2,"A real upgraded database must keep both writer leases on the retired native owner");
  check(await settle(()=>session.core.type("Obsolete edit"))==="retired","The native owner must become read-only on upgrade");
  const retired=session.state();
  check(retired.status==="failed"&&retired.documentRevision===saved.documentRevision&&retired.reviewRevision===saved.reviewRevision,"The failure must still identify the last saved revisions");
  if(rejectDigest)reject(Error("Late digest failure"));else release();
  check(await pending===versionchange,"The running save must report the original version-change failure");
  check(await settle(()=>session.retry())===versionchange,"Retry must refuse the retired database");
  check(obsolete===0&&JSON.stringify(errors)===JSON.stringify([versionchange]),`The retired writer attempted ${obsolete} writes or published a late failure`);
  check(JSON.stringify(session.state())===JSON.stringify(retired),"Late settlement must preserve the terminal diagnostic and saved revisions");
  check(JSON.stringify(await generationRows(db,stores))===before,"The old durable head and files must remain byte-exact");
  check(JSON.stringify(session.exportRecovery())===JSON.stringify(unsaved),"The retired owner must retain both exact unsaved histories");
  const recovery={...options,database:database+"-restored"};
  check(await settle(()=>SharedIndependentHistoryPersistentSession.restoreRecovery(recovery,unsaved,"host-reacquired"))==="writer_in_use","The live lease must fence native recovery");
  await session.discardAndClose();
  check(await ownsBoth()===0,"Discard after settlement must release both leases");
  restored=await SharedIndependentHistoryPersistentSession.restoreRecovery(recovery,unsaved,"host-reacquired");
  check(JSON.stringify(restored.exportRecovery())===JSON.stringify(unsaved),"Insert-only restore must retain both exact native histories");
  await restored.close();
  restored=await SharedIndependentHistoryPersistentSession.open(recovery);
  check(restored.recovered&&JSON.stringify(restored.exportRecovery())===JSON.stringify(unsaved),"Cold reopen must retain both exact restored histories");
  check(restored.core.redo()&&restored.core.documentJson()===edited,"The exact unsaved document redo must survive recovery");
  check(restored.core.redoReview().kind==="committed"&&JSON.stringify(restored.core.reviewSnapshot()).includes("Offline independent comment"),"The exact unsaved review redo must survive recovery");
  await restored.close();
  return {passed:true,rejectDigest,obsoleteWrites:obsolete,exactRecoveredLanes:2};
 }finally{
  SubtleCrypto.prototype.digest=digest;IDBDatabase.prototype.transaction=transaction;
  release();db?.close();await Promise.all([session?.discardAndClose(),restored?.discardAndClose()]);profile.free();
 }
}
async function verifyHeadAdmission(){
 const profile=await createSharedProfile(),document=seed(JSON.parse(profile.descriptor_json()));
 const database=`generation-head-admission-${crypto.randomUUID()}`,key=["room","101"],predecessor=[...key,"continued-from"];
 let session,db,racingDb,creates=0,replays=0;
 const options={database,room:key[0],writer:key[1],richLanguage:1,history:"explicit",rangeEditing:"original",selectionEditing:"original",searchHistory:null,reviewedHistory:null,
  readOnly:false,initialGenerations:{root:"root",active:"one"},
  create:()=>{creates++;return profile.create(document,key[1]);},
  restoreSegmented:input=>{replays++;return restoreSharedSegmentedEditor(profile,key[0],input);},
 };
 const replayProfile={restore_segmented(...args){replays++;return profile.restore_segmented(...args);},
  restore_continued_history(...args){replays++;return profile.restore_continued_history(...args);}};
 const continuedOptions={...options,profile:replayProfile};
 const heads=(database,mutate)=>new Promise((resolve,reject)=>{
  const tx=database.transaction("generation_heads","readwrite");mutate(tx.objectStore("generation_heads"));
  tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error);
 });
 const refuses=async operation=>{let error;try{const opened=await operation();await opened.discardAndClose();}catch(caught){error=caught;}return error?.code;};
 const sameRows=async before=>check(JSON.stringify(await generationRows(db))===JSON.stringify(before),"A refused open must preserve all head and file bytes");
 const assertMalformed=async (operations,locator)=>{
  const rows=await generationRows(db),[[keys,values]]=rows;
  const slot=keys.findIndex(value=>JSON.stringify(value)===JSON.stringify(locator));
  check(slot!==-1&&values[slot]===undefined,"The selected malformed key must be occupied by a stored undefined value");
  const before=[creates,replays],codes=[];
  for(const operation of operations)codes.push(await refuses(operation));
  await sameRows(rows);
  check(codes.every(code=>code==="segmented_storage")&&creates===before[0]&&replays===before[1],
   `Malformed generation keys must refuse before creation or replay (${codes.join(",")}, ${creates-before[0]} creates, ${replays-before[1]} replays)`);
 };
 try{
  session=await SharedSegmentedPersistentSession.open(options);
  check(!session.recovered&&creates===1,"Genuine absence must invoke exactly one fresh factory");
  session.core.select(range("intro",0));
  check(session.core.type("Durable head "),"The fresh owner must write a new exact history");
  await session.sealGeneration("two");
  const expected=session.exportRecovery();await session.close();session=undefined;
  db=await generationDatabase(database,1);
  const original=await generationRows(db),[[, [head]]]=original;
  await heads(db,store=>store.put(undefined,key));
  await assertMalformed([
   ()=>SharedSegmentedPersistentSession.open(options),
   ()=>SharedSegmentedPersistentSession.restoreRecovery({...options,recovery:expected,writerRecovery:"host-reacquired"}),
  ],key);
  await heads(db,store=>{store.put(head,key);store.add(undefined,predecessor);});
  const migration={...continuedOptions,expected,nextGeneration:"three"};
  await assertMalformed([()=>SharedSegmentedPersistentSession.continueHistory(migration)],predecessor);
  await heads(db,store=>store.delete(predecessor));
  await sameRows(original);
  session=await SharedSegmentedPersistentSession.continueHistory(migration);
  const continued=session.exportContinuedRecovery();
  await session.close();session=undefined;
  const retained=await generationRows(db),[[, [current,prior]]]=retained;
  for(const [locator,value] of [[key,current],[predecessor,prior]]){
   await heads(db,store=>store.put(undefined,locator));
   await assertMalformed([()=>SharedSegmentedPersistentSession.openContinued(continuedOptions)],locator);
   await heads(db,store=>store.put(value,locator));
  }
  await sameRows(retained);
  session=await SharedSegmentedPersistentSession.openContinued(continuedOptions);
  check(JSON.stringify(session.exportContinuedRecovery())===JSON.stringify(continued),"The original continued cut must reopen exactly after refused attempts");
  await session.close();session=undefined;

  const racingName=database+"-race";
  let installedCompetingHead=false;
  const race=await refuses(()=>SharedSegmentedPersistentSession.open({...options,database:racingName,create:async()=>{
   // The first read saw genuine absence, then an unrelated IndexedDB writer won the key.
   racingDb=await generationDatabase(racingName,1);
   await heads(racingDb,store=>store.add(undefined,key));
   installedCompetingHead=true;
   return options.create();
  }}));
  check(installedCompetingHead&&race==="segmented_storage","The insert-only write must refuse a competing malformed head");
  const [[racingKeys,racingValues],[files]]=await generationRows(racingDb);
  check(JSON.stringify(racingKeys)===JSON.stringify([key])&&racingValues.length===1&&racingValues[0]===undefined&&files.length===0,
   "The refused first commit must preserve the competing head without leaving immutable files");
  return {passed:true,malformedHeadRefusals:5,insertOnlyRaceRefusal:true,exactReopen:true};
 }finally{db?.close();racingDb?.close();await session?.discardAndClose();profile.free();}
}
async function verifyRetirement(scenario){
 const upgrade=scenario==="upgrade",hashRejected=scenario==="discard-reject";
 const profile=await createSharedProfile();
 const document=seed(JSON.parse(profile.descriptor_json()));
 const database=`generation-retirement-${crypto.randomUUID()}`,writer="101",actor="retired-review",errors=[];
 const options={database,room:"room",writer,richLanguage:1,history:"explicit",rangeEditing:"original",
  selectionEditing:"original",searchHistory:null,reviewedHistory:null,readOnly:false,
  initialGenerations:{root:"root",active:"one"},review:{actor,principal:"alice",access:"comment"},
  create:()=>profile.create(document,writer),restoreSegmented:input=>restoreSharedSegmentedEditor(profile,"room",input),
  onError:error=>errors.push(error?.code??error?.name),
 };
 const ownsBoth=async()=>{
  const {held}=await navigator.locks.query(),names=new Set(held.map(lock=>lock.name));
  return [`breditor:shared-writer:${JSON.stringify(["room",writer])}`,
   `breditor:review-writer:${JSON.stringify(["room",actor])}`].filter(name=>names.has(name)).length;
 };
 const settle=operation=>Promise.resolve().then(operation).then(()=>null,error=>error?.code??error?.name);
 const digest=SubtleCrypto.prototype.digest,transaction=IDBDatabase.prototype.transaction;
 let release,rejectHash,started,session,restored,db;
 const reached=new Promise(resolve=>{started=resolve;}),held=new Promise((resolve,reject)=>{release=resolve;rejectHash=reject;});
 let obsoleteAttempts=0,retired=false;
 try{
  session=await SharedSegmentedPersistentSession.open(options);
  session.core.select(range("deep-head",0));
  check(session.core.type("Durable "),"The seed edit must commit");
  await session.sealGeneration("two");
  check(session.core.type("Retained "),"The next segment must contain a durable edit");
  await session.flush();
  db=await generationDatabase(database,1);
  const before=JSON.stringify(await generationRows(db));db.close();db=undefined;
  IDBDatabase.prototype.transaction=function(...args){
   if(retired&&this.name===database&&this.version===1&&args[1]==="readwrite")obsoleteAttempts++;
   return transaction.apply(this,args);
  };
  SubtleCrypto.prototype.digest=function(...args){
   SubtleCrypto.prototype.digest=digest;
   started();
   return held.then(()=>digest.apply(this,args));
  };
  // Only a newly sealed immutable file needs hashing on this live writer.
  const sealing=settle(()=>session.sealGeneration("three"));
  await reached;
  check(session.core.type("Offline "),"The newer edit must commit in memory");
  const edited=session.core.documentJson();
  check(session.core.undo(),"The uncommitted Redo must be retained");
  const anchorJson=session.core.captureReviewAnchor({kind:"document"});
  check(session.core.dispatchReview({kind:"create_thread",data:{anchorJson,body:"Unsaved discussion"}}).kind==="committed",
   "The concurrent discussion must remain pending");
  const unsaved=structuredClone(session.exportRecovery());
  const pending=upgrade?settle(()=>session.flush()):session.discardAndClose();
  if(upgrade)db=await generationDatabase(database,2);
  retired=true;
  const retiredAttempt=await settle(()=>session.core.type("Forbidden"));
  check(retiredAttempt===(upgrade?"retired":"disposed"),`The retired owner must refuse mutations, received ${retiredAttempt}`);
  check(await ownsBoth()===2,"Both actual leases must be held while hashing is pending");
  if(hashRejected)rejectHash(new DOMException("Controlled digest rejection","OperationError"));
  else release();
  if(upgrade){
   check(await pending==="segmented_versionchange","Late hashing must preserve the database upgrade diagnostic");
   check(await sealing==="segmented_versionchange","The interrupted seal must also report the upgrade");
   check(await settle(()=>session.retry())==="segmented_versionchange","Retry must retain the version-change code");
   check(JSON.stringify(session.exportRecovery())===JSON.stringify(unsaved),"Both complete unsaved histories must remain readable");
   check(await ownsBoth()===2,"Retired history must keep both leases until discard");
   await session.discardAndClose();
  }else{
   await pending;
   await sealing;
   check(session.state().status==="closed"&&session.state().error===null,"Discard must keep the terminal state free of late save errors");
   db=await generationDatabase(database,1);
  }
  check(obsoleteAttempts===0,`A retired save attempted ${obsoleteAttempts} obsolete writes`);
  check(JSON.stringify(await generationRows(db))===before,"Retirement must preserve every durable head and file byte");
  check(await ownsBoth()===0,"Discard must release both actual leases");
  check(JSON.stringify(errors)===JSON.stringify(upgrade?["segmented_versionchange"]:[]),
   `Unexpected save diagnostics ${JSON.stringify(errors)}`);
  if(upgrade){
   restored=await SharedSegmentedPersistentSession.restoreRecovery({
    ...options,database:database+"-restored",writerRecovery:"host-reacquired",recovery:unsaved,
   });
   check(restored.recovered&&JSON.stringify(restored.exportRecovery())===JSON.stringify(unsaved),"Restore must replay both unsaved histories byte-for-byte");
   check(restored.core.redo()&&restored.core.documentJson()===edited,"The uncommitted edit must Redo exactly after restore");
   await restored.close();
  }
  return {passed:true,upgrade,hashRejected,obsoleteAttempts,unchangedRows:true,exactReadAndRestore:upgrade};
 }finally{
  SubtleCrypto.prototype.digest=digest;IDBDatabase.prototype.transaction=transaction;
  release();db?.close();
  await Promise.all([session?.discardAndClose(),restored?.discardAndClose()]);
  profile.free();
 }
}
const query=new URLSearchParams(location.search),scenario=query.get("retirement");
const memorySoak=async()=>{
 const {verifySharedGenerationMemory}=await import("./shared-generation-memory.mjs");
 return verifySharedGenerationMemory(window.sampleSharedGenerationMemory);
};
const result=await (query.has("memorySoak")?memorySoak():query.has("occupiedFile")?verifyOccupiedGenerationFile(query.get("occupiedFile")==="independent"):
 query.has("independentHead")?verifyIndependentHeadAdmission():query.has("independentUpgrade")?verifyIndependentUpgrade(query.get("independentUpgrade")==="rejected"):
 query.has("headAdmission")?verifyHeadAdmission():scenario===null?verify():verifyRetirement(scenario))
 .catch(error=>({passed:false,reason:String(error).slice(0,250)}));
document.querySelector("#result").textContent=JSON.stringify(result);
