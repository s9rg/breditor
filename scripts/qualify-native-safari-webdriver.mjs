// Automated native Safari rehearsal: drives the native-safari fixtures through safaridriver (W3C WebDriver).
// Safari receives the clicks and Command-key chords as trusted native input, so Copy, Cut and Paste go
// through its responder chain and the macOS general pasteboard. The fixtures and validators are the
// ones the manual run uses; only the operator is replaced.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync} from "node:fs";
import {arch,platform} from "node:os";
import {isAbsolute,join,relative,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {parseArgs} from "node:util";
import {createTrialServer,verifyCandidateInstallation,verifyInstallation} from "./qualify-native-safari.mjs";
import {createClient,startSafaridriver} from "./safari-webdriver.mjs";
import {saveEvidence} from "./candidate-release/evidence.mjs";

const workspace=fileURLToPath(new URL("../",import.meta.url));
const fixtureDirectory="experiments/editor-browser/native-safari";
const fixtureFiles=["index.html","run.mjs","clipboard.mjs","autosave.mjs"];
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const passed="Passed. Evidence saved by the local server.";
const meta=["Meta"],metaShift=["Meta","Shift"];

/** What the driver performs for the operator, and what still needs a person or another run. */
export const automatedSteps=Object.freeze([
 "Trusted clicks on every fixture control (WebDriver Element Click)",
 "Native Command-C, Command-V and Command-X through Safari's responder chain and the macOS general pasteboard",
 "Native Command-V of the cut text into a separate verification field",
 "Save, reload and exact checkpoint, document and history comparison",
 "Native Command-Z and Command-Shift-Z Undo/Redo after reload",
 "Trusted native typing of x into the autosave draft",
 "Autosave commit, writer exclusion in a competing tab opened by the writer, writer tab close and draft takeover",
 "Exact reopen, Undo/Redo and second reload of the taken-over draft",
 "Repeated rounds, each in a new WebDriver session with its own tabs and fresh loopback origins",
]);
export const manualSteps=Object.freeze([
 "Safari's \"Allow remote automation\" setting is enabled by the owner; the driver never changes it",
 "Cross-tab handoff with persistent website data in a person's own standard Safari window; each automation session starts with a fresh website data store that does not outlive it",
 "Clipboard exchange with other applications (Safari's own Copy and Paste on the general pasteboard is automated)",
 "Script-initiated clipboard reads that show Safari's Paste permission callout; the fixtures do not use them",
 "Mouse or trackpad selection, drag and context-menu Copy, Cut and Paste",
 "The RC-build run on the frozen pre-tag commit",
]);

/** Each round opens one session: a clipboard trial and an autosave trial on separate fresh origins. */
export function webdriverPlans(rounds){
 assert.ok(Number.isInteger(rounds)&&rounds>=1&&rounds<=10,"Expected 1 to 10 rounds");
 return Array.from({length:rounds},(_,index)=>[{round:index+1,kind:"clipboard",trial:index+1},{round:index+1,kind:"autosave",trial:index+1}]).flat();
}

const click=label=>({click:label}),status=text=>({status:text}),press=(key,modifiers=[])=>({press:key,modifiers});
/** Declarative operator script for one clipboard page. */
export function clipboardSteps(){
 return [
  click("Select emoji for Copy"),status("Press Command-C."),press("c",meta),
  click("Move to end for Paste"),status("Press Command-V."),press("v",meta),
  click("Select first letter for Cut"),status("Press Command-X."),press("x",meta),
  click("Verify the cut clipboard"),status("Press Command-V in the verification field."),press("v",meta),
  click("Save and reload the editor"),
  click("Focus editor for Undo and Redo"),
  status("Press Command-Z."),press("z",meta),status("Press Command-Z."),press("z",meta),
  status("Press Command-Shift-Z."),press("z",metaShift),status("Press Command-Shift-Z."),press("z",metaShift),
  status(passed),
 ];
}
/** Declarative operator script for the standard-window two-tab autosave handoff. */
export function autosaveSteps(){
 return [
  status("Ready. Use a standard Safari window for this two-tab check."),
  click("Focus the draft and type x"),status("Type x at the end of the seeded draft."),press("x"),
  click("Open a competing tab"),status("Close this writer tab once the competing tab reports that the writer is active."),
  {switchTo:"opened"},
  status("Another tab is writing. Close the writer tab, then reopen the saved draft here."),
  {close:"opener"},
  click("Reopen the draft after closing the writer"),
  click("Focus the draft for Undo and Redo"),
  status("Press Command-Z."),press("z",meta),status("Press Command-Shift-Z."),press("z",metaShift),
  status(passed),
 ];
}

/** Assemble the run report; each saved trial must belong to the plan exactly once. */
export function composeWebDriverReport({provenance,host,testInputs,automation,plans,results,startedAt,finishedAt,scope}){
 assert.equal(results.size,plans.length,"Every planned trial must pass");
 const trials=plans.map(({round,kind,trial})=>{
  const result=results.get(`${kind}-${trial}`);
  assert.ok(result&&result.kind===kind&&result.trial===trial,`Missing ${kind} trial ${trial}`);
  return {round,...result};
 });
 assert.equal(automation.sessions.length,Math.max(...plans.map(({round})=>round)),"Expected one session per round");
 for(const session of automation.sessions)assert.equal(session.deleted,true,"Every WebDriver session must be deleted");
 return {format:"breditor/native-safari-webdriver-qualification",formatVersion:1,scope,...provenance,host,testInputs,
  automation:{...automation,automatedSteps,manualSteps},startedAt,finishedAt,trials};
}

/** Read the fixture page's status, step and current control label. */
const pageState=`const status=document.querySelector("#status");const control=document.querySelector("#controls button");
return {text:status?.textContent??"",step:Number(status?.dataset.step??0),button:control?.textContent??null};`;

async function waitPage(session,predicate,description,timeoutMs){
 const deadline=Date.now()+timeoutMs;
 let state;
 for(;;){
  state=await session.execute(pageState);
  if(state.text.startsWith("Failed."))throw Error(`Fixture ${state.text}`);
  if(predicate(state))return state;
  if(Date.now()>deadline)throw Error(`Timed out waiting for ${description}; status "${state.text}"`);
  await new Promise(resolve=>setTimeout(resolve,50));
 }
}

/** Bring the automation window back to the front when another window occluded it; Safari drops input to hidden pages. */
async function ensureFocused(session,handle,counters,timeoutMs){
 const focused=()=>session.execute("return document.visibilityState===\"visible\"&&document.hasFocus()");
 if(await focused())return;
 counters.reactivations++;
 const deadline=Date.now()+timeoutMs;
 for(;;){
  await session.switchTo(handle);
  if(await focused())return;
  if(Date.now()>deadline)throw Error("Safari did not bring the automation window to the front");
  await new Promise(resolve=>setTimeout(resolve,100));
 }
}

async function runSteps(session,steps,{timeoutMs,opener,counters,clickSettleMs=3000}){
 const seen=new Map();
 let handle=await session.current();
 for(const step of steps){
  if("status" in step){
   const after=seen.get(handle)??0;
   const state=await waitPage(session,({text,step:number})=>text===step.status&&number>after,`"${step.status}"`,timeoutMs);
   seen.set(handle,state.step);
  }else if("click" in step){
   const before=await waitPage(session,({button})=>button===step.click,`the "${step.click}" control`,timeoutMs);
   const element=await session.find("#controls button");
   for(let attempt=0;;attempt++){
    await ensureFocused(session,handle,counters,timeoutMs);
    try{await session.click(element);}
    catch(error){
     // The fixture replaced the control after an earlier click took effect.
     if(attempt>0&&error.webdriverError==="stale element reference")break;
     throw error;
    }
    const changed=await waitPage(session,({text,step:number,button})=>number!==before.step||button!==before.button||text!==before.text,
     "the control to respond",clickSettleMs).then(()=>true,error=>{if(/^Timed out/u.test(error.message))return false;throw error;});
    if(changed)break;
    // A click into a just-opened automation window can be dropped before Safari makes it key.
    // Repeating it on the same element is harmless: the fixture ignores clicks while an action runs.
    if(attempt>=2){
     const focus=await session.execute("return {visibility:document.visibilityState,focused:document.hasFocus()}");
     throw Error(`The "${step.click}" control did not respond to three clicks (${JSON.stringify(focus)})`);
    }
    counters.clickRetries++;
   }
  }else if("press" in step){
   await ensureFocused(session,handle,counters,timeoutMs);
   await session.press(step.press,step.modifiers);
  }else if(step.switchTo==="opened"){
   const deadline=Date.now()+timeoutMs;
   let opened;
   while(!(opened=(await session.handles()).find(value=>value!==handle&&!opener.known.has(value)))){
    if(Date.now()>deadline)throw Error("The writer did not open a competing tab");
    await new Promise(resolve=>setTimeout(resolve,50));
   }
   opener.handle=handle;
   opener.known.add(opened);
   handle=opened;
   await session.switchTo(handle);
  }else if(step.close==="opener"){
   await session.switchTo(opener.handle);
   await session.closeWindow();
   await session.switchTo(handle);
  }else throw Error(`Unknown step ${JSON.stringify(step)}`);
 }
}

function pasteboard(){return execFileSync("/usr/bin/pbpaste",{encoding:"utf8",maxBuffer:64*1024*1024});}
function restorePasteboard(text){execFileSync("/usr/bin/pbcopy",{input:text});}

function repositoryPath(path){
 const full=resolve(workspace,path),inside=relative(workspace,full);
 assert.ok(!isAbsolute(path)&&inside&&!inside.startsWith("..")&&!isAbsolute(inside),"--record needs a repository-relative path");
 return full;
}

async function main(args){
 const {positionals:[receipt,output,...extra],values}=parseArgs({args,allowPositionals:true,options:{
  candidate:{type:"string"},"receipt-sha256":{type:"string"},rounds:{type:"string",default:"3"},
  record:{type:"string"},scope:{type:"string"},"timeout-ms":{type:"string",default:"20000"},
 }});
 assert.ok(receipt&&!extra.length,"Usage: node scripts/qualify-native-safari-webdriver.mjs <installed-receipt.json> [output-parent] [--candidate <commit> --receipt-sha256 <sha256>] [--rounds 3] [--record docs/archive/qualification/<date>-....json --scope <text>]");
 const {candidate,"receipt-sha256":receiptSha256}=values;
 assert.equal(candidate===undefined,receiptSha256===undefined,"Use --candidate and --receipt-sha256 together");
 assert.equal(values.record===undefined,values.scope===undefined,"Use --record and --scope together");
 assert.equal(platform(),"darwin","Run native Safari qualification on macOS");
 const plans=webdriverPlans(Number(values.rounds));
 const timeoutMs=Number(values["timeout-ms"]);
 const recordPath=values.record===undefined?undefined:repositoryPath(values.record);
 const installation=candidate===undefined?verifyInstallation(resolve(receipt)):
  verifyCandidateInstallation(resolve(receipt),{commit:candidate,receiptSha256});
 const parent=resolve(output??join(workspace,"target/native-safari-qualification"));
 mkdirSync(parent,{recursive:true});
 const out=mkdtempSync(join(parent,"webdriver-"));
 const os=flag=>execFileSync("/usr/bin/sw_vers",[flag],{encoding:"utf8"}).trim();
 const host={platform:platform(),arch:arch(),macOS:os("-productVersion"),build:os("-buildVersion")};
 const git=gitArgs=>execFileSync("git",gitArgs,{cwd:workspace,encoding:"utf8"}).trim();
 const runner={commit:git(["rev-parse","HEAD"]),dirty:git(["status","--porcelain","--untracked-files=no"])!==""};
 const testInputs=Object.fromEntries(fixtureFiles.map(file=>[file,sha(readFileSync(resolve(workspace,fixtureDirectory,file)))]));
 for(const file of ["scripts/qualify-native-safari.mjs","scripts/qualify-native-safari-webdriver.mjs","scripts/safari-webdriver.mjs","experiments/editor-browser/serve.mjs"]){
  testInputs[file]=sha(readFileSync(resolve(workspace,file)));
 }
 const results=new Map();
 const sessions=[];
 const startedAt=new Date().toISOString();
 const savedPasteboard=pasteboard();
 let driver,session;
 const servers=[];
 let pasteboardHeldCutText=0;
 const counters={clickRetries:0,reactivations:0};
 try{
  driver=await startSafaridriver();
  const client=createClient(driver.origin);
  for(const round of [...new Set(plans.map(({round})=>round))]){
   const started=Date.now();
   session=await client.newSession();
   const entry={round,browserName:session.capabilities.browserName,browserVersion:session.capabilities.browserVersion,
    platformVersion:session.capabilities["safari:platformVersion"],tabs:0,trials:[],deleted:false};
   sessions.push(entry);
   const opener={known:new Set(await session.handles())};
   let firstTab=true;
   for(const {kind,trial} of plans.filter(plan=>plan.round===round)){
    const name=`${kind}-${trial}`;
    let accept;
    const accepted=new Promise(resolve=>{accept=resolve;});
    const server=createTrialServer(installation,kind,proof=>{
     const evidence={kind,trial,...proof};
     assert.ok(!results.has(name),"A saved trial cannot be replaced");
     saveEvidence(join(out,`${name}.json`),{...installation.provenance,host,testInputs,...evidence});
     results.set(name,evidence);
     accept();
    });
    servers.push(server);
    await new Promise((ready,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",ready);});
    if(!firstTab){
     const tab=await session.newTab();
     opener.known.add(tab);
     await session.switchTo(tab);
    }
    firstTab=false;
    entry.tabs+=kind==="autosave"?2:1;
    const trialStarted=Date.now();
    await session.navigate(`http://127.0.0.1:${server.address().port}/native-safari/${kind==="autosave"?"?mode=writer":""}`);
    await runSteps(session,kind==="clipboard"?clipboardSteps():autosaveSteps(),{timeoutMs,opener,counters});
    await Promise.race([accepted,new Promise((_,reject)=>setTimeout(()=>reject(Error(`${name} reported success without a saved receipt`)),timeoutMs))]);
    if(kind==="clipboard"&&pasteboard()==="a")pasteboardHeldCutText++;
    entry.trials.push({kind,trial,durationMs:Date.now()-trialStarted});
    console.log(`Passed ${name} in round ${round}`);
    server.close();
   }
   await session.delete();
   session=undefined;
   entry.deleted=true;
   entry.durationMs=Date.now()-started;
  }
 }finally{
  if(session)await session.delete().then(()=>{sessions.at(-1).deleted=true;},error=>console.error(`Could not delete WebDriver session: ${error.message}`));
  if(driver)await driver.stop();
  for(const server of servers)server.close();
  restorePasteboard(savedPasteboard);
 }
 const clipboardTrials=plans.filter(({kind})=>kind==="clipboard").length;
 assert.equal(pasteboardHeldCutText,clipboardTrials,"Expected the macOS general pasteboard to hold the cut text after each clipboard trial");
 const automation={driver:"safaridriver",protocol:"W3C WebDriver HTTP",driverVersion:driver.version,runner,sessions,
  clickRetries:counters.clickRetries,windowReactivations:counters.reactivations,
  generalPasteboard:{heldCutTextAfterEachClipboardTrial:true,clipboardTrials,
   restoredAfterRun:"plain text only; other pasteboard types present before the run are not restored"}};
 const scope=values.scope??"Local automated native Safari run; not by itself a release-candidate qualification.";
 const report=composeWebDriverReport({provenance:installation.provenance,host,testInputs,automation,plans,results,
  startedAt,finishedAt:new Date().toISOString(),scope});
 saveEvidence(join(out,"report.json"),report);
 console.log(`Passed all ${plans.length} automated native Safari trials. Report ${join(out,"report.json")}`);
 if(recordPath){
  saveEvidence(recordPath,report);
  console.log(`Saved ${relative(workspace,recordPath)}`);
 }
}

const entry=process.argv[1];
if(entry&&existsSync(entry)&&realpathSync(entry)===realpathSync(fileURLToPath(import.meta.url)))await main(process.argv.slice(2));
