/**
 * Conformance check for the document-conversion outputs (docs/DOCUMENT_CONVERSION.md, "Conformance checks").
 * The fixture is scripts/conversion-fixture-document.mjs (canonical rich V4 blocks from the Rust export goldens).
 *
 * 1. EPUB: `exportEpub` output passes W3C EPUBCheck with no fatal error, error or warning.
 * 2. ODT: content.xml, styles.xml, meta.xml and settings.xml (when present) validate against the OASIS ODF 1.3
 *    RELAX NG schema, and META-INF/manifest.xml against the ODF 1.3 manifest schema (jing, from EPUBCheck's lib).
 * 3. LibreOffice Writer opens the DOCX and ODT exports and the .doc conversion: each is converted to text in a
 *    fresh profile and must contain every paragraph of the fixture.
 * 4. PDF: `convertToPdf` output (headless Chromium over the static print HTML) prints A4 pages containing every
 *    word of every paragraph (see missingWords for the text-extraction tolerance).
 * 5. `--capture`: LibreOffice Writer re-saves the DOCX export as DOCX; the file it wrote is stored as
 *    packages/breditor-interchange/tests/fixtures/captured/libreoffice-writer.docx for the import tests.
 *
 * Tools come from explicit paths, never from the working directory: $BREDITOR_JAVA (a java binary),
 * $BREDITOR_EPUBCHECK (the epubcheck.jar of an unpacked release; its lib/ supplies jing), $BREDITOR_ODF_SCHEMAS
 * (a directory holding OpenDocument-v1.3-schema.rng and OpenDocument-v1.3-manifest-schema.rng) and LibreOffice
 * (scripts/convert-document.mjs sofficePath). Writes the receipt to target/document-conversion.json.
 */
import assert from "node:assert/strict";
import {execFileSync,spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync,existsSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname,join} from "node:path";
import {fileURLToPath} from "node:url";
import {conversionDocument,conversionRoot,fixturePng} from "./conversion-fixture-document.mjs";
import {convertToDoc,convertToPdf,libreOfficeConvert,sofficePath} from "./convert-document.mjs";

const repo=join(dirname(fileURLToPath(import.meta.url)),"..");
const need=name=>{const value=process.env[name];assert.ok(value&&existsSync(value),`${name} must name an existing path`);return value;};
const java=need("BREDITOR_JAVA"),epubcheckJar=need("BREDITOR_EPUBCHECK"),schemas=need("BREDITOR_ODF_SCHEMAS"),soffice=sofficePath();
const capture=process.argv.includes("--capture");
const {exportDocx}=await import("../packages/breditor-interchange/dist/docx.js");
const {exportOdt}=await import("../packages/breditor-interchange/dist/odt.js");
const {exportEpub}=await import("../packages/breditor-interchange/dist/epub.js");
const sha256=bytes=>createHash("sha256").update(bytes).digest("hex");
const ok=(result,label)=>{assert.ok(result.ok,`${label} export failed: ${result.error}`);return result.value;};
const image=()=>fixturePng();
const work=mkdtempSync(join(tmpdir(),"breditor-conversion-check-"));
const receipt={format:"breditor/document-conversion-check",formatVersion:1,date:new Date().toISOString().slice(0,10),
  tools:{java:spawnSync(java,["-version"],{encoding:"utf8"}).stderr.trim().split("\n")[0],
    epubcheck:execFileSync(java,["-jar",epubcheckJar,"--version"],{encoding:"utf8"}).trim().split("\n")[0],
    libreoffice:execFileSync(soffice,["--version"],{encoding:"utf8"}).trim()},results:{}};

