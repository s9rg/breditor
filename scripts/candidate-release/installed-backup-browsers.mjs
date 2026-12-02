import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {chromium,firefox,webkit} from "playwright";

async function qualifyBrowser(browserType,wasmSha256,qualifyPage){
 // A fresh disk-backed profile exercises ordinary IndexedDB Blob storage.
 const directory=mkdtempSync(join(tmpdir(),"breditor-browser-backup-"));
 let context;
 try{
  context=await browserType.launchPersistentContext(directory,{headless:true});
  const browser=context.browser();
  assert.ok(browser);
  const page=context.pages()[0]??await context.newPage();
  page.setDefaultTimeout(20000);
  const errors=[],hashes=[];
  page.on("pageerror",error=>errors.push(String(error)));
  await page.route("**/*.wasm",async route=>{
   // Keep the served bytes before the browser can evict its response body.
   const response=await route.fetch();
   assert.equal(response.status(),200);
   const bytes=await response.body();
   hashes.push(createHash("sha256").update(bytes).digest("hex"));
   await route.fulfill({status:200,contentType:response.headers()["content-type"],body:bytes});
  });
  const result=await qualifyPage(page);
  assert.deepEqual(errors,[]);
  assert.ok(hashes.length>=result.minimumWasmReads,"Expected the installed runtime on initial load and reload");
  assert.deepEqual([...new Set(hashes)],[wasmSha256]);
  const {minimumWasmReads,...evidence}=result;
  return {browser:browser.version(),actualWasmSha256:wasmSha256,...evidence,pageErrors:errors};
 }finally{
  try{await context?.close();}finally{rmSync(directory,{recursive:true,force:true});}
 }
}

export async function qualifyInstalledBackupBrowsers(wasmSha256,qualifyPage){
 const browsers={};
 for(const [name,browserType] of Object.entries({chromium,firefox,webkit})){
  console.log("Checking installed storage in "+name);
  browsers[name]=await qualifyBrowser(browserType,wasmSha256,qualifyPage);
 }
 return browsers;
}
