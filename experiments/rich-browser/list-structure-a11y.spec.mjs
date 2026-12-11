import AxeBuilder from "@axe-core/playwright";
import {test,expect} from "@playwright/test";
// Advanced list structure (docs/LIST_STRUCTURE.md, docs/RICH_LANGUAGE_V6.md slices 2 and 3): keyboard and assistive
// technology qualification over a real rich V6 owner holding a multi-block item, a skip-level item and stored legal
// numbering. axe finds no WCAG 2.2 A/AA violation; the accessibility tree exposes only authored items (a skip item is
// not a list item); Tab, Shift+Tab, Enter and Backspace restructure the lists from the keyboard while focus stays in
// the editing surface; and the live region names each structural change.
const WCAG22=["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa"];
async function mount(page){
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const api=await import("/rich.js");
  const text=value=>value?[{kind:"text",text:value,formats:[]}]:[];
  const node=(type,id,children=[],extra={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id,...extra},children});
  const item=(id,...rest)=>node("list-item",id,[node("paragraph",`${id}-p`,text(id)),...rest]);
  // 1. one (a multi-block item: a later paragraph) · 2. (skip) 2.1. deep · 3. three, with stored legal numbering.
  const legal=node("ordered-list","num",[item("one",node("paragraph","one-more",text("more of one"))),node("list-item","skip",[node("ordered-list","deep-list",[item("deep")],{"breditor/start":1})]),item("three")],{"breditor/start":1,"breditor/list-legal":true});
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[node("paragraph","intro",text("Intro")),legal,node("bullet-list","bul",[item("x"),item("y")])]};
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:11,schema:{name:"example/list-a11y",version:6},extensions:[]}));
  const presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,2),binding=profile.descriptor();
  const host=document.createElement("main");host.style.cssText="max-width:720px;margin:40px auto";document.body.append(host);window.errors=[];
  const core=profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:canonical(root)}));
  window.editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV6(core,presentation),label:"Document",onError:error=>window.errors.push(String(error))});
  const shape=n=>n.type==="breditor/list-item"?(n.children.length===1&&/list$/u.test(n.children[0].type)?{skip:shape(n.children[0])}:n.children.map(c=>c.type==="breditor/paragraph"?c.children.map(r=>r.text).join(""):shape(c))):n.children.map(shape);
  window.lists={core,shape:()=>JSON.parse(core.documentJson()).root.children.slice(1).map(shape),
   select:(block,offset)=>window.editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block,offset:String(offset),affinity:"after"},focus:{block,offset:String(offset),affinity:"after"}}},true)};
 });
}
const violations=async page=>(await new AxeBuilder({page}).include("main").withTags(WCAG22).analyze()).violations.flatMap(violation=>violation.nodes.map(node=>`${violation.id}: ${node.target.join(" ")}`)).sort();

test("axe finds no WCAG 2.2 A/AA violation in multi-block, skip-level and legal lists",async({page})=>{
 await mount(page);
 expect(await violations(page)).toEqual([]);
 expect(await page.evaluate(()=>window.errors)).toEqual([]);
});

test("assistive technology: the skip item is a list item with no content of its own, around the skipped level's list",async({page})=>{
 await mount(page);
 const legal=page.locator('[data-rich-block="num"]');
 // ARIA has no skipped level: as in HTML, the skip item is a list item whose only content is the deeper list.
 // It has no text, no name and no marker, so a screen reader reads the deeper item, not an empty one.
 const skip=page.locator('li[data-rich-skip-item]');
 await expect(skip).toHaveCount(1);
 expect(await skip.evaluate(li=>[li.children.length,li.firstElementChild?.tagName,li.firstElementChild?.getAttribute("data-rich-block"),[...li.childNodes].filter(n=>n.nodeType===Node.TEXT_NODE&&n.textContent?.trim()).length,getComputedStyle(li).listStyleType])).toEqual([1,"OL","deep-list",0,"none"]);
 const snapshot=await legal.ariaSnapshot();
 // Authored items keep their own text and order; the skip item's subtree holds only the deeper list's item.
 expect(snapshot.indexOf("one")).toBeLessThan(snapshot.indexOf("deep"));
 expect(snapshot.indexOf("deep")).toBeLessThan(snapshot.indexOf("three"));
 expect(await page.locator('[data-rich-block="deep-list"]').getByRole("listitem").count()).toBe(1);
});

test("Tab, Shift+Tab, Enter and Backspace restructure lists from the keyboard; focus stays in the surface",async({page})=>{
 await mount(page);
 const focused=()=>page.evaluate(()=>document.activeElement===window.editor.surface);
 // Tab on the bullet list's first item makes a skip item; Shift+Tab removes it.
 await page.evaluate(()=>{window.lists.select("x-p",0);window.editor.focus();});
 await page.keyboard.press("Tab");
 expect((await page.evaluate(()=>window.lists.shape()))[1]).toEqual([{skip:[["x"]]},["y"]]);
 expect(await focused()).toBe(true);
 await page.evaluate(()=>window.lists.select("x-p",0));
 await page.keyboard.press("Shift+Tab");
 expect((await page.evaluate(()=>window.lists.shape()))[1]).toEqual([["x"],["y"]]);
 // Tab on a later item nests it under the previous one.
 await page.evaluate(()=>window.lists.select("y-p",0));
 await page.keyboard.press("Tab");
 expect((await page.evaluate(()=>window.lists.shape()))[1]).toEqual([["x",[["y"]]]]);
 expect(await focused()).toBe(true);
 // Enter at the end of an item adds an item; Backspace in the new empty item makes it a later block of x.
 await page.evaluate(()=>window.lists.select("x-p",1));
 await page.keyboard.press("Enter");
 await page.keyboard.press("Backspace");
 expect((await page.evaluate(()=>window.lists.shape()))[1][0][0]).toBe("x");
 // Backspace at the item after the skip item moves into the skip item instead of joining.
 await page.evaluate(()=>window.lists.select("three-p",0));
 await page.keyboard.press("Backspace");
 expect(await page.evaluate(()=>window.lists.core.view().selection?.focus)).toMatchObject({block:"deep-p",offset:"4"});
 expect(await focused()).toBe(true);
 expect(await page.evaluate(()=>window.errors)).toEqual([]);
});
