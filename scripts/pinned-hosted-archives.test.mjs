import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {existsSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {resolvePinnedArchive} from "./pinned-hosted-archives.mjs";
import {pinnedArchiveRelease,pinnedHostedArchive,pinnedHostedArchives,pinnedInputRuleReader,pinnedInputRuleWriter,
 pinnedSharedReader9439d340} from "./pinned-hosted-sdk.mjs";

const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const bytes=Buffer.from("pinned archive bytes");
const pin={filename:"example-editor-matrix-1.zip",zipSha256:sha(bytes)};

function scratch(){
 const root=mkdtempSync(join(tmpdir(),"breditor-pinned-archives-test-"));
 const local=join(root,"local"),cache=join(root,"cache");
 mkdirSync(local);
 return {root,local,cache,options:{cache,directories:[local],environment:{}}};
}
function release(body,{digest=`sha256:${pin.zipSha256}`,size=body.length}={}){
 const calls=[];
 const fetchImpl=async(url,init)=>{
  calls.push({url,headers:init.headers});
  if(url.endsWith(`/releases/tags/${pinnedArchiveRelease.tag}`)){
   return new Response(JSON.stringify({assets:[{name:pin.filename,digest,size,url:"https://api.github.com/assets/7"}]}),{status:200});
  }
  assert.equal(url,"https://api.github.com/assets/7");
  return new Response(body,{status:200});
 };
 return {calls,fetchImpl};
}

test("the release archives are exactly the three pinned hosted SDKs",()=>{
 assert.deepEqual(pinnedArchiveRelease,{repository:"s9rg/breditor",tag:"pinned-sdk-archives"});
 assert.deepEqual(pinnedHostedArchives.map(({filename,zipSha256})=>[filename,zipSha256]),[
  ["f715175d-editor-matrix-15906807072.zip","6302563ff0192e6ff985f68ee86bbe9fd6c34348e335d0e03195904a70ee0f9b"],
  ["9439d340-editor-matrix-15948256184.zip","1c50d9feb07549e3600156bca04f8582d25e23b00330d5a283aacd04fdd9a7f5"],
  ["d7349e41-editor-matrix-17230365184.zip","aed5ed16d2772f53cbf5d2537dccdad7fb234ae08f6bcab0790542c2d3ef633e"],
 ]);
 for(const source of [pinnedInputRuleReader,pinnedSharedReader9439d340,pinnedInputRuleWriter]){
  assert.ok(pinnedHostedArchive(source).filename.startsWith(source.commit.slice(0,8)));
  assert.ok(pinnedHostedArchive(source).filename.endsWith(`-${source.artifactId}.zip`));
 }
 assert.throws(()=>pinnedHostedArchive({zipSha256:"0".repeat(64)}),/No retained hosted archive/);
});

test("a verified local copy is kept under its SHA-256 and later read from that cache",async()=>{
 const {root,local,cache,options}=scratch();
 try{
  writeFileSync(join(local,pin.filename),bytes);
  const first=await resolvePinnedArchive(pin,options);
  assert.equal(first.source,"local");
  assert.equal(first.path,join(cache,pin.zipSha256,pin.filename));
  assert.deepEqual(readFileSync(first.path),bytes);
  rmSync(join(local,pin.filename));
  assert.equal((await resolvePinnedArchive(pin,options)).source,"cache");
 }finally{rmSync(root,{recursive:true,force:true});}
});

test("a copy whose SHA-256 differs from the pin is refused, never replaced",async()=>{
 const {root,local,cache,options}=scratch();
 try{
  writeFileSync(join(local,pin.filename),"changed");
  await assert.rejects(resolvePinnedArchive(pin,{...options,download:true,fetchImpl:()=>assert.fail("no download")}),/Refusing local .* differs from the pinned/);
  assert.equal(existsSync(cache),false);
  mkdirSync(join(cache,pin.zipSha256),{recursive:true});
  writeFileSync(join(cache,pin.zipSha256,pin.filename),"changed");
  await assert.rejects(resolvePinnedArchive(pin,options),/Refusing cache /);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test("offline resolution never downloads",async()=>{
 const {root,options}=scratch();
 try{
  await assert.rejects(resolvePinnedArchive(pin,{...options,fetchImpl:()=>assert.fail("no download")}),/Missing pinned archive/);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test("a release download is verified before it enters the SHA-keyed cache",async()=>{
 const {root,cache,options}=scratch();
 try{
  const {calls,fetchImpl}=release(bytes);
  const result=await resolvePinnedArchive(pin,{...options,download:true,fetchImpl,environment:{GITHUB_TOKEN:"token-value"}});
  assert.deepEqual({...result,path:undefined},{filename:pin.filename,zipSha256:pin.zipSha256,path:undefined,source:"release"});
  assert.deepEqual(readFileSync(join(cache,pin.zipSha256,pin.filename)),bytes);
  assert.deepEqual(calls.map(call=>call.url),[
   "https://api.github.com/repos/s9rg/breditor/releases/tags/pinned-sdk-archives","https://api.github.com/assets/7"]);
  assert.equal(calls[0].headers.Authorization,"Bearer token-value");
  assert.equal(calls[1].headers.Accept,"application/octet-stream");
  assert.deepEqual(readdirSync(cache),[pin.zipSha256]);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test("changed, mislabelled or oversized release assets are refused and leave no cache entry",async()=>{
 for(const [body,shape,message] of [
  [Buffer.from("tampered"),{digest:undefined},/Refusing downloaded .* differs from the pinned/],
  [bytes,{digest:`sha256:${"0".repeat(64)}`},/digest .* differs from the pin/],
  [bytes,{size:65*1024*1024},/Refusing release asset .* bytes/],
 ]){
  const {root,cache,options}=scratch();
  try{
   const {fetchImpl}=release(body,shape);
   await assert.rejects(resolvePinnedArchive(pin,{...options,download:true,fetchImpl}),message);
   assert.deepEqual(existsSync(cache)?readdirSync(cache):[],[]);
  }finally{rmSync(root,{recursive:true,force:true});}
 }
});
