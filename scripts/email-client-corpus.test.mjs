/** Email-client corpus kit: definitions, .eml assembly, results template and qualification record. No Wasm, no mail. */
import assert from "node:assert/strict";
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {after,test} from "node:test";
import {fileURLToPath} from "node:url";
import {buildEml,contentId,corpusDocuments,corpusImages,emailClients,parseResults,resultsTemplate,rewriteImageSources,sha256} from "./email-client-corpus.mjs";
import {main as record} from "./record-email-client-results.mjs";

const repository=resolve(fileURLToPath(new URL("..",import.meta.url)));
const directory=mkdtempSync(join(tmpdir(),"breditor-email-corpus-"));
after(()=>rmSync(directory,{recursive:true,force:true}));
const domains=text=>[...text.matchAll(/(?:https?:\/\/|mailto:[^@"\s]+@|@)([a-z0-9.-]+\.[a-z]{2,})/giu)].map(match=>match[1].toLowerCase());
const exampleDomain=domain=>/(^|\.)example\.(com|org)$/u.test(domain);

test("corpus documents use unique ids, reserved example domains only, and a checklist each",()=>{
 assert.equal(new Set(corpusDocuments.map(document=>document.id)).size,corpusDocuments.length);
 for(const document of corpusDocuments){
  assert.ok(document.lookFor.length>=2,document.id);
  for(const domain of domains(document.html))assert.ok(exampleDomain(domain),`${document.id}: ${domain}`);
 }
 const guide=readFileSync(resolve(repository,"docs/EMAIL_CLIENT_QUALIFICATION.md"),"utf8");
 for(const document of corpusDocuments){
  assert.ok(guide.includes(`\`${document.id}\``),`the owner guide covers ${document.id}`);
  for(const item of document.lookFor)assert.ok(guide.includes(item),`${document.id}: "${item}" is in the owner guide`);
 }
 for(const client of emailClients)assert.ok(guide.includes(`\`${client.id}\``),`the owner guide covers ${client.id}`);
});

test("the committed results template is the generated one",()=>{
 assert.equal(readFileSync(resolve(repository,"docs/email-client-results.template.md"),"utf8"),resultsTemplate());
});

test("image sources are rewritten only where the exporter wrote the placeholder",()=>{
 const images=corpusImages.map(image=>({...image,bytes:new Uint8Array([1,2,3])}));
 const html='<p>https://images.example.com/breditor-email-corpus/hero.png stays text</p><img src="https://images.example.com/breditor-email-corpus/hero.png" alt="x">';
 assert.throws(()=>rewriteImageSources(html,images,image=>`cid:${contentId(image)}`),/survived/u);
 const {html:out,used}=rewriteImageSources('<img src="https://images.example.com/breditor-email-corpus/hero.png" alt="x"><img src="https://images.example.com/breditor-email-corpus/hero.png" alt="y">',images,image=>`cid:${contentId(image)}`);
 assert.equal(out,'<img src="cid:hero@corpus.example.com" alt="x"><img src="cid:hero@corpus.example.com" alt="y">');
 assert.deepEqual(used.map(image=>image.id),["hero"]);
});

/** Minimal MIME reader for the generated structure. */
function parts(message,boundary){return message.split(`--${boundary}`).slice(1,-1).map(part=>part.replace(/^\r\n/u,""));}
test(".eml messages are deterministic CRLF MIME with inline cid images and example addresses",()=>{
 const image={...corpusImages[0],bytes:new Uint8Array(Buffer.from("png-bytes"))};
 const html='<!doctype html><html><body><img src="cid:hero@corpus.example.com" alt="Banner"><p>Shalom שלום</p></body></html>';
 const eml=buildEml({id:"04-images",subject:"Breditor email check 04: Images ✓",html,text:"Shalom שלום",images:[image]});
 assert.equal(eml,buildEml({id:"04-images",subject:"Breditor email check 04: Images ✓",html,text:"Shalom שלום",images:[image]}));
 assert.ok(!/[^\r]\n/u.test(eml),"CRLF only");
 for(const line of eml.split("\r\n"))assert.ok(line.length<=998&&(!/^[A-Za-z0-9+/=]+$/u.test(line)||line.length<=76),line.slice(0,40));
 const [head]=eml.split("\r\n\r\n");
 assert.match(head,/^From: Breditor email corpus <corpus@example\.com>\r\nTo: Email client check <inbox@example\.org>\r\nSubject: =\?UTF-8\?B\?/u);
 for(const domain of domains(eml.replace(/\r\n[A-Za-z0-9+/=]+(?=\r\n)/gu,"")))assert.ok(exampleDomain(domain)||domain==="corpus.example.com",domain);
 const alternative=/boundary="([^"]+)"/u.exec(head)[1];
 const [plain,related]=parts(eml,alternative);
 assert.match(plain,/^Content-Type: text\/plain; charset=utf-8/u);
 assert.equal(Buffer.from(plain.split("\r\n\r\n")[1].replace(/\r\n/gu,""),"base64").toString("utf8"),"Shalom שלום");
 const inner=/boundary="([^"]+)"/u.exec(related)[1];
 const [htmlPart,imagePart]=parts(related,inner);
 assert.equal(Buffer.from(htmlPart.split("\r\n\r\n")[1].replace(/\r\n/gu,""),"base64").toString("utf8"),html);
 assert.match(imagePart,/Content-ID: <hero@corpus\.example\.com>\r\nContent-Disposition: inline; filename="hero\.png"/u);
 assert.equal(Buffer.from(imagePart.split("\r\n\r\n")[1].replace(/\r\n/gu,""),"base64").toString(),"png-bytes");
 // Without images the HTML part sits directly in multipart/alternative.
 assert.ok(!buildEml({id:"09",subject:"s",html:"<p>x</p>",text:"x",images:[]}).includes("multipart/related"));
});

