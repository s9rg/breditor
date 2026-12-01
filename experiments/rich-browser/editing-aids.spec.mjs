import AxeBuilder from "@axe-core/playwright";
import {test,expect} from "@playwright/test";
import {fileURLToPath} from "node:url";
import {rolldown} from "rolldown";
// Opt-in editing aids (docs/EDITING_AIDS.md) over the real Rust/Wasm candidate V4 owner: show blocks, invisible
// characters and the focused-block attribute are painted outside the editable DOM. Caret movement, typing, history
// and Copy must be identical with the aids on and off, and toggling is never an Undo step.
let statics="",interchange="";
test.beforeAll(async()=>{
 const bundle=await rolldown({input:fileURLToPath(new URL("../../packages/breditor-editor/src/static_document.ts",import.meta.url)),platform:"browser",logLevel:"silent"});
 statics=(await bundle.generate({format:"esm"})).output[0].code;await bundle.close();
 const exporter=await rolldown({input:fileURLToPath(new URL("../../packages/breditor-interchange/src/index.ts",import.meta.url)),platform:"browser",logLevel:"silent"});
 interchange=(await exporter.generate({format:"esm"})).output[0].code;await exporter.close();
});
test.beforeEach(async({page})=>{
 await page.route("**/static.js",route=>route.fulfill({status:200,contentType:"text/javascript; charset=utf-8",body:statics}));
 await page.route("**/interchange.js",route=>route.fulfill({status:200,contentType:"text/javascript; charset=utf-8",body:interchange}));
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const api=await import("/rich.js");
  const text=value=>value?[{kind:"text",text:value,formats:[]}]:[];
  const node=(type,id,children=[],extra={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id,...Object.fromEntries(Object.entries(extra).map(([k,v])=>[`breditor/${k}`,v]))},children});
  const paragraph=(id,value)=>node("paragraph",id,text(value));
  const cell=(r,c)=>node("table-cell",`cell-${r}-${c}`,[paragraph(`p-${r}-${c}`,`${r} ${c}`)],{"column-id":c,header:false});
  const row=r=>node("table-row",`row-${r}`,[cell(r,"a"),cell(r,"b")],{"row-id":r});
  const table=node("table","tbl",[row("r1"),row("r2"),paragraph("cap","Table caption")],{"table-id":"t",columns:[{id:"a",width:160},{id:"b",width:160}],merges:[],"retracted-merges":[]});
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[
   node("heading","h",text("Show blocks"),{level:2}),
   paragraph("p","one two\u00a0three\nfour five"),
   node("bullet-list","L",[node("list-item","li",[paragraph("lp","Item one")])]),
   node("blockquote","Q",[paragraph("qp","Quoted words")]),
   node("code-block","code",text("let x = 1;")),
   table,
   node("details","d",[node("details-summary","s",text("More")),paragraph("dp","Body text")],{"details-open":true}),
   node("page-break","pb"),
   paragraph("tail","last line\n"),
  ]};
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const profile=api.compileStandardRichProfileV4(window.rich.wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:9,schema:{name:"example/aids",version:4},extensions:[]}));
  const presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson()),binding=profile.descriptor();
  const host=document.createElement("main");host.style.cssText="max-width:720px";document.body.append(host);window.errors=[];
  let aids,controls;
  const mount=options=>{
   controls?.dispose();aids?.dispose();window.editor?.dispose();host.replaceChildren();
   const core=profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:canonical(root)}));
   window.editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV4(core,presentation),onError:error=>window.errors.push(String(error))});window.core=core;
   aids=options?api.mountRichEditingAids(window.editor,options):undefined;controls=aids?api.mountRichEditingAidsControls(window.editor.toolbar,aids):undefined;window.aids=aids;
  };
  const frame=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  window.dt={api,mount,frame,profile};mount({});
 });
});
const settle=page=>page.evaluate(()=>window.dt.frame());
const toggle=(page,name)=>page.getByRole("button",{name,exact:true});
const at=page=>page.evaluate(()=>{const s=window.core.view().selection;return (s?.kind==="text"?`${s.anchor.block}:${s.anchor.offset}-${s.focus.block}:${s.focus.offset}`:`${s?.kind}:${s?.block??""}`).replace(/br:[0-9a-f-]{36}:/g,"br:*:");});
/** The settled logical selection: read until two reads a few frames apart agree (input and selection sync are asynchronous). */
const stable=async page=>{let previous=await at(page);for(let round=0;round<20;round++){await page.evaluate(()=>window.dt.frame());await page.waitForTimeout(20);const next=await at(page);if(next===previous)return next;previous=next;}return previous;};

test("show blocks outlines and labels every block kind outside the editable DOM",async({page})=>{
 await page.setViewportSize({width:1000,height:2000});
 const read=()=>page.evaluate(()=>({html:window.editor.surface.innerHTML,doc:window.core.documentJson(),undo:window.core.view().undoDepth}));
 const before=await read();
 await toggle(page,"Show blocks").click();await settle(page);
 await expect(toggle(page,"Show blocks")).toHaveAttribute("aria-pressed","true");
 const result=await page.evaluate(()=>{
  const overlay=document.querySelector("[data-breditor-editing-aids]"),surface=window.editor.surface;
  const labels=Object.fromEntries([...overlay.querySelectorAll(".breditor-aid-label")].map(label=>[label.dataset.aidLabel,label.textContent]));
  // Each box matches its block's border box; each label sits inside it.
  const fits=[...overlay.querySelectorAll(".breditor-aid-block")].every(box=>{const block=surface.querySelector(`[data-rich-block="${CSS.escape(box.dataset.aidBlock)}"]`),a=block.getBoundingClientRect(),b=box.getBoundingClientRect(),near=(x,y)=>Math.abs(x-y)<1.5;
   const label=overlay.querySelector(`.breditor-aid-label[data-aid-label="${CSS.escape(box.dataset.aidBlock)}"]`).getBoundingClientRect();
   return near(a.left,b.left)&&near(a.top,b.top)&&near(a.width,b.width)&&near(a.height,b.height)&&label.left>=b.left-1&&label.right<=b.right+1&&label.top>=b.top-1;});
  const style=getComputedStyle(overlay);
  return {labels,fits,inside:surface.contains(overlay),hidden:overlay.getAttribute("aria-hidden"),pointer:style.pointerEvents,position:style.position};
 });
 expect(result.labels).toMatchObject({h:"Heading 2",p:"Paragraph",L:"Bulleted list",li:"List item",lp:"Paragraph",Q:"Quote",qp:"Paragraph",code:"Code block",tbl:"Table",cap:"Caption",d:"Collapsible section",s:"Section summary",dp:"Paragraph",pb:"Page break",tail:"Paragraph"});
 expect(result).toMatchObject({fits:true,inside:false,hidden:"true",pointer:"none",position:"fixed"});
 expect(await read()).toEqual(before);
 // A click through a label still places the caret in the text below it (the layer is inert to the pointer).
 const label=await page.locator('.breditor-aid-label[data-aid-label="qp"]').boundingBox();
 await page.mouse.click(label.x+label.width/2,label.y+label.height/2);
 await expect.poll(()=>page.evaluate(()=>window.core.view().selection?.focus?.block)).toBe("qp");
 // Toggling never changed content, history or the editable DOM.
 await toggle(page,"Show blocks").click();await settle(page);
 expect(await page.locator("[data-breditor-editing-aids] > *").count()).toBe(0);
 const after=await read();expect({doc:after.doc,undo:after.undo}).toEqual({doc:before.doc,undo:before.undo});
 expect(await page.evaluate(()=>window.errors)).toEqual([]);
});

