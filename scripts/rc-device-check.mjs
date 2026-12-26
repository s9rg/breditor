// Serve the release-candidate device check page (experiments/rc-device-check/) to the local network.
//
//   npm run rc:device-check:build          # build the editor packages, the rich Wasm runtime and the page
//   npm run rc:device-check                # serve the built page
//
// Phones and other computers on the same network open the printed https:// address. The certificate
// is a self-signed one made for this run (the browser warns once; accept it for this address). The
// editor needs a secure context, so plain http:// works only on this computer (http://127.0.0.1).
// Results that testers send are saved under target/rc-device-check/results/. Record them with
// scripts/record-rc-device-check.mjs. See docs/RC_DEVICE_CHECKLIST.md.
import {execFileSync} from "node:child_process";
import {createHash,randomBytes} from "node:crypto";
import {existsSync,mkdirSync,readFileSync,readdirSync,realpathSync,writeFileSync} from "node:fs";
import {createServer as createHttpServer} from "node:http";
import {createServer as createHttpsServer} from "node:https";
import {networkInterfaces} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {parseArgs} from "node:util";
import {validateResult,resultByteLimit} from "../experiments/rc-device-check/steps.mjs";

const repository=resolve(fileURLToPath(new URL("..",import.meta.url)));
const mime={html:"text/html; charset=utf-8",js:"text/javascript; charset=utf-8",mjs:"text/javascript; charset=utf-8",
 css:"text/css; charset=utf-8",wasm:"application/wasm",svg:"image/svg+xml",json:"application/json"};
const sha256=bytes=>createHash("sha256").update(bytes).digest("hex");

