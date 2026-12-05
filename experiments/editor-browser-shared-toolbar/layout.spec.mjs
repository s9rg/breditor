import {expect,test} from "@playwright/test";

test("configured shared RTL toolbar preserves host and editor keyboard focus",async({page,browser},info)=>{
 const sharedWasm=page.waitForResponse(response=>response.ok()&&/\/breditor_shared_bg[^/]*\.wasm$/u.test(new URL(response.url()).pathname));
 await page.goto("/shared-session.html");
 await expect(page.locator("#ready")).toHaveText("Ready");
 const sharedWasmAsset=new URL((await sharedWasm).url()).pathname;
 await page.evaluate(async()=>{
  const {a,b,options,openSharedEditor,range}=window.durableSdk;
  const section=document.createElement("section");
  const before=document.createElement("input"),after=document.createElement("input");
  before.setAttribute("aria-label","Before layout");
  after.setAttribute("aria-label","After layout");
  const toolbarContainer=document.createElement("aside"),host=document.createElement("main");
  toolbarContainer.id="configured-toolbar";
  host.id="configured-editor";
  section.append(before,toolbarContainer,after,host);
  document.body.prepend(section);
  const owner=await openSharedEditor({...options,host,toolbarContainer,
   database:`${options.database}-configured-toolbar`,writer:"303",
   initial:{kind:"frame",frame:a.core.updateFrame()},ui:{direction:"rtl"},
   toolbarLayout:{items:["italic","underline","-",{kind:"group",id:"text",label:"Text style",items:["bold","link"]}]},
  });
  window.configuredSharedToolbar={owner,peer:b};
  owner.focus();
  owner.select(range("intro",0,3));
 });

 try{
  const toolbar=page.locator("#configured-toolbar").getByRole("toolbar");
  const editor=page.locator("#configured-editor").getByRole("textbox");
  const before=page.getByRole("textbox",{name:"Before layout",exact:true});
  const after=page.getByRole("textbox",{name:"After layout",exact:true});
  const rows=toolbar.locator(".breditor-toolbar-row");
  const italic=rows.nth(0).getByRole("button",{name:"Italic",exact:true});
  const underline=rows.nth(0).getByRole("button",{name:"Underline",exact:true});
  const group=rows.nth(1).getByRole("button",{name:/^Text style\b/u});
  const popup=rows.nth(1).getByRole("group",{name:/^Text style\b/u});
  const bold=popup.getByRole("button",{name:"Bold",exact:true});
  const link=popup.locator('[data-shared-control="link"] summary');
  const url=popup.getByRole("textbox",{name:"Link URL",exact:true});
  const baseline=await snapshot(page);
  expect(baseline.selection).toMatchObject({kind:"text",anchor:{block:"intro",offset:"0"},
   focus:{block:"intro",offset:"3"}});
  await expect(toolbar).toHaveCSS("direction","rtl");
  await expect(editor).toHaveCSS("direction","ltr");
  await expect(rows).toHaveCount(2);
  await expect(page.locator("#configured-editor").getByRole("toolbar")).toHaveCount(0);

  await page.keyboard.press("Alt+F10");
  await expect(italic).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(underline).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(group).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(underline).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(group).toBeFocused();
  expect(await toolbar.locator("button,summary,input,select").filter({visible:true}).evaluateAll(controls=>controls.filter(control=>
   control.tabIndex===0&&!control.disabled&&control.getAttribute("aria-disabled")!=="true").length)).toBe(1);
  await page.keyboard.press("Tab");
  await expect(after).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(group).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(before).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(group).toBeFocused();

  await page.keyboard.press("ArrowDown");
  await expect(bold).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(group).toBeFocused();
  await expect(group).toHaveAttribute("aria-expanded","false");
  await page.keyboard.press("ArrowDown");
  await expect(bold).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(link).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(link).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(url).toBeFocused();
  // A URL draft never reaches the document unless the form is submitted.
  const draft="https://example.test/draft";
  await url.fill(draft);
  await page.keyboard.press("End");
  await expect(url).toBeFocused();
  // Start inside the Latin text so RTL boundary affinity does not affect the test.
  const caret=12;
  await url.evaluate((input,offset)=>input.setSelectionRange(offset,offset),caret);
  await page.keyboard.press("ArrowLeft");
  await expect(url).toBeFocused();
  const [start,end]=await url.evaluate(input=>[input.selectionStart,input.selectionEnd]);
  expect(start).toBe(end);
  expect(Math.abs(start-caret)).toBe(1);
  await page.keyboard.press("Escape");
  await expect(editor).toBeFocused();
  await expect(group).toHaveAttribute("aria-expanded","false");
  expect(await snapshot(page)).toEqual(baseline);

  await page.keyboard.press("Alt+F10");
  await expect(group).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(bold).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(editor).toBeFocused();
  await expect(group).toHaveAttribute("aria-expanded","false");
  const edited=await snapshot(page);
  expect(edited.undoDepth).toBe(baseline.undoDepth+1);
  expect(JSON.parse(edited.document).root.children[0].children[0]).toEqual({
   kind:"text",text:"SDK",formats:[{type:"breditor/strong",properties:{}}],
  });
  expect(await synchronizePeer(page)).toBe(edited.document);

  await page.keyboard.press(process.platform==="darwin"?"Meta+z":"Control+z");
  await expect(editor).toBeFocused();
  const restored=await snapshot(page);
  expect(restored.document).toBe(baseline.document);
  expect(restored.undoDepth).toBe(baseline.undoDepth);
  expect(await synchronizePeer(page)).toBe(baseline.document);
  expect(await page.evaluate(()=>window.durableSdk.errors)).toEqual([]);

  await info.attach("installed-shared-toolbar-layout",{contentType:"application/json",body:JSON.stringify({
   format:"breditor/installed-shared-toolbar-layout",formatVersion:1,
   engine:info.project.name,browser:browser.version(),sharedWasmAsset,direction:"rtl",rows:2,
   hostTabOrder:true,nativeLinkInput:true,selectionAndHistoryPreserved:true,oneSharedUndo:true,
  })});
 }finally{
  await page.evaluate(()=>window.configuredSharedToolbar.owner.close());
 }
});

function snapshot(page){
 return page.evaluate(()=>{
  const {owner}=window.configuredSharedToolbar;
  const {documentJson,selection,undoDepth}=owner.view();
  return {document:documentJson,selection,undoDepth};
 });
}

function synchronizePeer(page){
 return page.evaluate(async()=>{
  const {owner,peer}=window.configuredSharedToolbar;
  await peer.core.receiveFrame(owner.core.updateFrame());
  return peer.core.documentJson();
 });
}
