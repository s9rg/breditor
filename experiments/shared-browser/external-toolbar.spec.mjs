import {test,expect} from "@playwright/test";
// Decoupled layout (docs/EDITOR_SHELL.md, "External toolbar container") over two real Rust/Wasm shared writers:
// writer A's standard shared toolbar is mounted into a host header outside its editor root. Same widgets and
// Rust-derived state (also after a remote change), one shared dispatch and one writer-local Undo step per
// activation, Alt+F10 from the text, Escape and command completion back to the text, and clean re-mount,
// disposal and two-editor ownership.
test.beforeEach(async({page})=>{
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const {fixture}=await import("/standard-inline-fixture.mjs");
  const slot=id=>{const element=document.createElement("header");element.id=id;element.style.cssText="position:sticky;top:0;padding:4px;background:#fafafa";document.body.prepend(element);return element;};
  const a=slot("slot-a"),shared=fixture(window.sharedTools,false,true,side=>side==="a"?{toolbarContainer:a}:{});
  const view=side=>side==="a"?shared.da:shared.db;
  const formats=(core,block)=>{const find=node=>node.properties?.["breditor/block-id"]===block?node:(node.children??[]).map(find).find(Boolean);return find(JSON.parse(core.documentJson()).root).children.filter(c=>c.kind==="text").map(c=>c.text+(c.formats.length?`[${c.formats.map(f=>f.type.replace(/^breditor(-inline)?\//u,"")).sort().join(",")}]`:"")).join("|");};
  window.ext={...shared,slot,view,formats,depth:core=>core.view().undoDepth,
   select:(side,block,start,end)=>view(side).select({kind:"text",anchor:{block,offset:String(start),affinity:"after"},focus:{block,offset:String(end),affinity:"after"}}),
   active:()=>{const x=document.activeElement;if(!x||x===document.body)return "body";if(shared.da.surface.contains(x))return "surface:a";if(shared.db.surface.contains(x))return "surface:b";const header=x.closest?.("header");return header?`slot:${header.id}:${x.dataset.sharedAction??x.textContent}`:x.closest?.("main")?`main:${x.closest("main").id}`:x.tagName;}};
 });
});

test("external shared toolbar: same widgets and remote state, Alt+F10, Escape, one shared Undo step per command",async({page})=>{
 const slot=page.locator("#slot-a");
 // A's own toolbar is in the host container, not in its editor root, and its scoped styles still apply. B keeps its own.
 await expect(slot.locator("[data-breditor-external-toolbar] > [role=toolbar]")).toHaveCount(1);
 await expect(page.locator("#a [role=toolbar]")).toHaveCount(0);await expect(page.locator("#b > [role=toolbar]")).toHaveCount(1);
 // The default compact layout's scoped styles reach the external slot: its row is a flex row.
 expect(await page.evaluate(()=>{const toolbar=document.querySelector("#slot-a [role=toolbar]");return {same:toolbar===window.ext.da.toolbar,layout:toolbar.dataset.breditorToolbarLayout,display:getComputedStyle(toolbar.querySelector(":scope>.breditor-toolbar-row")).display};})).toEqual({same:true,layout:"compact",display:"flex"});
 const italic=slot.locator('[data-shared-action="italic"]');
 await page.evaluate(()=>{window.ext.select("a","p",0,1);window.ext.da.focus();});
 await expect(italic).toHaveAttribute("aria-pressed","false");
 // Alt+F10 from the text reaches the external toolbar; Escape goes back to the text.
 await page.keyboard.press("Alt+F10");
 expect(await page.evaluate(()=>window.ext.active())).toMatch(/^slot:slot-a:/);
 await page.keyboard.press("Escape");
 expect(await page.evaluate(()=>window.ext.active())).toBe("surface:a");
 // A pointer activation runs one shared dispatch, refreshes the Rust-derived pressed state and returns focus.
 const before=await page.evaluate(()=>({doc:window.ext.a.documentJson(),depth:window.ext.depth(window.ext.a)}));
 await italic.click();
 expect(await page.evaluate(()=>({p:window.ext.formats(window.ext.a,"p"),depth:window.ext.depth(window.ext.a),active:window.ext.active(),errors:window.ext.errors}))).toEqual({p:"a[italic]|🙂b",depth:before.depth+1,active:"surface:a",errors:[]});
 await expect(italic).toHaveAttribute("aria-pressed","true");
 // Both peers converge.
 expect(await page.evaluate(async()=>{const t=window.ext;await t.synchronize();return {b:t.formats(t.b,"p"),equal:t.a.documentJson()===t.b.documentJson()};})).toEqual({b:"a[italic]|🙂b",equal:true});
 // Keyboard activation from the external toolbar: Alt+F10, then Enter on Underline.
 await page.keyboard.press("Alt+F10");
 const underline=slot.locator('[data-shared-action="underline"]');await underline.focus();await expect(underline).toBeFocused();
 await page.keyboard.press("Enter");
 expect(await page.evaluate(()=>({p:window.ext.formats(window.ext.a,"p"),depth:window.ext.depth(window.ext.a),active:window.ext.active()}))).toEqual({p:"a[italic,underline]|🙂b",depth:before.depth+2,active:"surface:a"});
 // A remote change from B refreshes the external toolbar's Rust-derived state without A running anything.
 const strike=slot.locator('[data-shared-action="strike"]');await expect(strike).toHaveAttribute("aria-pressed","false");
 await page.evaluate(async()=>{const t=window.ext;t.select("b","p",0,1);t.db.focus();});
 await page.locator('#b [data-shared-action="strike"]').click();
 await page.evaluate(()=>window.ext.synchronize());
 await expect(strike).toHaveAttribute("aria-pressed","true");
 // One writer-local Undo step per command from A's history; B's strike stays (selective Undo), on both peers.
 await page.evaluate(()=>window.ext.da.focus());
 await page.keyboard.press("ControlOrMeta+z");
 expect(await page.evaluate(()=>({p:window.ext.formats(window.ext.a,"p"),depth:window.ext.depth(window.ext.a)}))).toEqual({p:"a[italic,strike]|🙂b",depth:before.depth+1});
 await expect(underline).toHaveAttribute("aria-pressed","false");
 await page.evaluate(()=>window.ext.a.undo());
 expect(await page.evaluate(async()=>{const t=window.ext;await t.synchronize();return {a:t.formats(t.a,"p"),b:t.formats(t.b,"p"),depth:t.depth(t.a),errors:t.errors};})).toEqual({a:"a[strike]|🙂b",b:"a[strike]|🙂b",depth:before.depth,errors:[]});
 await expect(italic).toHaveAttribute("aria-pressed","false");await expect(strike).toHaveAttribute("aria-pressed","true");
});

