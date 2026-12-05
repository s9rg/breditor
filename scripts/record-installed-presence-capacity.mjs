/** Measure the fixed 64-live-peer workload against one disposable loopback relay. */
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,symlinkSync,writeFileSync} from "node:fs";
import {createRequire} from "node:module";
import {cpus,release,tmpdir,version} from "node:os";
import {basename,dirname,join,resolve} from "node:path";
import {performance} from "node:perf_hooks";
import {fileURLToPath,pathToFileURL} from "node:url";
import {parseArgs} from "node:util";
import {createRelay} from "../experiments/shared-browser/relay-fixture.mjs";
import {connect} from "../experiments/shared-browser/socket-fixture.mjs";
import {sourceEvidence} from "./candidate-release/evidence.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
const peerLimit=64;
const connectionBatch=8;
const senders=[0,15,31,63];
const waitMs=15_000;
const room="room",block="presence-paragraph",body="Presence capacity probe.";
const origin="http://127.0.0.1:4187";
const packageNames=["@breditor/browser","@breditor/experimental-rich-content","@breditor/collaboration","@breditor/editor"];
const sha256=bytes=>createHash("sha256").update(bytes).digest("hex");
const digest=path=>sha256(readFileSync(path));
const point=offset=>({block,offset,affinity:"after"});
const caret=offset=>({kind:"text",anchor:point(offset),focus:point(offset)});
const cleanView=core=>{
 const {documentJson,causalVersion,undoDepth,redoDepth}=core.view();
 return {documentJson,causalVersion,undoDepth,redoDepth};
};

export function parsePresenceArguments(args){
 const {values}=parseArgs({args,options:{
  receipt:{type:"string",default:join(root,"target/editor-installed-consumer.json")},
  relay:{type:"string"},reconnect:{type:"boolean",default:false},out:{type:"string"},
 }});
 assert.ok(values.relay,"--relay needs the trusted local relay executable");
 const filename=values.reconnect?"installed-presence-capacity-reconnect.json":"installed-presence-capacity.json";
 return {receipt:resolve(values.receipt),relay:resolve(values.relay),reconnect:values.reconnect,
  out:resolve(values.out??join(root,"target",filename))};
}

function packageFiles(directory,prefix=""){
 return readdirSync(directory,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name)).flatMap(entry=>{
  const file=join(directory,entry.name),name=prefix+entry.name;
  if(entry.isDirectory())return packageFiles(file,name+"/");
  assert.ok(entry.isFile(),`Expected regular installed package file: ${name}`);
  return [{name,sha256:digest(file)}];
 });
}

