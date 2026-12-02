/** Build the standalone relay with its local dependencies under one Cargo workspace root. */
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {copyFileSync,lstatSync,mkdirSync,readFileSync,realpathSync,writeFileSync} from "node:fs";
import {dirname,isAbsolute,join,posix,relative,sep} from "node:path";
import {pathToFileURL} from "node:url";

export const relayManifestPath="experiments/relay/Cargo.toml";
const coreManifestPath="crates/breditor-core/Cargo.toml";
const buildSources=["Cargo.toml","rust-toolchain.toml","crates/breditor-core","crates/breditor-collaboration",
 "experiments/collaboration","experiments/relay"];
const manifestSections=text=>text.split(/(?=^\[[^\[\]\r\n]+\][ \t]*\r?$)/mu);

/** Keep the relay lock and release profile while moving the package IDs inside the workspace. */
export function stageRelayWorkspace(repository,staging,metadata){
 const root=realpathSync(repository);
 const files=execFileSync("git",["ls-files","--cached","--others","--exclude-standard","-z","--",...buildSources],{
  cwd:root,encoding:"utf8",maxBuffer:8*1024*1024,
 }).split("\0").filter(Boolean);
 for(const file of new Set(files)){
  const source=join(root,file),target=join(staging,file);
  const resolved=relative(root,realpathSync(source));
  assert.ok(lstatSync(source).isFile()&&!isAbsolute(resolved)&&resolved.split(sep)[0]!=="..",
   `Invalid relay build source: ${file}`);
  mkdirSync(dirname(target),{recursive:true});
  copyFileSync(source,target);
 }
 const rootManifest=manifestSections(readFileSync(join(staging,"Cargo.toml"),"utf8"));
 const relayManifest=manifestSections(readFileSync(join(staging,relayManifestPath),"utf8"));
 const workspaceParts=rootManifest.filter(section=>section.startsWith("[workspace."));
 const standalone=relayManifest.find(section=>section.startsWith("[workspace]"));
 const patch=relayManifest.find(section=>section.startsWith("[patch.crates-io]"));
 const resolver=standalone?.match(/^resolver\s*=\s*"([123])"[ \t]*\r?$/mu)?.[1];
 assert.ok(workspaceParts.length&&resolver&&patch,"Missing relay workspace or dependency patch");
 const excluded=metadata.packages.filter(pkg=>pkg.source===null&&pkg.id!==metadata.resolve.root)
  .map(pkg=>relative(root,dirname(pkg.manifest_path)).split(sep).join("/"));
 for(const path of excluded)assert.ok(path&&!posix.isAbsolute(path)&&path.split("/")[0]!=="..","Relay dependency is outside the checkout");
 const relayPatch=patch.replace(/\bpath\s*=\s*"([^"\r\n]+)"/gu,(_,path)=>{
  const fromRoot=posix.normalize(posix.join(posix.dirname(relayManifestPath),path));
  assert.ok(!posix.isAbsolute(path)&&fromRoot.split("/")[0]!=="..","Relay patch is outside the checkout");
  return `path = ${JSON.stringify(fromRoot)}`;
 });
 const rootWorkspace=`[workspace]\nmembers = ["experiments/relay"]\nexclude = ${JSON.stringify([...new Set(excluded)].sort())}\nresolver = "${resolver}"\n\n`;
 writeFileSync(join(staging,"Cargo.toml"),rootWorkspace+relayPatch+workspaceParts.join(""));
 writeFileSync(join(staging,relayManifestPath),relayManifest.filter(section=>section!==standalone&&section!==patch).join(""));
 const core=readFileSync(join(staging,coreManifestPath),"utf8");
 assert.match(core,/^\[package\]\r?$/mu,"Core package manifest is missing");
 writeFileSync(join(staging,coreManifestPath),core.replace(/^\[package\]\r?$/mu,'[package]\nworkspace = "../.."'));
 copyFileSync(join(staging,"experiments/relay/Cargo.lock"),join(staging,"Cargo.lock"));
 return ["Cargo.toml",relayManifestPath,coreManifestPath];
}

/** Compare resolved identities, all enabled features and dependency edges. */
export function assertSameRelayCargoGraph(original,repository,staged,staging){
 const graph=(metadata,root)=>{
  const prefix=`path+${pathToFileURL(realpathSync(root)+sep).href}`;
  const normalize=id=>id.startsWith(prefix)?`path+./${id.slice(prefix.length)}`:id;
  const packages=metadata.packages.map(pkg=>normalize(pkg.id)).sort();
  const nodes=metadata.resolve.nodes.map(node=>{
   const edges=node.deps.flatMap(dep=>dep.dep_kinds.map(({kind,target})=>
    JSON.stringify([dep.name,normalize(dep.pkg),kind,target]))).sort();
   return JSON.stringify([normalize(node.id),[...node.features].sort(),edges]);
  }).sort();
  return {root:normalize(metadata.resolve.root),packages,nodes};
 };
 assert.deepEqual(graph(staged,staging),graph(original,repository),"Staged relay Cargo graph differs from the standalone locked graph");
}
