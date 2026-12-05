/** Replay ordinary shared journals using pinned original hosted archives. */
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdirSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";

const olderArchive={runId:"46675965853",artifactId:"15510759870",commit:"e795739211f2f053043b81230e460ec5fe86f8c5",
 zipSha256:"283a58f074ed08c1cc0b2c13f2999f8b08df9203cf84b07a89c6c57a8c62676f",
 wasmSha256:"7b4991a6e0079b47d23ca9097608dddc6277ff36999db70692876b3a627423c3"};
const currentArchives=[
 {runId:"47455043427",artifactId:"15906807072",commit:"f715175d97f20d5fa1048f8303c7199215038d81",
  zipSha256:"6302563ff0192e6ff985f68ee86bbe9fd6c34348e335d0e03195904a70ee0f9b",
  wasmSha256:"aee9a068fe332d65344af97f40461902619261cd5d205e9841fdb043f6920ead"},
 {runId:"47551160828",artifactId:"15948256184",commit:"9439d3400240f4e58af8adcd481a3f0e3d089d9a",
  zipSha256:"1c50d9feb07549e3600156bca04f8582d25e23b00330d5a283aacd04fdd9a7f5",
  wasmSha256:"aee9a068fe332d65344af97f40461902619261cd5d205e9841fdb043f6920ead"},
];
const packages=["browser","experimental-rich-content","collaboration","editor"];
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const tools={timeout:15000,maxBuffer:32*1024*1024};
const fixtureRoot="../crates/breditor-collaboration/tests/fixtures/";
function fixture(name,expected){
 const directory=new URL(fixtureRoot+name+"/",import.meta.url);
 const raw=readFileSync(new URL("journal.json",directory),"utf8");
 assert.equal(sha(raw),expected);
 const configuration=readFileSync(new URL("profile.json",directory));
 return {raw,configuration:JSON.parse(configuration),configurationSha256:sha(configuration),sha256:expected};
}
function unzip(path,entry){return execFileSync("unzip",["-p",path,entry],tools);}

async function install(path,pin,root){
 const entries=execFileSync("unzip",["-Z","-1",path],{...tools,encoding:"utf8"}).trim().split("\n");
 const manifests=entries.filter(entry=>/^run-[^/]+\/result\.json$/u.test(entry));
 assert.equal(manifests.length,1);
 const [manifestPath]=manifests;
 const raw=unzip(path,manifestPath);
 const manifest=JSON.parse(raw);
 assert.equal(manifest.source.commit,pin.commit);
 assert.equal(manifest.source.dirty,false);
 assert.equal(manifest.profile,"editor-browser-matrix");
 assert.equal(manifest.status,"passed");
 assert.equal(String(manifest.hostedRun.runId),pin.runId);
 assert.equal(String(manifest.hostedRun.runAttempt),"1");
 const stage=manifest.stages.find(stage=>stage.id==="installed-editor-browser-matrix");
 assert.equal(stage.status,"passed");
 const packageDigests={};
 for(const name of packages){
  const filename=`breditor-${name}.tgz`;
  const entry=stage.artifacts.find(artifact=>artifact.path===`target/installed-editor-archives/${filename}`);
  assert.ok(entry,`Missing archived ${filename}`);
  const bytes=unzip(path,`${manifestPath.split("/")[0]}/${entry.retainedPath}`);
  assert.equal(bytes.length,entry.bytes);
  assert.equal(sha(bytes),entry.sha256,`Hosted ${filename} changed`);
  packageDigests[filename]=entry.sha256;
  const destination=join(root,"node_modules","@breditor",name);
  mkdirSync(destination,{recursive:true});
  execFileSync("tar",["-xzf","-","-C",destination,"--strip-components=1"],{...tools,input:bytes});
 }
 const shared=join(root,"node_modules","@breditor","collaboration");
 const {exports}=JSON.parse(readFileSync(join(shared,"package.json")));
 const wasmBinary=readFileSync(resolve(shared,exports["./wasm-binary"]));
 assert.equal(sha(wasmBinary),pin.wasmSha256);
 const wasm=await import(pathToFileURL(resolve(shared,exports["./wasm"].import)));
 wasm.initSync({module:wasmBinary});
 const sdk=await import(pathToFileURL(resolve(shared,exports["."].import)));
 return {sdk,wasm,evidence:{...pin,source:manifest.source,manifestSha256:sha(raw),packageDigests}};
}

function block(owner,id){
 const block=JSON.parse(owner.documentJson()).root.children.find(node=>node.properties["breditor/block-id"]===id);
 assert.ok(block,`Expected paragraph ${id}`);
 return block;
}
function blockText(owner,id){return block(owner,id).children.map(run=>run.text).join("");}

