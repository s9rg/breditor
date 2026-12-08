import {test,expect} from "@playwright/test";
import {fileURLToPath} from "node:url";
import {rolldown} from "rolldown";
// Opt-in automatic Markdown detection (markdownPaste: "detect") over the actual Rust/Wasm owner and the explicit
// interchange port. Every engine performs a real system-clipboard copy and paste (Ctrl/Cmd+C, Ctrl/Cmd+V and the
// one-shot Ctrl/Cmd+Shift+V plain-text escape); every engine also runs the dispatched-event contract. Undo, the post-paste notice and the plain-text escape are exercised end to end.
let interchange="";
test.beforeAll(async()=>{
 const bundle=await rolldown({input:fileURLToPath(new URL("../../packages/breditor-interchange/src/index.ts",import.meta.url)),platform:"browser",logLevel:"silent"});
 interchange=(await bundle.generate({format:"esm"})).output[0].code;await bundle.close();
});
const MARKDOWN="## Release notes\n\n- First item\n- Second **bold** item";
test.beforeEach(async({page})=>{
 await page.route("**/interchange.js",route=>route.fulfill({status:200,contentType:"text/javascript; charset=utf-8",body:interchange}));
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const api=await import("/rich.js"),{createRichInterchange}=await import("/interchange.js");
  const bootstrap=JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:9,schema:{name:"example/markdown-paste",version:4},extensions:[]});
  const element=(type,id,children=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id},children});
  const paragraph=(id,text)=>element("paragraph",id,text?[{kind:"text",text,formats:[]}]:[]);
  // "targets": a code block and a captioned image after the intro paragraph.
  const seeds={plain:()=>[paragraph("p","Intro")],targets:()=>{
   const image=element("image","image",[paragraph("caption","Cap")]);Object.assign(image.properties,{"breditor/image-id":"img","breditor/asset-id":"asset","breditor/asset-generation":"gen","breditor/decorative":false,"breditor/alt-text":"Diagram"});
   // Canonical key order, as the document format requires for property maps.
   const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==="object"?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
   return canonical([paragraph("p","Intro"),element("code-block","code",[{kind:"text",text:"plain\ncode",formats:[]}]),image]);
  }};
  const profile=api.compileStandardRichProfileV4(window.rich.wasm,bootstrap),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson()),binding=profile.descriptor();
  const host=document.createElement("main"),errors=[],events=[];document.body.append(host);
  let core,editor;
  const mount=(options={},seed="plain")=>{
   editor?.dispose();host.replaceChildren();events.length=0;errors.length=0;
   core=profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:seeds[seed]()}}));
   editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,clipboardInterchange:createRichInterchange(core),markdownPaste:"detect",markdownPasteNotice:true,onMarkdownPaste:event=>events.push(event),onError:error=>errors.push(String(error)),...options});
   editor.focus();editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block:"p",offset:"5",affinity:"after"},focus:{block:"p",offset:"5",affinity:"after"}}});
   window.mp.core=core;window.mp.editor=editor;
  };
  const shape=node=>node.kind==="text"?node.text:{type:node.type.slice(9),children:node.children.map(shape)};
  const top=()=>JSON.parse(window.mp.core.documentJson()).root.children.map(shape);
  const dispatchPaste=values=>{const data=new DataTransfer();for(const [type,value] of Object.entries(values))data.setData(type,value);const event=new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData:data});if(event.clipboardData!==data)for(const [type,value] of Object.entries(values))event.clipboardData.setData(type,value);window.mp.editor.surface.dispatchEvent(event);return event.defaultPrevented;};
  window.mp={mount,top,dispatchPaste,events,errors,core,editor,reports:()=>events.map(e=>({...e.report,signals:[...e.report.signals]}))};
  mount();
 });
});
const top=page=>page.evaluate(()=>window.mp.top());
const literalTop=[{type:"paragraph",children:[`Intro${MARKDOWN}`]}];
const expectConverted=async page=>{
 const blocks=await top(page);
 expect(blocks.map(block=>block.type)).toContain("heading");expect(blocks.map(block=>block.type)).toContain("bullet-list");
 expect(JSON.stringify(blocks)).toContain("Release notes");expect(JSON.stringify(blocks)).not.toContain("## ");expect(JSON.stringify(blocks)).not.toContain("**");
};

