import {test,expect} from "@playwright/test";
// Rich V6 slice 12b adapters over the real engines (docs/RICH_LANGUAGE_V6.md): KaTeX 0.19.1 and Mermaid 12.3.0, pinned
// root devDependencies that no shipped package imports, served by this test host only. The page runs under the same
// documented image policy as embed-renderers-v6.spec.mjs (`img-src 'self' blob:`). It checks that the locked-down
// options hold in the real engines: KaTeX with `trust: false` draws `\href`/`\url`/`\includegraphics` as
// inert error-coloured command names and keeps
// macros per formula, and Mermaid's strict SVG is shown only as a decodable `blob:` image whose links never run.
test.beforeEach(async({page})=>{
 await page.route(/\/$/,async route=>{const response=await route.fetch();await route.fulfill({response,headers:{...response.headers(),"content-security-policy":"img-src 'self' blob:"}});});
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const api=await import("/rich.js"),katex=(await import("/vendor/katex/katex.mjs")).default,mermaid=(await import("/vendor/mermaid/mermaid.esm.min.mjs")).default;
  const bootstrap=JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:11,schema:{name:"example/embed-renderers-real",version:6},extensions:[]});
  const paragraph=(id,text)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:[{kind:"text",text,formats:[]}]});
  const embed=(id,kind,source)=>({kind:"element",type:"breditor/embed",entityId:null,properties:{"breditor/block-id":id,"breditor/embed-kind":kind,"breditor/source":source,"breditor/title":id},children:[]});
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,bootstrap),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,2);
  const open=children=>{const binding=profile.descriptor();return profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children}}));};
  window.fired=0;window.navigated=[];
  const embeds={math:api.createKatexMathRenderer(katex,{macros:{"\\RR":"\\mathbb{R}"}}),mermaid:api.createMermaidDiagramRenderer(mermaid)};
  const errors=[];
  const mount=core=>{const host=document.createElement("main");document.body.prepend(host);return api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV6(core,presentation,{embeds}),embeds,onError:error=>errors.push(String(error))});};
  window.t={open,mount,paragraph,embed,errors,versions:{katex:katex.version}};
 });
});

test("real KaTeX renders MathML with trust off: links, URLs and images are refused and macros stay per formula",async({page})=>{
 expect(await page.evaluate(()=>window.t.versions.katex)).toBe("0.19.1");
 await page.evaluate(()=>{const t=window.t;t.core=t.open([
  t.embed("ok","math","\\frac{a}{b}+\\RR"),
  t.embed("href","math","\\href{javascript:parent.fired++}{x}"),
  t.embed("url","math","\\url{https://example.com}"),
  t.embed("image","math","\\includegraphics{https://example.com/x.png}"),
  t.embed("define","math","\\gdef\\leak{L}\\leak"),
  t.embed("use","math","\\leak"),
  t.paragraph("tail","Tail")]);t.editor=t.mount(t.core);});
 const ok=page.locator('[data-rich-block="ok"]');
 await expect(ok).toHaveAttribute("data-embed-state","ready");
 await expect(ok.locator(".katex math annotation")).toHaveText("\\frac{a}{b}+\\RR");
 await expect(ok.locator(".katex .mord.mathbb")).toHaveCount(1);// the host macro expanded
 // With trust off, real KaTeX draws each untrusted command as its name in the error colour: never a link or an image.
 for(const [id,name] of [["href","\\href"],["url","\\url"],["image","\\includegraphics"]]){
  const block=page.locator(`[data-rich-block="${id}"]`);
  await expect(block).toHaveAttribute("data-embed-state","ready");
  await expect(block.locator('.katex math mstyle[mathcolor="#cc0000"] mtext')).toHaveText(name);
  await expect(block.locator("a,img,image,[href]")).toHaveCount(0);
 }
 // A \gdef in one formula renders there but never reaches the next one.
 await expect(page.locator('[data-rich-block="define"]')).toHaveAttribute("data-embed-state","ready");
 await expect(page.locator('[data-rich-block="use"] code.language-latex')).toBeVisible();
 expect(await page.evaluate(()=>[window.fired,window.t.errors])).toEqual([0,[]]);
});

test("real Mermaid draws a strict diagram as a decodable blob: image; its links never run; bad syntax keeps the source",async({page})=>{
 await page.evaluate(()=>{const t=window.t;t.core=t.open([
  t.embed("flow","mermaid","graph TD\n A[Start]-->B[End]\n click A href \"javascript:parent.fired++\"\n click B call parent.fired()"),
  t.embed("bad","mermaid","graph TD\n A-->"),
  t.paragraph("tail","Tail")]);t.editor=t.mount(t.core);});
 const diagram=page.locator('[data-rich-block="flow"]');
 await expect(diagram).toHaveAttribute("data-embed-state","ready",{timeout:15_000});
 const image=diagram.locator("img.breditor-embed-diagram");
 await expect(image).toHaveAttribute("src",/^blob:/);
 await expect.poll(()=>image.evaluate(element=>element.complete&&element.naturalWidth>0)).toBe(true);
 await expect(image).toHaveAttribute("alt","Diagram: flow");
 expect(await diagram.evaluate(element=>element.querySelectorAll("svg,script,a").length)).toBe(0);
 await image.click();
 // Mermaid throws on the syntax error, so the adapter declines and the source stays visible (no diagram, no image).
 await expect(page.locator('[data-rich-block="bad"] code.language-mermaid')).toBeVisible({timeout:15_000});
 await expect(page.locator('[data-rich-block="bad"]')).not.toHaveAttribute("data-embed-state","ready");
 await expect(page.locator('[data-rich-block="bad"] img')).toHaveCount(0);
 expect(await page.evaluate(()=>[window.fired,location.protocol,window.t.errors])).toEqual([0,"http:",[]]);
});

test("real KaTeX without the mhchem extension renders Breditor's chemistry notation",async({page})=>{
 await page.evaluate(()=>{const t=window.t;t.core=t.open([t.embed("water","math","\\ce{H2O}"),t.embed("reaction","math","\\ce{2H2 + O2 -> 2H2O}"),t.embed("bad","math","\\ce{h2o}"),t.paragraph("tail","Tail")]);t.editor=t.mount(t.core);});
 const water=page.locator('[data-rich-block="water"]');
 await expect(water).toHaveAttribute("data-embed-state","ready");
 await expect(water.locator(".katex math msub")).toHaveCount(1);
 await expect(water.locator(".katex math msub mn")).toHaveText("2");
 await expect(page.locator('[data-rich-block="reaction"]')).toHaveAttribute("data-embed-state","ready");
 await expect(page.locator('[data-rich-block="reaction"] .katex math mo').filter({hasText:"→"})).toHaveCount(1);
 // Outside the subset the source stays visible (the stored text is never rewritten).
 await expect(page.locator('[data-rich-block="bad"] code.language-latex')).toHaveText("\\ce{h2o}");
 expect(await page.evaluate(()=>JSON.parse(window.t.core.documentJson()).root.children[0].properties["breditor/source"])).toBe("\\ce{H2O}");
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});
