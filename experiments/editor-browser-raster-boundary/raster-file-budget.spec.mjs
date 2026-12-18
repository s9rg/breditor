import {expect,test} from "@playwright/test";
import {createHash} from "node:crypto";
import {cpus,release,totalmem} from "node:os";
import {rasterFileBudgetWorkload} from "../editor-browser/relay-raster-workload.mjs";

const mimeType="image/png";
const acceptedName="raster-at-limit.png";

test("the installed owner stores a 10 MiB image and refuses the next byte",async({page,browser,baseURL},info)=>{
 const {atLimit,oneOver}=rasterFileBudgetWorkload();
 expect([atLimit.bytes.length,oneOver.bytes.length]).toEqual([10_485_760,10_485_761]);
 const timed=info.config.metadata.rasterFileTiming;
 const resources=[];
 if(timed){
  const origin=new URL(baseURL).origin;
  page.on("response",response=>{
   const url=new URL(response.url());
   if(response.ok()&&url.origin===origin&&(url.pathname==="/"||/\.(?:html|js|css|wasm)$/u.test(url.pathname))){
    resources.push({path:url.pathname,response});
   }
  });
  await page.addInitScript(acceptedName=>{
   const selector=`#editor figure[data-rich-image] img[alt=${JSON.stringify(acceptedName)}]`;
   const timing=window.rasterFileTiming={changeToCommitMs:null,navigationToImageLoadMs:null};
   document.addEventListener("change",event=>{
    const input=event.target;
    if(!(input instanceof HTMLInputElement)||input.id!=="files"||input.files?.[0]?.name!==acceptedName)return;
    const started=performance.now();
    const observer=new MutationObserver(()=>{
     if(!document.querySelector(selector))return;
     timing.changeToCommitMs=performance.now()-started;
     observer.disconnect();
    });
    observer.observe(document.querySelector("#editor"),{childList:true,subtree:true});
   },{capture:true});
   document.addEventListener("load",event=>{
    const image=event.target;
    if(image instanceof HTMLImageElement&&image.matches(selector))timing.navigationToImageLoadMs??=performance.now();
   },{capture:true});
  },acceptedName);
 }
 await page.goto("/");
 await expect(page.locator("#ready")).toHaveText("Ready");
 expect(await page.evaluate(()=>window.sdk.assets.list())).toEqual([]);

 const fileInput=page.locator("#files");
 await fileInput.setInputFiles({name:acceptedName,mimeType,buffer:atLimit.bytes});
 const inserted=page.locator("#editor").getByRole("img",{name:acceptedName,exact:true});
 await expect(inserted).toBeVisible();
 await expect.poll(()=>inserted.evaluate(image=>[image.naturalWidth,image.naturalHeight]))
  .toEqual([atLimit.metadata.width,atLimit.metadata.height]);
 const changeToCommitMs=timed?await page.evaluate(()=>window.rasterFileTiming.changeToCommitMs):undefined;
 if(timed)expect(changeToCommitMs).toBeGreaterThan(0);

 const accepted=await storageSnapshot(page);
 const retainedId=`sha256:${atLimit.metadata.sha256}`;
 expect(accepted.records).toEqual([{
  asset:retainedId,mime:mimeType,bytes:atLimit.metadata.encodedBytes,
  width:atLimit.metadata.width,height:atLimit.metadata.height,status:"pending",
  attempts:0,storageRef:null,failure:null,
 }]);
 expect(accepted.document).toContain(retainedId);
 expect(await page.evaluate(()=>window.sdk.errors)).toEqual([]);

 await fileInput.setInputFiles({name:"raster-one-over.png",mimeType,buffer:oneOver.bytes});
 await expect.poll(()=>page.evaluate(()=>window.sdk.errors)).toEqual(["RichImageIngestError: Image exceeds the encoded file budget"]);
 // The one-over file still decodes as an ordinary image. Its failure comes from the file size.
 const rejected=await fileInput.evaluate(async input=>{
  const [file]=input.files;
  const bitmap=await createImageBitmap(file);
  try{
   const hash=await crypto.subtle.digest("SHA-256",await file.arrayBuffer());
   return {width:bitmap.width,height:bitmap.height,encodedBytes:file.size,
    sha256:Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,"0")).join("")};
  }finally{bitmap.close();}
 });
 expect(rejected).toEqual(oneOver.metadata);
 expect(await storageSnapshot(page)).toEqual(accepted);
 await expect(page.locator("#editor").getByRole("img",{name:"raster-one-over.png",exact:true})).toHaveCount(0);

 await page.getByRole("button",{name:"Save exact session"}).click();
 const saved=await storageSnapshot(page);
 const initialResources=timed?await resourceHashes(resources.splice(0)):undefined;
 await page.reload();
 await expect(page.locator("#ready")).toHaveText("Ready");
 await expect.poll(()=>inserted.evaluate(image=>[image.naturalWidth,image.naturalHeight]))
  .toEqual([atLimit.metadata.width,atLimit.metadata.height]);
 const reopenedLoad=()=>page.evaluate(()=>window.rasterFileTiming.navigationToImageLoadMs??0);
 if(timed)await expect.poll(reopenedLoad).toBeGreaterThan(0);
 expect(await storageSnapshot(page)).toEqual(saved);
 const reopened=await page.evaluate(async id=>{
  const blob=await window.sdk.assets.blob(id);
  if(!blob)throw Error("Missing raster bytes after reopening the installed editor");
  const hash=await crypto.subtle.digest("SHA-256",await blob.arrayBuffer());
  return {mime:blob.type,bytes:blob.size,
   sha256:Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,"0")).join("")};
 },retainedId);
 expect(reopened).toEqual({mime:mimeType,bytes:atLimit.metadata.encodedBytes,sha256:atLimit.metadata.sha256});
 expect(await page.evaluate(()=>window.sdk.errors)).toEqual([]);

 await info.attach("installed-raster-file-boundary",{contentType:"application/json",body:JSON.stringify({
  format:"breditor/installed-raster-file-boundary",formatVersion:1,
  engine:info.project.name,browser:browser.version(),atLimit:atLimit.metadata,oneOver:rejected,
  reopened,checkpointUnchangedAfterRefusal:true,assetRecordsUnchangedAfterRefusal:true,
 })});
 if(timed){
  const reopenedResources=await resourceHashes(resources);
  expect(reopenedResources).toEqual(initialResources);
  const runtime=initialResources.find(({path})=>path.endsWith(".wasm"));
  expect(runtime?.sha256).toMatch(/^[0-9a-f]{64}$/u);
  const processors=cpus();
  await info.attach("installed-raster-file-timing",{contentType:"application/json",body:JSON.stringify({
   format:"breditor/installed-raster-file-timing",formatVersion:1,
   engine:info.project.name,browser:browser.version(),trial:info.repeatEachIndex+1,
   host:{platform:process.platform,arch:process.arch,cpu:processors[0]?.model??"unknown",logicalCpus:processors.length,
    memoryBytes:totalmem(),osRelease:release()},
   image:atLimit.metadata,changeToCommitMs,navigationToImageLoadMs:await reopenedLoad(),
   wasmSha256:runtime.sha256,served:initialResources,
  })});
 }
});

async function resourceHashes(resources){
 const entries=await Promise.all(resources.map(async({path,response})=>({path,
  sha256:createHash("sha256").update(await response.body()).digest("hex")})));
 return entries.sort((left,right)=>left.path.localeCompare(right.path));
}

function storageSnapshot(page){
 return page.evaluate(async()=>{
  const {editor,assets}=window.sdk;
  return {document:editor.view().documentJson,checkpoint:editor.checkpointJson(),records:await assets.list()};
 });
}
