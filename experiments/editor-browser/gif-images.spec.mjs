// Real-browser GIF runs against the clean installed editor consumer. Fixtures come from scripts/generate-gif-fixtures.mjs.
import {test,expect} from "@playwright/test";
import {readGifFixtures} from "../../scripts/generate-gif-fixtures.mjs";
import {retainRichStartupFailures} from "./rich-startup-diagnostics.mjs";

retainRichStartupFailures(test);
const gifs=readGifFixtures(),animated=gifs.animated,animatedId=`sha256:${animated.sha256}`;
// The English catalog text the editor status shows for each typed refusal (ui_locale_image_ingest.ts).
const shown={
 dimensions:"The image is too wide or too tall, or has too many pixels or frames.",
 raster:"The image could not be decoded.",
 budget:"There is not enough image storage left in this editor.",
};
const developerMessage={
 dimensions:"RichImageIngestError: Image exceeds the decoded dimension budget",
 raster:"RichImageIngestError: Image decode failed or exceeded its budget",
};

async function ready(page){await page.goto("/");await expect(page.locator("#ready")).toHaveText("Ready");}
const images=page=>page.locator(`#editor img[alt="animated.gif"]`);
const state=page=>page.evaluate(async()=>{const {editor,assets}=window.sdk,view=editor.view();
 return {document:view.documentJson,depth:view.undoDepth,records:await assets.list()};});

/** Paste or drop one file on the editor surface with a text caret, as the OS would deliver it. */
function deliver(page,kind,{name,bytes}){
 return page.evaluate(({kind,name,bytes})=>{
  const {editor,range}=window.sdk,file=new File([new Uint8Array(bytes)],name,{type:"image/gif"});
  editor.execute({kind:"setSelection",selection:range("p",1)});
  // Items are added after construction: Firefox copies an initial DataTransfer's items away.
  const event=kind==="paste"?new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData:new DataTransfer()})
   :new DragEvent("drop",{bubbles:true,cancelable:true,dataTransfer:new DataTransfer()});
  (kind==="paste"?event.clipboardData:event.dataTransfer).items.add(file);
  editor.surface.dispatchEvent(event);
  return event.defaultPrevented;
 },{kind,name,bytes:[...bytes]});
}

/** Stored bytes (hash, size, MIME, GIF frame count) and what the rendered <img> loaded. */
function proof(page,alt="animated.gif"){
 return page.evaluate(async({id,alt})=>{
  const hex=async buffer=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",buffer)),byte=>byte.toString(16).padStart(2,"0")).join("");
  // Count image descriptors by walking the GIF blocks (a byte search would also match pixel data).
  const frames=bytes=>{
   const table=flags=>flags&0x80?3*(2<<(flags&7)):0;let at=13+table(bytes[10]),count=0;
   const skip=()=>{while(bytes[at]){at+=bytes[at]+1;}at+=1;};
   while(at<bytes.length){
    const kind=bytes[at++];
    if(kind===0x3b)return count;
    if(kind===0x21){at+=1;skip();continue;}
    if(kind!==0x2c)return -1;
    count+=1;at+=9+table(bytes[at+8]);at+=1;skip();
   }
   return -1;
  };
  const blob=await window.sdk.assets.blob(id);
  if(!blob)throw Error("Missing stored GIF bytes");
  const stored=await blob.arrayBuffer();
  const rendered=[...document.querySelectorAll(`#editor img[alt=${JSON.stringify(alt)}]`)];
  const loaded=await Promise.all(rendered.map(async img=>{
   const response=await fetch(img.currentSrc||img.src);
   return {complete:img.complete,width:img.naturalWidth,height:img.naturalHeight,sha256:await hex(await response.arrayBuffer())};
  }));
  // Where the engine has WebCodecs image decoding, it also reports the animation's own frame count.
  let decoder=null;
  if(typeof ImageDecoder==="function"&&await ImageDecoder.isTypeSupported("image/gif")){
   const decoding=new ImageDecoder({data:stored,type:"image/gif"});
   try{await decoding.tracks.ready;await decoding.completed;const track=decoding.tracks.selectedTrack;decoder={frames:track.frameCount,animated:track.animated};}
   finally{decoding.close();}
  }
  return {mime:blob.type,bytes:stored.byteLength,sha256:await hex(stored),frames:frames(new Uint8Array(stored)),loaded,decoder};
 },{id:animatedId,alt});
}
async function expectAnimated(page,count){
 await expect(images(page)).toHaveCount(count);
 await expect.poll(()=>images(page).evaluateAll(list=>list.every(img=>img.complete&&img.naturalWidth===4&&img.naturalHeight===4))).toBe(true);
 const result=await proof(page);
 expect(result).toMatchObject({mime:"image/gif",bytes:animated.bytes.length,sha256:animated.sha256,frames:animated.frames});
 expect(result.loaded).toEqual(Array.from({length:count},()=>({complete:true,width:4,height:4,sha256:animated.sha256})));
 if(result.decoder)expect(result.decoder).toEqual({frames:animated.frames,animated:true});
 return result;
}
const gifRecord={asset:animatedId,mime:"image/gif",bytes:animated.bytes.length,width:4,height:4,status:"pending",attempts:0,storageRef:null,failure:null};

