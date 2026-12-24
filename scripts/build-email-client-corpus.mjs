#!/usr/bin/env node
/**
 * Build the email-client corpus from the current build (docs/EMAIL_CLIENT_QUALIFICATION.md).
 *
 *   node scripts/build-email-client-corpus.mjs [--out target/email-corpus] [--screenshots]
 *
 * Each corpus document is admitted by the real native V6 owner (the locally built Rust/Wasm runtime in
 * packages/breditor-experimental-rich-content/dist) and exported with `exportEmailHtml` from the
 * interchange sources. Output per document: `<id>.html` (images as files under images/) and `<id>.eml`
 * (images as inline cid: parts). Only the exporter's image `src` values are rewritten; the rest of the
 * markup is the exporter's exact output, recorded in `exported/<id>.html`.
 *
 * Nothing is sent. The messages use only example.com / example.org addresses.
 */
import {execFileSync} from "node:child_process";
import {existsSync,mkdirSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {basename,dirname,relative,resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {buildEml,contentId,corpusDocuments,corpusFormat,corpusImages,imageAsset,resultsTemplate,rewriteImageSources,sha256,substituteImages} from "./email-client-corpus.mjs";
import {makeTestPng} from "./test-raster.mjs";

const repository=resolve(dirname(fileURLToPath(import.meta.url)),"..");
const richPackage=resolve(repository,"packages/breditor-experimental-rich-content");

function argumentsOf(argv){
 const options={out:resolve(repository,"target/email-corpus"),screenshots:false};
 for(let index=0;index<argv.length;index++){
  if(argv[index]==="--out")options.out=resolve(argv[++index]??"");
  else if(argv[index]==="--screenshots")options.screenshots=true;
  else throw new Error(`Unknown argument ${JSON.stringify(argv[index])}`);
 }
 return options;
}
function git(...args){try{return execFileSync("git",args,{cwd:repository,encoding:"utf8"}).trim();}catch{return "";}}

/** Image bytes: two generated PNGs and the repository's three-frame GIF fixture. */
export function corpusImageBytes(){
 const bytes={hero:makeTestPng(560,200,"email corpus hero"),thumb:makeTestPng(120,120,"email corpus thumbnail"),
  animated:new Uint8Array(readFileSync(resolve(repository,"tests/fixtures/gif/animated.gif")))};
 return corpusImages.map(image=>Object.freeze({...image,bytes:bytes[image.id]}));
}

export async function loadRuntime(){
 const wasmJs=resolve(richPackage,"dist/breditor_wasm.js"),wasmBinary=resolve(richPackage,"dist/breditor_wasm_bg.wasm"),compiled=resolve(richPackage,"dist/browser");
 if(!existsSync(wasmJs)||!existsSync(wasmBinary)||!existsSync(compiled)){
  throw new Error("The rich runtime is not built. Run: node scripts/build-rich-runtime.mjs && npx tsc -p packages/breditor-browser/tsconfig.json && npx tsc -p packages/breditor-experimental-rich-content/tsconfig.json");
 }
 const wasm=await import(pathToFileURL(wasmJs).href);
 const bytes=readFileSync(wasmBinary);
 await wasm.default({module_or_path:bytes});
 const rich=await import(pathToFileURL(resolve(richPackage,"index.js")).href);
 const {rolldown}=await import("rolldown");
 // Third-party parsers stay external (css-tree reads its data files relative to itself) and load from node_modules.
 const bundle=await rolldown({input:resolve(repository,"packages/breditor-interchange/src/index.ts"),platform:"node",logLevel:"silent",external:/^(css-tree|parse5|markdown-it)(\/|$)/u});
 const bundled=resolve(repository,"target/email-corpus-build/interchange.bundle.mjs");
 mkdirSync(dirname(bundled),{recursive:true});
 await bundle.write({file:bundled,format:"esm"});await bundle.close();
 const interchange=await import(pathToFileURL(bundled).href);
 return {wasm,rich,interchange,runtimeSha256:sha256(bytes)};
}

/** Admit and export every corpus document with a fresh native V6 owner. */
export async function exportCorpus({wasm,rich,interchange},images){
 const {createRichInterchange,exportEmailHtml}=interchange;
 const profile=rich.compileStandardRichProfileV6(wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:11,schema:{name:"example/email-client-corpus",version:1},extensions:[]}));
 const {schema,schemaFingerprint}=profile.descriptor();
 const bindings=new Map(images.map(image=>[imageAsset(image.bytes),image]));
 const resolveImage=({src})=>{const image=images.find(entry=>src===`https://images.example.com/breditor-email-corpus/${entry.file}`);return image?{asset:imageAsset(image.bytes),generation:"1"}:undefined;};
 const exportImage=({asset})=>{const image=bindings.get(asset);return image?`https://images.example.com/breditor-email-corpus/${image.file}`:undefined;};
 const results=[];
 try{
  for(const document of corpusDocuments){
   const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":document.id},children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"original"},children:[]}]};
   const owner=profile.createDocumentEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root}));
   try{
    const adapter=createRichInterchange(owner,{resolveImage,exportImage});
    const imported=adapter.importHtml(substituteImages(document.html,images),{kind:"flow"});
    if(!imported.ok)throw new Error(`${document.id}: native admission refused the corpus HTML (${imported.error})`);
    const page={title:document.title,language:document.language,direction:document.direction};
    const email=exportEmailHtml(owner,imported.value.structuredJson,{exportImage,page,...(document.preset?{preset:document.preset}:{})});
    if(!email.ok)throw new Error(`${document.id}: exportEmailHtml failed (${email.error})`);
    results.push({document,html:email.value,text:imported.value.plainText,importLosses:imported.losses,exportLosses:email.losses});
   }finally{owner.dispose();}
  }
 }finally{profile.dispose();}
 return results;
}