function installedInputs(receiptPath,relayPath,scratch){
 const receipt=readFileSync(receiptPath),installed=JSON.parse(receipt),consumer=realpathSync(installed.consumer);
 assert.ok(!consumer.startsWith(realpathSync(root)+"/"),"Use the independently installed SDK consumer");
 assert.deepEqual(installed.archiveEvidence.map(({name})=>name),packageNames);
 assert.equal(installed.archives.length,packageNames.length);
 assert.ok(lstatSync(relayPath).isFile(),"Use a local regular relay executable");
 const archivePaths=installed.archives.map(path=>realpathSync(path));
 const installedTrees=[];
 const archives=installed.archiveEvidence.map(({name,filename,sha256:expected},index)=>{
  const path=archivePaths[index],installedPath=join(consumer,"node_modules",name);
  assert.equal(basename(path),filename);
  assert.equal(digest(path),expected,`Archive hash changed: ${name}`);
  assert.equal(realpathSync(installedPath),installedPath,`SDK package resolves outside the installed copy: ${name}`);
  const unpacked=join(scratch,`archive-${index}`);
  mkdirSync(unpacked);
  execFileSync("tar",["-xf",path,"-C",unpacked],{timeout:10000,stdio:["ignore","ignore","pipe"]});
  const files=packageFiles(installedPath);
  assert.deepEqual(files,packageFiles(join(unpacked,"package")),`Installed package differs from archive: ${name}`);
  installedTrees.push({path:installedPath,files});
  return {name,filename,sha256:expected};
 });
 const require=createRequire(join(consumer,"package.json"));
 const wasm=readFileSync(require.resolve("@breditor/collaboration/wasm-binary"));
 // Resolve the package's import-only JavaScript entries using an isolated ESM module.
 symlinkSync(join(consumer,"node_modules"),join(scratch,"node_modules"),"junction");
 const loader=join(scratch,"installed-sdk.mjs");
 writeFileSync(loader,'export * as editor from "@breditor/editor";\nexport * as collaboration from "@breditor/editor/collaboration";\n');
 const relayExecutableSha256=digest(relayPath);
 const proof={receiptSha256:sha256(receipt),sdkArchiveSource:installed.source?.commit??installed.archivedEditorSource??null,
  archives,sharedWasmSha256:sha256(wasm),relayExecutableSha256};
 function verifyUnchanged(){
  assert.equal(digest(receiptPath),proof.receiptSha256,"Installed SDK receipt changed");
  assert.equal(digest(relayPath),relayExecutableSha256,"Relay executable changed");
  for(const [index,archive] of archives.entries())assert.equal(digest(archivePaths[index]),archive.sha256,`Archive changed: ${archive.name}`);
  for(const {path,files} of installedTrees)assert.deepEqual(packageFiles(path),files,`Installed SDK changed: ${basename(path)}`);
 }
 return {load:()=>import(pathToFileURL(loader)),wasm,proof,verifyUnchanged};
}

function observedCaret(entry,peer){
 return entry.writer===peer.writer&&entry.label===peer.principal&&entry.error===null
  &&typeof entry.session==="string"&&entry.session.length>0&&/^(0|[1-9]\d*)$/.test(entry.sequence??"")
  &&entry.resolution?.kind==="resolved"&&entry.resolution.writer===peer.writer&&entry.resolution.selection?.kind==="text"
  &&["anchor","focus"].every(key=>{
   const actual=entry.resolution.selection[key];
   return actual?.block===block&&actual.offset===peer.offset&&actual.affinity==="after";
  });
}

/** True only when the expected writers and their current resolved carets are all present. */
export function matchesPresenceRoster(entries,expected){
 if(entries.length!==expected.length)return false;
 const byWriter=new Map(entries.map(entry=>[entry.writer,entry]));
 return byWriter.size===expected.length&&expected.every(peer=>{
  const entry=byWriter.get(peer.writer);
  return entry&&observedCaret(entry,peer);
 });
}

export function observedSelectionUpdate(entries,sender,previous){
 return /^\d+$/.test(previous?.sequence??"")&&entries.some(entry=>
  observedCaret(entry,sender)&&entry.session===previous.session&&BigInt(entry.sequence)>BigInt(previous.sequence));
}

/** Rejoining keeps the writer ID, and every healthy peer retains its session. */
export function matchesReconnectRoster(entries,expected,before,rejoining){
 if(!matchesPresenceRoster(entries,expected))return false;
 return entries.every(({writer,session})=>{
  const previous=before.get(writer);
  return previous!==undefined&&(writer===rejoining?session!==previous:session===previous);
 });
}

function waitFor(check,subscribe,stage){
 return new Promise((resolve,reject)=>{
  function finish(error){
   clearTimeout(timer);
   unsubscribe();
   if(error)reject(error);
   else resolve(performance.now());
  }
  function verify(){
   try{if(check())finish();}
   catch(error){finish(error);}
  }
  const timer=setTimeout(()=>finish(Error(`Timed out waiting for ${stage}`)),waitMs);
  const unsubscribe=subscribe(verify);
  verify();
 });
}

