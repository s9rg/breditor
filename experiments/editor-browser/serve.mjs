// Exact immutable production files from the retained clean installed consumer, not workspace modules.
import {randomBytes} from "node:crypto";
import {createServer} from "node:http";
import {readFileSync,readdirSync} from "node:fs";
import {resolve} from "node:path";
import {editorBrowserPort} from "./port.mjs";
import {strictContentSecurityPolicy} from "../../tests/csp/policy.mjs";
const port=editorBrowserPort();
const consumer=process.env["BREDITOR_EDITOR_CONSUMER"]??JSON.parse(readFileSync("target/editor-installed-consumer.json","utf8")).consumer,resources=new Map(),mime={"html":"text/html; charset=utf-8","js":"text/javascript; charset=utf-8","css":"text/css; charset=utf-8","wasm":"application/wasm"};
function walk(directory,prefix=""){for(const entry of readdirSync(directory,{withFileTypes:true})){const key=`${prefix}/${entry.name}`;if(entry.isDirectory())walk(resolve(directory,entry.name),key);else if(entry.isFile()){const type=mime[entry.name.split(".").at(-1)];if(type)resources.set(key,[type,readFileSync(resolve(directory,entry.name))]);}}}
walk(resolve(consumer,"dist"));resources.set("/",resources.get("/index.html"));
const server=createServer((request,response)=>{
 const path=request.url?.split("?")[0],value=request.method==="GET"?resources.get(path):undefined;
 if(!value){response.writeHead(404);response.end("Not found");return;}
 const [type,bytes]=value,headers={"Content-Type":type,"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"};
 if(path==="/crash-recovery.html"||path==="/shared-crash-profiles.html"){
  const nonce=randomBytes(18).toString("base64");
  response.writeHead(200,{...headers,"Content-Security-Policy":strictContentSecurityPolicy(nonce)});
  response.end(bytes.toString("utf8").replaceAll("BREDITOR_TEST_STYLE_NONCE",nonce));
  return;
 }
 response.writeHead(200,headers);response.end(bytes);
});
server.listen(port,"127.0.0.1",()=>console.log(`Installed SDK production consumer http://127.0.0.1:${port}/`));for(const signal of ["SIGTERM","SIGINT"])process.on(signal,()=>server.close(()=>process.exit(0)));