test("an animated GIF chosen as a file keeps its exact bytes through Undo, Redo and a checkpoint reopen",async({page},info)=>{
 await ready(page);
 const before=await state(page);
 await page.locator("#files").setInputFiles({name:"animated.gif",mimeType:"image/gif",buffer:animated.bytes});
 const inserted=await expectAnimated(page,1);
 const after=await state(page);
 expect(after.depth-before.depth).toBe(1);
 expect(after.document).toContain(animatedId);
 expect(after.records).toEqual([gifRecord]);

 await page.evaluate(()=>window.sdk.editor.execute({kind:"undo"}));
 await expect(images(page)).toHaveCount(0);
 expect((await state(page)).document).toBe(before.document);
 // Undo removes the image, not the retained bytes it can restore.
 expect((await state(page)).records).toEqual([gifRecord]);
 await page.evaluate(()=>window.sdk.editor.execute({kind:"redo"}));
 await expectAnimated(page,1);
 expect((await state(page)).document).toBe(after.document);

 const saved=await page.evaluate(()=>{window.sdk.save();return window.sdk.editor.checkpointJson();});
 await page.reload();
 await expect(page.locator("#ready")).toHaveText("Ready");
 const reopened=await expectAnimated(page,1);
 expect(await page.evaluate(()=>window.sdk.editor.checkpointJson())).toBe(saved);
 expect((await state(page)).records).toEqual([gifRecord]);
 // The reopened checkpoint keeps the insertion's history.
 await page.evaluate(()=>window.sdk.editor.execute({kind:"undo"}));
 await expect(images(page)).toHaveCount(0);
 expect((await state(page)).document).toBe(before.document);
 await page.evaluate(()=>window.sdk.editor.execute({kind:"redo"}));
 await expectAnimated(page,1);
 expect(await page.evaluate(()=>window.sdk.errors)).toEqual([]);
 await info.attach("installed-gif-file",{contentType:"application/json",body:JSON.stringify({
  format:"breditor/installed-gif-browser",formatVersion:1,engine:info.project.name,inserted,reopened})});
});

test("an animated GIF pasted and then dropped is stored once byte-exact and renders twice with one Undo step each",async({page})=>{
 await ready(page);
 const before=await state(page);
 expect(await deliver(page,"paste",animated)).toBe(true);
 await expectAnimated(page,1);
 const pasted=await state(page);
 expect(pasted.depth-before.depth).toBe(1);
 expect(await deliver(page,"drop",animated)).toBe(true);
 await expectAnimated(page,2);
 const dropped=await state(page);
 expect(dropped.depth-pasted.depth).toBe(1);
 // Both images bind the same content-addressed asset; the bytes are stored once.
 expect(dropped.document.split(animatedId).length-1).toBe(2);
 expect(dropped.records).toEqual([gifRecord]);

 await page.evaluate(()=>window.sdk.editor.execute({kind:"undo"}));
 await expectAnimated(page,1);
 expect((await state(page)).document).toBe(pasted.document);
 await page.evaluate(()=>window.sdk.editor.execute({kind:"undo"}));
 await expect(images(page)).toHaveCount(0);
 expect((await state(page)).document).toBe(before.document);
 await page.evaluate(()=>{window.sdk.editor.execute({kind:"redo"});window.sdk.editor.execute({kind:"redo"});});
 await expectAnimated(page,2);
 expect((await state(page)).document).toBe(dropped.document);

 const saved=await page.evaluate(()=>{window.sdk.save();return window.sdk.editor.checkpointJson();});
 await page.reload();
 await expect(page.locator("#ready")).toHaveText("Ready");
 await expectAnimated(page,2);
 expect(await page.evaluate(()=>window.sdk.editor.checkpointJson())).toBe(saved);
 expect(await page.evaluate(()=>window.sdk.errors)).toEqual([]);
});