function waitPresence(peer,check,stage){
 return waitFor(()=>check(peer.presence.view()),listener=>peer.presence.subscribe(listener),`${stage} at client ${peer.index}`);
}

function closePeer(peer){
 peer.sync?.dispose();
 peer.presence?.dispose();
 peer.core.dispose();
}

async function provision(relay,principals){
 const admin=await connect(relay.url,"owner",relay.tokens.owner);
 try{
  assert.equal(admin.authenticated.kind,"authenticated");
  for(const principal of principals){
   const granted=await admin.request({kind:"grant",principal,role:"editor"});
   assert.equal(granted.kind,"granted");
  }
 }finally{await admin.close();}
}

function waitDocument(peer,{documentJson,causalVersion},stage){
 return waitFor(()=>{
  const actual=cleanView(peer.core);
  return actual.documentJson===documentJson&&actual.causalVersion===causalVersion;
 },listener=>peer.core.subscribe(listener),`${stage} at client ${peer.index}`);
}

function assertDocument(peer,expected,undoDepth,redoDepth){
 assert.deepEqual(cleanView(peer.core),{
  documentJson:expected.documentJson,causalVersion:expected.causalVersion,undoDepth,redoDepth,
 },`Unexpected native document or history at client ${peer.index}`);
}

function lastElapsed(observations,started){
 return Math.max(...observations)-started;
}

