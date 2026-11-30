import {test,expect} from "@playwright/test";
// Native inline drag-and-drop (docs/INLINE_DRAG.md) in the shared editor, driven by a real mouse drag against two
// real Rust/Wasm shared writers. One drop is ONE guarded shared batch: both peers converge on the moved text and one
// writer-local Undo reverts exactly the move, keeping the peer's concurrent edit (selective history).
test.beforeEach(async({page})=>{
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const {fixture}=await import("/standard-inline-fixture.mjs"),shared=fixture(window.sharedTools,false,true);
  const point=(block,offset)=>({block,offset:String(offset),affinity:"after"}),replace=(core,block,start,end,text)=>core.dispatch({commands:[{kind:"replace_text_range",data:{anchor:point(block,start),focus:point(block,end),runs:[{text,formats:[]}]}}]});
  const find=(node,block)=>node.properties?.["breditor/block-id"]===block?node:(node.children??[]).map(child=>find(child,block)).find(Boolean);
  const text=(core,block)=>find(JSON.parse(core.documentJson()).root,block).children.filter(child=>child.kind==="text").map(child=>child.text).join("");
  // Longer words than the native fixture's ("a🙂b", "xy🙂") so a pointer can grab and aim at them in every engine.
  replace(shared.a,"p",0,text(shared.a,"p").length,"Drag these words");replace(shared.a,"caption",0,text(shared.a,"caption").length,"Caption end");
  await shared.synchronize();
  for(const host of ["#a","#b"])document.querySelector(host).style.cssText="display:block;width:640px;margin:24px";
  window.drag={...shared,point,text,replace,texts:core=>({p:text(core,"p"),caption:text(core,"caption")}),depth:core=>core.view().undoDepth,
   /** Select [start,end) of a block in a pane and return the viewport centre of the selected text. */
   select:(side,block,start,end)=>{const view=side==="a"?shared.da:shared.db;view.surface.querySelector(`[data-rich-text="${block}"]`).scrollIntoView({block:"center"});view.select({kind:"text",anchor:point(block,start),focus:point(block,end)});view.focus();const box=window.getSelection().getRangeAt(0).getBoundingClientRect();return {x:box.left+box.width/2,y:box.top+box.height/2};},
   /** Viewport position just inside the end of a block's text, or left of the character at `offset`. */
   at:(side,block,offset)=>{const walker=document.createTreeWalker(document.querySelector(`#${side} [data-rich-text="${block}"]`),NodeFilter.SHOW_TEXT),nodes=[];for(let node=walker.nextNode();node;node=walker.nextNode())nodes.push(node);
    const range=document.createRange(),last=nodes.at(-1);if(offset===undefined){range.setStart(last,last.length-1);range.setEnd(last,last.length);const box=range.getBoundingClientRect();return {x:box.right-1,y:box.top+box.height/2};}
    range.setStart(nodes[0],offset);range.setEnd(nodes[0],offset+1);const box=range.getBoundingClientRect();return {x:box.left+1,y:box.top+box.height/2};}};
 });
});
async function dragTo(page,from,to){
 await page.mouse.move(from.x,from.y);await page.mouse.down();
 // Chromium on macOS starts a text-selection drag only after the press is held (its text drag delay).
 await page.waitForTimeout(300);
 await page.mouse.move(from.x+8,from.y,{steps:3});
 await page.mouse.move(to.x,to.y,{steps:8});
}

