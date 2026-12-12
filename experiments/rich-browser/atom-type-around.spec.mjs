import {test,expect} from "@playwright/test";
import {mountAtoms,at,blocks,errors,node,settle} from "./atom-caret-support.mjs";
// Type-around buttons (docs/RICH_GAP_CURSOR.md, "Type-around buttons"): "Insert paragraph before/after" on the
// selected or hovered atom. Real pointer and keyboard input; each insertion is one Undo step with the caret inside.
const buttons=page=>page.locator("[data-breditor-type-around] button:not([hidden])");
const before=page=>page.getByRole("button",{name:"Insert paragraph before"});
const after=page=>page.getByRole("button",{name:"Insert paragraph after"});
const typeAround={editor:{typeAround:true}};
const undo=page=>page.evaluate(()=>window.atoms.editor.execute({kind:"undo"}));

test("the selected rule shows both buttons; a click inserts after it with the caret inside, in one Undo step",async({page})=>{
 await mountAtoms(page,["p:a:Before","rule:x","p:b:After"],node("x"),typeAround);await settle(page);
 await expect(buttons(page)).toHaveCount(2);
 await after(page).click();await settle(page);
 expect(await blocks(page)).toEqual(["p:Before","horizontal-rule","p:","p:After"]);
 await page.keyboard.type("new");await settle(page);
 expect(await blocks(page)).toEqual(["p:Before","horizontal-rule","p:new","p:After"]);
 await undo(page);await undo(page);await settle(page);
 expect(await blocks(page)).toEqual(["p:Before","horizontal-rule","p:After"]);
 expect(await errors(page)).toEqual([]);
});

test("Tab reaches the selected atom's buttons; Enter inserts before it and the caret is back in the editor",async({page})=>{
 // A rule: an image's own "Select image" button comes first in the Tab order.
 await mountAtoms(page,["rule:x","p:b:After"],node("x"),typeAround);
 await page.evaluate(()=>window.atoms.editor.focus());await settle(page);
 await page.keyboard.press("Tab");
 await expect(before(page)).toBeFocused();
 await page.keyboard.press("Tab");
 await expect(after(page)).toBeFocused();
 await page.keyboard.press("Shift+Tab");await expect(before(page)).toBeFocused();
 await page.keyboard.press("Enter");await settle(page);
 expect(await blocks(page)).toEqual(["p:","horizontal-rule","p:After"]);
 expect(await at(page)).toMatch(/^(?!node:).*:0$/);
 await page.keyboard.type("Top");await settle(page);
 expect(await blocks(page)).toEqual(["p:Top","horizontal-rule","p:After"]);
 expect(await errors(page)).toEqual([]);
});

test("Escape on a button returns to the editor with the atom still selected",async({page})=>{
 await mountAtoms(page,["p:a:Before","break:x","p:b:After"],node("x"),typeAround);
 await page.evaluate(()=>window.atoms.editor.focus());await settle(page);
 await page.keyboard.press("Tab");await expect(before(page)).toBeFocused();
 await page.keyboard.press("Escape");await settle(page);
 expect(await page.evaluate(()=>document.activeElement===window.atoms.editor.surface)).toBe(true);
 expect(await at(page)).toBe("node:x");
 // Enter on the atom still inserts after it, as before.
 await page.keyboard.press("Enter");await settle(page);
 expect(await blocks(page)).toEqual(["p:Before","page-break","p:","p:After"]);
});

test("hovering an unselected table shows its buttons outside the Tab order; a click selects and inserts",async({page,browserName})=>{
 await mountAtoms(page,["p:a:Before","table:t","p:b:After"],null,typeAround);await settle(page);
 await expect(buttons(page)).toHaveCount(0);
 await page.locator("[data-rich-block='t']").first().hover();await settle(page);
 await expect(buttons(page)).toHaveCount(2);
 expect(await buttons(page).evaluateAll(list=>list.map(b=>b.tabIndex))).toEqual([-1,-1]);
 await before(page).click();await settle(page);
 expect(await blocks(page)).toEqual(["p:Before","p:","table","p:After"]);
 expect(await errors(page)).toEqual([]);
});

test("no buttons without the option, and none while read-only",async({page})=>{
 await mountAtoms(page,["p:a:Before","rule:x","p:b:After"],node("x"));await settle(page);
 await expect(page.locator("[data-breditor-type-around]")).toHaveCount(0);
 await mountAtoms(page,["p:a:Before","rule:x","p:b:After"],node("x"),typeAround);await settle(page);
 await expect(buttons(page)).toHaveCount(2);
 await page.evaluate(()=>window.atoms.editor.setReadOnly(true));await settle(page);
 await expect(buttons(page)).toHaveCount(0);
 await page.evaluate(()=>window.atoms.editor.setReadOnly(false));await settle(page);
 await expect(buttons(page)).toHaveCount(2);
});

test("right to left: the before button sits at the atom's top right",async({page})=>{
 await mountAtoms(page,["rule:x","p:b:After"],node("x"),{...typeAround,rtl:true});await settle(page);
 const rule=await page.locator("[data-rich-block='x']").first().boundingBox(),button=await before(page).boundingBox();
 expect(Math.abs(button.x+button.width-(rule.x+rule.width))).toBeLessThan(2);
});

test("restricted editing: an atom outside every editable region has no buttons",async({page})=>{
 await mountAtoms(page,["p:a:Before","rule:x","p:b:After"],null,typeAround);
 const supported=await page.evaluate(()=>window.atoms.core.supportsRestrictedEditing?.()===true);
 test.skip(!supported,"this owner has no restricted editing");
 await page.evaluate(()=>{window.atoms.editor.setRestrictedEditing({editable:["a"]});window.atoms.editor.execute({kind:"setSelection",selection:{kind:"node",block:"x"}},true);});await settle(page);
 expect(await at(page)).toBe("node:x");
 await expect(buttons(page)).toHaveCount(0);
 await page.evaluate(()=>window.atoms.editor.setRestrictedEditing(null));await settle(page);
 await expect(buttons(page)).toHaveCount(2);
});

test("Tab on a selected image goes to its buttons before the image's own controls; Shift+Tab returns",async({page})=>{
 await mountAtoms(page,["image:x","p:b:After"],node("x"),typeAround);
 await page.evaluate(()=>window.atoms.editor.focus());await settle(page);
 await page.keyboard.press("Tab");await expect(before(page)).toBeFocused();
 await page.keyboard.press("Shift+Tab");await settle(page);
 expect(await page.evaluate(()=>document.activeElement===window.atoms.editor.surface)).toBe(true);
 expect(await at(page)).toBe("node:x");
});
