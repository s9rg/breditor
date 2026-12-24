// Minimal W3C WebDriver HTTP client for a safaridriver process this script starts itself.
import assert from "node:assert/strict";
import {execFileSync,spawn} from "node:child_process";
import {once} from "node:events";
import {createServer} from "node:net";

export const safaridriverPath="/usr/bin/safaridriver";
/** W3C WebDriver key codepoints for the modifiers the native Safari fixtures need. */
export const keys=Object.freeze({Meta:"",Shift:""});
const elementKey="element-6066-11e4-a52e-4f735466cecf";

/** Return a W3C response value or throw the WebDriver error it carries. */
export function webdriverValue(status,body){
 const value=body&&typeof body==="object"&&"value" in body?body.value:undefined;
 if(status>=200&&status<300&&!(value&&typeof value==="object"&&typeof value.error==="string"))return value;
 const error=value&&typeof value==="object"&&typeof value.error==="string"?value:{error:"unknown error",message:`HTTP ${status}`};
 throw Object.assign(Error(`WebDriver ${error.error}: ${error.message??""}`.trim()),{webdriverError:error.error,status});
}

/** Build one W3C key action sequence that presses modifiers, the key, then releases in reverse. */
export function chordActions(key,modifiers=[]){
 assert.ok(typeof key==="string"&&[...key].length===1,"Expected one key");
 const held=modifiers.map(name=>{
  assert.ok(Object.hasOwn(keys,name),`Unsupported modifier ${name}`);
  return keys[name];
 });
 const actions=[...held.map(value=>({type:"keyDown",value})),{type:"keyDown",value:key},{type:"keyUp",value:key},
  ...held.toReversed().map(value=>({type:"keyUp",value}))];
 return {actions:[{type:"key",id:"keyboard",actions}]};
}

/** Parse "Included with Safari 26.6.2 (21624.5.1.11.3)". */
export function parseSafaridriverVersion(text){
 const match=/Safari ([\d.]+) \(([\d.]+)\)/u.exec(text);
 assert.ok(match,"Unexpected safaridriver version output");
 return {safari:match[1],build:match[2]};
}

export function elementId(value){
 const id=value?.[elementKey];
 assert.ok(typeof id==="string"&&id.length>0,"Expected a WebDriver element reference");
 return id;
}

export async function freePort(){
 const server=createServer();
 server.listen(0,"127.0.0.1");
 await once(server,"listening");
 const {port}=server.address();
 await new Promise(resolve=>server.close(resolve));
 return port;
}

/** Start safaridriver on a free loopback port; stop() signals only this child's pid. */
export async function startSafaridriver({path=safaridriverPath,timeoutMs=15000}={}){
 const version=parseSafaridriverVersion(execFileSync(path,["--version"],{encoding:"utf8"}));
 const port=await freePort();
 const child=spawn(path,["--port",String(port)],{stdio:["ignore","pipe","pipe"]});
 let output="";
 for(const stream of [child.stdout,child.stderr])stream.on("data",chunk=>{output=(output+chunk).slice(-4096);});
 const exited=once(child,"exit");
 const origin=`http://127.0.0.1:${port}`;
 const stop=async()=>{
  if(child.exitCode!==null||child.signalCode!==null)return;
  process.kill(child.pid,"SIGTERM");
  const timer=setTimeout(()=>{if(child.exitCode===null&&child.signalCode===null)process.kill(child.pid,"SIGKILL");},5000);
  await exited;
  clearTimeout(timer);
 };
 const deadline=Date.now()+timeoutMs;
 for(;;){
  if(child.exitCode!==null)throw Error(`safaridriver exited: ${output.trim()}`);
  try{
   const response=await fetch(`${origin}/status`);
   const value=webdriverValue(response.status,await response.json());
   if(value?.ready!==false)break;
  }catch{/* Not listening yet. */}
  if(Date.now()>deadline){await stop();throw Error("safaridriver did not become ready");}
  await new Promise(resolve=>setTimeout(resolve,100));
 }
 return {origin,port,pid:child.pid,version,stop};
}

export function createClient(origin){
 async function command(method,path,body){
  const response=await fetch(origin+path,{method,headers:body===undefined?{}:{"Content-Type":"application/json; charset=utf-8"},
   body:body===undefined?undefined:JSON.stringify(body)});
  const text=await response.text();
  let parsed;
  try{parsed=text?JSON.parse(text):{};}catch{parsed={};}
  return webdriverValue(response.status,parsed);
 }
 return {
  command,
  async newSession(){
   const value=await command("POST","/session",{capabilities:{alwaysMatch:{browserName:"safari"}}});
   assert.ok(typeof value?.sessionId==="string","Expected a WebDriver session id");
   return session(value.sessionId,value.capabilities??{});
  },
 };
 function session(id,capabilities){
  const base=`/session/${id}`;
  const call=(method,path="",body)=>command(method,base+path,body);
  return {
   id,capabilities,
   delete:()=>command("DELETE",base),
   navigate:url=>call("POST","/url",{url}),
   newTab:async()=>(await call("POST","/window/new",{type:"tab"})).handle,
   handles:()=>call("GET","/window/handles"),
   current:()=>call("GET","/window"),
   switchTo:handle=>call("POST","/window",{handle}),
   closeWindow:()=>call("DELETE","/window"),
   execute:(script,args=[])=>call("POST","/execute/sync",{script,args}),
   find:async selector=>elementId(await call("POST","/element",{using:"css selector",value:selector})),
   click:element=>call("POST",`/element/${element}/click`,{}),
   perform:actions=>call("POST","/actions",actions),
   release:()=>call("DELETE","/actions"),
   async press(key,modifiers){
    await call("POST","/actions",chordActions(key,modifiers));
    await call("DELETE","/actions");
   },
  };
 }
}
