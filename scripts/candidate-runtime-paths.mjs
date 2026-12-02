/** Canonical source paths for release runtime builds. */
import {existsSync,realpathSync} from "node:fs";
import {homedir} from "node:os";
import {basename,dirname,resolve} from "node:path";
import {fileURLToPath} from "node:url";

const hostPathPatterns = [
 {label:"macOS user-home path",expression:/\/Users\/[^/\0]+\//},
 {label:"Linux user-home path",expression:/\/home\/[^/\0]+\//},
 {label:"Unix root-home path",expression:/\/root\//},
 {label:"Windows user-home path",expression:/[A-Za-z]:[\\/]+(?:Users|Documents and Settings)[\\/]+/},
];

/** Reject producer paths while retaining portable locations for diagnostics. */
export function assertNoArtifactHostPathLeaks(bytes,forbiddenPrefixes,artifact){
 if(!Buffer.isBuffer(bytes))throw new TypeError(`generated ${artifact} must be supplied as a Buffer`);
 for(const prefix of forbiddenPrefixes){
  if(typeof prefix!=="string"||prefix.length<2)throw new TypeError(`forbidden ${artifact} path prefixes must be nonempty strings`);
  if(bytes.includes(Buffer.from(prefix)))throw Error(`generated ${artifact} contains an absolute build-root path`);
 }
 const searchableBytes=bytes.toString("latin1");
 for(const {label,expression} of hostPathPatterns){
  if(expression.test(searchableBytes))throw Error(`generated ${artifact} contains a ${label}`);
 }
}

/** Resolve symlinked parents without creating target/cache directories during a dry run. */
export function physicalBuildPath(path){
 let parent=resolve(path);const suffix=[];
 while(!existsSync(parent)){const next=dirname(parent);if(next===parent)throw Error("Build path has no existing ancestor");suffix.unshift(basename(parent));parent=next;}
 return resolve(realpathSync(parent),...suffix);
}
/** Canonicalize build paths, including logical and physical aliases. */
export function candidateRuntimePaths(repository,target,environment=process.env,physical=physicalBuildPath){
 if(environment.RUSTFLAGS||environment.CARGO_ENCODED_RUSTFLAGS)throw Error("Candidate builders own their Rust flags. Use a separate research build for custom flags.");
 const root=resolve(repository),cache=resolve(root,target),cargo=resolve(root,environment.CARGO_HOME||resolve(homedir(),".cargo")),mappings=new Map();
 for(const [path,replacement]of [[cache,"target"],[cargo,"cargo"],[root,"breditor"]])for(const prefix of [path,physical(path)]){
  if(prefix.includes("=")||prefix.includes("\u001f")||prefix.includes("\0")||prefix===dirname(prefix))throw Error("Unsupported path for deterministic Rust remapping");
  if(!mappings.has(prefix))mappings.set(prefix,replacement);
 }
 // Rust uses the last matching remap. Apply the more specific Cargo paths
 // after enclosing paths such as the repository or a parent target directory.
 const rustflags=[...mappings]
  .sort(([left],[right])=>left.length-right.length)
  .map(([prefix,replacement])=>`--remap-path-prefix=${prefix}=${replacement}`)
  .join("\u001f");
 return Object.freeze({
  environment:Object.freeze({CARGO_ENCODED_RUSTFLAGS:rustflags}),
  forbiddenPrefixes:Object.freeze([...mappings.keys()]),
 });
}

if(process.argv[1]&&existsSync(process.argv[1])&&realpathSync(process.argv[1])===fileURLToPath(import.meta.url)){
 const [root,target]=process.argv.slice(2);
 if(process.argv.length!==4){
  console.error("Usage: node scripts/candidate-runtime-paths.mjs <repository> <cargo-target>");
  process.exitCode=2;
 }else{
  process.stdout.write(candidateRuntimePaths(root,target).environment.CARGO_ENCODED_RUSTFLAGS);
 }
}
