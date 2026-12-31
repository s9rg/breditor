import {test as base,expect,devices} from "@playwright/test";
// Chromium uses trusted touch input through CDP. Firefox and WebKit use trusted taps
// for selection and DOM touch-pointer events for the drag, against the same Rust/Wasm owner.
// Owner decision 2026-12-08: touch is qualified with Playwright device emulation, so each engine's page runs
// under a mobile device profile where one exists: Chromium as Android (Pixel 7) and WebKit as iOS (iPhone 15),
// with their mobile user agent, touch, isMobile and device scale factor. Firefox has no mobile emulation and
// keeps a desktop touch context. A physical-device check is on the release checklist (docs/V1_RELEASE_PLAN.md).
// A tall viewport keeps the whole demo document on screen, so drop points need no scrolling.
const profiles={chromium:"Pixel 7",webkit:"iPhone 15"};
const test=base.extend({page:async({browser,browserName,baseURL},use)=>{
 const name=profiles[browserName],{defaultBrowserType:_,viewport,...device}=name?devices[name]:{viewport:{width:1280}};
 const context=await browser.newContext({...device,hasTouch:true,baseURL,viewport:{width:viewport.width,height:4000}});
 const page=await context.newPage();
 try{await use(page);}finally{await context.close();}
}});
test("the touch page runs under the engine's mobile device profile",async({page,browserName})=>{
 const facts=await page.evaluate(()=>({points:navigator.maxTouchPoints,agent:navigator.userAgent,width:innerWidth}));
 // Chromium emulates an Android phone with touch points; WebKit an iPhone (its macOS build reports no touch
 // points, so the drags below use touch-pointer events); Firefox keeps a desktop touch context.
 if(browserName==="chromium"){expect(facts.agent).toContain("Android");expect(facts.points).toBeGreaterThan(0);}
 if(browserName==="webkit"){expect(facts.agent).toContain("iPhone");expect(facts.width).toBe(393);}
});
const top=page=>page.evaluate(()=>JSON.parse(window.demo.editor.view().documentJson).root.children.map(node=>node.properties["breditor/block-id"]));
const undoDepth=page=>page.evaluate(()=>window.demo.editor.view().undoDepth);
const centre=box=>({x:box.x+box.width/2,y:box.y+box.height/2});
async function touchDrag(page,browserName,from,to,{hold=600,steps=8}={}){
 const cdp=browserName==="chromium"?await page.context().newCDPSession(page):null;
 const send=cdp
  ?(type,point)=>cdp.send("Input.dispatchTouchEvent",{type,touchPoints:point?[{x:point.x,y:point.y,id:1}]:[]})
  :(type,point)=>page.evaluate(({type,point})=>{
   const pointerType={touchStart:"pointerdown",touchMove:"pointermove",touchEnd:"pointerup",touchCancel:"pointercancel"}[type];
   const target=type==="touchStart"?document.elementFromPoint(point.x,point.y):window;
   if(type==="touchStart"&&!target?.closest(".breditor-block-drag-handle"))throw new Error("Touch must begin on the drag handle");
   target.dispatchEvent(new PointerEvent(pointerType,{
    pointerType:"touch",pointerId:1,isPrimary:true,bubbles:true,cancelable:true,
    clientX:point?.x??0,clientY:point?.y??0,button:type==="touchMove"?-1:0,
    buttons:type==="touchStart"||type==="touchMove"?1:0,
   }));
  },{type,point});
 await send("touchStart",from);await page.waitForTimeout(hold);
 for(let step=1;step<=steps;step++)await send("touchMove",{x:from.x+(to.x-from.x)*step/steps,y:from.y+(to.y-from.y)*step/steps});
 const finish=async(type)=>{try{await send(type);}finally{await cdp?.detach();}};
 return {end:()=>finish("touchEnd"),cancel:()=>finish("touchCancel")};
}
test.beforeEach(async({page})=>{
 await page.goto("/demo",{waitUntil:"commit"});await expect(page.locator("#ready")).toHaveText("Ready — real Rust/Wasm editor");
});

