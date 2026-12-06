// Real-key checks for the editing keys added together: double-Enter code exit, Backspace at the start
// of a quote, Ctrl/Cmd+\ Clear formatting, column-preserving Up/Down into a table, and the multi-block
// Enter/Backspace keys in task items. Each runs in the local and shared installed editors.
import {test,expect} from "@playwright/test";

const ids=node=>(node?.children??[]).filter(child=>child.kind==="element").map(child=>child.properties["breditor/block-id"]);
const text=node=>(node?.children??[]).filter(child=>child.kind==="text").map(child=>child.text).join("");

// code-exit.html: window.codeExit; select(range(block,start,end)); node(id); history(redo)
async function codePage(page,mode){
 await page.goto(`/code-exit.html?mode=${mode}`);await expect(page.locator("#ready")).toHaveText("Ready");
 return {
  doc:()=>page.evaluate(()=>window.codeExit.a.view().documentJson),
  root:()=>page.evaluate(()=>JSON.parse(window.codeExit.a.view().documentJson).root),
  node:id=>page.evaluate(id=>window.codeExit.node(id),id),
  caret:(block,offset)=>page.evaluate(({block,offset})=>{const t=window.codeExit;t.select(t.range(block,offset));t.a.focus();},{block,offset}),
  view:()=>page.evaluate(()=>{const v=window.codeExit.a.view();return {selection:v.selection,undo:v.undoDepth};}),
  undo:()=>page.evaluate(()=>window.codeExit.history()),
  redo:()=>page.evaluate(()=>window.codeExit.history(true)),
  errors:()=>page.evaluate(()=>window.codeExit.errors),
 };
}
// selection-formatting.html: window.coverage; select(range(a,x,b,y)); node(id); history(redo)
async function coveragePage(page,mode){
 await page.goto(`/selection-formatting.html?mode=${mode}`);await expect(page.locator("#ready")).toHaveText("Ready");
 return {
  doc:()=>page.evaluate(()=>window.coverage.a.view().documentJson),
  root:()=>page.evaluate(()=>JSON.parse(window.coverage.a.view().documentJson).root),
  node:id=>page.evaluate(id=>window.coverage.node(id),id),
  select:(a,x,b=a,y=x)=>page.evaluate(({a,x,b,y})=>{const t=window.coverage;t.select(t.range(a,x,b,y));},{a,x,b,y}),
  focus:()=>page.evaluate(()=>{const s=window.coverage.a.view().selection;return s?.kind==="text"?{block:s.focus.block,offset:s.focus.offset}:s;}),
  undo:()=>page.evaluate(()=>window.coverage.history()),
  errors:()=>page.evaluate(()=>window.coverage.errors),
 };
}

