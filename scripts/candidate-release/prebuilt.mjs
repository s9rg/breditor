/** Build-once prerequisite bundles: a prepare job runs the union of the selected shards' build
 * prerequisites, records every generated output with its digest, and the shard jobs reuse a
 * prerequisite stage only when the bundle, its source and that stage's recorded outputs all match. */
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {copyFileSync,existsSync,lstatSync,mkdirSync,readFileSync,readdirSync,readlinkSync,realpathSync,writeFileSync} from "node:fs";
import {dirname,join,relative,resolve} from "node:path";
import {isDeepStrictEqual} from "node:util";
import {fileURLToPath} from "node:url";
import {fileEvidence,nativeExecutableEvidence,saveEvidence,sourceEvidence} from "./evidence.mjs";
import {sharedRuntimeForActivation} from "./shared-runtime-evidence.mjs";
import {verifyNativeSuggestionBuild} from "./native-suggestion-build-evidence.mjs";
import {selectedDeliveryHostStage,verifySelectedDeliveryHost} from "./metadata-reconciliation-hosts.mjs";

export const prebuiltFormat = "breditor/candidate-prebuilt";
export const prebuiltManifest = "prebuilt.json";
export const prebuiltFileList = "files.list";
export const prebuiltDirectory = "target/candidate-prebuilt";
export const prebuiltDigestVariable = "BREDITOR_PREBUILT_SHA256";
/** Generated, git-ignored roots that prerequisite stages write; results and the bundle itself stay out. */
const outputRoots = ["target","experiments/collaboration/target","experiments/relay/target","crates/breditor-collaboration/target"];
const distributionParents = ["packages","examples"];
const excluded = new Set(["target/v1-candidate-runs",prebuiltDirectory]);
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const permissions = mode => mode & 0o7777;

function outputDirectories(root){
 const dist = distributionParents.flatMap(parent=>{
  const path = join(root,parent);
  if(!existsSync(path))return [];
  return readdirSync(path,{withFileTypes:true}).filter(entry=>entry.isDirectory()).map(entry=>`${parent}/${entry.name}/dist`);
 });
 return [...outputRoots,...dist].filter(path=>existsSync(join(root,path))).sort();
}

/** Every generated file, directory and link under the output roots, parents before children. */
export function prebuiltOutputs(root){
 const rows = [];
 const visit = path => {
  if(excluded.has(path))return;
  const full = join(root,path),stat = lstatSync(full);
  if(stat.isDirectory()){
   rows.push({path,type:"directory",mode:permissions(stat.mode)});
   for(const name of readdirSync(full).sort())visit(`${path}/${name}`);
  }else if(stat.isSymbolicLink()){
   rows.push({path,type:"symlink",target:readlinkSync(full)});
  }else if(stat.isFile()){
   rows.push({path,type:"file",mode:permissions(stat.mode),bytes:stat.size,sha256:hash(readFileSync(full))});
  }
 };
 for(const path of outputDirectories(root))visit(path);
 return rows;
}

function stageFile(index,id){return `${String(index+1).padStart(2,"0")}-${id}.log`;}

/**
 * Describe a passed prepare run: its stage records, their logs and retained artifacts, and every
 * generated output. Writes the manifest and the NUL-separated archive list into `output`.
 */
