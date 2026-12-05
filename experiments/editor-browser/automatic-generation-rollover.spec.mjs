import {expect,test} from "@playwright/test";

test("installed automatic generation rollover preserves exact IndexedDB reopens and an offline edit",async({page})=>{
 await page.goto("/automatic-generation-rollover.html");
 const result=page.locator("#result");
 await expect(result).toHaveText(/^\{"passed":(?:true|false)[,}]/,{timeout:30_000});
 const report=JSON.parse(await result.textContent());
 expect(report,report.reason).toEqual({passed:true,sealed:[2,2],exactReopens:2,offlineUndoRedo:true});
});
