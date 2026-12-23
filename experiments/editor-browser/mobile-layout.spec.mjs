// Emulated mobile layout for installed editors in Chromium, Firefox and WebKit: touch target sizes,
// a narrow toolbar, and the viewport shrinking under an on-screen keyboard. Emulation (touch,
// coarse pointer, small viewports) is not a physical device; real devices stay untested.
import {expect,test} from "@playwright/test";

const pages=["/","/shared.html","/structural.html","/shared-structural.html","/layout-visual.html"];
test.use({hasTouch:true});

async function open(page,path){
 await page.goto(path);
 await expect(page.locator("#ready")).toHaveText("Ready",{timeout:20_000});
}
const controlBoxes=page=>page.evaluate(()=>[...document.querySelectorAll('[role="toolbar"]')]
 .flatMap(bar=>[...bar.querySelectorAll("button,input,select,summary")])
 // checkVisibility, not client rects: content of a closed <details> keeps layout boxes in some
 // engines (content-visibility: hidden) although nobody can see or tap it.
 .filter(control=>control.checkVisibility?.({visibilityProperty:true,contentVisibilityAuto:true})??control.getClientRects().length>0)
 .map(control=>{const box=control.getBoundingClientRect();return {tag:control.tagName,
  name:control.getAttribute("aria-label")??control.textContent.trim().slice(0,30),width:box.width,height:box.height,left:box.left,right:box.right,
  // The default compact toolbar keeps its primary row in one line that scrolls sideways inside the toolbar.
  scrolled:!!control.closest("[data-breditor-toolbar-compact]>.breditor-toolbar-row")};}));

test.describe("phone width",()=>{
 test.use({viewport:{width:360,height:740}});
 for(const path of pages){
  test(`${path} toolbar controls meet the 24 px target size and disclosures are touch-sized`,async({page})=>{
   await open(page,path);
   expect(await page.evaluate(()=>matchMedia("(pointer: coarse)").matches)).toBe(true);
   const boxes=await controlBoxes(page);
   expect(boxes.length).toBeGreaterThan(0);
   // WCAG 2.2 SC 2.5.8 (AA): at least 24 by 24 CSS pixels.
   expect(boxes.filter(box=>box.width<24||box.height<24)).toEqual([]);
   // Formatting disclosures open small forms; on a coarse pointer they get a 44 px row.
   expect(boxes.filter(box=>box.tag==="SUMMARY"&&box.height<44)).toEqual([]);
  });
 }
});

test.describe("narrow toolbar",()=>{
 test.use({viewport:{width:320,height:640}});
 for(const path of pages){
  test(`${path} toolbar and editor chrome fit a 320 px viewport`,async({page})=>{
   await open(page,path);
   const boxes=await controlBoxes(page);
   // Controls of a compact scrolling row may sit beyond its clipped edge; the row itself must fit.
   expect(boxes.filter(box=>!box.scrolled&&(box.left<0||box.right>320.5))).toEqual([]);
   expect(await page.evaluate(()=>[...document.querySelectorAll("[data-breditor-toolbar-compact]>.breditor-toolbar-row")]
    .filter(row=>{const box=row.getBoundingClientRect();return box.left<0||box.right>320.5;}).length)).toBe(0);
   // Only document content may be wider than the viewport (a host opts into scrollable tables);
   // no toolbar, status or other editor chrome may push the page sideways.
   const overflow=await page.evaluate(()=>[...document.querySelectorAll("[data-breditor-rich] *,[data-breditor-shared] *")]
    .filter(element=>!element.closest('[role="textbox"]')&&!element.parentElement?.closest("[data-breditor-toolbar-compact]>.breditor-toolbar-row")&&(element.checkVisibility?.({visibilityProperty:true,contentVisibilityAuto:true})??true)
     &&element.getBoundingClientRect().right>innerWidth+0.5)
    .map(element=>`${element.tagName}.${element.className}`));
   expect(overflow).toEqual([]);
  });
 }
});

