import {test,expect} from "@playwright/test";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
// Opt-in emoji input (docs/EMOJI.md) over the actual Rust/Wasm rich V4 owner: the `:` menu, emoji-shortcode-v1 and
// the inline-code exclusion. The built-in data entry is served from the editor build (it has no runtime imports).
const data=readFileSync(fileURLToPath(new URL("../../packages/breditor-editor/dist/emoji_data.js",import.meta.url)),"utf8");
const code={type:"breditor-inline/code",properties:{}};
test.beforeEach(async({page})=>{
 await page.route("**/emoji-data.js",route=>route.fulfill({status:200,contentType:"text/javascript; charset=utf-8",body:data}));
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async code=>{
  const api=await import("/rich.js"),{emojiDatasetEn}=await import("/emoji-data.js");
  const bootstrap=JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:9,schema:{name:"example/emoji",version:4},extensions:[]});
  const paragraph=(id,text,formats=[])=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:text?[{kind:"text",text,formats}]:[]});
  const profile=api.compileStandardRichProfileV4(window.rich.wasm,bootstrap),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson()),binding=profile.descriptor();
  const core=profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[paragraph("p","Hi "),paragraph("c","x  y",[code])]}}));
  const host=document.createElement("main"),errors=[];document.body.append(host);
  const editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV4(core,presentation),onError:error=>errors.push(String(error))});
  const catalog=api.createRichEmojiCatalog({dataset:emojiDatasetEn}),executions=[],applied=[];
  const emoji=api.mountRichEmojiSuggestions(editor,{catalog,onExecute:e=>executions.push(e),onError:error=>errors.push(String(error))});
  const shortcodes=api.mountRichEmojiShortcodes(editor,{catalog,onApply:e=>applied.push(e),onError:error=>errors.push(String(error))});
  const text=block=>JSON.parse(core.documentJson()).root.children.find(n=>n.properties["breditor/block-id"]===block).children.map(run=>run.text).join("");
  const select=(block,offset)=>{editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block,offset:String(offset),affinity:"after"},focus:{block,offset:String(offset),affinity:"after"}}});editor.focus();};
  window.e={core,editor,emoji,shortcodes,errors,executions,applied,text,select};
 },code);
});

test(":smi opens the emoji menu; choosing inserts the emoji and one Undo restores :smi",async({page})=>{
 await page.evaluate(()=>window.e.select("p",3));
 await page.keyboard.type(":smi");
 const menu=page.locator("[data-breditor-emoji]");
 await expect(menu).toBeVisible();
 await expect(menu.locator("[role=listbox]")).toHaveAttribute("aria-label","Emoji");
 await expect(menu.locator("[role=option]").first()).toHaveText(/^😃 grinning face with big eyes/);
 expect(await page.evaluate(()=>[document.activeElement===window.e.editor.surface,window.e.editor.surface.getAttribute("aria-expanded")])).toEqual([true,"true"]);
 const before=await page.evaluate(()=>({text:window.e.text("p"),undo:window.e.core.view().undoDepth}));
 expect(before.text).toBe("Hi :smi");
 await page.keyboard.press("Enter");
 await expect(menu).toBeHidden();
 const after=await page.evaluate(()=>({text:window.e.text("p"),undo:window.e.core.view().undoDepth,selection:window.e.core.view().selection.focus.offset,executions:window.e.executions.length,errors:window.e.errors}));
 expect(after).toEqual({text:"Hi 😃",undo:before.undo+1,selection:"5",executions:1,errors:[]});
 await expect(page.locator('[data-rich-text="p"]')).toHaveText("Hi 😃");
 expect(await page.evaluate(()=>{window.e.editor.execute({kind:"undo"});return window.e.text("p");})).toBe("Hi :smi");
});

test(":smile: converts after the literal colon and one Undo restores the literal shortcode",async({page})=>{
 await page.evaluate(()=>window.e.select("p",3));
 await page.keyboard.type(":smile:");
 await expect.poll(()=>page.evaluate(()=>window.e.text("p"))).toBe("Hi 😄");
 expect(await page.evaluate(()=>({applied:window.e.applied.length,state:window.e.shortcodes.state(),menu:window.e.emoji.state().open,errors:window.e.errors}))).toEqual({applied:1,state:{disposed:false,applied:1,lastShortcode:"smile"},menu:false,errors:[]});
 expect(await page.evaluate(()=>{window.e.editor.execute({kind:"undo"});return window.e.text("p");})).toBe("Hi :smile:");
 // Undo does not re-run recognition; typing on stays literal text after it.
 await page.waitForTimeout(50);
 expect(await page.evaluate(()=>window.e.text("p"))).toBe("Hi :smile:");
});

test("no emoji menu opens inside inline code",async({page})=>{
 await page.evaluate(()=>window.e.select("c",2));
 await page.keyboard.type(":smi");
 const runs=await page.evaluate(()=>JSON.parse(window.e.core.documentJson()).root.children[1].children);
 expect(runs.map(run=>run.text).join("")).toBe("x :smi y");
 // The typed trigger is inside the code mark, so the session never opened.
 expect(runs.every(run=>run.formats.some(format=>format.type==="breditor-inline/code"))).toBe(true);
 expect(await page.evaluate(()=>window.e.emoji.state().open)).toBe(false);
 await expect(page.locator("[data-breditor-emoji]")).toBeHidden();
});