function bindVisibleDocument(document,{schema,schemaFingerprint},room){
 const visible=JSON.parse(document);
 visible.schema=schema;
 visible.schemaFingerprint=schemaFingerprint;
 visible.root.properties["breditor/document-id"]=room;
 return visible;
}

function profileReseed({older,current,olderV3,currentV4,oldWriter,wrap,step,reopens}){
 const source={document:oldWriter.documentJson(),journal:oldWriter.checkpointJson(),view:oldWriter.view()};
 assert.ok(source.view.undoDepth>0&&source.view.redoDepth>0,"The legacy checkpoint must retain both history branches");
 const descriptorV3=JSON.parse(olderV3.descriptor_json());
 const descriptorV4=JSON.parse(currentV4.descriptor_json());
 assert.deepEqual([descriptorV3.modelVersion,descriptorV3.journalVersion,descriptorV4.modelVersion,descriptorV4.journalVersion],[13,14,14,15]);
 assert.notEqual(descriptorV3.schemaFingerprint,descriptorV4.schemaFingerprint);
 const seed=(build,profile,document,writer)=>wrap(build,profile.create(JSON.stringify(document),writer));
 const exactSeed=(build,profile,expected,room,writer,version)=>{
  const owner=seed(build,profile,expected,writer),journal=owner.checkpointJson();
  assert.deepEqual(JSON.parse(owner.documentJson()),expected,"The destination changed visible content or layout");
  const record=JSON.parse(journal);
  assert.deepEqual([record.document,record.writer,record.version,record.entries],[room,writer,version,[]]);
  assert.deepEqual([owner.view().undoDepth,owner.view().redoDepth],[0,0]);
  reopens(build,profile,room,journal);
  return {owner,evidence:{room,writer,journalVersion:version,documentSha256:sha(owner.documentJson()),journalSha256:sha(journal)}};
 };
 const schemaRefusal="contract violation: rich replica schema admission";
 const v4Room="compatibility-reseed-v4",v4Writer="303";
 const wrongBinding=bindVisibleDocument(source.document,descriptorV3,v4Room);
 assert.throws(()=>seed(current,currentV4,wrongBinding,v4Writer),error=>String(error)===schemaRefusal);
 const compatibleV4=bindVisibleDocument(source.document,descriptorV4,v4Room);
 const {owner:v4,evidence:forward}=exactSeed(current,currentV4,compatibleV4,v4Room,v4Writer,15);

 const v3Room="compatibility-reseed-v3",v3Writer="404";
 const compatibleV3=bindVisibleDocument(v4.documentJson(),descriptorV3,v3Room);
 assert.deepEqual(compatibleV3,bindVisibleDocument(source.document,descriptorV3,v3Room));
 const compatibleBeforeEdit=v4.documentJson();
 step(v4,editor=>editor.insertPageBreak("compatibility-reseed-break",null));
 const pageBreak=block(v4,"compatibility-reseed-break");
 assert.equal(pageBreak.type,"breditor/page-break");
 const withBreak=v4.documentJson(),withBreakJournal=v4.checkpointJson();
 reopens(current,currentV4,v4Room,withBreakJournal);
 const incompatibleV3=bindVisibleDocument(withBreak,descriptorV3,v3Room);
 assert.throws(()=>seed(older,olderV3,incompatibleV3,v3Writer),error=>String(error)===schemaRefusal);
 assert.equal(v4.documentJson(),withBreak);
 assert.equal(v4.checkpointJson(),withBreakJournal);
 assert.equal(oldWriter.documentJson(),source.document);
 assert.equal(oldWriter.checkpointJson(),source.journal);
 assert.deepEqual(oldWriter.view(),source.view);
 reopens(older,olderV3,JSON.parse(source.journal).document,source.journal);
 // Retry the same destination with supported visible content after the refusal.
 const {evidence:reverse}=exactSeed(older,olderV3,compatibleV3,v3Room,v3Writer,14);
 step(v4,editor=>editor.undo());
 assert.equal(v4.documentJson(),compatibleBeforeEdit);
 assert.deepEqual([v4.view().undoDepth,v4.view().redoDepth],[0,1]);
 step(v4,editor=>editor.redo());
 assert.equal(v4.documentJson(),withBreak);
 assert.deepEqual([v4.view().undoDepth,v4.view().redoDepth],[1,0]);
 const redoneJournal=v4.checkpointJson();
 reopens(current,currentV4,v4Room,redoneJournal);
 return {sourceJournalSha256:sha(source.journal),sourceUndoDepth:source.view.undoDepth,sourceRedoDepth:source.view.redoDepth,
  forward,reverse,wrongProfileRefusal:schemaRefusal,pageBreakRefusal:schemaRefusal,
  currentPageBreakJournalSha256:sha(withBreakJournal),currentRedoneJournalSha256:sha(redoneJournal),
  originalJournalPreserved:true,retrySameDestination:true,exactCurrentUndoRedo:true};
}