test("the open shared Format menu reveals keyboard focus after rotating to landscape",async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await open(page,"/shared-structural.html?shell=ar");
 await page.evaluate(()=>{
  const {a,range}=window.sharedV2;
  a.execute({commands:[{kind:"insert_text",data:{block:"p",offset:1,text:"X"}}]});
  a.execute({commands:[{kind:"insert_text",data:{block:"p",offset:2,text:"Y"}}]});
  a.core.undo();
  a.select(range("p",1,2));
  a.focus();
  // Keep the toolbar in view so this test isolates scrolling inside its popup.
  scrollTo(0,0);
 });
 const state=()=>page.evaluate(()=>{
  const {a}=window.sharedV2,{documentJson,selection,undoDepth,redoDepth}=a.view();
  return {documentJson,selection,undoDepth,redoDepth,checkpoint:a.checkpointJson()};
 });
 const before=await state();
 expect(before).toMatchObject({undoDepth:1,redoDepth:1});
 const host=page.locator("#a"),menubar=host.getByRole("menubar");
 const surface=host.getByRole("textbox",{name:"محرر النص المنسق المشترك",exact:true});
 const format=menubar.getByRole("menuitem",{name:"تنسيق",exact:true});
 const menu=host.getByRole("menu",{name:"تنسيق",exact:true});
 const bold=menu.getByRole("menuitemcheckbox",{name:"عريض",exact:true});
 const tasks=menu.getByRole("menuitem",{name:"قائمة مهام",exact:true});
 await page.keyboard.press("Alt+F9");
 await page.keyboard.press("ArrowLeft");
 await page.keyboard.press("ArrowLeft");
 await expect(format).toBeFocused();
 await page.keyboard.press("Enter");
 await expect(bold).toBeFocused();
 await page.setViewportSize({width:844,height:390});
 expect(await page.evaluate(()=>matchMedia("(orientation: landscape) and (pointer: coarse)").matches)).toBe(true);

 const menuGeometry=()=>menu.evaluate(popup=>{
  const item=document.activeElement,box=popup.getBoundingClientRect();
  const {top,bottom}=item.getBoundingClientRect();
  const visibleTop=box.top+popup.clientTop,visibleBottom=visibleTop+popup.clientHeight;
  return {inside:popup.contains(item)&&top>=visibleTop-1&&bottom<=visibleBottom+1,
   inViewport:top>=0&&bottom<=innerHeight,scrollable:popup.scrollHeight>popup.clientHeight,
   popupScrollTop:popup.scrollTop,pageX:scrollX,pageY:scrollY};
 });
 const initial=await menuGeometry();
 expect(initial).toMatchObject({inside:true,inViewport:true,scrollable:true,popupScrollTop:0});
 let previousScrollTop=initial.popupScrollTop;
 const visiblyFocused=async(item,down)=>{
  await expect(item).toBeFocused();
  const geometry=await menuGeometry();
  expect(geometry).toMatchObject({inside:true,inViewport:true,pageX:initial.pageX,pageY:initial.pageY});
  if(down)expect(geometry.popupScrollTop).toBeGreaterThan(previousScrollTop);
  else expect(geometry.popupScrollTop).toBeLessThan(previousScrollTop);
  previousScrollTop=geometry.popupScrollTop;
 };
 await page.keyboard.press("End");
 await visiblyFocused(tasks,true);
 await page.keyboard.press("Home");
 await visiblyFocused(bold,false);
 await page.keyboard.press("ArrowUp");
 await visiblyFocused(tasks,true);
 await page.keyboard.press("ArrowDown");
 await visiblyFocused(bold,false);
 await page.keyboard.press("Escape");
 await expect(format).toBeFocused();
 await page.keyboard.press("ArrowUp");
 await visiblyFocused(tasks,true);
 await page.keyboard.press("Escape");
 await expect(format).toBeFocused();
 await page.keyboard.press("Escape");
 await expect(surface).toBeFocused();
 expect(await state()).toEqual(before);
 expect(await page.evaluate(()=>window.sharedV2.errors)).toEqual([]);
});

test.describe("on-screen keyboard",()=>{
 test.use({viewport:{width:390,height:844}});
 test("the caret stays visible when the viewport shrinks for a keyboard",async({page})=>{
  await open(page,"/");
  // Grow the document past one screen, then put the caret at the end of the last paragraph.
  await page.evaluate(async()=>{
   const {sdk}=window,content=JSON.parse(sdk.editor.view().documentJson);
   sdk.dispose();
   content.root.children.push(...Array.from({length:40},(_,index)=>({kind:"element",type:"breditor/paragraph",entityId:null,
    properties:{"breditor/block-id":`tall-${index}`},children:[{kind:"text",text:`Line ${index} of a long mobile document.`,formats:[]}]})));
   const editor=await sdk.openLocalEditor({host:document.querySelector("#editor"),initial:{kind:"document",documentJson:JSON.stringify(content)}});
   window.mobile={editor};
   editor.focus();
   editor.execute({kind:"setSelection",selection:sdk.range("tall-39",`Line 39 of a long mobile document.`.length)});
   document.querySelector('[data-rich-text="tall-39"]').scrollIntoView({block:"end"});
  });
  // A software keyboard takes roughly half the screen; emulate it by shrinking the viewport.
  await page.setViewportSize({width:390,height:420});
  await page.keyboard.type("Keyboard");
  const caret=await page.evaluate(()=>{
   const selection=getSelection(),range=selection.rangeCount?selection.getRangeAt(0):null;
   const rect=range?.getClientRects()[0]??range?.startContainer.parentElement?.getBoundingClientRect();
   const view=visualViewport??{offsetTop:0,height:innerHeight};
   return rect?{top:rect.top,bottom:rect.bottom,viewTop:view.offsetTop,viewBottom:view.offsetTop+view.height}:null;
  });
  expect(caret).not.toBeNull();
  expect(caret.top).toBeGreaterThanOrEqual(caret.viewTop-1);
  expect(caret.bottom).toBeLessThanOrEqual(caret.viewBottom+1);
  expect(await page.evaluate(()=>window.mobile.editor.view().documentJson.includes("Keyboard"))).toBe(true);
 });
 test("the caret stays visible at the end of a paragraph taller than the shrunken viewport",async({page})=>{
  await open(page,"/");
  const text="A long paragraph keeps going on a narrow phone screen. ".repeat(60).trimEnd();
  await page.evaluate(async text=>{
   const {sdk}=window,content=JSON.parse(sdk.editor.view().documentJson);
   sdk.dispose();
   content.root.children.push({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"tall"},
    children:[{kind:"text",text,formats:[]}]});
   const editor=await sdk.openLocalEditor({host:document.querySelector("#editor"),initial:{kind:"document",documentJson:JSON.stringify(content)}});
   window.mobile={editor};
   editor.focus();
   editor.execute({kind:"setSelection",selection:sdk.range("tall",text.length)});
  },text);
  await page.setViewportSize({width:390,height:420});
  await page.keyboard.type("End");
  const caret=await page.evaluate(()=>{
   const range=getSelection().getRangeAt(0),rect=range.getClientRects()[0]??range.getBoundingClientRect();
   const view=visualViewport??{offsetTop:0,height:innerHeight};
   return {top:rect.top,bottom:rect.bottom,viewTop:view.offsetTop,viewBottom:view.offsetTop+view.height};
  });
  expect(caret.top).toBeGreaterThanOrEqual(caret.viewTop-1);
  expect(caret.bottom).toBeLessThanOrEqual(caret.viewBottom+1);
 });
});
