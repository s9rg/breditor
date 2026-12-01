import assert from "node:assert/strict";
import test from "node:test";
import {linuxRelayLinkage,relayNoticePaths,selectRelayExecutable} from "./build-relay-notices.mjs";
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