/** Every servable file of the built page, by URL path. */
export function readPage(dist){
 const files=new Map();
 const walk=(directory,prefix)=>{
  for(const entry of readdirSync(directory,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
   const path=join(directory,entry.name),url=`${prefix}/${entry.name}`;
   if(entry.isDirectory())walk(path,url);
   else if(entry.isFile()){const type=mime[entry.name.split(".").at(-1)];if(type)files.set(url,[type,readFileSync(path)]);}
  }
 };
 walk(dist,"");
 if(!files.has("/index.html"))throw Error(`No built page in ${dist}. Run npm run rc:device-check:build first.`);
 return files;
}

/** What a result records about the served build: the commit it was built from and the served bytes. */
export function buildInfo(files,{headCommit=null,headDirty=null}={}){
 const built=files.has("/rc-build.json")?JSON.parse(files.get("/rc-build.json")[1].toString("utf8")):{};
 const served=[...files].filter(([path])=>path!=="/rc-build.json").map(([path,[,bytes]])=>({path,sha256:sha256(bytes)}));
 return {builtCommit:built.builtCommit??null,builtDirty:built.builtDirty??null,builtAt:built.builtAt??null,headCommit,headDirty,
  bundleSha256:sha256(JSON.stringify(served)),wasm:served.filter(({path})=>path.endsWith(".wasm"))};
}

/** The request handler: the page, /build-info.json, and POST /result (saved under `results`). */
export function createHandler({files,info,results,now=()=>new Date()}){
 const infoBytes=Buffer.from(JSON.stringify(info));
 const send=(response,status,type,body)=>{
  response.writeHead(status,{"Content-Type":type,"Content-Length":Buffer.byteLength(body),"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});
  response.end(body);
 };
 return async(request,response)=>{
  const path=decodeURIComponent(new URL(request.url??"/","http://local").pathname);
  if(path==="/result"){
   if(request.method!=="POST")return send(response,405,"text/plain","Use POST");
   const scheme=request.socket.encrypted?"https":"http";
   if(request.headers.origin!==`${scheme}://${request.headers.host}`)return send(response,403,"text/plain","Cross-origin result refused");
   if(!(request.headers["content-type"]??"").startsWith("application/json"))return send(response,415,"text/plain","Expected application/json");
   const chunks=[];let size=0;
   for await(const chunk of request){
    size+=chunk.length;
    if(size>resultByteLimit){response.setHeader("Connection","close");return send(response,413,"text/plain","Result too large");}
    chunks.push(chunk);
   }
   let result;
   try{result=validateResult(JSON.parse(Buffer.concat(chunks).toString("utf8")));}
   catch(error){return send(response,422,"text/plain",error.message);}
   mkdirSync(results,{recursive:true});
   const file=`${now().toISOString().replace(/[:.]/gu,"-")}-${result.profile}-${randomBytes(3).toString("hex")}.json`;
   writeFileSync(join(results,file),`${JSON.stringify(result,null,1)}\n`,{flag:"wx"});
   console.log(`Saved ${result.profile} result from "${result.device.label}": ${join(results,file)}`);
   return send(response,201,"application/json",JSON.stringify({file}));
  }
  if(request.method!=="GET"&&request.method!=="HEAD")return send(response,405,"text/plain","Method not allowed");
  if(path==="/build-info.json")return send(response,200,"application/json",infoBytes);
  const file=files.get(path==="/"?"/index.html":path);
  if(!file)return send(response,404,"text/plain","Not found");
  send(response,200,file[0],file[1]);
 };
}

/** IPv4 addresses on this machine's network interfaces, excluding loopback. */
export function lanAddresses(){
 return Object.values(networkInterfaces()).flat().filter(item=>item&&item.family==="IPv4"&&!item.internal).map(item=>item.address);
}

/** A self-signed certificate for this machine's current addresses, reused while the addresses stay the same. */
function certificate(directory,addresses){
 mkdirSync(directory,{recursive:true});
 const names=["DNS:localhost","IP:127.0.0.1",...addresses.map(address=>`IP:${address}`)].join(",");
 const key=join(directory,"key.pem"),cert=join(directory,"cert.pem"),stamp=join(directory,"names.txt");
 const fresh=existsSync(key)&&existsSync(cert)&&existsSync(stamp)&&readFileSync(stamp,"utf8")===names;
 if(!fresh){
  execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-keyout",key,"-out",cert,"-days","30",
   "-subj","/CN=Breditor RC device check","-addext",`subjectAltName=${names}`],{stdio:["ignore","ignore","pipe"]});
  writeFileSync(stamp,names);
 }
 return {key:readFileSync(key),cert:readFileSync(cert)};
}

/** The WHATWG Fetch "bad ports": browsers refuse them, and iOS Safari just shows a blank page (4190,
 * the old default, is one). https://fetch.spec.whatwg.org/#port-blocking */
export const browserBlockedPorts=new Set([1,7,9,11,13,15,17,19,20,21,22,23,25,37,42,43,53,69,77,79,87,95,101,102,103,104,109,110,111,113,115,117,119,123,135,137,139,143,161,179,389,427,465,512,513,514,515,526,530,531,532,540,548,554,556,563,587,601,636,989,990,993,995,1719,1720,1723,2049,3659,4045,4190,5060,5061,6000,6566,6665,6666,6667,6668,6669,6679,6697,10080]);
export const defaultPorts=Object.freeze({secure:4192,local:4191});
/** A listening port a phone's browser will actually open, or an explanation of why not. */
export function checkPort(name,value){
 const port=Number(value);
 if(!Number.isInteger(port)||port<1||port>65535)throw Error(`--${name} must be a port number from 1 to 65535, not "${value}"`);
 if(browserBlockedPorts.has(port))throw Error(`--${name} ${port} is on the browsers' blocked-port list; Safari and Chrome will not open it. Pick another port.`);
 return port;
}

async function main(args){
 const {values}=parseArgs({args,options:{
  build:{type:"boolean",default:false},port:{type:"string",default:String(defaultPorts.secure)},"local-port":{type:"string",default:String(defaultPorts.local)},
  host:{type:"string",default:"0.0.0.0"},cert:{type:"string"},key:{type:"string"},
  results:{type:"string",default:join(repository,"target/rc-device-check/results")},
 }});
 const securePort=checkPort("port",values.port),localPort=checkPort("local-port",values["local-port"]);
 if(values.build)execFileSync("npm",["run","rc:device-check:build"],{cwd:repository,stdio:"inherit"});
 const dist=join(repository,"target/rc-device-check/dist");
 const files=readPage(dist);
 const git=(...rest)=>execFileSync("git",rest,{cwd:repository,encoding:"utf8"}).trim();
 const info=buildInfo(files,{headCommit:git("rev-parse","HEAD"),headDirty:git("status","--porcelain","--untracked-files=no").length>0});
 const handler=createHandler({files,info,results:resolve(values.results)});
 const handle=(request,response)=>{handler(request,response).catch(error=>{console.error(error);if(!response.headersSent)response.writeHead(500).end();});};
 const addresses=lanAddresses();
 if(Boolean(values.cert)!==Boolean(values.key))throw Error("Use --cert and --key together");
 const tls=values.cert?{cert:readFileSync(values.cert),key:readFileSync(values.key)}:certificate(join(repository,"target/rc-device-check/tls"),addresses);
 const secure=createHttpsServer(tls,handle),local=createHttpServer(handle);
 await Promise.all([
  new Promise((ready,reject)=>{secure.once("error",reject);secure.listen(securePort,values.host,ready);}),
  new Promise((ready,reject)=>{local.once("error",reject);local.listen(localPort,"127.0.0.1",ready);}),
 ]);
 console.log(`RC device check: build ${info.builtCommit?.slice(0,12)??"unknown"}${info.builtDirty?" (dirty)":""}, head ${info.headCommit.slice(0,12)}${info.headDirty?" (dirty)":""}, bundle ${info.bundleSha256.slice(0,12)}`);
 if(info.builtCommit!==info.headCommit)console.log("Warning: the page was built from another commit. Rebuild with npm run rc:device-check -- --build.");
 console.log(`This computer:      http://127.0.0.1:${local.address().port}/`);
 for(const address of addresses)console.log(`Phones and others:  https://${address}:${secure.address().port}/`);
 if(!addresses.length)console.log("No network address found; connect this computer to the same Wi-Fi as the devices.");
 console.log(`Results are saved in ${resolve(values.results)}. Press Ctrl+C to stop.`);
 for(const signal of ["SIGINT","SIGTERM"])process.once(signal,()=>{secure.close();local.close();secure.closeAllConnections?.();local.closeAllConnections?.();});
}

const entry=process.argv[1];
if(entry&&existsSync(entry)&&realpathSync(entry)===realpathSync(fileURLToPath(import.meta.url)))await main(process.argv.slice(2));