async function measureReconnect(peers,pristine){
 const writer=peers.at(-1),survivors=peers.slice(0,-1);
 const sessionMaps=new Map(peers.map(peer=>[peer,new Map(peer.presence.view().map(entry=>[entry.writer,entry.session]))]));
 const previous=sessionMaps.get(survivors[0]).get(writer.writer);
 assert.ok(previous);
 assert.ok(survivors.every(peer=>sessionMaps.get(peer).get(writer.writer)===previous));
 const interruptions=new Set();
 const unsubscribe=survivors.map(peer=>peer.sync.subscribe(()=>{
  const {status,error}=peer.sync.state();
  if(error||!["ready","syncing"].includes(status))interruptions.add(peer.index);
 }));
 const documentWith=suffix=>{
  const expected=JSON.parse(pristine.documentJson);
  expected.root.children[0].children[0].text=body+suffix;
  return JSON.stringify(expected);
 };
 const remaining=peer=>survivors.filter(other=>other!==peer);
 try{
  const departureStarted=performance.now();
  writer.sync.disconnect();
  const departure=await Promise.all(survivors.map(peer=>waitPresence(peer,entries=>
   matchesReconnectRoster(entries,remaining(peer),sessionMaps.get(peer)),"former writer departure with survivors unchanged")));
  await writer.sync.waitForDisconnected();
  assert.equal(writer.sync.state().status,"offline");

  assert.equal(writer.core.select(caret(String(body.length))),true);
  assert.equal(writer.core.type(" Offline"),true);
  assert.equal(writer.core.type(" Redo"),true);
  assert.equal(writer.core.view().documentJson,documentWith(" Offline Redo"));
  assert.equal(writer.core.undo(),true);
  const offline=cleanView(writer.core);
  assert.equal(offline.documentJson,documentWith(" Offline"));
  assert.deepEqual([offline.undoDepth,offline.redoDepth],[1,1]);
  assert.equal(writer.sync.state().pending,true,"The offline operation must await relay durability");
  for(const peer of survivors)assertDocument(peer,pristine,0,0);
  writer.offset="3";
  assert.equal(writer.core.select(caret(writer.offset)),true);

  const started=performance.now();
  const acknowledgements=writer.sync.connect().then(async()=>{
   const connectedAt=performance.now();
   await writer.sync.flush();
   return {connectedAt,durableAt:performance.now()};
  });
  const [acknowledged,arrivals,readerRoster,documents]=await Promise.all([
   acknowledgements,
   Promise.all(survivors.map(peer=>waitPresence(peer,entries=>
    matchesReconnectRoster(entries,[...remaining(peer),writer],sessionMaps.get(peer),writer.writer),"replacement writer session and caret"))),
   waitPresence(writer,entries=>matchesReconnectRoster(entries,survivors,sessionMaps.get(writer)),"rejoining writer's unchanged survivor roster"),
   Promise.all(survivors.map(peer=>waitDocument(peer,offline,"the staged offline document"))),
  ]);
  const replacements=new Set(survivors.map(peer=>peer.presence.view().find(entry=>entry.writer===writer.writer)?.session));
  assert.equal(replacements.size,1);
  const [replacement]=replacements;
  assert.ok(replacement&&replacement!==previous);
  const observed=writer.sync.state();
  assert.equal(observed.pending,false);
  assert.equal(observed.serverThrough,observed.localThrough);
  assert.match(observed.serverPrefixDigest??"",/^sha256:[0-9a-f]{64}$/);
  assert.match(observed.serverReceiptSequence??"",/^[1-9][0-9]*$/);
  assertDocument(writer,offline,1,1);
  for(const peer of survivors)assertDocument(peer,offline,0,0);

  async function exerciseHistory(action,expected,undoDepth,redoDepth){
   assert.equal(writer.core[action](),true);
   const view=cleanView(writer.core);
   assert.equal(view.documentJson,expected);
   assertDocument(writer,view,undoDepth,redoDepth);
   assert.equal(writer.core.select(caret(writer.offset)),true);
   await Promise.all([writer.sync.flush(),...survivors.map(peer=>waitDocument(peer,view,action))]);
   for(const peer of survivors)assertDocument(peer,view,0,0);
   return view;
  }
  const redone=await exerciseHistory("redo",documentWith(" Offline Redo"),2,0);
  const restored=await exerciseHistory("undo",offline.documentJson,1,1);
  assert.deepEqual([...interruptions],[],"A survivor interrupted its relay connection during the writer rejoin");
  for(const peer of peers)assert.ok(matchesReconnectRoster(peer.presence.view(),peers.filter(other=>other!==peer),
   sessionMaps.get(peer),writer.writer),"The replacement roster did not survive the history checks");
  const stateFingerprint=({documentJson,...view})=>({...view,bytes:Buffer.byteLength(documentJson),sha256:sha256(documentJson)});
  return {restored,measurement:{writer:writer.index,survivors:survivors.length,previousSessionSha256:sha256(previous),
   replacementSessionSha256:sha256(replacement),replacementCaretOffset:writer.offset,unchangedSurvivorSessions:true,
   departureMs:lastElapsed(departure,departureStarted),connectMs:acknowledged.connectedAt-started,
   durableMs:acknowledged.durableAt-started,allPeerDocumentsMs:lastElapsed(documents,started),
   allPeerReplacementPresenceMs:lastElapsed(arrivals,started),writerRosterMs:readerRoster-started,
   receipt:{through:observed.serverThrough,prefixDigest:observed.serverPrefixDigest,sequence:observed.serverReceiptSequence},
   offline:stateFingerprint(offline),redo:stateFingerprint(redone),undo:stateFingerprint(restored),
   readersRetainedEmptyHistory:true}};
 }finally{for(const stop of unsubscribe)stop();}
}