test("invisible characters sit on their characters and paragraph ends after the last one",async({page})=>{
 await page.setViewportSize({width:1000,height:2000});
 await toggle(page,"Show invisible characters").click();await settle(page);
 const result=await page.evaluate(()=>{
  const overlay=document.querySelector("[data-breditor-editing-aids]"),surface=window.editor.surface,marks=[...overlay.querySelectorAll(".breditor-aid-char")];
  const kinds={};for(const mark of marks)kinds[mark.dataset.aidKind]=(kinds[mark.dataset.aidKind]??0)+1;
  const block=surface.querySelector('[data-rich-text="p"]'),textNode=block.firstChild,range=document.createRange();
  const charRect=index=>{range.setStart(textNode,index);range.setEnd(textNode,index+1);return [...range.getClientRects()].find(rect=>rect.height>0);};
  const center=rect=>({x:rect.left+rect.width/2,y:rect.top+rect.height/2});
  // "one two\u00a0three\nfour five": the first space is index 3, the NBSP index 7.
  const space=charRect(3),nbsp=charRect(7);
  const hit=(rect,kind)=>marks.some(mark=>{if(mark.dataset.aidKind!==kind)return false;const m=center(mark.getBoundingClientRect()),c=center(rect);return Math.abs(m.x-c.x)<1.5&&Math.abs(m.y-c.y)<1.5;});
  // The paragraph mark of "qp" starts at the right edge of its last character.
  const qp=surface.querySelector('[data-rich-text="qp"]').firstChild;range.setStart(qp,qp.length-1);range.setEnd(qp,qp.length);const last=range.getBoundingClientRect();
  const qpEnd=marks.some(mark=>mark.dataset.aidKind==="blockEnd"&&Math.abs(mark.getBoundingClientRect().left-last.right)<1.5&&Math.abs(mark.getBoundingClientRect().top-last.top)<1.5);
  // The trailing hard break of "tail" puts the paragraph mark on the empty last line.
  const tail=surface.querySelector('[data-rich-text="tail"] [data-rich-trailing-break]').getBoundingClientRect();
  const tailEnd=marks.some(mark=>mark.dataset.aidKind==="blockEnd"&&Math.abs(mark.getBoundingClientRect().top-tail.top)<2);
  const text=["space","nbsp","hardBreak","blockEnd"].map(kind=>marks.find(mark=>mark.dataset.aidKind===kind)?.textContent);
  return {kinds,space:hit(space,"space"),nbsp:hit(nbsp,"nbsp"),qpEnd,tailEnd,text,textInSurface:surface.textContent.includes("¶")||surface.textContent.includes("·")};
 });
 // Text blocks: h p lp qp code p-r1-a p-r1-b p-r2-a p-r2-b cap s dp tail = 13 paragraph marks.
 expect(result.kinds.blockEnd).toBe(13);
 expect(result.kinds.hardBreak).toBe(2);expect(result.kinds.nbsp).toBe(1);
 // Spaces: "Show blocks" 1, "one two…four five" 2, "Item one" 1, "Quoted words" 1, "let x = 1;" 3, four cells 4, "Table caption" 1, "Body text" 1, "last line" 1.
 expect(result.kinds.space).toBe(15);
 expect(result).toMatchObject({space:true,nbsp:true,qpEnd:true,tailEnd:true,text:["·","°","↵","¶"],textInSurface:false});
});

/** One scripted session of real keyboard caret movement, selection, typing, Enter and Backspace. */
async function session(page){
 await page.locator('[data-rich-text="p"]').click();
 await page.evaluate(()=>window.editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block:"p",offset:"0",affinity:"after"},focus:{block:"p",offset:"0",affinity:"after"}}}));
 const trace=[];const step=async(action,value)=>{if(action==="press")await page.keyboard.press(value);else await page.keyboard.type(value);trace.push(await stable(page));};
 for(const key of ["ArrowRight","ArrowRight","ArrowRight","ArrowRight","End","ArrowLeft","ArrowDown","ArrowUp","Home","Shift+ArrowRight","Shift+ArrowRight"])await step("press",key);
 await step("type","XY ");await step("press","ArrowRight");
 // Firefox sends the nonbreaking space through composition. Settle it before the next key
 // so the history comparison receives the same input sequence with and without the overlay.
 await step("type","\u00a0");await step("type","z");
 await step("press","Enter");await step("type","new words");await step("press","Backspace");await step("press","Shift+Enter");await step("type","q");
 await page.locator('[data-rich-text="qp"]').click({position:{x:4,y:4}});trace.push(await stable(page));
 await step("press","End");await step("type"," more");await step("press","ArrowDown");await step("press","ArrowDown");
 const state=await page.evaluate(()=>({document:JSON.parse(window.core.documentJson().replace(/br:[0-9a-f-]{36}:/g,"br:*:")).root,undo:window.core.view().undoDepth,errors:window.errors}));
 await page.keyboard.press(process.platform==="darwin"?"Meta+z":"Control+z");
 const undone=await page.evaluate(()=>({document:JSON.parse(window.core.documentJson().replace(/br:[0-9a-f-]{36}:/g,"br:*:")).root,undo:window.core.view().undoDepth}));
 return {trace,state,undone};
}

