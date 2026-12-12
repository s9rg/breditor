import {test,expect} from "@playwright/test";
// Select All matrix (docs/SELECT_ALL.md) with real keyboard input over the actual Rust/Wasm
// rich V4 + footnote document owner: nested lists, a captioned table, images, a mention, a
// footnote anchor, a rule, a page break and (optionally) code. Select All then delete, type,
// paste and format; full keyboard ranges in both directions; one Undo restores exactly.
const mac=process.platform==="darwin";
const docStart=mac?"Meta+ArrowUp":"Control+Home",docEnd=mac?"Meta+ArrowDown":"Control+End";
const extendStart=mac?"Shift+Meta+ArrowUp":"Control+Shift+Home",extendEnd=mac?"Shift+Meta+ArrowDown":"Control+Shift+End";

// Each test loads the Wasm runtime into a fresh page. On a loaded runner (load average ~40 on
// 10 cores) one WebKit startup stayed "Loading…" past the default 5 s; 180 later runs passed.
const startupMs=30_000;
async function mount(page,{code=false}={}){
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready",{timeout:startupMs});
 await page.evaluate(async code=>{
  const api=await import("/rich.js");
  const bootstrap=api.withRichFootnoteBootstrapV1(JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:9,schema:{name:"example/select-all",version:1},extensions:[]}));
  const profile=api.compileStandardRichProfileV4(window.rich.wasm,bootstrap),binding=profile.descriptor();
  const text=(value,formats=[])=>({kind:"text",text:value,formats});
  const element=(type,id,children,extra={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id,...extra},children});
  const paragraph=(id,value)=>element("paragraph",id,value?[text(value)]:[]);
  const cell=(r,c)=>element("table-cell",`cell-${r}${c}`,[paragraph(`t-${r}${c}`,`${r}${c}`)],{"breditor/column-id":c,"breditor/header":r==="r1"});
  const row=r=>element("table-row",`row-${r}`,[cell(r,"c1"),cell(r,"c2")],{"breditor/row-id":r});
  const image=(id,caption)=>({kind:"element",type:"breditor/image",entityId:null,properties:{"breditor/block-id":id,"breditor/image-id":`${id}-img`,"breditor/asset-id":"asset","breditor/asset-generation":"gen","breditor/decorative":false,"breditor/alt-text":"Diagram"},children:caption?[paragraph(`${id}-cap`,caption)]:[]});
  const mention={type:"breditor/mention",properties:{"breditor/mention-id":"u-1","breditor/mention-kind":"user","breditor/mention-label":"Ann"}};
  const note={type:"breditor-footnote/footnote",properties:{"breditor-footnote/id":"n1","breditor-footnote/text":"Source."}};
  const children=[
   paragraph("start","Start"),
   element("bullet-list","outer",[element("list-item","i1",[paragraph("i1-p","One"),element("bullet-list","inner",[element("list-item","i2",[paragraph("i2-p","Two")])])]),element("list-item","i3",[paragraph("i3-p","Three")])]),
   element("table","tbl",[row("r1"),row("r2"),paragraph("tbl-cap","Caption")],{"breditor/table-id":"t","breditor/columns":[{id:"c1",width:160},{id:"c2",width:160}],"breditor/merges":[],"breditor/retracted-merges":[]}),
   image("img1","Cap"),
   element("paragraph","inline",[text("Hi "),text("@Ann",[mention]),text(" see"),text("1",[note])]),
   element("horizontal-rule","rule",[]),element("page-break","pb",[]),image("img2",null),
   ...(code?[element("code-block","code",[text("let x")])]:[]),
   paragraph("end","End"),
  ];
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children};
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const core=profile.createDocumentEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:canonical(root)}));
  const presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson());profile.dispose();
  const host=document.createElement("main"),errors=[];document.body.append(host);
  const editor=api.mountDocumentRichEditor(host,{core,selectionEditing:"document-v1",inlinePresentation:presentation,toolbar:api.createRichToolbarV4(core,presentation),onError:error=>errors.push(String(error))});
  window.selectAll={editor,errors};
 },code);
}
/** Compact outline: kind#id[children], text runs quoted with their sorted format names. */
const state=page=>page.evaluate(()=>{
 const view=window.selectAll.editor.view(),root=JSON.parse(view.documentJson).root;
 const outline=node=>{
  if(node.kind==="text"){const formats=node.formats.map(f=>f.type.split("/").pop()).sort();return JSON.stringify(node.text)+(formats.length?`<${formats.join(",")}>`:"");}
  return `${node.type.split("/").pop()}#${node.properties["breditor/block-id"]??""}[${node.children.map(outline).join(" ")}]`;
 };
 return {documentJson:view.documentJson,outline:outline(root),selection:view.selection,undo:view.undoDepth,redo:view.redoDepth,errors:[...window.selectAll.errors]};
});
const freshParagraph=(outline,text)=>expect(outline).toMatch(new RegExp(`^document#\\[paragraph#[^\\[\\]]+\\[${text===""?"":JSON.stringify(text).replace(/[.*+?^${}()|[\]\\]/g,"\\$&")}\\]\\]$`));

