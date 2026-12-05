/** Stage a standalone Cargo package with its local dependencies under one workspace root. */
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {copyFileSync,lstatSync,mkdirSync,readFileSync,realpathSync,writeFileSync} from "node:fs";
import {dirname,isAbsolute,join,posix,relative,sep} from "node:path";
import {pathToFileURL} from "node:url";

const coreManifestPath="crates/breditor-core/Cargo.toml";
const workspaceSources=["Cargo.toml","rust-toolchain.toml","crates/breditor-core"];
const manifestSections=text=>text.split(/(?=^\[[^\[\]\r\n]+\][ \t]*\r?$)/mu);

/** Keep the original lock and profiles while moving the package IDs inside the workspace. */
export function stageStandaloneCargoWorkspace(repository,staging,metadata,{manifestPath,sources}){
 const root=realpathSync(repository);
 const files=execFileSync("git",["ls-files","--cached","--others","--exclude-standard","-z","--",...workspaceSources,...sources],{
  cwd:root,encoding:"utf8",maxBuffer:8*1024*1024,
 }).split("\0").filter(Boolean);
 for(const file of new Set(files)){
  const source=join(root,file),target=join(staging,file);
  const resolved=relative(root,realpathSync(source));
  assert.ok(lstatSync(source).isFile()&&!isAbsolute(resolved)&&resolved.split(sep)[0]!=="..",
   `Invalid standalone Cargo build source: ${file}`);
  mkdirSync(dirname(target),{recursive:true});
  copyFileSync(source,target);
 }
 const rootManifest=manifestSections(readFileSync(join(staging,"Cargo.toml"),"utf8"));
 const packageManifest=manifestSections(readFileSync(join(staging,manifestPath),"utf8"));
 const workspaceParts=rootManifest.filter(section=>section.startsWith("[workspace."));
 const standalone=packageManifest.find(section=>section.startsWith("[workspace]"));
 const patch=packageManifest.find(section=>section.startsWith("[patch.crates-io]"));
 const profiles=packageManifest.filter(section=>section.startsWith("[profile."));
 const resolver=standalone?.match(/^resolver\s*=\s*"([123])"[ \t]*\r?$/mu)?.[1];
 assert.ok(workspaceParts.length&&resolver,"Missing standalone Cargo workspace");
 const excluded=metadata.packages.filter(pkg=>pkg.source===null&&pkg.id!==metadata.resolve.root)
  .map(pkg=>relative(root,dirname(pkg.manifest_path)).split(sep).join("/"));
 for(const path of excluded)assert.ok(path&&!posix.isAbsolute(path)&&path.split("/")[0]!=="..","Cargo dependency is outside the checkout");
 const member=posix.dirname(manifestPath);
 const relocatedPatch=(patch??"").replace(/\bpath\s*=\s*"([^"\r\n]+)"/gu,(_,path)=>{
  const fromRoot=posix.normalize(posix.join(member,path));
  assert.ok(!posix.isAbsolute(path)&&fromRoot.split("/")[0]!=="..","Cargo patch is outside the checkout");
  return `path = ${JSON.stringify(fromRoot)}`;
 });
 // Cargo gives literal member prefixes precedence over exclusions. A single-match glob
 // selects the package without including excluded vendored crates below it as members.
 const memberPath=excluded.some(path=>path.startsWith(`${member}/`))?`${member.slice(0,-1)}[${member.at(-1)}]`:member;
 const rootWorkspace=`[workspace]\nmembers = ${JSON.stringify([memberPath])}\nexclude = ${JSON.stringify([...new Set(excluded)].sort())}\nresolver = "${resolver}"\n\n`;
 writeFileSync(join(staging,"Cargo.toml"),rootWorkspace+relocatedPatch+workspaceParts.join("")+profiles.join(""));
 writeFileSync(join(staging,manifestPath),packageManifest.filter(section=>section!==standalone&&section!==patch&&!profiles.includes(section)).join(""));
 const core=readFileSync(join(staging,coreManifestPath),"utf8");
 assert.match(core,/^\[package\]\r?$/mu,"Core package manifest is missing");
 writeFileSync(join(staging,coreManifestPath),core.replace(/^\[package\]\r?$/mu,'[package]\nworkspace = "../.."'));
 copyFileSync(join(staging,member,"Cargo.lock"),join(staging,"Cargo.lock"));
 return ["Cargo.toml",manifestPath,coreManifestPath];
}

/** Compare resolved identities, all enabled features and dependency edges. */
export function assertSameStandaloneCargoGraph(original,repository,staged,staging){
 assert.deepEqual(staged.workspace_members,[staged.resolve.root],"Staged Cargo workspace added packages as members");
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
 assert.deepEqual(graph(staged,staging),graph(original,repository),"Staged Cargo graph differs from the standalone locked graph");
}