/**
 * Re-import each exported page with `importHtmlPage` through a fresh native V6 owner (the same Rust
 * admission as the export) and export it again with the returned page metadata and preset. Returns per
 * document the re-import notices and whether the second export is byte-identical to the first.
 */
export function reimportCorpus({wasm,rich,interchange},images,exported){
 const {exportEmailHtml,importHtmlPage}=interchange;
 const profile=rich.compileStandardRichProfileV6(wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:11,schema:{name:"example/email-client-corpus",version:1},extensions:[]}));
 const {schema,schemaFingerprint}=profile.descriptor();
 const bindings=new Map(images.map(image=>[imageAsset(image.bytes),image]));
 const resolveImage=({src})=>{const image=images.find(entry=>src===`https://images.example.com/breditor-email-corpus/${entry.file}`);return image?{asset:imageAsset(image.bytes),generation:"1"}:undefined;};
 const exportImage=({asset})=>{const image=bindings.get(asset);return image?`https://images.example.com/breditor-email-corpus/${image.file}`:undefined;};
 const results=[];
 try{
  for(const {document,html} of exported){
   const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":document.id},children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"original"},children:[]}]};
   const owner=profile.createDocumentEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root}));
   try{
    const imported=importHtmlPage(owner,html,{resolveImage});
    if(!imported.ok){results.push({id:document.id,error:imported.error,losses:imported.losses.map(loss=>loss.code)});continue;}
    const {body,metadata,email}=imported.value;
    const again=exportEmailHtml(owner,body.structuredJson,{exportImage,page:metadata,...(email?{preset:email}:{})});
    results.push({id:document.id,losses:imported.losses.map(loss=>loss.code),same:again.ok&&again.value===html});
   }finally{owner.dispose();}
  }
 }finally{profile.dispose();}
 return results;
}

