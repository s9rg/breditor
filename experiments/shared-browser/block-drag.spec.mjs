import {test,expect} from "@playwright/test";
// Opt-in shared block drag handle (mountSharedBlockDrag) over two real Rust/Wasm shared writers, driven by real
// pointer and keyboard input. Every accepted move is ONE guarded `move_block` publication that moves the retained
// block ID (never copy/delete), the peer converges on it, and one writer-local Undo reverts exactly that move while
// keeping a concurrent peer edit. Refused moves publish nothing.
test.beforeEach(async({page})=>{
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const {structuralFixture,paragraph}=await import("/structural-fixture.mjs"),shared=window.sharedTools;
  const t=structuralFixture(shared,{children:[paragraph("one","First block"),paragraph("two","Second block"),paragraph("three","Third block")]});
  for(const host of ["#a","#b"])document.querySelector(host).style.cssText="display:block;width:640px;margin:24px 24px 24px 64px";
  const publications=[],rejections=[];let last=t.a.documentJson();
  t.a.subscribe(event=>{const doc=event.view.documentJson;if(doc!==last){publications.push(event.source);last=doc;}});
  // This fixture checks ordering and publication. Edge scrolling can move a measured target during the drag.
  const drag=shared.mountSharedBlockDrag(t.da,{autoScroll:false,onReject:event=>rejections.push(event)});
  const order=core=>JSON.parse(core.documentJson()).root.children.map(node=>node.properties["breditor/block-id"]);
  window.dragTest={...t,drag,publications,rejections,order,depth:core=>core.view().undoDepth};
 });
});

test("dragging the handle is one move_block publication: retained IDs, the peer converges, one Undo reverts it",async({page})=>{
 const depth=await page.evaluate(()=>window.dragTest.depth(window.dragTest.a));
 const three=page.locator('#a [data-rich-block="three"]'),one=page.locator('#a [data-rich-block="one"]');
 // Bring the first editor into view before measuring the pointer positions.
 await page.evaluate(()=>document.querySelector("#a").scrollIntoView({block:"start"}));
 await three.hover();const handle=page.locator(".breditor-block-drag-handle");await expect(handle).toBeVisible();
 expect(await page.evaluate(()=>window.dragTest.drag.activeBlock())).toBe("three");
 const from=await handle.boundingBox(),to=await one.boundingBox();
 await page.mouse.move(from.x+from.width/2,from.y+from.height/2);await page.mouse.down();
 await page.mouse.move(to.x+to.width/2,to.y+4,{steps:8});
 await expect(page.locator(".breditor-block-drop-indicator")).toHaveAttribute("data-state","valid");
 await expect.poll(()=>one.evaluate(block=>{
  const indicator=block.ownerDocument.querySelector(".breditor-block-drop-indicator");
  return Math.abs(indicator.getBoundingClientRect().top-block.getBoundingClientRect().top);
 })).toBeLessThan(2);
 await page.mouse.up();
 await expect.poll(()=>page.evaluate(()=>window.dragTest.order(window.dragTest.a))).toEqual(["three","one","two"]);
 const after=await page.evaluate(async()=>{const t=window.dragTest;await t.synchronize();
  return {publications:t.publications,depth:t.depth(t.a),peer:t.order(t.b),text:t.textOf(t.b,"three"),errors:t.errors,rejections:t.rejections.length};});
 expect(after).toEqual({publications:["local"],depth:depth+1,peer:["three","one","two"],text:"Third block",errors:[],rejections:0});
 await page.evaluate(async()=>{const t=window.dragTest;t.a.undo();await t.synchronize();});
 expect(await page.evaluate(()=>[window.dragTest.order(window.dragTest.a),window.dragTest.order(window.dragTest.b)])).toEqual([["one","two","three"],["one","two","three"]]);
});

test("Alt+Shift+ArrowUp moves the caret's block; Undo keeps the peer's concurrent edit",async({page})=>{
 await page.evaluate(()=>{const t=window.dragTest;t.da.select(t.caret("two",3));t.da.surface.focus();});
 await page.keyboard.press("Alt+Shift+ArrowUp");
 await expect.poll(()=>page.evaluate(()=>window.dragTest.order(window.dragTest.a))).toEqual(["two","one","three"]);
 const state=await page.evaluate(async()=>{const t=window.dragTest;
  // The peer types into a block the move did not touch before it sees the move.
  t.b.dispatch({commands:[{kind:"replace_text_range",data:{anchor:{block:"three",offset:"0",affinity:"after"},focus:{block:"three",offset:"0",affinity:"after"},runs:[{text:"Peer ",formats:[]}]}}]});
  await t.synchronize();const merged={a:t.order(t.a),b:t.order(t.b),three:t.textOf(t.a,"three")};
  t.a.undo();await t.synchronize();
  return {merged,undone:{a:t.order(t.a),b:t.order(t.b),three:t.textOf(t.b,"three")},selection:t.a.view().selection?.focus?.block,errors:t.errors};});
 expect(state).toEqual({merged:{a:["two","one","three"],b:["two","one","three"],three:"Peer Third block"},
  undone:{a:["one","two","three"],b:["one","two","three"],three:"Peer Third block"},selection:"two",errors:[]});
});

test("refused moves publish nothing: a no-op target, an unknown block and a cyclic native move",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.dragTest,revision=t.a.view().revision,depth=t.depth(t.a);
  const self=t.drag.move("two",{anchor:"two",side:"before"}),unknown=t.drag.move("missing",{anchor:"one",side:"before"});
  let native="accepted";try{t.a.dispatch({commands:[{kind:"move_block",data:{block:"one",parent:"one",before:null}}]});}catch(error){native=/move_block rejected \(([a-z_]+)\)/.exec(String(error?.message??error))?.[1]??"other";}
  return {self,unknown,native,same:t.a.view().revision===revision,depth:t.depth(t.a)-depth,publications:t.publications.length};});
 expect(result).toEqual({self:false,unknown:false,native:expect.stringMatching(/^(cyclic|invalid_target)$/),same:true,depth:0,publications:0});
});
