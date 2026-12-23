/** The live-provider harness against local fakes of the CKBox, CKFinder 3 and Uploadcare HTTP APIs. No network. */
import assert from "node:assert/strict";
import {createHmac} from "node:crypto";
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {after,test} from "node:test";
import {main,makeTestPng,parseEnvFile,rasterHeaderSize} from "./qualify-live-image-providers.mjs";

const directory=mkdtempSync(join(tmpdir(),"breditor-live-providers-"));
after(()=>rmSync(directory,{recursive:true,force:true}));
// An empty env file keeps a developer's own .env.live-providers out of these tests.
const emptyEnv=join(directory,"empty.env");
writeFileSync(emptyEnv,"");
const env={
 CKBOX_TOKEN_URL:"https://token.example.com/ckbox?key=token-query-secret",CKBOX_TOKEN_AUTHORIZATION:"Basic token-header-secret",
 CKFINDER_CONNECTOR_URL:"https://files.example.com/ckfinder/connector",CKFINDER_COOKIE:"session=finder-cookie-secret",
 UPLOADCARE_PUBLIC_KEY:"demopublickey",UPLOADCARE_SECRET_KEY:"uploadcare-secret-value",
};
const jwt="eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJ0ZXN0In0.c2lnbmF0dXJl";
async function verifyLocalToken(token){
 const [header,payload,signature]=token.split(".");
 assert.equal(createHmac("sha256","ckbox-access-key-secret").update(`${header}.${payload}`).digest("base64url"),signature);
 const claims=JSON.parse(Buffer.from(payload,"base64url").toString());
 assert.deepEqual([claims.aud,claims.sub,claims.auth],["env-123","breditor-live-qualification",{ckbox:{role:"admin"}}]);
 assert.equal(typeof claims.iat,"number");
}
const uuid=n=>`00000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
const reply=(body,init={})=>new Response(typeof body==="string"||body instanceof Uint8Array?body:JSON.stringify(body),init);

/** In-memory providers. `faults` switches individual misbehaviours on. */
function fakeProviders(faults={}){
 const ckbox=new Map(),finder=new Map(),uploadcare=new Map(),requests=[];
 let next=1;
 const deliver=(entry)=>faults.redirect?new Response(null,{status:302,headers:{location:"https://elsewhere.example.net/x"}}):
  reply(faults.recompress?makeTestPng(64,32,"recompressed"):entry.bytes,{headers:{"content-type":`${entry.mime}; charset=binary`}});
 async function fetchFake(input,init={}){
  const url=new URL(input),method=init.method??"GET",headers=new Headers(init.headers);
  requests.push({url:url.href,method,headers:Object.fromEntries(headers)});
  assert.ok(init.signal instanceof AbortSignal,"every request carries a timeout signal");
  // CKBox
  if(url.origin==="https://token.example.com"){assert.equal(headers.get("authorization"),env.CKBOX_TOKEN_AUTHORIZATION);return reply(jwt);}
  if(url.origin==="https://api.ckbox.io"){
   const token=headers.get("authorization");
   if(token!==jwt)await verifyLocalToken(token);
   if(url.pathname==="/categories")return reply({items:[{id:"docs",name:"Docs",extensions:["pdf"]},{id:"images",name:"Images",extensions:["png","gif","jpg"]}]});
   if(url.pathname==="/assets"&&method==="POST"){
    const form=init.body;assert.equal(form.get("categoryId"),"images");
    const file=form.get("file"),id=`asset${next++}`;
    ckbox.set(id,{name:file.name,mime:file.type,bytes:new Uint8Array(await file.arrayBuffer())});return reply({id},{status:201});
   }
   if(url.pathname==="/assets"){assert.equal(url.searchParams.get("categoryId"),"images");return reply({items:[...ckbox.keys()].map(id=>({id})),totalCount:ckbox.size});}
   const id=decodeURIComponent(url.pathname.slice("/assets/".length));
   if(method==="DELETE"){if(faults.deleteFails)return reply("no",{status:500});ckbox.delete(id);return new Response(null,{status:204});}
   const entry=ckbox.get(id);
   return entry?reply({id,name:entry.name,url:`https://ckbox.cdn.example.com/env/assets/${id}/file`}):reply("missing",{status:404});
  }
  if(url.origin==="https://ckbox.cdn.example.com")return deliver(ckbox.get(url.pathname.split("/")[3]));
  // CKFinder 3
  if(url.origin==="https://files.example.com"&&url.pathname==="/ckfinder/connector"){
   const command=url.searchParams.get("command"),cookie=headers.get("cookie")??"";
   assert.match(cookie,/session=finder-cookie-secret/u);
   if(command==="Init")return reply({enabled:true,resourceTypes:[{name:"Files",url:"/userfiles/files/"},{name:"Images",url:"https://files.example.com/userfiles/images/"}]});
   assert.equal(url.searchParams.get("type"),"Images");assert.equal(url.searchParams.get("currentFolder"),"/");
   const csrf=/ckCsrfToken=([0-9a-f]+)/u.exec(cookie)?.[1];
   if(command==="FileUpload"){
    assert.equal(init.body.get("ckCsrfToken"),csrf);
    const file=init.body.get("upload");finder.set(file.name,{mime:file.type,bytes:new Uint8Array(await file.arrayBuffer())});
    return reply({resourceType:"Images",currentFolder:{path:"/",url:"/userfiles/images/"},fileName:file.name,uploaded:1});
   }
   if(command==="GetFiles")return reply({files:[...finder.keys()].map(name=>({name,size:1}))});
   if(command==="GetFileUrl")return faults.noGetFileUrl?reply({error:{number:10}},{status:400}):reply({url:`https://files.example.com/userfiles/images/${encodeURIComponent(url.searchParams.get("fileName"))}`});
   if(command==="DeleteFiles"){
    const body=new URLSearchParams(init.body);assert.equal(body.get("ckCsrfToken"),csrf);assert.equal(body.get("files[0][type]"),"Images");
    finder.delete(body.get("files[0][name]"));return reply({deleted:1});
   }
  }
  if(url.origin==="https://files.example.com"&&url.pathname.startsWith("/userfiles/images/"))return deliver(finder.get(decodeURIComponent(url.pathname.slice(18))));
  // Uploadcare
  if(url.href==="https://upload.uploadcare.com/base/"){
   const form=init.body;
   assert.deepEqual([...form.keys()].sort(),["UPLOADCARE_PUB_KEY","UPLOADCARE_STORE","file"]);
   assert.equal(form.get("UPLOADCARE_PUB_KEY"),env.UPLOADCARE_PUBLIC_KEY);assert.equal(form.get("UPLOADCARE_STORE"),"1");
   const file=form.get("file"),id=uuid(next++);
   uploadcare.set(id,{mime:file.type,bytes:new Uint8Array(await file.arrayBuffer()),removed:null});return reply({file:id});
  }
  if(url.origin==="https://api.uploadcare.com"){
   assert.equal(headers.get("authorization"),`Uploadcare.Simple ${env.UPLOADCARE_PUBLIC_KEY}:${env.UPLOADCARE_SECRET_KEY}`);
   assert.equal(headers.get("accept"),"application/vnd.uploadcare-v0.7+json");
   if(url.pathname==="/files/")return reply({results:[...uploadcare.keys()].map(id=>({uuid:id}))});
   const id=url.pathname.split("/")[2],entry=uploadcare.get(id);
   if(method==="DELETE"){entry.removed="2026-12-22T00:00:00Z";return reply({uuid:id,datetime_removed:entry.removed});}
   return reply({uuid:id,is_image:true,size:entry.bytes.byteLength,datetime_stored:"2026-12-22T00:00:00Z",original_file_url:`https://abc123.ucarecd.net/${id}/image.png`});
  }
  if(url.origin==="https://abc123.ucarecd.net"){
   const [,id,...operations]=url.pathname.split("/").filter(Boolean).length?["",...url.pathname.split("/").filter(Boolean)]:[];
   const entry=uploadcare.get(id);
   if(operations.length===0)return deliver(entry);
   assert.deepEqual(operations,["-","crop","32x16","0,0"]);
   return reply(makeTestPng(32,16,"crop"),{headers:{"content-type":"image/png"}});
  }
  throw new Error(`Unexpected request ${method} ${url.href}`);
 }
 return {fetchFake,ckbox,finder,uploadcare,requests};
}
async function run(argv,environment,fake){
 const out=join(directory,`${Math.random().toString(16).slice(2)}.json`),lines=[];
 const code=await main([...argv,"--out",out,"--env-file",emptyEnv],{environment,fetchImpl:fake.fetchFake,log:line=>lines.push(line),runId:"20261222000000-abcdef"});
 const text=readFileSync(out,"utf8");
 return {code,text,report:JSON.parse(text),lines};
}

