/**
 * Shared input-rule upgrade and rollback between the pinned combined reader (the
 * original hosted f715175 SDK) and a current hosted SDK archive.
 *
 * Usage: node scripts/probe-pinned-shared-input-rules.mjs <f715175-artifact.zip> <current-artifact.zip>
 */
import assert from "node:assert/strict";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {installHostedSdk,pinnedInputRuleReader,sha256} from "./pinned-hosted-sdk.mjs";
import {blocks,capture,layoutInputs,restoreExplicit,restoreTyping,session,traverse,writer}
 from "../crates/breditor-collaboration/tests/fixtures/shared-input-rules-f715175/capture.mjs";

const fixtureUrl=new URL("../crates/breditor-collaboration/tests/fixtures/shared-input-rules-f715175/journal.json",import.meta.url);
export const fixtureSha256="a2abc0824f5fc931f569367a01e3df36e40138f85398ac5e914dcf84089a0ca8";
const journalVersionRefusal="contract violation: rich replica journal version";
const v4Fixture=new URL("../crates/breditor-collaboration/tests/fixtures/shared-unwrap-pre-marker/",import.meta.url);

const text=node=>node.kind==="text"?node.text:(node.children??[]).map(text).join("");
const blockById=(owner,id)=>{
 const find=node=>node.properties?.["breditor/block-id"]===id?node:(node.children??[]).map(find).find(Boolean);
 const found=find(JSON.parse(owner.documentJson()).root);
 assert.ok(found,`Expected block ${id}`);
 return found;
};
async function sync(a,b){
 const [af,bf]=[a.updateFrame(),b.updateFrame()];
 await Promise.all([a.receiveFrame(bf),b.receiveFrame(af)]);
 assert.equal(a.documentJson(),b.documentJson());
}

/** Reopen `journal` in both runtimes and require identical bytes at every traversal step. */
function sameTraversal(restores,journal){
 const [first,...rest]=restores.map(restore=>traverse(restore,journal));
 for(const other of rest)assert.deepEqual(other,first,"Both runtimes must produce the same history bytes");
 return first;
}

