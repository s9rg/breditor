// Loopback fixture host for the strict Content Security Policy gate. It serves the Vite production
// build of tests/csp/app (target/csp-app) and nothing else. Every HTML response carries a fresh nonce,
// published to the page as <meta property="csp-nonce">, and the exact policy from ./policy.mjs.
// `?policy=style-attributes` selects the documented style-attribute relaxation instead.
// /strict.html (the editing sample) gets the editing policy, `trusted-types 'none'`; there
// `?policy=literal-target` drops the style nonce, and `?control=inline-script` adds one inline
// script to the markup as the negative control. The header never changes with `control`.
import {randomBytes} from "node:crypto";
import {createServer} from "node:http";
import {readFileSync,readdirSync} from "node:fs";
import {dirname,extname,relative,resolve,sep} from "node:path";
import {fileURLToPath} from "node:url";
import {editingContentSecurityPolicy,literalTargetContentSecurityPolicy,strictContentSecurityPolicy,styleAttributeContentSecurityPolicy} from "./policy.mjs";

const root=resolve(dirname(fileURLToPath(import.meta.url)),"../.."),output=resolve(root,"target/csp-app");
const types=new Map([[".html","text/html; charset=utf-8"],[".js","text/javascript; charset=utf-8"],[".css","text/css; charset=utf-8"],[".wasm","application/wasm"],[".json","application/json"]]);
const NONCE_PLACEHOLDER="__BREDITOR_CSP_NONCE__",CONTROL_PLACEHOLDER="<!--__BREDITOR_CSP_CONTROL__-->";
// Negative control: an inline script the policy must refuse (and report) before it can run.
const INLINE_SCRIPT_CONTROL="<script>window.__cspInlineScriptRan=true</script>";
const resources=new Map();
function walk(directory){
 for(const entry of readdirSync(directory,{withFileTypes:true})){
  const path=resolve(directory,entry.name);
  if(entry.isDirectory()){walk(path);continue;}
  const type=types.get(extname(entry.name));
  if(!entry.isFile()||type===undefined)throw Error(`Unexpected build output ${entry.name}`);
  resources.set(`/${relative(output,path).split(sep).join("/")}`,[type,readFileSync(path)]);
 }
}
walk(output);
for(const page of ["index","shared","strict"])if(!resources.has(`/${page}.html`))throw Error(`Missing ${page}.html; run vite build --config vite.csp.config.ts`);
resources.set("/",resources.get("/index.html"));
if(resources.get("/strict.html")[1].toString("utf8").split(CONTROL_PLACEHOLDER).length!==2)throw Error("strict.html must keep exactly one control marker");

const server=createServer((request,response)=>{
 const url=new URL(request.url??"/","http://fixture.invalid"),resource=request.method==="GET"?resources.get(url.pathname):undefined;
 if(!resource){response.writeHead(404,{"Content-Type":"text/plain; charset=utf-8"});response.end("Not found");return;}
 const headers={"Content-Type":resource[0],"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"};
 let body=resource[1];
 if(resource[0].startsWith("text/html")){
  const editing=url.pathname==="/strict.html",policy=url.searchParams.get("policy"),control=url.searchParams.get("control");
  if(policy!==null&&policy!==(editing?"literal-target":"style-attributes")){response.writeHead(400);response.end("Unknown policy");return;}
  if(control!==null&&(!editing||control!=="inline-script")){response.writeHead(400);response.end("Unknown control");return;}
  const nonce=randomBytes(16).toString("base64");
  let text=body.toString("utf8");
  if(text.split(NONCE_PLACEHOLDER).length!==2)throw Error("Each page publishes exactly one nonce carrier");
  text=text.replace(NONCE_PLACEHOLDER,nonce);
  if(editing)text=text.replace(CONTROL_PLACEHOLDER,control===null?"":INLINE_SCRIPT_CONTROL);
  body=Buffer.from(text);
  headers["Content-Security-Policy"]=editing
   ?policy===null?editingContentSecurityPolicy(nonce):literalTargetContentSecurityPolicy()
   :policy===null?strictContentSecurityPolicy(nonce):styleAttributeContentSecurityPolicy(nonce);
 }
 response.writeHead(200,headers);response.end(body);
});
const port=Number(process.env["BREDITOR_CSP_PORT"]??49791);
if(!Number.isInteger(port)||port<1024||port>65535)throw Error("Invalid BREDITOR_CSP_PORT");
server.listen(port,"127.0.0.1",()=>console.log(`Strict CSP fixture host: http://127.0.0.1:${port}/`));
for(const signal of ["SIGINT","SIGTERM"])process.on(signal,()=>server.close(()=>process.exit(0)));
