import test from "node:test";
import assert from "node:assert/strict";
import {assertNativeConsumerGraph} from "./collaboration-native-graph.mjs";

const canonicalize=path=>path.replace(/^\/var\//,"/private/var/");
const source="/private/var/proof/source";
const consumer="/private/var/proof/consumer";
const vendor="crates/breditor-collaboration/vendor";
const registry="registry+https://github.com/rust-lang/crates.io-index";

function fixture(){
 const retained=[
  ["loro","1.16.2"],["loro-common","1.16.0"],["loro-delta","1.13.0"],
  ["loro-internal","1.16.2"],["loro-kv-store","1.16.0"],["serde_columnar","0.3.14"],
 ];
 return {
  packages:[
   ...retained.map(([name,version])=>({name,id:name,version,source:null,manifest_path:`${source}/${vendor}/${name}-${version}/Cargo.toml`})),
   {name:"breditor-collaboration",id:"breditor-collaboration",source:null,manifest_path:`${source}/crates/breditor-collaboration/Cargo.toml`},
   {name:"consumer",id:"consumer",source:null,manifest_path:`${consumer}/Cargo.toml`},
   {name:"heapless",version:"0.9.4",source:registry},
  ],
  resolve:{nodes:[{id:"breditor-collaboration",features:[]}]},
 };
}
const check=metadata=>assertNativeConsumerGraph(metadata,"/var/proof/source","/var/proof/consumer",canonicalize);

test("the native source check normalizes aliases and rejects a substitute vendor directory",()=>{
 check(fixture());
 const relocated=fixture();
 relocated.packages.find(p=>p.name==="loro-delta").manifest_path=`${source}/alternate/loro-delta/Cargo.toml`;
 assert.throws(()=>check(relocated),/selected a different manifest/);
});
test("a registry fallback or duplicate cannot replace a retained collaboration dependency",()=>{
 const fallback=fixture();
 const columnar=fallback.packages.find(p=>p.name==="serde_columnar");
 columnar.source=registry;
 assert.throws(()=>check(fallback),/must use the retained collaboration dependency/);
 const duplicate=fixture();
 duplicate.packages.push(columnar);
 assert.throws(()=>check(duplicate),/must occur exactly once/);
});
test("legacy heapless dependencies, unexpected engine versions and research features reject",()=>{
 const legacy=fixture();
 legacy.packages.push({name:"heapless",version:"0.7.17",source:registry});
 assert.throws(()=>check(legacy),/legacy heapless dependency/);
 const changed=fixture();
 changed.packages.find(p=>p.name==="loro").version="1.16.3";
 assert.throws(()=>check(changed),/version drifted/);
 const research=fixture();
 research.resolve.nodes[0].features=["research"];
 assert.throws(()=>check(research));
});