/** Every paragraph-like block's text (code blocks line by line), whitespace-normalized. */
const flat=text=>text.normalize("NFC").replace(/[­​]/g,"").replace(/\s+/g," ").trim();
function paragraphs(node,out=[]){
  if(node.kind!=="element")return out;
  if(["breditor/paragraph","breditor/heading","breditor/code-block"].includes(node.type)){
    const text=node.children.filter(c=>c.kind==="text").map(c=>c.text).join("");
    for(const line of node.type==="breditor/code-block"?text.split("\n"):[text])if(flat(line))out.push(flat(line));
    return out;
  }
  for(const child of node.children)paragraphs(child,out);return out;
}
const expected=paragraphs(conversionRoot());
function missing(text){const haystack=flat(text);return expected.filter(p=>!haystack.includes(p));}
/**
 * PDF text is read back from glyphs, which is lossy in two documented ways: right-to-left runs come back in visual
 * order and a ZWJ emoji sequence comes back as its single ligature glyph. A paragraph is present when each of its
 * words (ZWJ sequences excepted) appears in the page text with whitespace removed.
 */
function missingWords(text){const haystack=text.normalize("NFC").replace(/\s+/g,"");return expected.filter(p=>p.split(" ").some(word=>!word.includes("\u200d")&&!haystack.includes(word)));}
const unzip=(file,entry)=>execFileSync("/usr/bin/unzip",["-p",file,entry],{maxBuffer:64<<20});
const entries=file=>execFileSync("/usr/bin/unzip",["-Z1",file],{encoding:"utf8"}).trim().split("\n");

