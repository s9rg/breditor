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
   expect(await page.evaluate(()=>sharedRestrictedFixture.errors())).toEqual(["SharedEditorError: shared change touches content outside the editable regions"]);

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

for(const family of ["original","document"]){
 test(`shared ${family} restricted Tab follows regions and leaves at either boundary`,async({page})=>{
  await page.goto("/shared-restricted-editing.html");
  await page.waitForFunction(()=>!!globalThis.sharedRestrictedFixture);
  await page.evaluate(family=>sharedRestrictedFixture.start(family,["second","missing","field"],true),family);
  try{
   const read=()=>page.evaluate(()=>sharedRestrictedFixture.view());
   const select=(block,offset)=>page.evaluate(([block,offset])=>sharedRestrictedFixture.select(block,offset),[block,offset]);
   const checkpoint=()=>page.evaluate(()=>sharedRestrictedFixture.checkpoint());
   const surface=page.locator("[data-rich-restricted]");
   const beforeEditor=page.getByRole("textbox",{name:"Before editor"});
   const afterEditor=page.getByRole("textbox",{name:"After editor"});
   const mod=process.platform==="darwin"?"Meta":"Control";
   await select("field",8);
   await page.keyboard.type("!");
   await page.keyboard.press(`${mod}+z`);
   await expect.poll(async()=>(await read()).redoDepth).toBe(1);
   const {documentJson,undoDepth,redoDepth}=await read();
   const frame=await page.evaluate(()=>sharedRestrictedFixture.frame());

   async function expectRegion(block,value){
    await expect(surface).toBeFocused();
    expect((await read()).selection).toMatchObject({kind:"text",anchor:{block,offset:"0"},focus:{block,offset:String(value.length)}});
    expect(await page.evaluate(()=>window.getSelection().toString())).toBe(value);
   }
   await select("locked",2);
   await page.keyboard.press("Tab");
   await expectRegion("field","Writable");
   await page.keyboard.press("Tab");
   await expectRegion("second","Another");
   const finalRegion=await checkpoint();
   await page.keyboard.press("Tab");
   await expect(afterEditor).toBeFocused();
   expect(await checkpoint()).toBe(finalRegion);

   await select("second",1);
   await page.keyboard.press("Shift+Tab");
   await expectRegion("field","Writable");
   const firstRegion=await checkpoint();
   await page.keyboard.press("Shift+Tab");
   await expect(beforeEditor).toBeFocused();
   expect(await checkpoint()).toBe(firstRegion);

   await page.evaluate(()=>sharedRestrictedFixture.setReadOnly(true));
   await select("field",2);
   await expect(surface).toBeFocused();
   const readOnly=await checkpoint();
   await page.keyboard.press("Tab");
   await expect(afterEditor).toBeFocused();
   expect(await checkpoint()).toBe(readOnly);
   expect(await read()).toMatchObject({documentJson,undoDepth,redoDepth,readOnly:true});
   expect(await page.evaluate(()=>sharedRestrictedFixture.frame())).toBe(frame);
   expect(await page.evaluate(()=>sharedRestrictedFixture.errors())).toEqual([]);
  }finally{await page.evaluate(()=>sharedRestrictedFixture.close());}
 });
}

for(const family of ["original","document"]){
 test(`shared ${family} restricted Tab reveals distant regions in the editing scroll container`,async({page})=>{
  await page.setViewportSize({width:580,height:320});
  await page.goto("/shared-restricted-editing.html");
  await page.waitForFunction(()=>!!globalThis.sharedRestrictedFixture);
  const embedded=family==="document";
  await page.evaluate(async({family,embedded})=>{
   await sharedRestrictedFixture.start(family,["field","second"],true);
   if(embedded)Object.assign(document.querySelector("#host").style,{maxHeight:"180px",overflow:"auto"});
   document.querySelector('[data-rich-text="second"]').style.marginTop="1000px";
   sharedRestrictedFixture.select("field",2);
  },{family,embedded});
  try{
   const position=block=>page.evaluate(({block,embedded})=>{
    const host=document.querySelector("#host"),element=[...host.querySelectorAll("[data-rich-text]")].find(node=>node.dataset.richText===block);
    const rect=element.getBoundingClientRect(),scrollport=host.getBoundingClientRect();
    const top=embedded?scrollport.top+host.clientTop:0,bottom=embedded?top+host.clientHeight:innerHeight;
    return {visible:rect.top>=top-1&&rect.bottom<=bottom+1,pageY:scrollY,hostY:host.scrollTop};
   },{block,embedded});
   expect((await position("field")).visible).toBe(true);
   expect((await position("second")).visible).toBe(false);
   const before=await position("field");
   await page.keyboard.press("Tab");
   await expect.poll(()=>position("second"),{timeout:2500}).toMatchObject({visible:true});
   const forward=await position("second");
   if(embedded){
    expect(forward.hostY).toBeGreaterThan(before.hostY);
    expect(forward.pageY).toBe(before.pageY);
   }else expect(forward.pageY).toBeGreaterThan(before.pageY);
   await expect(page.locator("[data-rich-restricted]")).toBeFocused();
   expect(await page.evaluate(()=>window.getSelection().toString())).toBe("Another");

   await page.keyboard.press("Shift+Tab");
   await expect.poll(()=>position("field"),{timeout:2500}).toMatchObject({visible:true});
   await expect(page.locator("[data-rich-restricted]")).toBeFocused();
   expect(await page.evaluate(()=>window.getSelection().toString())).toBe("Writable");
  }finally{await page.evaluate(()=>sharedRestrictedFixture.close());}
 });
}
