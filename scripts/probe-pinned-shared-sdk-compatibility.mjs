/** Replay ordinary shared journals with two original hosted archive sets. */
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdirSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";

const archives=[
 {runId:"46675965853",artifactId:"15510759870",commit:"e795739211f2f053043b81230e460ec5fe86f8c5",
  zipSha256:"283a58f074ed08c1cc0b2c13f2999f8b08df9203cf84b07a89c6c57a8c62676f",
  wasmSha256:"7b4991a6e0079b47d23ca9097608dddc6277ff36999db70692876b3a627423c3"},
 {runId:"47455043427",artifactId:"15906807072",commit:"f715175d97f20d5fa1048f8303c7199215038d81",
  zipSha256:"6302563ff0192e6ff985f68ee86bbe9fd6c34348e335d0e03195904a70ee0f9b",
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
 return {raw,configuration:JSON.parse(readFileSync(new URL("profile.json",directory))),sha256:expected};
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

async function probe(older,current){
 const v3=fixture("shared-v3-first-sdk","523503c789139c403b819ba58ff7311cc7e39ed1dc92530468b7988a0aba167b");
 const v4=fixture("shared-unwrap-pre-marker","2eafea7787e111f3a640e9d656f6b5bde35dcfdbaa4d990321dfc23f40f9b4c0");
 const {room,clock,checkpoint}=JSON.parse(v3.raw);
 const holders=[];
 const own=handle=>{holders.push(()=>handle.free());return handle;};
 const wrap=(build,handle)=>{
  const owner=new build.sdk.SharedRichEditor(handle);
  holders.push(()=>owner.dispose());
  return owner;
 };
 const olderV3=own(older.sdk.compileStandardLayoutSharedProfileV3(older.wasm,v3.configuration));
 const currentV3=own(current.sdk.compileStandardLayoutSharedProfileV3(current.wasm,v3.configuration));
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
  const descriptor=JSON.parse(olderV3.descriptor_json());
  assert.equal(JSON.parse(currentV3.descriptor_json()).schemaFingerprint,descriptor.schemaFingerprint);
  assert.deepEqual([descriptor.abiVersion,descriptor.modelVersion,descriptor.journalVersion],[1,13,14]);

  const oldWriter=restore(older,olderV3,room,checkpoint);
  const newReader=restore(current,currentV3,room,checkpoint);
  assert.equal(oldWriter.checkpointJson(),checkpoint);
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

assert.equal(process.argv.length,4,"Usage: node scripts/probe-pinned-shared-sdk-compatibility.mjs <older-artifact.zip> <current-artifact.zip>");
const inputs=process.argv.slice(2).map(path=>resolve(path));
for(const [index,path] of inputs.entries())assert.equal(sha(readFileSync(path)),archives[index].zipSha256,`Expected exact hosted run ${archives[index].runId} artifact`);
const directory=mkdtempSync(join(tmpdir(),"breditor-pinned-shared-sdk-"));
try{
 const older=await install(inputs[0],archives[0],join(directory,"older"));
 const current=await install(inputs[1],archives[1],join(directory,"current"));
 console.log(JSON.stringify(await probe(older,current),null,2));
}finally{rmSync(directory,{recursive:true,force:true});}
