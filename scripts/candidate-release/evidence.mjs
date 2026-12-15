/** Source and artifact evidence for a working-tree qualification, never a hermetic RC claim. */
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {lstatSync,mkdirSync,readFileSync,realpathSync,writeFileSync,renameSync,openSync,fsyncSync,closeSync,fstatSync,readSync} from "node:fs";
import {resolve,relative,isAbsolute,dirname} from "node:path";
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
function within(root,path){const actual=relative(realpathSync(root),realpathSync(path));if(isAbsolute(actual)||actual.split(/[\\/]/)[0]==="..")throw Error("Evidence input escapes its repository");}
function evidenceFile(root,path,limit){
 if(isAbsolute(path)||path.split(/[\\/]/).includes(".."))throw Error("Evidence needs a repository-relative path");
 const full=resolve(root,path),stat=lstatSync(full);within(root,full);
 if(!stat.isFile()||stat.size>limit)throw Error(`Unsupported or oversized evidence file: ${path}`);
 return {full,stat};
}
function inspectFile(root,path){
 const {full,stat}=evidenceFile(root,path,32*1024*1024);
 // Git tracks the owner's execute bit on POSIX. Windows does not expose a comparable bit.
 const executable=process.platform!=="win32"&&(stat.mode&0o100)!==0;
 return {path,bytes:stat.size,sha256:hash(readFileSync(full)),modifiedAtMs:stat.mtimeMs,executable};
}
export function fileEvidence(root,path){
 const {executable,...evidence}=inspectFile(root,path);
 return evidence;
}
/** Hash a built native fixture while retaining the separate source and report limits. */
export function nativeExecutableEvidence(root,path,{transferred=false}={}){
 const {full,stat}=evidenceFile(root,path,64*1024*1024);
 if(!stat.size||(!transferred&&process.platform!=="win32"&&(stat.mode&0o111)===0))throw Error(`Evidence file is not an executable: ${path}`);
 const file=openSync(full,"r"),digest=createHash("sha256");
 const unchanged=()=>{const current=fstatSync(file);return ["dev","ino","mode","size","mtimeMs","ctimeMs"].every(key=>current[key]===stat[key]);};
 try{
  if(!unchanged())throw Error(`Native executable changed before hashing: ${path}`);
  const buffer=Buffer.allocUnsafe(Math.min(stat.size,1024*1024));
  for(let remaining=stat.size;remaining>0;){
   const bytes=readSync(file,buffer,0,Math.min(remaining,buffer.length),null);
   if(!bytes)throw Error(`Native executable ended while hashing: ${path}`);
   digest.update(buffer.subarray(0,bytes));
   remaining-=bytes;
  }
  if(!unchanged())throw Error(`Native executable changed while hashing: ${path}`);
  return {path,bytes:stat.size,sha256:digest.digest("hex"),modifiedAtMs:stat.mtimeMs};
 }finally{closeSync(file);}
}
/** Copy explicitly selected release evidence into the uploaded run directory. */
export function retainStageArtifact(root,directory,stage,evidence){
 const bytes=readFileSync(resolve(root,evidence.path));
 if(bytes.length!==evidence.bytes||hash(bytes)!==evidence.sha256)throw Error(`Stage report changed before retention: ${evidence.path}`);
 const retainedPath=`artifacts/${stage}/${evidence.path}`;
 const target=resolve(directory,retainedPath);
 mkdirSync(dirname(target),{recursive:true});
 writeFileSync(target,bytes,{flag:"wx",mode:0o600});
 return {...evidence,retainedPath};
}
/** Include tracked and nonignored untracked inputs, not ignored generated caches/logs. */
export function sourceEvidence(root){
 const git=args=>execFileSync("git",args,{cwd:root,encoding:"utf8",maxBuffer:8*1024*1024});
 const paths=[...new Set(git(["ls-files","--cached","--others","--exclude-standard","-z"]).split("\0").filter(Boolean))].sort();
 if(!paths.length||paths.length>32768)throw Error("Unsupported source inventory size");
 const files=paths.map(path=>inspectFile(root,path));if(files.reduce((sum,file)=>sum+file.bytes,0)>256*1024*1024)throw Error("Source evidence exceeds its explicit budget");
 let commit=null;try{commit=git(["rev-parse","--verify","HEAD"]).trim();}catch{/* An uncommitted fixture can still prove source-change refusal. */}
 const digest=createHash("sha256");for(const {path,bytes,sha256,executable} of files)digest.update(JSON.stringify([path,bytes,sha256,executable])+"\n");
 return {commit,dirty:git(["status","--porcelain=v1"]).length>0,sha256:digest.digest("hex"),files:files.length,bytes:files.reduce((sum,file)=>sum+file.bytes,0)};
}
/** Atomic replacement within a fresh owned result directory; interruption retains old evidence. */
export function saveEvidence(path,value){
 const temporary=`${path}.next`;writeFileSync(temporary,JSON.stringify(value,null,2)+"\n",{mode:0o600});
 const file=openSync(temporary,"r");try{fsyncSync(file);}finally{closeSync(file);}renameSync(temporary,path);
 // Directory fsync is supported on the qualified POSIX build hosts. The manifest remains
 // readable on other hosts; no crash-durability qualification is inferred there.
 if(process.platform!=="win32"){const directory=openSync(dirname(path),"r");try{fsyncSync(directory);}finally{closeSync(directory);}}
}
