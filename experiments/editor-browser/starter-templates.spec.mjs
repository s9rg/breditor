import {test,expect} from "@playwright/test";
import {readFileSync} from "node:fs";

const policy=JSON.parse(readFileSync(new URL("../../crates/breditor-core/tests/fixtures/standard-inline-value-policy-v1.json",import.meta.url),"utf8")).policies.narrow;
const state=page=>page.evaluate(()=>window.starters.state());
for(const mode of ["local","shared"]){
 const prefix=mode==="local"?"rich":"shared";
 const control=page=>page.locator(`#editor [data-${prefix}-control="insert-template"]`);
 const field=page=>control(page).locator(`[data-${prefix}-field="insert-template-template"]`);
 const apply=page=>control(page).locator(`[data-${prefix}-action="insert-template"]`);
 const open=async(page,documentMode=false)=>{
  await page.addInitScript(value=>{window.starterTemplateValuePolicy=value;},policy);
  await page.goto(`/starter-templates.html?mode=${mode}${documentMode?"&document":""}`);
  await expect(page.locator("#ready")).toHaveText("Ready");
 };

 test(`installed ${mode} starter is independent of the catalog and uses one exact Undo step`,async({page})=>{
  await open(page);
  await page.evaluate(()=>{const t=window.starters;t.select(t.range("lead",6));t.templates[0].clipboardJson="changed after mount";});
  const before=await state(page);
  await control(page).locator("summary").click();
  await expect(field(page).locator('option[value="project"]')).toHaveText("Project outline");
  await field(page).selectOption("project");
  await apply(page).click();
  await page.evaluate(()=>window.starters.sync());
  await expect(page.locator("#editor").getByRole("heading",{name:"Project outline"})).toBeVisible();
  await expect(page.locator("#editor strong").filter({hasText:"Scope and milestones"})).toHaveCount(1);
  if(mode==="shared"){
   await expect(page.locator("#peer").getByRole("heading",{name:"Project outline"})).toBeVisible();
   await expect(page.locator(`#peer [data-${prefix}-control="insert-template"]`)).toHaveCount(0);
  }
  const inserted=await state(page);
  expect(inserted.undoDepth).toBe(before.undoDepth+1);
  const {root}=JSON.parse(inserted.documentJson);
  const blockIds=root.children.map(node=>node.properties["breditor/block-id"]);
  expect(new Set(blockIds).size).toBe(blockIds.length);
  const heading=root.children.find(node=>node.children[0]?.text==="Project outline");
  const body=root.children.find(node=>node.children[0]?.text==="Scope and milestones");
  expect(heading.properties["breditor/block-id"]).not.toBe("starter-heading");
  expect(body.properties["breditor/block-id"]).not.toBe("starter-body");
  expect(body.children[0].formats).toEqual([{type:"breditor/strong",properties:{}}]);
  expect(await page.evaluate(()=>window.starters.notices)).toEqual([
   {code:"unsupported-style",count:1,effect:"loss",kind:"background-color",value:0xffff00,admitted:null},
  ]);
  expect(inserted.documentJson).not.toContain("breditor-clipboard");
  await page.evaluate(async()=>{const t=window.starters;t.history("undo");await t.sync();});
  expect((await state(page)).documentJson).toBe(before.documentJson);
  await page.evaluate(async()=>{const t=window.starters;t.history("redo");await t.sync();});
  expect(await state(page)).toEqual(inserted);
  expect(await page.evaluate(()=>window.starters.reopen())).toBe(true);
  await expect(control(page)).toHaveCount(0);
  await expect(page.locator("#editor").getByRole("heading",{name:"Project outline"})).toBeVisible();
  await page.evaluate(async()=>{const t=window.starters;t.history("undo");await t.sync();t.history("redo");await t.sync();});
  expect(await state(page)).toEqual(inserted);
  expect(await page.evaluate(()=>window.starters.errors)).toEqual([]);
 });

 test(`installed ${mode} refuses stale, read-only, and non-flow starter use`,async({page})=>{
  await open(page,true);
  expect(await page.evaluate(()=>window.starters.refusesInline())).toBe(true);
  await page.evaluate(()=>window.starters.editor().selectDocument());
  await expect(control(page).locator("summary")).toHaveAttribute("aria-disabled","true");
  await page.evaluate(()=>{const t=window.starters,cell={table:"t",row:"r",column:"c"};t.select({kind:"grid",anchor:cell,focus:cell});});
  await expect(control(page).locator("summary")).toHaveAttribute("aria-disabled","true");
  await page.evaluate(()=>{const t=window.starters;t.select(t.range("lead",6));});
  await control(page).locator("summary").click();
  await field(page).selectOption("review");
  await page.evaluate(()=>window.starters.advance());
  const newer=await state(page);
  await expect(control(page)).toHaveAttribute("data-stale","");
  await apply(page).click();
  expect(await state(page)).toEqual(newer);
  expect(await page.evaluate(()=>window.starters.errors)).toEqual([expect.stringContaining("stale")]);
  await field(page).press("Escape");
  const locked=await page.evaluate(()=>{const e=window.starters.editor();e.setReadOnly(true);return e.checkpointJson();});
  await expect(control(page).locator("summary")).toHaveAttribute("aria-disabled","true");
  await apply(page).evaluate(button=>button.dispatchEvent(new MouseEvent("click",{bubbles:true})));
  expect(await page.evaluate(()=>window.starters.editor().checkpointJson())).toBe(locked);
 });
}
