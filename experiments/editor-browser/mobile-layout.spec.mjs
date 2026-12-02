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
  name:control.getAttribute("aria-label")??control.textContent.trim().slice(0,30),width:box.width,height:box.height,left:box.left,right:box.right};}));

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
   expect(boxes.filter(box=>box.left<0||box.right>320.5)).toEqual([]);
   // Only document content may be wider than the viewport (a host opts into scrollable tables);
   // no toolbar, status or other editor chrome may push the page sideways.
   const overflow=await page.evaluate(()=>[...document.querySelectorAll("[data-breditor-rich] *,[data-breditor-shared] *")]
    .filter(element=>!element.closest('[role="textbox"]')&&(element.checkVisibility?.({visibilityProperty:true,contentVisibilityAuto:true})??true)
     &&element.getBoundingClientRect().right>innerWidth+0.5)
    .map(element=>`${element.tagName}.${element.className}`));
   expect(overflow).toEqual([]);
  });
 }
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
