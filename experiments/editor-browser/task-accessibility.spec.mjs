import {expect,test} from "@playwright/test";
import {expectAxeAccessible} from "./axe-accessibility.mjs";

const editors=[
 {name:"local",path:"/structural.html",host:"#editor",label:"Rich text editor",toolbar:"Rich text formatting"},
 {name:"shared",path:"/shared-structural.html",host:"#a",label:"Shared rich text editor",toolbar:"Shared rich text controls"},
];

async function openEditor(page,{path,host,label,toolbar}){
 await page.goto(path);
 await expect(page.locator("#ready")).toHaveText("Ready");
 const root=page.locator(host);
 await expect(root.getByRole("toolbar",{name:toolbar,exact:true})).toBeVisible();
 const surface=root.getByRole("textbox",{name:label,exact:true});
 await expect(surface).toHaveAttribute("aria-multiline","true");
 return surface;
}

async function nativeAccessibilityTree(page,editor){
 const session=await page.context().newCDPSession(page);
 const {root}=await session.send("DOM.getDocument");
 const {nodeId}=await session.send("DOM.querySelector",{nodeId:root.nodeId,selector:editor.host});
 const {node:{backendNodeId}}=await session.send("DOM.describeNode",{nodeId});
 return async()=>{
  const {nodes}=await session.send("Accessibility.queryAXTree",{backendNodeId});
  const find=(role,name)=>nodes.find(node=>!node.ignored&&node.role?.value===role&&node.name?.value===name);
  const property=(node,name)=>node?.properties?.find(property=>property.name===name)?.value.value;
  const task=find("checkbox","Write 🙂 draft");
  return {
   multiline:property(find("textbox",editor.label),"multiline"),
   namedToolbar:!!find("toolbar",editor.toolbar),
   checked:String(property(task,"checked")),
   focused:property(task,"focused"),
  };
 };
}

for(const editor of editors){
 test(`installed ${editor.name} task labels and completion are usable from the keyboard`,async({page,browserName})=>{
  const surface=await openEditor(page,editor);
  const task=surface.getByRole("checkbox",{name:"Write 🙂 draft",exact:true});
  const nested=surface.getByRole("checkbox",{name:"Nested check",exact:true});
  const readNativeTree=browserName==="chromium"?await nativeAccessibilityTree(page,editor):undefined;
  await expect(task).toMatchAriaSnapshot('- checkbox "Write 🙂 draft" [checked]');
  if(readNativeTree)await test.step("The browser accessibility tree exposes the named editor, toolbar and checked task",async()=>{
   await expect.poll(readNativeTree).toMatchObject({multiline:true,namedToolbar:true,checked:"true"});
  });
  await expect(nested).not.toBeChecked();
  await expect(surface.getByRole("checkbox",{name:"Review",exact:true})).not.toBeChecked();
  await surface.focus();
  // macOS WebKit uses Option+Tab to include all web controls in the tab order.
  const tab=browserName==="webkit"&&process.platform==="darwin"?"Alt+Tab":"Tab";
  for(let step=0;step<8&&!(await task.evaluate(element=>element===document.activeElement));step++){
   await page.keyboard.press(tab);
  }
  await expect(task).toBeFocused();
  await page.keyboard.press("Space");
  await expect(task).not.toBeChecked();
  await expect(task).toBeFocused();
  if(readNativeTree)await test.step("The browser accessibility tree retains task focus and exposes the unchecked state",async()=>{
   await expect.poll(readNativeTree).toEqual({multiline:true,namedToolbar:true,checked:"false",focused:true});
  });
  await page.keyboard.press(tab);
  await expect(nested).toBeFocused();
  await expect(nested).not.toBeChecked();
 });
}

