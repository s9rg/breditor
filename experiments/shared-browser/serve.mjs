import {codeDemoResources} from "../code-demo/resources.mjs";
import {installedArchiveDigests} from "../../scripts/installed-archive-digests.mjs";
import {contentsDemoResources} from "../contents-demo/resources.mjs";
import {pilotArchiveNames,pilotCandidateIdentity} from "./pilot-session-report.mjs";
// Exact localhost functional host. This is not the reference collaboration relay.
import {createHash} from "node:crypto";
import {createServer} from "node:http";import {readFileSync,readdirSync} from "node:fs";import {basename,resolve,dirname,posix} from "node:path";import {fileURLToPath} from "node:url";
const root=resolve(dirname(fileURLToPath(import.meta.url)),"../.."),artifacts=resolve(root,"target/collaboration-feasibility-web");
const application=process.env["BREDITOR_SHARED_INSTALLED"]==="application";
const receiptPin=process.env["BREDITOR_SHARED_INSTALLED_RECEIPT_SHA256"];
const relayPin=process.env["BREDITOR_PILOT_RELAY_SHA256"];
const sha256=bytes=>createHash("sha256").update(bytes).digest("hex");
function applicationReceipt(){
 const bytes=readFileSync(resolve(root,"target/editor-installed-consumer.json"));
 if(receiptPin!==undefined&&sha256(bytes)!==receiptPin)throw Error("Installed application consumer receipt changed before browser startup");
 return JSON.parse(bytes);
}
const receipt=application?applicationReceipt():undefined;
const installed=application?receipt.consumer:process.env["BREDITOR_SHARED_INSTALLED"]==="1"?JSON.parse(readFileSync(resolve(root,"target/shared-installed-consumer.json"),"utf8")).consumer:undefined;
const local=installed?resolve(installed,"node_modules/@breditor/experimental-rich-content"):resolve(root,"packages/breditor-experimental-rich-content"),shared=installed?resolve(installed,application?"node_modules/@breditor/collaboration":"node_modules/@breditor/experimental-collaboration"):resolve(root,"packages/breditor-experimental-collaboration");
const resources=new Map(),add=(url,path,type="text/javascript; charset=utf-8")=>resources.set(url,[type,readFileSync(path)]);
const runtime=installed?resolve(shared,"dist/runtime"):artifacts,runtimeName=installed?"breditor_shared":"breditor_collab_feasibility";
add("/probe.js",resolve(runtime,`${runtimeName}.js`));add(`/${runtimeName}_bg.wasm`,resolve(runtime,`${runtimeName}_bg.wasm`),"application/wasm");add("/native-vector.json",resolve(artifacts,"native-vector.json"),"application/json");
if(application)resources.set("/shared.js",["text/javascript; charset=utf-8",Buffer.from('export * from "/dist/index.js";')]);else add("/shared.js",resolve(shared,"index.js"));
add("/rendering.js",resolve(local,"rendering.js"));add("/rich.js",resolve(local,"index.js"));add("/demo.mjs",resolve(root,"experiments/shared-browser/demo.mjs"));
add("/demo_presence.mjs",resolve(root,"experiments/shared-browser/demo_presence.mjs"));
add("/socket-fixture.mjs",resolve(root,"experiments/shared-browser/socket-fixture.mjs"));
add("/relay-app-fixture.mjs",resolve(root,"experiments/shared-browser/relay-app-fixture.mjs"));
add("/raster-fixtures.json",resolve(root,"target/relay-raster-fixtures.json"),"application/json");
add("/network-demo.mjs",resolve(root,"experiments/shared-browser/network-demo.mjs"));
add("/pilot.mjs",resolve(root,"experiments/shared-browser/pilot.mjs"));
add("/pilot-session-report.mjs",resolve(root,"experiments/shared-browser/pilot-session-report.mjs"));
if(application){
 const editorDist=resolve(installed,"node_modules/@breditor/editor/dist");
 add("/pilot-static.js",resolve(editorDist,"static_document.js"));
 add("/static_trusted_html.js",resolve(editorDist,"static_trusted_html.js"));
 add("/responsive_images.js",resolve(editorDist,"responsive_images.js"));
}else {
 const {rolldown}=await import("rolldown");
 const bundle=await rolldown({input:resolve(root,"packages/breditor-editor/src/static_document.ts"),
  external:["@breditor/experimental-rich-content/rendering"],logLevel:"silent"});
 try {
  const {output}=await bundle.generate({format:"esm"});
  if(output.length!==1||output[0].type!=="chunk")throw Error("Expected one pilot static module");
  resources.set("/pilot-static.js",["text/javascript; charset=utf-8",Buffer.from(output[0].code)]);
 } finally {await bundle.close();}
}
add("/inline-presentation-fixture.mjs",resolve(root,"experiments/shared-browser/inline-presentation-fixture.mjs"));
add("/standard-inline-fixture.mjs",resolve(root,"experiments/shared-browser/standard-inline-fixture.mjs"));
add("/structural-fixture.mjs",resolve(root,"experiments/shared-browser/structural-fixture.mjs"));
add("/v4-fixture-block-fields.mjs",resolve(root,"experiments/shared-browser/v4-fixture-block-fields.mjs"));
add("/v4-fixture-structure.mjs",resolve(root,"experiments/shared-browser/v4-fixture-structure.mjs"));
add("/contract-startup.mjs",resolve(root,"experiments/shared-browser/contract-startup.mjs"));
add("/v4-fixture-inline.mjs",resolve(root,"experiments/shared-browser/v4-fixture-inline.mjs"));
add("/v4-fixture-productivity.mjs",resolve(root,"experiments/shared-browser/v4-fixture-productivity.mjs"));
const pilotBootstrap=process.env["BREDITOR_PILOT_BOOTSTRAP"];
const networkBootstrap=process.env["BREDITOR_NETWORK_BOOTSTRAP"];
if(pilotBootstrap&&networkBootstrap)throw Error("Choose one demo bootstrap");
if(networkBootstrap)add("/relay-bootstrap.json",resolve(networkBootstrap),"application/json");
function modules(directory,prefix){for(const file of readdirSync(directory,{withFileTypes:true})){if(file.isDirectory())modules(resolve(directory,file.name),`${prefix}/${file.name}`);else if(file.isFile()&&file.name.endsWith(".js"))add(`${prefix}/${file.name}`,resolve(directory,file.name));}}
modules(resolve(shared,"dist"),"/dist");modules(resolve(local,"dist/browser"),"/dist/browser");
modules(installed?resolve(installed,"node_modules/@breditor/browser/dist"):resolve(root,"packages/breditor-browser/dist"),"/presentation");
const moduleAliases=new Map([
 ["@breditor/experimental-rich-content","/rich.js"],
 ["@breditor/experimental-rich-content/rendering","/rendering.js"],
 ["@breditor/browser/presentation","/presentation/presentation.js"],
]);
const imports=`<script type="importmap">${JSON.stringify({imports:Object.fromEntries(moduleAliases)})}</script>`;
resources.set("/",["text/html; charset=utf-8",Buffer.from(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Breditor shared browser contracts</title>${imports}<p id="status">Loading…</p><main id="a"></main><main id="b"></main><textarea id="scratch" aria-label="Scratch area"></textarea><script type="module">import init,* as wasm from '/probe.js';import * as shared from '/shared.js';import {RichAssetStore} from '/rich.js';import {loadContractResources} from '/contract-startup.mjs';const vector=await loadContractResources(init,async()=>{const response=await fetch('/native-vector.json');if(!response.ok)throw Error('Native fixture request failed');return response.json();});window.sharedTools={wasm,...shared,RichAssetStore,vector};document.querySelector('#status').textContent='Ready';</script></html>`)]);
resources.set("/demo",["text/html; charset=utf-8",Buffer.from(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Breditor shared rich editor demo</title>${imports}<style>body{background:#f2f5ef;color:#173d37;font:16px system-ui;margin:24px}header{max-width:1500px;margin:0 auto 20px}.editors{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px;max-width:1500px;margin:auto}@media(max-width:1000px){.editors{grid-template-columns:minmax(0,1fr)}}button{padding:6px 10px}textarea{width:100%;min-height:80px}.pane>header{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:12px 0}.pane h2{margin:0;font-size:1rem}.skip-link{position:absolute;inset-block-start:8px;inset-inline-start:8px;transform:translateY(-200%);padding:8px 12px;background:#fff;color:#173d37;z-index:10}.skip-link:focus{transform:none}</style><a class="skip-link" href="#editor-area">Skip to editors</a><header><h1>breditor shared rich content</h1><p>Two exclusive Rust writers, one document. Edit either side; disconnect, edit both, then reconnect or reload. Each writer owns its Undo history. Wide tables have Left and Right scroll controls. Grid picks, toolbar controls, rich clipboard and image files use the shared core.</p><p>Opt-in tools: hover a block and drag its <kbd>⋮⋮</kbd> handle (or press <kbd>Alt+Shift+↑/↓</kbd>) to move it, select text for the floating toolbar, right-click or press <kbd>Shift+F10</kbd> for the context menu, and drag a table column edge to resize it.</p><p><a href="/code">Try code highlighting</a> · <a href="/contents">Try the table of contents</a></p><button id="connection">Disconnect editors</button><span id="state">Loading matching Wasm…</span><p>This opt-in demo exchanges updates within this page only. Exact journals and image bytes persist in IndexedDB; origin-wide locks exclude duplicate active writers. The authenticated reference relay and cross-host assets remain implementation work. No document data is sent to an external service.</p></header><main class="editors" id="editor-area" tabindex="-1"><section class="pane" aria-labelledby="writer-a"><header><h2 id="writer-a">Writer A</h2> <button id="save-a">Export journal</button><label>Image files <input id="files-a" type="file" multiple accept="image/png,image/jpeg,image/webp"></label></header><div id="a"></div></section><section class="pane" aria-labelledby="writer-b"><header><h2 id="writer-b">Writer B</h2> <button id="save-b">Export journal</button><label>Image files <input id="files-b" type="file" multiple accept="image/png,image/jpeg,image/webp"></label></header><div id="b"></div></section></main><script type="module" src="/demo.mjs"></script></html>`)]);
const port=Number(process.env["BREDITOR_SHARED_PORT"]??49774);if(!Number.isInteger(port)||port<1024||port>65535)throw Error("Invalid shared demo port");
for(const [url,resource] of codeDemoResources("shared",imports))resources.set(url,resource);
for(const [url,resource] of contentsDemoResources("shared",imports))resources.set(url,resource);
const networkPanes=[["a","alice"],["b","bob"]].map(([key,principal])=>`<section id="pane-${key}" class="pane" aria-labelledby="network-writer-${key}"><header><h2 id="network-writer-${key}">${principal}</h2><button id="connect-${key}">Go offline</button><button id="upload-${key}">Upload or retry pending images</button><button id="save-${key}">Export exact journal</button><label>Image files <input id="files-${key}" type="file" multiple accept="image/png,image/jpeg,image/webp"></label></header><p id="state-${key}" role="status" aria-label="${principal} synchronization">Opening exact local history…</p><output id="presence-${key}" aria-label="${principal} peer selection">No peer selection</output><div id="${key}"></div></section>`).join("");
resources.set("/network-demo",["text/html; charset=utf-8",Buffer.from(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Breditor network rich editor demo</title>${imports}<style>body{background:#f2f5ef;color:#173d37;font:15px system-ui;margin:24px}body>header,.editors{max-width:1600px;margin:0 auto 20px}.editors{display:grid;grid-template-columns:1fr 1fr;gap:20px}@media(max-width:1100px){.editors{grid-template-columns:1fr}}button{padding:6px 10px}.pane>header{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.pane h2{margin-right:auto}.pane output{display:block;min-height:1.5em}input[type=file]{max-width:230px}.skip-link{position:absolute;inset-block-start:8px;inset-inline-start:8px;transform:translateY(-200%);padding:8px 12px;background:#fff;color:#173d37;z-index:10}.skip-link:focus{position:relative;display:inline-block;inset:auto;transform:none;margin-bottom:.5rem}</style><a class="skip-link" href="#network-editors">Skip to network editors</a><header><h1>breditor network editor</h1><p>Real Rust relay, two separately saved writers, offline recovery, writer-local Undo/Redo, shared image bytes and live peer selections. Local journal, server acknowledgement and uploaded image states are separate.</p><p><strong>Local developer accounts only.</strong> This page receives both demo account tokens from a private loopback bootstrap. Do not expose this example publicly. The original same-page demo is preserved at <a href="/demo">/demo</a>. Open <a href="/network-demo?peer=alice">alice only</a> or <a href="/network-demo?peer=bob">bob only</a> in separate browser contexts; an active writer cannot be cloned in another tab.</p><p id="network-state" role="status">Loading matching Wasm…</p></header><main class="editors" id="network-editors" tabindex="-1">${networkPanes}</main><script type="module" src="/network-demo.mjs"></script></html>`)]);
let pilotPage=readFileSync(resolve(root,"experiments/shared-browser/pilot.html"),"utf8");
if(application&&pilotBootstrap){
 // The pilot imports already buffered installed modules. Bundle those exact bytes while keeping
 // dynamic imports lazy, so bootstrap validation still precedes initialization of the editor.
 const {rolldown}=await import("rolldown");
 const prefix="\0breditor-pilot:",entry="/pilot-entry.mjs";
 const bundle=await rolldown({input:"/pilot.mjs",platform:"browser",logLevel:"silent",plugins:[{
  name:"pilot-installed-routes",
  resolveId(specifier,importer){
   const path=moduleAliases.get(specifier)??(specifier.startsWith("/")?specifier:
    specifier.startsWith(".")&&importer?.startsWith(prefix)?posix.resolve(posix.dirname(importer.slice(prefix.length)),specifier):undefined);
   if(!path||!resources.get(path)?.[0].startsWith("text/javascript"))throw Error(`Unresolved pilot module: ${specifier}`);
   return prefix+path;
  },
  load(id){if(id.startsWith(prefix))return resources.get(id.slice(prefix.length))[1].toString("utf8");},
 }]});
 try{
  const {output}=await bundle.generate({format:"esm",entryFileNames:entry.slice(1),chunkFileNames:"pilot-chunk-[hash].mjs"});
  for(const chunk of output){
   const route=`/${chunk.fileName}`;
   if(chunk.type!=="chunk"||resources.has(route))throw Error("Unexpected pilot bundle output");
   resources.set(route,["text/javascript; charset=utf-8",Buffer.from(chunk.code)]);
  }
  if(!resources.has(entry))throw Error("Missing pilot bundle entry");
 }finally{await bundle.close();}
 pilotPage=pilotPage.replace('src="/pilot.mjs"',`src="${entry}"`);
}
resources.set("/pilot",["text/html; charset=utf-8",Buffer.from(pilotPage.replace("{{imports}}",imports).replace("{{networkPanes}}",networkPanes))]);
if(pilotBootstrap){
 const settings=JSON.parse(readFileSync(resolve(pilotBootstrap),"utf8"));
 const keys=Object.keys(settings).sort();
 if(keys.join(",")!=="configuration,endpoint,format,formatVersion"||
    settings.format!=="breditor/first-party-pilot"||settings.formatVersion!==1)
  throw Error("Pilot bootstrap must contain only public settings");
 if(relayPin!==undefined){
  if(!receiptPin||!receipt||!/^[0-9a-f]{64}$/u.test(relayPin))throw Error("Pilot requires pinned installed inputs");
  const {archiveEvidence,archives}=receipt;
  const archiveDirectory=dirname(archives[0]);
  if(archives.length!==pilotArchiveNames.length||archiveEvidence.length!==pilotArchiveNames.length||
     archives.some((path,index)=>dirname(path)!==archiveDirectory||basename(path)!==archiveEvidence[index].filename))
   throw Error("Pilot installed archive paths changed");
  const packages=installedArchiveDigests(archiveDirectory,archiveEvidence.map(entry=>({...entry,size:entry.bytes})),pilotArchiveNames)
   .map(({name,version,sha256})=>{
    if(archiveEvidence.find(entry=>entry.name===name).sha256!==sha256)throw Error("Pilot installed archive digest changed");
    return {name,version,sha256};
   });
  // Fingerprint the buffered scripts, Wasm, and pilot HTML without including bootstrap or fixture data.
  const paths=[...resources.keys()].filter(path=>path==="/pilot"||/javascript|wasm/u.test(resources.get(path)[0])).sort();
  const frontendSha256=sha256(JSON.stringify(paths.map(path=>[path,sha256(resources.get(path)[1])])));
  settings.candidate=pilotCandidateIdentity({frontendSha256,relaySha256:relayPin,packages});
 }
 resources.set("/pilot-bootstrap.json",["application/json",Buffer.from(JSON.stringify(settings))]);
}
const server=createServer((request,response)=>{const resource=request.method==="GET"?resources.get(request.url?.split("?")[0]):undefined;if(!resource){response.writeHead(404);response.end("Not found");return;}response.writeHead(200,{"Content-Type":resource[0],"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});response.end(resource[1]);});server.listen(port,"127.0.0.1",()=>console.log(`Shared editor functional host: http://127.0.0.1:${port}/demo`));for(const signal of["SIGINT","SIGTERM"])process.on(signal,()=>server.close(()=>process.exit(0)));