test("caret movement, typing, history and Copy are identical with the aids on and off",async({page})=>{
 await page.evaluate(()=>window.dt.mount(undefined));
 const plain=await session(page);
 await page.evaluate(()=>window.dt.mount({showBlocks:true,invisibles:true,focus:true}));await settle(page);
 expect(await page.locator("[data-breditor-editing-aids] .breditor-aid-char").count()).toBeGreaterThan(0);
 const aided=await session(page);
 expect(aided).toEqual(plain);
 expect(plain.state.errors).toEqual([]);
 // Copy of the same selection carries byte-identical flavors.
 const copy=()=>page.evaluate(()=>{
  window.editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block:"qp",offset:"0",affinity:"after"},focus:{block:"qp",offset:"6",affinity:"after"}}});
  const data=new DataTransfer(),event=new ClipboardEvent("copy",{bubbles:true,cancelable:true,clipboardData:data});window.editor.surface.dispatchEvent(event);
  const source=event.clipboardData??data;return Object.fromEntries(source.types.map(type=>[type,source.getData(type)]));
 });
 await page.evaluate(()=>window.dt.mount({showBlocks:true,invisibles:true,focus:true}));await settle(page);const on=await copy();
 await page.evaluate(()=>window.dt.mount(undefined));const off=await copy();
 expect(on).toEqual(off);expect(Object.keys(on).length).toBeGreaterThan(0);
});

test("keyboard shortcuts and toolbar toggles are not edits and not Undo steps",async({page})=>{
 await page.locator('[data-rich-text="p"]').click();
 await page.keyboard.type("ab");
 const before=await page.evaluate(()=>({doc:window.core.documentJson(),undo:window.core.view().undoDepth,selection:JSON.stringify(window.core.view().selection)}));
 await page.keyboard.press("Control+Alt+Shift+KeyB");await page.keyboard.press("Control+Alt+Shift+KeyP");await settle(page);
 expect(await page.evaluate(()=>window.aids.state())).toEqual({showBlocks:true,invisibles:true,focus:false,minimap:false,disposed:false});
 await expect(toggle(page,"Show blocks")).toHaveAttribute("aria-pressed","true");
 await toggle(page,"Show invisible characters").click();
 expect(await page.evaluate(()=>window.aids.state().invisibles)).toBe(false);
 expect(await page.evaluate(()=>({doc:window.core.documentJson(),undo:window.core.view().undoDepth,selection:JSON.stringify(window.core.view().selection)}))).toEqual(before);
 // Typing continues in the same group and one Undo removes only the typed text.
 await page.keyboard.type("c");
 await page.keyboard.press(process.platform==="darwin"?"Meta+z":"Control+z");
 expect(await page.evaluate(()=>JSON.parse(window.core.documentJson()).root.children[1].children[0].text.startsWith("one"))).toBe(true);
 expect(await page.evaluate(()=>window.errors)).toEqual([]);
});

test("the focused block carries an attribute only, following the caret",async({page})=>{
 await page.evaluate(()=>window.dt.mount({focus:true}));
 const text=await page.evaluate(()=>window.editor.surface.textContent);
 await page.locator('[data-rich-text="lp"]').click();
 await expect(page.locator("[data-breditor-focused]")).toHaveAttribute("data-rich-block","lp");
 await page.locator('[data-rich-text="dp"]').click();
 await expect(page.locator("[data-breditor-focused]")).toHaveAttribute("data-rich-block","dp");
 await page.keyboard.type("!");
 await expect(page.locator("[data-breditor-focused]")).toHaveCount(1);
 expect(await page.evaluate(()=>window.editor.surface.textContent.replace("!",""))).toBe(text);
 await page.evaluate(()=>window.aids.dispose());
 await expect(page.locator("[data-breditor-focused]")).toHaveCount(0);
});

test("only the visible part of the surface is painted and scrolling repaints",async({page})=>{
 await page.setViewportSize({width:1000,height:300});
 await page.evaluate(()=>window.dt.mount({showBlocks:true,invisibles:true}));
 await page.evaluate(()=>window.editor.surface.querySelector('[data-rich-block="h"]').scrollIntoView({block:"start"}));await settle(page);
 const labels=()=>page.evaluate(()=>[...document.querySelectorAll(".breditor-aid-label")].map(label=>label.dataset.aidLabel));
 expect(await labels()).toContain("h");expect(await labels()).not.toContain("tail");
 await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));await settle(page);
 expect(await labels()).toContain("tail");expect(await labels()).not.toContain("h");
 // Every painted marker stays inside the viewport.
 expect(await page.evaluate(()=>[...document.querySelectorAll("[data-breditor-editing-aids] > *")].every(node=>{const r=node.getBoundingClientRect();return r.bottom>=0&&r.top<=innerHeight;}))).toBe(true);
});

/** A fixed 120×(viewport) sidebar outside the editor that hosts the minimap. */
const mountMinimap=(page,pageScroller)=>page.evaluate(pageScroller=>{
 document.querySelector("#minimap-host")?.remove();
 const aside=document.createElement("aside");aside.id="minimap-host";aside.style.cssText="position:fixed;top:0;right:0;width:120px;height:100vh;background:#fafafa";document.body.append(aside);
 window.dt.mount({minimap:{container:aside,scroller:document[pageScroller]}});
},pageScroller);