async function selectAll(page){
 await page.locator('[data-rich-text="end"]').click();await page.keyboard.press("ControlOrMeta+a");
 await expect.poll(async()=>(await state(page)).selection?.kind).toBe("document");
}
/** One Undo restores the exact document and the document scope; Redo the exact result. */
async function oneExactStep(page,before){
 const after=await state(page);expect(after.undo).toBe(before.undo+1);
 await page.keyboard.press("ControlOrMeta+z");
 await expect.poll(async()=>(await state(page)).documentJson).toBe(before.documentJson);
 expect((await state(page)).selection).toEqual(before.selection);
 await page.keyboard.press(mac?"Shift+Meta+z":"Control+y");
 await expect.poll(async()=>(await state(page)).documentJson).toBe(after.documentJson);
}

for(const key of ["Backspace","Delete"]){
 test(`Select All then ${key} leaves one empty paragraph; one Undo restores everything`,async({page})=>{
  await mount(page,{code:true});await selectAll(page);const before=await state(page);
  await page.keyboard.press(key);
  await expect.poll(async()=>(await state(page)).outline).not.toBe(before.outline);
  const after=await state(page);freshParagraph(after.outline,"");
  expect(after.selection).toMatchObject({kind:"text",anchor:{offset:"0"},focus:{offset:"0"}});
  await oneExactStep(page,before);expect((await state(page)).errors).toEqual([]);
 });
}

test("Select All then typing replaces everything with one paragraph of the typed text",async({page})=>{
 await mount(page,{code:true});await selectAll(page);const before=await state(page);
 await page.keyboard.type("x");
 await expect.poll(async()=>(await state(page)).outline).not.toBe(before.outline);
 const after=await state(page);freshParagraph(after.outline,"x");
 expect(after.selection).toMatchObject({kind:"text",focus:{offset:"1"}});
 await oneExactStep(page,before);expect((await state(page)).errors).toEqual([]);
});

test("Select All then paste replaces everything with the pasted text",async({page})=>{
 await mount(page,{code:true});await selectAll(page);const before=await state(page);
 await page.evaluate(()=>{const data=new DataTransfer();data.setData("text/plain","Pasted");const event=new ClipboardEvent("paste",{clipboardData:data,bubbles:true,cancelable:true});
  // Firefox ignores the constructor's transfer and supplies its own.
  if(event.clipboardData!==data)event.clipboardData.setData("text/plain","Pasted");window.selectAll.editor.surface.dispatchEvent(event);});
 await expect.poll(async()=>(await state(page)).outline).not.toBe(before.outline);
 freshParagraph((await state(page)).outline,"Pasted");
 await oneExactStep(page,before);expect((await state(page)).errors).toEqual([]);
});

// The OS clipboard, not a dispatched event: real keyboard copy from a text field, then a real keyboard paste.
async function copyToClipboard(page,value){
 await page.evaluate(value=>{const field=document.createElement("textarea");field.id="clipboard-source";field.value=value;document.body.append(field);},value);
 await page.locator("#clipboard-source").focus();await page.keyboard.press("ControlOrMeta+a");await page.keyboard.press("ControlOrMeta+c");
 await page.evaluate(()=>document.querySelector("#clipboard-source").remove());
}
test("Select All then a real clipboard paste replaces everything with the copied text",async({page,context,browserName})=>{
 if(browserName==="chromium")await context.grantPermissions(["clipboard-read","clipboard-write"]);
 await mount(page,{code:true});await copyToClipboard(page,"From the clipboard");
 await selectAll(page);const before=await state(page);
 await page.keyboard.press("ControlOrMeta+v");
 await expect.poll(async()=>(await state(page)).outline).not.toBe(before.outline);
 freshParagraph((await state(page)).outline,"From the clipboard");
 await oneExactStep(page,before);expect((await state(page)).errors).toEqual([]);
});
test("a full keyboard range then a real clipboard paste replaces the same content forward and backward",async({page,context,browserName})=>{
 if(browserName==="chromium")await context.grantPermissions(["clipboard-read","clipboard-write"]);
 const results=[];
 for(const [from,extend] of [[docStart,extendEnd],[docEnd,extendStart]]){
  await mount(page);await copyToClipboard(page,"Clip");
  await page.locator('[data-rich-text="start"]').click();await page.keyboard.press(from);await page.keyboard.press(extend);
  // Chromium reports the keyboard selection asynchronously: snapshot it only once it spans the document.
  await expect.poll(async()=>{const s=(await state(page)).selection;return s?.kind==="text"&&s.anchor.block!==s.focus.block?[s.anchor.block,s.focus.block]:null;}).toEqual(from===docStart?["start","end"]:["end","start"]);
  const before=await state(page);
  await page.keyboard.press("ControlOrMeta+v");
  await expect.poll(async()=>(await state(page)).outline).not.toBe(before.outline);
  results.push((await state(page)).outline);
  await oneExactStep(page,before);
 }
 expect(results[0]).toBe(results[1]);
 expect((await state(page)).errors).toEqual([]);
});

