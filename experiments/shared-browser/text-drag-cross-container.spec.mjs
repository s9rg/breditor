import {test,expect} from "@playwright/test";
// A multi-block text drag that crosses containers (the tail of a quote and the start of the paragraph after it) is a
// MOVE on owners with `general_text_drop_version() === "2"`: one guarded shared batch and one writer-local Undo
// step. Both boundary blocks are trimmed in place, the moved content lands at the drop point, the peer converges,
// and Undo restores the source while keeping a concurrent peer edit. Real mouse drags against two Rust/Wasm writers.
test.beforeEach(async({page})=>{
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const {structuralFixture,paragraph}=await import("/structural-fixture.mjs"),shared=window.sharedTools;
  const quote={kind:"element",type:"breditor/blockquote",entityId:null,properties:{"breditor/block-id":"Q"},children:[paragraph("q1","Quoted first line"),paragraph("q2","Quoted tail words")]};
  const t=structuralFixture(shared,{children:[paragraph("x","Drop the moved words here"),quote,paragraph("y","After the quote ends")]});
  for(const host of ["#a","#b"])document.querySelector(host).style.cssText="display:block;width:640px;margin:24px";
  // A selection across containers is a general range: Copy, Delete and drag need general range editing.
  if(!t.a.enableGeneralRanges()||!t.b.enableGeneralRanges())throw Error("general ranges unavailable");
  const publications=[];let last=t.a.documentJson();
  t.a.subscribe(event=>{const doc=event.view.documentJson;if(doc!==last){publications.push(event.source);last=doc;}});
  const all=core=>{const walk=node=>node.kind==="text"?node.text:(node.children??[]).map(walk).join("");return walk(JSON.parse(core.documentJson()).root);};
  /** Viewport centre of `[start,end)` in a block of pane A. */
  const rect=(block,start,end)=>{const element=document.querySelector(`#a [data-rich-text="${block}"]`),node=document.createTreeWalker(element,NodeFilter.SHOW_TEXT).nextNode(),range=document.createRange();range.setStart(node,start);range.setEnd(node,end);const box=range.getBoundingClientRect();return {x:box.left+box.width/2,y:box.top+box.height/2};};
  window.drag={...t,publications,all,rect,depth:core=>core.view().undoDepth,
   select(){const point=(block,offset)=>({block,offset:String(offset),affinity:"after"});document.querySelector('#a [data-rich-text="q2"]').scrollIntoView({block:"center"});t.da.select({kind:"text",anchor:point("q2",7),focus:point("y",5)});t.da.focus();return rect("q2",7,11);}};
 });
});
async function dragTo(page,from,to){
 await page.mouse.move(from.x,from.y);await page.mouse.down();
 // Chromium on macOS starts a text-selection drag only after the press is held (its text drag delay).
 await page.waitForTimeout(300);
 await page.mouse.move(from.x+8,from.y,{steps:3});
 await page.mouse.move(to.x,to.y,{steps:8});
}

test("a cross-container drag moves the text: one shared batch, peers converge, one Undo restores it",async({page})=>{
 const before=await page.evaluate(()=>({doc:window.drag.a.documentJson(),depth:window.drag.depth(window.drag.a),letters:[...window.drag.all(window.drag.a)].sort().join("")}));
 const from=await page.evaluate(()=>window.drag.select());
 // Just before " here" in "Drop the moved words here", a clear word boundary.
 const to=await page.evaluate(()=>{const p=window.drag.rect("x",20,21);return {x:p.x-3,y:p.y};});
 await dragTo(page,from,to);
 const cursor=page.locator("#a .breditor-text-drop-cursor");
 // A version 1 owner refuses this move as `source`; version 2 offers it.
 await expect(cursor).toHaveAttribute("data-state","valid");await expect(cursor).not.toHaveAttribute("data-drop-rejected",/.*/);
 await page.mouse.up();
 await expect.poll(()=>page.evaluate(()=>window.drag.textOf(window.drag.a,"q2"))).toBe("Quoted ");
 const after=await page.evaluate(async()=>{const t=window.drag;await t.synchronize();
  return {q2:t.textOf(t.a,"q2"),y:t.textOf(t.a,"y"),x:t.textOf(t.a,"x"),outline:t.outline(t.a),peer:t.outline(t.b),publications:t.publications,depth:t.depth(t.a),letters:[...t.all(t.a)].sort().join(""),errors:t.errors};});
 expect(after.q2).toBe("Quoted ");expect(after.y).toBe(" the quote ends");
 // The quote's tail arrives as a fresh quote, and "After" starts the fresh suffix of the split target.
 expect(after.x).toBe("Drop the moved words");
 expect(after.outline).toMatch(/\[paragraph#x\['Drop the moved words'\],blockquote#[^[]+\[paragraph#[^[]+\['tail words'\]\],paragraph#[^[]+\['After here'\],blockquote#Q/);
 expect(after.peer).toBe(after.outline);
 expect(after.publications).toEqual(["local"]);expect(after.depth).toBe(before.depth+1);
 expect(after.letters).toBe(before.letters);expect(after.errors).toEqual([]);
 const undone=await page.evaluate(async()=>{const t=window.drag;t.a.undo();await t.synchronize();return {a:t.a.documentJson(),b:t.b.documentJson()};});
 expect(undone.a).toBe(before.doc);expect(undone.b).toBe(before.doc);
});

test("Undo of a cross-container move keeps the peer's concurrent edits to both trimmed blocks",async({page})=>{
 // The peer edits both boundary blocks before it sees the move.
 await page.evaluate(()=>{const t=window.drag,at=(block,offset)=>({block,offset:String(offset),affinity:"after"});
  t.b.dispatch({commands:[{kind:"replace_text_range",data:{anchor:at("q1",0),focus:at("q1",0),runs:[{text:"Peer ",formats:[]}]}}]});
  t.b.dispatch({commands:[{kind:"replace_text_range",data:{anchor:at("y",20),focus:at("y",20),runs:[{text:"!",formats:[]}]}}]});});
 const from=await page.evaluate(()=>window.drag.select());
 const to=await page.evaluate(()=>{const p=window.drag.rect("x",20,21);return {x:p.x-3,y:p.y};});
 await dragTo(page,from,to);await expect(page.locator("#a .breditor-text-drop-cursor")).toHaveAttribute("data-state","valid");await page.mouse.up();
 await expect.poll(()=>page.evaluate(()=>window.drag.textOf(window.drag.a,"q2"))).toBe("Quoted ");
 const merged=await page.evaluate(async()=>{const t=window.drag;await t.synchronize();return {q1:t.textOf(t.a,"q1"),y:t.textOf(t.a,"y"),same:t.a.documentJson()===t.b.documentJson()};});
 expect(merged).toEqual({q1:"Peer Quoted first line",y:" the quote ends!",same:true});
 const undone=await page.evaluate(async()=>{const t=window.drag;t.a.undo();await t.synchronize();return {q1:t.textOf(t.a,"q1"),q2:t.textOf(t.a,"q2"),y:t.textOf(t.a,"y"),x:t.textOf(t.a,"x"),same:t.a.documentJson()===t.b.documentJson(),errors:t.errors};});
 expect(undone).toEqual({q1:"Peer Quoted first line",q2:"Quoted tail words",y:"After the quote ends!",x:"Drop the moved words here",same:true,errors:[]});
});
