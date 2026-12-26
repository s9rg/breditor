/**
 * Build, type-check and smoke-test the vanilla, Custom Element, Vue, React SDK and showcase examples against
 * INSTALLED candidate archives instead of workspace links.
 *
 * The SDK packages are packed with `npm pack`, each example is copied to a temporary
 * consumer outside the repository (so Node/Vite/TypeScript ancestor lookup cannot reach the
 * workspace node_modules), the archives are installed there, and the copy is type-checked
 * and built with the consumer's own TypeScript and Vite. The Playwright smoke spec in
 * tests/framework-examples then runs against those production builds.
 *
 *   node scripts/check-framework-examples-installed.mjs [--skip-build] [--keep] [-- <playwright args>]
 *
 * --skip-build reuses already built package outputs; --keep retains the temporary consumers.
 * Arguments after `--` go to Playwright, for example `-- --project=chromium`.
 */
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {cpSync,existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname,isAbsolute,join,relative,resolve,sep} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {saveEvidence,sourceEvidence} from "./candidate-release/evidence.mjs";
import {validatePlaywrightCaseInventory} from "./candidate-release/playwright-case-inventory.mjs";
import {installedConsumerLock,verifySearchConsumerRegistry as verifyInstalledConsumerRegistry} from "./search-consumer-lock.mjs";

export const repository=resolve(dirname(fileURLToPath(import.meta.url)),"..");
/** Packages the local examples need, in dependency order. Collaboration and React are optional peers. */
export const packedPackages=Object.freeze(["@breditor/browser","@breditor/experimental-rich-content","@breditor/editor"]);
export const frameworkExamples=Object.freeze(["vanilla","web-component","vue","react-sdk","showcase"]);
const browserProjects=Object.freeze(["chromium","firefox","webkit"]);
/** Files of an example that make up the consumer; jsdom tests import repository sources and stay in the workspace. */
const exampleFiles=Object.freeze(["index.html","src","tsconfig.json","vite.config.ts","package.json","README.md"]);

/** The consumer manifest: the example's own manifest with archives and pinned tools instead of workspace links. */
export function consumerManifest(example,archives,tools){
 const manifest=structuredClone(example);
 const dependencies={...manifest.dependencies};
 // Every packed SDK package is a direct archive dependency: the private transitive packages are not on a registry.
 for(const [name,archive] of Object.entries(archives))dependencies[name]=`file:${archive}`;
 assert.ok(dependencies["@breditor/editor"]?.startsWith("file:"),`${manifest.name} must depend on @breditor/editor`);
 manifest.dependencies=dependencies;
 manifest.devDependencies={...manifest.devDependencies,...tools};
 delete manifest.workspaces;
 return manifest;
}
/** Seed the consumer's tool and runtime dependencies while preserving their dev classification. */
export function frameworkConsumerLock(manifest,producer,archives){
 const {name,version,dependencies,devDependencies}=manifest;
 const external=Object.fromEntries(Object.entries({...dependencies,...devDependencies})
  .filter(([dependency])=>!Object.hasOwn(archives,dependency)));
 const packed=Object.entries(archives).map(([name,path])=>({name,path}));
 const {lock}=installedConsumerLock(producer,packed,{name,version,external});
 lock.packages[""]={name,version,dependencies,devDependencies};
 return lock;
}
/** The copied tsconfig extends a copy of the workspace base placed beside the consumers. */
export function consumerTsconfig(config){
 assert.equal(config.extends,"../../tsconfig.base.json","example tsconfig must extend the workspace base");
 return {...config,extends:"../tsconfig.base.json"};
}
/** Exact workspace-locked versions of the consumer's build tools. vite.config.ts is type-checked
 * too, and Vite's declarations reference Node's types, which the workspace hoists implicitly. */
