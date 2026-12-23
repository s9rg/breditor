import {test,expect} from "@playwright/test";
// Manifest-declared layout of the framework-neutral `BreditorToolbar` (@breditor/browser, docs/TOOLBAR.md "Manifest
// layout") driving a real Rust/Wasm shared writer: declared groups and row breaks, priority overflow into "More",
// roving focus across the overflow boundary, right-to-left chrome, wrap mode and no horizontal scroll. Every button
// and the "More" button is a fixed 60px wide with no gaps, so the expected arrangement at each width is exact and the
// same in Chromium, Firefox and WebKit:
//   row 0: history [Undo, Redo] priority 9 (120px) | text [Bold, Italic, Underline] priority 5 (180px)
//          | extra [Strikethrough, Code] priority 1 (120px)
//   row 1: position [Superscript, Subscript] priority 3 (120px), then "More" (60px) when anything overflows.
const setup=async(page,mode="overflow")=>{await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");await page.evaluate(async mode=>{
 const {fixture}=await import("/standard-inline-fixture.mjs");
 const {BreditorToolbar,toolbarCommandDispatchResult}=await import("/presentation/toolbar.js");
 const {createToolbarManifest}=await import("/presentation/toolbar_manifest.js");
 const {withToolbarLayout}=await import("/presentation/toolbar_layout_view.js");
 const shared=fixture(window.sharedTools),k=shared.kinds;
 const style=document.createElement("style");
 style.textContent="#bt{display:block;margin:0;padding:0;box-sizing:border-box}#bt button{width:60px;height:28px;margin:0;padding:0;border:0;box-sizing:border-box;font:11px sans-serif;overflow:hidden;white-space:nowrap}[data-breditor-toolbar-overflow]{background:#fff}";
 document.head.append(style);
 const host=document.createElement("section");host.id="bt";host.style.width="1000px";document.body.prepend(host);
 const formats={bold:k.strong,italic:k.italic,underline:k.underline,strike:k.strike,code:k.code,superscript:k.superscript,subscript:k.subscript};
 const control=(id,label,group)=>({kind:"button",stateId:`example/control-${id}`,label,activation:"stateless",group,command:id==="undo"||id==="redo"?{kind:"history",operation:id}:{kind:"intent",intentId:`example/format-${id}`}});
 const manifest=withToolbarLayout(createToolbarManifest({label:"Shared formatting",controls:[
  control("undo","Undo","history"),control("redo","Redo","history"),
  control("bold","Bold","text"),control("italic","Italic","text"),control("underline","Underline","text"),
  control("strike","Strikethrough","extra"),control("code","Code","extra"),
  control("superscript","Superscript","position"),control("subscript","Subscript","position")]}),
  {mode,overflowLabel:"More",groups:[{id:"history",label:"History",priority:9},{id:"text",label:"Text style",priority:5},{id:"extra",label:"More styles",priority:1},{id:"position",label:"Position",priority:3,rowBreakBefore:true}]});
 // Action state comes from the shared writer: Undo/Redo follow its real history, so they enable and disable live.
 const listeners=new Set();
 const entries=()=>{const view=shared.a.view();return manifest.controls.map(c=>({id:c.stateId,activation:"stateless",
  availability:c.command.kind!=="history"?"enabled":(c.command.operation==="undo"?view.undoDepth:view.redoDepth)>0?"enabled":"disabled"}));};
 const store={getSnapshot:()=>({entries:entries()}),getStatus:()=>({status:"fresh"}),subscribe:listener=>{listeners.add(listener);return ()=>listeners.delete(listener);}};
 const dispatched=[];
 const dispatcher={dispatch(invocation){const command=invocation.command;dispatched.push(invocation.stateId.slice("example/control-".length));
  if(command.kind==="history"){if(command.operation==="undo")shared.a.undo();else shared.a.redo();}
  else shared.a.dispatch({commands:[shared.command("p",0,1,formats[command.intentId.slice("example/format-".length)])]});
  queueMicrotask(()=>{for(const listener of listeners)listener();});
  return toolbarCommandDispatchResult("completed");}};
 const toolbar=new BreditorToolbar(host,manifest,store,dispatcher);
 const label=node=>node.getAttribute("aria-label");
 window.bt={...shared,host,toolbar,dispatched,
  width:async px=>{host.style.width=`${px}px`;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));},
  state:()=>toolbar.layoutState,
  visible:()=>[...toolbar.element.querySelectorAll("[data-breditor-toolbar-row] button[data-breditor-state-id]")].map(label),
  hidden:()=>[...toolbar.element.querySelectorAll("[data-breditor-toolbar-overflow] button")].map(label),
  rows:()=>[...toolbar.element.querySelectorAll("[data-breditor-toolbar-row]")].map(row=>[...row.children].filter(c=>!c.hidden).map(c=>c.dataset.breditorToolbarGroup??label(c))),
  active:()=>{const a=document.activeElement;if(a===shared.da.surface)return "surface";return a&&toolbar.element.contains(a)?label(a):a?.tagName??"none";},
  tabStops:()=>[...toolbar.element.querySelectorAll("button")].filter(b=>b.tabIndex===0).map(label),
  noHorizontalScroll:()=>{const root=document.documentElement,rows=[...toolbar.element.querySelectorAll("[data-breditor-toolbar-row]")];
   return root.scrollWidth<=root.clientWidth&&toolbar.element.scrollWidth<=toolbar.element.clientWidth&&rows.every(row=>row.scrollWidth<=row.clientWidth&&[...row.children].filter(c=>!c.hidden).every(c=>c.getBoundingClientRect().right<=row.getBoundingClientRect().right+0.5&&c.getBoundingClientRect().left>=row.getBoundingClientRect().left-0.5));},
  rowTops:()=>[...toolbar.element.querySelectorAll("[data-breditor-toolbar-row]")].map(row=>row.getBoundingClientRect().top),
  formats:core=>{const find=node=>node.properties?.["breditor/block-id"]==="p"?node:(node.children??[]).map(find).find(Boolean);return find(JSON.parse(core.documentJson()).root).children.filter(c=>c.kind==="text").map(c=>c.text+(c.formats.length?`[${c.formats.map(f=>f.type.replace(/^breditor(-inline)?\//u,"")).sort().join(",")}]`:"")).join("|");}};
},mode);};
const bt=(page,body)=>page.evaluate(body);
const resize=async(page,px)=>{await page.evaluate(px=>window.bt.width(px),px);};