test("installed Arabic shared editor shell keeps RTL keyboard navigation and restores editing focus",async({page})=>{
 const surface=await openEditor(page,{
  path:"/shared-structural.html?shell=ar",
  host:"#a",
  label:"محرر النص المنسق المشترك",
  toolbar:"أدوات النص المنسق المشترك",
 });
 const menubar=page.locator("#a").getByRole("menubar");
 await expect(menubar).toHaveCSS("direction","rtl");
 await expect(menubar).toHaveAttribute("lang","ar");
 const edit=menubar.getByRole("menuitem",{name:"تحرير",exact:true});
 const insert=menubar.getByRole("menuitem",{name:"إدراج",exact:true});
 const editorState=()=>page.evaluate(()=>{
  const {a}=window.sharedV2,{documentJson,selection,undoDepth,redoDepth}=a.view();
  return {documentJson,selection,undoDepth,redoDepth,checkpoint:a.checkpointJson()};
 });

 // Both commands should remain available without consuming either history entry.
 await page.evaluate(()=>{
  const {a,range}=window.sharedV2;
  a.execute({commands:[{kind:"insert_text",data:{block:"p",offset:1,text:"X"}}]});
  a.execute({commands:[{kind:"insert_text",data:{block:"p",offset:2,text:"Y"}}]});
  a.core.undo();
  a.select(range("p",1,2));
  a.focus();
 });
 const before=await editorState();
 expect(before).toMatchObject({undoDepth:1,redoDepth:1});

 await test.step("The open Edit menu exposes its commands and returns focus to the editor",async()=>{
  await page.keyboard.press("Alt+F9");
  await expect(edit).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(insert).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(edit).toBeFocused();
  await page.keyboard.press("Enter");

  const menu=menubar.getByRole("menu",{name:"تحرير",exact:true});
  await expect(menu).toBeVisible();
  await expect(edit).toHaveAttribute("aria-expanded","true");
  const controls=await edit.getAttribute("aria-controls");
  expect(controls).toBeTruthy();
  await expect(menu).toHaveAttribute("id",controls);
  await expect(menu).toMatchAriaSnapshot(`
   - menu "تحرير":
     - menuitem "تراجع"
     - menuitem "إعادة"
  `);
  await expectAxeAccessible(page,['#a [role="menu"]:not([hidden])']);

  const undo=menu.getByRole("menuitem",{name:"تراجع",exact:true});
  const redo=menu.getByRole("menuitem",{name:"إعادة",exact:true});
  await expect(undo).toBeEnabled();
  await expect(redo).toBeEnabled();
  await expect(undo).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(redo).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(undo).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(edit).toHaveAttribute("aria-expanded","false");
  await expect(edit).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(surface).toBeFocused();
  expect(await editorState()).toEqual(before);
 });

 await test.step("The shortcuts dialog exposes its controls and traps focus in both directions",async()=>{
  await page.keyboard.press("Alt+Digit0");
  const name="اختصارات لوحة المفاتيح";
  const help=page.getByRole("dialog",{name,exact:true});
  const group=help.getByRole("group",{name,exact:true});
  const close=help.getByRole("button",{name:"إغلاق",exact:true});
  await expect(help).toBeVisible();
  await expect(help).toHaveAttribute("aria-modal","true");
  await expect(help.getByRole("heading",{name,level:2,exact:true})).toBeFocused();
  await expect(help).toMatchAriaSnapshot(`
   - dialog "${name}":
     - heading "${name}" [level=2]
     - group "${name}"
     - button "إغلاق"
  `);
  await expectAxeAccessible(page,['[role="dialog"][aria-modal="true"][open]']);

  await page.keyboard.press("Tab");
  await expect(group).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(close).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(group).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(close).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
  await expect(surface).toBeFocused();
  expect(await editorState()).toEqual(before);
 });
 expect(await page.evaluate(()=>window.sharedV2.errors)).toEqual([]);
});

