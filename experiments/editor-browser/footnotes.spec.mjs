import {expect,test} from "@playwright/test";

const referenceSelector='a[role="doc-noteref"]';
const notesSelector='section[role="doc-endnotes"]';
for(const mode of ["local","shared"]){
 test.describe(`installed ${mode} footnotes`,()=>{
  test.beforeEach(async({page})=>{
   await page.goto(`/footnotes.html?mode=${mode}`);
   await expect(page.locator("#ready")).toHaveText("Ready");
  });

  test("read-only note links open and return with the keyboard",async({page})=>{
   const reference=page.locator(referenceSelector),notes=page.locator(notesSelector);
   const back=notes.locator('a[role="doc-backlink"]');
   await expect(reference).toHaveAttribute("aria-label","Footnote 1");
   await expect(reference).toHaveAttribute("tabindex","-1");
   await expect(notes).toHaveAttribute("aria-label","Footnotes");
   await expect(notes.getByRole("listitem")).toContainText("Qualification source.");
   const original=await page.evaluate(()=>{
    const {editor}=window.footnotes;
    editor.setReadOnly(true);
    return editor.view().documentJson;
   });
   expect(await reference.evaluate(link=>link.tabIndex)).toBe(0);
   await reference.focus();
   await page.keyboard.press("Enter");
   await expect(page).toHaveURL(/#breditor-fn-1$/);
   await expect(back).toHaveAttribute("aria-label","Back to reference 1");
   await back.focus();
   await page.keyboard.press("Enter");
   await expect(page).toHaveURL(/#breditor-fnref-1$/);
   expect(await page.evaluate(()=>window.footnotes.editor.view().documentJson)).toBe(original);
  });

  test("Backspace announces the anchor before deleting it and one Undo restores the note",async({page})=>{
   const host=page.locator("#editor"),status=host.getByRole("status"),heading=host.getByRole("heading",{name:/heading/});
   const original=await page.evaluate(()=>{
    const {editor,select}=window.footnotes;
    editor.focus();
    select(3);
    return editor.view().documentJson;
   });
   await page.keyboard.press("Backspace");
   await expect(status).toHaveText("Footnote 1 selected; press again to delete it");
   expect(await page.evaluate(()=>window.footnotes.editor.view().documentJson)).toBe(original);
   await page.keyboard.press("Backspace");
   await expect(heading).toHaveText("SD heading");
   await expect(status).toHaveText("Footnote 1 deleted");
   await expect(host.locator(notesSelector)).toHaveCount(0);
   await page.keyboard.press(process.platform==="darwin"?"Meta+z":"Control+z");
   await expect(heading).toHaveText("SDK heading");
   await expect(host.locator(referenceSelector)).toHaveAttribute("aria-label","Footnote 1");
   await expect(host.locator(notesSelector)).toContainText("Qualification source.");
   const {documentJson,errors}=await page.evaluate(()=>({documentJson:window.footnotes.editor.view().documentJson,errors:window.footnotes.errors}));
   expect(documentJson).toBe(original);
   expect(errors).toEqual([]);
  });
 });
}