test("env files parse KEY=VALUE lines without interpolation",()=>{
 assert.deepEqual(parseEnvFile("# comment\nA_KEY=1\nexport B_KEY=\"two words\"\n\nC_KEY='x=y'\n"),{A_KEY:"1",B_KEY:"two words",C_KEY:"x=y"});
 assert.throws(()=>parseEnvFile("lowercase=1"),/line 1/u);
 assert.deepEqual(rasterHeaderSize(makeTestPng(64,32,"r")),{width:64,height:32});
});

test("skips every provider clearly without credentials and makes no request",async()=>{
 const fake=fakeProviders(),{code,report,lines}=await run([],{},fake);
 assert.equal(code,0);
 assert.deepEqual(report.providers.map(({provider,status,missing})=>[provider,status,missing]),[
  ["ckbox","skipped",["CKBOX_ENVIRONMENT_ID + CKBOX_ACCESS_KEY","CKBOX_TOKEN_URL"]],["ckfinder","skipped",["CKFINDER_CONNECTOR_URL"]],["uploadcare","skipped",["UPLOADCARE_PUBLIC_KEY + UPLOADCARE_SECRET_KEY"]]]);
 assert.equal(fake.requests.length,0);
 assert.ok(lines.every(line=>!line.startsWith("SKIPPED")||line.includes("docs/LIVE_IMAGE_PROVIDER_QUALIFICATION.md")));
 assert.equal((await run(["--require-all"],{},fakeProviders())).code,2);
});