test("the minimap is inert: typing, caret, history, Copy and static output are unchanged",async({page})=>{
 await page.setViewportSize({width:1000,height:400});
 await page.evaluate(()=>window.dt.mount(undefined));
 const plain=await session(page);
 await mountMinimap(page);await settle(page);
 await expect.poll(()=>page.locator("[data-breditor-minimap] .breditor-minimap-block").count()).toBeGreaterThan(10);
 const aided=await session(page);
 expect(aided).toEqual(plain);expect(plain.state.errors).toEqual([]);
 const read=()=>page.evaluate(async()=>{
  const {renderStaticDocument}=await import("/static.js");
  window.editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block:"qp",offset:"0",affinity:"after"},focus:{block:"qp",offset:"6",affinity:"after"}}});
  const data=new DataTransfer(),event=new ClipboardEvent("copy",{bubbles:true,cancelable:true,clipboardData:data});window.editor.surface.dispatchEvent(event);
  const source=event.clipboardData??data;
  return {copy:Object.fromEntries(source.types.map(type=>[type,source.getData(type)])),static:renderStaticDocument(window.core.documentJson(),{fragment:true}),html:window.editor.surface.innerHTML.replace(/ data-breditor-focused=""/g,""),undo:window.core.view().undoDepth};
 });
 await mountMinimap(page);await settle(page);const on=await read();
 await page.evaluate(()=>window.dt.mount(undefined));const off=await read();
 expect(on).toEqual(off);expect(Object.keys(on.copy).length).toBeGreaterThan(0);expect(on.static).not.toContain("minimap");
 // Nothing of the minimap is exposed: aria-hidden, no text, ids, focus stops or editable content, outside the surface.
 await mountMinimap(page);await settle(page);
 const exposed=await page.evaluate(()=>{const root=document.querySelector("[data-breditor-minimap]");return {hidden:root.getAttribute("aria-hidden"),text:root.textContent,interactive:root.querySelectorAll("[id],[tabindex],[contenteditable],a,button,input").length,inside:window.editor.surface.contains(root)};});
 expect(exposed).toEqual({hidden:"true",text:"",interactive:0,inside:false});
 expect(await page.locator("[data-breditor-minimap]").ariaSnapshot()).toBe("");
});

test("the minimap indicator tracks scrolling and click or drag scrolls the editor only",async({page})=>{
 await page.setViewportSize({width:1000,height:300});
 await mountMinimap(page);
 await page.locator('[data-rich-text="p"]').click();
 // Chromium can deliver selectionchange after the click has returned.
 await expect.poll(()=>page.evaluate(()=>window.core.view().selection?.focus?.block)).toBe("p");
 const snapshot=()=>page.evaluate(()=>({selection:window.core.view().selection,doc:window.core.documentJson(),undo:window.core.view().undoDepth}));
 const before=await snapshot();
 await page.evaluate(()=>window.scrollTo(0,0));await settle(page);
 const view=()=>page.evaluate(()=>{const indicator=document.querySelector(".breditor-minimap-viewport"),surface=window.editor.surface.getBoundingClientRect();
  return {top:Number(indicator.dataset.viewTop),bottom:Number(indicator.dataset.viewBottom),expectedTop:Math.min(Math.max(0,-surface.top),surface.height),expectedBottom:Math.min(Math.max(0,innerHeight-surface.top),surface.height),surfaceTop:surface.top+scrollY,scrollY,box:indicator.getBoundingClientRect().toJSON(),map:document.querySelector("[data-breditor-minimap]").getBoundingClientRect().toJSON()};});
 const near=(a,b)=>Math.abs(a-b)<=1.5;
 let v=await view();expect(near(v.top,v.expectedTop)&&near(v.bottom,v.expectedBottom)).toBe(true);
 // Above the editor the indicator is a thin line at the top. The page scrolls into the editor; it follows.
 expect(v.top).toBe(0);const into=Math.round(v.surfaceTop+100);
 await page.evaluate(y=>window.scrollTo(0,y),into);await settle(page);
 v=await view();expect(v.scrollY).toBe(into);expect(v.top).toBeGreaterThan(90);expect(near(v.top,v.expectedTop)&&near(v.bottom,v.expectedBottom)).toBe(true);
 // Click near the bottom of the overview: the viewport moves down there.
 const content=await page.locator(".breditor-minimap-content").boundingBox();
 await page.mouse.click(content.x+content.width/2,content.y+content.height-2);await settle(page);
 const clicked=await view();expect(clicked.scrollY).toBeGreaterThan(into);expect(near(clicked.top,clicked.expectedTop)).toBe(true);
 // Drag the indicator back to the top.
 await page.mouse.move(clicked.box.x+clicked.box.width/2,clicked.box.y+clicked.box.height/2);await page.mouse.down();
 await page.mouse.move(clicked.box.x+clicked.box.width/2,clicked.map.y-50,{steps:5});await page.mouse.up();await settle(page);
 v=await view();expect(v.scrollY).toBeLessThan(clicked.scrollY);expect(v.top).toBe(0);
 // Focus, selection, document and history are untouched by minimap use.
 expect(await page.evaluate(()=>window.editor.surface.contains(document.activeElement)||document.activeElement===window.editor.surface)).toBe(true);
 expect(await snapshot()).toEqual(before);
 // Local edits rebuild the overview: a new paragraph adds a box.
 const boxes=()=>page.locator("[data-breditor-minimap] .breditor-minimap-block").count();
 const count=await boxes();
 await page.locator('[data-rich-text="p"]').click();await page.keyboard.press("End");await page.keyboard.press("Enter");await page.keyboard.type("added");
 await expect.poll(boxes).toBe(count+1);
 // A scrolling surface is detected as the scroll container.
 await page.evaluate(()=>{window.editor.surface.style.maxHeight="150px";window.editor.surface.style.overflowY="auto";window.scrollTo(0,0);});
 await page.evaluate(()=>window.aids.refresh());await page.waitForTimeout(150);await settle(page);
 await page.evaluate(()=>window.editor.surface.scrollTop=200);await settle(page);
 await expect.poll(()=>page.evaluate(()=>Number(document.querySelector(".breditor-minimap-viewport").dataset.viewTop))).toBe(200);
 const inner=await page.locator(".breditor-minimap-content").boundingBox();
 await page.mouse.click(inner.x+inner.width/2,inner.y+2);
 expect(await page.evaluate(()=>window.editor.surface.scrollTop)).toBe(0);
 await page.evaluate(()=>window.aids.dispose());
 await expect(page.locator("[data-breditor-minimap]")).toHaveCount(0);
 expect(await page.evaluate(()=>window.errors)).toEqual([]);
});

