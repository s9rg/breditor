import AxeBuilder from "../axe-builder.mjs";
import {test,expect} from "@playwright/test";
// Compact phone toolbar (docs/TOOLBAR_LAYOUT.md#compact-phone-toolbar), the default since 2026-12-23, over the real
// Rust/Wasm V6 owner with the full V6 standard toolbar and no compactToolbar option, at 375 x 812 CSS px with touch (and mobile emulation where the engine has it; Firefox has none).
// It checks that the page never scrolls sideways, every admitted control is reachable from the primary row or the
// grouped menu with 44 px targets, the menu's keyboard behavior, that taps keep the editor focus and selection,
// the menu under a shrunken (on-screen keyboard) viewport, and axe WCAG 2.2 A/AA with the menu open.
// Emulation is not a physical phone; real devices stay on the RC device checklist.
const WCAG22=["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa"];
test.use({viewport:{width:375,height:812},hasTouch:true,isMobile:async({browserName},use)=>{await use(browserName!=="firefox");}});

async function mount(page,{compact=true,width="auto",ids=null}={}){
 await page.goto("/phone");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async({compact,width,ids})=>{
  const api=await import("/rich.js");
  const text=value=>value?[{kind:"text",text:value,formats:[]}]:[];
  const node=(type,id,value)=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id},children:text(value)});
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:11,schema:{name:"example/phone-toolbar",version:6},extensions:[]}));
  const presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,2),binding=profile.descriptor();
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"phone"},
   children:[node("paragraph","p","Phone toolbar text"),...Array.from({length:30},(_,index)=>node("paragraph",`f${index}`,`Filler paragraph ${index+1}`))]};
  const documentJson=JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:canonical(root)});
  window.errors=[];
  // `ids` keeps only those standard controls (a small custom toolbar).
  const open=(options,ids)=>{
   const host=document.createElement("main");host.style.cssText=`box-sizing:border-box;width:${width};margin:0;padding:0 8px`;document.body.prepend(host);
   const core=profile.createEditor(documentJson),all=api.createRichToolbarV6(core,presentation);
   const editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:ids?all.filter(control=>ids.includes(control.id)):all,...options,onError:error=>window.errors.push(String(error))});
   return {host,core,editor};
  };
  window.phone={...open(compact?{}:{compactToolbar:false},ids??undefined),open,
   select:(start,end)=>window.phone.editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block:"p",offset:String(start),affinity:"after"},focus:{block:"p",offset:String(end),affinity:"after"}}},true),
   state:()=>{const view=window.phone.core.view();return {documentJson:view.documentJson,selection:view.selection,undoDepth:view.undoDepth};},
  };
 },{compact,width,ids});
}
const toolbar=page=>page.locator("main [role=toolbar]").first();
const more=page=>toolbar(page).locator("[data-breditor-toolbar-more]");
const section=(page,id)=>toolbar(page).locator(`[data-breditor-toolbar-group-button="compact-${id}"]`);
/** Visible toolbar targets narrower or shorter than 44 CSS px, and any that leave the 375 px viewport sideways. */
const badTargets=page=>page.evaluate(()=>[...document.querySelectorAll("main [role=toolbar] :is(button,summary,select,input,textarea)")]
 .filter(element=>element.checkVisibility({visibilityProperty:true,contentVisibilityAuto:true})&&(element.closest(".breditor-toolbar-popup")||!element.closest(".breditor-toolbar-row")))
 .map(element=>{const box=element.getBoundingClientRect();return {name:element.getAttribute("aria-label")??element.textContent.trim().slice(0,30),width:box.width,height:box.height,left:box.left,right:box.right};})
 .filter(box=>box.width<44||box.height<44||box.left<-0.5||box.right>innerWidth+0.5));
