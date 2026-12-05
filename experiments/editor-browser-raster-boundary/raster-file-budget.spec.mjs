import {expect,test} from "@playwright/test";
import {rasterFileBudgetWorkload} from "../editor-browser/relay-raster-workload.mjs";

const mimeType="image/png";
const acceptedName="raster-at-limit.png";

test("the installed owner stores a 10 MiB image and refuses the next byte",async({page,browser},info)=>{
 const {atLimit,oneOver}=rasterFileBudgetWorkload();
 expect([atLimit.bytes.length,oneOver.bytes.length]).toEqual([10_485_760,10_485_761]);
 await page.goto("/");
 await expect(page.locator("#ready")).toHaveText("Ready");
 expect(await page.evaluate(()=>window.sdk.assets.list())).toEqual([]);

 const fileInput=page.locator("#files");
 await fileInput.setInputFiles({name:acceptedName,mimeType,buffer:atLimit.bytes});
 const inserted=page.locator("#editor").getByRole("img",{name:acceptedName,exact:true});
 await expect(inserted).toBeVisible();
 await expect.poll(()=>inserted.evaluate(image=>[image.naturalWidth,image.naturalHeight]))
  .toEqual([atLimit.metadata.width,atLimit.metadata.height]);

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
 await expect.poll(()=>page.evaluate(()=>window.sdk.errors)).toEqual(["Error: Image exceeds the encoded file budget"]);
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
 await page.reload();
 await expect(page.locator("#ready")).toHaveText("Ready");
 await expect.poll(()=>inserted.evaluate(image=>[image.naturalWidth,image.naturalHeight]))
  .toEqual([atLimit.metadata.width,atLimit.metadata.height]);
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
});

function storageSnapshot(page){
 return page.evaluate(async()=>{
  const {editor,assets}=window.sdk;
  return {document:editor.view().documentJson,checkpoint:editor.checkpointJson(),records:await assets.list()};
 });
}