export function packPrebuilt(root,resultPath,output){
 const result = JSON.parse(readFileSync(resultPath));
 assert.equal(result.format,"breditor/candidate-qualification");
 assert.equal(result.status,"passed","Prepare only a passed prerequisite run");
 assert.ok(result.prerequisites&&Array.isArray(result.prerequisites.stages),"Expected a prerequisite plan result");
 assert.deepEqual(result.stages.map(stage=>stage.id),result.prerequisites.stages,"Prerequisite result differs from its plan");
 const source = sourceEvidence(root);
 assert.deepEqual(source,result.source,"Source changed after the prerequisite build");
 mkdirSync(output,{recursive:true});
 const run = dirname(resultPath);
 const stages = result.stages.map((stage,index)=>{
  const log = `logs/${stageFile(index,stage.id)}`;
  mkdirSync(join(output,"logs"),{recursive:true});
  const bytes = readFileSync(join(run,stageFile(index,stage.id)));
  assert.equal(hash(bytes),stage.log.sha256,`Prerequisite log changed for ${stage.id}`);
  writeFileSync(join(output,log),bytes,{flag:"wx",mode:0o600});
  for(const artifact of stage.artifacts.filter(row=>row.retainedPath)){
   const target = join(output,"retained",artifact.retainedPath);
   mkdirSync(dirname(target),{recursive:true});
   copyFileSync(join(run,artifact.retainedPath),target);
   assert.equal(fileEvidence(output,join("retained",artifact.retainedPath)).sha256,artifact.sha256);
  }
  return {...stage,bundleLog:log};
 });
 const files = prebuiltOutputs(root);
 writeFileSync(join(output,prebuiltFileList),files.map(row=>row.path+"\0").join(""));
 const manifest = {
  format:prebuiltFormat,formatVersion:1,source,environment:result.environment,
  ...(result.hostedRun?{hostedRun:result.hostedRun}:{}),
  prerequisites:result.prerequisites,stages,files,
 };
 saveEvidence(join(output,prebuiltManifest),manifest);
 return {sha256:fileEvidence(output,prebuiltManifest).sha256,files:files.length,
  bytes:files.reduce((sum,row)=>sum+(row.bytes??0),0)};
}

function verifyOutput(root,row){
 const full = join(root,row.path),stat = lstatSync(full);
 if(row.type==="directory"){
  assert.ok(stat.isDirectory(),`Prepared directory is missing: ${row.path}`);
  assert.equal(permissions(stat.mode),row.mode,`Prepared directory mode differs: ${row.path}`);
 }else if(row.type==="symlink"){
  assert.ok(stat.isSymbolicLink()&&readlinkSync(full)===row.target,`Prepared link differs: ${row.path}`);
 }else{
  assert.equal(row.type,"file");
  assert.ok(stat.isFile()&&stat.size===row.bytes,`Prepared file is missing or resized: ${row.path}`);
  assert.equal(permissions(stat.mode),row.mode,`Prepared file mode differs: ${row.path}`);
  assert.equal(hash(readFileSync(full)),row.sha256,`Prepared file digest differs: ${row.path}`);
 }
}

/**
 * Load an extracted bundle. Returns undefined when no bundle is present, so the shard builds its own
 * prerequisites. A present bundle must match the expected manifest digest, this source and every
 * recorded output byte, or qualification stops.
 */
export function loadPrebuilt(root,directory,source,expectedSha256){
 const manifestPath = join(directory,prebuiltManifest);
 if(!existsSync(manifestPath))return undefined;
 const {sha256} = fileEvidence(directory,prebuiltManifest);
 if(expectedSha256!==undefined)assert.equal(sha256,expectedSha256,"Prepared prerequisite manifest differs from the prepare job's digest");
 const manifest = JSON.parse(readFileSync(manifestPath));
 assert.equal(manifest.format,prebuiltFormat);
 assert.equal(manifest.formatVersion,1);
 assert.deepEqual(manifest.source,source,"Prepared prerequisites belong to another candidate source");
 assert.deepEqual([manifest.environment?.platform,manifest.environment?.arch],[process.platform,process.arch],
  "Prepared prerequisites were built for a different platform");
 for(const row of manifest.files)verifyOutput(root,row);
 return {sha256,directory,manifest,stages:new Map(manifest.stages.map(stage=>[stage.id,stage]))};
}

function matchesPlan(check,recorded){
 return recorded.status==="passed"&&recorded.exitCode===0&&recorded.signal===null&&
  recorded.command===check.command&&isDeepStrictEqual(recorded.args,check.args)&&
  Object.entries(check.env).every(([key,value])=>recorded.env?.[key]===value)&&
  recorded.artifacts.length===check.artifacts.length&&
  check.artifacts.every((artifact,index)=>recorded.artifacts[index].path===artifact.path);
}

