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

test("installed autosave restores the last committed history when its writer tab closes during a save",async({page,context})=>{
 const editor=tab=>tab.getByRole("textbox",{name:"Rich text editor"});
 const body=tab=>tab.locator('[data-rich-text="body"]');
 const flush=tab=>tab.evaluate(async()=>(await window.autosaveSdk.autosave.flush()).status);
 const shortcut=process.platform==="darwin"?"Meta":"Control";

 await page.goto("/autosave.html");
 await expect(page.locator("#ready")).toHaveText("Ready");
 const successor=await context.newPage();
 await successor.goto("/autosave.html");
 await expectWriterBlocked(successor);
 await page.bringToFront();
 await editor(page).focus();
 await page.keyboard.press("a");
 await page.keyboard.press("b");
 await expect(body(page)).toHaveText("ab");
 await page.keyboard.press(`${shortcut}+z`);
 await expect(body(page)).toHaveText("a");
 expect(await flush(page)).toBe("committed");
 const committed=await autosaveState(page);
 expect(committed).toMatchObject({stored:committed.checkpoint,undoDepth:1,redoDepth:1});

 await page.evaluate(()=>window.autosaveSdk.holdWrite());
 await page.keyboard.press(`${shortcut}+Shift+z`);
 await expect(body(page)).toHaveText("ab");
 await page.waitForFunction(async()=>typeof await window.autosaveSdk.writing==="string");
 const held=await page.evaluate(()=>window.autosaveSdk.writing);
 const pending=await autosaveState(page);
 expect(pending).toMatchObject({checkpoint:held,stored:committed.checkpoint,redoDepth:0});
 expect(held).not.toBe(committed.checkpoint);

 await page.close();
 await expect.poll(()=>successor.evaluate(async()=>{
  const {held}=await navigator.locks.query();
  return held.some(lock=>lock.name==="installed-editor-autosave");
 })).toBe(false);
 await successor.reload();
 await expect(successor.locator("#ready")).toHaveText("Ready");
 expect(await autosaveState(successor)).toMatchObject({
  checkpoint:committed.checkpoint,stored:committed.checkpoint,undoDepth:1,redoDepth:1,
 });
 await expect(body(successor)).toHaveText("a");
 await successor.getByRole("button",{name:"Redo",exact:true}).click();
 await expect(body(successor)).toHaveText("ab");
 expect(await flush(successor)).toBe("committed");
 const recovered=await autosaveState(successor);
 expect(recovered).toMatchObject({documentJson:pending.documentJson,stored:recovered.checkpoint,undoDepth:2,redoDepth:0});
 await successor.reload();
 await expect(successor.locator("#ready")).toHaveText("Ready");
 expect((await autosaveState(successor)).checkpoint).toBe(recovered.checkpoint);
});

