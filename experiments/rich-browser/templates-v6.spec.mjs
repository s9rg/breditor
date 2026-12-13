import {test,expect} from "@playwright/test";

const control=(page,id)=>page.locator(`[data-rich-control="${id}"]`);
const field=(page,id)=>page.locator(`[data-rich-field="${id}"]`);
const action=(page,id)=>page.locator(`[data-rich-action="${id}"]`);
const select=async(page,block,start=0,end=start)=>page.evaluate(({block,start,end})=>{
 const point=offset=>({block,offset:String(offset),affinity:"after"});
 window.template.editor.execute({kind:"setSelection",selection:{kind:"text",anchor:point(start),focus:point(end)}});
},{block,start,end});

test.beforeEach(async({page})=>{
 await page.goto("/");
 await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const api=await import("/rich.js");
  const bootstrap=(formatVersion,version)=>JSON.stringify({format:"breditor/profile-bootstrap",formatVersion,schema:{name:"example/templates",version},extensions:[]});
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,bootstrap(11,6));
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const paragraph=(id,text)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:[{kind:"text",text,formats:[]}]});
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[paragraph("lead","Lead "),paragraph("tail","Tail")]};
  const open=owner=>{const {schema,schemaFingerprint}=owner.descriptor();return owner.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root:canonical(root)}));};
  const core=open(profile);
  const presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,2);
  const host=document.createElement("main"),errors=[];
  document.body.prepend(host);
  const editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV6(core,presentation),onError:error=>errors.push(String(error))});
  window.template={api,bootstrap,open,core,editor,errors};
 });
});

test("merge-field authoring preserves an explicit blank fallback and edits one whole unit",async({page})=>{
 await select(page,"lead",5);
 await control(page,"merge-field").locator("summary").click();
 await field(page,"merge-field-name").fill("customer");
 await field(page,"merge-field-label").fill("Customer");
 await field(page,"merge-field-fallback").selectOption("default");
 await action(page,"merge-field").click();

 const chip=page.locator('[data-rich-merge-field="customer"]');
 await expect(chip).toHaveText("Customer");
 await expect(chip).toHaveAttribute("contenteditable","false");
 const stored=await page.evaluate(()=>{
  const {api,core}=window.template;
  const document=JSON.parse(core.documentJson());
  const merge=api.mergeRichTemplate(document.root,{});
  return {depth:core.view().undoDepth,plain:merge.root.children[0].children.map(run=>run.text).join(""),original:JSON.parse(core.documentJson()).root};
 });
 expect(stored.depth).toBe(1);
 expect(stored.plain).toBe("Lead ");
 expect(stored.original.children[0].children[1].formats[0].properties["breditor/field-default"]).toBe("");

 await select(page,"lead",5);
 await page.evaluate(()=>window.template.editor.focus());
 await page.keyboard.press("Shift+ArrowRight");
 await expect.poll(()=>page.evaluate(()=>{
  const selection=window.template.core.view().selection;
  return [selection.anchor.offset,selection.focus.offset].sort((left,right)=>Number(left)-Number(right));
 })).toEqual(["5","13"]);
 await control(page,"merge-field").locator("summary").click();
 await expect(field(page,"merge-field-name")).toHaveValue("customer");
 await expect(field(page,"merge-field-fallback")).toHaveValue("default");
 await field(page,"merge-field-label").fill("<Buyer>");
 await action(page,"merge-field").click();
 await expect(chip).toHaveText("<Buyer>");
 await expect(chip.locator("buyer")).toHaveCount(0);
 expect(await page.evaluate(()=>window.template.core.view().undoDepth)).toBe(2);

 // Deleting beside the chip removes a whole field. Undo recovers the exact previous representation.
 await select(page,"lead",12);
 await page.evaluate(()=>window.template.editor.focus());
 await page.keyboard.press("Backspace");
 await expect(chip).toHaveCount(0);
 await page.evaluate(()=>window.template.editor.execute({kind:"undo"}));
 await expect(chip).toHaveText("<Buyer>");
 await page.evaluate(()=>window.template.editor.execute({kind:"undo"}));
 await expect(chip).toHaveText("Customer");
 expect(await page.evaluate(()=>window.template.errors)).toEqual([]);
});

test("slot controls wrap, rename and unwrap retained content",async({page})=>{
 await select(page,"lead");
 await control(page,"template-slot").locator("summary").click();
 await field(page,"template-slot-name").fill("body");
 await field(page,"template-slot-label").fill('Body "<draft>"');
 await field(page,"template-slot-required").selectOption("required");
 await action(page,"template-slot").click();

 const slot=page.getByRole("group",{name:'Body "<draft>"'});
 await expect(slot).toHaveAttribute("data-rich-template-slot","body");
 await expect(slot).toHaveAttribute("data-required","");
 await expect(slot.locator('[data-rich-text="lead"]')).toHaveText("Lead ");
 await expect(slot.locator('[data-rich-text="tail"]')).toHaveCount(0);
 await select(page,"lead",2);
 await control(page,"template-slot").locator("summary").click();
 await expect(field(page,"template-slot-name")).toHaveValue("body");
 await field(page,"template-slot-name").fill("intro");
 await field(page,"template-slot-required").selectOption("optional");
 await action(page,"template-slot").click();
 await expect(slot).toHaveAttribute("data-rich-template-slot","intro");
 await expect(slot).not.toHaveAttribute("data-required");
 await action(page,"remove-template-slot").click();
 await expect(slot).toHaveCount(0);
 const after=await page.evaluate(()=>{const {core,errors}=window.template;return {ids:JSON.parse(core.documentJson()).root.children.map(node=>node.properties["breditor/block-id"]),depth:core.view().undoDepth,errors};});
 expect(after).toEqual({ids:["lead","tail"],depth:3,errors:[]});
 await page.evaluate(()=>window.template.editor.execute({kind:"undo"}));
 await expect(slot).toHaveAttribute("data-rich-template-slot","intro");
});

test("the V5 stock toolbar has no template authoring controls",async({page})=>{
 const ids=await page.evaluate(()=>{
  const {api,bootstrap,open}=window.template;
  const profile=api.compileStandardRichProfileV5(window.rich.wasm,bootstrap(10,5));
  const core=open(profile);
  try{
   const presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,2);
   return api.createRichToolbarV5(core,presentation).map(control=>control.id);
  }finally{core.dispose();profile.dispose();}
 });
 expect(ids).not.toContain("merge-field");
 expect(ids).not.toContain("template-slot");
 expect(ids).not.toContain("remove-template-slot");
});

test("a slot cannot wrap a break or contents block between selected paragraphs",async({page})=>{
 await page.evaluate(()=>{
  const {editor}=window.template;
  const position={parent:{kind:"document"},before:"tail"};
  editor.execute({kind:"insertPageBreak",data:{position,block:"page"}});
  editor.execute({kind:"insertTableOfContents",data:{position,block:"toc"}});
  editor.execute({kind:"setSelection",selection:{
   kind:"text",
   anchor:{block:"lead",offset:"0",affinity:"after"},
   focus:{block:"tail",offset:"4",affinity:"after"},
  }});
 });
 await expect(control(page,"template-slot").locator('button[data-rich-action="template-slot"]')).toBeDisabled();
 await expect(control(page,"template-slot").locator("summary")).toHaveAttribute("aria-disabled","true");
 expect(await page.evaluate(()=>window.template.errors)).toEqual([]);
});