const manifestSha256="a".repeat(64);
function filled(fill){
 const lines=resultsTemplate(manifestSha256).split("\n").map(line=>{
  const client=/^\| ([a-z-]+) \| (yes|optional|waived) \|  \|  \|$/u.exec(line);
  if(client)return fill.client?.(client[1])??line;
  const row=/^\| ([a-z-]+) \| ([0-9a-z-]+) \|  \|  \|$/u.exec(line);
  if(row&&fill.row)return fill.row(row[1],row[2])??line;
  return line;
 });
 return lines.join("\n").replace("Checked by:","Checked by: SR").replace("Date:","Date: 2026-12-23");
}
const allClients=id=>`| ${id} | x | Example 1.0 on Example OS 2 | eml-open |`;
test("results parse into a qualification record with a strict verdict",()=>{
 const blank=parseResults(resultsTemplate(manifestSha256),{manifestSha256});
 assert.equal(blank.verdict,"incomplete");assert.deepEqual(blank.problems,[]);
 assert.equal(blank.summary.pending,emailClients.length*corpusDocuments.length);
 const all=parseResults(filled({client:allClients,row:(client,document)=>client==="outlook-classic-windows"?`| ${client} | ${document} | n/a | No Windows machine available |`:`| ${client} | ${document} | pass |  |`}),{manifestSha256});
 assert.deepEqual([all.verdict,all.problems,all.checkedBy,all.date],["qualified",[],"SR","2026-12-23"]);
 assert.deepEqual(all.summary,{pass:6*corpusDocuments.length,fail:0,na:corpusDocuments.length,pending:0});
 // Outlook is waived for V1 (owner decision 2026-12-23): Apple Mail and Gmail alone qualify.
 assert.deepEqual(emailClients.filter(client=>client.required).map(client=>client.id),["apple-mail-macos","apple-mail-ios","gmail-web","gmail-mobile"]);
 const outlookWaived=parseResults(filled({client:allClients,row:(client,document)=>client.startsWith("outlook-")?`| ${client} | ${document} | n/a | Waived for V1 |`:`| ${client} | ${document} | pass |  |`}),{manifestSha256});
 assert.deepEqual([outlookWaived.verdict,outlookWaived.problems],["qualified",[]]);
 const failed=parseResults(filled({client:allClients,row:(client,document)=>`| ${client} | ${document} | ${document==="03-tables"&&client==="outlook-classic-windows"?"fail":"pass"} | ${document==="03-tables"&&client==="outlook-classic-windows"?"Borders doubled":""} |`}),{manifestSha256});
 assert.equal(failed.verdict,"failed");
 assert.deepEqual(failed.results.find(row=>row.result==="fail"),{client:"outlook-classic-windows",document:"03-tables",result:"fail",notes:"Borders doubled"});
 const invalid=parseResults(filled({row:(client,document)=>client==="gmail-web"&&document==="02-lists"?`| ${client} | ${document} | n/a |  |`:undefined}),{manifestSha256});
 assert.equal(invalid.verdict,"invalid");
 assert.deepEqual(invalid.problems,["gmail-web/02-lists: n/a needs a note","gmail-web/02-lists: n/a is not allowed for a required client"]);
 const unversioned=parseResults(filled({row:(client,document)=>client==="gmail-web"?`| ${client} | ${document} | pass |  |`:undefined}),{manifestSha256});
 assert.deepEqual(unversioned.problems,["gmail-web: record the app and OS version","gmail-web: how opened must be eml-open, imap-copy or sent-to-self"]);
 assert.match(parseResults(filled({}),{manifestSha256:"b".repeat(64)}).problems[0],/names corpus manifest a{64}, not b{64}/u);
 assert.match(parseResults(filled({}).replace(/\| gmail-web \| 02-lists \|  \|  \|\n/u,""),{manifestSha256}).problems.join(),/Missing row gmail-web\/02-lists/u);
 assert.match(parseResults(filled({row:(client,document)=>client==="gmail-web"&&document==="02-lists"?`| ${client} | ${document} | ok |  |`:undefined}),{manifestSha256}).problems.join(),/must be pass, fail or n\/a/u);
});

