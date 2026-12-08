import AxeBuilder from "@axe-core/playwright";
import {test,expect} from "@playwright/test";
// Editor shell (docs/EDITOR_SHELL.md) right-to-left chrome and automated WCAG 2.2 A/AA review. The same real Rust/Wasm
// V4 owner is mounted with left-to-right and right-to-left chrome. In RTL, the menu bar's and the floating toolbars'
// arrow keys follow the visual order, and the block menu and block toolbar button sit on the inline-start side. axe
// checks every shell surface open (menu bar with an open menu, help dialog, empty-line block menu, block toolbar).
const WCAG22=["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa"];
async function mount(page,direction){
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async direction=>{
  const api=await import("/rich.js");
  const text=value=>value?[{kind:"text",text:value,formats:[]}]:[];
  const node=(type,id,children=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id},children});
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[node("paragraph","p",text("Hello shell")),node("paragraph","e"),node("paragraph","tail",text("Tail"))]};
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const profile=api.compileStandardRichProfileV4(window.rich.wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:9,schema:{name:"example/shell",version:4},extensions:[]}));
  const presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson()),binding=profile.descriptor();
  const host=document.createElement("main");host.style.cssText="max-width:720px;margin:40px auto";document.body.append(host);window.errors=[];
  const core=profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:canonical(root)}));
  const ui=direction==="rtl"?{lang:"ar",direction:"rtl"}:undefined;
  window.editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV4(core,presentation),...(ui?{ui}:{}),onError:error=>window.errors.push(String(error))});
  const select=(block,start,end=start)=>window.editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block,offset:String(start),affinity:"after"},focus:{block,offset:String(end),affinity:"after"}}},true);
  window.shell={api,select,active:()=>{const a=document.activeElement;return a===window.editor.surface?"surface":a?.closest?.("[data-breditor-menubar]")?`menubar:${a.textContent}`:a?.closest?.("[role=dialog]")?"dialog":a?.closest?.("[data-breditor-context-ui]")?`floating:${a.dataset.richAction??a.textContent}`:a?.tagName??"none";}};
 },direction);
}
const violations=async page=>(await new AxeBuilder({page}).withTags(WCAG22).analyze()).violations.flatMap(violation=>violation.nodes.map(node=>`${violation.id}: ${node.target.join(" ")}`)).sort();

for(const direction of ["ltr","rtl"]){
 test(`${direction}: axe finds no WCAG 2.2 A/AA violations with every shell surface open`,async({page})=>{
  await mount(page,direction);
  await page.evaluate(()=>{const s=window.shell;s.layout=s.api.mountRichBalloonBlockLayout(window.editor,{help:{platform:"other"},blockToolbar:{controls:["heading","bullet","blockquote"]}});
   s.bar=s.api.mountRichMenuBar(window.editor,{help:s.layout.help});});
  expect(await violations(page)).toEqual([]);
  // Menu bar with the Format menu open.
  await page.evaluate(()=>{window.editor.focus();window.shell.select("p",0,5);});
  await page.keyboard.press("Alt+F9");await page.keyboard.press("f");await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menu",{name:"Format"})).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await page.keyboard.press("Escape");await page.keyboard.press("Escape");
  // Empty-line block menu, then the block toolbar opened with Alt+F10.
  await page.evaluate(()=>{window.editor.focus();window.shell.select("e",0);});
  await expect(page.getByRole("toolbar",{name:"Insert block"})).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await page.evaluate(()=>{window.editor.focus();window.shell.select("tail",2);});
  await expect(page.getByRole("button",{name:"Block actions"})).toBeVisible();
  await page.keyboard.press("Alt+F10");await expect(page.getByRole("toolbar",{name:"Block actions"})).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await page.keyboard.press("Escape");
  // Modal help dialog.
  await page.evaluate(()=>window.editor.focus());await page.keyboard.press("Alt+0");
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(await violations(page)).toEqual([]);
  expect(await page.evaluate(()=>window.errors)).toEqual([]);
 });
}