test("installed autosave preserves the bounded history through repeated write failures and handoffs",async({page,context})=>{
 const body=tab=>tab.locator('[data-rich-text="body"]');
 const editor=tab=>tab.getByRole("textbox",{name:"Rich text editor"});
 const ready=tab=>tab.locator("#ready");
 const flush=tab=>tab.evaluate(async()=>(await window.autosaveSdk.autosave.flush()).status);
 const transfer=tab=>tab.evaluate(()=>window.autosaveSdk.transferWriter());
 const shortcut=process.platform==="darwin"?"Meta":"Control";
 const errors=[];
 let writer=page,successor=await context.newPage(),text="";
 for(const tab of [writer,successor])tab.on("pageerror",error=>errors.push(String(error)));
 await writer.goto("/autosave.html");
 await expect(ready(writer)).toHaveText("Ready");
 await successor.goto("/autosave.html");
 await expectWriterBlocked(successor);
 const {historyCapacity}=await autosaveState(writer);
 expect(historyCapacity).toBe(100);

 for(const letter of ["a","b","c","d"]){
  const baseline=await autosaveState(writer);
  expect(baseline.stored).toBe(baseline.checkpoint);
  await writer.bringToFront();
  await writer.evaluate(()=>{
   const sdk=window.autosaveSdk;
   sdk.editor.focus();
   const range=document.createRange();
   range.selectNodeContents(document.querySelector('[data-rich-text="body"]'));
   range.collapse(false);
   const selection=window.getSelection();
   selection.removeAllRanges();
   selection.addRange(range);
   window.autosaveTyped=[];
   sdk.editor.surface.addEventListener("beforeinput",event=>{
    if(event.isTrusted&&event.inputType==="insertText")window.autosaveTyped.push(event.data);
   },true);
   sdk.holdWrite();
  });
  await writer.keyboard.press(letter);
  await writer.waitForFunction(async()=>typeof await window.autosaveSdk.writing==="string");
  expect(await writer.evaluate(()=>window.autosaveSdk.writing)).not.toBe(baseline.stored);
  for(let index=1;index<40;index++)await writer.keyboard.press(letter);
  await expect(body(writer)).toHaveText(text+letter.repeat(40));
  expect(await writer.evaluate(()=>window.autosaveTyped)).toEqual(Array(40).fill(letter));
  await writer.keyboard.press(`${shortcut}+z`);
  await expect(body(writer)).toHaveText(text+letter.repeat(39));
  const newest=await autosaveState(writer);
  const retained=Math.min(baseline.undoDepth+40,historyCapacity);
  expect(newest).toMatchObject({undoDepth:retained-1,redoDepth:1,stored:baseline.stored});
  await writer.evaluate(()=>window.autosaveSdk.releaseWrite());
  await expect.poll(()=>writer.evaluate(()=>window.autosaveSdk.autosave.getStatus())).toMatchObject({phase:"paused",dirty:true});
  expect(await autosaveState(writer)).toMatchObject({aborts:baseline.aborts+1,checkpoint:newest.checkpoint,stored:baseline.stored});
  expect(await transfer(writer)).toBe("failed");
  await successor.reload();
  await expectWriterBlocked(successor);

  expect(await writer.evaluate(async()=>(await window.autosaveSdk.autosave.retry()).status)).toBe("committed");
  expect((await autosaveState(writer)).stored).toBe(newest.checkpoint);
  expect(await transfer(writer)).toBe("committed");
  await expect(ready(writer)).toHaveText("Writer released");
  await expect(editor(writer)).toHaveCount(0);
  await successor.reload();
  await expect(ready(successor)).toHaveText("Ready");
  expect(await autosaveState(successor)).toMatchObject({
   checkpoint:newest.checkpoint,stored:newest.checkpoint,documentJson:newest.documentJson,undoDepth:retained-1,redoDepth:1,
  });
  await editor(successor).focus();
  await successor.keyboard.press(`${shortcut}+Shift+z`);
  text+=letter.repeat(40);
  await expect(body(successor)).toHaveText(text);
  expect(await flush(successor)).toBe("committed");
  const continued=await autosaveState(successor);
  expect(continued).toMatchObject({stored:continued.checkpoint,undoDepth:retained,redoDepth:0});
  await writer.reload();
  await expectWriterBlocked(writer);
  [writer,successor]=[successor,writer];
 }

 const last=await autosaveState(writer);
 await writer.close();
 await successor.reload();
 await expect(ready(successor)).toHaveText("Ready");
 expect(await autosaveState(successor)).toMatchObject({checkpoint:last.checkpoint,stored:last.checkpoint,undoDepth:historyCapacity});
 await editor(successor).focus();
 for(let index=0;index<historyCapacity;index++)await successor.keyboard.press(`${shortcut}+z`);
 await expect(body(successor)).toHaveText(text.slice(0,-historyCapacity));
 await expect(successor.getByRole("button",{name:"Undo",exact:true})).toBeDisabled();
 await successor.keyboard.press(`${shortcut}+z`);
 await expect(body(successor)).toHaveText(text.slice(0,-historyCapacity));
 expect(await flush(successor)).toBe("committed");
 const redo=await autosaveState(successor);
 expect(redo).toMatchObject({stored:redo.checkpoint,undoDepth:0,redoDepth:historyCapacity});
 await successor.reload();
 await expect(ready(successor)).toHaveText("Ready");
 expect((await autosaveState(successor)).checkpoint).toBe(redo.checkpoint);
 await editor(successor).focus();
 for(let index=0;index<historyCapacity;index++)await successor.keyboard.press(`${shortcut}+Shift+z`);
 await expect(body(successor)).toHaveText(text);
 expect(await flush(successor)).toBe("committed");
 const replayed=await autosaveState(successor);
 expect(replayed).toMatchObject({documentJson:last.documentJson,stored:replayed.checkpoint,undoDepth:historyCapacity,redoDepth:0});
 await successor.reload();
 await expect(ready(successor)).toHaveText("Ready");
 expect((await autosaveState(successor)).checkpoint).toBe(replayed.checkpoint);
 expect(errors).toEqual([]);
});

function autosaveState(page){
 return page.evaluate(async()=>{
  const sdk=window.autosaveSdk;
  const {documentJson,undoDepth,redoDepth,historyCapacity}=sdk.editor.view();
  return {documentJson,undoDepth,redoDepth,historyCapacity,checkpoint:sdk.editor.checkpointJson(),stored:await sdk.load(),aborts:sdk.abortCount()};
 });
}

async function expectWriterBlocked(page){
 await expect(page.locator("#ready")).toHaveText("Another tab is writing");
 await expect(page.getByRole("textbox",{name:"Rich text editor"})).toHaveCount(0);
}
