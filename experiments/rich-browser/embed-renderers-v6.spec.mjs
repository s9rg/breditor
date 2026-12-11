import {test,expect} from "@playwright/test";
// Rich V6 slice 12b over the actual Rust/Wasm owner (docs/RICH_LANGUAGE_V6.md): the host math and Mermaid adapters
// render embeds in the live editor under the documented image policy (`img-src 'self' blob:`), a diagram's SVG never
// runs script, a failed render or image keeps the source, the controls preview through the same host renderers, and
// double-click or Enter on an embed opens its control without editing the document.
//
// The engines are in-page stand-ins with the KaTeX `renderToString` and Mermaid 10+ `initialize`/`render` shapes: the
// adapters' contract is the options they pass and what they do with the output, which the stand-ins record.
test.beforeEach(async({page})=>{
 // Only the image directive of the documented strict policy, so the page's own scripts and styles are untouched.
 await page.route(/\/$/,async route=>{const response=await route.fetch();await route.fulfill({response,headers:{...response.headers(),"content-security-policy":"img-src 'self' blob:"}});});
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const api=await import("/rich.js");
  const bootstrap=JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:11,schema:{name:"example/embed-renderers",version:6},extensions:[]});
  const paragraph=(id,text)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:[{kind:"text",text,formats:[]}]});
  const embed=(id,kind,source)=>({kind:"element",type:"breditor/embed",entityId:null,properties:{"breditor/block-id":id,"breditor/embed-kind":kind,"breditor/source":source,"breditor/title":id},children:[]});
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,bootstrap),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,2);
  const open=children=>{const binding=profile.descriptor();return profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children}}));};
  window.fired=0;
  const katexCalls=[],mermaidConfigs=[];
  const escape=text=>text.replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"})[c]);
  const katex={renderToString(source,options){katexCalls.push(options);if(options.trust!==false||source.includes("\\bad"))throw Error("KaTeX parse error");return `<span class="katex"><math><mi>${escape(source)}</mi></math></span>`;}};
  const mermaid={initialize(config){mermaidConfigs.push(config);},async render(_id,source){
   if(source.startsWith("broken"))return {svg:"<svg xmlns='http://www.w3.org/2000/svg'><unclosed"};
   if(source.startsWith("bad"))throw Error("Mermaid syntax error");
   // Script and an event handler inside the SVG: an image context must never run either.
   return {svg:`<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40" onload="parent.fired++"><script>parent.fired++</script><rect width="120" height="40" fill="teal"/><text x="4" y="24">${escape(source)}</text></svg>`};}};
  const embeds={math:api.createKatexMathRenderer(katex),mermaid:api.createMermaidDiagramRenderer(mermaid)};
  const errors=[];
  const mount=core=>{const host=document.createElement("main");document.body.prepend(host);return api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV6(core,presentation,{embeds}),embeds,onError:error=>errors.push(String(error))});};
  window.t={api,open,mount,paragraph,embed,errors,katexCalls,mermaidConfigs,children:core=>JSON.parse(core.documentJson()).root.children};
 });
});