test("Select All then Bold formats every text run and keeps every atom",async({page})=>{
 await mount(page);await selectAll(page);const before=await state(page);
 await page.keyboard.press("ControlOrMeta+b");
 await expect.poll(async()=>(await state(page)).undo).toBe(before.undo+1);
 const after=await state(page);
 // Every quoted run carries strong; structure and inline atoms (mention, footnote) are unchanged.
 for(const run of after.outline.match(/"[^"]*"(<[^>]*>)?/g))expect(run).toMatch(/strong/);
 expect(after.outline.replace(/<strong>|,strong|strong,/g,"")).toBe(before.outline);
 expect(after.selection).toEqual({kind:"document"});
 await oneExactStep(page,before);expect((await state(page)).errors).toEqual([]);
});

test("Select All Bold refuses a document with code without changing it; alignment reaches code",async({page})=>{
 await mount(page,{code:true});await selectAll(page);const before=await state(page);
 // Bold is unavailable (code cannot carry inline formats): nothing changes, no history.
 await page.keyboard.press("ControlOrMeta+b");
 // Block type conversion needs one text block, and Bold cannot skip code: both unavailable here.
 for(const name of ["Heading 2","Paragraph","Bullet list","Numbered list","Bold"])await expect(page.getByRole("button",{name,exact:true})).toBeDisabled();
 // Block layout is the whole-document block format: every text block, code included, no atom.
 await page.keyboard.press("ControlOrMeta+Shift+e");
 await expect.poll(async()=>(await state(page)).undo).toBe(before.undo+1);
 // Both shortcuts went through the same ordered queue: Bold left no strong run behind.
 expect((await state(page)).documentJson).not.toContain("breditor/strong");
 // The refused Bold is a disabled control, not a reported failure.
 expect((await state(page)).errors).toEqual([]);
 const aligned=await page.evaluate(()=>{const nodes=[],walk=n=>{if(n.kind==="element"){nodes.push(n);n.children.forEach(walk);}};walk(JSON.parse(window.selectAll.editor.view().documentJson).root);return nodes.map(n=>[n.type,"breditor/block-align" in n.properties]);});
 for(const [type,has]of aligned)expect(has,type).toBe(["breditor/paragraph","breditor/heading","breditor/code-block"].includes(type));
 expect((await state(page)).selection).toEqual({kind:"document"});
 await oneExactStep(page,before);
});

test("full keyboard ranges delete identically forward and backward; Undo restores the direction",async({page})=>{
 const results=[];
 for(const backward of [false,true]){
  await mount(page);await page.locator('[data-rich-text="end"]').click();
  if(backward){await page.keyboard.press(docEnd);await page.keyboard.press(extendStart);}
  else{await page.keyboard.press(docStart);await page.keyboard.press(extendEnd);}
  await expect.poll(async()=>{const s=(await state(page)).selection;return s?.kind==="text"&&s.anchor.block!==s.focus.block?[s.anchor.block,s.focus.block]:null;}).toEqual(backward?["end","start"]:["start","end"]);
  const before=await state(page);
  await page.keyboard.press("Backspace");
  await expect.poll(async()=>(await state(page)).outline).not.toBe(before.outline);
  const after=await state(page);results.push(after.outline);
  // The logical beginning keeps its block; everything enclosed (list, table, images, atoms) is removed.
  expect(after.outline).toBe("document#[paragraph#start[]]");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async()=>(await state(page)).documentJson).toBe(before.documentJson);
  expect((await state(page)).selection).toEqual(before.selection);
  expect((await state(page)).errors).toEqual([]);
 }
 expect(results[0]).toBe(results[1]);
});