for(const scroller of ["body","documentElement"]){
 test(`the minimap drives page scrolling with document.${scroller} as its scroller`,async({page})=>{
  await page.setViewportSize({width:1000,height:300});
  await mountMinimap(page,scroller);
  await page.locator('[data-rich-text="p"]').click();
  await expect.poll(()=>page.evaluate(()=>window.core.view().selection?.focus?.block)).toBe("p");
  const snapshot=()=>page.evaluate(()=>{
   const {selection,undoDepth}=window.core.view();
   return {selection,undoDepth,document:window.core.documentJson(),focused:document.activeElement===window.editor.surface};
  });
  await page.evaluate(()=>window.scrollTo(0,window.editor.surface.getBoundingClientRect().top+scrollY+150));
  const indicator=page.locator(".breditor-minimap-viewport");
  await expect.poll(async()=>Number(await indicator.getAttribute("data-view-top"))).toBeGreaterThan(80);
  const before=await snapshot(),scrolled=await page.evaluate(()=>scrollY);
  expect(before.focused).toBe(true);
  await page.locator("[data-breditor-minimap]").click({position:{x:50,y:2}});
  await expect.poll(()=>page.evaluate(()=>scrollY)).toBeLessThan(scrolled);
  expect(await snapshot()).toEqual(before);
 });
}

for(const reason of ["pointer capture is lost","the minimap is hidden"]){
 test(`a minimap drag ends when ${reason}`,async({page})=>{
  await page.setViewportSize({width:1000,height:300});
  await mountMinimap(page);
  const minimap=page.locator("[data-breditor-minimap]");
  const indicator=minimap.locator(".breditor-minimap-viewport");
  const viewport=()=>indicator.evaluate(element=>element.dataset.viewTop);
  const dragMarker="data-dragging";
  await expect(indicator).toBeVisible();
  await page.evaluate(()=>window.scrollTo(0,window.editor.surface.offsetTop+100));
  await expect.poll(async()=>Number(await viewport())).toBeGreaterThan(0);
  await minimap.evaluate(element=>{
   element.addEventListener("pointerdown",event=>{window.minimapPointer=event.pointerId;},{once:true});
  });
  const marker=await indicator.boundingBox(),map=await minimap.boundingBox();
  const x=marker.x+marker.width/2,y=marker.y+marker.height/2;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await expect(minimap).toHaveAttribute(dragMarker,"");
  await page.mouse.move(x+1,y);
  const before=await viewport();
  expect(await minimap.evaluate(element=>element.hasPointerCapture(window.minimapPointer))).toBe(true);
  if(reason==="pointer capture is lost"){
   await minimap.evaluate(element=>element.releasePointerCapture(window.minimapPointer));
  }else{
   await page.evaluate(()=>{window.aids.setMinimap(false);window.aids.setMinimap(true);});
   await expect(indicator).toBeVisible();
  }
  await page.mouse.move(x,map.y+2);
  await expect(minimap).not.toHaveAttribute(dragMarker,"");
  expect(await viewport()).toBe(before);
  await page.mouse.up();
 });
}

/** A synthetic press from another pointer (a pen or a second finger) at container-relative `y`. */
const pressOtherPointer=(minimap,y)=>minimap.evaluate((element,y)=>{
 const map=element.getBoundingClientRect(),scroll=scrollY;
 element.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,cancelable:true,pointerId:7,pointerType:"pen",isPrimary:true,button:0,buttons:1,clientX:map.left+map.width/2,clientY:map.top+y}));
 return {before:scroll,after:scrollY};
},y);

test("a stale minimap drag does not swallow the next press, but a captured drag keeps its pointer",async({page})=>{
 await page.setViewportSize({width:1000,height:300});
 await mountMinimap(page);
 const minimap=page.locator("[data-breditor-minimap]"),indicator=minimap.locator(".breditor-minimap-viewport");
 await expect(indicator).toBeVisible();
 await page.evaluate(()=>window.scrollTo(0,window.editor.surface.offsetTop+100));await settle(page);
 const snapshot=()=>page.evaluate(()=>({selection:window.core.view().selection,doc:window.core.documentJson(),undo:window.core.view().undoDepth}));
 const before=await snapshot();
 // A held, captured mouse drag: a press from another pointer is ignored and the mouse keeps dragging.
 let marker=await indicator.boundingBox();const x=marker.x+marker.width/2,y=marker.y+marker.height/2;
 await page.mouse.move(x,y);await page.mouse.down();
 await expect(minimap).toHaveAttribute("data-dragging","");
 const ignored=await pressOtherPointer(minimap,2);expect(ignored.after).toBe(ignored.before);
 await page.mouse.move(x,y+10,{steps:2});
 await expect.poll(()=>page.evaluate(()=>scrollY)).toBeGreaterThan(ignored.before);
 await page.mouse.up();await expect(minimap).not.toHaveAttribute("data-dragging","");
 // Without pointer capture (setPointerCapture refused) a release outside the minimap never reaches it: the drag
 // goes stale. The next press, from a new pointer, ends it and starts its own drag.
 await minimap.evaluate(element=>{element.setPointerCapture=()=>{throw new DOMException("refused","NotFoundError");};});
 await page.evaluate(()=>window.scrollTo(0,window.editor.surface.offsetTop+100));await settle(page);
 marker=await indicator.boundingBox();
 await page.mouse.move(marker.x+marker.width/2,marker.y+marker.height/2);await page.mouse.down();
 await expect(minimap).toHaveAttribute("data-dragging","");
 await page.mouse.move(200,150,{steps:3});await page.mouse.up();
 await expect(minimap).toHaveAttribute("data-dragging","");
 const pressed=await pressOtherPointer(minimap,2);
 expect(pressed.after).toBeLessThan(pressed.before);await expect(minimap).toHaveAttribute("data-dragging","");
 // The new drag belongs to the pen, and the pen's release ends it.
 await minimap.evaluate(element=>element.dispatchEvent(new PointerEvent("pointerup",{bubbles:true,pointerId:7,pointerType:"pen",button:0,buttons:0})));
 await expect(minimap).not.toHaveAttribute("data-dragging","");
 // A stale drag also ends when its pointer moves over the minimap with no button held, without scrolling.
 marker=await indicator.boundingBox();
 await page.mouse.move(marker.x+marker.width/2,marker.y+marker.height/2);await page.mouse.down();
 await page.mouse.move(200,150,{steps:3});await page.mouse.up();
 await expect(minimap).toHaveAttribute("data-dragging","");
 const still=await page.evaluate(()=>scrollY),map=await minimap.boundingBox();
 await page.mouse.move(map.x+map.width/2,map.y+map.height-4,{steps:3});
 await expect(minimap).not.toHaveAttribute("data-dragging","");
 expect(await page.evaluate(()=>scrollY)).toBe(still);
 expect(await snapshot()).toEqual(before);expect(await page.evaluate(()=>window.errors)).toEqual([]);
});

