/**
 * Self-hostable PDF and legacy Word (.doc) conversion (owner decision 2026-12-10; docs/DOCUMENT_CONVERSION.md,
 * "PDF and .doc export"). Both run server-side or as a command-line tool, never in the browser bundle:
 *
 * - PDF: the static print HTML (`renderStaticDocument(root, {print})` from @breditor/editor/static, the same
 *   stylesheet the print qualification measures) printed by headless Chromium (Playwright) with the document's
 *   `@page` size and margins. The page loads with JavaScript disabled and every network request refused, so
 *   only the inert markup and the `data:` image URLs the host resolves are rendered.
 * - .doc: the DOCX export (`exportDocx`) converted by LibreOffice (`soffice --headless --convert-to doc`) in
 *   a separate process with a fresh, throwaway user profile. The result must be an OLE2 compound file.
 *
 * Usage: node scripts/convert-document.mjs pdf|doc <document.json> <output> [--size A4|Letter] [--soffice path]
 * Library use: `await convertToPdf(documentJson, options)` / `await convertToDoc(documentJson, options)`.
 * The packages must be built first (`npm run build` in packages/breditor-editor's dependencies and
 * packages/breditor-interchange); images resolve through the host's `image(binding)` lookup only.
 */
import {execFile} from "node:child_process";
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {promisify} from "node:util";

const run=promisify(execFile);
const root=new URL("../",import.meta.url);
const load=path=>import(new URL(path,root).href);
const escape=value=>String(value).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"})[c]);

/** The canonical root element of a document JSON string (a bare root, `{root}`, `{document:{root}}` or a full envelope). */
function documentRoot(documentJson){
  const value=JSON.parse(documentJson);
  const found=value?.kind==="element"?value:value?.root??value?.document?.root;
  if(found?.kind!=="element"||found.type!=="breditor/document")throw new TypeError("Expected a breditor document");
  return found;
}
/** PNG, JPEG or GIF bytes → a `data:` URL; anything else stays unresolved. */
function dataUrl(bytes){
  if(!(bytes instanceof Uint8Array))return undefined;
  const type=bytes[0]===0x89&&bytes[1]===0x50?"image/png":bytes[0]===0xff&&bytes[1]===0xd8?"image/jpeg":bytes[0]===0x47&&bytes[1]===0x49?"image/gif":undefined;
  return type&&`data:${type};base64,${Buffer.from(bytes).toString("base64")}`;
}

/**
 * Prints the document to PDF bytes. Options: `print` (RichPrintOptions: size, orientation, margin, runningHeader,
 * pageNumbers; default A4 portrait, normal margins), `title`, `language` (BCP 47, default "en"),
 * `image(binding)` → PNG/JPEG/GIF bytes, `timeoutMs` (default 60000). Returns {pdf, report} where `report` is the
 * static renderer's report of skipped, hidden and unresolved content.
 */
export async function convertToPdf(documentJson,options={}){
  const {renderStaticDocumentWithReport}=await load("packages/breditor-editor/dist/static_document.js");
  const print=options.print??{size:"A4",margin:"normal"};
  const {html,report}=renderStaticDocumentWithReport(documentRoot(documentJson),{print,resolveAsset:binding=>options.image?dataUrl(options.image({asset:binding.asset,generation:binding.generation})):undefined});
  const page=`<!doctype html><html lang="${escape(options.language??"en")}"><head><meta charset="utf-8"><title>${escape(options.title??"")}</title></head><body style="margin:0">${html}</body></html>`;
  const {chromium}=await import("@playwright/test");
  const browser=await chromium.launch();
  try{
    const context=await browser.newContext({javaScriptEnabled:false,offline:true});
    await context.route("**/*",route=>route.abort());
    const tab=await context.newPage();
    await tab.setContent(page,{waitUntil:"load",timeout:options.timeoutMs??60000});
    const pdf=await tab.pdf({preferCSSPageSize:true,printBackground:true,tagged:true,outline:true});
    return {pdf:new Uint8Array(pdf),report};
  }finally{await browser.close();}
}

/** LibreOffice's `soffice` binary: the option, $BREDITOR_SOFFICE, the macOS app bundle, or `soffice` on PATH. */
export function sofficePath(option){
  return option??process.env["BREDITOR_SOFFICE"]??(existsSync("/Applications/LibreOffice.app/Contents/MacOS/soffice")?"/Applications/LibreOffice.app/Contents/MacOS/soffice":"soffice");
}
/** Runs one LibreOffice conversion in a fresh profile; returns the output file's bytes. */
export async function libreOfficeConvert(input,filter,extension,options={}){
  const work=mkdtempSync(join(tmpdir(),"breditor-soffice-"));
  try{
    const source=join(work,`document.${input.extension}`);writeFileSync(source,input.bytes);
    await run(sofficePath(options.soffice),["--headless","--norestore","--nolockcheck",`-env:UserInstallation=${pathToFileURL(join(work,"profile")).href}`,"--convert-to",filter,"--outdir",join(work,"out"),source],{timeout:options.timeoutMs??120000});
    const output=join(work,"out",`document.${extension}`);
    if(!existsSync(output))throw Error(`LibreOffice wrote no ${extension} file`);
    return new Uint8Array(readFileSync(output));
  }finally{rmSync(work,{recursive:true,force:true});}
}
/**
 * Converts the document to a Word 97-2003 .doc through the DOCX export and LibreOffice. Options: the DOCX export
 * options (`image`, `title`, `language`, …), `soffice`, `timeoutMs`. Returns {doc, losses} with the DOCX export's
 * losses; LibreOffice's own approximations are not reported (docs/DOCUMENT_CONVERSION.md).
 */
export async function convertToDoc(documentJson,options={}){
  const {exportDocx}=await load("packages/breditor-interchange/dist/docx.js");
  const {soffice,timeoutMs,...docxOptions}=options;
  const docx=exportDocx(documentJson,docxOptions);
  if(!docx.ok)throw Error(`DOCX export failed: ${docx.error}`);
  const doc=await libreOfficeConvert({bytes:docx.value,extension:"docx"},'doc:MS Word 97',"doc",{soffice,timeoutMs});
  if(!(doc[0]===0xd0&&doc[1]===0xcf&&doc[2]===0x11&&doc[3]===0xe0))throw Error("LibreOffice output is not an OLE2 compound file");
  return {doc,losses:docx.losses};
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const [format,input,output,...rest]=process.argv.slice(2);
  const flag=name=>{const i=rest.indexOf(name);return i<0?undefined:rest[i+1];};
  if(!["pdf","doc"].includes(format)||!input||!output){console.error("usage: node scripts/convert-document.mjs pdf|doc <document.json> <output> [--size A4|Letter] [--soffice path]");process.exit(2);}
  const json=readFileSync(input,"utf8");
  if(format==="pdf"){const {pdf,report}=await convertToPdf(json,{print:{size:flag("--size")??"A4",margin:"normal"}});writeFileSync(output,pdf);console.log(`PDF ${pdf.length} bytes; unresolved images ${report.images.filter(i=>i.state!=="ready").length}`);}
  else{const {doc,losses}=await convertToDoc(json,{soffice:flag("--soffice")});writeFileSync(output,doc);console.log(`DOC ${doc.length} bytes; DOCX losses ${JSON.stringify(losses)}`);}
}