for(const name of ["frame-bomb","pixel-bomb","oversized","truncated"]){
 const fixture=gifs[name];
 test(`the ${name} GIF is refused as ${fixture.reason} on file selection, paste and drop without storing anything`,async({page})=>{
  await ready(page);
  const before=await state(page),file=`${name}.gif`,status=page.locator("#editor .breditor-rich-status");
  // Typed refusal from the installed SDK's own insertion call.
  const typed=await page.evaluate(async({file,bytes})=>{
   const {editor,assets}=window.sdk;
   try{await editor.insertImageFiles(assets,[new File([new Uint8Array(bytes)],file,{type:"image/gif"})],{parent:{kind:"document"},before:null});return null;}
   catch(error){return {name:error.name,reason:error.reason,code:error.code,message:error.message,shown:editor.uiLocale().describe(error,"unexpected")};}
  },{file,bytes:[...fixture.bytes]});
  expect(typed).toEqual({name:"RichImageIngestError",reason:fixture.reason,code:`breditor_rich.image_ingest.${fixture.reason}`,
   message:developerMessage[fixture.reason].replace("RichImageIngestError: ",""),shown:shown[fixture.reason]});

  await page.locator("#files").setInputFiles({name:file,mimeType:"image/gif",buffer:fixture.bytes});
  await expect.poll(()=>page.evaluate(()=>window.sdk.errors)).toEqual([developerMessage[fixture.reason]]);
  for(const kind of ["paste","drop"]){
   await page.evaluate(()=>{window.sdk.editor.status.textContent="";});
   expect(await deliver(page,kind,{name:file,bytes:fixture.bytes})).toBe(true);
   // The editor status shows the localized catalog text, not the developer message.
   await expect(status).toHaveText(shown[fixture.reason]);
  }
  expect(await page.evaluate(()=>window.sdk.errors)).toEqual(Array.from({length:3},()=>developerMessage[fixture.reason]));
  await expect(page.locator(`#editor img[alt="${file}"]`)).toHaveCount(0);
  expect(await state(page)).toEqual(before);
 });
}

test("an animated GIF past the store's byte budget is refused as budget and leaves the document unchanged",async({page})=>{
 await ready(page);
 const before=await state(page);
 const result=await page.evaluate(async({bytes,budget})=>{
  const {editor,assets}=window.sdk,Store=assets.constructor;
  const tight=await Store.open("installed-gif-budget",{limits:{maxStoredBytes:budget}});
  try{
   await editor.insertImageFiles(tight,[new File([new Uint8Array(bytes)],"animated.gif",{type:"image/gif"})],{parent:{kind:"document"},before:null});
   return null;
  }catch(error){
   return {name:error.name,reason:error.reason,code:error.code,shown:editor.uiLocale().describe(error,"unexpected"),records:await tight.list()};
  }finally{tight.close();}
 },{bytes:[...animated.bytes],budget:animated.bytes.length-1});
 expect(result).toEqual({name:"RichImageIngestError",reason:"budget",code:"breditor_rich.image_ingest.budget",shown:shown.budget,records:[]});
 expect(await state(page)).toEqual(before);
 // The same bytes fit the editor's default store.
 await page.locator("#files").setInputFiles({name:"animated.gif",mimeType:"image/gif",buffer:animated.bytes});
 await expectAnimated(page,1);
 expect(await page.evaluate(()=>window.sdk.errors)).toEqual([]);
});