test("priority overflow at several widths keeps declared rows, never scrolls horizontally and restores on widening",async({page})=>{
 await setup(page);
 const expectations=[
  [1000,[],[["history","text","extra"],["position"]]],
  [420,[],[["history","text","extra"],["position"]]],
  [400,["extra"],[["history","text"],["position","More"]]],
  [200,["text","extra"],[["history"],["position","More"]]],
  [150,["text","extra","position"],[["history"],["More"]]],
 ];
 for(const [width,overflow,rows] of expectations){
  await resize(page,width);
  await expect.poll(()=>bt(page,()=>window.bt.state().overflow),{message:`overflow at ${width}px`}).toEqual(overflow);
  const seen=await bt(page,()=>({rows:window.bt.rows(),visible:window.bt.visible(),hidden:window.bt.hidden(),fits:window.bt.noHorizontalScroll(),tops:window.bt.rowTops(),stops:window.bt.tabStops(),canonical:window.bt.toolbar.validateCanonicalDom(),more:document.querySelector("#bt [data-breditor-toolbar-more]").hidden}));
  expect(seen.rows,`rows at ${width}px`).toEqual(rows);
  expect(seen.fits,`no horizontal scroll at ${width}px`).toBe(true);
  // Every control is mounted exactly once: in its row or in the menu.
  expect([...seen.visible,...seen.hidden].sort()).toEqual(["Bold","Code","Italic","Redo","Strikethrough","Subscript","Superscript","Underline","Undo"]);
  expect(seen.more).toBe(overflow.length===0);
  // The declared row break holds: row 1 sits below row 0.
  expect(seen.tops[1]).toBeGreaterThan(seen.tops[0]);
  expect(seen.stops).toHaveLength(1);expect(seen.canonical).toBe(true);
 }
 await resize(page,1000);
 await expect.poll(()=>bt(page,()=>window.bt.state().overflow)).toEqual([]);
 expect(await bt(page,()=>window.bt.visible())).toEqual(["Undo","Redo","Bold","Italic","Underline","Strikethrough","Code","Superscript","Subscript"]);
});