test("rtl: the menu bar renders right to left and ArrowLeft moves to the next menu",async({page})=>{
 await mount(page,"rtl");
 await page.evaluate(()=>{window.shell.bar=window.shell.api.mountRichMenuBar(window.editor,{menus:[{id:"edit",controls:["undo","redo"]},{id:"format",controls:["bold","italic"]}]});window.editor.focus();window.shell.select("p",0,5);});
 const bar=page.locator("[data-breditor-menubar]");
 expect(await bar.evaluate(element=>getComputedStyle(element).direction)).toBe("rtl");
 const [edit,format]=await Promise.all([bar.getByRole("menuitem",{name:"Edit"}).boundingBox(),bar.getByRole("menuitem",{name:"Format"}).boundingBox()]);
 // The first menu sits at the inline start, which is the right edge in RTL.
 expect(edit.x).toBeGreaterThan(format.x);
 await page.keyboard.press("Alt+F9");expect(await page.evaluate(()=>window.shell.active())).toBe("menubar:Edit");
 await page.keyboard.press("ArrowLeft");expect(await page.evaluate(()=>window.shell.active())).toBe("menubar:Format");
 await page.keyboard.press("ArrowRight");expect(await page.evaluate(()=>window.shell.active())).toBe("menubar:Edit");
 await page.keyboard.press("Escape");expect(await page.evaluate(()=>window.shell.active())).toBe("surface");
 expect(await page.evaluate(()=>window.errors)).toEqual([]);
});

for(const content of ["ltr","rtl"])test(`rtl chrome, ${content} text: the block menu and block toolbar button follow the text's inline start; arrows follow the chrome`,async({page})=>{
 await mount(page,"rtl");
 // The chrome direction comes from the UI locale; the text direction is the content's own (here set on the surface).
 await page.evaluate(content=>{if(content==="rtl")window.editor.surface.dir="rtl";
  window.shell.layout=window.shell.api.mountRichBalloonBlockLayout(window.editor,{floatingMenu:{controls:["paragraph","bullet","numbered"]},blockToolbar:{controls:["heading","bullet","blockquote"]}});window.editor.focus();window.shell.select("e",0);},content);
 const menu=page.getByRole("toolbar",{name:"Insert block"});await expect(menu).toBeVisible();
 await expect(menu).toHaveAttribute("dir","rtl");
 // The menu opens into the empty line, 16px after the caret at the line's inline start: right of it in LTR text,
 // left of it in RTL text. Firefox exposes no caret rect in an empty block, which takes the inline-start fallback.
 const [box,line]=await Promise.all([menu.boundingBox(),page.locator('[data-rich-text="e"]').boundingBox()]);
 const gap=content==="rtl"?line.x+line.width-(box.x+box.width):box.x-line.x;expect(gap).toBeGreaterThan(0);expect(gap).toBeLessThan(40);
 expect(box.y).toBeLessThan(line.y+line.height);expect(box.y+box.height).toBeGreaterThan(line.y);
 await page.evaluate(()=>{window.editor.focus();window.shell.select("tail",2);});
 const button=page.getByRole("button",{name:"Block actions"});await expect(button).toBeVisible();
 // The button sits outside the text at the block's inline start.
 const side=await page.evaluate(()=>{const b=document.querySelector("[data-breditor-block-toolbar-button]").getBoundingClientRect(),p=document.querySelector('[data-rich-text="tail"]').getBoundingClientRect();return b.left>=p.right?"right":b.right<=p.left?"left":"overlap";});
 expect(side).toBe(content==="rtl"?"right":"left");
 await page.keyboard.press("Alt+F10");const toolbar=page.getByRole("toolbar",{name:"Block actions"});await expect(toolbar).toBeVisible();
 await expect(toolbar).toHaveAttribute("dir","rtl");
 const first=await page.evaluate(()=>window.shell.active());
 await page.keyboard.press("ArrowLeft");const next=await page.evaluate(()=>window.shell.active());
 await page.keyboard.press("ArrowRight");expect(await page.evaluate(()=>window.shell.active())).toBe(first);
 expect(next).not.toBe(first);
 // Chrome visual order: the next control is to the left of the first one.
 const order=await toolbar.evaluate(element=>[...element.querySelectorAll("[data-rich-action]")].filter(e=>e.offsetParent!==null).map(e=>e.getBoundingClientRect().left));
 expect(order).toEqual([...order].sort((a,b)=>b-a));
 await page.keyboard.press("Escape");expect(await page.evaluate(()=>window.shell.active())).toBe("surface");
 expect(await page.evaluate(()=>window.errors)).toEqual([]);
});

test("rtl: the help dialog uses the editor's chrome direction",async({page})=>{
 await mount(page,"rtl");
 await page.evaluate(()=>{window.shell.help=window.shell.api.mountRichShortcutHelp(window.editor,{platform:"other"});window.editor.focus();});
 await page.keyboard.press("Alt+0");const dialog=page.getByRole("dialog");await expect(dialog).toBeVisible();
 expect(await dialog.evaluate(element=>({dir:element.closest("[dir]")?.getAttribute("dir"),lang:element.closest("[lang]")?.getAttribute("lang"),css:getComputedStyle(element).direction}))).toEqual({dir:"rtl",lang:"ar",css:"rtl"});
 await page.keyboard.press("Escape");await expect(dialog).toBeHidden();expect(await page.evaluate(()=>window.shell.active())).toBe("surface");
});
