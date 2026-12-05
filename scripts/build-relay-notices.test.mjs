import assert from "node:assert/strict";
import test from "node:test";
import {mkdirSync,mkdtempSync,realpathSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {linuxRelayLinkage,relayNoticePaths,selectRelayExecutable} from "./build-relay-notices.mjs";
import {assertSameStandaloneCargoGraph} from "./standalone-cargo-workspace.mjs";
import {candidateReleasePlan} from "./candidate-release/plan.mjs";

test("the relay inventory binds only to the server executable Cargo reported",()=>{
 const target={name:"breditor-collab-relay",kind:["bin"]};
 const artifact={reason:"compiler-artifact",target,package_id:"locked relay",profile:{test:false},executable:"release/bin"};
 const unrelated=[
  {...artifact,package_id:"different source"},
  {...artifact,profile:{test:true},executable:"release/deps/bin"},
  {...artifact,target:{...target,kind:["example"]},executable:"release/examples/bin"},
  {...artifact,executable:null},
 ];
 assert.equal(selectRelayExecutable([...unrelated,artifact],"locked relay"),"release/bin");
 assert.throws(()=>selectRelayExecutable(unrelated,"locked relay"),/Expected one executable/);
 assert.throws(()=>selectRelayExecutable([artifact,{...artifact,executable:"another/bin"}],"locked relay"),/Expected one executable/);
});

test("both candidate profiles record fresh native dependency evidence after relay tests",()=>{
 for(const profile of ["full","functional"]){
  const {checks}=candidateReleasePlan({profile});
  const relay=checks.findIndex(stage=>stage.id==="relay-native");
  const inventory=checks.findIndex(stage=>stage.id==="relay-native-dependency-notices");
  assert.ok(relay>=0&&inventory>relay);
  assert.deepEqual(checks[inventory].args,["scripts/build-relay-notices.mjs"]);
  assert.equal(checks[inventory].env.CARGO_TARGET_DIR,checks[relay].env.CARGO_TARGET_DIR);
  assert.deepEqual(checks[inventory].artifacts,relayNoticePaths.map(path=>({path,fresh:true,retain:true})));
 }
});

test("the installed browser matrix requires the release relay from the candidate inventory",()=>{
 const {checks}=candidateReleasePlan();
 const inventory=checks.findIndex(stage=>stage.id==="relay-native-dependency-notices");
 const matrix=checks.findIndex(stage=>stage.id==="installed-editor-browser-matrix");
 assert.ok(inventory>=0&&matrix>inventory);
 assert.deepEqual(checks[matrix].args,["scripts/check-editor-browser.mjs","--candidate-relay"]);
});

test("Linux relay evidence records the loader, sorted libraries and search paths without running it",()=>{
 const output=`
      [Requesting program interpreter: /lib64/ld-linux-x86-64.so.2]
 0x0000000000000001 (NEEDED)             Shared library: [libm.so.6]
 0x0000000000000001 (NEEDED)             Shared library: [libc.so.6]
 0x000000000000001d (RUNPATH)            Library runpath: [$ORIGIN]
 `;
 assert.deepEqual(linuxRelayLinkage(output),{format:"elf",interpreter:"/lib64/ld-linux-x86-64.so.2",
  libraries:["libc.so.6","libm.so.6"],searchPaths:["$ORIGIN"]});
 assert.deepEqual(linuxRelayLinkage("There is no dynamic section in this file."),
  {format:"elf",interpreter:null,libraries:[],searchPaths:[]});
 assert.throws(()=>linuxRelayLinkage(""),/Missing ELF linkage evidence/);
});


test("relay workspace comparison accepts relocation and rejects feature or edge drift",()=>{
 const directory=realpathSync(mkdtempSync(join(tmpdir(),"breditor-relay-graph-")));
 try{
  const original=join(directory,"source"),staged=join(directory,"staged source");
  mkdirSync(original);
  mkdirSync(staged);
  const fixture=(root,features=["server"],kind=null)=>{
   const relay=`path+${pathToFileURL(join(root,"experiments/relay")).href}#0.1.0`;
   const core=`path+${pathToFileURL(join(root,"crates/breditor-core")).href}#0.3.0-alpha.22`;
   return {workspace_members:[relay],packages:[{id:relay},{id:core}],resolve:{root:relay,nodes:[
    {id:relay,features,deps:[{name:"breditor_core",pkg:core,dep_kinds:[{kind,target:null}]}]},
    {id:core,features:[],deps:[]},
   ]}};
  };
  assertSameStandaloneCargoGraph(fixture(original),original,fixture(staged),staged);
  const extraMember=fixture(staged);
  extraMember.workspace_members.push(extraMember.packages[1].id);
  assert.throws(()=>assertSameStandaloneCargoGraph(fixture(original),original,extraMember,staged),/added packages as members/);
  for(const changed of [fixture(staged,["server","added"]),fixture(staged,["server"],"build")]){
   assert.throws(()=>assertSameStandaloneCargoGraph(fixture(original),original,changed,staged),/Staged Cargo graph differs/);
  }
 }finally{rmSync(directory,{recursive:true,force:true});}
});