test("dragging selected text moves it as one shared batch: both peers converge and one Undo reverts the move",async({page})=>{
 const before=await page.evaluate(()=>({doc:window.drag.a.documentJson(),depth:window.drag.depth(window.drag.a),peer:window.drag.depth(window.drag.b)}));
 const from=await page.evaluate(()=>window.drag.select("a","p",0,5)),to=await page.evaluate(()=>window.drag.at("a","caption"));
 await dragTo(page,from,to);
 const cursor=page.locator("#a .breditor-text-drop-cursor");
 await expect(cursor).toHaveAttribute("data-state","valid");await expect(cursor).toHaveAttribute("aria-hidden","true");await expect(cursor).toHaveAttribute("inert","");
 await page.mouse.up();
 await expect.poll(()=>page.evaluate(()=>window.drag.text(window.drag.a,"p"))).toBe("these words");
 await expect(cursor).toBeHidden();
 const moved=await page.evaluate(async()=>{const t=window.drag;await t.synchronize();return {a:t.texts(t.a),b:t.texts(t.b),equal:t.a.documentJson()===t.b.documentJson(),depth:t.depth(t.a),peer:t.depth(t.b),selection:t.a.view().selection,surface:t.db.surface.querySelector('[data-rich-text="caption"]').textContent};});
 // The pointer sits just inside the last character, so the drop resolves before or after it.
 expect(moved.a.p).toBe("these words");expect(moved.a.caption.replace("Drag ","")).toBe("Caption end");expect(moved.a.caption).toContain("Drag ");
 expect(moved.b).toEqual(moved.a);expect(moved.equal).toBe(true);expect(moved.surface).toBe(moved.a.caption);
 // One writer-local history group on A; B's history is untouched.
 expect(moved.depth).toBe(before.depth+1);expect(moved.peer).toBe(before.peer);
 expect(moved.selection.anchor.block).toBe("caption");expect(Number(moved.selection.focus.offset)-Number(moved.selection.anchor.offset)).toBe(5);
 // One Undo reverts the whole move (delete and insert) on both peers.
 const undone=await page.evaluate(async()=>{const t=window.drag;t.a.undo();await t.synchronize();return {a:t.a.documentJson(),b:t.b.documentJson(),texts:t.texts(t.b),depth:t.depth(t.a),errors:t.errors};});
 expect(undone).toEqual({a:before.doc,b:before.doc,texts:{p:"Drag these words",caption:"Caption end"},depth:before.depth,errors:[]});
});

test("a drag in the second pane converges and its Undo keeps the peer's concurrent edit",async({page})=>{
 const from=await page.evaluate(()=>window.drag.select("b","caption",0,8)),to=await page.evaluate(()=>window.drag.at("b","p"));
 // A edits the same paragraph offline before B's drop reaches it.
 await page.evaluate(()=>window.drag.replace(window.drag.a,"p",0,0,">> "));
 await dragTo(page,from,to);await page.mouse.up();
 await expect.poll(()=>page.evaluate(()=>window.drag.text(window.drag.b,"caption"))).toBe("end");
 const merged=await page.evaluate(async()=>{const t=window.drag;await t.synchronize();return {a:t.texts(t.a),b:t.texts(t.b),equal:t.a.documentJson()===t.b.documentJson()};});
 expect(merged.equal).toBe(true);expect(merged.b).toEqual(merged.a);
 expect(merged.a.caption).toBe("end");expect(merged.a.p.replace("Caption ","")).toBe(">> Drag these words");
 const undone=await page.evaluate(async()=>{const t=window.drag;t.b.undo();await t.synchronize();return {a:t.texts(t.a),b:t.texts(t.b),equal:t.a.documentJson()===t.b.documentJson(),errors:t.errors};});
 expect(undone).toEqual({a:{p:">> Drag these words",caption:"Caption end"},b:{p:">> Drag these words",caption:"Caption end"},equal:true,errors:[]});
});

test("a drop inside the dragged range publishes nothing to either peer",async({page})=>{
 const before=await page.evaluate(()=>({doc:window.drag.a.documentJson(),depth:window.drag.depth(window.drag.a)}));
 const from=await page.evaluate(()=>window.drag.select("a","p",0,10)),inside=await page.evaluate(()=>window.drag.at("a","p",7));
 await dragTo(page,{x:from.x-12,y:from.y},inside);
 await expect(page.locator("#a .breditor-text-drop-cursor")).toHaveAttribute("data-drop-rejected","inside_source");
 await page.mouse.up();
 expect(await page.evaluate(async()=>{const t=window.drag;await t.synchronize();return {a:t.a.documentJson(),b:t.b.documentJson(),depth:t.depth(t.a),errors:t.errors};})).toEqual({a:before.doc,b:before.doc,depth:before.depth,errors:[]});
});