test("the record script binds the sheet to the corpus manifest and writes the record",()=>{
 const corpus=join(directory,"corpus");
 rmSync(corpus,{recursive:true,force:true});
 const manifest=JSON.stringify({format:"breditor/email-client-corpus",formatVersion:1,build:{commit:"0".repeat(40),dirty:false}})+"\n";
 mkdirSync(corpus,{recursive:true});
 writeFileSync(join(corpus,"manifest.json"),manifest);
 const hash=sha256(Buffer.from(manifest));
 writeFileSync(join(corpus,"RESULTS.md"),resultsTemplate(hash));
 const lines=[];
 assert.equal(record(["--corpus",corpus],line=>lines.push(line)),3);
 const written=JSON.parse(readFileSync(join(corpus,"qualification.json"),"utf8"));
 assert.deepEqual([written.verdict,written.corpus.manifestSha256,written.corpus.build.commit],["incomplete",hash,"0".repeat(40)]);
 assert.match(lines[0],/^Verdict: incomplete/u);
 writeFileSync(join(corpus,"manifest.json"),manifest.replace("false","true"));
 assert.equal(record(["--corpus",corpus],()=>{}),2);
});

const runtimeBuilt=["dist/breditor_wasm.js","dist/breditor_wasm_bg.wasm","dist/browser/index.js"].every(path=>existsSync(resolve(repository,"packages/breditor-experimental-rich-content",path)));
test("the corpus builds deterministically and losslessly from the built runtime",{skip:runtimeBuilt?false:"the rich runtime is not built"},async()=>{
 const {main:build}=await import("./build-email-client-corpus.mjs");
 const manifests=[];
 for(const run of ["a","b"]){
  const out=join(directory,`corpus-${run}`);
  const log=console.log;console.log=()=>{};
  try{assert.equal(await build(["--out",out]),0);}finally{console.log=log;}
  manifests.push(readFileSync(join(out,"manifest.json"),"utf8"));
  const manifest=JSON.parse(manifests.at(-1));
  assert.deepEqual(manifest.documents.map(document=>document.id),corpusDocuments.map(document=>document.id));
  for(const document of manifest.documents)assert.deepEqual([document.importLosses,document.exportLosses],[[],[]],document.id);
  for(const [path,hash] of Object.entries(manifest.files))assert.equal(sha256(readFileSync(join(out,path))),hash,path);
  const sheet=readFileSync(join(out,"RESULTS.md"),"utf8");
  assert.equal(parseResults(sheet,{manifestSha256:sha256(readFileSync(join(out,"manifest.json")))}).verdict,"incomplete");
  const message=readFileSync(join(out,"messages/04-images.eml"),"latin1");
  assert.equal(message.match(/^Content-ID: </gmu).length,3);
 }
 assert.equal(manifests[0],manifests[1]);
});

test("every corpus message re-imports through the native owner with no notices and re-exports byte-identically",{skip:runtimeBuilt?false:"the rich runtime is not built"},async()=>{
 const {corpusImageBytes,exportCorpus,loadRuntime,reimportCorpus}=await import("./build-email-client-corpus.mjs");
 const runtime=await loadRuntime(),images=corpusImageBytes(),exported=await exportCorpus(runtime,images);
 // Layout tables (`role="presentation"`) carry `border="0"`, data tables `border="1"`; neither is a notice.
 assert.ok(exported.find(({document})=>document.id==="08-layout-preset").html.includes('<table role="presentation" border="0" cellpadding="6" cellspacing="0"'));
 assert.ok(exported.some(({html})=>html.includes('<table border="1"')));
 assert.deepEqual(reimportCorpus(runtime,images,exported),corpusDocuments.map(document=>({id:document.id,losses:[],same:true})));
});