test("a long press on the handle drags one block as one retained-ID Undo step",async({page,browserName})=>{
 const initial=await top(page),depth=await undoDepth(page);
 const intro=page.locator('[data-rich-block="demo-intro"]'),heading=page.locator('[data-rich-block="demo-heading"]');
 await intro.tap({position:{x:20,y:8}});
 const handle=page.locator(".breditor-block-drag-handle");await expect(handle).toBeVisible();
 // Size from the element's own DOMRect: in Firefox, locator.boundingBox() subtracts single-precision quad corners
 // (Page.getContentQuads), so a 44 px handle can read 44 - 2^-14. boundingBox() still gives the touch position.
 const size=await handle.evaluate(element=>{const rect=element.getBoundingClientRect();return {width:rect.width,height:rect.height};});
 expect(size.width).toBeGreaterThanOrEqual(44);expect(size.height).toBeGreaterThanOrEqual(44);
 const box=await handle.boundingBox();
 const to=await heading.boundingBox(),drag=await touchDrag(page,browserName,centre(box),{x:to.x+to.width/2,y:to.y+4});
 await expect(page.locator(".breditor-block-drag")).toHaveAttribute("data-dragging","");
 await expect(page.locator(".breditor-block-drop-indicator")).toHaveAttribute("data-state","valid");
 await drag.end();
 await expect.poll(()=>top(page)).toEqual(["demo-intro","demo-heading",...initial.slice(2)]);
 expect(await undoDepth(page)).toBe(depth+1);
 await page.evaluate(()=>window.demo.editor.execute({kind:"undo"}));await expect.poll(()=>top(page)).toEqual(initial);
});

test("a short touch on the handle or a touch cancel publishes nothing",async({page,browserName})=>{
 const intro=page.locator('[data-rich-block="demo-intro"]'),heading=page.locator('[data-rich-block="demo-heading"]');
 await intro.tap({position:{x:20,y:8}});
 // The browser publishes the caret from the tap asynchronously. Start the
 // cancellation check once the editor has accepted that initial selection.
 await expect.poll(()=>page.evaluate(()=>window.demo.editor.view().selection?.focus?.block)).toBe("demo-intro");
 const revision=await page.evaluate(()=>window.demo.editor.view().revision);
 const box=await page.locator(".breditor-block-drag-handle").boundingBox(),to=await heading.boundingBox();
 const quick=await touchDrag(page,browserName,centre(box),{x:to.x+to.width/2,y:to.y+4},{hold:50});await quick.end();
 await expect(page.locator(".breditor-block-drag")).not.toHaveAttribute("data-dragging","");
 expect(await page.evaluate(()=>window.demo.editor.view().revision)).toBe(revision);
 const held=await touchDrag(page,browserName,centre(box),{x:to.x+to.width/2,y:to.y+4});
 await expect(page.locator(".breditor-block-drag")).toHaveAttribute("data-dragging","");
 await held.cancel();await expect(page.locator(".breditor-block-drag")).not.toHaveAttribute("data-dragging","");
 expect(await page.evaluate(()=>window.demo.editor.view().revision)).toBe(revision);
});

test("a selection across sibling blocks moves as one commandGroup and one Undo step",async({page,browserName})=>{
 const initial=await top(page),depth=await undoDepth(page);expect(initial.slice(0,3)).toEqual(["demo-heading","demo-intro","table-block"]);
 const intro=page.locator('[data-rich-block="demo-intro"]'),footer=page.locator('[data-rich-block="demo-footer"]');
 await intro.tap({position:{x:20,y:8}});
 await page.evaluate(()=>window.demo.editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block:"demo-heading",offset:"0",affinity:"after"},focus:{block:"demo-intro",offset:"4",affinity:"after"}}}));
 const handle=page.locator(".breditor-block-drag-handle");await expect(handle).toHaveAttribute("aria-label","Move 2 blocks");
 const box=await handle.boundingBox(),to=await footer.boundingBox(),drag=await touchDrag(page,browserName,centre(box),{x:to.x+to.width/2,y:to.y+2});
 await expect(page.locator(".breditor-block-drop-indicator")).toHaveAttribute("data-state","valid");
 await drag.end();
 await expect.poll(()=>top(page)).toEqual(["table-block","demo-heading","demo-intro",...initial.slice(3)]);
 expect(await undoDepth(page)).toBe(depth+1);
 await page.evaluate(()=>window.demo.editor.execute({kind:"undo"}));await expect.poll(()=>top(page)).toEqual(initial);
});

