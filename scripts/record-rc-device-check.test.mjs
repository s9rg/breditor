import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,mkdirSync,readFileSync,readdirSync,rmSync,writeFileSync} from "node:fs";
import {request} from "node:http";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {buildRecord,resultFiles} from "./record-rc-device-check.mjs";
import {createHandler,buildInfo,readPage} from "./rc-device-check.mjs";
import {
 profileSteps,seedBlocks,seedText,runCheck,stepIds,releaseChecklist,windowsImeWaiver,macosDictationWaiver,validateResult,repeatedRun,guessProfile,resultFormat,
} from "../experiments/rc-device-check/steps.mjs";
import {createServer} from "node:http";

// A plain document shaped like the editor's document JSON, built from the seed with edits.
const para=(id,text,formats=[])=>({kind:"element",type:"breditor/paragraph",properties:{"breditor/block-id":id},children:text?[{kind:"text",text,formats}]:[]});
const seedNodes=()=>seedBlocks.map(block=>block.kind==="paragraph"?para(block.id,block.text)
 :block.kind==="rule"?{kind:"element",type:"breditor/horizontal-rule",properties:{"breditor/block-id":block.id},children:[]}
 :{kind:"element",type:"breditor/image",properties:{"breditor/block-id":block.id},children:[para(`${block.id}-caption`,block.caption)]});
const doc=edit=>({format:"breditor/document",root:{kind:"element",type:"breditor/document",properties:{},children:edit(seedNodes())}});
const at=(block,offset)=>({block,offset:String(offset),affinity:"after"});
const state=(edit=nodes=>nodes,extra={})=>({revision:"1",selection:null,undoDepth:0,redoDepth:0,document:doc(edit),caretInView:null,...extra});
const replaceText=(id,text)=>nodes=>nodes.map(node=>node.properties["breditor/block-id"]===id?para(id,text):node);
const indexOf=(nodes,id)=>nodes.findIndex(node=>node.properties["breditor/block-id"]===id);

/** A state that each step's check accepts: what a correct real run leaves behind. */
const passing={
 "tap-caret":state(undefined,{selection:{kind:"text",anchor:at("intro",20),focus:at("intro",20)}}),
 "long-press-handles":state(undefined,{selection:{kind:"text",anchor:at("select",19),focus:at("type",4)}}),
 "typing-autocorrect":state(replaceText("type","Type here: I like the new editor today")),
 dictation:state(replaceText("type","Type here: Testing dictation in the editor")),
 "ime-japanese":state(replaceText("type","Type here:日本語")),
 "ime-chinese":state(replaceText("type","Type here:中文")),
 "ime-korean":state(replaceText("type","Type here:한국어 ")),
 "image-replace":state(nodes=>nodes.map(node=>node.properties["breditor/block-id"]==="img"?para("p-new","photo"):node),{undoDepth:1}),
 "image-undo":state(undefined,{undoDepth:0,redoDepth:1}),
 "gap-typing":state(nodes=>{const copy=[...nodes];copy.splice(indexOf(copy,"rule"),0,para("p-gap","between"));return copy;}),
 paste:state(replaceText("paste","Paste after this:Pasted sentence with bold text.")),
 "toolbar-bold":state(nodes=>nodes.map(node=>node.properties["breditor/block-id"]==="toolbar"
  ?{...para("toolbar",""),children:[{kind:"text",text:"Make this word ",formats:[]},{kind:"text",text:"bold",formats:[{type:"breditor/strong",properties:{}}]},{kind:"text",text:" with the toolbar.",formats:[]}]}:node)),
 "undo-redo":state(undefined,{undoDepth:0,redoDepth:2}),
 "block-drag":state(nodes=>{const copy=[...nodes],[move]=copy.splice(indexOf(copy,"move"),1);copy.splice(indexOf(copy,"anchor")+1,0,move);return copy;},{undoDepth:1}),
 "block-drag-undo":state(undefined,{redoDepth:1}),
 "zoom-scroll":state(undefined,{selection:{kind:"text",anchor:at("bottom",39),focus:at("bottom",39)}}),
 "keyboard-cover":state(replaceText("bottom",`${seedText.bottom} visible`),{caretInView:true}),
};