test("a long document is scaled to the minimap width and the overview scrolls with the editor",async({page})=>{
 await page.setViewportSize({width:1000,height:300});
 await mountMinimap(page);
 const minimap=page.locator("[data-breditor-minimap]"),content=minimap.locator(".breditor-minimap-content");
 // A 12000px-tall surface: fitting its height into the 300px minimap would shrink it 40×; scaling by the 120px
 // width keeps it about 6× smaller, so the overview (about 2000px) is taller than the minimap and scrolls.
 await page.evaluate(()=>{window.editor.surface.style.minHeight="12000px";window.scrollTo(0,0);window.aids.refresh();});
 await expect.poll(async()=>(await content.boundingBox())?.height??0).toBeGreaterThan(1000);
 const read=()=>page.evaluate(()=>{const box=selector=>document.querySelector(selector).getBoundingClientRect().toJSON();
  return {map:box("[data-breditor-minimap]"),content:box(".breditor-minimap-content"),indicator:box(".breditor-minimap-viewport"),surface:window.editor.surface.getBoundingClientRect().toJSON(),scrollY};});
 const near=(a,b,tolerance=1.5)=>Math.abs(a-b)<=tolerance;
 let v=await read();
 expect(near(v.content.width,v.map.width)).toBe(true);
 expect(near(v.content.height,v.surface.height*v.map.width/v.surface.width,2)).toBe(true);
 const block=await minimap.locator(".breditor-minimap-block").first().boundingBox();
 expect(block.width).toBeGreaterThan(v.map.width/2);
 expect(near(v.content.y,v.map.y)).toBe(true);
 // Half way and at the end of the page the overview has moved up with the editor; at the end its bottom meets the
 // minimap's bottom, and the indicator always stays inside the minimap.
 for(const fraction of [0.5,1]){
  await page.evaluate(fraction=>window.scrollTo(0,Math.round((document.scrollingElement.scrollHeight-innerHeight)*fraction)),fraction);await settle(page);
  v=await read();
  expect(v.content.y).toBeLessThan(v.map.y-100);
  expect(v.indicator.y).toBeGreaterThanOrEqual(v.map.y-1);expect(v.indicator.y+v.indicator.height).toBeLessThanOrEqual(v.map.y+v.map.height+1);
 }
 expect(near(v.content.y+v.content.height,v.map.y+v.map.height)).toBe(true);
 expect(near(v.indicator.y+v.indicator.height,v.map.y+v.map.height)).toBe(true);
 // Dragging the indicator up keeps it under the pointer although the overview scrolls beneath it.
 const x=v.indicator.x+v.indicator.width/2,start=v.indicator.y+v.indicator.height/2,grab=start-v.indicator.y;
 await page.mouse.move(x,start);await page.mouse.down();
 for(const step of [40,80,120]){
  await page.mouse.move(x,start-step);await settle(page);
  const now=await read();
  expect(now.scrollY).toBeLessThan(v.scrollY);
  expect(near(now.indicator.y+grab,start-step,2)).toBe(true);
 }
 await page.mouse.up();
 await expect(minimap).not.toHaveAttribute("data-dragging","");
 expect(await page.evaluate(()=>window.errors)).toEqual([]);
});

// ---- Byte-for-byte presentation-only proof, zero-width marks, accessibility and contrast ----

/** Text with every invisible kind the aids mark: NBSP, ZWSP, soft hyphen, line separator, tab, ZWNJ, word joiner and an emoji ZWJ sequence. */
const awkward=" a\u00a0b\u200bc\u00add\u2028e\tf\u200cg\u2060h 👩\u200d💻 i";
const insertAwkward=page=>page.evaluate(text=>{window.editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block:"qp",offset:"0",affinity:"after"},focus:{block:"qp",offset:"0",affinity:"after"}}});window.editor.execute({kind:"insertPlainText",text});},awkward);
/**
 * One scripted session: real typing (and, in Chromium, a real IME composition), a pasted run of invisible characters,
 * Enter, Shift+Enter, Backspace and a selection replacement; then every read path: model text and offsets, DOM text,
 * the native selection string, find, writing counts, Copy flavors, static rendering, HTML and Markdown export, and
 * Undo/Redo results.
 */