test("external shared toolbar: re-mount, disposal and cross-editor refusal",async({page})=>{
 await page.evaluate(()=>{window.ext.slot("slot-b");window.ext.slot("slot-c");window.ext.db.mountToolbar(document.getElementById("slot-b"));});
 // Each toolbar drives only its own writer.
 await page.evaluate(()=>{window.ext.select("a","p",0,1);window.ext.select("b","caption",0,1);});
 await page.locator('#slot-b [data-shared-action="italic"]').click();
 expect(await page.evaluate(()=>({a:window.ext.formats(window.ext.a,"caption"),b:window.ext.formats(window.ext.b,"caption"),active:window.ext.active()}))).toEqual({a:"xy🙂",b:"x[italic]|y🙂",active:"surface:b"});
 await page.keyboard.press("Alt+F10");expect(await page.evaluate(()=>window.ext.active())).toMatch(/^slot:slot-b:/);
 await page.evaluate(()=>window.ext.da.focus());
 await page.keyboard.press("Alt+F10");expect(await page.evaluate(()=>window.ext.active())).toMatch(/^slot:slot-a:/);
 // One external mount per editor; dispose puts A's toolbar back in its root, in front of the text.
 expect(await page.evaluate(()=>{const a=window.ext.da,attempt=target=>{try{a.mountToolbar(target);return "mounted";}catch(error){return error.message;}};
  const busy=attempt(document.getElementById("slot-c"));a.externalToolbar().dispose();
  return {busy,current:a.externalToolbar(),home:a.toolbar.parentElement.id,next:a.toolbar.nextElementSibling===a.surface,slotA:document.getElementById("slot-a").childElementCount};
 })).toEqual({busy:"This editor's toolbar is already mounted in an external container",current:null,home:"a",next:true,slotA:0});
 await expect(page.locator('#a > [role=toolbar] [data-shared-action="italic"]')).toBeVisible();
 // Cross-editor use is refused: B's container, B's root, B's wrapper, B's text; A stays usable afterwards.
 expect(await page.evaluate(()=>{const a=window.ext.da,attempt=target=>{try{a.mountToolbar(target);return "mounted";}catch(error){return error.message;}};
  return [attempt(document.getElementById("slot-b")),attempt(document.getElementById("b")),attempt(window.ext.db.externalToolbar().element),attempt(window.ext.db.surface)];
 })).toEqual(["The toolbar container already holds another editor's toolbar","The toolbar container must not be inside another editor","The toolbar container must not be inside another editor","The toolbar container must not be inside editable content"]);
 // Re-mount A into a different container: same widgets, one shared step per activation, Alt+F10 and Escape.
 await page.evaluate(()=>{window.ext.da.mountToolbar(document.getElementById("slot-c"));window.ext.select("a","p",0,1);});
 await expect(page.locator("#a [role=toolbar]")).toHaveCount(0);
 const depth=await page.evaluate(()=>window.ext.depth(window.ext.a));
 await page.locator('#slot-c [data-shared-action="underline"]').click();
 expect(await page.evaluate(()=>({a:window.ext.formats(window.ext.a,"p"),depth:window.ext.depth(window.ext.a),active:window.ext.active()}))).toEqual({a:"a[underline]|🙂b",depth:depth+1,active:"surface:a"});
 await page.keyboard.press("Alt+F10");expect(await page.evaluate(()=>window.ext.active())).toMatch(/^slot:slot-c:/);
 await page.keyboard.press("Escape");expect(await page.evaluate(()=>window.ext.active())).toBe("surface:a");
 // Both writers' changes converge.
 expect(await page.evaluate(async()=>{const t=window.ext;await t.synchronize();return {p:t.formats(t.b,"p"),caption:t.formats(t.a,"caption")};})).toEqual({p:"a[underline]|🙂b",caption:"x[italic]|y🙂"});
 // Disposing an editor removes its external toolbar and leaves the other writer's in place and working.
 expect(await page.evaluate(()=>{window.ext.da.dispose();return {c:document.getElementById("slot-c").childElementCount,b:document.querySelector("#slot-b [role=toolbar]")===window.ext.db.toolbar};})).toEqual({c:0,b:true});
 await page.evaluate(()=>{window.ext.select("b","caption",1,2);});
 await page.locator('#slot-b [data-shared-action="italic"]').click();
 expect(await page.evaluate(()=>({b:window.ext.formats(window.ext.b,"caption"),errors:window.ext.errors}))).toEqual({b:"xy[italic]|🙂",errors:[]});
});