function result(profile,{outcome=()=>"pass",commit="a".repeat(40),dirty=false,label=`${profile} device`,bundle="b".repeat(64),finishedAt="2027-01-05T10:00:00.000Z"}={}){
 return {format:resultFormat,formatVersion:1,profile,tester:"",
  device:{label,userAgent:`UA ${profile}`,isSecureContext:true,viewport:{innerWidth:390,innerHeight:700}},
  build:{available:true,builtCommit:commit,builtDirty:dirty,bundleSha256:bundle},pageErrors:[],
  startedAt:"2027-01-05T09:40:00.000Z",finishedAt,
  steps:profileSteps(profile).map(step=>{
   const value=outcome(step.id);
   return {id:step.id,outcome:value,note:value==="pass"?"":`${value} note`,after:value==="skip"?undefined:passing[step.id],
    events:[{t:1,type:"beforeinput",inputType:"insertText",data:"a"},{t:2,type:"compositionend",data:"x"}]};
  })};
}
const all=()=>["ios","android","macos","windows"].map(profile=>result(profile));

test("every step has a passing fixture, and each check accepts it and refuses the untouched seed where it should",()=>{
 assert.deepEqual(Object.keys(passing).sort(),[...stepIds].sort());
 for(const id of stepIds){
  const check=runCheck(id,passing[id]);
  assert.equal(check.ok,true,`${id}: ${check.detail}`);
 }
 // An untouched seed fails every step that asks for a change or a selection.
 for(const id of stepIds.filter(id=>!["image-undo","undo-redo","block-drag-undo"].includes(id))){
  assert.equal(runCheck(id,state()).ok,false,`${id} should not pass on the untouched seed`);
 }
 // Undo steps need Redo to be available.
 for(const id of ["image-undo","undo-redo","block-drag-undo"])assert.equal(runCheck(id,state()).ok,false,id);
});

test("checks catch doubled, uncommitted and leftover input",()=>{
 assert.equal(runCheck("dictation",state(replaceText("type","Type here: testing dictation testing dictation"))).ok,false);
 assert.equal(runCheck("ime-japanese",state(replaceText("type","Type here:にほんご日本語"))).ok,false);
 assert.equal(runCheck("ime-japanese",state(replaceText("type","Type here:日本語日本語"))).ok,false);
 assert.equal(runCheck("ime-korean",state(replaceText("type","Type here:한국어ㅇ"))).ok,false);
 assert.equal(runCheck("typing-autocorrect",state(replaceText("type","Type here: I like teh new editor"))).ok,false);
 assert.equal(runCheck("keyboard-cover",{...passing["keyboard-cover"],caretInView:false}).ok,false);
 assert.equal(runCheck("image-replace",state(nodes=>nodes.filter(node=>node.properties["breditor/block-id"]!=="img"))).ok,false,"deleting the image is not replacing it");
 assert.equal(repeatedRun("hello world hello world"),"hello world");
 assert.equal(repeatedRun("the the"),null,"short words may repeat legitimately");
 assert.equal(runCheck("no-such-step",state()),null);
});

test("profiles cover the release checklist and the user agent guess is sensible",()=>{
 for(const item of releaseChecklist){
  const ids=profileSteps(item.profile).map(step=>step.id);
  for(const step of item.steps)assert.ok(ids.includes(step),`${item.id} needs ${step} in ${item.profile}`);
 }
 assert.equal(guessProfile("Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X)"),"ios");
 assert.equal(guessProfile("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",5),"ios","iPadOS reports a Mac with touch");
 assert.equal(guessProfile("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",0),"macos");
 assert.equal(guessProfile("Mozilla/5.0 (Linux; Android 15; Pixel 8)"),"android");
 assert.equal(guessProfile("Mozilla/5.0 (Windows NT 10.0; Win64; x64)"),"windows");
});

