import {test,expect} from "@playwright/test";
// Opt-in standard-toolbar layout (docs/TOOLBAR_LAYOUT.md) over two real Rust/Wasm shared writers: explicit row
// breaks, dropdown groups and "group when full" overflow. Every item is the admitted shared control itself: one
// shared dispatch, one writer-local Undo step, Rust-derived (and remotely refreshed) state, focus back to the text.
const setup=async(page,layouts)=>{await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");await page.evaluate(async layouts=>{
 const {fixture}=await import("/standard-inline-fixture.mjs");
 const build=(spec,ids)=>{const inline=spec.group.filter(id=>ids.includes(id));return {...(spec.full?{groupWhenFull:true}:{}),items:spec.items.map(item=>item==="GROUP"?{kind:"group",id:"text",label:"Text style",items:inline}:item)};};
 const shared=fixture(window.sharedTools,false,true,(side,ids)=>layouts[side]?{toolbarLayout:build(layouts[side],ids)}:{});
 for(const host of ["#a","#b"])document.querySelector(host).style.cssText="display:block;width:1000px;margin:24px";
 const view=side=>side==="a"?shared.da:shared.db;
 const active=side=>{const editor=view(side),a=document.activeElement;if(a===editor.surface)return "surface";if(!a||!editor.toolbar.contains(a))return a?.tagName??"none";const where=a.closest(".breditor-toolbar-popup")?"popup":"bar";return `${where}:${a.dataset.sharedAction??a.dataset.breditorToolbarGroupButton??(a.hasAttribute("data-breditor-toolbar-more")?"more":a.tagName)}`;};
 const formats=(core,block)=>{const find=node=>node.properties?.["breditor/block-id"]===block?node:(node.children??[]).map(find).find(Boolean);return find(JSON.parse(core.documentJson()).root).children.filter(c=>c.kind==="text").map(c=>c.text+(c.formats.length?`[${c.formats.map(f=>f.type.replace(/^breditor(-inline)?\//u,"")).sort().join(",")}]`:"")).join("|");};
 window.layout={...shared,view,active,formats,state:side=>view(side).toolbarLayoutState(),depth:core=>core.view().undoDepth,
  select:(side,block,start,end)=>view(side).select({kind:"text",anchor:{block,offset:String(start),affinity:"after"},focus:{block,offset:String(end),affinity:"after"}}),
  rows:side=>[...view(side).toolbar.querySelectorAll(".breditor-toolbar-row")].map(row=>[...row.children].filter(c=>!c.hidden).map(c=>c.dataset.sharedControl??c.dataset.breditorToolbarGroup??(c.classList.contains("breditor-toolbar-overflow")?"more":c.getAttribute("role")))),
  tabStops:side=>[...view(side).toolbar.querySelectorAll("button,summary,input,select")].filter(n=>n.tabIndex===0&&!n.disabled&&n.getClientRects().length).length};
},layouts);};