async function measurePresence(sdk,relayExecutable,scratch,reconnect){
 const {editor:{emptyDocumentJson},collaboration:{createStructuralSharedProfileV2,structuralSharedProfileConfigurationV2,registerSharedRelayWriter,
  SharedRichEditor,SharedPresence,SharedRelaySync}}=await sdk.load();
 const configuration=structuralSharedProfileConfigurationV2;
 const profile=await createStructuralSharedProfileV2(configuration,sdk.wasm),peers=[],errors=[];
 const Socket=globalThis.WebSocket;
 let relay;
 try{
  const descriptor=JSON.parse(profile.descriptor_json());
  const initial=JSON.parse(emptyDocumentJson(descriptor,room,block));
  initial.root.children[0].children.push({kind:"text",text:body,formats:[]});
  const input=JSON.stringify(initial);
  const principals=Array.from({length:peerLimit},(_,index)=>`presence-${String(index+1).padStart(2,"0")}`);
  relay=await createRelay({configuration:JSON.stringify(configuration),input,origin,richLanguage:2,standardInline:true,
   additionalPrincipals:principals,executable:relayExecutable});
  assert.match(relay.url,/^ws:\/\/127\.0\.0\.1:\d+\/ws$/,"Presence measurement requires its own loopback relay");
  // Node's WebSocket client supplies the explicitly allowlisted origin for this one test endpoint.
  globalThis.WebSocket=class extends Socket {
   constructor(url){
    assert.equal(url,relay.url,"Presence measurement only connects to its own relay");
    super(url,{headers:{Origin:origin}});
   }
  };
  await provision(relay,principals);
  const registrationMs=[];
  for(const [index,principal] of principals.entries()){
   const getToken=()=>relay.tokens[principal],started=performance.now();
   const {identity,frame}=await registerSharedRelayWriter({endpoint:relay.url,principal,room,getToken,
    saveIdentity:saved=>writeFileSync(join(scratch,`identity-${index}.json`),JSON.stringify(saved),{flag:"wx",mode:0o600,flush:true})});
   registrationMs.push(performance.now()-started);
   const core=new SharedRichEditor(profile.join_frame(room,identity.writer,frame));
   const peer={index,writer:identity.writer,principal,offset:"1",core};
   peers.push(peer);
   const onError=error=>errors.push({client:index,code:error.code??"unexpected"});
   peer.presence=new SharedPresence(core,{onError});
   peer.sync=new SharedRelaySync(core,{identity,getToken,autoConnect:false,presence:peer.presence,onError});
   assert.equal(core.select(caret(peer.offset)),true);
  }
  const pristine=cleanView(peers[0].core);
  for(const peer of peers)assert.deepEqual(cleanView(peer.core),pristine,"Normal room admission diverged");
  assert.equal(new Set(peers.map(peer=>peer.writer)).size,peerLimit);
  const admissionStarted=performance.now(),connectionReadyMs=[];
  for(let index=0;index<peerLimit;index+=connectionBatch){
   await Promise.all(peers.slice(index,index+connectionBatch).map(async peer=>{
    const started=performance.now();
    await peer.sync.connect();
    const ready=await waitFor(()=>peer.sync.state().status==="ready",listener=>peer.sync.subscribe(listener),`connection readiness at client ${peer.index}`);
    connectionReadyMs[peer.index]=ready-started;
   }));
  }
  const fullRosterAt=await Promise.all(peers.map(peer=>{
   const expected=peers.filter(other=>other!==peer);
   return waitPresence(peer,entries=>matchesPresenceRoster(entries,expected),"the complete roster");
  }));
  const updates=[];
  for(const index of senders){
   const sender=peers[index],recipients=peers.filter(peer=>peer!==sender);
   const prior=new Map(recipients.map(peer=>[peer,peer.presence.view().find(view=>view.writer===sender.writer)]));
   sender.offset="2";
   const observations=recipients.map(peer=>waitPresence(peer,entries=>
    observedSelectionUpdate(entries,sender,prior.get(peer)),"a newer selection in the same peer session"));
   const started=performance.now();
   assert.equal(sender.core.select(caret(sender.offset)),true);
   const localSelectionMs=performance.now()-started;
   const delivered=await Promise.all(observations);
   updates.push({sender:index,localSelectionMs,deliveryMs:recipients.map((peer,position)=>({receiver:peer.index,elapsedMs:delivered[position]-started}))});
  }
  // Verify every owner saw only ephemeral changes before closing the last peer.
  for(const peer of peers)assert.deepEqual(cleanView(peer.core),pristine,"Presence changed a document or its native history");
  const rejoined=reconnect?await measureReconnect(peers,pristine):undefined;
  const leaving=peers.at(-1),remaining=peers.slice(0,-1),departureStarted=performance.now();
  closePeer(leaving);
  const departureAt=await Promise.all(remaining.map(peer=>waitPresence(peer,entries=>
   matchesPresenceRoster(entries,remaining.filter(other=>other!==peer)),"exact removal of the departed peer")));
  const observer=remaining[0],drainStarted=performance.now();
  for(const peer of remaining.slice(1))closePeer(peer);
  const drainedAt=await waitPresence(observer,entries=>entries.length===0,"an empty remote roster");
  assert.equal(observer.presence.pendingBytes(),0,"Stale remote presence bytes after disconnect");
  assert.equal(observer.sync.state().status,"ready","The observer must stay connected while peers leave");
  assertDocument(observer,rejoined?.restored??pristine,0,0);
  assert.deepEqual(errors,[],"The installed SDK reported relay or presence errors");
  return {document:{bytes:Buffer.byteLength(pristine.documentJson),sha256:sha256(pristine.documentJson)},
   admission:{registrationMs,connectionReadyMs,allRostersConvergedMs:Math.max(...fullRosterAt)-admissionStarted,
    connectedPeers:peerLimit,remotePeersPerOwner:peerLimit-1},updates,
   ...(rejoined?{reconnect:rejoined.measurement}:{}),
   cleanup:{departed:leaving.index,receivers:departureAt.length,
    departureMs:Math.max(...departureAt)-departureStarted,drainMs:drainedAt-drainStarted,remotePeers:0,remoteFrameBytes:0}};
 }finally{
  try{for(const peer of peers.reverse())closePeer(peer);}
  finally{
   try{await relay?.dispose();}
   finally{globalThis.WebSocket=Socket;profile.free();}
  }
 }
}

