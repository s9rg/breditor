import {test,expect} from "@playwright/test";
// Touch block drag and multi-block range moves on the opt-in local block drag handle, driven by real
// Chromium touch input (CDP Input.dispatchTouchEvent) against the real Rust/Wasm owner. Playwright has
// no touch-move API for Firefox or WebKit, so those engines are skipped here; jsdom covers the shared logic.
// A tall viewport keeps the whole demo document on screen, so drop points need no scrolling.
test.use({hasTouch:true,viewport:{width:1280,height:1800}});
const top=page=>page.evaluate(()=>JSON.parse(window.demo.editor.view().documentJson).root.children.map(node=>node.properties["breditor/block-id"]));
const undoDepth=page=>page.evaluate(()=>window.demo.editor.view().undoDepth);
const centre=box=>({x:box.x+box.width/2,y:box.y+box.height/2});
async function touchDrag(page,from,to,{hold=600,steps=8}={}){
 const cdp=await page.context().newCDPSession(page);
 const send=(type,point)=>cdp.send("Input.dispatchTouchEvent",{type,touchPoints:point?[{x:point.x,y:point.y,id:1}]:[]});
 await send("touchStart",from);await page.waitForTimeout(hold);
 for(let step=1;step<=steps;step++)await send("touchMove",{x:from.x+(to.x-from.x)*step/steps,y:from.y+(to.y-from.y)*step/steps});
 return {end:()=>send("touchEnd"),cancel:()=>send("touchCancel"),cdp};
}
test.beforeEach(async({page,browserName})=>{
 test.skip(browserName!=="chromium","CDP touch input is Chromium-only");
 await page.goto("/demo",{waitUntil:"commit"});await expect(page.locator("#ready")).toHaveText("Ready — real Rust/Wasm editor");
});

test("a long press on the handle drags one block as one retained-ID Undo step",async({page})=>{
 const initial=await top(page),depth=await undoDepth(page);
 const intro=page.locator('[data-rich-block="demo-intro"]'),heading=page.locator('[data-rich-block="demo-heading"]');
 await intro.tap({position:{x:20,y:8}});
 const handle=page.locator(".breditor-block-drag-handle");await expect(handle).toBeVisible();
 const box=await handle.boundingBox();expect(box.width).toBeGreaterThanOrEqual(44);expect(box.height).toBeGreaterThanOrEqual(44);
 const to=await heading.boundingBox(),drag=await touchDrag(page,centre(box),{x:to.x+to.width/2,y:to.y+4});
 await expect(page.locator(".breditor-block-drag")).toHaveAttribute("data-dragging","");
 await expect(page.locator(".breditor-block-drop-indicator")).toHaveAttribute("data-state","valid");
 await drag.end();
 await expect.poll(()=>top(page)).toEqual(["demo-intro","demo-heading",...initial.slice(2)]);
 expect(await undoDepth(page)).toBe(depth+1);
 await page.evaluate(()=>window.demo.editor.execute({kind:"undo"}));await expect.poll(()=>top(page)).toEqual(initial);
});

test("a short touch on the handle or a touch cancel publishes nothing",async({page})=>{
 const intro=page.locator('[data-rich-block="demo-intro"]'),heading=page.locator('[data-rich-block="demo-heading"]');
 await intro.tap({position:{x:20,y:8}});
 // The browser publishes the caret from the tap asynchronously. Start the
 // cancellation check once the editor has accepted that initial selection.
 await expect.poll(()=>page.evaluate(()=>window.demo.editor.view().selection?.focus?.block)).toBe("demo-intro");
 const revision=await page.evaluate(()=>window.demo.editor.view().revision);
 const box=await page.locator(".breditor-block-drag-handle").boundingBox(),to=await heading.boundingBox();
 const quick=await touchDrag(page,centre(box),{x:to.x+to.width/2,y:to.y+4},{hold:50});await quick.end();
 await expect(page.locator(".breditor-block-drag")).not.toHaveAttribute("data-dragging","");
 expect(await page.evaluate(()=>window.demo.editor.view().revision)).toBe(revision);
 const held=await touchDrag(page,centre(box),{x:to.x+to.width/2,y:to.y+4});
 await expect(page.locator(".breditor-block-drag")).toHaveAttribute("data-dragging","");
 await held.cancel();await expect(page.locator(".breditor-block-drag")).not.toHaveAttribute("data-dragging","");
 expect(await page.evaluate(()=>window.demo.editor.view().revision)).toBe(revision);
});

test("a selection across sibling blocks moves as one commandGroup and one Undo step",async({page})=>{
 const initial=await top(page),depth=await undoDepth(page);expect(initial.slice(0,3)).toEqual(["demo-heading","demo-intro","table-block"]);
 const intro=page.locator('[data-rich-block="demo-intro"]'),footer=page.locator('[data-rich-block="demo-footer"]');
 await intro.tap({position:{x:20,y:8}});
 await page.evaluate(()=>window.demo.editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block:"demo-heading",offset:"0",affinity:"after"},focus:{block:"demo-intro",offset:"4",affinity:"after"}}}));
 const handle=page.locator(".breditor-block-drag-handle");await expect(handle).toHaveAttribute("aria-label","Move 2 blocks");
 const box=await handle.boundingBox(),to=await footer.boundingBox(),drag=await touchDrag(page,centre(box),{x:to.x+to.width/2,y:to.y+2});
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