test("installed shortcut help returns editing focus when its host opener becomes unavailable",async({page})=>{
 const surface=await openEditor(page,{
  path:"/shared-structural.html?shell=ar",host:"#a",
  label:"محرر النص المنسق المشترك",toolbar:"أدوات النص المنسق المشترك",
 });
 await page.evaluate(()=>{
  const {a,range}=window.sharedV2;
  const opener=document.createElement("button");
  opener.id="host-help-opener";
  opener.type="button";
  opener.textContent="Host help opener";
  a.contextUi().surface.closest("[data-breditor-shared]").prepend(opener);
  a.execute({commands:[{kind:"insert_text",data:{block:"p",offset:1,text:"X"}}]});
  a.execute({commands:[{kind:"insert_text",data:{block:"p",offset:2,text:"Y"}}]});
  a.core.undo();
  a.select(range("p",1,2));
 });
 const state=()=>page.evaluate(()=>{
  const {a}=window.sharedV2,{documentJson,selection,undoDepth,redoDepth}=a.view();
  return {documentJson,selection,undoDepth,redoDepth,checkpoint:a.checkpointJson()};
 });
 const before=await state();
 expect(before).toMatchObject({undoDepth:1,redoDepth:1});
 const opener=page.locator("#host-help-opener");
 const name="اختصارات لوحة المفاتيح";
 const help=page.getByRole("dialog",{name,exact:true});
 const heading=help.getByRole("heading",{name,level:2,exact:true});
 const openHelp=async()=>{
  await opener.focus();
  await expect(opener).toBeFocused();
  await page.keyboard.press("Alt+Digit0");
  await expect(heading).toBeFocused();
 };

 await test.step("Escape restores a still available opener",async()=>{
  await openHelp();
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
  await expect(opener).toBeFocused();
  expect(await state()).toEqual(before);
 });
 await test.step("Escape falls back to the editor when the host disables the opener",async()=>{
  await openHelp();
  await opener.evaluate(button=>{button.disabled=true;});
  await expect(opener).toBeDisabled();
  await expect(heading).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
  await expect(surface).toBeFocused();
  expect(await state()).toEqual(before);
  await opener.evaluate(button=>{button.disabled=false;});
 });
 await test.step("The keyboard Close control falls back when the host hides the opener",async()=>{
  await openHelp();
  await opener.evaluate(button=>{button.hidden=true;});
  await expect(opener).toBeHidden();
  await page.keyboard.press("Shift+Tab");
  await expect(help.getByRole("button",{name:"إغلاق",exact:true})).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(help).toBeHidden();
  await expect(surface).toBeFocused();
  expect(await state()).toEqual(before);
 });
 await page.keyboard.type("Q");
 const after=await state();
 expect(after.documentJson).not.toBe(before.documentJson);
 expect(after).toMatchObject({undoDepth:2,redoDepth:0});
 await test.step("Closing the editor removes an open dialog",async()=>{
  await opener.evaluate(button=>{button.hidden=false;});
  await openHelp();
  await page.evaluate(()=>window.sharedV2.a.close());
  await expect(help).toBeHidden();
  await expect(surface).toHaveCount(0);
 });
 expect(await page.evaluate(()=>window.sharedV2.errors)).toEqual([]);
});

