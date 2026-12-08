import {test,expect} from "@playwright/test";
import {fileURLToPath} from "node:url";
import {rolldown} from "rolldown";
// Enhanced source editing (docs/HTML_SOURCE_VIEW.md#editor-aids) over the real Rust/Wasm document owner and the
// real interchange adapter, from two editor layouts: the toolbar panel control and a modal dialog opened by a
// host button on a toolbar-less editor. Highlighting and completion are presentation only until Apply.
let interchange="";
test.beforeAll(async()=>{
 const bundle=await rolldown({input:fileURLToPath(new URL("../../packages/breditor-interchange/src/index.ts",import.meta.url)),platform:"browser",logLevel:"silent"});
 interchange=(await bundle.generate({format:"esm"})).output[0].code;await bundle.close();
});
async function mount(page,layout){
 await page.route("**/interchange.js",route=>route.fulfill({status:200,contentType:"text/javascript; charset=utf-8",body:interchange}));
 const denied=[];await page.route("https://denied.example/**",route=>{denied.push(route.request().url());return route.abort();});
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async layout=>{
  const rich=await import("/rich.js"),{createRichInterchange}=await import("/interchange.js");
  const profile=rich.compileStandardLayoutRichProfileV3(window.rich.wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:8,schema:{name:"example/source-dialog",version:1},extensions:[]}));
  const binding=profile.descriptor(),canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==="object"?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"body"},children:[{kind:"text",text:"Original body",formats:[]}]}]};
  const core=profile.createDocumentEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:canonical(root)}));
  profile.dispose();
  document.body.insertAdjacentHTML("beforeend",'<button id="open-source" type="button">Source</button><main id="editor"></main>');
  let editor;
  const toolbar=layout==="toolbar"?[rich.createRichSourceViewControl(()=>editor.documentSource(),{editorAids:true})]:[];
  editor=rich.mountDocumentRichEditor(document.getElementById("editor"),{core,selectionEditing:"document-v1",toolbar,clipboardInterchange:createRichInterchange(core)});
  // Safari does not focus a clicked button, so the host names the opener that gets focus back.
  const opener=document.getElementById("open-source");opener.addEventListener("click",()=>rich.openRichSourceDialog(editor.documentSource(),{opener}));
  window.sourceTest={editor,core};
 },layout);
 return denied;
}
// Content and history only: opening the source of a document-selection editor is a selection-only publication.
const state=page=>page.evaluate(()=>{const v=window.sourceTest.editor.view();return{undo:v.undoDepth,documentJson:v.documentJson};});
async function completeStrong(page,text){
 await text.press("ControlOrMeta+End");await text.pressSequentially("<p>Bold <st");
 const list=page.getByRole("listbox",{name:"HTML tag suggestions"});
 await expect(list).toBeVisible();await expect(list.getByRole("option")).toHaveText(["strong"]);
 await expect(text).toHaveAttribute("aria-activedescendant",await list.getByRole("option").first().getAttribute("id"));
 await text.press("Enter");await text.pressSequentially("word");await expect(list).toBeHidden();
 return list;
}
test("toolbar layout: the source panel highlights and completes tags, and Cancel changes nothing",async({page})=>{
 const denied=await mount(page,"toolbar"),before=await state(page);
 await page.locator("summary",{hasText:"HTML source"}).click();
 const text=page.getByRole("combobox",{name:"HTML source"});await expect(text).toBeFocused();
 await expect(page.locator("[data-source-highlight] [data-token=name]").first()).toHaveText("p");
 await completeStrong(page,text);
 await text.pressSequentially(' <img src="https://denied.example/x.png" onerror="window.pwned=1">');
 await expect(text).toHaveValue(/<p>Bold <strong>word <img src="https:\/\/denied\.example\/x\.png"/);
 expect(await page.evaluate(()=>document.querySelector("[data-source-highlight] img")===null&&window.pwned===undefined)).toBe(true);
 await page.getByRole("button",{name:"Cancel"}).click();
 expect(await state(page)).toEqual(before);expect(denied).toEqual([]);
});
test("dialog layout: modal source dialog applies in one action with one Undo step and returns focus",async({page})=>{
 const denied=await mount(page,"none"),before=await state(page);
 const opener=page.locator("#open-source");await opener.click();
 const dialog=page.getByRole("dialog",{name:"HTML source"});await expect(dialog).toBeVisible();
 const text=dialog.getByRole("combobox",{name:"HTML source"});await expect(text).toBeFocused();
 const list=await completeStrong(page,text);
 // Escape closes an open suggestion list only; a second Escape cancels the dialog and discards the draft.
 await text.pressSequentially("<t");await expect(list).toBeVisible();await text.press("Escape");await expect(list).toBeHidden();await expect(dialog).toBeVisible();
 await text.press("Escape");await expect(dialog).toBeHidden();await expect(opener).toBeFocused();expect(await state(page)).toEqual(before);
 await opener.click();
 const again=page.getByRole("dialog",{name:"HTML source"}).getByRole("combobox",{name:"HTML source"});
 await again.press("ControlOrMeta+End");await again.pressSequentially("<h2>Applied</h2>");
 await page.getByRole("dialog",{name:"HTML source"}).getByRole("button",{name:"Apply"}).click();
 await expect(page.getByRole("dialog",{name:"HTML source"})).toBeHidden();await expect(opener).toBeFocused();
 const after=await state(page);expect(after.undo).toBe(before.undo+1);expect(after.documentJson).toContain("Applied");
 await page.locator(".breditor-rich-surface").focus();await page.keyboard.press("ControlOrMeta+z");
 expect((await state(page)).documentJson).not.toContain("Applied");
 // A lossy draft shows its report and waits for a second Apply; a stale one is refused without change.
 await opener.click();const lossy=page.getByRole("dialog",{name:"HTML source"});
 await lossy.getByRole("combobox").fill('<p onclick="x()">Lossy <a href="https://denied.example/">link</a></p>');
 await lossy.getByRole("button",{name:"Apply"}).click();await expect(lossy.locator("[data-source-loss=unsupported-attribute]")).toBeVisible();
 await page.evaluate(()=>window.sourceTest.editor.replaceDocumentPlainText("Someone else"));
 const changed=await state(page);
 await expect(lossy.locator("[data-source-status]")).toContainText("The document changed");await expect(lossy.getByRole("button",{name:"Apply"})).toBeDisabled();
 expect((await state(page)).documentJson).toBe(changed.documentJson);await expect(page.locator(".breditor-rich-surface")).toContainText("Someone else");
 expect(denied).toEqual([]);
});
