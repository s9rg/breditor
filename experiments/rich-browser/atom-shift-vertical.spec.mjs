import {test,expect} from "@playwright/test";
// Shift+Up/Down across atoms in a general-range editor (docs/RICH_FLOW_NAVIGATION.md, "Arrow keys and atoms"): from a
// text block next to a horizontal rule or page break, the extended range reaches the text block beyond the atoms, so
// they are inside it, whatever the engine's native extension does with the non-editable atoms. Real keys, real Wasm owner.
test.beforeEach(async({page})=>{
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const api=await import("/rich.js");
  const text=value=>value?[{kind:"text",text:value,formats:[]}]:[];
  const node=(type,id,children=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id},children});
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[
   node("paragraph","a",text("Before the atoms")),node("horizontal-rule","x"),node("page-break","pb"),
   node("paragraph","b",text("After the atoms")),node("paragraph","c",text("Last line"))]};
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const profile=api.compileStandardRichProfileV4(window.rich.wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:9,schema:{name:"example/shift-vertical",version:4},extensions:[]}));
  const presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson()),binding=profile.descriptor();
  const host=document.createElement("main");host.style.cssText="max-width:640px;margin:40px";document.body.append(host);window.errors=[];
  const core=profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:canonical(root)}));
  const editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV4(core,presentation),rangeEditing:"general-v1",onError:error=>window.errors.push(String(error))});
  const point=(block,offset)=>({block,offset:String(offset),affinity:"after"});
  window.shift={core,
   node(block){editor.execute({kind:"setSelection",selection:{kind:"node",block}},true);editor.focus();},
   caret(block,offset){editor.execute({kind:"setSelection",selection:{kind:"text",anchor:point(block,offset),focus:point(block,offset)}},true);editor.focus();},
   selection:()=>core.view().selection,document:()=>core.view().documentJson};
 });
});
const settle=page=>page.waitForTimeout(150);
const ends=s=>({anchor:s.kind==="text"?s.anchor.block:s.kind,focus:s.kind==="text"?s.focus.block:s.kind});

test("Shift+Down from text above a rule and page break extends the range to the text beyond them",async({page})=>{
 const before=await page.evaluate(()=>window.shift.document());
 await page.evaluate(()=>window.shift.caret("a",3));
 await page.keyboard.press("Shift+ArrowDown");await settle(page);
 const down=await page.evaluate(()=>window.shift.selection());
 expect(ends(down)).toEqual({anchor:"a",focus:"b"});
 expect(down.anchor.offset).toBe("3");
 // A second Shift+Down is ordinary text-to-text extension.
 await page.keyboard.press("Shift+ArrowDown");await settle(page);
 expect(ends(await page.evaluate(()=>window.shift.selection()))).toEqual({anchor:"a",focus:"c"});
 expect(await page.evaluate(()=>window.shift.document())).toBe(before);
 expect(await page.evaluate(()=>window.errors)).toEqual([]);
});
test("Shift+Up from text below a page break and rule extends the range to the text before them",async({page})=>{
 const before=await page.evaluate(()=>window.shift.document());
 await page.evaluate(()=>window.shift.caret("b",4));
 await page.keyboard.press("Shift+ArrowUp");await settle(page);
 const up=await page.evaluate(()=>window.shift.selection());
 expect(ends(up)).toEqual({anchor:"b",focus:"a"});
 expect(up.anchor.offset).toBe("4");
 // The extended range is a real range over the atoms: Shift+Down shrinks it back into b.
 await page.keyboard.press("Shift+ArrowDown");await settle(page);
 expect(ends(await page.evaluate(()=>window.shift.selection()))).toEqual({anchor:"b",focus:"b"});
 expect(await page.evaluate(()=>window.shift.document())).toBe(before);
 expect(await page.evaluate(()=>window.errors)).toEqual([]);
});
test("Shift+arrows on a selected atom become a range holding the atoms; plain arrows collapse it to an edge",async({page})=>{
 const before=await page.evaluate(()=>window.shift.document());
 const selectNode=block=>page.evaluate(block=>{window.shift.node(block);},block);
 const seen=page=>page.evaluate(()=>{const s=window.shift.selection();return s.kind==="text"?`${s.anchor.block}:${s.anchor.offset}-${s.focus.block}:${s.focus.offset}`:`${s.kind}:${s.block??""}`;});
 for(const [key,expected] of [["Shift+ArrowRight","a:16-b:0"],["Shift+ArrowDown","a:16-b:0"],["Shift+ArrowLeft","b:0-a:16"],["Shift+ArrowUp","b:0-a:16"]]){
  await selectNode("x");await page.keyboard.press(key);await settle(page);
  expect(await seen(page),key).toBe(expected);
 }
 // Plain Left/Right collapse a range that spans the atoms to its start/end text, never onto an atom or into it.
 await selectNode("pb");await page.keyboard.press("Shift+ArrowRight");await settle(page);
 await page.keyboard.press("ArrowLeft");await settle(page);
 expect(await seen(page)).toBe("a:16-a:16");
 await selectNode("pb");await page.keyboard.press("Shift+ArrowRight");await settle(page);
 await page.keyboard.press("ArrowRight");await settle(page);
 expect(await seen(page)).toBe("b:0-b:0");
 expect(await page.evaluate(()=>window.shift.document())).toBe(before);
 expect(await page.evaluate(()=>window.errors)).toEqual([]);
});
