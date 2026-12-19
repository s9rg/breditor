// Real-browser GIF runs for the remaining raster paths of the clean installed editor consumer: Image from URL, the
// CKBox, CKFinder and Uploadcare pickers, and the HTTP and Uploadcare upload adapters. Image hosts are routed in the
// browser and the upload services are a local loopback mock started here; nothing reaches a real provider.
// Fixtures come from scripts/generate-gif-fixtures.mjs; DOCX import of GIF runs in experiments/rich-browser.
import {test,expect} from "@playwright/test";
import {createHash} from "node:crypto";
import {once} from "node:events";
import {createServer} from "node:http";
import {gifFrameCount,readGifFixtures} from "../../scripts/generate-gif-fixtures.mjs";
import {retainRichStartupFailures} from "./rich-startup-diagnostics.mjs";

retainRichStartupFailures(test);
const {animated}=readGifFixtures(),animatedId=`sha256:${animated.sha256}`;
const sha256=bytes=>createHash("sha256").update(bytes).digest("hex");

async function ready(page,path="/"){await page.goto(path);await expect(page.locator("#ready")).toHaveText("Ready");}
const state=page=>page.evaluate(async()=>{const {editor,assets}=window.sdk,view=editor.view();
 return {document:view.documentJson,depth:view.undoDepth,records:await assets.list()};});

/** The original bytes: same SHA-256 and all three frames, not a flattened still. */
function expectAnimatedBytes(bytes){
 const buffer=Buffer.from(bytes);
 expect({sha256:sha256(buffer),bytes:buffer.length,frames:gifFrameCount(buffer)}).toEqual({sha256:animated.sha256,bytes:animated.bytes.length,frames:animated.frames});
}

/** Stored bytes, what every rendered <img alt=…> loaded and, where WebCodecs decodes images, the animation's frames. */
async function expectStoredAnimation(page,alt,count){
 const images=page.locator(`#editor img[alt=${JSON.stringify(alt)}]`);
 await expect(images).toHaveCount(count);
 await expect.poll(()=>images.evaluateAll(list=>list.every(img=>img.complete&&img.naturalWidth===4&&img.naturalHeight===4))).toBe(true);
 const result=await page.evaluate(async({id,alt})=>{
  const blob=await window.sdk.assets.blob(id);
  if(!blob)throw Error("Missing stored GIF bytes");
  const stored=await blob.arrayBuffer();
  const rendered=[...document.querySelectorAll(`#editor img[alt=${JSON.stringify(alt)}]`)];
  const loaded=await Promise.all(rendered.map(async img=>[...new Uint8Array(await (await fetch(img.currentSrc||img.src)).arrayBuffer())]));
  let decoder=null;
  if(typeof ImageDecoder==="function"&&await ImageDecoder.isTypeSupported("image/gif")){
   const decoding=new ImageDecoder({data:stored,type:"image/gif"});
   try{await decoding.tracks.ready;await decoding.completed;const track=decoding.tracks.selectedTrack;decoder={frames:track.frameCount,animated:track.animated};}
   finally{decoding.close();}
  }
  return {mime:blob.type,stored:[...new Uint8Array(stored)],loaded,decoder};
 },{id:animatedId,alt});
 expect(result.mime).toBe("image/gif");
 expectAnimatedBytes(result.stored);
 expect(result.loaded).toHaveLength(count);
 for(const bytes of result.loaded)expectAnimatedBytes(bytes);
 if(result.decoder)expect(result.decoder).toEqual({frames:animated.frames,animated:true});
}

/**
 * Publish the stored document with the installed static renderer and load what it wrote. `resolve` is the host's
 * asset lookup, given the stored record: "data" embeds the stored bytes, "receipt" maps an upload receipt to the
 * mock service's delivery URL.
 */
