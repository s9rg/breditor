import {test,expect} from "@playwright/test";
import {openStrictWatchdog} from "./watchdog-csp.mjs";

test.beforeEach(async({page})=>{
 await openStrictWatchdog(page,"/crash-recovery.html");
 await page.getByRole("textbox",{name:"Rich text editor"}).focus();
});

test.afterEach(async({page})=>{expect(await page.evaluate(()=>window.cspViolations)).toEqual([]);});

test("a trusted input trap reopens the durable checkpoint and restores native history",async({page})=>{
 const paragraph=page.locator('[data-rich-text="body"]');
 const surface=page.getByRole("textbox",{name:"Rich text editor"});
 await page.keyboard.type("K");
 await expect(paragraph).toHaveText("K");
 const saved=await page.evaluate(async()=>{await window.crashSdk.save();return window.crashSdk.load();});
 await page.keyboard.type("D");
 await expect(paragraph).toHaveText("KD");
 await page.evaluate(()=>window.crashSdk.armTrap());
 await page.keyboard.type("X");
 await expect.poll(()=>page.evaluate(()=>window.crashSdk.editor.recovery())).toEqual({
  phase:"running",restarts:1,editsSinceCheckpoint:0,checkpoint:"exact",
 });
 await expect(paragraph).toHaveText("K");
 await expect(surface).toBeFocused();
 expect(await page.evaluate(async()=>{
  const {editor,restoredSurface,events,load}=window.crashSdk;
  return {newSurface:restoredSurface(),checkpoint:editor.checkpointJson(),durable:await load(),
   events:events.map(({kind,diagnostic,inert,busy})=>({kind,reason:diagnostic.reason,source:diagnostic.source,lost:diagnostic.editsLost,...(kind==="crash"?{inert,busy}:{})}))};
 })).toEqual({newSurface:true,checkpoint:saved,durable:saved,events:[
  {kind:"crash",reason:"wasm-trap",source:"input",lost:1,inert:true,busy:"true"},
  {kind:"restarted",reason:"wasm-trap",source:"input",lost:1},
 ]});
 await page.evaluate(()=>window.crashSdk.editor.execute({kind:"undo"}));
 await expect(paragraph).toHaveText("");
 await page.evaluate(()=>window.crashSdk.editor.execute({kind:"redo"}));
 await expect(paragraph).toHaveText("K");
});

test("a truncated stored checkpoint refuses startup and preserves storage and recovery controls",async({page})=>{
 await page.keyboard.type("K");
 const paragraph=page.locator('[data-rich-text="body"]');
 await expect(paragraph).toHaveText("K");
 await page.evaluate(()=>window.crashSdk.save());
 expect(await page.evaluate(()=>window.crashSdk.reopenTruncated())).toEqual({
  refused:true,kept:true,untouched:true,exact:true,events:0,
 });
 await expect(paragraph).toHaveText("K");
});