test("result validation refuses malformed results",()=>{
 assert.doesNotThrow(()=>validateResult(result("ios")));
 const broken=[
  [r=>{r.format="other";},/Expected breditor\/rc-device-check-result/],
  [r=>{r.profile="linux";},/Unknown profile/],
  [r=>{r.device.label=" ";},/Name the device/],
  [r=>{r.steps.push({...r.steps[0]});},/recorded twice/],
  [r=>{r.steps[0].id="nope";},/Unknown step/],
  [r=>{r.steps[0].outcome="maybe";},/outcome/],
  [r=>{r.steps[0].outcome="skip";r.steps[0].note="";},/needs a note/],
  [r=>{r.steps[0].after=undefined;},/no recorded editor state/],
  [r=>{r.startedAt="yesterday";},/Invalid startedAt/],
 ];
 for(const [mutate,message] of broken){const value=structuredClone(result("ios"));mutate(value);assert.throws(()=>validateResult(value),message);}
 const mac=result("macos");mac.steps.push({id:"block-drag",outcome:"pass",after:passing["block-drag"]});
 assert.throws(()=>validateResult(mac),/not part of the macos profile/);
});

test("a full clean set of passing results passes every checklist item",()=>{
 const record=buildRecord(all(),{date:"2027-01-05",sources:["ios.json","android.json","mac.json","win.json"]});
 assert.equal(record.format,"breditor/rc-device-check-record");
 assert.equal(record.verdict,"passed");
 assert.deepEqual(record.issues,[]);
 assert.equal(record.build.commit,"a".repeat(40));
 assert.deepEqual(record.checklist.map(item=>item.status),releaseChecklist.map(()=>"passed"));
 const ios=record.devices.find(device=>device.profile==="ios");
 assert.deepEqual(ios.counts,{pass:profileSteps("ios").length,fail:0,note:0,skip:0,missing:0});
 const step=ios.steps.find(item=>item.id==="image-replace");
 assert.equal(step.testerAgreesWithCheck,true);
 assert.match(step.after.documentSha256,/^[a-f0-9]{64}$/);
 assert.equal(step.after.document,undefined,"passing steps keep only the document hash");
 assert.deepEqual(step.events,{"beforeinput:insertText":1,compositionend:1});
 assert.equal(ios.source,"ios.json");
});