async function expectStaticExport(page,alt,resolve,origin){
 const result=await page.evaluate(async({id,alt,resolve,origin})=>{
  const {editor,assets,renderStaticDocument,createHttpAssetUploadAdapter}=window.sdk;
  const record=await assets.get(id),bytes=new Uint8Array(await (await assets.blob(id)).arrayBuffer());
  let url;
  if(resolve==="data")url=`data:image/gif;base64,${btoa(Array.from(bytes,byte=>String.fromCharCode(byte)).join(""))}`;
  else if(record.storageRef.startsWith("uploadcare:"))url=`${origin}/${record.storageRef.slice("uploadcare:".length)}/`;
  else url=`${origin}/files/${createHttpAssetUploadAdapter({endpoint:`${origin}/upload`}).readReceipt(record).binding}`;
  const host=document.createElement("article");
  host.innerHTML=renderStaticDocument(editor.view().documentJson,{resolveAsset:binding=>binding.asset===id?url:undefined});
  document.body.append(host);
  try{
   const images=[...host.querySelectorAll(`img[alt=${JSON.stringify(alt)}]`)];
   await Promise.all(images.map(img=>img.decode()));
   const loaded=await Promise.all(images.map(async img=>[...new Uint8Array(await (await fetch(img.src)).arrayBuffer())]));
   return {sources:images.map(img=>img.getAttribute("src")===url),sizes:images.map(img=>[img.naturalWidth,img.naturalHeight]),loaded,
    srcsets:images.filter(img=>img.hasAttribute("srcset")).length};
  }finally{host.remove();}
 },{id:animatedId,alt,resolve,origin});
 expect(result.sources).toEqual([true]);
 expect(result.sizes).toEqual([[4,4]]);
 // A GIF is never given resized (still) renditions.
 expect(result.srcsets).toBe(0);
 expectAnimatedBytes(result.loaded[0]);
}

/** Route the allowlisted image host to the animated GIF, recording each request. */
async function routeImages(page){
 const requests=[];
 await page.route("https://images.example.test/**",route=>{
  requests.push(route.request().url());
  return route.fulfill({headers:{"access-control-allow-origin":"*"},contentType:"image/gif",body:animated.bytes});
 });
 return requests;
}

async function reopen(page,path){
 const saved=await page.evaluate(()=>{window.sdk.save();return window.sdk.editor.checkpointJson();});
 await page.reload();
 await expect(page.locator("#ready")).toHaveText("Ready");
 expect(page.url()).toContain(path);
 expect(await page.evaluate(()=>window.sdk.editor.checkpointJson())).toBe(saved);
}

const formRecord={asset:animatedId,mime:"image/gif",bytes:animated.bytes.length,width:4,height:4,status:"pending",attempts:0,storageRef:null,failure:null};

test("Image from URL loads an animated GIF byte-exact as one Undo step and keeps it through a checkpoint reopen and static export",async({page})=>{
 const path="/?image-url=1",url="https://images.example.test/media/animated.gif";
 const requests=await routeImages(page);
 await ready(page,path);
 const before=await page.evaluate(async()=>{const {editor,range}=window.sdk;editor.execute({kind:"setSelection",selection:range("p",1)});
  const view=editor.view();return {document:view.documentJson,depth:view.undoDepth};});
 await page.locator('#editor [data-rich-control="image-url"] summary').click();
 await page.locator('#editor [data-rich-field="image-url-url"]').fill(url);
 await page.locator('#editor [data-rich-field="image-url-alt"]').fill("Animated from URL");
 await page.locator('#editor [data-rich-action="image-url"]').click();
 await expect(page.locator("#editor .breditor-rich-status")).toHaveText("Image inserted.");
 await expectStoredAnimation(page,"Animated from URL",1);
 const after=await state(page);
 expect(requests).toEqual([url]);
 expect(after.depth-before.depth).toBe(1);
 expect(after.document).toContain(animatedId);
 expect(after.document).not.toContain("images.example.test");
 expect(after.records).toEqual([formRecord]);

 await page.evaluate(()=>window.sdk.editor.execute({kind:"undo"}));
 expect((await state(page)).document).toBe(before.document);
 await page.evaluate(()=>window.sdk.editor.execute({kind:"redo"}));
 expect((await state(page)).document).toBe(after.document);
 await reopen(page,path);
 await expectStoredAnimation(page,"Animated from URL",1);
 expect(requests).toEqual([url]);
 await expectStaticExport(page,"Animated from URL","data");
 expect(await page.evaluate(()=>window.sdk.errors)).toEqual([]);
});