async function screenshots(out,files){
 let chromium;
 try{({chromium}=await import("playwright-core"));}catch{return {taken:false,reason:"playwright-core is not installed"};}
 let browser;
 try{browser=await chromium.launch();}catch{return {taken:false,reason:"No Playwright Chromium is installed (npx playwright install chromium)"};}
 try{
  mkdirSync(resolve(out,"reference"),{recursive:true});
  for(const [width,suffix] of [[800,"desktop"],[375,"phone"]]){
   const page=await browser.newPage({viewport:{width,height:800}});
   // Offline: only the corpus's own files load.
   await page.route("**/*",route=>route.request().url().startsWith("file:")?route.continue():route.abort());
   for(const file of files){await page.goto(pathToFileURL(resolve(out,file)).href);await page.screenshot({path:resolve(out,"reference",basename(file).replace(/\.html$/u,`.${suffix}.png`)),fullPage:true});}
   await page.close();
  }
  return {taken:true,engine:`chromium ${browser.version()}`};
 }finally{await browser.close();}
}

export async function main(argv){
 const options=argumentsOf(argv);
 const runtime=await loadRuntime();
 const images=corpusImageBytes();
 const exported=await exportCorpus(runtime,images);
 rmSync(options.out,{recursive:true,force:true});
 for(const directory of ["images","messages","pages","exported"])mkdirSync(resolve(options.out,directory),{recursive:true});
 const files={};
 const write=(path,content)=>{writeFileSync(resolve(options.out,path),content);files[path]=sha256(typeof content==="string"?Buffer.from(content,"utf8"):content);};
 for(const image of images)write(`images/${image.file}`,image.bytes);
 const documents=[];
 for(const {document,html,text,importLosses,exportLosses} of exported){
  write(`exported/${document.id}.html`,html);
  const page=rewriteImageSources(html,images,image=>`../images/${image.file}`);
  write(`pages/${document.id}.html`,page.html);
  const message=rewriteImageSources(html,images,image=>`cid:${contentId(image)}`);
  write(`messages/${document.id}.eml`,buildEml({id:document.id,subject:`Breditor email check ${document.id.slice(0,2)}: ${document.title}`,html:message.html,text,images:message.used}));
  documents.push({id:document.id,title:document.title,direction:document.direction,preset:document.preset??null,images:message.used.map(image=>image.file),
   importLosses,exportLosses,lookFor:document.lookFor});
 }
 const commit=git("rev-parse","HEAD"),dirty=git("status","--porcelain").length>0;
 const manifest={format:corpusFormat,formatVersion:1,
  build:{commit,dirty,richRuntimeSha256:runtime.runtimeSha256,exporter:"packages/breditor-interchange/src/index.ts exportEmailHtml",owner:"compileStandardRichProfileV6"},
  documents,files:Object.fromEntries(Object.entries(files).sort(([a],[b])=>a.localeCompare(b)))};
 const manifestText=JSON.stringify(manifest,null,1)+"\n";
 writeFileSync(resolve(options.out,"manifest.json"),manifestText);
 const manifestSha256=sha256(Buffer.from(manifestText,"utf8"));
 writeFileSync(resolve(options.out,"RESULTS.md"),resultsTemplate(manifestSha256));
 const shot=options.screenshots?await screenshots(options.out,documents.map(document=>`pages/${document.id}.html`)):{taken:false,reason:"run with --screenshots"};
 console.log(`Email corpus: ${relative(process.cwd(),options.out)||"."} (${documents.length} documents, manifest sha256:${manifestSha256})`);
 for(const document of documents){
  const losses=[...document.importLosses,...document.exportLosses];
  console.log(`  ${document.id}${losses.length?`  losses: ${losses.map(loss=>loss.code).join(", ")}`:""}`);
 }
 console.log(shot.taken?`Reference screenshots: reference/ (${shot.engine})`:`Reference screenshots skipped: ${shot.reason}`);
 if(dirty)console.log("Note: the working tree has uncommitted changes; the manifest records dirty: true.");
 return 0;
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 main(process.argv.slice(2)).then(code=>{process.exitCode=code;},error=>{console.error(error instanceof Error?error.message:error);process.exitCode=1;});
}