function currentOutputs(root,check,recorded,source){
 for(const [index,artifact] of check.artifacts.entries()){
  const current = (artifact.nativeExecutable?nativeExecutableEvidence:fileEvidence)(root,artifact.path);
  const expected = recorded.artifacts[index];
  if(current.bytes!==expected.bytes||current.sha256!==expected.sha256)return false;
 }
 if(recorded.sharedRuntimeReceiptSha256&&sharedRuntimeForActivation(root,source).sha256!==recorded.sharedRuntimeReceiptSha256)return false;
 if(recorded.nativeHostBuildReceiptSha256&&verifyNativeSuggestionBuild(root,source).sha256!==recorded.nativeHostBuildReceiptSha256)return false;
 if(recorded.selectedDeliveryHostBuildReceiptSha256&&verifySelectedDeliveryHost(root,source).sha256!==recorded.selectedDeliveryHostBuildReceiptSha256)return false;
 if(check.id===selectedDeliveryHostStage)verifySelectedDeliveryHost(root,source);
 return true;
}

/** These stages leave an installed consumer in the temporary directory, which the bundle does not carry. */
const machineLocalStages = new Set(["installed-rich-interchange"]);

/**
 * Adopt the prepare job's record of one prerequisite stage when its command and its outputs on disk
 * are unchanged: the log and retained artifacts are copied into this run, and `prebuilt` names the
 * bundle. Returns undefined when the stage must run here instead.
 */
export function reusePrebuiltStage(root,runDirectory,prebuilt,check,logPath,source){
 if(machineLocalStages.has(check.id))return undefined;
 const recorded = prebuilt?.stages.get(check.id);
 if(!recorded||!matchesPlan(check,recorded))return undefined;
 try{if(!currentOutputs(root,check,recorded,source))return undefined;}
 catch{return undefined;}
 const bytes = readFileSync(join(prebuilt.directory,recorded.bundleLog));
 assert.equal(hash(bytes),recorded.log.sha256,`Prepared log changed for ${check.id}`);
 writeFileSync(logPath,bytes,{flag:"wx",mode:0o600});
 const artifacts = recorded.artifacts.map(artifact=>{
  if(!artifact.retainedPath)return artifact;
  const retainedPath = `artifacts/${check.id}/${artifact.path}`;
  const target = join(runDirectory,retainedPath);
  mkdirSync(dirname(target),{recursive:true});
  copyFileSync(join(prebuilt.directory,"retained",artifact.retainedPath),target);
  assert.equal(fileEvidence(runDirectory,retainedPath).sha256,artifact.sha256,`Prepared artifact changed for ${check.id}`);
  return {...artifact,retainedPath};
 });
 const {id,logPath:_logPath,log:_log,bundleLog:_bundleLog,...record} = recorded;
 return {
  ...record,artifacts,logPath,log:fileEvidence(root,relative(root,logPath)),
  prebuilt:{manifestSha256:prebuilt.sha256,...(prebuilt.manifest.hostedRun?{hostedRun:prebuilt.manifest.hostedRun}:{})},
 };
}

if(process.argv[1]&&realpathSync(process.argv[1])===fileURLToPath(import.meta.url)){
 const [command,result,output] = process.argv.slice(2);
 if(command!=="pack"||!result||!output||process.argv.length!==5){
  console.error("Usage: node scripts/candidate-release/prebuilt.mjs pack <prerequisite result.json> <output directory>");
  process.exitCode = 2;
 }else{
  const root = resolve(dirname(fileURLToPath(import.meta.url)),"../..");
  const packed = packPrebuilt(root,resolve(result),resolve(output));
  console.log(`prebuilt: ${packed.files} outputs, ${packed.bytes} bytes, manifest ${packed.sha256}`);
  if(process.env.GITHUB_OUTPUT)writeFileSync(process.env.GITHUB_OUTPUT,`prebuilt_sha256=${packed.sha256}\n`,{flag:"a"});
 }
}