async function workload(page,browserName){
 await page.locator('[data-rich-text="qp"]').click();
 await page.keyboard.press("End");await page.keyboard.type(" typed words");
 if(browserName==="chromium"){
  const cdp=await page.context().newCDPSession(page);
  await page.keyboard.type(" ");
  await cdp.send("Input.imeSetComposition",{text:"に",selectionStart:1,selectionEnd:1});
  await cdp.send("Input.imeSetComposition",{text:"にほ",selectionStart:2,selectionEnd:2});
  await cdp.send("Input.insertText",{text:"日本"});await cdp.detach();
 }
 await stable(page);
 await page.evaluate(text=>window.editor.execute({kind:"insertPlainText",text}),awkward);
 await page.keyboard.press("Shift+Enter");await page.keyboard.type("next line");
 await page.keyboard.press("Enter");await page.keyboard.type("x  y");await page.keyboard.press("Backspace");
 for(let i=0;i<3;i++)await page.keyboard.press("Shift+ArrowLeft");await page.keyboard.type("replaced");
 await stable(page);
 return page.evaluate(async()=>{
  const {renderStaticDocument}=await import("/static.js"),{createRichInterchange}=await import("/interchange.js");
  const core=window.core,editor=window.editor,surface=editor.surface,clean=value=>value.replace(/br:[0-9a-f-]{36}:/g,"br:*:");
  const documentJson=clean(core.documentJson()),view=core.view();
  const find=pattern=>{const results=editor.findText({pattern,mode:"literal",caseSensitive:false,wholeWords:false}),metadata=results.metadata();results.dispose();return {count:metadata.count,matches:metadata.matches};};
  const search=Object.fromEntries([" ","\u00a0","\u200b","\u00ad","\u2028","\t","typed","日本","👩\u200d💻","d\u2028e"].map(pattern=>[JSON.stringify(pattern),find(pattern)]));
  const counts=core.supportsWritingTools?.()===true?core.writingTools().counts:null;
  // DOM reads: block text, a native range over the edited paragraph, and the browser's own selection string.
  const block=surface.querySelector('[data-rich-text="qp"]'),range=document.createRange();range.selectNodeContents(block);
  const native=document.getSelection();native.removeAllRanges();native.addRange(range);
  const dom={text:surface.textContent,html:clean(surface.innerHTML.replace(/ data-breditor-focused=""/g,"")),range:range.toString(),selection:native.toString()};
  // Copy of a model selection spanning the edit.
  editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block:"qp",offset:"0",affinity:"after"},focus:{block:"qp",offset:"12",affinity:"after"}}});
  const data=new DataTransfer(),event=new ClipboardEvent("copy",{bubbles:true,cancelable:true,clipboardData:data});surface.dispatchEvent(event);
  const source=event.clipboardData??data,copy=Object.fromEntries(source.types.map(type=>[type,clean(source.getData(type))]));
  // Export: static rendering and the interchange HTML/Markdown writers over a whole-document copy.
  const exporter=window.dt.profile.createDocumentEditor(core.documentJson());let exported;
  try{exporter.selectDocument();const transfer=exporter.copyDocument().structuredJson,io=createRichInterchange(exporter),html=io.exportHtml(transfer),markdown=io.exportMarkdown(transfer);
   exported={html:html.ok?clean(html.value):`error ${html.error}`,markdown:markdown.ok?clean(markdown.value):`error ${markdown.error}`};}finally{exporter.dispose?.();}
  const statics=clean(renderStaticDocument(core.documentJson(),{fragment:true}));
  const history=[];
  for(const step of ["undo","undo","redo"]){
   editor.execute({kind:step});
   history.push({document:clean(core.documentJson()),undo:core.view().undoDepth,redo:core.view().redoDepth});
  }
  return {documentJson,selection:clean(JSON.stringify(view.selection)),undo:view.undoDepth,search,counts,dom,copy,exported,statics,history,errors:window.errors};
 });
}

test("edits, IME, find, counts, Copy, export and Undo are byte-identical with the aids on and off",async({page,browserName})=>{
 await page.setViewportSize({width:1000,height:2000});
 await page.evaluate(()=>window.dt.mount(undefined));
 const off=await workload(page,browserName);
 expect(off.errors).toEqual([]);
 await page.evaluate(()=>window.dt.mount({showBlocks:true,invisibles:true,focus:true}));await settle(page);
 const on=await workload(page,browserName);
 // The aids really painted the awkward characters while the session ran.
 await settle(page);
 const kinds=await page.evaluate(()=>[...new Set([...document.querySelectorAll("[data-breditor-editing-aids] .breditor-aid-char")].map(mark=>mark.dataset.aidKind))].sort());
 expect(kinds).toEqual(expect.arrayContaining(["blockEnd","hardBreak","nbsp","space"]));
 expect(on).toEqual(off);
 // The reads saw the real characters, so the comparison is meaningful.
 expect(off.dom.text).toContain("\u200b");expect(off.search[JSON.stringify("\u200b")].count).toBe("1");
 expect(off.exported.html).toContain("replaced");expect(off.exported.markdown).toContain("replaced");
 expect(Object.keys(off.copy).length).toBeGreaterThan(0);
 if(off.counts)expect(Number(off.counts.words)).toBeGreaterThan(10);
 for(const glyph of ["¶","·","°","¦","¬","↲","↵"]){expect(off.dom.text).not.toContain(glyph);expect(off.statics).not.toContain(glyph);expect(off.exported.html).not.toContain(glyph);}
});

test("zero-width characters, soft hyphens and line separators are marked on their own positions",async({page})=>{
 await page.setViewportSize({width:1000,height:2000});
 await insertAwkward(page);
 const before=await page.evaluate(()=>({doc:window.core.documentJson(),html:window.editor.surface.innerHTML,undo:window.core.view().undoDepth}));
 await page.evaluate(()=>window.aids.setInvisibles(true));await settle(page);
 const result=await page.evaluate(()=>{
  const marks=[...document.querySelectorAll('[data-breditor-editing-aids] .breditor-aid-char')],block=window.editor.surface.querySelector('[data-rich-text="qp"]');
  const walker=document.createTreeWalker(block,NodeFilter.SHOW_TEXT),range=document.createRange(),positions={};
  for(let node=walker.nextNode();node;node=walker.nextNode())for(let i=0;i<node.data.length;i++){
   const unit=node.data[i];if(!["\u200b","\u00ad","\u2028","\u200c","\u2060"].includes(unit))continue;
   range.setStart(node,i);range.setEnd(node,i+1);const rect=[...range.getClientRects()].find(r=>r.height>0);if(rect)(positions[unit]??=[]).push(rect);
  }
  const blockRect=block.getBoundingClientRect(),inBlock=marks.filter(mark=>{const r=mark.getBoundingClientRect();return r.top>=blockRect.top-1&&r.bottom<=blockRect.bottom+1;});
  const kinds={};for(const mark of inBlock)kinds[mark.dataset.aidKind]=(kinds[mark.dataset.aidKind]??0)+1;
  // Each zero-width mark is centered on its character's position.
  const near=(unit,kind)=>(positions[unit]??[]).every(rect=>inBlock.some(mark=>{if(mark.dataset.aidKind!==kind)return false;const r=mark.getBoundingClientRect();return Math.abs((r.left+r.right)/2-(rect.left+rect.width/2))<2&&Math.abs(r.top-rect.top)<2;}));
  return {kinds,zwsp:near("\u200b","zeroWidth"),wj:near("\u2060","zeroWidth"),zwnj:near("\u200c","zeroWidth"),measured:Object.keys(positions).length,
   glyphs:Object.fromEntries(inBlock.map(mark=>[mark.dataset.aidKind,mark.textContent])),text:block.textContent};
 });
 // ZWSP, ZWNJ and WJ (the emoji ZWJ sequence is one glyph and is left alone), the soft hyphen and the line separator.
 expect(result.kinds).toMatchObject({zeroWidth:3,softHyphen:1,softBreak:1,nbsp:1,tab:1,blockEnd:1});
 expect(result.glyphs).toMatchObject({zeroWidth:"¦",softHyphen:"¬",softBreak:"↲"});
 expect(result).toMatchObject({zwsp:true,wj:true,zwnj:true});expect(result.measured).toBeGreaterThanOrEqual(3);
 expect(result.text.startsWith(awkward)).toBe(true);
 expect(await page.evaluate(()=>({doc:window.core.documentJson(),html:window.editor.surface.innerHTML,undo:window.core.view().undoDepth}))).toEqual(before);
});