test("failures, notes, disagreements, missing devices, waivers and mixed builds are reported",()=>{
 const ios=result("ios",{outcome:id=>id==="block-drag"?"fail":id==="dictation"?"note":"pass"});
 ios.steps.find(step=>step.id==="paste").after=state();// The tester pressed Pass, but nothing was pasted.
 const android=result("android",{commit:"c".repeat(40)});
 const record=buildRecord([ios,android,result("macos")],{date:"2027-01-05",waivers:new Map([["os-input-windows-ime","Owner waiver: no Windows machine"]])});
 assert.equal(record.verdict,"failed");
 const status=Object.fromEntries(record.checklist.map(item=>[item.id,item.status]));
 assert.equal(status["touch-block-drag-ios"],"failed");
 assert.equal(status["touch-block-drag-android"],"passed");
 assert.equal(status["os-input-windows-ime"],"waived");
 assert.equal(record.checklist.find(item=>item.id==="os-input-windows-ime").waiver,"Owner waiver: no Windows machine");
 assert.equal(record.build.commit,null);
 assert.ok(record.issues.some(issue=>/2 builds/.test(issue)));
 assert.ok(record.issues.some(issue=>/block-drag failed: fail note/.test(issue)));
 assert.ok(record.issues.some(issue=>/dictation has a note to triage/.test(issue)));
 assert.ok(record.issues.some(issue=>/paste recorded pass, but the editor check says/.test(issue)));
 const failed=record.devices.find(device=>device.profile==="ios").steps.find(step=>step.id==="block-drag");
 assert.ok(failed.after.document,"a failed step keeps its whole document for triage");

 // Owner decision 2026-12-23: without a Windows result the Windows IME item is waived for V1.
 const noWindows=buildRecord([result("ios"),result("android"),result("macos")],{date:"2027-01-05"});
 assert.equal(noWindows.verdict,"passed");
 const windowsItem=noWindows.checklist.find(item=>item.id==="os-input-windows-ime");
 assert.equal(windowsItem.status,"waived");
 assert.equal(windowsItem.waiver,windowsImeWaiver);
 assert.match(windowsImeWaiver,/2026-12-23.*unverified/u);
 const failedWindows=buildRecord([...all().slice(0,3),result("windows",{outcome:id=>id==="gap-typing"?"fail":"pass"})],{date:"2027-01-05"});
 assert.equal(failedWindows.checklist.find(item=>item.id==="os-input-windows-ime").status,"failed","a Windows result is still recorded");
 const open=buildRecord([result("ios"),result("android")],{date:"2027-01-05"});
 // Owner decision 2026-12-27: without a Mac result the dictation item is waived too.
 assert.equal(open.verdict,"passed");
 const dictation=open.checklist.find(item=>item.id==="os-input-macos-dictation");
 assert.equal(dictation.status,"waived");
 assert.equal(dictation.waiver,macosDictationWaiver);
 assert.match(macosDictationWaiver,/2026-12-27.*unverified/u);
 assert.equal(buildRecord([result("ios")],{date:"2027-01-05"}).verdict,"open","a missing Android result still blocks");
 assert.equal(releaseChecklist.filter(item=>item.waiver).map(item=>item.id).join(),"os-input-macos-dictation,os-input-windows-ime","only macOS dictation and the Windows IME are waived");
 const dirty=buildRecord([...all().slice(0,3),result("windows",{dirty:true})],{date:"2027-01-05"});
 assert.equal(dirty.verdict,"open","a dirty build cannot pass");
 assert.ok(dirty.issues.some(issue=>/uncommitted/.test(issue)));
 const skipped=buildRecord([result("ios",{outcome:id=>id==="gap-typing"?"skip":"pass"}),...all().slice(1)],{date:"2027-01-05"});
 assert.equal(skipped.checklist.find(item=>item.id==="os-input-ios-keyboard").status,"open");

 assert.throws(()=>buildRecord([],{date:"2027-01-05"}),/No results/);
 assert.throws(()=>buildRecord(all(),{date:"5 Jan"}),/YYYY-MM-DD/);
 assert.throws(()=>buildRecord(all(),{date:"2027-01-05",waivers:new Map([["nope","x"]])}),/Unknown checklist item/);
 const bad=result("ios");bad.profile="linux";
 assert.throws(()=>buildRecord([bad],{date:"2027-01-05",sources:["bad.json"]}),/bad\.json: Unknown profile/);
});

