import {test,expect} from "@playwright/test";
import {reloadInstalledEditor} from "./reload-installed-editor.mjs";
import {retainRichStartupFailures} from "./rich-startup-diagnostics.mjs";

retainRichStartupFailures(test);
const ready=async(page,mode)=>{await page.goto(`/layout-visual.html?mode=${mode}&structural&history=typing`);await expect(page.locator("#ready")).toHaveText("Ready");};
const doc=page=>page.evaluate(()=>window.layoutVisual.a.view().documentJson);
const select=(page,block,offset=0)=>page.evaluate(({block,offset})=>{const t=window.layoutVisual;t.select(t.range(block,offset));},{block,offset});
const history=(page,redo=false)=>page.evaluate(redo=>window.layoutVisual.history(redo),redo);
for(const mode of ["local","shared"]){
 test(`${mode} V3 task nesting, splitting and typing preserve layout and exact native history`,async({page})=>{
  await ready(page,mode);await select(page,"task-b-head",2);await page.evaluate(()=>window.layoutVisual.change({alignment:"end",direction:"rtl",indent:2,lineHeightPercent:150}));const before=await doc(page);
  await page.keyboard.press("Tab");await expect(page.locator('#a [data-rich-block="nested-tasks"] > [data-rich-task]')).toHaveCount(2);await page.keyboard.press("Shift+Tab");expect(await doc(page)).toBe(before);
  await page.keyboard.press("Enter");const newId=await page.evaluate(()=>window.layoutVisual.a.view().selection.focus.block);expect(newId).not.toBe("task-b-head");expect(await page.evaluate(id=>window.layoutVisual.node(id).properties,newId)).toMatchObject({"breditor/block-align":3,"breditor/block-direction":2,"breditor/block-indent":2,"breditor/line-height-percent":150});await page.keyboard.type("Typed");await expect(page.locator(`#a [data-rich-text="${newId}"]`)).toContainText("Typed");
  await page.evaluate(()=>window.layoutVisual.a.closeTypingGroup());
  const saved=await page.evaluate(()=>window.layoutVisual.save()),after=await doc(page);
  await reloadInstalledEditor(page,mode);
  expect(await page.evaluate(()=>window.layoutVisual.a.checkpointJson())).toBe(saved);await history(page);expect(await doc(page)).not.toBe(after);await history(page,true);expect(await doc(page)).toBe(after);expect(await page.evaluate(()=>window.layoutVisual.errors)).toEqual([]);
 });
 test(`${mode} V3 code retains Enter and explicit code exit starts a fresh inherited paragraph`,async({page})=>{
  await ready(page,mode);await select(page,"code",2);await page.evaluate(()=>window.layoutVisual.change({alignment:"right",direction:"rtl",indent:1,lineHeightPercent:200}));const count=await page.locator("#a [data-rich-text]").count();await page.keyboard.press("Enter");await expect(page.locator("#a [data-rich-text]")).toHaveCount(count);expect(await page.evaluate(()=>window.layoutVisual.node("code").properties["breditor/block-indent"])).toBe(1);
  const prefix=mode==="shared"?"shared":"rich";await page.locator(`#a [data-${prefix}-action="exit-code"]`).click();const id=await page.evaluate(()=>window.layoutVisual.a.view().selection.focus.block);expect(id).not.toBe("code");expect(await page.evaluate(id=>{const p=window.layoutVisual.node(id).properties;return ["block-align","block-direction","block-indent","line-height-percent"].map(key=>p[`breditor/${key}`]??null);},id)).toEqual([null,null,null,null]);expect(await page.evaluate(()=>window.layoutVisual.errors)).toEqual([]);
 });
 test(`${mode} V3 pasted raster bytes and caption layout survive assets, reload and exact selective history`,async({page})=>{
  await ready(page,mode);await select(page,"task-a-head",2);await page.evaluate(async()=>{const t=window.layoutVisual,canvas=document.createElement("canvas");canvas.width=1;canvas.height=1;canvas.getContext("2d").fillRect(0,0,1,1);const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png")),event=new ClipboardEvent("paste",{clipboardData:new DataTransfer(),bubbles:true,cancelable:true});event.clipboardData.items.add(new File([blob],"pixel.png",{type:"image/png"}));t.a.surface.dispatchEvent(event);});
  const image=page.locator('#a [data-rich-task="task-a"] figure img');await expect(image).toHaveCount(1);await expect.poll(()=>image.evaluate(element=>element.naturalWidth)).toBe(1);
  // Images start captionless; the stock caption action must still be available on V3.
  const prefix=mode==="shared"?"shared":"rich";await page.locator('#a [data-rich-task="task-a"] figure [data-select-node]').click();
  if(mode==="shared")await page.locator('#a [data-shared-action="add-caption"]').click();else{await page.locator('#a [data-rich-field="caption"]').fill("Seed ");await page.locator('#a [data-rich-action="caption"]').click();}
  const caption=page.locator('#a [data-rich-task="task-a"] figcaption [data-rich-text]');await expect(caption).toHaveCount(1);const id=await caption.getAttribute("data-rich-text"),initialCaption=mode==="shared"?"":"Seed ";await select(page,id,initialCaption.length);await page.evaluate(()=>window.layoutVisual.change({alignment:"center",direction:"rtl",lineHeightPercent:150}));
  // Real input can cross the native idle boundary on a slow engine. Preserve its actual units.
  const depth=await page.evaluate(()=>window.layoutVisual.a.view().undoDepth);await page.keyboard.type("Caption");await expect(caption).toHaveText(initialCaption+"Caption");const units=await page.evaluate(()=>window.layoutVisual.a.view().undoDepth)-depth;expect(units).toBeGreaterThan(0);expect(units).toBeLessThanOrEqual(7);await page.evaluate(async()=>{const t=window.layoutVisual;t.a.closeTypingGroup();if(t.shared)await t.sync();});
  const after=await doc(page),checkpoint=await page.evaluate(()=>window.layoutVisual.save());
  await reloadInstalledEditor(page,mode);
  expect(await page.evaluate(()=>window.layoutVisual.a.checkpointJson())).toBe(checkpoint);await expect.poll(()=>image.evaluate(element=>element.naturalWidth)).toBe(1);await expect(caption).toHaveCSS("text-align","center");await expect(caption).toHaveAttribute("dir","rtl");for(let i=0;i<units;i++)await history(page);await expect(caption).toHaveText(initialCaption);for(let i=0;i<units;i++)await history(page,true);expect(await doc(page)).toBe(after);expect(await page.evaluate(async()=>{const items=await window.layoutVisual.assets.list();return items.some(item=>item.mime==="image/png"&&item.bytes>0&&item.width===1&&item.height===1);})).toBe(true);expect(await page.evaluate(()=>window.layoutVisual.errors)).toEqual([]);
 });
}