export function lockedTools(rootManifest,lock){
 const locked=name=>{const entry=lock.packages?.[`node_modules/${name}`];assert.ok(entry?.version,`${name} is not in the workspace lockfile`);return entry.version;};
 return {typescript:rootManifest.devDependencies.typescript,vite:rootManifest.devDependencies.vite,"@types/node":locked("@types/node")};
}
/** A stale or unbuilt package packs without its entry points; refuse it before installing. */
export function assertArchiveEntries(name,manifest,files){
 const entries=new Set();
 const collect=value=>{if(typeof value==="string")entries.add(value.replace(/^\.\//,""));else if(value&&typeof value==="object")for(const nested of Object.values(value))collect(nested);};
 collect(manifest.exports?.["."]??manifest.main);
 assert.ok(entries.size>0,`${name} declares no root entry`);
 for(const entry of entries)assert.ok(files.includes(entry),`${name} archive lacks ${entry}; build the package first (omit --skip-build)`);
}
/** True when `path` lies inside `directory`. */
export function isInside(path,directory){
 const relation=relative(directory,path);
 return relation===""||(!relation.startsWith("..")&&!isAbsolute(relation));
}

function run(command,args,cwd,environment){
 console.log(`check-framework-examples-installed: ${isInside(cwd,repository)?relative(repository,cwd)||".":cwd}$ ${[command,...args].join(" ")}`);
 execFileSync(command,args,{cwd,stdio:"inherit",env:{...process.env,...environment}});
}
const npm=process.platform==="win32"?"npm.cmd":"npm";
/** Declared dependencies missing from the consumer's node_modules. */
export function missingDependencies(consumer,manifest){
 return Object.keys({...manifest.dependencies,...manifest.devDependencies}).filter(name=>!existsSync(resolve(consumer,"node_modules",name,"package.json")));
}
/** Require a passing discovery case for every example in every supported browser. */
export function validateFrameworkBrowserReport(discovery,report){
 const {count,projects}=validatePlaywrightCaseInventory(discovery,report,browserProjects);
 const coverage=new Set(),suites=[...discovery.suites];
 for(const suite of suites){
  suites.push(...(suite.suites??[]));
  for(const spec of suite.specs??[]){
   for(const example of spec.tags??[]){
    for(const test of spec.tests??[])coverage.add(`${example}:${test.projectName}`);
   }
  }
 }
 for(const example of frameworkExamples){
  for(const project of browserProjects)assert.ok(coverage.has(`${example}:${project}`),`Browser inventory omitted ${example} in ${project}`);
 }
 return {count,projects};
}
/** Install the consumer and require every declared dependency, including the dev tools. */
function install(consumer,manifest,producer){
 // An in-process Vite build sets NODE_ENV=production, which would make npm omit devDependencies.
 const {NODE_ENV:_ignored,...environment}=process.env;
 console.log(`check-framework-examples-installed: ${consumer}$ npm install`);
 execFileSync(npm,["install","--include=dev","--ignore-scripts","--no-audit","--no-fund","--prefer-offline"],{cwd:consumer,stdio:"inherit",env:environment});
 const missing=missingDependencies(consumer,manifest);
 assert.deepEqual(missing,[],`npm install left dependencies missing in ${consumer}`);
 const resolved=JSON.parse(readFileSync(resolve(consumer,"package-lock.json"),"utf8"));
 return verifyInstalledConsumerRegistry(producer,resolved);
}
const bin=name=>resolve(repository,"node_modules/.bin",name);

async function main(argv){
 const separator=argv.indexOf("--"),own=separator<0?argv:argv.slice(0,separator),playwrightArgs=separator<0?[]:argv.slice(separator+1);
 for(const flag of own)if(flag!=="--skip-build"&&flag!=="--keep")throw new TypeError(`Unknown option ${flag}`);
 const skipBuild=own.includes("--skip-build"),keep=own.includes("--keep");
 const rootManifest=JSON.parse(readFileSync(resolve(repository,"package.json"),"utf8"));
 const producerLockBytes=readFileSync(resolve(repository,"package-lock.json"));
 const producer=JSON.parse(producerLockBytes);
 const tools=lockedTools(rootManifest,producer);
 const expectedVersion=JSON.parse(readFileSync(resolve(repository,"packages/breditor-editor/package.json"),"utf8")).version;

 if(!skipBuild){
  run(npm,["run","build","--workspace","@breditor/browser"],repository);
  run(process.execPath,["scripts/build-rich-runtime.mjs"],repository);
  for(const project of ["packages/breditor-experimental-rich-content","packages/breditor-collaboration","packages/breditor-editor"])run(bin("tsc"),["-p",`${project}/tsconfig.json`],repository);
 }

 const temporary=realpathSync(mkdtempSync(join(tmpdir(),"breditor-framework-examples-")));
 assert.ok(!isInside(temporary,repository),"the temporary consumers must be outside the repository");
 let passed=false;
 try{
  const archiveDirectory=resolve(temporary,"archives");mkdirSync(archiveDirectory);
  const packs=JSON.parse(execFileSync(npm,["pack","--ignore-scripts","--json","--pack-destination",archiveDirectory,...packedPackages.flatMap(name=>["--workspace",name])],{cwd:repository,encoding:"utf8"}));
  const archives=Object.fromEntries(packedPackages.map(name=>{
   const pack=packs.find(entry=>entry.name===name);assert.ok(pack,`npm pack did not produce ${name}`);
   const archive=resolve(archiveDirectory,pack.filename);assert.ok(existsSync(archive),`missing archive ${archive}`);
   assertArchiveEntries(name,JSON.parse(readFileSync(resolve(repository,"node_modules",name,"package.json"),"utf8")),pack.files.map(file=>file.path));
   return [name,archive];
  }));
  writeFileSync(resolve(temporary,"tsconfig.base.json"),readFileSync(resolve(repository,"tsconfig.base.json")));

  const builds={};
  for(const name of frameworkExamples){
   const source=resolve(repository,"examples",name),consumer=resolve(temporary,name);
   mkdirSync(consumer);
   for(const file of exampleFiles)if(existsSync(resolve(source,file)))cpSync(resolve(source,file),resolve(consumer,file),{recursive:true});
   const manifest=consumerManifest(JSON.parse(readFileSync(resolve(source,"package.json"),"utf8")),archives,tools);
   writeFileSync(resolve(consumer,"package.json"),`${JSON.stringify(manifest,null,2)}\n`);
   writeFileSync(resolve(consumer,"package-lock.json"),`${JSON.stringify(frameworkConsumerLock(manifest,producer,archives),null,2)}\n`);
   writeFileSync(resolve(consumer,"tsconfig.json"),`${JSON.stringify(consumerTsconfig(JSON.parse(readFileSync(resolve(source,"tsconfig.json"),"utf8"))),null,2)}\n`);
   const registryArtifacts=install(consumer,manifest,producer);

   // The SDK is an installed copy from the archives, never a link back into the repository.
   for(const packageName of packedPackages){
    const installed=resolve(consumer,"node_modules",packageName);
    assert.ok(existsSync(installed),`${name}: ${packageName} is not installed`);
    assert.ok(!lstatSync(installed).isSymbolicLink(),`${name}: ${packageName} is a link, not an installed archive`);
    assert.ok(!isInside(realpathSync(installed),repository),`${name}: ${packageName} resolves into the repository`);
    const version=JSON.parse(readFileSync(resolve(installed,"package.json"),"utf8")).version;
    assert.equal(version,expectedVersion,`${name}: unexpected ${packageName} version`);
   }

   run(resolve(consumer,"node_modules/.bin/tsc"),["-p","tsconfig.json"],consumer);
   const {build}=await import(pathToFileURL(resolve(consumer,"node_modules/vite/dist/node/index.js")).href);
   const result=await build({root:consumer,configFile:resolve(consumer,"vite.config.ts"),logLevel:"warn"});
   const outputs=(Array.isArray(result)?result:[result]).flatMap(entry=>entry.output);
   const modules=outputs.filter(output=>output.type==="chunk").flatMap(output=>Object.keys(output.modules)).map(id=>id.replace(/^\0/,"").split("?")[0]);
   const sdk=modules.filter(id=>id.includes(`${sep}node_modules${sep}@breditor${sep}`));
   assert.ok(sdk.length>0,`${name}: the bundle contains no installed @breditor modules`);
   // Every bundled file comes from the consumer copy or its installed node_modules.
   const leaked=modules.filter(id=>id.startsWith(sep)&&!isInside(id,consumer));
   assert.deepEqual(leaked,[],`${name}: the bundle contains modules from outside the installed consumer`);
   assert.ok(outputs.some(output=>output.type==="asset"&&output.fileName.endsWith(".wasm")),`${name}: the bundle has no Wasm asset`);
   builds[name]={sdkModules:sdk.length,modules:modules.length,registryArtifacts};
   console.log(`check-framework-examples-installed: ${name} built ${modules.length} modules, ${sdk.length} from installed @breditor archives`);
  }

  const browserArgs=[resolve(repository,"node_modules/@playwright/test/cli.js"),"test","-c","playwright.framework-examples.config.ts"];
  const browserEnv={
   BREDITOR_FRAMEWORK_EXAMPLES_ROOT:temporary,
   // The web servers run `vite preview`; serving needs no SDK, so the workspace binary is enough.
   PATH:[resolve(repository,"node_modules/.bin"),process.env["PATH"]].filter(Boolean).join(process.platform==="win32"?";":":"),
  };
  if(playwrightArgs.length){
   run(process.execPath,[...browserArgs,...playwrightArgs],repository,browserEnv);
  }else{
   const discovery=resolve(temporary,"discovery.json"),report=resolve(temporary,"report.json");
   run(process.execPath,[...browserArgs,"--list","--reporter=json"],repository,{...browserEnv,PLAYWRIGHT_JSON_OUTPUT_FILE:discovery});
   run(process.execPath,[...browserArgs,"--reporter=line,json"],repository,{...browserEnv,PLAYWRIGHT_JSON_OUTPUT_FILE:report});
   const browser=validateFrameworkBrowserReport(JSON.parse(readFileSync(discovery,"utf8")),JSON.parse(readFileSync(report,"utf8")));
   const archiveEvidence=packs.map(pack=>({
    name:pack.name,filename:pack.filename,
    sha256:createHash("sha256").update(readFileSync(archives[pack.name])).digest("hex"),
   }));
   const evidence=resolve(repository,"target/installed-framework-examples.json");
   mkdirSync(dirname(evidence),{recursive:true});
   saveEvidence(evidence,{source:sourceEvidence(repository),producerLockSha256:createHash("sha256").update(producerLockBytes).digest("hex"),archives:archiveEvidence,builds,browser});
  }
  console.log(`check-framework-examples-installed: passed for ${frameworkExamples.join(", ")} (${JSON.stringify(builds)})`);
  passed=true;
 }finally{
  if(passed&&!keep)rmSync(temporary,{recursive:true,force:true});
  else console.log(`check-framework-examples-installed: retained ${temporary}`);
 }
}

if(process.argv[1]&&realpathSync(process.argv[1])===realpathSync(fileURLToPath(import.meta.url)))await main(process.argv.slice(2));
