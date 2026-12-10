import {test,expect} from "@playwright/test";
// Rich V6 contents block over the actual Rust/Wasm owner (docs/RICH_LANGUAGE_V6.md slice 11): the Contents control
// inserts one block in one Undo step, its entries follow the current headings (never stored), activating an entry
// moves the caret to the heading without authoring, deleting it is one Undo step, checkpoints restore exactly,
// and V5 refuses the command.
test.beforeEach(async({page})=>{
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const api=await import("/rich.js");
  const bootstrap=(formatVersion,version)=>JSON.stringify({format:"breditor/profile-bootstrap",formatVersion,schema:{name:"example/contents",version},extensions:[]});
  const text=value=>value?[{kind:"text",text:value,formats:[]}]:[];
  const node=(type,id,value,extra={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id,...extra},children:text(value)});
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[node("paragraph","lead","Lead"),node("heading","h1","Intro",{"breditor/level":1}),node("paragraph","p","Text"),node("heading","h2","Details",{"breditor/level":2}),node("heading","h3","Deep",{"breditor/level":3}),node("paragraph","tail","Tail")]};
  const open=profile=>{const binding=profile.descriptor();return profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:canonical(root)}));};
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,bootstrap(11,6)),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,2);
  const core=open(profile),host=document.createElement("main"),errors=[];document.body.prepend(host);
  const editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV6(core,presentation),onError:error=>errors.push(String(error))});
  const select=(block,offset=0)=>({kind:"setSelection",selection:{kind:"text",anchor:{block,offset:String(offset),affinity:"after"},focus:{block,offset:String(offset),affinity:"after"}}});
  const ids=()=>JSON.parse(core.documentJson()).root.children.map(n=>n.properties["breditor/block-id"]);
  window.t={api,bootstrap,open,profile,core,editor,host,errors,select,ids};
 });
});

test("V6 reports the contents block and V5 refuses it",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.t,v5=t.api.compileStandardRichProfileV5(window.rich.wasm,t.bootstrap(10,5));
  try{const old=t.open(v5);let refused=false;try{old.execute({kind:"insertTableOfContents",data:{position:{parent:{kind:"document"},before:null},block:"toc"}});}catch{refused=true;}
   const out={v6:[t.core.supportsTableOfContents(),t.profile.descriptor().tableOfContentsVersion],v5:[old.supportsTableOfContents(),v5.descriptor().tableOfContentsVersion??null],refused};old.dispose();return out;}finally{v5.dispose();}});
 expect(result).toEqual({v6:[true,1],v5:[false,null],refused:true});
});

test("the Contents control inserts one block whose entries follow the headings and navigate without authoring",async({page})=>{
 const depth=await page.evaluate(()=>{const t=window.t;t.editor.execute(t.select("lead",2));return t.core.view().undoDepth;});
 await page.locator('[data-rich-control="table-of-contents"] summary').click();
 await page.locator('[data-rich-field="table-of-contents-level"]').selectOption("2");
 await page.locator('[data-rich-action="table-of-contents"]').click();
 const nav=page.locator("nav.breditor-table-of-contents");
 await expect(nav.locator("a")).toHaveText(["Intro","Details"]);
 await expect(nav).toHaveAttribute("contenteditable","false");
 const inserted=await page.evaluate(()=>({ids:window.t.ids(),depth:window.t.core.view().undoDepth,stored:JSON.parse(window.t.core.documentJson()).root.children[1]}));
 expect(inserted.ids).toEqual(["lead","contents-1","h1","p","h2","h3","tail"].map((id,i)=>i===1?inserted.ids[1]:id));
 expect(inserted.depth).toBe(depth+1);
 expect(inserted.stored).toMatchObject({type:"breditor/table-of-contents",properties:{"breditor/max-level":2},children:[]});
 // Editing a heading changes the entries; the stored block is untouched.
 await page.evaluate(()=>{const t=window.t;t.editor.execute(t.select("h2",7));t.editor.execute({kind:"insertPlainText",text:" and more"});});
 await expect(nav.locator("a")).toHaveText(["Intro","Details and more"]);
 // Activating an entry moves the caret to the heading without a content commit.
 const before=await page.evaluate(()=>window.t.core.view().undoDepth);
 await nav.locator("a",{hasText:"Intro"}).click();
 await expect.poll(()=>page.evaluate(()=>window.t.core.view().selection?.focus?.block)).toBe("h1");
 expect(await page.evaluate(()=>window.t.core.view().undoDepth)).toBe(before);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("node-selected Delete removes the block in one Undo step and a checkpoint restores it exactly",async({page})=>{
 await page.evaluate(()=>{const t=window.t;t.editor.execute({kind:"insertTableOfContents",data:{position:{parent:{kind:"document"},before:"h1"},block:"toc"}});});
 await expect(page.locator("nav.breditor-table-of-contents a")).toHaveText(["Intro","Details","Deep"]);
 const exact=await page.evaluate(()=>{const t=window.t,copy=t.profile.restoreEditor(t.core.checkpointJson());const same=copy.documentJson()===t.core.documentJson();copy.dispose();return same;});
 expect(exact).toBe(true);
 const depth=await page.evaluate(()=>window.t.core.view().undoDepth);
 await page.evaluate(()=>{const t=window.t;t.editor.execute({kind:"setSelection",selection:{kind:"node",block:"toc"}});t.editor.focus();});
 await page.keyboard.press("Delete");
 await expect(page.locator("nav.breditor-table-of-contents")).toHaveCount(0);
 expect(await page.evaluate(()=>[window.t.ids().includes("toc"),window.t.core.view().undoDepth])).toEqual([false,depth+1]);
 await page.evaluate(()=>window.t.editor.execute({kind:"undo"}));
 await expect(page.locator("nav.breditor-table-of-contents a")).toHaveText(["Intro","Details","Deep"]);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("keyboard: Enter on the selected block activates the entries; arrows move and Enter navigates",async({page})=>{
 await page.evaluate(()=>{const t=window.t;t.editor.execute({kind:"insertTableOfContents",data:{position:{parent:{kind:"document"},before:"h1"},block:"toc"}});t.editor.execute({kind:"setSelection",selection:{kind:"node",block:"toc"}});t.editor.focus();});
 const links=page.locator("nav.breditor-table-of-contents a"),active=page.locator("nav.breditor-table-of-contents a[data-active]");
 await expect(links).toHaveText(["Intro","Details","Deep"]);
 const depth=await page.evaluate(()=>window.t.core.view().undoDepth);
 await page.keyboard.press("Enter");
 await expect(active).toHaveText("Intro");
 // The surface keeps focus and names the active entry.
 expect(await page.evaluate(()=>{const s=document.querySelector(".breditor-rich-surface");return [document.activeElement===s,s.getAttribute("aria-activedescendant")===document.querySelector("nav.breditor-table-of-contents a[data-active]").id];})).toEqual([true,true]);
 await page.keyboard.press("ArrowDown");await expect(active).toHaveText("Details");
 await page.keyboard.press("End");await expect(active).toHaveText("Deep");
 await page.keyboard.press("ArrowUp");await expect(active).toHaveText("Details");
 await page.keyboard.press("Enter");
 await expect.poll(()=>page.evaluate(()=>window.t.core.view().selection?.focus?.block)).toBe("h2");
 expect(await page.evaluate(()=>[window.t.core.view().undoDepth,window.t.ids().includes("toc")])).toEqual([depth,true]);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});
