#!/usr/bin/env node
/**
 * Live CKBox, CKFinder 3 and Uploadcare qualification (docs/LIVE_IMAGE_PROVIDER_QUALIFICATION.md).
 *
 *   node scripts/qualify-live-image-providers.mjs [ckbox|ckfinder|uploadcare ...] [--env-file <path>] [--out <path>] [--require-all]
 *
 * Credentials are read only from the process environment and from an untracked env file
 * (default `.env.live-providers`, ignored by .gitignore). They are never written or printed:
 * the report records variable names, never values, and every configured secret is redacted.
 * Providers without their required variables are reported as skipped.
 */
import {resolveObjectURL} from "node:buffer";
import {existsSync,mkdirSync,readFileSync,writeFileSync} from "node:fs";
import {dirname,resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {randomBytes} from "node:crypto";
import {makeTestPng,rasterHeaderSize} from "./test-raster.mjs";

export {makeTestPng,rasterHeaderSize};

export const repository=resolve(dirname(fileURLToPath(import.meta.url)),"..");
export const defaultEnvFile=resolve(repository,".env.live-providers");
export const defaultReport=resolve(repository,"target/live-providers/report.json");

/** `KEY=VALUE` lines; `#` comments; optional matching quotes. No interpolation, no export of unknown keys. */
export function parseEnvFile(source){
 const values={};
 for(const [index,raw] of source.split(/\r?\n/u).entries()){
  const line=raw.trim();
  if(!line||line.startsWith("#"))continue;
  const match=/^(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.*)$/u.exec(line);
  if(!match)throw new Error(`Env file line ${index+1} is not KEY=VALUE`);
  let value=match[2];
  if(value.length>=2&&(value[0]==='"'||value[0]==="'")&&value.at(-1)===value[0])value=value.slice(1,-1);
  values[match[1]]=value;
 }
 return values;
}

/**
 * Node has no image decoder. Breditor's ordinary admission still checks the signature, header, size,
 * GIF frame walk and SHA-256; this stand-in reports the header size where a browser reports the decoded
 * size, and refuses anything else. Browser decoding is covered by the installed browser scenarios.
 */
export function installNodeImageShim(){
 if(typeof globalThis.Image==="function")return;
 globalThis.Image=class {
  src="";naturalWidth=0;naturalHeight=0;
  async decode(){
   const blob=resolveObjectURL(this.src);
   if(!blob)throw new Error("Unknown object URL");
   const size=rasterHeaderSize(new Uint8Array(await blob.arrayBuffer()));
   if(!size)throw new Error("The Node image stand-in decodes only PNG and GIF headers");
   this.naturalWidth=size.width;this.naturalHeight=size.height;
  }
 };
}

let harness;
/** Bundle experiments/live-providers/harness.ts (and the editor adapter sources it imports) for Node. */
export async function loadHarness(){
 if(harness)return harness;
 const {rolldown}=await import("rolldown");
 const bundle=await rolldown({input:resolve(repository,"experiments/live-providers/harness.ts"),platform:"node",logLevel:"silent",
  resolve:{alias:{"@breditor/experimental-rich-content":resolve(repository,"experiments/live-providers/rich_content_source.ts")}}});
 const output=resolve(repository,"target/live-providers/harness.bundle.mjs");
 mkdirSync(dirname(output),{recursive:true});
 await bundle.write({file:output,format:"esm"});await bundle.close();
 harness=await import(`${pathToFileURL(output).href}?${Date.now()}`);
 return harness;
}

function parseArguments(argv){
 const options={providers:[],envFile:undefined,out:defaultReport,requireAll:false};
 for(let index=0;index<argv.length;index++){
  const argument=argv[index];
  if(argument==="--env-file")options.envFile=resolve(argv[++index]??"");
  else if(argument==="--out")options.out=resolve(argv[++index]??"");
  else if(argument==="--require-all")options.requireAll=true;
  else if(["ckbox","ckfinder","uploadcare"].includes(argument))options.providers.push(argument);
  else throw new Error(`Unknown argument ${JSON.stringify(argument)}`);
 }
 return options;
}

/** Returns the process exit code: 0 all run providers passed, 1 a provider failed, 2 skipped under --require-all. */
export async function main(argv,{environment=process.env,fetchImpl=globalThis.fetch,log=console.log,runId=`${new Date().toISOString().replace(/[-:.TZ]/gu,"").slice(0,14)}-${randomBytes(3).toString("hex")}`}={}){
 const options=parseArguments(argv);
 const envFile=options.envFile??defaultEnvFile;
 if(options.envFile!==undefined&&!existsSync(envFile))throw new Error("The --env-file does not exist");
 const fromFile=existsSync(envFile)?parseEnvFile(readFileSync(envFile,"utf8")):{};
 installNodeImageShim();
 const {runLiveImageProviders,providerIds,providerVariables,secretValues,redact}=await loadHarness();
 const known=new Set(providerIds.flatMap(providerVariables));
 const env={};
 for(const name of known){const value=environment[name]??fromFile[name];if(value)env[name]=value;}
 const gif=new Uint8Array(readFileSync(resolve(repository,"tests/fixtures/gif/animated.gif")));
 const fixtures={png:{name:`breditor-live-${runId}.png`,mime:"image/png",bytes:makeTestPng(64,32,`live provider qualification ${runId}`),width:64,height:32},
  gif:{name:`breditor-live-${runId}.gif`,mime:"image/gif",bytes:gif,width:4,height:4}};
 const report=await runLiveImageProviders({env,fetch:fetchImpl,runId,fixtures,...(options.providers.length?{providers:options.providers}:{})});
 const serialized=redact(JSON.stringify(report,null,1),secretValues(env))+"\n";
 mkdirSync(dirname(options.out),{recursive:true});
 writeFileSync(options.out,serialized);
 const final=JSON.parse(serialized);
 for(const provider of final.providers){
  if(provider.status==="skipped"){log(`SKIPPED ${provider.provider}: set ${provider.missing.join(", or ")} (see docs/LIVE_IMAGE_PROVIDER_QUALIFICATION.md)`);continue;}
  log(`${provider.status.toUpperCase()} ${provider.provider}`);
  for(const step of provider.steps)log(`  ${step.status.padEnd(4)} ${step.step}${step.detail?`: ${step.detail}`:""}`);
  for(const leftover of provider.leftovers)log(`  LEFTOVER ${leftover}: delete it in the provider's dashboard`);
 }
 log(`Report: ${options.out}`);
 if(final.providers.some(provider=>provider.status==="fail"))return 1;
 if(options.requireAll&&final.providers.some(provider=>provider.status==="skipped"))return 2;
 return 0;
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 main(process.argv.slice(2)).then(code=>{process.exitCode=code;},error=>{console.error(error instanceof Error?error.message:error);process.exitCode=1;});
}
