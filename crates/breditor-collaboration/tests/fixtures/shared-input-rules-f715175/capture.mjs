/**
 * Produce shared input-rule journals with the original hosted f715175 SDK, the
 * pinned combined shared input-rule and layout-journal reader.
 *
 * Usage: node capture.mjs <hosted f715175 editor-browser-matrix artifact.zip>
 */
import assert from "node:assert/strict";
import {mkdtempSync,readFileSync,realpathSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {installHostedSdk,pinnedInputRuleReader,sha256} from "../../../../../scripts/pinned-hosted-sdk.mjs";

const layoutFixture=new URL("../shared-v3-first-sdk/",import.meta.url);
const layoutJournalSha256="523503c789139c403b819ba58ff7311cc7e39ed1dc92530468b7988a0aba167b";
export const rules=Object.freeze(["markdown-v1","autolink-v1"]);
export const namespace="historical";
export const traversal=Object.freeze(["redo","undo","undo","redo","redo"]);
export const typingRoom="historical-shared-input-rules-typing";

const point=(block,offset)=>({block,offset:String(offset),affinity:"after"});
export const caret=(block,offset)=>({kind:"text",anchor:point(block,offset),focus:point(block,offset)});
const paragraph=(id,text)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},
 children:text?[{kind:"text",text,formats:[]}]:[]});

export function layoutInputs(){
 const raw=readFileSync(new URL("journal.json",layoutFixture));
 assert.equal(sha256(raw),layoutJournalSha256);
 const configuration=JSON.parse(readFileSync(new URL("profile.json",layoutFixture),"utf8"));
 const {room,clock,checkpoint}=JSON.parse(raw);
 return {room,clock,checkpoint,configuration};
}

/** A deterministic clock and an owner registry shared by the capture and the probe. */
export function session(clock){
 const realNow=Date.now,holders=[];
 let now=clock;
 Date.now=()=>now;
 return {
  tick(ms=2000){now+=ms;return String(now);},
  hold(dispose){holders.push(dispose);},
  close(){Date.now=realNow;for(const dispose of holders.splice(0).reverse())dispose();},
 };
}

/** Wrap a raw owner, typing every character through the selected rule sets. */
export function writer(build,raw,clock,{typing=false}={}){
 const owner=new build.sdk.SharedRichEditor(raw);
 clock.hold(()=>owner.dispose());
 const typeKey=key=>typing
  ?owner.insertTypingTextWithInputRules(key,clock.tick(100),rules,namespace,owner.view().revision)
  :(clock.tick(),owner.insertPlainTextWithInputRules(key,rules,namespace,owner.view().revision));
 return Object.assign(owner,{
  at(block,offset){owner.select(caret(block,offset));assert.deepEqual(owner.view().selection,caret(block,offset));return owner;},
  type(text){return [...text].map(typeKey);},
  step(command){clock.tick();assert.equal(owner[command](),true);return owner;},
 });
}

export const restoreExplicit=(build,profile,room,journal,clock)=>writer(build,profile.restore(room,journal),clock);
export const restoreTyping=(build,profile,room,journal,clock)=>writer(build,build.profile.restoreSharedTypingEditor(profile,room,journal),clock,{typing:true});

/** Reopen before each history step and record the resulting checkpoint hashes. */
export function traverse(restore,journal){
 const history=[];
 for(const command of traversal){
  const owner=restore(journal);
  assert.equal(owner.checkpointJson(),journal);
  owner.step(command);
  journal=owner.checkpointJson();
  history.push({command,sha256:sha256(journal)});
 }
 return history;
}

export function blocks(owner){return JSON.parse(owner.documentJson()).root.children;}

export async function capture(build){
 const {room,clock,checkpoint,configuration}=layoutInputs();
 const time=session(clock);
 try{
  const profile=build.sdk.compileStandardLayoutSharedProfileV3(build.wasm,configuration);
  time.hold(()=>profile.free());
  const descriptor=JSON.parse(profile.descriptor_json());
  assert.deepEqual([descriptor.abiVersion,descriptor.modelVersion,descriptor.journalVersion],[1,13,14]);

  // Explicit history: the frozen first shared layout journal, a peer's literal marker and two rule conversions.
  const a=restoreExplicit(build,profile,room,checkpoint,time);
  assert.equal(a.checkpointJson(),checkpoint);
  assert.equal(a.supportsInputRuleSets(),true);
  const peer=writer(build,profile.join_frame(room,"303",a.updateFrame()),time);
  assert.deepEqual(a.at("summary",0).type("- "),["inserted","applied"]);
  peer.dispatch({commands:[{kind:"insert_text",data:{block:"peer",offset:0,text:"# "}}]});
  await a.receiveFrame(peer.updateFrame());
  await peer.receiveFrame(a.updateFrame());
  assert.equal(a.documentJson(),peer.documentJson());
  const list=blocks(a)[0];
  assert.equal(list.type,"breditor/bullet-list");
  const item=list.children[0].children[0].properties["breditor/block-id"];
  assert.deepEqual(a.at(item,"north!".length).type(" https://example.com "),
   [..." https://example.com".split("").map(()=>"inserted"),"applied"]);
  a.step("undo");
  const explicit={checkpoint:a.checkpointJson(),undoDepth:a.view().undoDepth,redoDepth:a.view().redoDepth,
   documentSha256:sha256(a.documentJson())};
  assert.ok(explicit.undoDepth>0&&explicit.redoDepth>0,"The explicit capture keeps both history branches");
  explicit.history=traverse(journal=>restoreExplicit(build,profile,room,journal,time),explicit.checkpoint);

  // Natural typing history: a new room in the same profile with grouped typing around two rule conversions.
  const seed=JSON.stringify({format:"breditor/document",formatVersion:2,schema:descriptor.schema,
   schemaFingerprint:descriptor.schemaFingerprint,root:{kind:"element",type:"breditor/document",entityId:null,
    properties:{"breditor/document-id":typingRoom},children:[paragraph("title","Plan"),paragraph("notes","see")]}});
  const t=writer(build,profile.create(seed,"101"),time,{typing:true});
  assert.equal(t.enableTypingHistory(),true);
  t.at("title",0).type("# ");
  t.at(blocks(t)[1].properties["breditor/block-id"],3).type(" https://example.com ok");
  t.step("undo");
  const typing={checkpoint:t.checkpointJson(),undoDepth:t.view().undoDepth,redoDepth:t.view().redoDepth,
   documentSha256:sha256(t.documentJson())};
  assert.ok(typing.undoDepth>0&&typing.redoDepth>0,"The typing capture keeps both history branches");
  typing.history=traverse(journal=>restoreTyping(build,profile,typingRoom,journal,time),typing.checkpoint);
  return {producer:{...pinnedInputRuleReader},rules:[...rules],namespace,
   layoutFixture:{journalSha256:layoutJournalSha256,room},explicit,typing:{room:typingRoom,...typing}};
 }finally{time.close();}
}

if(process.argv[1]&&realpathSync(process.argv[1])===fileURLToPath(import.meta.url)){
 const [archive,...extra]=process.argv.slice(2);
 assert.ok(archive&&extra.length===0,"Usage: node capture.mjs <hosted f715175 editor-browser-matrix artifact.zip>");
 const directory=mkdtempSync(join(tmpdir(),"breditor-input-rule-capture-"));
 try{
  const build=await installHostedSdk(resolve(archive),pinnedInputRuleReader,directory);
  process.stdout.write(JSON.stringify(await capture(build),null,2)+"\n");
 }finally{rmSync(directory,{recursive:true,force:true});}
}