async function offlineHandoff({from,to,room,checkpoint,wrap,restore,reopens,insert,step,sync}){
 const pendingPrefix="writer draft ",temporary="temporary ",peerPrefix="peer draft ";
 const writer=new from.build.sdk.SharedRichEditor(from.profile.restore(room,checkpoint));
 let saved;
 try{
  assert.equal(writer.checkpointJson(),checkpoint);
  const baseDocument=writer.documentJson();
  const peer=wrap(from.build,from.profile.join_frame(room,"303",writer.updateFrame()));
  const peerLayout=block(peer,"peer").properties;
  insert(writer,"summary",0,pendingPrefix);
  insert(writer,"summary",0,temporary);
  const redoneDocument=writer.documentJson();
  step(writer,editor=>editor.undo());
  const {undoDepth,redoDepth}=writer.view();
  saved={peer,peerLayout,redoneDocument,pending:writer.checkpointJson(),
   pendingDocument:writer.documentJson(),pendingHistory:[undoDepth,redoDepth]};
  assert.ok(undoDepth>0&&redoDepth>0,"The handoff must retain both history branches");
  assert.equal(blockText(writer,"summary"),pendingPrefix+"north!");
  // The peer has received no frame containing the draft.
  assert.equal(peer.documentJson(),baseDocument);
  insert(peer,"peer",0,peerPrefix);
  assert.equal(blockText(peer,"summary"),"north!");
  assert.equal(blockText(writer,"peer"),"visible");
 }finally{writer.dispose();}

 const {peer,peerLayout,redoneDocument,pending,pendingDocument,pendingHistory}=saved;
 const resumed=restore(to.build,to.profile,room,pending);
 assert.equal(resumed.checkpointJson(),pending);
 assert.equal(resumed.documentJson(),pendingDocument);
 assert.deepEqual([resumed.view().undoDepth,resumed.view().redoDepth],pendingHistory);
 const original=JSON.parse(checkpoint),journal=JSON.parse(pending);
 assert.deepEqual([journal.document,journal.writer,journal.version],[room,original.writer,14]);
 step(resumed,editor=>editor.redo());
 assert.equal(resumed.documentJson(),redoneDocument);
 step(resumed,editor=>editor.undo());
 assert.equal(resumed.documentJson(),pendingDocument);
 assert.deepEqual([resumed.view().undoDepth,resumed.view().redoDepth],pendingHistory);
 await sync(resumed,peer);
 assert.equal(blockText(peer,"summary"),pendingPrefix+"north!");
 assert.equal(blockText(resumed,"peer"),peerPrefix+"visible");
 assert.deepEqual(block(resumed,"peer").properties,peerLayout);
 const joined=resumed.documentJson();
 step(resumed,editor=>editor.undo());
 await sync(resumed,peer);
 assert.equal(blockText(peer,"summary"),"north!");
 assert.equal(blockText(peer,"peer"),peerPrefix+"visible");
 assert.deepEqual(block(peer,"peer").properties,peerLayout);
 step(resumed,editor=>editor.redo());
 await sync(resumed,peer);
 assert.equal(peer.documentJson(),joined);
 await sync(resumed,peer);
 assert.equal(resumed.documentJson(),joined,"Replaying the last frames must keep the same projection");
 const resumedJournal=resumed.checkpointJson(),peerJournal=peer.checkpointJson();
 reopens(to.build,to.profile,room,resumedJournal);
 reopens(from.build,from.profile,room,peerJournal);
 return {sourceCommit:from.build.evidence.commit,destinationCommit:to.build.evidence.commit,
  pendingJournalSha256:sha(pending),pendingDocumentSha256:sha(pendingDocument),redoneDocumentSha256:sha(redoneDocument),
  pendingUndoDepth:pendingHistory[0],pendingRedoDepth:pendingHistory[1],
  joinedDocumentSha256:sha(joined),resumedJournalSha256:sha(resumedJournal),peerJournalSha256:sha(peerJournal),
  exactOfflineReopen:true,exactRedoBeforeDelivery:true,selectiveUndoRetainsPeer:true,exactDuplicateFrameProjection:true};
}

