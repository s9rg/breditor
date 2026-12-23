// axe-core scans for the browser suites, with the results carried out of the page as one JSON string.
//
// @axe-core/playwright's AxeBuilder returns axe's result object from page.evaluate. In Playwright 1.62
// Firefox that structured transfer intermittently corrupts large results: values deep in the object (a
// node spec, a selector, an xpath, a node index) arrive in Node.js as NaN, although the page held the
// right values. The default runPartial/finishRun path then fails inside axe with internal errors
// ("Expect axe._selectorData to be set up", "elmSpec is null", "nodeA.node is null"). Legacy mode returns
// axe.run's report the same way, so it is exposed too. A JSON string crosses the protocol unchanged.
//
// This builder keeps AxeBuilder's chained API (include, exclude, withTags, withRules, disableRules,
// options) and runs axe.run in the page's single document, so it is a drop-in replacement. It does not
// retry and does not filter results: every violation axe finds is returned.
import {createRequire} from "node:module";
import {expect} from "@playwright/test";

// The axe-core that @axe-core/playwright itself depends on, so the engine version does not change.
const {source:axeSource}=createRequire(createRequire(import.meta.url).resolve("@axe-core/playwright"))("axe-core");

export default class AxeBuilder{
 #page;#include=[];#exclude=[];#options={};
 constructor({page}){this.#page=page;}
 include(selector){this.#include.push(selector);return this;}
 exclude(selector){this.#exclude.push(selector);return this;}
 options(options){this.#options=options;return this;}
 withTags(tags){this.#options={...this.#options,runOnly:{type:"tag",values:[tags].flat()}};return this;}
 withRules(rules){this.#options={...this.#options,runOnly:{type:"rule",values:[rules].flat()}};return this;}
 disableRules(rules){this.#options={...this.#options,rules:Object.fromEntries([rules].flat().map(rule=>[rule,{enabled:false}]))};return this;}
 async analyze(){
  const page=this.#page;
  // axe.run would need axe injected into every frame to cover them; no scanned page has one.
  expect(page.frames(),"axe scans a single document").toHaveLength(1);
  await page.evaluate(axeSource);
  // Without include or exclude selectors axe scans the whole document, as AxeBuilder does.
  const context=this.#include.length||this.#exclude.length?{
   ...this.#include.length&&{include:this.#include},...this.#exclude.length&&{exclude:this.#exclude},
  }:null;
  const json=await page.evaluate(async({context,options})=>{
   window.axe.configure({branding:{application:"playwright"}});
   return JSON.stringify(await window.axe.run(context??document,options));
  },{context,options:this.#options});
  return JSON.parse(json);
 }
}