test("row breaks and a dropdown group: one shared dispatch per item, peers converge, aggregated state follows remote edits",async({page})=>{
 const rows={items:["italic","underline","-","GROUP","|","link"],group:["bold","strike","code"]};
 await setup(page,{a:rows,b:rows});
 // Two declared rows in each pane, in declared order; unlisted admitted controls follow the last listed item after a
 // separator, in admission order, so every admitted control is mounted exactly once.
 for(const side of ["a","b"]){
  const arranged=await page.evaluate(side=>({rows:window.layout.rows(side),controls:window.layout.view(side).toolbar.querySelectorAll("[data-shared-control]").length,total:window.layout.view(side).contextControlIds().length}),side);
  expect(arranged.rows.length).toBe(2);expect(arranged.rows[0]).toEqual(["italic","underline"]);expect(arranged.rows[1].slice(0,5)).toEqual(["text","separator","link","separator","undo"]);
  expect(arranged.controls).toBe(arranged.total);
 }
 const group=page.locator('#a [data-breditor-toolbar-group-button="text"]'),peer=page.locator('#b [data-breditor-toolbar-group-button="text"]');
 await page.evaluate(()=>{const t=window.layout;t.select("b","p",0,1);t.select("a","p",0,1);t.view("a").focus();});
 await expect(group).toHaveAttribute("data-breditor-group-state","inactive");await expect(peer).toHaveAttribute("data-breditor-group-state","inactive");
 const before=await page.evaluate(()=>({doc:window.layout.a.documentJson(),depth:window.layout.depth(window.layout.a)}));
 // Pointer: opening the group keeps the editor focus and selection; an item runs one shared dispatch.
 await group.click();await expect(group).toHaveAttribute("aria-expanded","true");
 expect(await page.evaluate(()=>window.layout.active("a"))).toBe("surface");
 const popup=page.locator("#a .breditor-toolbar-popup:not([hidden])");
 await popup.locator('[data-shared-action="bold"]').click();
 await expect(group).toHaveAttribute("aria-expanded","false");await expect(group).toHaveAttribute("data-breditor-group-state","active");
 const run=await page.evaluate(async()=>{const t=window.layout,a=t.formats(t.a,"p"),depth=t.depth(t.a);await t.synchronize();return {a,b:t.formats(t.b,"p"),depth,equal:t.a.documentJson()===t.b.documentJson(),active:t.active("a")};});
 expect(run.a).toBe("a[strong]|🙂b");expect(run.b).toBe(run.a);expect(run.equal).toBe(true);
 expect(run.depth).toBe(before.depth+1);expect(run.active).toBe("surface");
 // B's group reads the same Rust-derived state from the remote change, without B running anything.
 await expect(peer).toHaveAttribute("data-breditor-group-state","active");
 // One writer-local Undo reverts it on both peers; both groups go back to inactive.
 const undone=await page.evaluate(async()=>{const t=window.layout;t.a.undo();await t.synchronize();return {a:t.a.documentJson(),b:t.b.documentJson(),depth:t.depth(t.a),errors:t.errors};});
 expect(undone).toEqual({a:before.doc,b:before.doc,depth:before.depth,errors:[]});
 await expect(group).toHaveAttribute("data-breditor-group-state","inactive");await expect(peer).toHaveAttribute("data-breditor-group-state","inactive");
 // Row breaks cannot be combined with group when full: rejected before the host changes.
 expect(await page.evaluate(()=>{const host=document.createElement("main");host.textContent="Keep host";let error="";try{window.sharedTools.mountSharedEditor(host,{core:window.layout.a,inlinePresentation:window.layout.presentation,toolbar:window.sharedTools.createStandardSharedToolbarV1(window.layout.a,window.layout.presentation),toolbarLayout:{groupWhenFull:true,items:["italic","-","underline"]}});}catch(caught){error=String(caught);}return {host:host.textContent,error};})).toEqual({host:"Keep host",error:expect.stringMatching(/break/iu)});
});