async function probe(older,current,mode){
 const v3=fixture("shared-v3-first-sdk","523503c789139c403b819ba58ff7311cc7e39ed1dc92530468b7988a0aba167b");
 if(mode==="--profile-reseed")assert.equal(v3.configurationSha256,"dad795ea57dfb0fbc674696a0c4011b2483aa3c05c5d54fe980557a963e1e945");
 const {room,clock,checkpoint}=JSON.parse(v3.raw);
 const holders=[];
 const own=handle=>{holders.push(()=>handle.free());return handle;};
 const wrap=(build,handle)=>{
  const owner=new build.sdk.SharedRichEditor(handle);
  holders.push(()=>owner.dispose());
  return owner;
 };
 const olderV3=own(older.sdk.compileStandardLayoutSharedProfileV3(older.wasm,v3.configuration));
 const actualNow=Date.now;
 let now=clock;
 const step=(owner,command)=>{now+=2000;assert.equal(command(owner),true);};
 const insert=(owner,block,offset,text)=>step(owner,editor=>editor.dispatch({commands:[{kind:"insert_text",data:{block,offset,text}}]}));
 const restore=(build,profile,roomId,bytes)=>wrap(build,profile.restore(roomId,bytes));
 const reopens=(build,profile,roomId,bytes)=>{
  assert.equal(restore(build,profile,roomId,bytes).checkpointJson(),bytes);
 };
 const sync=async(a,b)=>{
  const [af,bf]=[a.updateFrame(),b.updateFrame()];
  await Promise.all([a.receiveFrame(bf),b.receiveFrame(af)]);
  assert.equal(a.documentJson(),b.documentJson());
 };
 try{
  Date.now=()=>now;
  const oldWriter=restore(older,olderV3,room,checkpoint);
  assert.equal(oldWriter.checkpointJson(),checkpoint);
  if(mode==="--profile-reseed"){
   const currentV4=own(current.sdk.compileStandardRichSharedProfileV4(current.wasm,{...v3.configuration,formatVersion:4}));
   return {format:"breditor/pinned-shared-profile-reseed",formatVersion:1,
    scope:"Explicit host re-seeding of compatible visible content into new V3 and V4 rooms with fresh history. The installed V3 reader refuses V4-only content at schema admission.",
    artifacts:{older:older.evidence,current:current.evidence},
    fixture:{journalSha256:v3.sha256,configurationSha256:v3.configurationSha256},
    ...profileReseed({older,current,olderV3,currentV4,oldWriter,wrap,step,reopens})};
  }
  const v4=fixture("shared-unwrap-pre-marker","2eafea7787e111f3a640e9d656f6b5bde35dcfdbaa4d990321dfc23f40f9b4c0");
  const currentV3=own(current.sdk.compileStandardLayoutSharedProfileV3(current.wasm,v3.configuration));
  const descriptor=JSON.parse(olderV3.descriptor_json());
  assert.equal(JSON.parse(currentV3.descriptor_json()).schemaFingerprint,descriptor.schemaFingerprint);
  assert.deepEqual([descriptor.abiVersion,descriptor.modelVersion,descriptor.journalVersion],[1,13,14]);
  if(mode==="--offline-v3-handoff"){
   const previous={build:older,profile:olderV3},next={build:current,profile:currentV3};
   const context={room,checkpoint,wrap,restore,reopens,insert,step,sync};
   const forward=await offlineHandoff({...context,from:previous,to:next});
   const reverse=await offlineHandoff({...context,from:next,to:previous});
   return {format:"breditor/pinned-shared-v3-offline-handoff",formatVersion:1,
    scope:"Same-profile V3 writer restart and direct frame exchange before and after a runtime change. Both writers remain in the existing V3 room.",
    artifacts:{older:older.evidence,current:current.evidence},
    fixture:{journalSha256:v3.sha256,configurationSha256:v3.configurationSha256,room,schemaFingerprint:descriptor.schemaFingerprint},
    forward,reverse};
  }

  const newReader=restore(current,currentV3,room,checkpoint);
  assert.equal(newReader.checkpointJson(),checkpoint);
  insert(newReader,"summary",6,"?");
  const recent=newReader.checkpointJson();
  assert.equal(JSON.parse(recent).version,14);
  const oldReader=restore(older,olderV3,room,recent);
  assert.equal(oldReader.checkpointJson(),recent);
  assert.equal(blockText(oldReader,"summary"),"north!?");
  step(oldReader,editor=>editor.undo());
  assert.equal(blockText(oldReader,"summary"),"north!");
  step(oldReader,editor=>editor.redo());
  assert.equal(oldReader.documentJson(),newReader.documentJson());

  const peerLayout=block(oldWriter,"peer").properties;
  const newWriter=wrap(current,currentV3.join_frame(room,"303",oldWriter.updateFrame()));
  insert(oldWriter,"summary",0,"O");
  insert(newWriter,"peer",0,"N");
  assert.equal(blockText(oldWriter,"peer"),"visible");
  assert.equal(blockText(newWriter,"summary"),"north!");
  await sync(oldWriter,newWriter);
  assert.equal(blockText(oldWriter,"summary"),"Onorth!");
  assert.equal(blockText(newWriter,"peer"),"Nvisible");
  assert.deepEqual(block(newWriter,"peer").properties,peerLayout);
  const merged=newWriter.documentJson();
  step(oldWriter,editor=>editor.undo());
  await sync(oldWriter,newWriter);
  assert.equal(blockText(newWriter,"summary"),"north!");
  assert.equal(blockText(newWriter,"peer"),"Nvisible");
  assert.deepEqual(block(newWriter,"peer").properties,peerLayout,"Selective Undo must retain the peer layout");
  step(oldWriter,editor=>editor.redo());
  await sync(oldWriter,newWriter);
  assert.equal(oldWriter.documentJson(),merged);
  reopens(older,olderV3,room,oldWriter.checkpointJson());
  reopens(current,currentV3,room,newWriter.checkpointJson());

  const currentV4=own(current.sdk.compileStandardRichSharedProfileV4(current.wasm,v4.configuration));
  const wrongFamily=own(older.sdk.compileStandardLayoutSharedProfileV3(older.wasm,{...v4.configuration,formatVersion:3}));
  const v4Owner=restore(current,currentV4,"room",v4.raw);
  step(v4Owner,editor=>editor.insertPageBreak("compatibility-probe-break",null));
  const newer=v4Owner.checkpointJson();
  assert.equal(JSON.parse(newer).version,15);
  reopens(current,currentV4,"room",newer);
  const refusal="contract violation: rich replica journal version";
  assert.throws(()=>reopens(older,wrongFamily,"room",newer),error=>String(error)===refusal);
  reopens(older,olderV3,room,checkpoint);
  reopens(older,olderV3,room,recent);
  return {format:"breditor/pinned-shared-sdk-compatibility",formatVersion:1,
   artifacts:{older:older.evidence,current:current.evidence},
   fixtures:{v3Sha256:v3.sha256,v4Sha256:v4.sha256},
   scope:"Original hosted shared SDK facades and matching runtimes, ordinary V3 model 13 and journal 14 edits, and V4 journal refusal by the older V3 reader. This is a bounded application data check.",
   v3:{exactOldAndCurrentRestore:true,olderReadsCurrentCheckpoint:true,olderRetainsUndoRedo:true,
    mixedRoomConverged:true,peerEditSurvivesSelectiveUndo:true,exactMixedWriterReopens:2,
    currentCheckpointSha256:sha(recent),mixedDocumentSha256:sha(merged)},
   v4:{currentJournalSha256:sha(newer),currentExactRestore:true,olderV3Refusal:refusal},
   olderV3StillReopensAfterRefusal:true};
 }finally{
  Date.now=actualNow;
  for(const dispose of holders.reverse())dispose();
 }
}

const [olderPath,currentPath,mode,...extra]=process.argv.slice(2);
assert.ok(olderPath&&currentPath&&(mode===undefined||mode==="--profile-reseed"||mode==="--offline-v3-handoff")&&extra.length===0,
 "Usage: node scripts/probe-pinned-shared-sdk-compatibility.mjs <older-artifact.zip> <current-artifact.zip> [--profile-reseed | --offline-v3-handoff]");
const inputs=[olderPath,currentPath].map(path=>resolve(path));
const [olderDigest,currentDigest]=inputs.map(path=>sha(readFileSync(path)));
assert.equal(olderDigest,olderArchive.zipSha256,`Expected exact hosted run ${olderArchive.runId} artifact`);
const currentArchive=currentArchives.find(pin=>pin.zipSha256===currentDigest);
assert.ok(currentArchive,"Expected an exact pinned current hosted artifact");
const directory=mkdtempSync(join(tmpdir(),"breditor-pinned-shared-sdk-"));
try{
 const older=await install(inputs[0],olderArchive,join(directory,"older"));
 const current=await install(inputs[1],currentArchive,join(directory,"current"));
 console.log(JSON.stringify(await probe(older,current,mode),null,2));
}finally{rmSync(directory,{recursive:true,force:true});}