test("More stays in the viewport and keeps roving focus visible in the scrolling disclosure",async({page})=>{
 await page.setViewportSize({width:330,height:138});
 await setup(page);
 await resize(page,150);
 await expect.poll(()=>bt(page,()=>window.bt.state().overflow)).toEqual(["text","extra","position"]);
 await page.evaluate(()=>{
  window.toolbarResizeErrors=[];
  window.addEventListener("error",event=>{
   if(event.message.includes("ResizeObserver"))window.toolbarResizeErrors.push(event.message);
  });
 });
 const host=page.locator("#bt"),more=host.getByRole("button",{name:"More"}),popup=host.locator("[data-breditor-toolbar-overflow]");
 await page.addStyleTag({content:"#bt [data-breditor-toolbar-overflow] {padding:6px} #bt [data-breditor-toolbar-overflow] [role=group] {flex-direction:column}"});
 await host.evaluate(node=>Object.assign(node.style,{position:"fixed",right:"-20px",bottom:"4px"}));
 const geometry=()=>bt(page,()=>{
  const toolbar=window.bt.toolbar.element,button=toolbar.querySelector("#bt [data-breditor-toolbar-more]");
  const popup=toolbar.querySelector("[data-breditor-toolbar-overflow]");
  const box=popup.getBoundingClientRect(),anchor=button.getBoundingClientRect();
  const focused=document.activeElement.getBoundingClientRect(),frame=document.documentElement;
  return {fits:box.left>=0&&box.right<=frame.clientWidth+0.5&&box.top>=0&&box.bottom<=frame.clientHeight+0.5,
   above:box.bottom<=anchor.top,below:box.top>=anchor.bottom,scrollable:popup.scrollHeight>popup.clientHeight,
   focusedVisible:focused.top>=box.top-0.5&&focused.bottom<=box.bottom+0.5,scrollTop:popup.scrollTop};
 });
 await more.focus();
 await more.press("ArrowDown");
 await expect(more).toHaveAttribute("aria-expanded","true");
 await expect(popup).toHaveAttribute("id",await more.getAttribute("aria-controls"));
 await expect.poll(geometry).toMatchObject({fits:true,above:true,scrollable:true,focusedVisible:true});
 await page.keyboard.press("End");
 await expect.poll(()=>bt(page,()=>window.bt.active())).toBe("Subscript");
 await expect.poll(geometry).toMatchObject({fits:true,focusedVisible:true});
 const atEnd=(await geometry()).scrollTop;
 expect(atEnd).toBeGreaterThan(0);
 await page.keyboard.press("Home");
 await expect.poll(()=>bt(page,()=>window.bt.active())).toBe("Bold");
 await expect.poll(geometry).toMatchObject({fits:true,focusedVisible:true});
 expect((await geometry()).scrollTop).toBeLessThan(atEnd);

 // A visual reposition keeps the same popup, controls and one roving stop.
 await host.evaluate(node=>{
  node.dir="rtl";
  Object.assign(node.style,{left:"-20px",right:"auto",top:"4px",bottom:"auto"});
 });
 await page.setViewportSize({width:332,height:148});
 await expect.poll(geometry).toMatchObject({fits:true,below:true,focusedVisible:true});
 expect(await bt(page,()=>({active:window.bt.active(),stops:window.bt.tabStops(),canonical:window.bt.toolbar.validateCanonicalDom()})))
  .toEqual({active:"Bold",stops:["More"],canonical:true});
 await page.keyboard.press("ArrowLeft");
 await expect.poll(()=>bt(page,()=>window.bt.active())).toBe("Italic");
 await page.keyboard.press("Escape");
 await expect(more).toHaveAttribute("aria-expanded","false");
 await expect(more).toBeFocused();
 expect(await page.evaluate(()=>window.toolbarResizeErrors)).toEqual([]);
});