async function preparePaste(page,context,browserName){
 if(browserName==="chromium")await context.grantPermissions(["clipboard-read","clipboard-write"]);
 // A real system clipboard in every engine: the engine's own Copy of a plain text field puts exactly the
 // Markdown on the clipboard as text/plain, and the platform Paste shortcut delivers its native paste event.
 // The editor's own selection (the caret after "Intro") is put back after the copy.
 await page.locator(".breditor-rich-surface").focus();
 await page.evaluate(markdown=>{
  const selection=getSelection();window.mpRange=selection.rangeCount?selection.getRangeAt(0).cloneRange():null;
  const field=document.createElement("textarea");field.id="mp-source";field.value=markdown;document.body.append(field);
  field.focus();field.select();
 },MARKDOWN);
 await page.keyboard.press("ControlOrMeta+C");
 await page.evaluate(()=>{
  document.getElementById("mp-source").remove();
  const surface=document.querySelector(".breditor-rich-surface");surface.focus();
  if(window.mpRange){const selection=getSelection();selection.removeAllRanges();selection.addRange(window.mpRange);}
 });
 const mac=process.platform==="darwin";
 // Native plain-text paste. Playwright's macOS key emulation maps only Command+V to a paste command, so:
 // Chromium sends the chord with Chrome's own `pasteAndMatchStyle` editing command over CDP; Firefox pastes
 // natively; WebKit on macOS (Safari's chord is Option+Shift+Command+V, which Playwright cannot turn into
 // Paste and Match Style) presses the chord and delivers its paste event in the same task.
 const cdp=browserName==="chromium"&&mac?await context.newCDPSession(page):null;
 const plain=async()=>{
  if(cdp){
   const key={key:"V",code:"KeyV",windowsVirtualKeyCode:86,modifiers:4|8};
   await cdp.send("Input.dispatchKeyEvent",{type:"keyDown",...key,commands:["pasteAndMatchStyle"]});
   await cdp.send("Input.dispatchKeyEvent",{type:"keyUp",...key});
  }else if(browserName==="webkit"&&mac){
   const handled=await page.evaluate(markdown=>{
    window.mp.editor.surface.dispatchEvent(new KeyboardEvent("keydown",{key:"\u25ca",code:"KeyV",metaKey:true,altKey:true,shiftKey:true,bubbles:true}));
    return window.mp.dispatchPaste({"text/plain":markdown});
   },MARKDOWN);
   expect(handled).toBe(true);
  }else await page.keyboard.press("ControlOrMeta+Shift+V");
 };
 return (literal=false)=>literal?plain():page.keyboard.press("ControlOrMeta+V");
}

test("Markdown paste converts as one Undo step, and the notice restores plain text",async({page,context,browserName})=>{
 const paste=await preparePaste(page,context,browserName),before=await top(page);
 await paste();
 await expectConverted(page);
 expect(await page.evaluate(()=>window.mp.reports())).toEqual([expect.objectContaining({format:"breditor/markdown-paste-report",detector:"markdown-paste-detect-v1",signals:["heading","bullet-list","strong"]})]);
 const notice=page.locator(".breditor-markdown-paste-notice");
 await expect(notice).toBeVisible();await expect(notice).toHaveAttribute("role","status");
 await expect(notice.getByRole("button",{name:"Undo to plain text"})).toBeVisible();
 // One Undo removes the whole conversion; Redo brings it back exactly.
 const converted=await top(page);
 await page.keyboard.press("ControlOrMeta+z");expect(await top(page)).toEqual(before);await expect(notice).toBeHidden();
 await page.keyboard.press("ControlOrMeta+y");expect(await top(page)).toEqual(converted);
 // A fresh paste offers the notice again; its button swaps the conversion for the literal clipboard text.
 await page.keyboard.press("ControlOrMeta+z");
 await paste();await expectConverted(page);
 await notice.getByRole("button",{name:"Undo to plain text"}).click();
 expect(await top(page)).toEqual(literalTop);await expect(notice).toBeHidden();
 await page.keyboard.press("ControlOrMeta+z");expect(await top(page)).toEqual(before);
 expect(await page.evaluate(()=>window.mp.errors)).toEqual([]);
});

test("the paste-as-plain-text shortcut applies to one paste only",async({page,context,browserName})=>{
 const paste=await preparePaste(page,context,browserName);
 await paste(true);
 await expect.poll(()=>top(page)).toEqual(literalTop);
 expect(await page.evaluate(()=>window.mp.events.length)).toBe(0);
 // The escape is one-shot: the next ordinary paste detects again.
 await page.keyboard.press("ControlOrMeta+z");await paste();await expectConverted(page);
 expect(await page.evaluate(()=>window.mp.errors)).toEqual([]);
});