async function probe(pinned,current){
 const raw=readFileSync(fixtureUrl);
 assert.equal(sha256(raw),fixtureSha256);
 const fixture=JSON.parse(raw);
 // The fixture is a reproducible output of the pinned bytes, not a retained copy.
 assert.equal(JSON.stringify(await capture(pinned),null,2)+"\n",raw.toString("utf8"),"The pinned SDK must reproduce the fixture byte-for-byte");

 const {room,clock,configuration}=layoutInputs();
 const time=session(clock+1_000_000);
 try{
  const compile=(build,factory,config)=>{const p=build.sdk[factory](build.wasm,config);time.hold(()=>p.free());return p;};
  const oldV3=compile(pinned,"compileStandardLayoutSharedProfileV3",configuration);
  const newV3=compile(current,"compileStandardLayoutSharedProfileV3",configuration);
  assert.equal(JSON.parse(oldV3.descriptor_json()).schemaFingerprint,JSON.parse(newV3.descriptor_json()).schemaFingerprint);
  const explicitIn=(build,profile)=>journal=>restoreExplicit(build,profile,room,journal,time);
  const typingIn=(build,profile)=>journal=>restoreTyping(build,profile,fixture.typing.room,journal,time);
  const routes={explicit:[explicitIn(pinned,oldV3),explicitIn(current,newV3)],typing:[typingIn(pinned,oldV3),typingIn(current,newV3)]};

  // Upgrade: the current runtime reopens both pinned journals and replays the producer's exact history bytes.
  const upgrade={};
  for(const kind of ["explicit","typing"]){
   const {checkpoint,history,undoDepth,redoDepth,documentSha256}=fixture[kind];
   const reopened=routes[kind][1](checkpoint);
   assert.equal(reopened.checkpointJson(),checkpoint);
   assert.deepEqual([reopened.view().undoDepth,reopened.view().redoDepth,sha256(reopened.documentJson())],[undoDepth,redoDepth,documentSha256]);
   assert.deepEqual(traverse(routes[kind][1],checkpoint),history,`The current ${kind} reader must match the producer's history`);
   upgrade[kind]={exactReopen:true,producerHistorySteps:history.length};
  }

  // Current writers continue each pinned journal with a further rule conversion.
  const continued={};
  {
   const owner=routes.explicit[1](fixture.explicit.checkpoint);
   assert.equal(text(blockById(owner,"peer")),"# visible");
   assert.deepEqual(owner.at("peer",0).type("> "),["inserted","applied"]);
   assert.deepEqual(blocks(owner).slice(1).map(block=>[block.type,text(block)]),[["breditor/blockquote","# visible"]]);
   owner.step("undo");
   continued.explicit=owner.checkpointJson();
  }
  {
   const owner=routes.typing[1](fixture.typing.checkpoint);
   const notes=blocks(owner)[1].properties["breditor/block-id"];
   const end=text(blocks(owner)[1]).length;
   const outcomes=owner.at(notes,end).type(" https://example.org ");
   assert.equal(outcomes.at(-1),"applied");
   owner.step("undo");
   continued.typing=owner.checkpointJson();
  }

  // Rollback: the pinned reader reopens journals the current writer extended and replays the same bytes.
  const rollback={};
  for(const kind of ["explicit","typing"]){
   const reopened=routes[kind][0](continued[kind]);
   assert.equal(reopened.checkpointJson(),continued[kind]);
   const history=sameTraversal(routes[kind],continued[kind]);
   rollback[kind]={journalSha256:sha256(continued[kind]),exactReopen:true,sameHistorySteps:history.length,history};
  }

  // A mixed room: the pinned writer and a current writer both apply rules, exchange frames and keep selective history.
  const older=routes.explicit[0](fixture.explicit.checkpoint);
  const newer=writer(current,newV3.join_frame(room,"404",older.updateFrame()),time);
  const peerLayout=blockById(newer,"peer").properties;
  assert.deepEqual(newer.at("peer",0).type("> "),["inserted","applied"]);
  older.step("redo");
  const item=blocks(older)[0].children[0].children[0].properties["breditor/block-id"];
  assert.deepEqual(older.at(item,0).type("x"),["inserted"]);
  await sync(older,newer);
  const merged=older.documentJson();
  const quoted=[["breditor/blockquote","# visible"]];
  assert.deepEqual(blocks(older).slice(1).map(block=>[block.type,text(block)]),quoted);
  older.step("undo");
  await sync(older,newer);
  assert.deepEqual(blocks(newer).slice(1).map(block=>[block.type,text(block)]),quoted,"Selective Undo keeps the current writer's conversion");
  assert.deepEqual(blockById(newer,"peer").properties,peerLayout,"Selective Undo keeps the peer layout");
  older.step("redo");
  await sync(older,newer);
  assert.equal(newer.documentJson(),merged);
  const olderJournal=older.checkpointJson(),newerJournal=newer.checkpointJson();
  for(const [restore,journal] of [[routes.explicit[0],olderJournal],[routes.explicit[1],olderJournal]])
   assert.equal(restore(journal).checkpointJson(),journal);
  const newerIn=build=>build===current?newV3:oldV3;
  for(const build of [current,pinned])
   assert.equal(writer(build,newerIn(build).restore(room,newerJournal),time).checkpointJson(),newerJournal);

  // Later languages: the pinned V4 reader reopens a current V4 rule journal and refuses V5 and V6 on purpose.
  const v4Configuration=JSON.parse(readFileSync(new URL("profile.json",v4Fixture),"utf8"));
  const oldV4=compile(pinned,"compileStandardRichSharedProfileV4",v4Configuration);
  const later={};
  const laterJournal=(factory,formatVersion)=>{
   const p=compile(current,factory,{...v4Configuration,formatVersion});
   const d=JSON.parse(p.descriptor_json());
   const seed=JSON.stringify({format:"breditor/document",formatVersion:2,schema:d.schema,schemaFingerprint:d.schemaFingerprint,
    root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"later"},
     children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"body"},children:[{kind:"text",text:"later",formats:[]}]}]}});
   const owner=writer(current,p.create(seed,"101"),time);
   assert.deepEqual(owner.at("body",0).type("- "),["inserted","applied"]);
   owner.step("undo");
   return {journal:owner.checkpointJson(),version:d.journalVersion};
  };
  const v4=laterJournal("compileStandardRichSharedProfileV4",4);
  const reopenedV4=writer(pinned,oldV4.restore("later",v4.journal),time);
  assert.equal(reopenedV4.checkpointJson(),v4.journal);
  const v4Routes=[journal=>writer(pinned,oldV4.restore("later",journal),time),
   journal=>writer(current,compile(current,"compileStandardRichSharedProfileV4",v4Configuration).restore("later",journal),time)];
  later.v4={journalVersion:v4.version,journalSha256:sha256(v4.journal),exactPinnedReopen:true,sameHistorySteps:sameTraversal(v4Routes,v4.journal).length};
  for(const [language,factory] of [[5,"compileStandardRichSharedProfileV5"],[6,"compileStandardRichSharedProfileV6"]]){
   assert.equal(typeof pinned.sdk[factory],"undefined",`The pinned SDK has no language ${language} profile`);
   const {journal,version}=laterJournal(factory,language);
   assert.throws(()=>oldV4.restore("later",journal),error=>String(error)===journalVersionRefusal);
   assert.throws(()=>oldV3.restore("later",journal),error=>String(error)===journalVersionRefusal);
   later[`v${language}`]={journalVersion:version,journalSha256:sha256(journal),pinnedRefusal:journalVersionRefusal};
  }
  // A refusal never poisons the pinned profiles.
  assert.equal(writer(pinned,oldV4.restore("later",v4.journal),time).checkpointJson(),v4.journal);
  assert.equal(routes.explicit[0](fixture.explicit.checkpoint).checkpointJson(),fixture.explicit.checkpoint);

  return {format:"breditor/pinned-shared-input-rule-reader",formatVersion:1,
   scope:"Original hosted f715175 shared SDK (facade and Wasm) as the pinned combined input-rule and layout-journal reader, against a current hosted SDK archive. Explicit and typing-v1 histories with markdown-v1 and autolink-v1 conversions in rich language 3, a mixed-version room, the V4 rollback route and deliberate V5/V6 refusal.",
   artifacts:{pinned:pinned.evidence,current:current.evidence},
   fixture:{journalSha256:fixtureSha256,reproducedByPinnedSdk:true,layoutJournalSha256:fixture.layoutFixture.journalSha256},
   upgrade,rollback,
   mixedRoom:{converged:true,selectiveUndoRetainsPeer:true,peerLayoutRetained:true,mergedDocumentSha256:sha256(merged),
    olderJournalSha256:sha256(olderJournal),newerJournalSha256:sha256(newerJournal),crossRuntimeExactReopens:4},
   later,refusalLeavesPinnedProfilesUsable:true};
 }finally{time.close();}
}

const [pinnedPath,currentPath,...extra]=process.argv.slice(2);
assert.ok(pinnedPath&&currentPath&&extra.length===0,
 "Usage: node scripts/probe-pinned-shared-input-rules.mjs <f715175-artifact.zip> <current-artifact.zip>");
const directory=mkdtempSync(join(tmpdir(),"breditor-pinned-input-rules-"));
try{
 const pinned=await installHostedSdk(resolve(pinnedPath),pinnedInputRuleReader,join(directory,"pinned"));
 const current=await installHostedSdk(resolve(currentPath),{},join(directory,"current"));
 assert.notEqual(current.evidence.commit,pinnedInputRuleReader.commit,"The current archive must come from a later commit");
 assert.equal(typeof current.sdk.compileStandardRichSharedProfileV6,"function","The current archive must include rich language 6");
 console.log(JSON.stringify(await probe(pinned,current),null,2));
}finally{rmSync(directory,{recursive:true,force:true});}