test("qualifies all three providers end to end, cleans up and never records a secret",async()=>{
 const fake=fakeProviders(),{code,text,report}=await run([],env,fake);
 assert.equal(code,0,text);
 for(const provider of report.providers){
  assert.equal(provider.status,"pass",JSON.stringify(provider,null,1));
  assert.deepEqual(provider.leftovers,[]);
 }
 const steps=Object.fromEntries(report.providers.map(({provider,steps})=>[provider,steps.map(({step,status})=>`${status} ${step}`)]));
 const name=extension=>`breditor-live-20261222000000-abcdef.${extension}`;
 assert.deepEqual(steps.uploadcare,["pass upload "+name("png"),"pass upload "+name("gif"),"pass browse "+name("png"),"pass pick "+name("png"),
  "pass resolve "+name("png")+" original","pass resolve "+name("png")+" crop","pass browse "+name("gif"),"pass pick "+name("gif"),
  "pass resolve "+name("gif")+" original","pass delete "+name("png"),"pass delete "+name("gif")]);
 assert.deepEqual(steps.ckbox.slice(0,2),["pass token","pass category"]);
 assert.ok(steps.ckfinder.includes("pass resolve "+name("gif")));
 const gif=report.providers[2].steps.find(step=>step.step==="resolve "+name("gif")+" original");
 assert.deepEqual([gif.data.mime,gif.data.width,gif.data.height,gif.data.sha256],["image/gif",4,4,"45bf9c8f0f4e0ca9d8fcaf90e5328ab928d924bdd095abf9b5461bb182c497b5"]);
 assert.equal(fake.ckbox.size+fake.finder.size,0);
 assert.ok([...fake.uploadcare.values()].every(entry=>entry.removed));
 for(const secret of ["token-query-secret","token-header-secret","finder-cookie-secret","uploadcare-secret-value",jwt])assert.ok(!text.includes(secret),secret);
});

test("a redirecting delivery fails the resolve step, and cleanup still runs",async()=>{
 const fake=fakeProviders({redirect:true}),{code,report}=await run(["ckfinder"],env,fake);
 assert.equal(code,1);
 const [finder]=report.providers;
 assert.equal(finder.status,"fail");
 assert.match(finder.steps.find(step=>step.step.startsWith("resolve")).detail,/redirects \(HTTP 302/u);
 assert.deepEqual(finder.leftovers,[]);
 assert.equal(fake.finder.size,0);
});

test("re-encoded delivery bytes fail the digest comparison",async()=>{
 const {code,report}=await run(["ckbox"],env,fakeProviders({recompress:true}));
 assert.equal(code,1);
 assert.match(report.providers[0].steps.find(step=>step.step.startsWith("resolve")&&step.status==="fail").detail,/differ from the uploaded/u);
});

test("a failed deletion is reported as a leftover the owner removes by hand",async()=>{
 const {code,report,lines}=await run(["ckbox"],env,fakeProviders({deleteFails:true}));
 assert.equal(code,1);
 assert.equal(report.providers[0].leftovers.length,2);
 assert.ok(lines.some(line=>line.startsWith("  LEFTOVER CKBox asset")));
});

test("CKFinder falls back to the resource type URL when GetFileUrl is unavailable",async()=>{
 const {code,report}=await run(["ckfinder"],env,fakeProviders({noGetFileUrl:true}));
 assert.equal(code,0,JSON.stringify(report,null,1));
});

test("CKBox signs its token locally from the environment id and access key",async()=>{
 const local={CKBOX_ENVIRONMENT_ID:"env-123",CKBOX_ACCESS_KEY:"ckbox-access-key-secret"};
 const fake=fakeProviders(),{code,text,report}=await run(["ckbox"],local,fake);
 assert.equal(code,0,text);
 assert.equal(report.providers[0].steps[0].detail,"JWT signed locally from the access key (not recorded)");
 assert.ok(!fake.requests.some(request=>request.url.startsWith("https://token.example.com")));
 assert.ok(!text.includes("ckbox-access-key-secret"));
});