test("installed shortcut help cycles both Tab directions inside a shadow root",async({page})=>{
 const surface=await openEditor(page,{
  path:"/shared-structural.html?shell=ar",host:"#a",
  label:"محرر النص المنسق المشترك",toolbar:"أدوات النص المنسق المشترك",
 });
 await page.evaluate(()=>{
  const {a,range}=window.sharedV2;
  a.select(range("intro",0,2));
  const editor=document.querySelector("#a");
  const host=document.createElement("div");
  host.id="shadow-shell-host";
  const background=document.createElement("button");
  background.id="shadow-outside-control";
  background.type="button";
  background.textContent="Background host control";
  editor.before(host,background);
  host.attachShadow({mode:"open"}).append(editor);

  const opener=document.createElement("button");
  opener.type="button";
  opener.textContent="Shadow host help opener";
  a.contextUi().surface.closest("[data-breditor-shared]").prepend(opener);
 });
 const checkpoint=()=>page.evaluate(()=>window.sharedV2.a.checkpointJson());
 const before=await checkpoint();
 const name="اختصارات لوحة المفاتيح";
 const host=page.locator("#shadow-shell-host");
 const opener=host.getByRole("button",{name:"Shadow host help opener",exact:true});
 const help=host.getByRole("dialog",{name,exact:true});
 const heading=help.getByRole("heading",{name,level:2,exact:true});
 const shortcuts=help.getByRole("group",{name,exact:true});
 const close=help.getByRole("button",{name:"إغلاق",exact:true});
 const openHelp=async()=>{
  await opener.focus();
  await expect(opener).toBeFocused();
  await page.keyboard.press("Alt+Digit0");
  await expect(heading).toBeFocused();
 };
 await openHelp();
 await expect(help).toHaveAttribute("aria-modal","true");
 expect(await help.evaluate(dialog=>dialog.matches(":modal"))).toBe(true);
 expect(await heading.evaluate(element=>{
  const root=element.getRootNode();
  return root instanceof ShadowRoot&&root.activeElement===element&&document.activeElement===root.host;
 })).toBe(true);
 await page.locator("#shadow-outside-control").evaluate(button=>button.focus());
 await expect(heading).toBeFocused();

 await test.step("Tab visits the shortcut list and Close, then wraps",async()=>{
  for(const stop of [shortcuts,close,shortcuts]){
   await page.keyboard.press("Tab");
   await expect(stop).toBeFocused();
  }
 });
 await test.step("Shift+Tab visits the same stops in reverse",async()=>{
  for(const stop of [close,shortcuts,close]){
   await page.keyboard.press("Shift+Tab");
   await expect(stop).toBeFocused();
  }
 });
 await page.keyboard.press("Enter");
 await expect(help).toBeHidden();
 await expect(opener).toBeFocused();
 expect(await checkpoint()).toBe(before);

 await openHelp();
 await page.keyboard.press("Shift+Tab");
 await expect(close).toBeFocused();
 await page.keyboard.press("Escape");
 await expect(help).toBeHidden();
 await expect(opener).toBeFocused();
 expect(await checkpoint()).toBe(before);

 await openHelp();
 await page.evaluate(()=>window.sharedV2.a.close());
 await expect(host.locator("[data-breditor-shortcut-help]")).toHaveCount(0);
 await expect(surface).toHaveCount(0);
 expect(await page.evaluate(()=>window.sharedV2.errors)).toEqual([]);
});

test.describe("phone-width touch targets",()=>{
 test.use({hasTouch:true,viewport:{width:390,height:844}});
 for(const editor of editors){
  test(`installed ${editor.name} task completion has a touch-sized target`,async({page})=>{
   const surface=await openEditor(page,editor);
   expect(await page.evaluate(()=>matchMedia("(pointer: coarse)").matches)).toBe(true);
   const nested=surface.locator('[data-task-check="task-child"]');
   await expect(nested).toBeVisible();
   // The element's own DOMRect size: in Firefox, locator.boundingBox() subtracts single-precision quad corners
   // (Page.getContentQuads), so at y = 959.8 px a 44 px checkbox can read 44 - 2^-14 = 43.99993896484375.
   const {width,height}=await nested.evaluate(element=>{const box=element.getBoundingClientRect();return {width:box.width,height:box.height};});
   expect(width).toBeGreaterThanOrEqual(44);
   expect(height).toBeGreaterThanOrEqual(44);
   await nested.tap();
   await expect(nested).toBeChecked();
   await expect(surface.getByRole("checkbox",{name:"Write 🙂 draft",exact:true})).toBeChecked();
  });
 }
});

