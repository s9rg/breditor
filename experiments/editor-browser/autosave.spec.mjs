import {test,expect} from "@playwright/test";

test("installed autosave retries the latest native checkpoint after a write abort",async({page})=>{
 await page.goto("/autosave.html");
 await expect(page.locator("#ready")).toHaveText("Ready");
 const body=page.locator('[data-rich-text="body"]');
 const original=await page.evaluate(()=>{
  const sdk=window.autosaveSdk;
  sdk.holdWrite();
  return sdk.load();
 });
 await page.getByRole("textbox",{name:"Rich text editor"}).focus();
 await page.keyboard.press("a");
 await expect(body).toHaveText("a");
 const held=await page.evaluate(()=>window.autosaveSdk.writing);
 expect(held).not.toBe(original);
 await page.keyboard.press("b");
 await expect(body).toHaveText("ab");
 await page.keyboard.press(process.platform==="darwin"?"Meta+z":"Control+z");
 await expect(body).toHaveText("a");
 const expected=await page.evaluate(async()=>{
  const sdk=window.autosaveSdk;
  const state={checkpoint:sdk.editor.checkpointJson(),redoDepth:sdk.editor.view().redoDepth};
  sdk.releaseWrite();
  return state;
 });
 expect(expected.redoDepth).toBe(1);
 expect(expected.checkpoint).not.toBe(held);
 await expect.poll(()=>page.evaluate(()=>window.autosaveSdk.autosave.getStatus()))
  .toMatchObject({phase:"paused",dirty:true});
 expect(await page.evaluate(async()=>{
  const sdk=window.autosaveSdk;
  return {count:sdk.abortCount(),stored:await sdk.load()};
 })).toEqual({count:1,stored:original});
 expect(await page.evaluate(async()=>{
  const sdk=window.autosaveSdk;
  const retry=await sdk.autosave.retry();
  return {status:retry.status,stored:await sdk.load()};
 })).toEqual({status:"committed",stored:expected.checkpoint});

 await page.reload();
 await expect(page.locator("#ready")).toHaveText("Ready");
 expect(await page.evaluate(()=>{
  const editor=window.autosaveSdk.editor;
  return {checkpoint:editor.checkpointJson(),redoDepth:editor.view().redoDepth};
 })).toEqual(expected);
 await expect(body).toHaveText("a");
 await page.getByRole("button",{name:"Redo",exact:true}).click();
 await expect(body).toHaveText("ab");
 await page.getByRole("button",{name:"Undo",exact:true}).click();
 await expect(body).toHaveText("a");
});