const pickerUrl={
 ckbox:"https://images.example.test/picked/animated.gif",
 ckfinder:"https://images.example.test/picked/animated.gif",
 uploadcare:"https://images.example.test/00000000-0000-4000-8000-000000000002/",
};
for(const provider of ["ckbox","ckfinder","uploadcare"]){
 test(`the ${provider} picker stages an animated GIF address and Apply stores the original bytes once`,async({page})=>{
  const path=`/?image-url=1&picker=${provider}`;
  const requests=await routeImages(page);
  await ready(page,path);
  const before=await page.evaluate(()=>{const {editor,range}=window.sdk;editor.execute({kind:"setSelection",selection:range("p",1)});
   return editor.view().undoDepth;});
  const panel=page.locator('#editor [data-rich-control="image-url"]');
  await panel.locator("summary").click();
  await panel.getByRole("button",{name:"Choose image"}).click();
  await expect(page.locator('#editor [data-rich-field="image-url-url"]')).toHaveValue(pickerUrl[provider]);
  // Choosing only stages the address for review: nothing is fetched or stored yet.
  expect(requests).toEqual([]);
  expect((await state(page)).records).toEqual([]);
  await page.locator('#editor [data-rich-field="image-url-alt"]').fill(`Picked by ${provider}`);
  await page.locator('#editor [data-rich-action="image-url"]').click();
  await expect(page.locator("#editor .breditor-rich-status")).toHaveText("Image inserted.");
  await expectStoredAnimation(page,`Picked by ${provider}`,1);
  const after=await state(page);
  expect(requests).toEqual([pickerUrl[provider]]);
  expect(after.depth-before).toBe(1);
  expect(after.document).toContain(animatedId);
  expect(after.document).not.toContain("images.example.test");
  expect(after.records).toEqual([formRecord]);
  await reopen(page,path);
  await expectStoredAnimation(page,`Picked by ${provider}`,1);
  await expectStaticExport(page,`Picked by ${provider}`,"data");
  expect(await page.evaluate(()=>window.sdk.errors)).toEqual([]);
 });
}

/** A loopback stand-in for a host upload route and the Uploadcare Upload API, with CORS for the editor origin. */
async function uploadService(){
 const files=new Map(),requests=[],service={files,requests,failures:0};
 const uploadcareFile="00000000-0000-4000-8000-0000000000a1";
 const server=createServer(async(request,response)=>{
  const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"GET, POST","Access-Control-Allow-Headers":"*"};
  const json=(status,value)=>{const body=Buffer.from(JSON.stringify(value));response.writeHead(status,{...cors,"Content-Type":"application/json","Content-Length":body.length});response.end(body);};
  if(request.method==="OPTIONS"){response.writeHead(204,cors);response.end();return;}
  if(request.method==="GET"&&files.has(request.url)){
   const bytes=files.get(request.url);
   response.writeHead(200,{...cors,"Content-Type":"image/gif","Content-Length":bytes.length,"Cache-Control":"no-store"});
   response.end(bytes);
   return;
  }
  if(request.method!=="POST"||!["/upload","/base/"].includes(request.url)){response.writeHead(404,cors);response.end();return;}
  const chunks=[];
  for await(const chunk of request)chunks.push(chunk);
  const form=await new Request("http://upload.invalid/",{method:"POST",headers:{"content-type":request.headers["content-type"]},body:Buffer.concat(chunks)}).formData();
  const file=form.get("file"),bytes=Buffer.from(await file.arrayBuffer());
  requests.push({path:request.url,fields:[...form.keys()].sort(),asset:form.get("asset"),store:form.get("UPLOADCARE_STORE"),name:file.name,type:file.type,
   sha256:sha256(bytes),frames:gifFrameCount(bytes),cookie:request.headers.cookie??null});
  if(service.failures>0){service.failures-=1;json(503,{error:"unavailable"});return;}
  if(request.url==="/upload"){
   const binding=`gif-${sha256(bytes).slice(0,16)}`;
   files.set(`/files/${binding}`,bytes);
   // A service may offer resized renditions; for a GIF the adapter must keep only the original.
   json(200,{asset:form.get("asset"),binding,renditions:[{url:"https://cdn.example.test/gif/320.png",width:320}]});
  }else{
   files.set(`/${uploadcareFile}/`,bytes);
   json(200,{file:uploadcareFile});
  }
 });
 server.listen(0,"127.0.0.1");
 await once(server,"listening");
 service.origin=`http://127.0.0.1:${server.address().port}`;
 service.close=()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);});
 return service;
}

