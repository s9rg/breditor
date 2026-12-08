import {test,expect} from "@playwright/test";
// The document title as an editing aid (V1 catalog case document-title-field, docs/EDITOR_SHELL.md "Document title")
// over the actual Rust/Wasm V6 owner: the title and a body level-1 heading keep distinct roles and values, an empty
// title has an accessible name, arrow keys move between title and body in reading order, and clearing the title is
// one Undo step that a reopened editor restores exactly.
test.beforeEach(async({page})=>{
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const api=await import("/rich.js");
  const bootstrap=JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:11,schema:{name:"example/title-field",version:6},extensions:[]});
  const text=value=>value?[{kind:"text",text:value,formats:[]}]:[];
  const node=(type,id,value,extra={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id,...extra},children:text(value)});
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},
   children:[node("document-title","title","Plan"),node("heading","h","Plan overview",{"breditor/level":1}),node("paragraph","p","Body text")]};
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,bootstrap),binding=profile.descriptor();
  const core=profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:canonical(root)}));
  const presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,2);
  const host=document.createElement("main"),errors=[];host.style.cssText="width:560px;margin:40px";document.body.prepend(host);
  const mount=core=>api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV6(core,presentation),onError:error=>errors.push(String(error))});
  const blocks=core=>JSON.parse(core.documentJson()).root.children.map(n=>[n.type.slice(9),n.children.map(r=>r.text).join("")]);
  window.t={api,profile,core,editor:mount(core),mount,host,errors,blocks,caret:()=>{const s=window.t.core.view().selection;return s?.kind==="text"?[s.focus.block,Number(s.focus.offset)]:null;}};
 });
});

test("the title and a body level-1 heading keep distinct roles; an empty title is named by its placeholder",async({page})=>{
 const title=page.locator("h1[data-document-title]"),heading=page.locator('h1[data-rich-text="h"]');
 await expect(title).toHaveAttribute("aria-roledescription","Document title");
 await expect(heading).not.toHaveAttribute("aria-roledescription",/.*/);
 // A filled title is named by its text; both are level-1 headings with different values.
 await expect(page.getByRole("heading",{level:1,name:"Plan",exact:true})).toHaveAttribute("data-document-title","");
 await expect(page.getByRole("heading",{level:1,name:"Plan overview",exact:true})).not.toHaveAttribute("data-document-title");
 await expect(title).not.toHaveAttribute("aria-label");
 await page.evaluate(()=>window.t.editor.execute({kind:"setDocumentTitle",data:{text:""}}));
 await expect(title).toHaveAttribute("data-document-title-empty","");
 await expect(page.getByRole("heading",{level:1,name:"Title",exact:true})).toHaveAttribute("data-document-title","");
 // Typing gives the title its own name again.
 await title.click();await page.keyboard.type("New");
 await expect(page.getByRole("heading",{level:1,name:"New",exact:true})).toHaveAttribute("data-document-title","");
 await expect(title).not.toHaveAttribute("aria-label");
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("arrow keys move between the title and the body in reading order; Enter and Backspace keep the roles",async({page})=>{
 await page.locator("h1[data-document-title]").click();await page.keyboard.press("End");
 await expect.poll(()=>page.evaluate(()=>window.t.caret())).toEqual(["title",4]);
 await page.keyboard.press("ArrowDown");
 await expect.poll(()=>page.evaluate(()=>window.t.caret()?.[0])).toBe("h");
 await page.keyboard.press("ArrowUp");
 await expect.poll(()=>page.evaluate(()=>window.t.caret()?.[0])).toBe("title");
 // Enter at the title never splits it: the caret moves to the body heading's start.
 await page.keyboard.press("End");await page.keyboard.press("Enter");
 await expect.poll(()=>page.evaluate(()=>window.t.caret())).toEqual(["h",0]);
 // Backspace at the body start returns to the title end without merging.
 await page.keyboard.press("Backspace");
 await expect.poll(()=>page.evaluate(()=>window.t.caret())).toEqual(["title",4]);
 expect(await page.evaluate(()=>window.t.blocks(window.t.core))).toEqual([["document-title","Plan"],["heading","Plan overview"],["paragraph","Body text"]]);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("clearing the title is one Undo step; a reopened editor restores the saved title and placeholder",async({page})=>{
 const modifier=process.platform==="darwin"?"Meta":"Control";
 // Select the title's text (native Shift+End is platform-specific: on macOS it extends to the document end).
 await page.evaluate(()=>{const t=window.t;t.editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block:"title",offset:"0",affinity:"after"},focus:{block:"title",offset:"4",affinity:"after"}}});t.editor.focus();});
 await page.keyboard.press("Delete");
 await expect(page.locator("h1[data-document-title]")).toHaveAttribute("data-document-title-empty","");
 expect(await page.evaluate(()=>[window.t.core.documentTitle(),window.t.blocks(window.t.core)[1]])).toEqual(["",["heading","Plan overview"]]);
 // Reopen the cleared state: the empty title and its accessible placeholder come back exactly.
 const cleared=await page.evaluate(()=>{const t=window.t,copy=t.profile.restoreEditor(t.core.checkpointJson());const out=[copy.documentTitle(),copy.documentJson()===t.core.documentJson()];copy.dispose();return out;});
 expect(cleared).toEqual(["",true]);
 await page.keyboard.press(`${modifier}+z`);
 await expect.poll(()=>page.evaluate(()=>window.t.core.documentTitle())).toBe("Plan");
 // Reopen from the saved state into a fresh mount: title and body heading keep their roles and values.
 await page.evaluate(()=>{const t=window.t,saved=t.core.checkpointJson();t.editor.dispose();t.host.replaceChildren();t.core=t.profile.restoreEditor(saved);t.editor=t.mount(t.core);});
 await expect(page.locator("h1[data-document-title]")).toHaveText("Plan");
 await expect(page.locator("h1[data-document-title]")).toHaveAttribute("aria-roledescription","Document title");
 expect(await page.evaluate(()=>window.t.blocks(window.t.core))).toEqual([["document-title","Plan"],["heading","Plan overview"],["paragraph","Body text"]]);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});
