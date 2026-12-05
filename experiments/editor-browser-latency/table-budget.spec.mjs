import {expect,test} from "@playwright/test";
import {verifyExactTableBudget} from "./table-budget.mjs";

test("admit an exact-budget table and refuse one additional property",async({page})=>{
 await page.goto("/");
 await expect(page.locator("#ready")).toHaveText("Ready");
 const seed=await page.evaluate(()=>{
  const {sdk}=window,documentJson=sdk.editor.view().documentJson;
  sdk.dispose();
  return documentJson;
 });
 await verifyExactTableBudget(page,seed);
});