/** Flush the editor's durable queue through the named adapter, created in the page against the mock service. */
function flush(page,adapter,origin){
 return page.evaluate(async({adapter,origin})=>{
  const {assets,createHttpAssetUploadAdapter,createUploadcareAssetUploader}=window.sdk;
  const uploader=adapter==="http"?createHttpAssetUploadAdapter({endpoint:`${origin}/upload`,allowRenditionUrl:()=>true}).upload
   :createUploadcareAssetUploader(async({asset,formData,signal})=>{
    const response=await fetch(`${origin}/base/`,{method:"POST",body:formData,signal,credentials:"omit"});
    if(!response.ok)throw Error("The Uploadcare mock refused the upload");
    return {asset,response:await response.json()};
   });
  await assets.flush(uploader);
  return assets.list();
 },{adapter,origin});
}

for(const adapter of ["http","uploadcare"]){
 test(`the ${adapter==="http"?"HTTP":"Uploadcare"} upload adapter sends the original animated GIF, retries a failed upload and publishes the original`,async({page})=>{
  const service=await uploadService();
  try{
   await ready(page);
   const before=await state(page);
   await page.locator("#files").setInputFiles({name:"animated.gif",mimeType:"image/gif",buffer:animated.bytes});
   await expectStoredAnimation(page,"animated.gif",1);
   const inserted=await state(page);
   expect(inserted.depth-before.depth).toBe(1);
   expect(inserted.records).toEqual([formRecord]);

   service.failures=1;
   const failed=await flush(page,adapter,service.origin);
   expect(failed).toEqual([{...formRecord,status:"failed",attempts:1,failure:"upload_failed"}]);
   await page.evaluate(id=>window.sdk.assets.retry(id),animatedId);
   const uploaded=await flush(page,adapter,service.origin);
   const sent={path:adapter==="http"?"/upload":"/base/",fields:adapter==="http"?["asset","file"]:["UPLOADCARE_STORE","file"],
    asset:adapter==="http"?animatedId:null,store:adapter==="http"?null:"1",name:"image.gif",type:"image/gif",
    sha256:animated.sha256,frames:animated.frames,cookie:null};
   // Both attempts carried the original bytes with all three frames.
   expect(service.requests).toEqual([sent,sent]);
   expect(uploaded).toHaveLength(1);
   expect({...uploaded[0],storageRef:typeof uploaded[0].storageRef}).toEqual({...formRecord,status:"uploaded",attempts:2,storageRef:"string"});
   if(adapter==="uploadcare")expect(uploaded[0].storageRef).toBe("uploadcare:00000000-0000-4000-8000-0000000000a1");
   else{
    const receipt=await page.evaluate(({record,origin})=>window.sdk.createHttpAssetUploadAdapter({endpoint:`${origin}/upload`,allowRenditionUrl:()=>true}).readReceipt(record),
     {record:uploaded[0],origin:service.origin});
    // The offered PNG rendition is validated but not recorded: the GIF keeps only its animated original.
    expect(receipt).toEqual({asset:animatedId,binding:`gif-${animated.sha256.slice(0,16)}`,renditions:[]});
   }
   expect([...service.files.values()].map(bytes=>sha256(bytes))).toEqual([animated.sha256]);
   // Uploading does not edit the document.
   expect((await state(page)).document).toBe(inserted.document);

   await reopen(page,"/");
   await expectStoredAnimation(page,"animated.gif",1);
   expect((await state(page)).records).toEqual(uploaded);
   await expectStaticExport(page,"animated.gif","receipt",service.origin);
   expect(await page.evaluate(()=>window.sdk.errors)).toEqual([]);
  }finally{await service.close();}
 });
}
