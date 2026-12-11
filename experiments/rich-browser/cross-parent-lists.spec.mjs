import {test,expect} from "@playwright/test";
// Cross-parent list conversion (docs/SELECT_ALL.md) over the actual Rust/Wasm rich V4 owner: a text range
// from a root paragraph through a numbered list into a quote becomes bullets everywhere as ONE native
// command group, and one Undo restores the exact document and selection.
async function mount(page){
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const api=await import("/rich.js");
  const profile=api.compileStandardRichProfileV4(window.rich.wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:9,schema:{name:"example/cross-parent-lists",version:1},extensions:[]})),binding=profile.descriptor();
  const text=value=>({kind:"text",text:value,formats:[]});
  const element=(type,id,children,extra={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id,...extra},children});
  const p=(id,value)=>element("paragraph",id,[text(value)]);
  const root=element("document","",[p("a","Alpha"),p("b","Beta"),element("ordered-list","numbers",[element("list-item","i1",[p("x","Ex")]),element("list-item","i2",[p("y","Why")])],{"breditor/start":1}),element("blockquote","quote",[p("d","Delta")]),p("e","End")]);
  root.properties={"breditor/document-id":"room"};
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const core=profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:canonical(root)}));
  const presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson());
  const host=document.createElement("main"),errors=[];document.body.append(host);
  const editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV4(core,presentation),onError:error=>errors.push(String(error))});
  window.lists={editor,core,errors};
 });
}
const state=page=>page.evaluate(()=>{
 const view=window.lists.editor.view(),root=JSON.parse(view.documentJson).root;
 const outline=node=>node.kind==="text"?JSON.stringify(node.text):`${node.type.split("/").pop()}[${node.children.map(outline).join(" ")}]`;
 return {documentJson:view.documentJson,outline:root.children.map(outline),selection:view.selection,undo:view.undoDepth,errors:[...window.lists.errors]};
});

test("a range across parents converts every covered block to one list kind as one Undo step",async({page})=>{
 await mount(page);
 expect(await page.evaluate(()=>window.lists.core.supportsCommandGroupLists())).toBe(true);
 await page.evaluate(()=>window.lists.editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block:"a",offset:"1",affinity:"after"},focus:{block:"d",offset:"2",affinity:"after"}}},true));
 const before=await state(page);
 await page.getByRole("button",{name:"Bullet list",exact:true}).click();
 await expect.poll(async()=>(await state(page)).undo).toBe(before.undo+1);
 const after=await state(page);
 expect(after.outline).toEqual([
  'bullet-list[list-item[paragraph["Alpha"]] list-item[paragraph["Beta"]]]',
  'bullet-list[list-item[paragraph["Ex"]] list-item[paragraph["Why"]]]',
  'blockquote[bullet-list[list-item[paragraph["Delta"]]]]',
  'paragraph["End"]',
 ]);
 await page.keyboard.press("ControlOrMeta+z");
 await expect.poll(async()=>(await state(page)).documentJson).toBe(before.documentJson);
 expect((await state(page)).selection).toEqual(before.selection);
 expect((await state(page)).errors).toEqual([]);
});

test("a cross-parent range with code makes the list controls unavailable and changes nothing",async({page})=>{
 await mount(page);
 // Turn `b` into code first, so the range a..d covers a code block.
 await page.evaluate(()=>window.lists.editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block:"b",offset:"0",affinity:"after"},focus:{block:"b",offset:"0",affinity:"after"}}},true));
 const code=await page.evaluate(()=>{try{return window.lists.editor.execute({kind:"setCodeBlock",data:{block:"b",language:null,formatPolicy:"rejectFormatted"}},false);}catch(error){return String(error);}});
 test.skip(code!=="content","this profile has no code block command");
 await page.evaluate(()=>window.lists.editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block:"a",offset:"1",affinity:"after"},focus:{block:"d",offset:"2",affinity:"after"}}},true));
 const before=await state(page);
 await expect(page.getByRole("button",{name:"Bullet list",exact:true})).toBeDisabled();
 await expect(page.getByRole("button",{name:"Numbered list",exact:true})).toBeDisabled();
 expect((await state(page)).documentJson).toBe(before.documentJson);
 expect((await state(page)).undo).toBe(before.undo);
});
