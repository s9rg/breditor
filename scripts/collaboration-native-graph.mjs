/** Verify the dependency graph selected by the standalone native consumer. */
import assert from "node:assert/strict";
import {realpathSync} from "node:fs";
import {join,relative,sep} from "node:path";
import {repository,vendoredCollaborationPaths,vendoredCollaborationVersions} from "./build-runtime-notices.mjs";

export function assertNativeConsumerGraph(metadata,source,consumer,canonicalize=realpathSync){
 const sourcePrefix=canonicalize(source)+sep,consumerPrefix=canonicalize(consumer)+sep;
 for(const [name,version] of Object.entries(vendoredCollaborationVersions)){
  const packages=metadata.packages.filter(p=>p.name===name);
  assert.equal(packages.length,1,`Downstream ${name} must occur exactly once`);
  const [selected]=packages;
  assert.equal(selected.version,version,`Downstream ${name} version drifted`);
  assert.equal(selected.source,null,`Downstream ${name} must use the retained collaboration dependency`);
  const manifest=relative(repository,join(vendoredCollaborationPaths[name],"Cargo.toml"));
  assert.equal(canonicalize(selected.manifest_path),canonicalize(join(source,manifest)),`Downstream ${name} selected a different manifest`);
 }
 assert.deepEqual(metadata.packages.filter(p=>p.name==="heapless").map(p=>p.version),["0.9.4"],"Downstream graph re-enabled a legacy heapless dependency");
 for(const p of metadata.packages.filter(p=>p.source===null)){
  const path=canonicalize(p.manifest_path);
  assert.ok(path.startsWith(sourcePrefix)||path.startsWith(consumerPrefix),`Native source candidate escaped its copied tree: ${p.name}`);
 }
 const library=metadata.packages.find(p=>p.name==="breditor-collaboration");
 assert.ok(library);
 assert.equal(library.source,null);
 const node=metadata.resolve.nodes.find(n=>n.id===library.id);
 assert.ok(node);
 assert.ok(!node.features.includes("research"));
}