test.describe("phone-width peer presence",()=>{
 test.use({hasTouch:true,viewport:{width:390,height:844}});
 test("the Arabic roster exposes peers without moving native editor focus or selection",async({page})=>{
  await page.goto("/shared-structural.html?presence=ar");
  await expect(page.locator("#ready")).toHaveText("Ready");
  expect(await page.evaluate(()=>matchMedia("(pointer: coarse)").matches)).toBe(true);

  const editor=page.locator("#a").getByRole("textbox",{name:"محرر النص المنسق المشترك",exact:true});
  const roster=page.getByRole("region",{name:"الأشخاص في هذا المستند",exact:true});
  const status=roster.getByRole("status");
  const item=roster.getByRole("listitem");
  const nativeState=()=>page.evaluate(()=>{
   const view=window.sharedV2.a.view();
   return {document:view.documentJson,selection:view.selection};
  });

  await expect(roster).toHaveAttribute("dir","rtl");
  await expect(roster).toHaveAttribute("lang","ar");
  await expect(status).toHaveAttribute("aria-live","polite");
  await expect(status).toHaveAttribute("aria-atomic","true");
  await expect(roster).toContainText("لا يوجد أحد آخر هنا.");
  await page.evaluate(()=>{
   const {a,range}=window.sharedV2;
   a.focus();
   a.select(range("p",1));
  });
  const original=await nativeState();
  await expect(editor).toBeFocused();

  expect(await page.evaluate(()=>window.sharedV2.presence.join())).toBe(true);
  await expect(item).toHaveAttribute("data-peer-activity","editing");
  await expect(item.locator("bdi")).toHaveText(["Ada","SDK heading"]);
  await expect(status).toHaveText("انضمّ: Ada.");
  await expect(status).toHaveText("");

  expect(await page.evaluate(()=>window.sharedV2.presence.select())).toBe(true);
  await expect(item).toHaveAttribute("data-peer-activity","selecting");
  await expect(status).toHaveText("");

  expect(await page.evaluate(()=>window.sharedV2.presence.leave())).toBe(true);
  await expect(item).toHaveCount(0);
  await expect(status).toHaveText("غادر: Ada.");
  await expect(editor).toBeFocused();
  expect(await nativeState()).toEqual(original);
  expect(await page.evaluate(()=>window.sharedV2.errors)).toEqual([]);
 });
});