test("arrow keys cross the overflow boundary with one tab stop, and an overflowed control runs one shared step",async({page})=>{
 await setup(page);
 await resize(page,200);
 await expect.poll(()=>bt(page,()=>window.bt.state().overflow)).toEqual(["text","extra"]);
 await bt(page,()=>window.bt.da.select({kind:"text",anchor:{block:"p",offset:"0",affinity:"after"},focus:{block:"p",offset:"1",affinity:"after"}}));
 await bt(page,()=>window.bt.toolbar.element.querySelector("[tabindex='0']").focus());
 const active=()=>bt(page,()=>window.bt.active());
 expect(await active()).toBe("Undo");
 await page.keyboard.press("End");expect(await active()).toBe("More");
 await page.keyboard.press("ArrowLeft");expect(await active()).toBe("Subscript");
 await page.keyboard.press("ArrowRight");expect(await active()).toBe("More");
 await page.keyboard.press("ArrowRight");expect(await active()).toBe("Undo");
 await page.keyboard.press("ArrowLeft");expect(await active()).toBe("More");
 expect(await bt(page,()=>window.bt.tabStops())).toEqual(["More"]);
 // Down opens the menu onto its first item; Up/Down/Home/End rove inside it and wrap.
 await page.keyboard.press("ArrowDown");
 await expect(page.locator("#bt [data-breditor-toolbar-more]")).toHaveAttribute("aria-expanded","true");
 expect(await active()).toBe("Bold");
 for(const next of ["Italic","Underline","Strikethrough","Code","Bold"]){await page.keyboard.press("ArrowDown");expect(await active()).toBe(next);}
 await page.keyboard.press("ArrowUp");expect(await active()).toBe("Code");
 await page.keyboard.press("Home");expect(await active()).toBe("Bold");
 await page.keyboard.press("End");expect(await active()).toBe("Code");
 expect(await bt(page,()=>({stops:window.bt.tabStops(),fits:window.bt.noHorizontalScroll(),state:window.bt.toolbar.state}))).toEqual({stops:["More"],fits:true,state:"live"});
 // Escape closes back onto More.
 await page.keyboard.press("Escape");
 await expect(page.locator("#bt [data-breditor-toolbar-more]")).toHaveAttribute("aria-expanded","false");
 expect(await active()).toBe("More");
 // Running an overflowed control applies one shared step, closes the menu and returns focus to More.
 const before=await bt(page,()=>({doc:window.bt.a.documentJson(),depth:window.bt.a.view().undoDepth}));
 await page.keyboard.press("ArrowUp");expect(await active()).toBe("Code");
 await page.keyboard.press("Enter");
 await expect(page.locator("#bt [data-breditor-toolbar-more]")).toHaveAttribute("aria-expanded","false");
 expect(await active()).toBe("More");
 const run=await bt(page,async()=>{const t=window.bt,depth=t.a.view().undoDepth;await t.synchronize();return {dispatched:t.dispatched,a:t.formats(t.a),b:t.formats(t.b),depth,equal:t.a.documentJson()===t.b.documentJson(),errors:t.errors};});
 expect(run).toEqual({dispatched:["code"],a:"a[code]|🙂b",b:"a[code]|🙂b",depth:before.depth+1,equal:true,errors:[]});
 // Enablement follows the writer's real history without moving any control: Redo is disabled until Undo runs.
 const redo=page.locator('#bt button[aria-label="Redo"]'),undo=page.locator('#bt button[aria-label="Undo"]');
 await expect(undo).toHaveAttribute("aria-disabled","false");await expect(redo).toHaveAttribute("aria-disabled","true");
 await page.keyboard.press("ArrowRight");expect(await active()).toBe("Undo");
 await page.keyboard.press("Enter");
 await expect(redo).toHaveAttribute("aria-disabled","false");
 const undone=await bt(page,async()=>{const t=window.bt;await t.synchronize();return {a:t.a.documentJson(),b:t.b.documentJson(),overflow:t.state().overflow,active:t.active()};});
 expect(undone).toEqual({a:before.doc,b:before.doc,overflow:["text","extra"],active:"Undo"});
 // A disabled control stays in place and reachable: Right reaches Redo whether or not it is enabled.
 await page.keyboard.press("ArrowRight");expect(await active()).toBe("Redo");
});

