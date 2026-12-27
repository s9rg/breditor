import {demoTheme} from "../demo-theme.mjs";
import {codeDemoResources} from "../code-demo/resources.mjs";
import {contentsDemoResources} from "../contents-demo/resources.mjs";
// Exact localhost test resources. This is not the collaboration relay or production host.
import {createServer} from "node:http";
import {existsSync,readFileSync,readdirSync} from "node:fs";
import {dirname,resolve} from "node:path";
import {fileURLToPath} from "node:url";
const root=resolve(dirname(fileURLToPath(import.meta.url)),"../..");
const artifacts=resolve(root,"packages/breditor-experimental-rich-content/dist");
const imports=`<script type="importmap">{"imports":{"@breditor/browser/presentation":"/presentation/presentation.js","@breditor/browser/autosave":"/presentation/session_checkpoint_autosave.js"}}</script>`;
const resources=new Map([
  ["/",["text/html; charset=utf-8",Buffer.from(`<!doctype html><html lang="en"><meta charset="utf-8">${imports}<title>Breditor rich owner contracts</title><h1>Rich owner functional checks</h1><p>Real generated Rust/Wasm, not a JavaScript editor model.</p><pre id="status">Loading…</pre><script type="module">import init,* as wasm from '/wasm.js';import {compileRichProfile,mountRichEditor,defaultToolbar,RichAssetStore,insertImageFiles,replaceImageFile} from '/rich.js';await init();window.rich={wasm,compileRichProfile,mountRichEditor,defaultToolbar,RichAssetStore,insertImageFiles,replaceImageFile,root:await(await fetch('/root.json')).json()};document.querySelector('#status').textContent='Ready';</script></html>`) ]],
  ["/wasm.js",["text/javascript; charset=utf-8",readFileSync(resolve(artifacts,"breditor_wasm.js"))]],
  ["/breditor_wasm_bg.wasm",["application/wasm",readFileSync(resolve(artifacts,"breditor_wasm_bg.wasm"))]],
  ["/rich.js",["text/javascript; charset=utf-8",readFileSync(resolve(root,"packages/breditor-experimental-rich-content/index.js"))]],
  ["/root.json",["application/json",readFileSync(resolve(root,"crates/breditor-core/tests/fixtures/rich-local-root.json"))]],
  ["/demo.mjs",["text/javascript; charset=utf-8",readFileSync(resolve(root,"experiments/rich-browser/demo.mjs"))]],
  ["/demo",["text/html; charset=utf-8",Buffer.from(`<!doctype html><html lang="en"><meta charset="utf-8">${imports}<meta name="viewport" content="width=device-width,initial-scale=1"><title>Breditor rich content demo</title><style>body{margin:0;padding:clamp(14px,3vw,32px);font-size:16px}#editor-area{overflow-x:clip}header,footer{max-width:1100px;margin:0 auto 22px}h1{margin:0 0 8px;font-size:36px}header p{max-width:850px;line-height:1.5}.tools{display:flex;align-items:center;gap:12px;flex-wrap:wrap;font-size:13px}#saved{min-inline-size:16ch;white-space:nowrap}#export{padding:8px 12px}#export-docx{padding:8px 12px}#assets{font-size:12px;padding-left:20px}#assets li{margin:6px 0}#assets button{margin-left:10px}.skip-link{position:absolute;inset-block-start:8px;inset-inline-start:8px;transform:translateY(-200%);padding:8px 12px;z-index:10}.skip-link:focus{transform:none}</style>${demoTheme}<a class="skip-link" href="#editor-area">Skip to editor</a><header><h1>Breditor</h1><p>Rich content powered by the original Rust core. Select cell + Shift-select creates a grid range; Enter returns to cell text. Image captions are editable. Wide tables have Left and Right scroll controls. Use <code>alternate-asset</code> in Image asset to try an immutable asset replacement.</p><p>Opt-in tools: type <kbd>/</kbd> at a line start for commands, select text for the floating toolbar (<kbd>Alt+F10</kbd> focuses it), right-click or press <kbd>Shift+F10</kbd> for the context menu (<kbd>Shift</kbd>+right-click keeps the browser menu), drag or arrow-key a table column edge to resize it, and hover a block to drag its <kbd>⋮⋮</kbd> handle (or press <kbd>Alt+Shift+↑/↓</kbd>) to move it. Add <code>?ui=pseudo</code> (and <code>&amp;dir=rtl</code>) to see the localizable, mirrored chrome.</p><p><a href="/code">Try code highlighting</a> · <a href="/contents">Try the table of contents</a> · <a href="/sections">Try collapsible sections</a></p><p id="ready">Loading matching Wasm…</p><div class="tools"><button id="export">Export exact local session</button><button id="export-docx" type="button">Export Word (.docx)</button><label>Restore session <input id="import" type="file" accept="application/json,.json"></label><label>Add image files <input id="images" type="file" multiple accept="image/png,image/jpeg,image/webp"></label><span id="revision"></span><span id="saved"></span></div><p id="notice" role="status">Files and exact local history survive reload in this tab. Uploads stay pending until a host provider is connected. Shared collaboration remains implementation work; this is not a production release.</p><details><summary>Offline image queue (bytes are retained for history)</summary><ul id="assets"></ul></details></header><main id="editor-area" tabindex="-1"><div id="editor"></div></main><footer><p>Default Breditor packages are unchanged. No document data or asset bytes are sent to a server by this demo. Exported session JSON does not include asset bytes; retain this browser storage.</p></footer><script type="module" src="/demo.mjs"></script></html>`) ]],
]);
// The contract page for phone-width checks: the same page with a device-width viewport, so mobile emulation lays
// it out at the device width instead of the 980 px default.
resources.set("/phone",["text/html; charset=utf-8",Buffer.from(resources.get("/")[1].toString().replace('<meta charset="utf-8">','<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'))]);
resources.set("/sections",["text/html; charset=utf-8",Buffer.from(readFileSync(resolve(root,"experiments/rich-browser/sections.html"),"utf8").replace("{{theme}}",demoTheme))]);
resources.set("/sections.mjs",["text/javascript; charset=utf-8",readFileSync(resolve(root,"experiments/rich-browser/sections.mjs"))]);
for(const [url,resource] of codeDemoResources("local",imports))resources.set(url,resource);
for(const [url,resource] of contentsDemoResources("local",imports))resources.set(url,resource);
function browserModules(directory,prefix){
 for(const file of readdirSync(directory,{withFileTypes:true})){
  if(file.isDirectory())browserModules(resolve(directory,file.name),`${prefix}/${file.name}`);
  else if(file.isFile()&&file.name.endsWith(".js"))resources.set(`${prefix}/${file.name}`,["text/javascript; charset=utf-8",readFileSync(resolve(directory,file.name))]);
 }
}
browserModules(resolve(artifacts,"browser"),"/dist/browser");
browserModules(resolve(root,"packages/breditor-browser/dist"),"/presentation");
// Opt-in DOCX export entry (@breditor/interchange/docx); the demo imports it only on click.
const interchangeDist=resolve(root,"packages/breditor-interchange/dist");
if(existsSync(interchangeDist))browserModules(interchangeDist,"/interchange");
// wasm-bindgen's inline JS helpers are part of the matching module graph.
// Inventory only generated regular files; requests still use an exact whitelist.
const snippets=resolve(artifacts,"snippets");
for(const directory of readdirSync(snippets,{withFileTypes:true})){
 if(!directory.isDirectory())throw Error("Unexpected generated snippet entry");
 for(const file of readdirSync(resolve(snippets,directory.name),{withFileTypes:true})){
  if(!file.isFile()||!file.name.endsWith(".js"))throw Error("Unexpected generated helper file");
  resources.set(`/snippets/${directory.name}/${file.name}`,["text/javascript; charset=utf-8",readFileSync(resolve(snippets,directory.name,file.name))]);
 }
}
// The real KaTeX and Mermaid engines (pinned root devDependencies, never in a shipped package) for the renderer
// adapter spec: only their browser module, stylesheet and font files.
const vendorTypes={".mjs":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".woff2":"font/woff2"};
function vendor(directory,prefix){
 if(!existsSync(directory))return;
 for(const file of readdirSync(directory,{withFileTypes:true})){
  if(file.isDirectory())vendor(resolve(directory,file.name),`${prefix}/${file.name}`);
  else{const type=vendorTypes[file.name.slice(file.name.lastIndexOf("."))];if(file.isFile()&&type)resources.set(`${prefix}/${file.name}`,[type,readFileSync(resolve(directory,file.name))]);}
 }
}
for(const name of ["katex.mjs","katex.min.css"]){const path=resolve(root,"node_modules/katex/dist",name);if(existsSync(path))resources.set(`/vendor/katex/${name}`,[vendorTypes[name.slice(name.lastIndexOf("."))],readFileSync(path)]);}
vendor(resolve(root,"node_modules/katex/dist/fonts"),"/vendor/katex/fonts");
const mermaidDist=resolve(root,"node_modules/mermaid/dist");
if(existsSync(resolve(mermaidDist,"mermaid.esm.min.mjs")))resources.set("/vendor/mermaid/mermaid.esm.min.mjs",[vendorTypes[".mjs"],readFileSync(resolve(mermaidDist,"mermaid.esm.min.mjs"))]);
vendor(resolve(mermaidDist,"chunks/mermaid.esm.min"),"/vendor/mermaid/chunks/mermaid.esm.min");
const server=createServer((request,response)=>{
 const resource=request.method==="GET"?resources.get(request.url?.split("?")[0]):undefined;
 if(!resource){response.writeHead(404);response.end("Not found");return;}
 response.writeHead(200,{"Content-Type":resource[0],"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});response.end(resource[1]);
});
// BREDITOR_RICH_PORT lets parallel checkouts run the suite side by side; 49773 stays the default.
const port=Number(process.env.BREDITOR_RICH_PORT??49773);
server.listen(port,"127.0.0.1",()=>console.log(`Rich owner contract host: http://127.0.0.1:${port}/`));
for(const signal of ["SIGINT","SIGTERM"])process.on(signal,()=>server.close(()=>process.exit(0)));
