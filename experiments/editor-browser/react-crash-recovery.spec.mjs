import {expect,test} from "@playwright/test";

async function openReactEditor(page,mode){
 await page.goto(`/react.html?recovery=${mode}`);
 await expect(page.locator("#ready")).toHaveText("Ready");
 await page.evaluate(()=>{
  const {ref,range}=window.reactSdk;
  const editor=ref.current.getEditor();
  editor.execute({kind:"setSelection",selection:range("body",0)});
  editor.focus();
 });
}

for(const mode of ["local","document"]){
 test(`installed React ${mode} editor restarts in place and retains its checkpoint on terminal failure`,async({page})=>{
  await openReactEditor(page,mode);
  const body=page.locator('[data-rich-text="body"]');
  const host=page.locator("[data-breditor-phase]");
  await page.keyboard.press("K");
  await expect(body).toHaveText("K");
  const kept=await page.evaluate(()=>{
   const sdk=window.reactSdk;
   sdk.owner=sdk.ref.current.getEditor();
   sdk.surface=sdk.owner.surface;
   return sdk.ref.current.checkpointJson();
  });
  await page.keyboard.press("D");
  await expect(body).toHaveText("KD");
  await page.evaluate(()=>window.reactSdk.armTrap());
  await page.keyboard.press("X");
  await expect.poll(()=>page.evaluate(()=>window.reactSdk.recoveryEvents.map(event=>event.kind))).toEqual(["crash","restarted"]);
  await expect(host).toHaveAttribute("data-breditor-phase","ready");
  await expect(host).toHaveAttribute("aria-busy","false");
  await expect(body).toHaveText("K");
  await expect(page.getByRole("textbox",{name:"Installed React editor"})).toBeFocused();
  expect(await page.evaluate(()=>{
   const {ref,owner,surface,ready}=window.reactSdk;
   return {same:ref.current.getEditor()===owner,oldSurfaceRemoved:!surface.isConnected,ready,checkpoint:ref.current.checkpointJson()};
  })).toEqual({same:true,oldSurfaceRemoved:true,ready:1,checkpoint:kept});
  await page.evaluate(()=>window.reactSdk.ref.current.execute({kind:"undo"}));
  await expect(body).toHaveText("");
  await page.evaluate(()=>window.reactSdk.ref.current.execute({kind:"redo"}));
  await expect(body).toHaveText("K");

  await page.evaluate(()=>{window.reactSdk.ref.current.focus();window.reactSdk.armTrap();});
  await page.keyboard.press("X");
  await expect(host).toHaveAttribute("data-breditor-phase","recovery-failed");
  await expect(page.getByRole("alert")).toHaveText(/stopped after a crash/);
  expect(await page.evaluate(()=>{
   const {owner,recoveryEvents}=window.reactSdk;
   return {phase:owner.recovery().phase,kept:owner.keptCheckpointJson(),failure:recoveryEvents.at(-1).diagnostic.failure};
  })).toEqual({phase:"failed",kept,failure:"budget"});
 });

 test(`installed React ${mode} editor applies read-only changes made during recovery to its replacement`,async({page})=>{
  await openReactEditor(page,mode);
  await page.evaluate(()=>{
   window.reactSdk.freezeOnCrash=true;
   window.reactSdk.armTrap();
  });
  await page.keyboard.press("X");
  await expect.poll(()=>page.evaluate(()=>window.reactSdk.recoveryEvents.at(-1)?.kind)).toBe("restarted");
  expect(await page.evaluate(()=>window.reactSdk.recoveryEvents.at(-1).readOnly)).toBe(true);
  await expect(page.getByRole("textbox",{name:"Installed React editor"})).toHaveAttribute("contenteditable","false");
  await page.getByRole("button",{name:"Enable editing"}).click();
  await expect(page.getByRole("textbox",{name:"Installed React editor"})).toHaveAttribute("contenteditable","true");
  expect(await page.evaluate(()=>window.reactSdk.errors)).toHaveLength(1);
 });
}