test("dispatched text/plain paste: detection, negatives, escape and opt-out",async({page})=>{
 const before=await top(page);
 expect(await page.evaluate(m=>window.mp.dispatchPaste({"text/plain":m}),MARKDOWN)).toBe(true);
 await expectConverted(page);
 await page.keyboard.press("ControlOrMeta+z");expect(await top(page)).toEqual(before);
 // Prose, a code snippet and a footnote stay literal.
 for(const text of ["We should ship on Friday.\nThe docs are ready.","const a = 1;\nfunction f() {\n  return a;\n}","Free shipping.*\n\n* Terms apply."]){
  await page.evaluate(()=>window.mp.mount());
  await page.evaluate(t=>window.mp.dispatchPaste({"text/plain":t}),text);
  expect((await top(page)).every(block=>block.type==="paragraph")).toBe(true);
 }
 expect(await page.evaluate(()=>window.mp.events.length)).toBe(0);
 // The keyboard escape arms one literal paste even for a dispatched event.
 await page.evaluate(()=>window.mp.mount());
 await page.evaluate(m=>{const surface=window.mp.editor.surface;surface.dispatchEvent(new KeyboardEvent("keydown",{key:"V",ctrlKey:true,shiftKey:true,bubbles:true}));window.mp.dispatchPaste({"text/html":"<b>ignored</b>","text/plain":m});},MARKDOWN);
 expect(await top(page)).toEqual(literalTop);
 // Without the option an ordinary text/plain paste is never guessed.
 await page.evaluate(()=>window.mp.mount({markdownPaste:"literal"}));
 await page.evaluate(m=>window.mp.dispatchPaste({"text/plain":m}),MARKDOWN);
 expect(await top(page)).toEqual(literalTop);
 expect(await page.evaluate(()=>window.mp.errors)).toEqual([]);
});

test("dispatched text/plain paste over a selection, into code and a caption, and Undo inside the callback",async({page})=>{
 const select=(block,from,to=from)=>page.evaluate(([block,from,to])=>window.mp.editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block,offset:String(from),affinity:"after"},focus:{block,offset:String(to),affinity:"after"}}}),[block,from,to]);
 const undo=()=>page.evaluate(()=>window.mp.editor.execute({kind:"undo"}));
 const count=()=>page.evaluate(()=>window.mp.events.length);
 await page.evaluate(()=>window.mp.mount({},"targets"));
 // The status live region exists, empty, from mount.
 const notice=page.locator(".breditor-markdown-paste-notice");
 await expect(notice).toHaveCount(1);await expect(notice).toHaveAttribute("role","status");await expect(notice).toHaveText("");
 const before=await top(page);
 // A paste over a text selection replaces it with the converted blocks as one Undo step.
 await select("p",0,5);await page.evaluate(m=>window.mp.dispatchPaste({"text/plain":m}),MARKDOWN);
 await expectConverted(page);expect(JSON.stringify(await top(page))).not.toContain("Intro");expect(await count()).toBe(1);
 await undo();expect(await top(page)).toEqual(before);
 // Inside a code block the copied text is pasted literally, never converted.
 await select("code",5);await page.evaluate(m=>window.mp.dispatchPaste({"text/plain":m}),MARKDOWN);
 expect(JSON.stringify(await top(page))).toContain(JSON.stringify(`plain${MARKDOWN}\ncode`).slice(1,-1));expect(await count()).toBe(1);
 await undo();expect(await top(page)).toEqual(before);
 // In a caption the native projection would flatten the conversion, so the original text is pasted instead.
 await select("caption",1);await page.evaluate(m=>window.mp.dispatchPaste({"text/plain":m}),MARKDOWN);
 const caption=JSON.stringify(await top(page));
 expect(caption).not.toContain('"heading"');expect(await count()).toBe(1);
 expect(JSON.parse(caption).at(-1)).toEqual({type:"image",children:[{type:"paragraph",children:[`C${MARKDOWN}ap`]}]});
 expect(await page.evaluate(()=>window.mp.errors)).toEqual([]);
 // undoToPlainText() called from inside onMarkdownPaste is refused; the same event works once the callback returned.
 await page.evaluate(()=>{window.mp.inside=[];window.mp.mount({onMarkdownPaste:event=>{window.mp.events.push(event);window.mp.inside.push(event.undoToPlainText());}});});
 await page.evaluate(m=>window.mp.dispatchPaste({"text/plain":m}),MARKDOWN);
 expect(await page.evaluate(()=>window.mp.inside)).toEqual([false]);await expectConverted(page);
 expect(await page.evaluate(()=>window.mp.events[0].undoToPlainText())).toBe(true);expect(await top(page)).toEqual(literalTop);
 expect(await page.evaluate(()=>window.mp.errors)).toEqual([]);
});
