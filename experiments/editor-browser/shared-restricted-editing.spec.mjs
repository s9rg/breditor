import {test,expect} from "@playwright/test";

for(const family of ["original","document","search","document-search"]){
 test(`shared ${family} restricted policy protects content and reapplies on reopen`,async({page})=>{
  await page.goto("/shared-restricted-editing.html");
  await page.waitForFunction(()=>!!globalThis.sharedRestrictedFixture);
  const read=()=>page.evaluate(()=>sharedRestrictedFixture.view());
  const select=(id,offset)=>page.evaluate(([id,offset])=>sharedRestrictedFixture.select(id,offset),[id,offset]);
  const checkpoint=()=>page.evaluate(()=>sharedRestrictedFixture.checkpoint());
  const close=()=>page.evaluate(()=>sharedRestrictedFixture.close());
  await page.evaluate(family=>sharedRestrictedFixture.start(family,["field"]),family);
  try{
   const surface=page.locator("[data-rich-restricted]");
   const bold=page.getByRole("button",{name:"Bold",exact:true});
   await expect(surface.locator('[data-rich-block="field"]')).toHaveAttribute("data-rich-editable-region","");
   await expect(surface.locator('[data-rich-block="locked"][data-rich-editable-region]')).toHaveCount(0);
   await select("locked",5);
   await expect(bold).toBeDisabled();
   await expect(page.getByRole("button",{name:"Safe observer",exact:true})).toBeEnabled();
   const protectedBefore=await checkpoint();
   await page.keyboard.type("Z");
   expect(await checkpoint()).toBe(protectedBefore);
   expect(await page.evaluate(()=>sharedRestrictedFixture.errors())).toEqual(["shared change touches content outside the editable regions"]);

   await select("field",8);
   await expect(bold).toBeEnabled();
   await page.keyboard.type("!");
   const edited=await read();
   expect(edited.undoDepth).toBe(1);
   expect(edited.documentJson).toContain('"text":"Writable!"');
   const mod=process.platform==="darwin"?"Meta":"Control";
   await page.keyboard.press(`${mod}+z`);
   const undone=await read();
   expect(undone.redoDepth).toBe(1);
   expect(undone.documentJson).toContain('"text":"Writable"');

   await close();
   await page.evaluate(family=>sharedRestrictedFixture.resume(family,["field"]),family);
   const recovered=await read();
   expect(recovered).toMatchObject({documentJson:undone.documentJson,selection:undone.selection,redoDepth:1,
    restricted:{editable:["field"],selectionEditable:true}});
   await select("field",8);
   await page.keyboard.press(`${mod}+Shift+z`);
   expect(await read()).toMatchObject({documentJson:edited.documentJson,undoDepth:1,redoDepth:0});
   await page.keyboard.press(`${mod}+z`);
   expect(await read()).toMatchObject({documentJson:undone.documentJson,redoDepth:1});
   expect(await page.evaluate(()=>{
    try{sharedRestrictedFixture.change(["locked"],"0");}catch(error){return error.code;}
   })).toBe("stale_observation");
   expect((await read()).restricted.editable).toEqual(["field"]);
   expect(await page.evaluate(()=>sharedRestrictedFixture.change(null))).toBe(true);
   await expect(surface).toHaveCount(0);
   await expect(page.locator("[data-rich-editable-region]")).toHaveCount(0);
   await close();
   await page.evaluate(family=>sharedRestrictedFixture.resume(family),family);
   expect(await read()).toMatchObject({documentJson:undone.documentJson,redoDepth:1});
   expect((await read()).restricted).toBeUndefined();
  }finally{await close();}
 });
}
