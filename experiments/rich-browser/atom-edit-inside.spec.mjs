import {test,expect} from "@playwright/test";
import {mountAtoms,focusAt,press,node,caret,at,blocks,errors,ANNOUNCEMENTS} from "./atom-caret-support.mjs";
// F2 from a selected image or table enters its caption or first cell; Escape selects it again (docs/RICH_FLOW_NAVIGATION.md,
// "Editing inside an atom"). Real keys over the actual Rust/Wasm V4 owner; every step asserts the Rust selection.
const status=page=>page.evaluate(()=>window.atoms.editor.status.textContent);

test("F2 enters a selected image's caption at its end, typing edits it, and Escape selects the image again",async({page})=>{
 await mountAtoms(page,["p:a:Before","image:x","p:b:After"]);
 await focusAt(page,node("x"));
 expect(await press(page,["F2"])).toEqual(["x-cap:7"]);
 expect(await status(page)).toBe("Editing the image caption");
 await page.keyboard.type("!");
 const caption=await page.evaluate(()=>JSON.parse(window.atoms.editor.view().documentJson).root.children[1].children[0].children[0].text);
 expect(caption).toBe("Caption!");
 expect(await press(page,["Escape"])).toEqual(["node:x"]);
 expect(await status(page)).toBe(ANNOUNCEMENTS.image);
 expect(await blocks(page)).toEqual(["p:Before","image","p:After"]);
 expect(await errors(page)).toEqual([]);
});
test("F2 enters a selected table's first cell at its start, and Escape from any cell selects the table again",async({page})=>{
 await mountAtoms(page,["p:a:Before","table:t","p:b:After"]);
 await focusAt(page,node("t"));
 expect(await press(page,["F2"])).toEqual(["t-r1a-p:0"]);
 expect(await status(page)).toBe("Editing the table cell");
 // Native movement inside the table stays native; Escape from the second cell still leaves to the table.
 await focusAt(page,caret("t-r1b-p",2));
 expect(await press(page,["Escape"])).toEqual(["node:t"]);
 expect(await status(page)).toBe(ANNOUNCEMENTS.table);
 expect(await errors(page)).toEqual([]);
});
test("F2 and Escape leave other selections alone, and the Edit caption or cells control does what F2 does",async({page})=>{
 const before=["p:a:Before","rule:x","image:i","p:b:After"];
 await mountAtoms(page,before);
 await focusAt(page,node("x"));
 expect(await press(page,["F2"])).toEqual(["node:x"]);
 await focusAt(page,caret("a",2));
 expect(await press(page,["Escape"])).toEqual(["a:2"]);
 await focusAt(page,node("i"));
 const button=page.locator('[data-control="edit-inside"], button[aria-label="Edit caption or cells"], button:text-is("Edit caption or cells")').first();
 await expect(button).toBeEnabled();
 await button.click();
 expect(await at(page)).toBe("i-cap:7");
 // On a text caret the control is disabled.
 await focusAt(page,caret("a",2));
 await expect(button).toBeDisabled();
 expect(await errors(page)).toEqual([]);
});
test("Escape first closes a visible selection toolbar in a cell; the next Escape selects the table",async({page})=>{
 await mountAtoms(page,["p:a:Before","table:t","p:b:After"]);
 await page.evaluate(async()=>{const api=await import("/rich.js");window.atoms.toolbar=api.mountRichSelectionToolbar(window.atoms.editor);});
 await focusAt(page,caret("t-r1a-p",0));
 for(let i=0;i<3;i++)await page.keyboard.press("Shift+ArrowRight");
 const hidden=()=>page.evaluate(()=>window.atoms.toolbar.element.hidden);
 await expect.poll(hidden).toBe(false);
 expect(await press(page,["Escape"])).toEqual(["t-r1a-p:0-t-r1a-p:3"]);
 expect(await hidden()).toBe(true);
 expect(await press(page,["Escape"])).toEqual(["node:t"]);
 expect(await errors(page)).toEqual([]);
});
test("Escape keeps the toolbar dismissed while the same native selection finishes publishing",async({page})=>{
 await mountAtoms(page,["p:a:Before","table:t","p:b:After"]);
 await page.evaluate(async()=>{
  const api=await import("/rich.js");
  window.atoms.toolbar=api.mountRichSelectionToolbar(window.atoms.editor);
 });
 await focusAt(page,caret("t-r1a-p",0));
 await page.keyboard.press("Shift+ArrowRight");
 await page.keyboard.press("Shift+ArrowRight");
 const hidden=()=>page.evaluate(()=>window.atoms.toolbar.element.hidden);
 await expect.poll(()=>at(page)).toBe("t-r1a-p:0-t-r1a-p:2");
 await expect.poll(hidden).toBe(false);
 await page.evaluate(()=>{
  const {editor}=window.atoms;
  const selection=document.getSelection();
  selection.extend(selection.focusNode,selection.focusOffset+1);
  editor.surface.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));
  document.dispatchEvent(new Event("selectionchange"));
 });
 await expect.poll(()=>at(page)).toBe("t-r1a-p:0-t-r1a-p:3");
 expect(await hidden()).toBe(true);
 await page.keyboard.press("Shift+ArrowLeft");
 await expect.poll(()=>at(page)).toBe("t-r1a-p:0-t-r1a-p:2");
 await expect.poll(hidden).toBe(false);
 await page.keyboard.press("Escape");
 await expect.poll(hidden).toBe(true);
 expect(await press(page,["Escape"])).toEqual(["node:t"]);
 expect(await errors(page)).toEqual([]);
});
