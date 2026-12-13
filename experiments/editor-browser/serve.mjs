// Exact immutable production files from the retained clean installed consumer, not workspace modules.
import {createHash,randomBytes} from "node:crypto";
import {once} from "node:events";
import {createServer} from "node:http";
import {existsSync,readFileSync,readdirSync,realpathSync} from "node:fs";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {editorBrowserPort} from "./port.mjs";
import {strictContentSecurityPolicy} from "../../tests/csp/policy.mjs";
const mime={
 html:"text/html; charset=utf-8",
 js:"text/javascript; charset=utf-8",
 css:"text/css; charset=utf-8",
 wasm:"application/wasm",
};
const strictPages=new Set(["/crash-recovery.html","/shared-crash-profiles.html"]);

export function readEditorBrowserResources(consumer,outDir="dist"){
 const resources=new Map();
 function walk(directory,prefix=""){
  for(const entry of readdirSync(directory,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
   const file=resolve(directory,entry.name),path=`${prefix}/${entry.name}`;
   if(entry.isDirectory())walk(file,path);
   else if(entry.isFile()){
    const extension=entry.name.split(".").at(-1);
    const type=mime[extension]??(outDir!=="dist"&&extension==="svg"?"image/svg+xml":undefined);
    if(type)resources.set(path,[type,readFileSync(file)]);
   }
  }
 }
 walk(resolve(consumer,outDir));
 return resources;
}

export function editorBrowserBundleSha256(resources){
 const files=[...resources].map(([path,[,bytes]])=>({
  path,sha256:createHash("sha256").update(bytes).digest("hex"),
 }));
 return createHash("sha256").update(JSON.stringify(files)).digest("hex");
}

export function createEditorBrowserServer(consumer,{resources=readEditorBrowserResources(consumer),handle}={}){
 // Bind browser requests to the exact bytes served without relying on the browser inspector cache.
 const runtimeTags=new Map();
 for(const [path,[type,bytes]] of resources){
  if(type===mime.wasm)runtimeTags.set(path,`"sha256-${createHash("sha256").update(bytes).digest("hex")}"`);
 }
 return createServer((request,response)=>{
  if(handle?.(request,response))return;
  const path=request.url?.split("?")[0];
  const resource=request.method==="GET"?resources.get(path==="/"?"/index.html":path):undefined;
  if(!resource){
   response.writeHead(404);
   response.end("Not found");
   return;
  }
  const [type,bytes]=resource;
  const headers={"Content-Type":type,"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"};
  const tag=runtimeTags.get(path);
  if(tag!==undefined)headers.ETag=tag;
  let body=bytes;
  if(strictPages.has(path)){
   const nonce=randomBytes(18).toString("base64");
   headers["Content-Security-Policy"]=strictContentSecurityPolicy(nonce);
   body=Buffer.from(bytes.toString("utf8").replaceAll("BREDITOR_TEST_STYLE_NONCE",nonce));
  }
  response.writeHead(200,{...headers,"Content-Length":body.length});
  response.end(body);
 });
}

/** Serve a dedicated installed feature fixture and observe the Wasm hashes returned to the browser. */
export async function startInstalledBrowserFixture(consumer,outDir){
 const server=createEditorBrowserServer(consumer,{resources:readEditorBrowserResources(consumer,outDir)});
 const listening=once(server,"listening");
 server.listen(0,"127.0.0.1");
 await listening;
 const origin=`http://127.0.0.1:${server.address().port}`;
 return {
  server,origin,
  trackWasm(page){
   const hashes=new Set();
   page.on("response",response=>{
    const url=new URL(response.url());
    if(url.origin!==origin||!url.pathname.endsWith(".wasm")||!response.ok())return;
    const hash=/^"sha256-([a-f0-9]{64})"$/.exec(response.headers().etag??"")?.[1];
    if(hash!==undefined)hashes.add(hash);
   });
   return hashes;
  },
 };
}

const entry=process.argv[1];
if(entry&&existsSync(entry)&&realpathSync(entry)===realpathSync(fileURLToPath(import.meta.url))){
 const port=editorBrowserPort();
 const consumer=process.env["BREDITOR_EDITOR_CONSUMER"]??JSON.parse(readFileSync("target/editor-installed-consumer.json","utf8")).consumer;
 const server=createEditorBrowserServer(consumer);
 server.listen(port,"127.0.0.1",()=>console.log(`Installed SDK production consumer http://127.0.0.1:${port}/`));
 for(const signal of ["SIGTERM","SIGINT"])process.on(signal,()=>server.close(()=>process.exit(0)));
}