test("Alt+Shift+ArrowDown moves a selected block range one sibling slot in one Undo step",async({page})=>{
 const initial=await top(page),depth=await undoDepth(page);
 await page.evaluate(()=>{window.demo.editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block:"demo-heading",offset:"0",affinity:"after"},focus:{block:"demo-intro",offset:"4",affinity:"after"}}});window.demo.editor.focus();});
 await page.keyboard.press("Alt+Shift+ArrowDown");
 await expect.poll(()=>top(page)).toEqual(["table-block","demo-heading","demo-intro",...initial.slice(3)]);
 expect(await undoDepth(page)).toBe(depth+1);
 await page.evaluate(()=>window.demo.editor.execute({kind:"undo"}));await expect.poll(()=>top(page)).toEqual(initial);
});

test("a scroll that starts on an image keeps the caret; a finished tap selects the image",async({page,browserName})=>{
 const selection=()=>page.evaluate(()=>window.demo.editor.view().selection);
 await page.locator('[data-rich-block="demo-intro"]').tap({position:{x:20,y:8}});
 await expect.poll(async()=>(await selection())?.kind).toBe("text");
 const before=await selection(),image=page.locator('figure[data-rich-image="image"] img');
 // The page must be able to scroll, so Chromium turns the moving touch into a scroll and cancels the pointer.
 await page.setViewportSize({width:page.viewportSize().width,height:700});
 await image.evaluate(element=>element.scrollIntoView({block:"center"}));
 const from=centre(await image.boundingBox()),scrolled=await page.evaluate(()=>scrollY);
 if(browserName==="chromium"){
  const cdp=await page.context().newCDPSession(page);
  const send=(type,y)=>cdp.send("Input.dispatchTouchEvent",{type,touchPoints:y===undefined?[]:[{x:from.x,y,id:1}]});
  await send("touchStart",from.y);
  expect(await selection()).toEqual(before);
  for(let step=1;step<=8;step++)await send("touchMove",from.y+step*15);
  await send("touchEnd");await cdp.detach();
  await expect.poll(()=>page.evaluate(()=>scrollY)).toBeLessThan(scrolled);
 }else await image.evaluate((element,{x,y})=>{
  for(const type of ["pointerdown","pointercancel"])element.dispatchEvent(new PointerEvent(type,{pointerType:"touch",pointerId:1,isPrimary:true,bubbles:true,cancelable:type==="pointerdown",clientX:x,clientY:y}));
 },from);
 expect(await selection()).toEqual(before);
 await image.tap();
 await expect.poll(selection).toMatchObject({kind:"node",block:"image-block"});
 // The keyboard's typing goes to the selected image, so the editor has the focus.
 expect(await page.evaluate(()=>document.activeElement?.closest("[contenteditable=true]")!==null)).toBe(true);
});

test("a mouse press still selects an image at once",async({page})=>{
 const image=page.locator('figure[data-rich-image="image"] img');await image.scrollIntoViewIfNeeded();
 const at=centre(await image.boundingBox());await page.mouse.move(at.x,at.y);await page.mouse.down();
 expect(await page.evaluate(()=>window.demo.editor.view().selection)).toMatchObject({kind:"node",block:"image-block"});
 await page.mouse.up();
});