test("group when full: narrow panes overflow trailing items, the overflow menu runs one shared step and widening restores",async({page})=>{
 const full={full:true,items:["italic","underline","|","GROUP","|","link"],group:["bold","strike","code"]};
 await setup(page,{a:full,b:full});
 const total=await page.evaluate(()=>window.layout.view("a").contextControlIds().length);
 const wide=await page.evaluate(()=>window.layout.state("a").overflow);
 await page.evaluate(()=>{document.querySelector("#a").style.width="300px";});
 await expect.poll(()=>page.evaluate(()=>window.layout.state("a").overflow.length)).toBeGreaterThan(wide.length);
 const narrow=await page.evaluate(()=>{const editor=window.layout.view("a"),row=editor.toolbar.querySelector(".breditor-toolbar-row"),box=row.getBoundingClientRect();
  return {state:window.layout.state("a"),fits:[...row.children].filter(c=>!c.hidden).every(c=>c.getBoundingClientRect().right<=box.right+0.5),rows:editor.toolbar.querySelectorAll(".breditor-toolbar-row").length,controls:editor.toolbar.querySelectorAll("[data-shared-control]").length,peer:window.layout.state("b").overflow};});
 expect(narrow.fits).toBe(true);expect(narrow.rows).toBe(1);expect(narrow.state.overflow).toContain("link");expect(narrow.state.overflow.length).toBeLessThan(total);
 // Every admitted control is either in the row or in the menu, exactly once; the wide peer is unaffected.
 expect(narrow.controls).toBe(total);expect(narrow.peer).toEqual(wide);
 await expect(page.locator("#a").getByRole("button",{name:"Show more items"})).toHaveAttribute("aria-expanded","false");
 // Keyboard: one roving tab stop; End reaches "Show more items", ArrowDown opens it onto an item.
 expect(await page.evaluate(()=>window.layout.tabStops("a"))).toBe(1);
 await page.evaluate(()=>{const t=window.layout;t.select("a","p",0,1);t.view("a").toolbar.querySelector("[tabindex='0']").focus();});
 await page.keyboard.press("End");expect(await page.evaluate(()=>window.layout.active("a"))).toBe("bar:more");
 await page.keyboard.press("ArrowDown");
 await expect(page.locator("#a").getByRole("button",{name:"Show more items"})).toHaveAttribute("aria-expanded","true");
 // The first overflowed item depends on measured button widths. The "Text style" group's Down key opens
 // its submenu, so reach the overflowed Highlight control with End and Up.
 const target="highlight";expect(narrow.state.overflow).toEqual(expect.arrayContaining(["text","highlight"]));
 expect(await page.evaluate(()=>window.layout.active("a"))).toBe(`popup:${narrow.state.overflow[0]}`);
 await page.keyboard.press("End");
 for(let step=0;step<60&&await page.evaluate(()=>window.layout.active("a"))!==`popup:${target}`;step+=1)await page.keyboard.press("ArrowUp");
 expect(await page.evaluate(()=>window.layout.active("a"))).toBe(`popup:${target}`);
 const before=await page.evaluate(()=>({doc:window.layout.a.documentJson(),depth:window.layout.depth(window.layout.a)}));
 await page.keyboard.press("Enter");
 expect(await page.evaluate(()=>window.layout.active("a"))).toBe("surface");
 await expect(page.locator("#a").getByRole("button",{name:"Show more items"})).toHaveAttribute("aria-expanded","false");
 const run=await page.evaluate(async()=>{const t=window.layout,a=t.formats(t.a,"p"),depth=t.depth(t.a);await t.synchronize();return {a,b:t.formats(t.b,"p"),depth,equal:t.a.documentJson()===t.b.documentJson()};});
 expect(run).toEqual({a:"a[background-color]|🙂b",b:"a[background-color]|🙂b",depth:before.depth+1,equal:true});
 const undone=await page.evaluate(async()=>{const t=window.layout;t.a.undo();await t.synchronize();return {a:t.a.documentJson(),b:t.b.documentJson(),errors:t.errors};});
 expect(undone).toEqual({a:before.doc,b:before.doc,errors:[]});
 // Widening back restores exactly the wide arrangement, in declared order.
 await page.evaluate(()=>{document.querySelector("#a").style.width="1000px";});
 await expect.poll(()=>page.evaluate(()=>window.layout.state("a").overflow)).toEqual(wide);
 expect(await page.evaluate(()=>window.layout.rows("a")[0].slice(0,4))).toEqual(["italic","underline","separator","text"]);
});

