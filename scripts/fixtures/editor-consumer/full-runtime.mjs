import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {createElement} from "react";
import {renderToString} from "react-dom/server";
import {BreditorEditor} from "@breditor/editor/react";
import {BreditorSharedEditor} from "@breditor/editor/collaboration/react";
import {initializeLocalRuntime,createLocalProfile,emptyDocumentJson} from "@breditor/editor";
import {initializeSharedRuntime,createSharedProfile,SharedRichEditor} from "@breditor/editor/collaboration";
import {BreditorRichObservation} from "@breditor/experimental-rich-content/wasm";
import * as applicationWasm from "@breditor/collaboration/wasm";
const require=createRequire(import.meta.url);
assert.deepEqual(Object.keys(applicationWasm).sort(),["SharedArchiveDigest","SharedEditorOwner","SharedObservation","SharedRichProfile","SharedVersionRestorePlan","SharedSuggestionPreparation","SharedSuggestionEffectProof","SharedSearchResults","default","initSync"].sort());
for(const name of ["accept_document_suggestion","prepare_document_suggestion_effect","commit_document_suggestion_effect","apply_inverse","apply_diff"])assert.equal(applicationWasm.SharedEditorOwner.prototype[name],undefined,"Installed browser runtime must not expose server effects or arbitrary inverses");
assert.equal(applicationWasm.SharedEditorOwner.prototype.undo,undefined);assert.equal(applicationWasm.SharedEditorOwner.prototype.apply,undefined);
assert.match(renderToString(createElement(BreditorEditor)),/data-breditor-phase="starting"/);
assert.match(renderToString(createElement(BreditorSharedEditor,{initialOptions:{database:"ssr",room:"room",writer:"101"},onCloseError:()=>{}})),/data-breditor-phase="starting"/);
await initializeLocalRuntime(readFileSync(require.resolve("@breditor/experimental-rich-content/wasm-binary")));
await initializeSharedRuntime(readFileSync(require.resolve("@breditor/collaboration/wasm-binary")));
const sample=new TextEncoder().encode("installed archive");
const archiveDigest=applicationWasm.SharedArchiveDigest.create(String(sample.byteLength));
try{
 assert.equal(applicationWasm.SharedArchiveDigest.version(),"1");
 archiveDigest.update(sample);
 assert.equal(archiveDigest.finish(),createHash("sha256").update(sample).digest("hex"));
}finally{archiveDigest.free();}

const local=await createLocalProfile(),shared=await createSharedProfile();try{
 assert.equal(local.inlineCatalogJson(),shared.inline_catalog_json());
 const documentJson=emptyDocumentJson(local.descriptor(),"typing-policy", "p");
 for(const documentScope of [false,true]){
  const owner=documentScope?local.createDocumentEditor(documentJson):local.createEditor(documentJson);
  // The owner reads the view record without its document, then the document separately.
  const method=documentScope?"documentViewMetadataJson":"viewMetadataJson",prototype=BreditorRichObservation.prototype,read=prototype[method];
  let reads=0;
  prototype[method]=function(){reads++;return read.call(this);};
  try{
   assert.equal(owner.enableTypingHistory(),true);
   const initial=owner.view();
   assert.equal(owner.enableTypingHistory(initial.revision),false);
   assert.equal(owner.closeTypingGroup(initial.revision),false);
   assert.deepEqual(owner.view(),initial);
   assert.equal(reads,1,"A no-op policy call must keep the already encoded native view");

   const point={block:"p",offset:"0",affinity:"after"};
   owner.execute({kind:"setSelection",selection:{kind:"text",anchor:point,focus:point}});
   owner.execute({kind:"insertTypingText",data:{text:"Grouped",clockMs:"1"}});
   const edited=owner.view();
   assert.equal(owner.closeTypingGroup(edited.revision),true);
   const closed=owner.view();
   assert.notEqual(closed.revision,edited.revision);
   assert.equal(closed.documentJson,edited.documentJson);
   assert.equal(reads,3,"An effective boundary must refresh the observed publication");
   owner.execute({kind:"undo"});
   assert.equal(owner.view().documentJson,initial.documentJson);
  }finally{prototype[method]=read;owner.dispose();}
 }
 const a=new SharedRichEditor(shared.create(emptyDocumentJson(local.descriptor(),"sdk-room","p"),"101")),b=new SharedRichEditor(shared.join_frame("sdk-room","202",a.updateFrame()));
 try{a.dispatch({commands:[{kind:"insert_text",data:{block:"p",offset:0,text:"Packaged "}}]});b.dispatch({commands:[{kind:"insert_text",data:{block:"p",offset:0,text:"shared"}}]});await a.receiveFrame(b.updateFrame());await b.receiveFrame(a.updateFrame());assert.equal(a.documentJson(),b.documentJson());const after=a.documentJson();a.undo();assert.ok(a.documentJson().includes("shared"));a.redo();assert.equal(a.documentJson(),after);const saved=a.checkpointJson();a.dispose();const restored=new SharedRichEditor(shared.restore("sdk-room",saved));try{restored.undo();restored.redo();assert.equal(restored.documentJson(),after);}finally{restored.dispose();}}
 finally{a.dispose();b.dispose();}
}finally{local.dispose();shared.free();}
console.log("SDK server rendering and packaged native local/shared catalogs, merge and future history passed");
