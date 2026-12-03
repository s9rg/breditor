import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {createServer} from "node:http";
import {setTimeout} from "node:timers/promises";

const sample="Breditor native Safari preflight";
const fixture=createServer((_,response)=>{
  response.writeHead(200,{"Content-Type":"text/html; charset=utf-8"});
  response.end(`<!doctype html><html lang="en"><title>Safari clipboard preflight</title>
    <textarea aria-label="Copy source" id="copy">${sample}</textarea><textarea aria-label="Paste target" id="paste"></textarea>
    <script>window.clipboardEvents=[];
      for(const name of ["copy","paste"])document.addEventListener(name,event=>{
        window.clipboardEvents.push({name,eventIsTrusted:event.isTrusted});
      });
    </script></html>`);
});
fixture.listen(0,"127.0.0.1");
await once(fixture,"listening");
const origin="http://127.0.0.1:"+fixture.address().port;
const driverPort=54631;
const driver=spawn("/usr/bin/safaridriver",["--port",String(driverPort)],{stdio:"inherit"});
let session;
try {
  let ready=false;
  for(let i=0;i<20&&!ready;i++){
    try {ready=(await command("GET","/status")).ready===true;}
    catch(error) {if(driver.exitCode!==null)throw error;}
    if(!ready)await setTimeout(500);
  }
  assert.ok(ready,"Safari driver never became ready");
  const started=await command("POST","/session",{capabilities:{alwaysMatch:{browserName:"safari"}}});
  session=started.sessionId;
  assert.ok(session);
  assert.equal(started.capabilities.browserName.toLowerCase(),"safari");
  console.log(JSON.stringify({phase:"native session",browser:started.capabilities.browserName,version:started.capabilities.browserVersion,platform:started.capabilities.platformName}));
  await send("/url",{url:origin});
  await execute("const source=document.querySelector('#copy'); source.focus(); source.select();");
  await chord("c");
  await execute("document.querySelector('#paste').focus();");
  await chord("v");
  const clipboard=await execute("return {text:document.querySelector('#paste').value,events:window.clipboardEvents};");
  console.log(JSON.stringify({phase:"clipboard",events:clipboard.events,exactPaste:clipboard.text===sample}));
  assert.equal(clipboard.text,sample);
  assert.deepEqual(clipboard.events,[{name:"copy",eventIsTrusted:true},{name:"paste",eventIsTrusted:true}]);
} finally {
  if(session)await command("DELETE","/session/"+session).catch(()=>{});
  driver.kill();
  fixture.close();
}

async function command(method,path,data) {
  const response=await fetch("http://127.0.0.1:"+driverPort+path,{
    method,
    ...(data===undefined?{}:{headers:{"Content-Type":"application/json"},body:JSON.stringify(data)}),
    signal:AbortSignal.timeout(30000),
  });
  const {value}=await response.json();
  if(!response.ok)throw Error(method+" "+path+" failed: "+(value?.message??response.status));
  return value;
}
function send(path,data) {return command("POST","/session/"+session+path,data);}
function execute(script) {return send("/execute/sync",{script,args:[]});}
function chord(key) {
  const commandKey="\uE03D";
  return send("/actions",{actions:[{type:"key",id:"keyboard",
    actions:[{type:"keyDown",value:commandKey},{type:"keyDown",value:key},
      {type:"keyUp",value:key},{type:"keyUp",value:commandKey}]}]});
}