/** Axe violations as stable `rule: target` strings. */
const violations=async page=>(await new AxeBuilder({page}).analyze()).violations.flatMap(violation=>violation.nodes.map(node=>`${violation.id}: ${node.target.join(" ")}`)).sort();
/** The page's accessibility tree with the toggle buttons' pressed state normalized. */
const tree=page=>page.locator("body").ariaSnapshot().then(text=>text.replace(/ \[pressed\]/g,""));

test("axe finds no new violations with the aids on, and assistive technology never reads the decorations",async({page})=>{
 await page.setViewportSize({width:1000,height:2000});
 await insertAwkward(page);
 await page.locator('[data-rich-text="dp"]').click();await stable(page);await settle(page);
 const baseline=await violations(page),plain=await tree(page);
 // The toolbar buttons keep the selection in the editor, so only presentation changes from here on.
 await toggle(page,"Show blocks").click();await toggle(page,"Show invisible characters").click();
 await page.evaluate(()=>window.aids.setFocus(true));await settle(page);
 expect(await page.locator("[data-breditor-editing-aids] .breditor-aid-label").count()).toBeGreaterThan(10);
 expect(await page.locator("[data-breditor-editing-aids] .breditor-aid-char").count()).toBeGreaterThan(10);
 expect(await violations(page)).toEqual(baseline);
 // The accessibility tree is identical apart from the two buttons' pressed state: no label or glyph is exposed.
 const aided=await tree(page);expect(aided).toEqual(plain);
 for(const text of ["¶","·","↵","¦","Section summary"])expect(aided.split(text).length).toBe(plain.split(text).length);
 await expect(toggle(page,"Show blocks")).toHaveAttribute("aria-pressed","true");
 // The layer and everything in it is hidden and unfocusable.
 expect(await page.evaluate(()=>{const overlay=document.querySelector("[data-breditor-editing-aids]");return {hidden:overlay.getAttribute("aria-hidden"),focusable:overlay.querySelectorAll("[tabindex],a,button,input").length,roles:overlay.querySelectorAll("[role]").length};})).toEqual({hidden:"true",focusable:0,roles:0});
});

/** WCAG contrast of every painted label, glyph and outline against the background actually behind it. */
const contrast=page=>page.evaluate(()=>{
 const parse=value=>{const m=/rgba?\(([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?/.exec(value);return m?{rgb:[+m[1],+m[2],+m[3]],alpha:m[4]===undefined?1:+m[4]}:undefined;};
 const lum=([r,g,b])=>{const c=v=>{v/=255;return v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4;};return 0.2126*c(r)+0.7152*c(g)+0.0722*c(b);};
 const ratio=(a,b)=>{const x=lum(a),y=lum(b);return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05);};
 const backdrop=element=>{for(let node=element;node;node=node.parentElement){const color=parse(getComputedStyle(node).backgroundColor);if(color&&color.alpha>=0.99)return color.rgb;}return getComputedStyle(document.documentElement).colorScheme.includes("dark")?[18,18,18]:[255,255,255];};
 const overlay=document.querySelector("[data-breditor-editing-aids]"),surface=window.editor.surface,result={scheme:overlay.dataset.aidScheme,glyph:Infinity,special:Infinity,label:Infinity,outline:Infinity,count:0};
 overlay.style.visibility="hidden";
 const nodes=[...overlay.children].map(node=>{const r=node.getBoundingClientRect(),under=document.elementFromPoint(r.left+Math.min(2,r.width/2),r.top+Math.min(2,r.height/2));return {node,behind:backdrop(under&&surface.contains(under)?under:surface)};});
 overlay.style.visibility="";
 for(const {node,behind} of nodes){
  const style=getComputedStyle(node);result.count++;
  if(node.classList.contains("breditor-aid-label"))result.label=Math.min(result.label,ratio(parse(style.color).rgb,parse(style.backgroundColor).rgb));
  else if(node.classList.contains("breditor-aid-block"))result.outline=Math.min(result.outline,ratio(parse(style.borderTopColor).rgb,behind));
  else{const key=["nbsp","zeroWidth","softHyphen"].includes(node.dataset.aidKind)?"special":"glyph";result[key]=Math.min(result[key],ratio(parse(style.color).rgb,behind));}
 }
 return result;
});

for(const scheme of ["light","dark"])test(`aid labels, glyphs and outlines keep their contrast in a ${scheme} theme`,async({page})=>{
 await page.setViewportSize({width:1000,height:2000});
 await page.emulateMedia({colorScheme:scheme});
 // A host dark theme: the page and the editor surface turn dark under prefers-color-scheme.
 await page.addStyleTag({content:"@media (prefers-color-scheme: dark){html{color-scheme:dark;background:#121212;color:#e8e8e8}[data-breditor-rich] .breditor-rich-surface{background:#1e1e1e!important;color:#e8e8e8!important}[data-breditor-rich] .breditor-rich-surface *{background-color:transparent!important;color:inherit!important}}"});
 await insertAwkward(page);
 const baseline=await violations(page);
 await page.evaluate(()=>{window.aids.setShowBlocks(true);window.aids.setInvisibles(true);});await settle(page);
 const measured=await contrast(page);
 expect(measured.scheme).toBe(scheme);expect(measured.count).toBeGreaterThan(30);
 // Labels are text (WCAG 1.4.3, 4.5:1); glyphs and outlines are non-text graphics (1.4.11, 3:1).
 expect(measured.label).toBeGreaterThanOrEqual(4.5);
 expect(measured.glyph).toBeGreaterThanOrEqual(3);expect(measured.special).toBeGreaterThanOrEqual(3);expect(measured.outline).toBeGreaterThanOrEqual(3);
 expect(await violations(page)).toEqual(baseline);
});