try{
  const documentJson=conversionDocument();
  // 1. EPUBCheck.
  const epub=ok(exportEpub(documentJson,{title:"Breditor conversion fixture",language:"en",identifier:"urn:uuid:7d3c1c3e-2b1a-4f5e-9a59-0c7e3b6f2d10",modified:"2026-01-01T00:00:00Z",image}),"EPUB");
  const epubFile=join(work,"fixture.epub"),epubReport=join(work,"epubcheck.json");writeFileSync(epubFile,epub);
  try{execFileSync(java,["-jar",epubcheckJar,epubFile,"--json",epubReport],{stdio:"pipe"});}catch{/* a failing check exits non-zero; the report decides */}
  const messages=JSON.parse(readFileSync(epubReport,"utf8")).messages.filter(m=>["FATAL","ERROR","WARNING"].includes(m.severity)).map(m=>`${m.severity} ${m.ID} ${m.message} ${m.locations?.[0]?.path??""}`);
  receipt.results.epub={sha256:sha256(epub),bytes:epub.length,messages};
  assert.deepEqual(messages,[],"EPUBCheck reported problems");

  // 2. ODF 1.3 RELAX NG.
  const odt=ok(exportOdt(documentJson,{image,title:"Breditor conversion fixture",language:"en-US",pageSize:"a4"}),"ODT");
  const odtFile=join(work,"fixture.odt");writeFileSync(odtFile,odt);
  const jing=(schema,xml)=>{const file=join(work,`check-${createHash("sha1").update(xml).digest("hex")}.xml`);writeFileSync(file,xml);
    try{execFileSync(java,["-cp",join(dirname(epubcheckJar),"lib","*"),"com.thaiopensource.relaxng.util.Driver","-i",join(schemas,schema),file],{encoding:"utf8",stdio:"pipe"});return [];}
    catch(error){return String(error.stdout||error.message).trim().split("\n").map(line=>line.replace(file,""));}};
  const parts=entries(odtFile),odf={};
  for(const part of ["content.xml","styles.xml","meta.xml","settings.xml"])if(parts.includes(part))odf[part]=jing("OpenDocument-v1.3-schema.rng",unzip(odtFile,part));
  odf["META-INF/manifest.xml"]=jing("OpenDocument-v1.3-manifest-schema.rng",unzip(odtFile,"META-INF/manifest.xml"));
  receipt.results.odt={sha256:sha256(odt),bytes:odt.length,schema:odf};
  for(const [part,errors] of Object.entries(odf))assert.deepEqual(errors,[],`${part} is not valid ODF 1.3`);

  // 3. LibreOffice opens the DOCX and ODT exports and the .doc conversion.
  const docx=ok(exportDocx(documentJson,{image,title:"Breditor conversion fixture",language:"en-US"}),"DOCX");
  const {doc}=await convertToDoc(documentJson,{image,title:"Breditor conversion fixture",language:"en-US"});
  const text=async(bytes,extension)=>Buffer.from(await libreOfficeConvert({bytes,extension},"txt:Text (encoded):UTF8","txt")).toString("utf8");
  receipt.results.libreoffice={};
  for(const [name,bytes] of [["docx",docx],["odt",odt],["doc",doc]]){
    const gaps=missing(await text(bytes,name));receipt.results.libreoffice[name]={sha256:sha256(bytes),bytes:bytes.length,missing:gaps};
    assert.deepEqual(gaps,[],`LibreOffice text of the ${name} is missing paragraphs`);
  }
  assert.ok(doc[0]===0xd0&&doc[1]===0xcf,"the .doc is an OLE2 compound file");

  // 4. PDF.
  const {pdf,report}=await convertToPdf(documentJson,{image,title:"Breditor conversion fixture",print:{size:"A4",margin:"normal"}});
  const pdfFile=join(work,"fixture.pdf");writeFileSync(pdfFile,pdf);
  let pages=[];
  if(process.platform==="darwin")pages=JSON.parse(execFileSync("/usr/bin/osascript",["-l","JavaScript","-e",`function run(a){ObjC.import('PDFKit');const d=$.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(a[0]));const p=[];for(let i=0;i<d.pageCount;i++){const page=d.pageAtIndex(i),box=page.boundsForBox(0);p.push({text:ObjC.unwrap(page.string),width:Math.round(box.size.width),height:Math.round(box.size.height)});}return JSON.stringify(p);}`,pdfFile],{encoding:"utf8"}));
  else pages=[{text:Buffer.from(await libreOfficeConvert({bytes:pdf,extension:"pdf"},"txt:Text (encoded):UTF8","txt")).toString("utf8")}];
  const gaps=missingWords(pages.map(p=>p.text).join("\n"));
  receipt.results.pdf={sha256:sha256(pdf),bytes:pdf.length,pages:pages.length,size:pages[0]&&pages[0].width?`${pages[0].width}x${pages[0].height}pt`:undefined,unresolvedImages:report.images.filter(i=>i.state!=="ready").length,missing:gaps};
  assert.ok(pages.length>=2,"the fixture prints on more than one page");
  if(pages[0]?.width)assert.deepEqual([pages[0].width,pages[0].height],[595,842],"A4 pages");
  assert.deepEqual(gaps,[],"PDF text is missing paragraphs");
  assert.equal(receipt.results.pdf.unresolvedImages,0);

  // 5. A DOCX that LibreOffice Writer saved.
  if(capture){
    const saved=await libreOfficeConvert({bytes:docx,extension:"docx"},"docx:MS Word 2007 XML","docx");
    const target=join(repo,"packages/breditor-interchange/tests/fixtures/captured/libreoffice-writer.docx");
    writeFileSync(target,saved);receipt.results.capture={file:"packages/breditor-interchange/tests/fixtures/captured/libreoffice-writer.docx",sha256:sha256(saved),bytes:saved.length};
  }
}finally{
  rmSync(work,{recursive:true,force:true});
  mkdirSync(join(repo,"target"),{recursive:true});
  writeFileSync(join(repo,"target/document-conversion.json"),JSON.stringify(receipt,null,2)+"\n");
}
console.log(JSON.stringify({tools:receipt.tools,epub:receipt.results.epub?.messages.length,odt:receipt.results.odt&&Object.fromEntries(Object.entries(receipt.results.odt.schema).map(([k,v])=>[k,v.length])),libreoffice:receipt.results.libreoffice&&Object.fromEntries(Object.entries(receipt.results.libreoffice).map(([k,v])=>[k,v.missing.length])),pdf:receipt.results.pdf&&{pages:receipt.results.pdf.pages,size:receipt.results.pdf.size,missing:receipt.results.pdf.missing.length}},null,1));