test("resizing moves focus with the controls, pointer use keeps the editor focus, and RTL mirrors the arrows",async({page})=>{
 await setup(page);
 await resize(page,200);
 await expect.poll(()=>bt(page,()=>window.bt.state().overflow)).toEqual(["text","extra"]);
 // A focused control that overflows hands focus to More; widening restores it to its row and keeps focus there.
 await page.locator('#bt button[aria-label="Superscript"]').focus();
 await resize(page,150);
 await expect.poll(()=>bt(page,()=>window.bt.active())).toBe("More");
 expect(await bt(page,()=>window.bt.tabStops())).toEqual(["More"]);
 await resize(page,1000);
 await expect.poll(()=>bt(page,()=>window.bt.state().overflow)).toEqual([]);
 expect(await bt(page,()=>({active:window.bt.active(),stops:window.bt.tabStops()}))).toEqual({active:"Superscript",stops:["Superscript"]});
 // Pointer: "More" and its items never take focus from the editor or its selection.
 await resize(page,200);
 await expect.poll(()=>bt(page,()=>window.bt.state().overflow)).toEqual(["text","extra"]);
 await bt(page,()=>{const t=window.bt;t.da.select({kind:"text",anchor:{block:"p",offset:"0",affinity:"after"},focus:{block:"p",offset:"1",affinity:"after"}});t.da.focus();});
 expect(await bt(page,()=>window.bt.active())).toBe("surface");
 await page.locator("#bt [data-breditor-toolbar-more]").click();
 await expect(page.locator("#bt [data-breditor-toolbar-more]")).toHaveAttribute("aria-expanded","true");
 expect(await bt(page,()=>window.bt.active())).toBe("surface");
 await page.locator('[data-breditor-toolbar-overflow] button[aria-label="Bold"]').click();
 await expect(page.locator("#bt [data-breditor-toolbar-more]")).toHaveAttribute("aria-expanded","false");
 const bold=await bt(page,async()=>{const t=window.bt;await t.synchronize();return {active:t.active(),a:t.formats(t.a),b:t.formats(t.b)};});
 expect(bold).toEqual({active:"surface",a:"a[strong]|🙂b",b:"a[strong]|🙂b"});
 // An outside pointer closes an open menu.
 await page.locator("#bt [data-breditor-toolbar-more]").click();
 await expect(page.locator("#bt [data-breditor-toolbar-more]")).toHaveAttribute("aria-expanded","true");
 await page.locator("#scratch").click();
 await expect(page.locator("#bt [data-breditor-toolbar-more]")).toHaveAttribute("aria-expanded","false");
 // Right-to-left chrome: the rows mirror visually and Left/Right swap meaning.
 await bt(page,()=>{window.bt.host.dir="rtl";});
 await resize(page,201);
 const geometry=await bt(page,()=>{const r=s=>document.querySelector(s).getBoundingClientRect();return {more:r("#bt [data-breditor-toolbar-more]").left,sub:r('#bt button[aria-label="Subscript"]').left,undo:r('#bt button[aria-label="Undo"]').left,redo:r('#bt button[aria-label="Redo"]').left,fits:window.bt.noHorizontalScroll()};});
 expect(geometry.more).toBeLessThan(geometry.sub);expect(geometry.redo).toBeLessThan(geometry.undo);expect(geometry.fits).toBe(true);
 await page.locator('#bt button[aria-label="Undo"]').focus();
 await page.keyboard.press("ArrowLeft");expect(await bt(page,()=>window.bt.active())).toBe("Redo");
 await page.keyboard.press("ArrowRight");expect(await bt(page,()=>window.bt.active())).toBe("Undo");
 await page.keyboard.press("End");await page.keyboard.press("ArrowLeft");expect(await bt(page,()=>window.bt.active())).toBe("Undo");
});

test("wrap mode wraps at group boundaries, honours the row break and hides nothing",async({page})=>{
 await setup(page,"wrap");
 for(const width of [1000,200,130]){
  await resize(page,width);
  const seen=await bt(page,()=>{const t=window.bt,groups=[...t.toolbar.element.querySelectorAll("[data-breditor-toolbar-group]")].map(g=>({id:g.dataset.breditorToolbarGroup,top:g.getBoundingClientRect().top,row:[...t.toolbar.element.querySelectorAll("[data-breditor-toolbar-row]")].indexOf(g.parentElement)}));
   return {state:t.state(),visible:t.visible().length,more:document.querySelector("#bt [data-breditor-toolbar-more]"),fits:t.noHorizontalScroll(),groups};});
  expect(seen.state.overflow).toEqual([]);expect(seen.visible).toBe(9);expect(seen.more).toBeNull();expect(seen.fits,`no horizontal scroll at ${width}px`).toBe(true);
  expect(seen.groups.map(g=>[g.id,g.row])).toEqual([["history",0],["text",0],["extra",0],["position",1]]);
  const tops=Object.fromEntries(seen.groups.map(g=>[g.id,g.top]));
  // The row break always starts a new line below everything in row 0.
  expect(tops.position).toBeGreaterThan(Math.max(tops.history,tops.text,tops.extra));
  if(width===1000)expect(new Set([tops.history,tops.text,tops.extra]).size).toBe(1);
  // 200px holds history (120) but not text (180) beside it: groups wrap whole.
  if(width===200)expect(tops.text).toBeGreaterThan(tops.history);
 }
});
