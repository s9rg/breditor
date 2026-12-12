import {test,expect} from "@playwright/test";
import {mountAtoms,errors} from "./atom-caret-support.mjs";
// Recovery from a document holding only hidden tables (docs/RICH_FLOW_NAVIGATION.md, "Explicit paragraph
// creation"). Rust refuses to select a hidden table and no navigation command reaches text, so a click on the
// placeholder, Enter or a typed character adds a paragraph at the document end with the caret in it (one Undo step).
const children=page=>page.evaluate(()=>JSON.parse(window.atoms.editor.view().documentJson).root.children.map(node=>`${node.type.slice(9)}:${node.children.length}`));
const caret=page=>page.evaluate(()=>{const s=window.atoms.editor.view().selection;return s?.kind==="text"&&s.anchor.block===s.focus.block&&s.anchor.offset===s.focus.offset?Number(s.focus.offset):String(s?.kind??"none");});
const hideAll=async(page,tables)=>{for(const table of tables)await page.evaluate(table=>window.atoms.editor.execute({kind:"deleteTableRow",data:{table:`${table}-t`,row:`${table}-r1`}},true),table);};
for(const [label,act,text] of [["a click on the placeholder",page=>page.locator('[data-select-node="t"]').click(),""],["Enter",async page=>{await page.locator('[data-select-node="t"]').click({position:{x:1,y:1}});},""],["a typed character","type",""]]){
 test(`${label} gives a hidden-only document a paragraph at its end`,async({page})=>{
  await mountAtoms(page,["table:t","table:u"]);await hideAll(page,["t","u"]);
  expect(await children(page)).toEqual(["table:0","table:0"]);
  const depth=await page.evaluate(()=>window.atoms.editor.view().undoDepth);
  if(act==="type"){await page.evaluate(()=>window.atoms.editor.surface.focus());await page.keyboard.type("Hi");}
  else{await act(page);if(label==="Enter"){
   // The click already recovered; undo it, then recover from the keyboard alone.
   await page.evaluate(()=>window.atoms.editor.execute({kind:"undo"}));expect(await children(page)).toEqual(["table:0","table:0"]);
   await page.evaluate(()=>window.atoms.editor.surface.focus());await page.keyboard.press("Enter");}
   await page.keyboard.type("Hi");}
  expect(await children(page)).toEqual(["table:0","table:0","paragraph:1"]);
  expect(await caret(page)).toBe(2);
  expect(await page.evaluate(()=>window.atoms.editor.view().documentJson)).toContain('"text":"Hi"');
  for(let i=0;i<3&&(await children(page)).length>2;i++)await page.evaluate(()=>window.atoms.editor.execute({kind:"undo"}));
  expect(await children(page)).toEqual(["table:0","table:0"]);
  expect(await page.evaluate(()=>window.atoms.editor.view().undoDepth)).toBe(depth);
  expect(await errors(page)).toEqual([]);
 });
}
test("a document with any text left is not touched: Enter and typing stay ordinary",async({page})=>{
 await mountAtoms(page,["p:a:x","table:t"]);await hideAll(page,["t"]);
 // The placeholder is inert here (Rust never selects a hidden table): no error, no change.
 await page.locator('[data-select-node="t"]').click();
 expect(await children(page)).toEqual(["paragraph:1","table:0"]);expect(await errors(page)).toEqual([]);
 await page.locator('[data-rich-text="a"]').click();await page.keyboard.press("End");await page.keyboard.type("y");
 expect(await children(page)).toEqual(["paragraph:1","table:0"]);
 expect(await page.evaluate(()=>window.atoms.editor.view().documentJson)).toContain('"text":"xy"');
 expect(await errors(page)).toEqual([]);
});