test("peer highlights follow visible bidirectional text inside a scroll container",async({page})=>{
 await page.goto("/shared-structural.html?presence=ar");
 await expect(page.locator("#ready")).toHaveText("Ready");
 const setup=await page.evaluate(async()=>{
  const fixture=window.sharedV2,{a,range}=fixture;
  const value="Start שלום 1234 עולם End";
  a.core.dispatch({commands:[{kind:"insert_text",data:{block:"tail",offset:0,text:value}}]});
  await fixture.sync();
  const pane=document.querySelector("#a");
  const scroll=document.createElement("div");
  scroll.id="presence-scroll";
  scroll.style.cssText="height:100px;width:440px;overflow:auto;border:4px solid transparent;direction:ltr";
  pane.before(scroll);scroll.append(pane);
  pane.style.cssText="width:600px;padding-bottom:160px";
  const styles=document.createElement("style");
  styles.textContent='#presence-scroll [data-rich-text="tail"] { direction:rtl; text-align:left; font:24px/32px sans-serif; white-space:nowrap }';
  document.head.append(styles);
  a.setReadOnly(true);
  a.focus();a.select(range("p",1));
  const block=a.surface.querySelector('[data-rich-text="tail"]');
  const selection=window.getSelection();
  const nativeState=()=>[a.checkpointJson(),document.activeElement,selection.anchorNode,selection.anchorOffset,selection.focusNode,selection.focusOffset];
  const original=nativeState();
  const probe=document.createRange();
  probe.setStart(block.firstChild,0);probe.setEnd(block.firstChild,value.length);
  const top=()=>scroll.getBoundingClientRect().top+scroll.clientTop;
  let clipBlock=false;
  const paint=()=>{
   const bounds=scroll.getBoundingClientRect(),leftEdge=bounds.left+scroll.clientLeft;
   const clip={left:leftEdge,top:top(),right:leftEdge+scroll.clientWidth,bottom:top()+scroll.clientHeight};
   if(clipBlock){
    const inside=block.getBoundingClientRect();
    clip.left=Math.max(clip.left,inside.left);
    clip.right=Math.min(clip.right,inside.left+block.clientWidth);
   }
   const rects=[...probe.getClientRects()];
   const expected=rects.flatMap(rect=>{
    const left=Math.max(clip.left,rect.left),right=Math.min(clip.right,probe.collapsed?rect.left+2:rect.right);
    const y=Math.max(clip.top,rect.top),bottom=Math.min(clip.bottom,rect.bottom);
    return right>left&&bottom>y?[[left,y,right-left,bottom-y].map(Math.round)]:[];
   });
   const actual=[...document.querySelectorAll('[data-shared-presence-overlay] [data-peer-writer="202"]')].map(marker=>{
    const {left,top,width,height}=marker.getBoundingClientRect();return [left,top,width,height].map(Math.round);
   });
   return {expected,actual};
  };
  fixture.presenceProbe={paint,scrollTo(offset){scroll.scrollTop+=probe.getBoundingClientRect().top-top()-offset;},
   selectCaret(){probe.setStart(block.firstChild,8);probe.collapse(true);return fixture.presence.select(range("tail",8));},
   clipText(){
    clipBlock=true;
    styles.textContent+='#presence-scroll [data-rich-text="tail"] { width:180px; overflow:hidden }';
    probe.setStart(block.firstChild,0);probe.setEnd(block.firstChild,value.length);
    return fixture.presence.select(range("tail",0,value.length));
   },
   selectionStable:()=>nativeState().every((field,index)=>field===original[index])};
  fixture.presenceProbe.scrollTo(32);
  return {fragments:[...probe.getClientRects()].length,received:fixture.presence.join(range("tail",value.length,0))};
 });
 expect(setup.received).toBe(true);
 expect(setup.fragments).toBeGreaterThan(1);
 const root=page.locator("[data-shared-presence-overlay]");
 await expect(root).toHaveAttribute("aria-hidden","true");
 const paint=()=>page.evaluate(()=>window.sharedV2.presenceProbe.paint());
 const visible=await paint();
 expect(visible.expected.length).toBeGreaterThan(1);
 await expect.poll(async()=>(await paint()).actual).toEqual(visible.expected);

 await page.evaluate(()=>window.sharedV2.presenceProbe.scrollTo(-12));
 const clipped=await paint();
 expect(clipped.expected.length).toBeGreaterThan(0);
 expect(clipped.expected[0][3]).toBeLessThan(visible.expected[0][3]);
 await expect.poll(async()=>(await paint()).actual).toEqual(clipped.expected);

 await page.evaluate(()=>window.sharedV2.presenceProbe.scrollTo(-90));
 await expect.poll(paint).toEqual({expected:[],actual:[]});
 await expect(page.locator("[data-shared-presence-roster]").getByRole("listitem")).toContainText("Ada");

 await page.evaluate(()=>window.sharedV2.presenceProbe.scrollTo(32));
 await expect.poll(paint).toEqual({expected:visible.expected,actual:visible.expected});
 await page.locator("#presence-scroll").evaluate(scroll=>{scroll.style.height="52px";});
 let resized=[];
 // Compare the range and overlay in the same sample once the resize has painted.
 await expect(async()=>{
  const {expected,actual}=await paint();
  expect(expected.flat().every(Number.isFinite)).toBe(true);
  expect(expected[0]?.[3]).toBeLessThan(visible.expected[0][3]);
  expect(actual).toEqual(expected);
  resized=expected;
 }).toPass({timeout:5000});

 expect(await page.evaluate(()=>window.sharedV2.presenceProbe.selectCaret())).toBe(true);
 const caret=await paint();
 expect(caret.expected).toHaveLength(1);
 await expect.poll(async()=>(await paint()).actual).toEqual(caret.expected);

 expect(await page.evaluate(()=>window.sharedV2.presenceProbe.clipText())).toBe(true);
 const narrow=await paint();
 expect(narrow.expected.length).toBeGreaterThan(0);
 expect(narrow.expected.length).toBeLessThanOrEqual(resized.length);
 expect(narrow.expected.reduce((sum,rect)=>sum+rect[2],0)).toBeLessThan(resized.reduce((sum,rect)=>sum+rect[2],0));
 await expect.poll(async()=>(await paint()).actual).toEqual(narrow.expected);
 expect(await page.evaluate(()=>window.sharedV2.presenceProbe.selectionStable())).toBe(true);
 expect(await page.evaluate(()=>window.sharedV2.errors)).toEqual([]);
});
