import {test,expect} from "@playwright/test";

test("installed autosave retries the latest checkpoint and transfers the single writer between tabs",async({page,context})=>{
 await page.goto("/autosave.html");
 await expect(page.locator("#ready")).toHaveText("Ready");
 const successor=await context.newPage();
 await successor.goto("/autosave.html");
 await expectWriterBlocked(successor);
 await page.bringToFront();
 const body=tab=>tab.locator('[data-rich-text="body"]');
 const original=await page.evaluate(()=>{
  const sdk=window.autosaveSdk;
  sdk.holdWrite();
  return sdk.load();
 });
 await page.getByRole("textbox",{name:"Rich text editor"}).focus();
 await page.keyboard.press("a");
 await expect(body(page)).toHaveText("a");
 const held=await page.evaluate(()=>window.autosaveSdk.writing);
 expect(held).not.toBe(original);
 await page.keyboard.press("b");
 await expect(body(page)).toHaveText("ab");
 await page.keyboard.press(process.platform==="darwin"?"Meta+z":"Control+z");
 await expect(body(page)).toHaveText("a");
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
 expect(await page.evaluate(()=>window.autosaveSdk.transferWriter())).toBe("failed");
 await expect(page.locator("#editor")).toHaveJSProperty("inert",false);
 await successor.reload();
 await expectWriterBlocked(successor);
 expect(await page.evaluate(async()=>{
  const sdk=window.autosaveSdk;
  const retry=await sdk.autosave.retry();
  return {status:retry.status,stored:await sdk.load(),state:sdk.autosave.getStatus()};
 })).toEqual({status:"committed",stored:expected.checkpoint,state:{phase:"idle",dirty:false}});

 expect(await page.evaluate(()=>window.autosaveSdk.transferWriter())).toBe("committed");
 await expect(page.locator("#ready")).toHaveText("Writer released");
 await expect(page.getByRole("textbox",{name:"Rich text editor"})).toHaveCount(0);
 await successor.reload();
 await expect(successor.locator("#ready")).toHaveText("Ready");
 expect(await successor.evaluate(()=>{
  const editor=window.autosaveSdk.editor;
  return {checkpoint:editor.checkpointJson(),redoDepth:editor.view().redoDepth};
 })).toEqual(expected);
 await expect(body(successor)).toHaveText("a");
 await successor.getByRole("button",{name:"Redo",exact:true}).click();
 await expect(body(successor)).toHaveText("ab");
 await successor.getByRole("button",{name:"Undo",exact:true}).click();
 await expect(body(successor)).toHaveText("a");
 await page.reload();
 await expectWriterBlocked(page);
 await successor.getByRole("button",{name:"Redo",exact:true}).click();
 await expect(body(successor)).toHaveText("ab");
 const transferred=await successor.evaluate(()=>window.autosaveSdk.editor.checkpointJson());
 expect(await successor.evaluate(()=>window.autosaveSdk.transferWriter())).toBe("committed");
 await page.reload();
 await expect(page.locator("#ready")).toHaveText("Ready");
 expect(await page.evaluate(()=>window.autosaveSdk.editor.checkpointJson())).toBe(transferred);
 await expect(body(page)).toHaveText("ab");
});

async function expectWriterBlocked(page){
 await expect(page.locator("#ready")).toHaveText("Another tab is writing");
 await expect(page.getByRole("textbox",{name:"Rich text editor"})).toHaveCount(0);
}
