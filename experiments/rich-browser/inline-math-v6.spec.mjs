import {test,expect} from "@playwright/test";
// Rich V6 slice 12c over the actual Rust/Wasm owner (docs/RICH_LANGUAGE_V6.md): the Inline math control inserts and
// edits a formula in one Undo step, a host-rendered formula is a non-editable island the caret steps over as one unit,
// typing beside it never inherits it, and a failed render keeps the source. The engine is an in-page KaTeX stand-in.
test.beforeEach(async({page})=>{
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const api=await import("/rich.js");
  const bootstrap=JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:11,schema:{name:"example/inline-math",version:6},extensions:[]});
  const math=source=>({type:"breditor/inline-math",properties:{"breditor/math-source":source}});
  const paragraph=(id,runs)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:runs.map(([text,source])=>({kind:"text",text,formats:source?[math(source)]:[]}))});
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,bootstrap),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,2);
  const open=children=>{const binding=profile.descriptor();return profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children}}));};
  const escape=text=>text.replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"})[c]);
  const katex={renderToString(source,options){if(options.trust!==false||source.includes("\\bad"))throw Error("KaTeX parse error");return `<span class="katex"><math><mi>${escape(source)}</mi></math></span>`;}};
  const embeds={inlineMath:api.createKatexMathRenderer(katex,{displayMode:false})};
  const errors=[];
  const mount=core=>{const host=document.createElement("main");document.body.prepend(host);return api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV6(core,presentation,{embeds}),embeds,onError:error=>errors.push(String(error))});};
  const caret=(block,offset)=>({kind:"text",anchor:{block,offset:String(offset),affinity:"after"},focus:{block,offset:String(offset),affinity:"after"}});
  const runs=core=>JSON.parse(core.documentJson()).root.children[0].children.map(run=>[run.text,run.formats.map(f=>f.properties["breditor/math-source"]??f.type)]);
  window.t={api,open,mount,paragraph,caret,runs,errors};
 });
});

test("the Inline math control inserts and then edits a formula, one Undo step each",async({page})=>{
 await page.evaluate(()=>{const t=window.t;t.core=t.open([t.paragraph("p",[["Area x now"]])]);t.editor=t.mount(t.core);
  t.editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block:"p",offset:"5",affinity:"after"},focus:{block:"p",offset:"6",affinity:"after"}}});t.depth=t.core.view().undoDepth;});
 expect(await page.evaluate(()=>window.t.core.supportsInlineMath())).toBe(true);
 await page.locator('[data-rich-control="inline-math"] summary').click();
 await page.locator('[data-rich-field="inline-math-source"]').fill("\\pi r^2");
 await expect(page.locator('[data-rich-preview="inline-math"] .katex mi')).toHaveText("\\pi r^2");
 await page.locator('[data-rich-action="inline-math"]').click();
 expect(await page.evaluate(()=>window.t.runs(window.t.core))).toEqual([["Area ",[]],["\\pi r^2",["\\pi r^2"]],[" now",[]]]);
 expect(await page.evaluate(()=>window.t.core.view().undoDepth-window.t.depth)).toBe(1);
 const unit=page.locator(".breditor-inline-math");
 await expect(unit).toHaveAttribute("data-inline-math-state","ready");
 await expect(unit).toHaveAttribute("contenteditable","false");
 expect(await unit.evaluate(element=>element.querySelector(".breditor-inline-math-island").shadowRoot.querySelector("mi").textContent)).toBe("\\pi r^2");
 // A caret snaps to the formula's edge; double-clicking the formula selects it whole and opens the control with its
 // source, and applying again replaces it whole in one more step.
 await page.evaluate(()=>window.t.editor.execute({kind:"setSelection",selection:window.t.caret("p",7)}));
 expect(await page.evaluate(()=>window.t.core.view().selection.focus.offset)).not.toBe("7");
 await page.keyboard.press("Escape");
 await unit.dblclick();
 await expect(page.locator('details[data-rich-control="inline-math"]')).toHaveAttribute("open","");
 await expect.poll(()=>page.evaluate(()=>{const s=window.t.core.view().selection;return [s.anchor.offset,s.focus.offset].sort().join("-");})).toBe("12-5");
 await expect(page.locator('[data-rich-field="inline-math-source"]')).toHaveValue("\\pi r^2");
 await page.locator('[data-rich-field="inline-math-source"]').fill("e^x");
 await page.locator('[data-rich-action="inline-math"]').click();
 expect(await page.evaluate(()=>window.t.runs(window.t.core))).toEqual([["Area ",[]],["e^x",["e^x"]],[" now",[]]]);
 expect(await page.evaluate(()=>window.t.core.view().undoDepth-window.t.depth)).toBe(2);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("a rendered formula is one unit for the caret, and typing beside it never inherits it",async({page})=>{
 await page.evaluate(()=>{const t=window.t;t.core=t.open([t.paragraph("p",[["a "],["x^2","x^2"],[" b"]])]);t.editor=t.mount(t.core);
  t.editor.execute({kind:"setSelection",selection:t.caret("p",2)});t.editor.focus();});
 await expect(page.locator(".breditor-inline-math")).toHaveAttribute("data-inline-math-state","ready");
 // The rendering is outside the text flow: the paragraph's text is still exactly the source.
 expect(await page.locator('[data-rich-block="p"]').evaluate(element=>element.textContent)).toBe("a x^2 b");
 await page.keyboard.press("ArrowRight");
 const offset=()=>page.evaluate(()=>window.t.core.view().selection.focus.offset);
 await expect.poll(offset).toBe("5");
 await page.keyboard.type("!");
 expect(await page.evaluate(()=>window.t.runs(window.t.core))).toEqual([["a ",[]],["x^2",["x^2"]],["! b",[]]]);
 await page.keyboard.press("ArrowLeft");await page.keyboard.press("ArrowLeft");
 await expect.poll(offset).toBe("2");
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("a formula the renderer refuses keeps its source visible",async({page})=>{
 await page.evaluate(()=>{const t=window.t;t.core=t.open([t.paragraph("p",[["See "],["\\bad{x}","\\bad{x}"]])]);t.editor=t.mount(t.core);});
 const unit=page.locator(".breditor-inline-math");
 await expect(unit).toHaveAttribute("data-inline-math-state","error");
 await expect(unit).toBeVisible();
 await expect(unit).toHaveText("\\bad{x}");
 await expect(unit.locator(".breditor-inline-math-island")).toHaveCount(0);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});