test("the command line writes one dated record and refuses to overwrite it",()=>{
 const directory=mkdtempSync(join(tmpdir(),"rc-device-check-record-")),results=join(directory,"results"),out=join(directory,"out");
 try{
  mkdirSync(results);mkdirSync(out);
  for(const value of all())writeFileSync(join(results,`${value.profile}.json`),JSON.stringify(value));
  writeFileSync(join(results,"notes.txt"),"ignored");
  assert.deepEqual(resultFiles([results]).map(file=>file.slice(results.length+1)),["android.json","ios.json","macos.json","windows.json"]);
  const script=new URL("./record-rc-device-check.mjs",import.meta.url).pathname;
  const printed=execFileSync(process.execPath,[script,results,"--out",out],{encoding:"utf8"});
  assert.match(printed,/Verdict: passed/);
  assert.deepEqual(readdirSync(out),["2027-01-05-rc-device-check.json"],"the date comes from the latest result");
  const record=JSON.parse(readFileSync(join(out,"2027-01-05-rc-device-check.json"),"utf8"));
  assert.equal(record.verdict,"passed");
  assert.throws(()=>execFileSync(process.execPath,[script,results,"--out",out],{stdio:"pipe"}),/exists; pass --force/);
  execFileSync(process.execPath,[script,results,"--out",out,"--force","--date","2027-01-06","--waive","os-input-windows-ime=Owner waiver"],{stdio:"pipe"});
  assert.ok(readdirSync(out).includes("2027-01-06-rc-device-check.json"));
 }finally{rmSync(directory,{recursive:true,force:true});}
});

test("the page server serves the build, build information and accepts only valid same-origin results",async()=>{
 const directory=mkdtempSync(join(tmpdir(),"rc-device-check-server-")),dist=join(directory,"dist"),results=join(directory,"results");
 mkdirSync(join(dist,"assets"),{recursive:true});
 writeFileSync(join(dist,"index.html"),"<!doctype html><title>x</title>");
 writeFileSync(join(dist,"assets","breditor_wasm_bg-1.wasm"),Buffer.from([0,97,115,109]));
 writeFileSync(join(dist,"rc-build.json"),JSON.stringify({builtCommit:"a".repeat(40),builtDirty:false,builtAt:"2027-01-05T09:00:00.000Z"}));
 const files=readPage(dist),info=buildInfo(files,{headCommit:"a".repeat(40),headDirty:false});
 assert.equal(info.builtCommit,"a".repeat(40));
 assert.equal(info.wasm.length,1);
 assert.match(info.bundleSha256,/^[a-f0-9]{64}$/);
 const handler=createHandler({files,info,results,now:()=>new Date("2027-01-05T10:00:00.000Z")});
 const server=createServer((req,res)=>{void handler(req,res);});
 await new Promise(ready=>server.listen(0,"127.0.0.1",ready));
 const origin=`http://127.0.0.1:${server.address().port}`;
 const call=(path,{method="GET",headers={},body}={})=>new Promise((resolve,reject)=>{
  const req=request(`${origin}${path}`,{method,headers},response=>{const chunks=[];response.on("data",chunk=>chunks.push(chunk));response.on("end",()=>resolve({status:response.statusCode,body:Buffer.concat(chunks).toString("utf8")}));});
  req.on("error",reject);req.end(body);
 });
 try{
  assert.equal((await call("/")).status,200);
  assert.deepEqual(JSON.parse((await call("/build-info.json")).body),info);
  assert.equal((await call("/missing.js")).status,404);
  const json={"Content-Type":"application/json"};
  const body=JSON.stringify(result("ios"));
  assert.equal((await call("/result",{method:"POST",headers:{...json,Origin:"https://evil.example"},body})).status,403);
  assert.equal((await call("/result",{method:"POST",headers:{Origin:origin,"Content-Type":"text/plain"},body})).status,415);
  const invalid=await call("/result",{method:"POST",headers:{...json,Origin:origin},body:JSON.stringify({...result("ios"),profile:"linux"})});
  assert.equal(invalid.status,422);assert.match(invalid.body,/Unknown profile/);
  const saved=await call("/result",{method:"POST",headers:{...json,Origin:origin},body});
  assert.equal(saved.status,201);
  const {file}=JSON.parse(saved.body);
  assert.match(file,/^2027-01-05T10-00-00-000Z-ios-[a-f0-9]{6}\.json$/);
  assert.deepEqual(JSON.parse(readFileSync(join(results,file),"utf8")),JSON.parse(body));
  assert.equal((await call("/result")).status,405);
 }finally{server.close();rmSync(directory,{recursive:true,force:true});}
});