for(const mode of ["local","shared"]){
 test(`${mode} double Enter at the end of code leaves it, dropping the blank line, in one Undo step`,async({page})=>{
  const t=await codePage(page,mode);
  for(const [block,parent] of [["code-root",null],["code-quote","quote"]]){
   const original=text(await t.node(block)),length=original.length;
   await t.caret(block,length);await page.keyboard.press("Enter");
   expect(text(await t.node(block))).toBe(`${original}\n`);
   const blank=await t.doc(),depth=(await t.view()).undo;
   await page.keyboard.press("Enter");
   const after=await t.view(),fresh=after.selection.focus.block;
   expect(text(await t.node(block))).toBe(original);
   expect(after.undo).toBe(depth+1);
   expect(after.selection.focus.offset).toBe("0");
   const siblings=ids(parent?await t.node(parent):await t.root());
   expect(siblings[siblings.indexOf(block)+1]).toBe(fresh);
   expect((await t.node(fresh)).type).toBe("breditor/paragraph");
   // Typing lands in the new paragraph, not in the code.
   await page.keyboard.type("Z");expect(text(await t.node(fresh))).toBe("Z");expect(text(await t.node(block))).toBe(original);
   await t.undo();await t.undo();expect(await t.doc()).toBe(blank);
   await t.undo();expect(text(await t.node(block))).toBe(original);
  }
  // A blank line in the middle of code keeps inserting LF.
  await t.caret("code-root",4);await page.keyboard.press("Enter");expect(text(await t.node("code-root"))).toBe("a🙂\r\n\n\tb");
  expect(await t.errors()).toEqual([]);
 });

 test(`${mode} Backspace at the start of a quote lifts its first block, and unwraps a one-block quote`,async({page})=>{
  const t=await coveragePage(page,mode);
  const before=await t.doc(),rootIds=ids(await t.root());
  await t.select("q1",0);await page.keyboard.press("Backspace");
  const lifted=ids(await t.root());
  expect(lifted.slice(lifted.indexOf("q1"),lifted.indexOf("q1")+2)).toEqual(["q1","quote"]);
  expect(ids(await t.node("quote"))).toEqual(["q2"]);
  expect(text(await t.node("q1"))).toBe("Quote");
  expect(await t.focus()).toEqual({block:"q1",offset:"0"});
  await t.select("q2",0);await page.keyboard.press("Backspace");
  const unwrapped=ids(await t.root());
  expect(unwrapped).not.toContain("quote");
  expect(unwrapped.slice(unwrapped.indexOf("q1"),unwrapped.indexOf("q1")+2)).toEqual(["q1","q2"]);
  await t.undo();await t.undo();
  expect(await t.doc()).toBe(before);expect(ids(await t.root())).toEqual(rootIds);
  expect(await t.errors()).toEqual([]);
 });

 test(`${mode} Ctrl or Cmd plus backslash clears standard formatting over the selection in one Undo step`,async({page})=>{
  const t=await coveragePage(page,mode);
  const before=await t.doc(),length=text(await t.node("z-intro")).length;
  await t.select("z-intro",0,"z-intro",length);
  await page.locator('#a [role="toolbar"]').getByRole("button",{name:"Bold",exact:true}).click();
  const bold=await t.doc();expect(bold).not.toBe(before);
  await t.select("z-intro",0,"z-intro",length);
  await page.keyboard.press("ControlOrMeta+Backslash");
  expect((await t.node("z-intro")).children.every(run=>run.kind!=="text"||run.formats.length===0)).toBe(true);
  expect(await t.doc()).toBe(before);
  await t.undo();expect(await t.doc()).toBe(bold);
  expect(await t.errors()).toEqual([]);
 });

 test(`${mode} Up and Down into a table keep the caret's column`,async({page})=>{
  const t=await coveragePage(page,mode);
  // Up from the paragraph below the table at its start enters the last row's FIRST cell (it used to be the last cell).
  await t.select("q1",0);await page.keyboard.press("ArrowUp");
  await expect.poll(t.focus).toEqual({block:"p-2-0",offset:"4"});
  // Lengthen the paragraph above the table on one line, put the caret over the third column and press Down.
  await t.select("z-intro",4);await page.keyboard.type(" ".repeat(1)+"x".repeat(60));
  const offset=await page.evaluate(()=>{
   const surface=document.querySelector("#a"),line=surface.querySelector('[data-rich-text="z-intro"]'),cell=[...surface.querySelectorAll("td,th")].find(c=>c.querySelector('[data-rich-text="p-0-2"]'));
   const box=cell.getBoundingClientRect(),walker=document.createTreeWalker(line,NodeFilter.SHOW_TEXT);let units=0;
   for(let node=walker.nextNode();node;node=walker.nextNode()){
    for(let i=0;i<=node.data.length;i++){const r=document.createRange();r.setStart(node,i);r.collapse(true);const rect=r.getClientRects()[0]??r.getBoundingClientRect();
     if(rect&&rect.left>box.left+8&&rect.left<box.right-8)return units+i;}
    units+=node.data.length;
   }
   return -1;
  });
  expect(offset).toBeGreaterThan(0);
  await t.select("z-intro",offset);await page.keyboard.press("ArrowDown");
  await expect.poll(t.focus).toEqual({block:"p-0-2",offset:"0"});
  expect(await t.errors()).toEqual([]);
 });

 test(`${mode} task items use the multi-block Enter and Backspace keys`,async({page})=>{
  const t=await codePage(page,mode);
  const before=await t.doc(),tail=text(await t.node("task-next")).length;
  // Enter at the end of a later paragraph adds an empty paragraph inside the task.
  await t.caret("task-next",tail);await page.keyboard.press("Enter");
  const inner=ids(await t.node("task")),empty=inner.at(-1);
  expect(inner.slice(0,3)).toEqual(["task-head","code-task","task-next"]);expect(inner).toHaveLength(4);
  // Enter in that empty later paragraph splits it off as a fresh unchecked task.
  await page.keyboard.press("Enter");
  const tasks=ids(await t.node("tasks"));expect(tasks).toHaveLength(2);
  const fresh=await t.node(tasks[1]);
  expect(fresh.type).toBe("breditor/task-item");expect(fresh.properties["breditor/checked"]).toBe(false);
  expect(ids(fresh)).toEqual([empty]);expect(ids(await t.node("task"))).toEqual(["task-head","code-task","task-next"]);
  // Backspace at the start of its empty head joins its blocks back to the previous task.
  await page.keyboard.press("Backspace");
  expect(ids(await t.node("tasks"))).toEqual(["task"]);expect(ids(await t.node("task"))).toEqual(["task-head","code-task","task-next",empty]);
  await t.undo();await t.undo();await t.undo();expect(await t.doc()).toBe(before);
  expect(await t.errors()).toEqual([]);
 });
}