async function main(){
 const {receipt,relay,out,reconnect}=parsePresenceArguments(process.argv.slice(2));
 assert.ok(!existsSync(out),`${out} already exists; choose a new --out`);
 mkdirSync(dirname(out),{recursive:true});
 const source=sourceEvidence(root);
 assert.ok(source.commit&&!source.dirty,"Use a clean source revision for the installed measurement");
 const scratch=mkdtempSync(join(tmpdir(),"breditor-presence-capacity-"));
 try{
  const sdk=installedInputs(receipt,relay,scratch);
  const observation=await measurePresence(sdk,relay,scratch,reconnect);
  sdk.verifyUnchanged();
  assert.deepEqual(sourceEvidence(root),source,"Source changed during measurement");
  const record={format:"breditor/installed-presence-capacity",formatVersion:1,source,installed:sdk.proof,
   host:{node:process.version,platform:process.platform,arch:process.arch,cpu:cpus()[0]?.model??"unknown",logicalCpus:cpus().length,osRelease:release(),osVersion:version()},
   workload:{livePeers:peerLimit,connectionBatch,updateSenders:senders.length,richLanguage:"standard structural V2",
    transport:"installed headless SDK over an isolated native loopback relay"},
   observation,scope:reconnect
    ?"One room and one fixed 64-peer presence workload, with an ordinary single-writer disconnect, offline edit and authenticated rejoin. Local observations carry no product or performance budget."
    :"One room and one fixed 64-peer presence workload. Records editor selection, relay delivery and cleanup without a product or performance budget."};
  writeFileSync(out,JSON.stringify(record,null,2)+"\n",{flag:"wx",mode:0o600,flush:true});
  console.log(JSON.stringify({out,peers:peerLimit,updates:observation.updates.length,cleanup:observation.cleanup},null,2));
 }finally{rmSync(scratch,{recursive:true,force:true});}
}

if(process.argv[1]&&realpathSync(process.argv[1])===fileURLToPath(import.meta.url))await main();
