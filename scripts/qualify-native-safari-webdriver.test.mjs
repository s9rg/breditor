import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {autosaveSteps,automatedSteps,clipboardSteps,composeWebDriverReport,manualSteps,webdriverPlans} from "./qualify-native-safari-webdriver.mjs";
import {chordActions,elementId,keys,parseSafaridriverVersion,webdriverValue} from "./safari-webdriver.mjs";

const fixture=name=>readFileSync(new URL(`../experiments/editor-browser/native-safari/${name}`,import.meta.url),"utf8");

test("unwraps W3C values and throws the carried WebDriver error",()=>{
 assert.deepEqual(webdriverValue(200,{value:{sessionId:"s"}}),{sessionId:"s"});
 assert.equal(webdriverValue(200,{value:null}),null);
 assert.throws(()=>webdriverValue(404,{value:{error:"no such window",message:"gone"}}),
  error=>error.webdriverError==="no such window"&&error.status===404&&/no such window: gone/u.test(error.message));
 assert.throws(()=>webdriverValue(200,{value:{error:"stale element reference",message:""}}),
  error=>error.webdriverError==="stale element reference");
 assert.throws(()=>webdriverValue(500,{}),error=>error.webdriverError==="unknown error");
 assert.equal(elementId({"element-6066-11e4-a52e-4f735466cecf":"node-1"}),"node-1");
 assert.throws(()=>elementId({ELEMENT:"node-1"}));
});

test("builds a press-and-release chord with modifiers released in reverse",()=>{
 assert.deepEqual(chordActions("x"),{actions:[{type:"key",id:"keyboard",actions:[
  {type:"keyDown",value:"x"},{type:"keyUp",value:"x"}]}]});
 assert.deepEqual(chordActions("z",["Meta","Shift"]).actions[0].actions,[
  {type:"keyDown",value:keys.Meta},{type:"keyDown",value:keys.Shift},{type:"keyDown",value:"z"},
  {type:"keyUp",value:"z"},{type:"keyUp",value:keys.Shift},{type:"keyUp",value:keys.Meta}]);
 assert.throws(()=>chordActions("zz"));
 assert.throws(()=>chordActions("z",["Control"]));
});

test("parses the safaridriver identity",()=>{
 assert.deepEqual(parseSafaridriverVersion("Included with Safari 26.6.2 (21624.5.1.11.3)\n"),{safari:"26.6.2",build:"21624.5.1.11.3"});
 assert.throws(()=>parseSafaridriverVersion("safaridriver"));
});

test("plans one clipboard and one autosave trial per session round",()=>{
 assert.deepEqual(webdriverPlans(2),[
  {round:1,kind:"clipboard",trial:1},{round:1,kind:"autosave",trial:1},
  {round:2,kind:"clipboard",trial:2},{round:2,kind:"autosave",trial:2}]);
 for(const rounds of [0,11,1.5,Number.NaN])assert.throws(()=>webdriverPlans(rounds));
});

test("operator scripts use only labels and instructions the fixtures show",()=>{
 const sources={clipboard:fixture("clipboard.mjs")+fixture("run.mjs"),autosave:fixture("autosave.mjs")+fixture("run.mjs")};
 for(const [kind,steps] of [["clipboard",clipboardSteps()],["autosave",autosaveSteps()]]){
  for(const step of steps){
   const text=step.click??step.status;
   if(text!==undefined)assert.ok(sources[kind].includes(JSON.stringify(text)),`${kind} fixture lacks ${text}`);
  }
  assert.equal(steps.at(-1).status,"Passed. Evidence saved by the local server.");
 }
 const presses=steps=>steps.filter(step=>"press" in step).map(({press,modifiers})=>[...modifiers,press].join("+"));
 assert.deepEqual(presses(clipboardSteps()),["Meta+c","Meta+v","Meta+x","Meta+v","Meta+z","Meta+z","Meta+Shift+z","Meta+Shift+z"]);
 assert.deepEqual(presses(autosaveSteps()),["x","Meta+z","Meta+Shift+z"]);
 // Every key press waits for the fixture instruction that arms its listener.
 for(const steps of [clipboardSteps(),autosaveSteps()]){
  for(const [index,step] of steps.entries())if("press" in step)assert.ok("status" in steps[index-1]);
 }
 assert.ok(autosaveSteps().findIndex(step=>step.switchTo)<autosaveSteps().findIndex(step=>step.close));
 assert.match(fixture("run.mjs"),/status\.dataset\.step=String\(\+\+steps\)/u);
});

test("reports only complete runs with every session deleted",()=>{
 const plans=webdriverPlans(2);
 const results=new Map(plans.map(({kind,trial})=>[`${kind}-${trial}`,{kind,trial,checkpointSha256:"a".repeat(64)}]));
 const session=round=>({round,tabs:3,deleted:true});
 const input={provenance:{bundleSha256:"b".repeat(64)},host:{platform:"darwin"},testInputs:{},plans,results,
  automation:{driver:"safaridriver",sessions:[session(1),session(2)]},startedAt:"s",finishedAt:"f",scope:"pre-qualification"};
 const report=composeWebDriverReport(input);
 assert.equal(report.format,"breditor/native-safari-webdriver-qualification");
 assert.equal(report.scope,"pre-qualification");
 assert.deepEqual(report.trials.map(({round,kind})=>[round,kind]),[[1,"clipboard"],[1,"autosave"],[2,"clipboard"],[2,"autosave"]]);
 assert.deepEqual(report.automation.automatedSteps,automatedSteps);
 assert.deepEqual(report.automation.manualSteps,manualSteps);
 assert.ok(manualSteps.some(step=>/frozen pre-tag commit/u.test(step)));
 const missing=new Map(results);missing.delete("autosave-2");
 assert.throws(()=>composeWebDriverReport({...input,results:missing}));
 const swapped=new Map(results);swapped.set("autosave-2",{kind:"clipboard",trial:2});
 assert.throws(()=>composeWebDriverReport({...input,results:swapped}));
 assert.throws(()=>composeWebDriverReport({...input,automation:{sessions:[session(1),{...session(2),deleted:false}]}}));
 assert.throws(()=>composeWebDriverReport({...input,automation:{sessions:[session(1)]}}));
});