const pageOverflow=page=>page.evaluate(()=>({scrollWidth:document.documentElement.scrollWidth,innerWidth}));
const violations=async page=>(await new AxeBuilder({page}).include("main").withTags(WCAG22).analyze()).violations.flatMap(violation=>violation.nodes.map(node=>`${violation.id}: ${node.target.join(" ")}`)).sort();

test("the full V6 toolbar fits a 375 px phone and every control is reachable",async({page})=>{
 await mount(page);
 await page.evaluate(()=>{window.phone.select(0,5);window.phone.editor.focus();});
 const ids=await page.evaluate(()=>window.phone.editor.contextControlIds());
 expect(ids.length).toBeGreaterThan(100);
 const state=await page.evaluate(()=>window.phone.editor.toolbarLayoutState());
 expect(state.compact).toBe(true);
 const overflow=await pageOverflow(page);expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
 // Toolbar height stays one row (plus padding), not several screens.
 expect((await toolbar(page).boundingBox()).height).toBeLessThan(100);
 // Primary row: scrolls sideways inside the toolbar; every item can be scrolled into view at 44 px.
 const primary=await page.evaluate(()=>{
  const row=document.querySelector("main [role=toolbar]>.breditor-toolbar-row"),out=[];
  for(const item of row.children){
   if(item.hidden)continue;
   const target=item.querySelector(":scope>button:not([hidden]),:scope>summary")??item;target.scrollIntoView({block:"nearest",inline:"nearest"});
   const box=target.getBoundingClientRect();out.push({id:item.dataset.richControl??item.dataset.breditorToolbarGroup,width:box.width,height:box.height,left:box.left,right:box.right});
  }
  return {items:out,scrollable:row.scrollWidth>row.clientWidth};
 });
 expect(primary.items.map(item=>item.id)).toEqual(["undo","redo","bold","italic","link","paragraph","heading","bullet","numbered","compact-insert"]);
 expect(primary.scrollable).toBe(true);
 expect(primary.items.filter(box=>box.width<44||box.height<44||box.left<-0.5||box.right>375.5)).toEqual([]);
 expect(await pageOverflow(page)).toEqual(overflow);
 // The pinned menu button is always visible, after the row.
 // The element's own DOMRect, as for the row above: in Firefox, locator.boundingBox() subtracts single-precision
 // quad corners (Page.getContentQuads), so a 44 px button can read 44 - 2^-14.
 const button=await more(page).evaluate(element=>{const rect=element.getBoundingClientRect();return {x:rect.left,width:rect.width,height:rect.height};});
 expect([button.x>=0,button.x+button.width<=375.5,button.width>=44,button.height>=44]).toEqual([true,true,true,true]);
 // Open every section (Insert in the row, the others in the menu) and collect the controls shown.
 const reached=new Set(primary.items.map(item=>item.id));
 const shown=async()=>(await page.evaluate(()=>[...document.querySelectorAll("main [role=toolbar] .breditor-toolbar-popup [data-rich-control]")]
  .filter(element=>element.checkVisibility({visibilityProperty:true})).map(element=>element.dataset.richControl)));
 await section(page,"insert").tap();
 for(const id of await shown())reached.add(id);
 expect(await badTargets(page)).toEqual([]);
 const categories=await page.evaluate(()=>[...document.querySelectorAll("main [data-breditor-toolbar-more]+.breditor-toolbar-popup>.breditor-toolbar-group>button")].map(button=>button.dataset.breditorToolbarGroupButton.slice(8)));
 expect(categories).toEqual(["edit","format","table","tools"]);
 for(const id of categories){
  if(!await more(page).getAttribute("aria-expanded").then(value=>value==="true"))await more(page).tap();
  const button=section(page,id);
  if(await button.getAttribute("aria-disabled")==="true"){
   // A section whose controls are all disabled here (Table outside a table) still lists them in the DOM.
   for(const control of await page.evaluate(id=>[...document.querySelectorAll(`[data-breditor-toolbar-group="compact-${id}"] [data-rich-control]`)].map(element=>element.dataset.richControl),id))reached.add(control);
   continue;
  }
  await button.scrollIntoViewIfNeeded();await button.tap();
  await expect(button).toHaveAttribute("aria-expanded","true");
  for(const control of await shown())reached.add(control);
  expect(await badTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toEqual(overflow);
 }
 const controls=[...reached].filter(id=>!id.startsWith("compact-"));
 expect(controls.sort()).toEqual([...ids].sort());
 expect(await page.evaluate(()=>window.errors)).toEqual([]);
});

test("the menu button: arrows, Escape and focus return, with the editor state unchanged",async({page})=>{
 await mount(page);
 await page.evaluate(()=>{window.phone.select(0,5);window.phone.editor.focus();});
 const before=await page.evaluate(()=>window.phone.state());
 // One tab stop: Tab from before the editor lands on one toolbar item.
 await page.evaluate(()=>{const start=document.createElement("button");start.textContent="Before";start.id="before";document.body.prepend(start);start.focus();});
 await page.keyboard.press("Tab");
 // One tab stop: a toolbar control (the scrolling row itself is not a stop), and the next Tab leaves the toolbar.
 const stop=await page.evaluate(()=>{const active=document.activeElement;return {inside:active.closest("[role=toolbar]")!==null,row:active.classList.contains("breditor-toolbar-row")};});
 expect(stop).toEqual({inside:true,row:false});
 await page.keyboard.press("End");await expect(more(page)).toBeFocused();
 await expect(more(page)).toHaveAttribute("aria-haspopup","dialog");await expect(more(page)).toHaveAttribute("aria-expanded","false");
 await page.keyboard.press("Enter");
 await expect(more(page)).toHaveAttribute("aria-expanded","true");
 const menu=page.getByRole("dialog",{name:"Show more items"});await expect(menu).toBeVisible();
 const first=await page.evaluate(()=>document.activeElement.dataset.breditorToolbarGroupButton);expect(first).toMatch(/^compact-/u);
 await page.keyboard.press("ArrowDown");
 const second=await page.evaluate(()=>document.activeElement.dataset.breditorToolbarGroupButton);expect(second).not.toBe(first);
 await page.keyboard.press("ArrowUp");expect(await page.evaluate(()=>document.activeElement.dataset.breditorToolbarGroupButton)).toBe(first);
 // Format: open with the forward arrow, rove its items, Escape back to the section, then out of the menu.
 await section(page,"format").focus();await page.keyboard.press("ArrowRight");
 await expect(section(page,"format")).toHaveAttribute("aria-expanded","true");
 const item=await page.evaluate(()=>document.activeElement.dataset.richAction??document.activeElement.tagName);expect(item).toBeTruthy();
 await page.keyboard.press("ArrowDown");expect(await page.evaluate(()=>document.activeElement.closest("[data-breditor-toolbar-group=compact-format]")!==null)).toBe(true);
 await page.keyboard.press("Escape");await expect(section(page,"format")).toBeFocused();await expect(section(page,"format")).toHaveAttribute("aria-expanded","false");
 await page.keyboard.press("Escape");await expect(more(page)).toBeFocused();await expect(more(page)).toHaveAttribute("aria-expanded","false");await expect(menu).toBeHidden();
 await page.keyboard.press("Escape");
 expect(await page.evaluate(()=>document.activeElement===window.phone.editor.surface)).toBe(true);
 expect(await page.evaluate(()=>window.phone.state())).toEqual(before);
 expect(await page.evaluate(()=>window.errors)).toEqual([]);
});

test("taps keep the editor focus and selection; a grouped control runs as one Undo step",async({page})=>{
 await mount(page);
 await page.evaluate(()=>{window.phone.select(0,5);window.phone.editor.focus();});
 const before=await page.evaluate(()=>window.phone.state());
 const focused=()=>page.evaluate(()=>document.activeElement===window.phone.editor.surface);
 await more(page).tap();await expect(more(page)).toHaveAttribute("aria-expanded","true");
 expect(await focused()).toBe(true);
 await section(page,"format").tap();await expect(section(page,"format")).toHaveAttribute("aria-expanded","true");
 expect(await focused()).toBe(true);expect(await page.evaluate(()=>window.phone.state())).toEqual(before);
 const strike=toolbar(page).locator('[data-rich-action="strike"]');await strike.scrollIntoViewIfNeeded();await strike.tap();
 await expect(more(page)).toHaveAttribute("aria-expanded","false");
 expect(await focused()).toBe(true);
 const after=await page.evaluate(()=>window.phone.state());
 expect(after.selection).toEqual(before.selection);expect(after.undoDepth).toBe(before.undoDepth+1);expect(after.documentJson).not.toBe(before.documentJson);
 // A primary-row tap also keeps the selection.
 await toolbar(page).locator('[data-rich-action="bold"]').tap();
 expect(await focused()).toBe(true);expect((await page.evaluate(()=>window.phone.state())).undoDepth).toBe(before.undoDepth+2);
 expect(await page.evaluate(()=>window.errors)).toEqual([]);
});

test("under a shrunken viewport (on-screen keyboard) the toolbar stays in view and the menu fits and scrolls",async({page})=>{
 await mount(page);
 await page.evaluate(()=>{window.phone.select(0,0);window.phone.editor.focus();});
 await page.setViewportSize({width:375,height:420});
 // Scrolling the document keeps the sticky compact toolbar at the top of the visible viewport.
 await page.evaluate(()=>scrollTo(0,600));
 await expect.poll(async()=>(await toolbar(page).boundingBox()).y).toBeGreaterThanOrEqual(-0.5);
 expect((await toolbar(page).boundingBox()).y).toBeLessThan(1);
 await more(page).tap();await section(page,"format").tap();
 const geometry=await page.evaluate(()=>{
  const popup=document.querySelector("main [data-breditor-toolbar-more]+.breditor-toolbar-popup"),box=popup.getBoundingClientRect(),viewport=visualViewport;
  return {top:box.top,bottom:box.bottom,visibleBottom:viewport.offsetTop+viewport.height,scrollable:popup.scrollHeight>popup.clientHeight};
 });
 expect(geometry.bottom).toBeLessThanOrEqual(geometry.visibleBottom+0.5);expect(geometry.scrollable).toBe(true);
 // Keyboard focus moved to the last item scrolls the menu, not the page.
 await section(page,"format").focus();await page.keyboard.press("ArrowRight");await page.keyboard.press("End");
 const last=await page.evaluate(()=>{const box=document.activeElement.getBoundingClientRect();return {top:box.top,bottom:box.bottom,visibleBottom:visualViewport.offsetTop+visualViewport.height,scrollY};});
 expect(last.bottom).toBeLessThanOrEqual(last.visibleBottom+0.5);expect(last.scrollY).toBe(600);
 expect(await page.evaluate(()=>window.errors)).toEqual([]);
});

test("axe finds no WCAG 2.2 A/AA violations in the compact toolbar with its menu open",async({page})=>{
 await mount(page);
 await page.evaluate(()=>{window.phone.select(0,5);window.phone.editor.focus();});
 expect(await violations(page)).toEqual([]);
 await more(page).tap();await section(page,"format").tap();
 await expect(section(page,"format")).toHaveAttribute("aria-expanded","true");
 expect(await violations(page)).toEqual([]);
 await section(page,"insert").tap();await expect(section(page,"insert")).toHaveAttribute("aria-expanded","true");
 expect(await violations(page)).toEqual([]);
 // With the roving stop on the menu button, outside the scrolling row.
 await toolbar(page).locator('[data-rich-action="bold"]').focus();await page.keyboard.press("End");
 await expect(more(page)).toBeFocused();await expect(more(page)).toHaveAttribute("tabindex","0");
 expect(await violations(page)).toEqual([]);
});

// A small custom toolbar: the primary Bold plus Underline and Strikethrough, which the compact layout would move
// into the menu. It must fit the 375 px host's toolbar content box (333 px) with FIT_SLACK (16 px) to spare on every
// engine's default button font: with Undo and Redo as well it measured 305.6 px in Chromium and 312.2 px in Firefox
// on macOS, and the 2026-12-24 nightly's Linux Firefox (other button font) kept it compact at 375 px, so it did not fit.
const SMALL=["bold","underline","strike"];
const FIT_SLACK=16;
/** The flat one-row width of the SMALL controls (as the fit rule measures it) and the 375 px host's content box. */
const smallRoom=page=>page.evaluate(ids=>{
 const probe=window.phone.open({},ids);probe.host.style.width="1200px";
 const bar=probe.editor.toolbar,row=bar.querySelector(":scope>.breditor-toolbar-row"),px=value=>Number.parseFloat(value)||0,style=getComputedStyle(bar);
 const widths=[...row.children].filter(child=>!child.hidden).map(child=>{const own=getComputedStyle(child);return child.getBoundingClientRect().width+px(own.marginLeft)+px(own.marginRight);});
 const natural=widths.reduce((sum,width)=>sum+width,0)+px(getComputedStyle(row).columnGap)*Math.max(0,widths.length-1);
 const room=375-16-px(style.paddingLeft)-px(style.paddingRight)-px(style.borderLeftWidth)-px(style.borderRightWidth);
 probe.editor.dispose();probe.host.remove();
 return {natural,room};
},SMALL);
const layout=page=>page.evaluate(()=>{const bar=window.phone.editor.toolbar;return {compact:window.phone.editor.toolbarLayoutState().compact,attribute:bar.hasAttribute("data-breditor-toolbar-compact"),more:bar.querySelector("[data-breditor-toolbar-more]").checkVisibility()};});

test("a small custom toolbar that fits one row stays flat at 375 px",async({page})=>{
 await mount(page,{ids:SMALL});
 // Fixture precondition, so a platform font that outgrows the phone row fails here and not as a layout mismatch.
 const {natural,room}=await smallRoom(page);
 expect(natural,`SMALL one-row width ${natural} px must leave ${FIT_SLACK} px of the ${room} px content box`).toBeLessThanOrEqual(room-FIT_SLACK);
 expect(await layout(page)).toEqual({compact:false,attribute:false,more:false});
 const row=await page.evaluate(()=>{
  const bar=window.phone.editor.toolbar,box=bar.getBoundingClientRect();
  return {width:box.width,controls:[...bar.querySelectorAll("[data-rich-control]")].map(element=>{const rect=element.getBoundingClientRect();return {id:element.dataset.richControl,top:Math.round(rect.top),visible:element.checkVisibility(),inside:rect.left>=box.left-0.5&&rect.right<=box.right+0.5};})};
 });
 expect(row.width).toBeLessThan(600);
 expect(row.controls.map(control=>control.id)).toEqual(SMALL);
 expect(row.controls.every(control=>control.visible&&control.inside&&control.top===row.controls[0].top)).toBe(true);
 const overflow=await pageOverflow(page);expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
 expect(await page.evaluate(()=>window.errors)).toEqual([]);
});

test("resizing a small toolbar across its fit boundary switches layouts and keeps focus and the editor selection",async({page})=>{
 await mount(page,{ids:SMALL,width:"375px"});
 const resize=async(width,compact)=>{await page.evaluate(width=>{window.phone.host.style.width=width;},width);await expect.poll(async()=>(await layout(page)).compact).toBe(compact);};
 // Keyboard focus on a primary control stays on it both ways (a text selection enables the format buttons).
 await page.evaluate(()=>{window.phone.select(0,5);window.phone.editor.focus();});
 await expect(toolbar(page).locator('[data-rich-action="bold"]')).toBeEnabled();
 await toolbar(page).locator('[data-rich-action="bold"]').focus();
 await resize("150px",true);
 expect(await layout(page)).toEqual({compact:true,attribute:true,more:true});
 await expect(toolbar(page).locator('[data-rich-action="bold"]')).toBeFocused();
 await resize("375px",false);
 await expect(toolbar(page).locator('[data-rich-action="bold"]')).toBeFocused();
 // A focused control that moves into the menu hands focus to the menu button; widening keeps focus in the toolbar.
 await toolbar(page).locator('[data-rich-action="strike"]').focus();
 await resize("150px",true);await expect(more(page)).toBeFocused();
 await resize("375px",false);
 expect(await page.evaluate(()=>{const active=document.activeElement;return active.closest("[role=toolbar]")!==null&&active.tabIndex===0&&active.checkVisibility();})).toBe(true);
 // With the editor focused, switching moves neither focus nor the selection.
 await page.evaluate(()=>{window.phone.select(1,4);window.phone.editor.focus();});
 const before=await page.evaluate(()=>window.phone.state());
 await resize("150px",true);await resize("375px",false);
 expect(await page.evaluate(()=>document.activeElement===window.phone.editor.surface)).toBe(true);
 expect(await page.evaluate(()=>window.phone.state())).toEqual(before);
 expect(await page.evaluate(()=>window.errors)).toEqual([]);
});

test("compactToolbar: false keeps the flat toolbar at phone width",async({page})=>{
 await mount(page,{compact:false});
 expect(await page.evaluate(()=>({state:window.phone.editor.toolbarLayoutState(),layout:window.phone.editor.toolbar.dataset.breditorToolbarLayout??null,more:!!window.phone.editor.toolbar.querySelector("[data-breditor-toolbar-more]")}))).toEqual({state:null,layout:null,more:false});
 await expect(page.locator('main [role=toolbar] [data-rich-action="underline"]')).toBeVisible();
 expect(await page.evaluate(()=>window.errors)).toEqual([]);
});

test.describe("desktop width",()=>{
 test.use({viewport:{width:1280,height:900},hasTouch:false,isMobile:false});
 test("the default compact layout leaves the wide toolbar exactly as the flat (compactToolbar: false) toolbar",async({page})=>{
  await mount(page,{compact:false,width:"1200px"});
  const boxes=selector=>page.evaluate(selector=>{
   const bar=document.querySelector(selector),origin=bar.getBoundingClientRect();
   return {height:origin.height,controls:[...bar.querySelectorAll("[data-rich-control]")].map(element=>{const box=element.getBoundingClientRect();return [element.dataset.richControl,Math.round(box.left-origin.left),Math.round(box.top-origin.top),Math.round(box.width),Math.round(box.height)];})};
  },selector);
  const plain=await boxes("main [role=toolbar]");
  await page.evaluate(()=>{const second=window.phone.open({});window.phone.second=second;second.host.id="compact";});
  expect(await page.evaluate(()=>window.phone.second.editor.toolbarLayoutState().compact)).toBe(false);
  expect(await boxes("#compact [role=toolbar]")).toEqual(plain);
  expect(await page.locator("#compact [data-breditor-toolbar-more]").isVisible()).toBe(false);
 });
 test("a small custom toolbar keeps its flat geometry on desktop",async({page})=>{
  await mount(page,{ids:SMALL,compact:false,width:"1200px"});
  const boxes=selector=>page.evaluate(selector=>{const bar=document.querySelector(selector),origin=bar.getBoundingClientRect();return [...bar.querySelectorAll("[data-rich-control]")].map(element=>{const box=element.getBoundingClientRect();return [element.dataset.richControl,Math.round(box.left-origin.left),Math.round(box.top-origin.top),Math.round(box.width),Math.round(box.height)];});},selector);
  const plain=await boxes("main [role=toolbar]");
  await page.evaluate(ids=>{const second=window.phone.open({},ids);second.host.id="small";window.phone.second=second;},SMALL);
  expect(await page.evaluate(()=>window.phone.second.editor.toolbarLayoutState().compact)).toBe(false);
  expect(await boxes("#small [role=toolbar]")).toEqual(plain);
 });
});

test("the caret line comes out from behind the pinned toolbar when the keyboard opens, and while typing",async({page})=>{
 await mount(page);
 const caretAt=block=>page.evaluate(block=>{
  const point={block,offset:"2",affinity:"after"};
  window.phone.editor.focus();window.phone.editor.execute({kind:"setSelection",selection:{kind:"text",anchor:point,focus:point}},true);
 },block);
 // Put the caret's line behind the toolbar, as Chrome on Android does after it opens the keyboard.
 const hide=()=>page.evaluate(()=>{const line=document.querySelector('[data-rich-text="f6"]').getBoundingClientRect();scrollBy(0,line.top-8);});
 const gap=()=>page.evaluate(()=>document.querySelector('[data-rich-text="f6"]').getBoundingClientRect().top-document.querySelector("main [role=toolbar]").getBoundingClientRect().bottom);
 await caretAt("f6");await hide();expect(await gap()).toBeLessThan(0);
 await page.setViewportSize({width:375,height:420});
 await expect.poll(gap).toBeGreaterThanOrEqual(0);
 // Typing brings a hidden line out too.
 await hide();expect(await gap()).toBeLessThan(0);
 await page.keyboard.type("x");await expect.poll(gap).toBeGreaterThanOrEqual(0);
 // A caret the reader has scrolled away from does not pull the page back when the viewport shrinks.
 await page.setViewportSize({width:375,height:812});await page.evaluate(()=>scrollTo(0,document.documentElement.scrollHeight));
 const away=await page.evaluate(()=>{const line=document.querySelector('[data-rich-text="f6"]').getBoundingClientRect();return line.bottom<0;});expect(away).toBe(true);
 const top=await page.evaluate(()=>scrollY);
 await page.setViewportSize({width:375,height:420});await page.waitForTimeout(400);
 expect(await page.evaluate(()=>scrollY)).toBeGreaterThanOrEqual(top);
 expect(await page.evaluate(()=>window.errors)).toEqual([]);
});

test("a tapped line comes out from under the keyboard, and a line opened without a tap stays put",async({page})=>{
 await mount(page);
 const line=()=>page.evaluate(()=>{const box=document.querySelector('[data-rich-text="f14"]').getBoundingClientRect(),view=visualViewport;return {top:box.top,left:box.left,below:box.bottom-view.offsetTop-view.height};});
 const low=async()=>{await page.setViewportSize({width:375,height:812});await page.evaluate(()=>{const box=document.querySelector('[data-rich-text="f14"]').getBoundingClientRect();scrollBy(0,box.top-640);});return line();};
 const at=await low();expect(at.top).toBeGreaterThan(600);
 await page.touchscreen.tap(at.left+30,at.top+8);
 await expect.poll(()=>page.evaluate(()=>window.phone.state().selection?.focus?.block)).toBe("f14");
 await page.setViewportSize({width:375,height:420});
 await expect.poll(async()=>(await line()).below).toBeLessThanOrEqual(0);
 expect(await page.evaluate(()=>document.querySelector('[data-rich-text="f14"]').getBoundingClientRect().top-document.querySelector("main [role=toolbar]").getBoundingClientRect().bottom)).toBeGreaterThanOrEqual(0);
 // Later, with no new tap (a window resize), the page does not move.
 await page.waitForTimeout(2100);await low();const top=await page.evaluate(()=>scrollY);
 await page.setViewportSize({width:375,height:420});await page.waitForTimeout(900);
 expect(await page.evaluate(()=>scrollY)).toBe(top);
 expect(await page.evaluate(()=>window.errors)).toEqual([]);
});