test("keyboard roves across separators and groups; Escape returns from a group and from the overflow menu",async({page})=>{
 const rows={items:["italic","underline","|","GROUP","|","link"],group:["bold","strike","code"]};
 await setup(page,{a:rows,b:rows});
 const active=()=>page.evaluate(()=>window.layout.active("a"));
 await page.evaluate(()=>{const t=window.layout;t.select("a","p",0,1);t.view("a").toolbar.querySelector("[tabindex='0']").focus();});
 await page.keyboard.press("Home");expect(await active()).toBe("bar:italic");
 // Arrows skip separators and treat the group button as one stop; one roving tab stop throughout.
 const visited=[];
 // Roving: each arrow moves the single tab stop: the newly focused item takes tabindex 0 and the item it left -1.
 await page.evaluate(()=>{window.layout.left=document.activeElement;});
 const roving=()=>page.evaluate(()=>{const left=window.layout.left,now=document.activeElement;window.layout.left=now;return {left:left.tabIndex,now:now.tabIndex,moved:left!==now};});
 // A field control's stop is its disclosure summary; name it by the control that owns it.
 const owner=()=>page.evaluate(()=>{const a=document.activeElement;return a.tagName==="SUMMARY"?`bar:${a.closest("[data-shared-control]")?.dataset.sharedControl}`:window.layout.active("a");});
 for(const key of ["ArrowRight","ArrowRight","ArrowRight","ArrowLeft","ArrowLeft"]){await page.keyboard.press(key);visited.push(await owner());expect(await roving()).toEqual({left:-1,now:0,moved:true});}
 expect(visited).toEqual(["bar:underline","bar:text","bar:link","bar:text","bar:underline"]);
 await page.keyboard.press("End");expect(await active()).not.toBe("bar:underline");
 await page.keyboard.press("Home");expect(await active()).toBe("bar:italic");
 // ArrowDown opens the group onto its first item; arrows move inside it; Escape closes it back onto its button.
 await page.keyboard.press("ArrowRight");await page.keyboard.press("ArrowRight");expect(await active()).toBe("bar:text");
 const group=page.locator('#a [data-breditor-toolbar-group-button="text"]');
 await page.keyboard.press("ArrowDown");await expect(group).toHaveAttribute("aria-expanded","true");
 expect(await active()).toBe("popup:bold");
 await page.keyboard.press("ArrowDown");expect(await active()).toBe("popup:strike");
 await page.keyboard.press("Escape");await expect(group).toHaveAttribute("aria-expanded","false");
 expect(await active()).toBe("bar:text");
 // Escape on a closed button returns focus to the editor text, with nothing published.
 const before=await page.evaluate(()=>window.layout.a.documentJson());
 await page.keyboard.press("Escape");expect(await active()).toBe("surface");
 expect(await page.evaluate(()=>window.layout.a.documentJson())).toBe(before);
 // Overflow: in a narrow pane, End reaches "Show more items", ArrowDown opens it, Escape returns to it.
 const full={full:true,items:["italic","underline","|","GROUP","|","link"],group:["bold","strike","code"]};
 await setup(page,{a:full,b:full});
 await page.evaluate(()=>{document.querySelector("#a").style.width="300px";});
 await expect.poll(()=>page.evaluate(()=>window.layout.state("a").overflow.length)).toBeGreaterThan(0);
 const more=page.locator("#a").getByRole("button",{name:"Show more items"});
 await page.evaluate(()=>{const t=window.layout;t.select("a","p",0,1);t.view("a").toolbar.querySelector("[tabindex='0']").focus();});
 await page.keyboard.press("End");expect(await active()).toBe("bar:more");
 await page.keyboard.press("ArrowDown");await expect(more).toHaveAttribute("aria-expanded","true");
 expect(await active()).toMatch(/^popup:/u);
 await page.keyboard.press("Escape");await expect(more).toHaveAttribute("aria-expanded","false");
 expect(await active()).toBe("bar:more");
 expect(await page.evaluate(()=>window.layout.tabStops("a"))).toBe(1);
 expect(await page.evaluate(()=>window.layout.errors)).toEqual([]);
});
