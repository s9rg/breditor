import {test,expect} from "@playwright/test";
// Shift+Up/Down across atoms in the installed SDK (docs/RICH_FLOW_NAVIGATION.md, "Arrow keys and atoms"), local and
// shared, with general ranges: from text next to the horizontal rules the range reaches the text beyond them.
// Real keys over the installed archives; the seed is general-range.html?seed=atoms.
import {retainRichStartupFailures} from "./rich-startup-diagnostics.mjs";
retainRichStartupFailures(test);
const ready=async(page,mode)=>{await page.goto(`/general-range.html?mode=${mode}&history=explicit&seed=atoms`);await expect(page.locator("#ready")).toHaveText("Ready",{timeout:30_000});};
const view=page=>page.evaluate(()=>{const v=window.generalRange.a.view(),s=v.selection;return {doc:v.documentJson,ends:s?.kind==="text"?[s.anchor.block,s.anchor.offset,s.focus.block]:[s?.kind]};});
const caret=(page,block,offset)=>page.evaluate(({block,offset})=>{const p={block,offset:String(offset),affinity:"after"};window.generalRange.select({kind:"text",anchor:p,focus:{...p}});},{block,offset});
const settle=page=>page.waitForTimeout(150);
for(const mode of ["local","shared"]){
 test(`${mode}: Shift+Down and Shift+Up extend a general range across adjacent rules`,async({page})=>{
  await ready(page,mode);const before=(await view(page)).doc;
  await caret(page,"above",3);
  await page.keyboard.press("Shift+ArrowDown");await settle(page);
  expect((await view(page)).ends).toEqual(["above","3","below"]);
  await page.keyboard.press("Shift+ArrowDown");await settle(page);
  expect((await view(page)).ends).toEqual(["above","3","last"]);
  await caret(page,"below",4);
  await page.keyboard.press("Shift+ArrowUp");await settle(page);
  expect((await view(page)).ends).toEqual(["below","4","above"]);
  expect((await view(page)).doc).toBe(before);
  expect(await page.evaluate(()=>window.generalRange.errors)).toEqual([]);
 });
}
