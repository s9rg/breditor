/**
 * Resolve the pinned original hosted SDK archives (scripts/pinned-hosted-sdk.mjs) for historical-reader
 * checks. A copy is used only when its SHA-256 equals the repository pin.
 *
 * Lookup order: the SHA-keyed cache `target/pinned-hosted-archives/<sha256>/<file>`, then a local copy named
 * by file in `$BREDITOR_PINNED_ARCHIVES`, `~/breditor-pinned-archives` or `target/pinned-hosted-archives`,
 * then (only when downloading is allowed) the `pinned-sdk-archives` GitHub prerelease, authenticated with
 * `GH_TOKEN` or `GITHUB_TOKEN` when set. A verified download moves into the SHA-keyed cache.
 *
 * Usage: node scripts/pinned-hosted-archives.mjs [--offline]
 * Prints one JSON line per archive: {filename, zipSha256, path, source}.
 */
import {createHash} from "node:crypto";
import {copyFileSync,createReadStream,existsSync,mkdirSync,mkdtempSync,renameSync,rmSync} from "node:fs";
import {open} from "node:fs/promises";
import {homedir} from "node:os";
import {basename,dirname,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {pinnedArchiveRelease,pinnedHostedArchives} from "./pinned-hosted-sdk.mjs";

const repository=resolve(dirname(fileURLToPath(import.meta.url)),"..");
/** Larger than any pinned archive (about 10 MiB); a release asset beyond it is refused unread. */
export const pinnedArchiveByteLimit=64*1024*1024;
export const pinnedArchiveCache=resolve(repository,"target/pinned-hosted-archives");

export async function fileSha256(path){
 const hash=createHash("sha256");
 for await(const chunk of createReadStream(path))hash.update(chunk);
 return hash.digest("hex");
}

function checkPin(pin){
 if(!/^[a-f0-9]{64}$/u.test(pin?.zipSha256??"")||typeof pin.filename!=="string"||basename(pin.filename)!==pin.filename||!pin.filename.endsWith(".zip")){
  throw Error("Invalid pinned hosted archive");
 }
}

/** Local copies a developer already holds, in lookup order. */
export function localPinnedArchiveDirectories(environment=process.env){
 return [environment.BREDITOR_PINNED_ARCHIVES,join(homedir(),"breditor-pinned-archives"),pinnedArchiveCache].filter(Boolean);
}

async function verified(path,pin,source){
 const actual=await fileSha256(path);
 if(actual!==pin.zipSha256)throw Error(`Refusing ${source} ${pin.filename}: SHA-256 ${actual} differs from the pinned ${pin.zipSha256}`);
 return {filename:pin.filename,zipSha256:pin.zipSha256,path,source};
}

async function downloadFromRelease(pin,{cache,environment,fetchImpl}){
 const token=environment.GH_TOKEN||environment.GITHUB_TOKEN;
 const headers={"Accept":"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28","User-Agent":"breditor-pinned-archives",
  ...(token?{Authorization:`Bearer ${token}`}:{})};
 const {repository:repo,tag}=pinnedArchiveRelease;
 const release=await fetchImpl(`https://api.github.com/repos/${repo}/releases/tags/${tag}`,{headers});
 if(!release.ok)throw Error(`Cannot read the ${tag} release of ${repo}: HTTP ${release.status}`);
 const asset=(await release.json()).assets?.find(asset=>asset.name===pin.filename);
 if(!asset)throw Error(`The ${tag} release has no ${pin.filename}`);
 if(asset.digest&&asset.digest!==`sha256:${pin.zipSha256}`)throw Error(`Refusing release asset ${pin.filename}: digest ${asset.digest} differs from the pin`);
 if(!(asset.size>0&&asset.size<=pinnedArchiveByteLimit))throw Error(`Refusing release asset ${pin.filename} of ${asset.size} bytes`);
 const response=await fetchImpl(asset.url,{headers:{...headers,Accept:"application/octet-stream"}});
 if(!response.ok||!response.body)throw Error(`Cannot download ${pin.filename}: HTTP ${response.status}`);
 // Download into a fresh private directory; only verified bytes reach the cache.
 mkdirSync(cache,{recursive:true});
 const staging=mkdtempSync(join(cache,".download-"));
 try{
  const temporary=join(staging,pin.filename),file=await open(temporary,"wx");
  let bytes=0;
  try{
   for await(const chunk of response.body){
    bytes+=chunk.length;
    if(bytes>pinnedArchiveByteLimit)throw Error(`Refusing release asset ${pin.filename}: more than ${pinnedArchiveByteLimit} bytes`);
    await file.write(chunk);
   }
  }finally{await file.close();}
  await verified(temporary,pin,"downloaded");
  const destination=join(cache,pin.zipSha256);
  mkdirSync(destination,{recursive:true});
  const path=join(destination,pin.filename);
  renameSync(temporary,path);
  return {filename:pin.filename,zipSha256:pin.zipSha256,path,source:"release"};
 }finally{rmSync(staging,{recursive:true,force:true});}
}

/**
 * The verified path of one pinned archive. `download:false` never touches the network.
 * A copy whose SHA-256 differs from the pin is refused, never replaced silently.
 */
export async function resolvePinnedArchive(pin,{download=false,cache=pinnedArchiveCache,environment=process.env,
 directories=localPinnedArchiveDirectories(environment),fetchImpl=globalThis.fetch}={}){
 checkPin(pin);
 const cached=join(cache,pin.zipSha256,pin.filename);
 if(existsSync(cached))return verified(cached,pin,"cache");
 for(const directory of directories){
  const local=join(directory,pin.filename);
  if(existsSync(local)){
   const found=await verified(local,pin,"local");
   // Keep a SHA-keyed copy so later runs do not depend on the original location.
   mkdirSync(dirname(cached),{recursive:true});
   copyFileSync(local,cached);
   return {...await verified(cached,pin,"cache"),source:found.source};
  }
 }
 if(!download){
  throw Error(`Missing pinned archive ${pin.filename}; run node scripts/pinned-hosted-archives.mjs or place a copy in ${directories.join(" or ")}`);
 }
 return downloadFromRelease(pin,{cache,environment,fetchImpl});
}

export async function resolvePinnedArchives(pins=pinnedHostedArchives,options={}){
 const resolved=[];
 for(const pin of pins)resolved.push(await resolvePinnedArchive(pin,options));
 return resolved;
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const args=process.argv.slice(2);
 if(args.length>1||(args.length===1&&args[0]!=="--offline")){
  console.error("Usage: node scripts/pinned-hosted-archives.mjs [--offline]");
  process.exit(2);
 }
 for(const archive of await resolvePinnedArchives(pinnedHostedArchives,{download:args[0]!=="--offline"})){
  console.log(JSON.stringify({...archive,path:archive.path.startsWith(repository+"/")?archive.path.slice(repository.length+1):archive.path}));
 }
}
