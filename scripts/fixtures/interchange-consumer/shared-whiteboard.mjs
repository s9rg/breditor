import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {SharedRichEditor} from "@breditor/collaboration";
import {createRichSharedProfileV6} from "@breditor/editor/collaboration";
import {exportDocx,exportDocxWithImages} from "@breditor/interchange/docx";
import {exportEpub} from "@breditor/interchange/epub";
import {exportOdt,exportOdtWithImages} from "@breditor/interchange/odt";
import {pixel} from "./pixel.mjs";

const wasm=readFileSync(new URL(import.meta.resolve("@breditor/collaboration/wasm-binary")));
const profile=await createRichSharedProfileV6(undefined,wasm);
const {schema,schemaFingerprint,whiteboardVersion}=JSON.parse(profile.descriptor_json());
assert.equal(whiteboardVersion,1);
const room="whiteboard-export";
const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":room},children:[{
 kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"lead"},children:[],
}]};
const source=JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root});
const writer=new SharedRichEditor(profile.create(source,"101"));
let peer,reopened;
try{
 const commands=[{kind:"insert_whiteboard",data:{block:"board",parent:null,before:null,title:"Release plan",height:480}},
  {kind:"add_whiteboard_objects",data:{block:"board",objects:[
   {id:"prepare",kind:"sticky",fields:{"block-id":"note",geometry:[0,0,320,120,0],z:"h"},text:"Prepare"},
   {id:"ship",kind:"shape",fields:{"block-id":"shape",geometry:[360,0,320,120,0],shape:"diamond",color:"gray",z:"i"},text:"Ship"},
  ]}}];
 for(const command of commands)assert.equal(writer.dispatch({commands:[command]}),true);
 peer=new SharedRichEditor(profile.join_frame(room,"202",writer.updateFrame()));
 const checkpoint=peer.checkpointJson(),document=peer.documentJson();
 reopened=new SharedRichEditor(profile.restore(room,checkpoint));
 assert.equal(reopened.checkpointJson(),checkpoint);
 assert.equal(reopened.documentJson(),document);
 assert.equal(document,writer.documentJson());

 const results={};
 let sharedSvg;
 for(const [format,sync,withImages,part,picture] of [
  ["docx",exportDocx,exportDocxWithImages,"word/document.xml","word/media/image1.png"],
  ["odt",exportOdt,exportOdtWithImages,"content.xml","Pictures/image1.png"],
 ]){
  const text=sync(document);
  assert.equal(text.ok,true,text.error);
  assert.deepEqual(text.losses.map(({code})=>code),["whiteboard-drawing"]);
  const plain=Buffer.from(text.value);
  for(const token of [part,"Release plan","Sticky note, yellow: Prepare","Shape (diamond), gray: Ship"]){
   assert.ok(plain.includes(token),`${format} is missing ${token}`);
  }
  assert.ok(!plain.includes(picture));
  let calls=0;
  const image=sync(document,{exportWhiteboardImage(svg){
   calls++;
   assert.match(svg,/<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
   assert.match(svg,/Prepare/);
   sharedSvg??=svg;
   assert.equal(svg,sharedSvg);
   return pixel;
  }});
  assert.equal(image.ok,true,image.error);
  assert.equal(calls,1);
  const bytes=Buffer.from(image.value);
  assert.ok(bytes.includes(picture));
  assert.ok(bytes.includes(pixel));
  const later=await withImages(document,{exportWhiteboardImage:async svg=>{
   assert.equal(svg,sharedSvg);
   return pixel;
  }});
  assert.deepEqual(later,image);
  results[format]={bytes:bytes.length,checkedHostRaster:true};
 }
 const epub=exportEpub(document,{title:"Release plan",language:"en",identifier:"urn:breditor:whiteboard",modified:"2026-12-12T00:00:00Z"});
 assert.equal(epub.ok,true,epub.error);
 assert.deepEqual(epub.losses,[]);
 const bytes=Buffer.from(epub.value);
 assert.ok(bytes.includes("EPUB/chapter-1.xhtml"));
 assert.ok(bytes.includes(sharedSvg));
 assert.ok(bytes.includes("<figcaption>Release plan</figcaption>"));
 results.epub={bytes:bytes.length,checkedInlineSvg:true};
 console.log(JSON.stringify({passed:true,exactSharedReopen:true,wasmSha256:createHash("sha256").update(wasm).digest("hex"),formats:results}));
}finally{
 reopened?.dispose();peer?.dispose();writer.dispose();
}