test("the adapters render math and diagrams under img-src 'self' blob:, and SVG script never runs",async({page})=>{
 await page.evaluate(()=>{const t=window.t;t.core=t.open([t.paragraph("lead","Lead"),t.embed("eq","math","E=mc^2"),t.embed("flow","mermaid","graph TD; A-->B"),t.paragraph("tail","Tail")]);t.editor=t.mount(t.core);});
 const math=page.locator('[data-rich-block="eq"]'),diagram=page.locator('[data-rich-block="flow"]');
 await expect(math).toHaveAttribute("data-embed-state","ready");
 await expect(math.locator(".katex math mi")).toHaveText("E=mc^2");
 await expect(diagram).toHaveAttribute("data-embed-state","ready");
 const image=diagram.locator("img.breditor-embed-diagram");
 await expect(image).toHaveAttribute("src",/^blob:/);
 // The browser decoded the blob: SVG under the policy, and the image is named by its embed once loaded.
 await expect.poll(()=>image.evaluate(element=>element.complete&&element.naturalWidth)).toBe(120);
 await expect(image).toHaveAttribute("alt","Diagram: flow");
 expect(await diagram.evaluate(element=>element.querySelectorAll("svg,script").length)).toBe(0);
 // The policy is really enforced: a data: image is refused on this page.
 const dataRefused=await page.evaluate(()=>new Promise(resolve=>{const probe=new Image();probe.onload=()=>resolve(false);probe.onerror=()=>resolve(true);probe.src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1' height='1'/%3E";}));
 expect(dataRefused).toBe(true);
 const recorded=await page.evaluate(()=>({fired:window.fired,katex:window.t.katexCalls[0],mermaid:window.t.mermaidConfigs}));
 expect(recorded.fired).toBe(0);
 expect(recorded.katex).toMatchObject({trust:false,throwOnError:true,maxSize:20,maxExpand:500});
 expect(recorded.mermaid).toEqual([expect.objectContaining({securityLevel:"strict",startOnLoad:false,htmlLabels:false})]);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("a failed formula, diagram or diagram image keeps the source visible",async({page})=>{
 await page.evaluate(()=>{const t=window.t;t.core=t.open([t.embed("eq","math","\\bad{x}"),t.embed("flow","mermaid","bad graph"),t.embed("img","mermaid","broken graph"),t.paragraph("tail","Tail")]);t.editor=t.mount(t.core);});
 await expect(page.locator('[data-rich-block="eq"] code.language-latex')).toBeVisible();
 await expect(page.locator('[data-rich-block="eq"] code.language-latex')).toHaveText("\\bad{x}");
 await expect(page.locator('[data-rich-block="flow"] code.language-mermaid')).toBeVisible();
 // An SVG the browser cannot decode fails as an image after the render settled: the source comes back.
 const broken=page.locator('[data-rich-block="img"]');
 await expect(broken).toHaveAttribute("data-embed-state","error");
 await expect(broken.locator("code.language-mermaid")).toBeVisible();
 await expect(broken.locator("img")).toHaveCount(0);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("the Equation and Diagram controls preview through the host renderers before inserting",async({page})=>{
 await page.evaluate(()=>{const t=window.t;t.core=t.open([t.paragraph("lead","Lead"),t.paragraph("tail","Tail")]);t.editor=t.mount(t.core);
  t.editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block:"lead",offset:"4",affinity:"after"},focus:{block:"lead",offset:"4",affinity:"after"}}});t.depth=t.core.view().undoDepth;});
 await page.locator('[data-rich-control="math"] summary').click();
 await page.locator('[data-rich-field="math-source"]').fill("a^2+b^2");
 const preview=page.locator('[data-rich-preview="math"]');
 await expect(preview).toHaveAttribute("aria-live","polite");
 await expect(preview.locator(".katex mi")).toHaveText("a^2+b^2");
 // Previewing never touches the document.
 expect(await page.evaluate(()=>[window.t.children(window.t.core).length,window.t.core.view().undoDepth===window.t.depth])).toEqual([2,true]);
 await page.locator('[data-rich-action="math"]').click();
 expect(await page.evaluate(()=>window.t.children(window.t.core).map(node=>node.properties["breditor/embed-kind"]??node.type))).toEqual(["breditor/paragraph","math","breditor/paragraph"]);
 await page.locator('[data-rich-control="diagram"] summary').click();
 await page.locator('[data-rich-field="diagram-source"]').fill("graph LR; X-->Y");
 const diagram=page.locator('[data-rich-preview="diagram"] img');
 await expect(diagram).toHaveAttribute("src",/^blob:/);
 await expect.poll(()=>diagram.evaluate(element=>element.complete&&element.naturalWidth)).toBe(120);
 expect(await page.evaluate(()=>window.fired)).toBe(0);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("double-click or Enter on an embed opens its control without editing the document",async({page})=>{
 await page.evaluate(()=>{const t=window.t;t.core=t.open([t.paragraph("lead","Lead"),t.embed("eq","math","x^2"),t.embed("flow","mermaid","graph TD; A-->B"),t.paragraph("tail","Tail")]);t.editor=t.mount(t.core);});
 const before=await page.evaluate(()=>window.t.core.documentJson());
 const mathPanel=page.locator('details[data-rich-control="math"]'),diagramPanel=page.locator('details[data-rich-control="diagram"]');
 await page.locator('[data-rich-block="eq"]').dblclick();
 await expect(mathPanel).toHaveAttribute("open","");
 await expect(page.locator('[data-rich-field="math-source"]')).toBeFocused();
 await page.keyboard.press("Escape");
 await expect(mathPanel).not.toHaveAttribute("open","");
 // Enter on the node-selected diagram opens Diagram (not Equation), with its source read back.
 await page.evaluate(()=>{const t=window.t;t.editor.execute({kind:"setSelection",selection:{kind:"node",block:"flow"}});t.editor.focus();});
 await page.keyboard.press("Enter");
 await expect(diagramPanel).toHaveAttribute("open","");
 await expect(mathPanel).not.toHaveAttribute("open","");
 await expect(page.locator('[data-rich-field="diagram-source"]')).toHaveValue("graph TD; A-->B");
 expect(await page.evaluate(()=>window.t.core.documentJson())).toBe(before);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});
