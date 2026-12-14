import {test,expect} from "@playwright/test";
// Rich V6 embeds and inline math over the actual Rust/Wasm owner (docs/RICH_LANGUAGE_V6.md slice 12a): the Media
// embed control inserts one atomic block in one Undo step, the default presentation is inert (a link, never a
// frame), an opted-in provider renders one sandboxed frame that survives unrelated edits, the HTML snippet control
// stores only the sanitized subset, inline math shows its source as one unit, and V5 refuses both.
test.beforeEach(async({page})=>{
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const api=await import("/rich.js");
  const bootstrap=(formatVersion,version)=>JSON.stringify({format:"breditor/profile-bootstrap",formatVersion,schema:{name:"example/embeds",version},extensions:[]});
  const math=source=>({type:"breditor/inline-math",properties:{"breditor/math-source":source}});
  const runs=(...items)=>items.map(([text,formats=[]])=>({kind:"text",text,formats}));
  const paragraph=(id,children)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children});
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const root=(children)=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children});
  const plain=[paragraph("lead",runs(["Lead"])),paragraph("tail",runs(["Tail"]))];
  const open=(profile,children=plain)=>{const binding=profile.descriptor();return profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:canonical(root(children))}));};
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,bootstrap(11,6)),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,2);
  const errors=[],editors=[];
  const mount=(core,options={})=>{const host=document.createElement("main");document.body.prepend(host);const editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV6(core,presentation),onError:error=>errors.push(String(error)),...options});editors.push(editor);return editor;};
  const select=(block,offset=0)=>({kind:"setSelection",selection:{kind:"text",anchor:{block,offset:String(offset),affinity:"after"},focus:{block,offset:String(offset),affinity:"after"}}});
  const children=core=>JSON.parse(core.documentJson()).root.children;
  window.t={api,bootstrap,open,profile,presentation,mount,select,children,errors,math,runs,paragraph};
 });
});

test("V6 reports embeds and V5 refuses the block and inline math",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.t,v5=t.api.compileStandardRichProfileV5(window.rich.wasm,t.bootstrap(10,5));
  try{const core=t.open(t.profile),old=t.open(v5);let refused=false,mathRefused=false;
   try{old.execute({kind:"insertEmbed",data:{position:{parent:{kind:"document"},before:null},block:"e",fields:{"embed-kind":"math",source:"x"}}});}catch{refused=true;}
   try{t.open(v5,[t.paragraph("m",t.runs(["x",[t.math("x")]]))]).dispose();}catch{mathRefused=true;}
   const out={v6:[core.supportsEmbeds(),t.profile.descriptor().embedVersion],v5:[old.supportsEmbeds(),v5.descriptor().embedVersion??null],refused,mathRefused};core.dispose();old.dispose();return out;}finally{v5.dispose();}});
 expect(result).toEqual({v6:[true,1],v5:[false,null],refused:true,mathRefused:true});
});

test("the Media embed control inserts one inert embed in one Undo step and edits it in place",async({page})=>{
 const depth=await page.evaluate(()=>{const t=window.t;t.core=t.open(t.profile);t.editor=t.mount(t.core);t.editor.execute(t.select("lead",2));return t.core.view().undoDepth;});
 await page.locator('[data-rich-control="media-embed"] summary').click();
 await page.locator('[data-rich-field="media-embed-url"]').fill("https://youtu.be/dQw4w9WgXcQ?t=42");
 await page.locator('[data-rich-field="media-embed-title"]').fill("Talk");
 await page.locator('[data-rich-action="media-embed"]').click();
 const stored=await page.evaluate(()=>{const t=window.t;return {children:t.children(t.core).map(n=>n.type),embed:t.children(t.core)[1].properties,depth:t.core.view().undoDepth};});
 expect(stored.children).toEqual(["breditor/paragraph","breditor/embed","breditor/paragraph"]);
 expect(stored.embed).toMatchObject({"breditor/embed-kind":"video","breditor/provider":"youtube","breditor/provider-id":"dQw4w9WgXcQ","breditor/start":42,"breditor/title":"Talk"});
 expect(stored.depth).toBe(depth+1);
 // Inert by default: an atomic, non-editable figure with a plain link and no frame.
 const embed=page.locator(".breditor-embed");
 await expect(embed).toHaveAttribute("contenteditable","false");
 await expect(embed.locator("iframe")).toHaveCount(0);
 await expect(embed.locator("a")).toHaveAttribute("href","https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s");
 // Edit the selected embed: same block, new title, one more Undo step.
 const id=stored.embed["breditor/block-id"];
 await page.evaluate(id=>{const t=window.t;t.editor.execute({kind:"setSelection",selection:{kind:"node",block:id}});},id);
 await page.locator('[data-rich-control="media-embed"] summary').click();
 // The control reads the selected embed back into its form.
 await expect(page.locator('[data-rich-field="media-embed-url"]')).toHaveValue("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s");
 await page.locator('[data-rich-field="media-embed-title"]').fill("Keynote");
 await page.locator('[data-rich-action="media-embed"]').click();
 const edited=await page.evaluate(()=>{const t=window.t;return {ids:t.children(t.core).map(n=>n.properties["breditor/block-id"]),title:t.children(t.core)[1].properties["breditor/title"],depth:t.core.view().undoDepth};});
 expect(edited).toEqual({ids:["lead",id,"tail"],title:"Keynote",depth:depth+2});
 await page.evaluate(()=>{const t=window.t;t.editor.execute({kind:"undo"});t.editor.execute({kind:"undo"});});
 expect(await page.evaluate(()=>window.t.children(window.t.core).map(n=>n.properties["breditor/block-id"]))).toEqual(["lead","tail"]);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("an opted-in provider renders one sandboxed frame that unrelated edits never reload",async({page})=>{
 await page.route(/youtube-nocookie\.com|youtube\.com/,route=>route.fulfill({status:200,contentType:"text/html",body:"<p>player</p>"}));
 await page.evaluate(()=>{const t=window.t;
  t.core=t.open(t.profile);t.core.execute({kind:"insertEmbed",data:{position:{parent:{kind:"document"},before:"tail"},block:"video",fields:{"embed-kind":"video",provider:"youtube","provider-media":"video","provider-id":"dQw4w9WgXcQ",privacy:true}}});
  t.editor=t.mount(t.core,{embeds:{providers:["youtube"]}});});
 const frame=page.locator(".breditor-embed iframe");
 await expect(frame).toHaveCount(1);
 await expect(frame).toHaveAttribute("src","https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");
 await expect(frame).toHaveAttribute("sandbox","allow-scripts allow-same-origin allow-presentation allow-popups");
 await expect(frame).toHaveAttribute("referrerpolicy","strict-origin-when-cross-origin");
 await page.evaluate(()=>{window.t.frame=document.querySelector(".breditor-embed iframe");});
 await page.evaluate(()=>{const t=window.t;t.editor.execute(t.select("lead",4));t.editor.focus();});
 await page.keyboard.type(" more");
 await expect(page.locator('[data-rich-text="lead"]')).toHaveText("Lead more");
 expect(await page.evaluate(()=>document.querySelector(".breditor-embed iframe")===window.t.frame)).toBe(true);
 // A frame host never admits plain http or the page's own origin.
 const refused=await page.evaluate(()=>{const t=window.t;const out=[];
  for(const embeds of [{iframeOrigins:["http://example.com"]},{iframeOrigins:["https://example.com/path"]},{providers:["other"]}]){try{t.api.requireRichEmbedHost(embeds);out.push(false);}catch{out.push(true);}}
  return out;});
 expect(refused).toEqual([true,true,true]);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("read-only users can tab to the default provider link and open it with Enter",async({page,context})=>{
 const url="https://www.youtube.com/watch?v=dQw4w9WgXcQ";
 await context.route(url,route=>route.fulfill({contentType:"text/html",body:"<title>Provider destination</title>"}));
 const original=await page.evaluate(()=>{const t=window.t;
  t.core=t.open(t.profile);
  t.core.execute({kind:"insertEmbed",data:{position:{parent:{kind:"document"},before:"tail"},block:"video",fields:{"embed-kind":"video",provider:"youtube","provider-media":"video","provider-id":"dQw4w9WgXcQ",title:"Talk"}}});
  t.editor=t.mount(t.core);
  return t.core.documentJson();
 });
 const embed=page.locator('[data-rich-embed="video"]'),link=embed.getByRole("link",{name:"Talk"});
 const media=page.locator('[data-rich-control="media-embed"]');
 await expect(link).toHaveAttribute("tabindex","-1");
 await expect(embed.locator("iframe")).toHaveCount(0);
 await link.click();
 await expect(embed).toHaveAttribute("data-node-selected","");
 expect(context.pages()).toHaveLength(1);
 await page.keyboard.press("Enter");
 await expect(media.locator('input[data-rich-field="media-embed-url"]')).toBeVisible();
 await page.keyboard.press("Escape");
 await page.evaluate(()=>{const t=window.t;t.editor.setReadOnly(true);t.editor.surface.focus();});
 await expect(embed).toHaveAttribute("data-node-selected","");
 await page.keyboard.press("Tab");
 await expect(link).toBeFocused();
 const [destination]=await Promise.all([page.waitForEvent("popup"),page.keyboard.press("Enter")]);
 await expect(destination).toHaveURL(url);
 await destination.close();
 await page.evaluate(()=>window.t.editor.setReadOnly(false));
 await expect(link).toHaveAttribute("tabindex","-1");
 expect(await page.evaluate(()=>window.t.core.documentJson())).toBe(original);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("the HTML snippet control stores only the sanitized subset and renders it inert",async({page})=>{
 await page.evaluate(()=>{const t=window.t;t.core=t.open(t.profile);t.editor=t.mount(t.core,{embeds:{html:true}});t.editor.execute(t.select("lead",4));window.fired=0;});
 await page.locator('[data-rich-control="html-embed"] summary').click();
 await page.locator('[data-rich-field="html-embed-source"]').fill(`<p onclick="window.fired++">Hi <b>there</b><img src=x onerror="window.fired++"><script>window.fired++</script><a href="javascript:window.fired++">x</a></p>`);
 await page.locator('[data-rich-action="html-embed"]').click();
 const source=await page.evaluate(()=>window.t.children(window.t.core)[1].properties["breditor/source"]);
 expect(source).toBe("<p>Hi <b>there</b><a>x</a></p>");
 const embed=page.locator(".breditor-embed");
 await expect(embed.locator("b")).toHaveText("there");
 expect(await embed.evaluate(element=>({scripts:element.querySelectorAll("script,img,iframe,[onclick],[onerror],[href^='javascript']").length}))).toEqual({scripts:0});
 await embed.locator("a").click({force:true});
 expect(await page.evaluate(()=>window.fired)).toBe(0);
 // A forged stored source is refused by the native owner.
 const forged=await page.evaluate(()=>{try{window.t.core.execute({kind:"insertEmbed",data:{position:{parent:{kind:"document"},before:null},block:"bad",fields:{"embed-kind":"html",source:"<script>x</script>"}}});return false;}catch{return true;}});
 expect(forged).toBe(true);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("the embed layout extension stores inert buttons and allow-listed styles, clipped to the embed",async({page})=>{
 await page.evaluate(()=>{const t=window.t;t.core=t.open(t.profile);t.editor=t.mount(t.core,{embeds:{html:true}});t.editor.execute(t.select("lead",4));window.fired=0;window.submitted=0;document.addEventListener("submit",()=>window.submitted++,true);});
 await page.locator('[data-rich-control="html-embed"] summary').click();
 await page.locator('[data-rich-field="html-embed-source"]').fill(`<div style="Display:Flex; gap: 8px; position:fixed; top:0; z-index:99; background-color:url(https://evil.example/x); margin-top:-500px"><button type="button" onclick="window.fired++" formaction="https://evil.example/">Go</button><button type="submit">Send</button></div>`);
 await page.locator('[data-rich-action="html-embed"]').click();
 const source=await page.evaluate(()=>window.t.children(window.t.core)[1].properties["breditor/source"]);
 expect(source).toBe('<div style="display:flex;gap:8px;top:0;margin-top:-500px"><button type="button">Go</button>Send</div>');
 const embed=page.locator(".breditor-embed");
 const rendered=await embed.evaluate(element=>{const body=element.querySelector(".breditor-embed-html"),div=body.querySelector("div"),button=body.querySelector("button");
  const box=body.getBoundingClientRect(),style=getComputedStyle(div);
  return {display:style.display,position:style.position,contain:getComputedStyle(body).contain,tab:button.tabIndex,type:button.type,handlers:body.querySelectorAll("[onclick],[formaction]").length,inside:element.contains(document.elementFromPoint(box.left+2,box.top+2))||box.height===0};});
 expect(rendered).toMatchObject({display:"flex",position:"static",tab:-1,type:"button",handlers:0});
 expect(rendered.contain).toContain("paint");
 await embed.locator("button").click({force:true});
 expect(await page.evaluate(()=>({fired:window.fired,submitted:window.submitted}))).toEqual({fired:0,submitted:0});
 // The native owner refuses a forged stored style or button outside the extension.
 const forged=await page.evaluate(()=>["<div style=\"position:fixed\">x</div>","<button type=\"submit\">x</button>","<div style=\"color:url(x)\">x</div>"].map(source=>{try{window.t.core.execute({kind:"insertEmbed",data:{position:{parent:{kind:"document"},before:null},block:`bad${source.length}`,fields:{"embed-kind":"html",source}}});return false;}catch{return true;}}));
 expect(forged).toEqual([true,true,true]);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("the Placement control aligns an embed and applies only a host-declared style, in one Undo step each",async({page})=>{
 const depth=await page.evaluate(()=>{const t=window.t;
  const style=document.createElement("style");style.textContent=".breditor-embed[data-breditor-embed-style=callout]{outline:3px solid rgb(255,0,0)}";document.head.append(style);
  const host={styles:[{token:"callout",label:"Callout"}]};
  t.core=t.open(t.profile,[t.paragraph("lead",t.runs(["Lead"])),{kind:"element",type:"breditor/embed",entityId:null,properties:{"breditor/block-id":"m","breditor/embed-kind":"math","breditor/source":"x","breditor/style":"brand-x"},children:[]},t.paragraph("tail",t.runs(["Tail"]))]);
  t.editor=t.mount(t.core,{embeds:host,toolbar:t.api.createRichToolbarV6(t.core,t.presentation,{embeds:host})});
  return t.core.view().undoDepth;});
 const embed=page.locator(".breditor-embed");
 // Another host's token is stored but never styles the view.
 await expect(embed).toHaveAttribute("data-embed-style-state","unavailable");
 expect(await embed.getAttribute("data-breditor-embed-style")).toBeNull();
 await page.evaluate(()=>window.t.editor.execute({kind:"setSelection",selection:{kind:"node",block:"m"}}));
 await page.locator('[data-rich-control="embed-placement"] summary').click();
 await page.locator('[data-rich-field="embed-placement-align"]').selectOption("center");
 await page.locator('[data-rich-action="embed-placement"]').click();
 // Changing only the alignment keeps the foreign token.
 expect(await page.evaluate(()=>{const p=window.t.children(window.t.core)[1].properties;return [p["breditor/align"],p["breditor/style"],window.t.core.view().undoDepth];})).toEqual(["center","brand-x",depth+1]);
 const box=await embed.evaluate(element=>{const s=getComputedStyle(element);return {left:parseFloat(s.marginLeft),right:parseFloat(s.marginRight),parent:element.parentElement.clientWidth,width:element.getBoundingClientRect().width};});
 expect(box.width).toBeLessThan(box.parent);
 expect(Math.abs(box.left-box.right)).toBeLessThan(2);
 await page.evaluate(()=>window.t.editor.execute({kind:"setSelection",selection:{kind:"node",block:"m"}}));
 await page.locator('[data-rich-control="embed-placement"] summary').click();
 await page.locator('[data-rich-field="embed-placement-style"]').selectOption("callout");
 await page.locator('[data-rich-action="embed-placement"]').click();
 await expect(embed).toHaveAttribute("data-breditor-embed-style","callout");
 // The host's stylesheet styles the declared token (checked off the selection, whose outline is the editor's).
 await page.evaluate(()=>window.t.editor.execute(window.t.select("lead",1)));
 await expect.poll(()=>embed.evaluate(element=>getComputedStyle(element).outlineColor)).toBe("rgb(255, 0, 0)");
 expect(await page.evaluate(()=>window.t.core.view().undoDepth)).toBe(depth+2);
 // The native owner refuses an unknown alignment or an unlawful token.
 const refused=await page.evaluate(()=>[{align:"left"},{style:"url(x)"}].map(extra=>{try{window.t.core.execute({kind:"setEmbed",data:{block:"m",fields:{"embed-kind":"math",source:"x",...extra}}});return false;}catch{return true;}}));
 expect(refused).toEqual([true,true]);
 await page.evaluate(()=>{const t=window.t;t.editor.execute({kind:"undo"});t.editor.execute({kind:"undo"});});
 expect(await page.evaluate(()=>{const p=window.t.children(window.t.core)[1].properties;return [p["breditor/align"],p["breditor/style"]];})).toEqual([undefined,"brand-x"]);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("handwritten and chemistry equations: review before insert, cancel keeps the document, numbering follows order",async({page})=>{
 const before=await page.evaluate(()=>{const t=window.t;
  const host={handwriting:t.api.createHandwritingTestStub({1:["\\frac{1}{2}","1/2"]}),equationNumbers:true,math:(source,target)=>{target.textContent=`[${source}]`;return true;}};
  t.core=t.open(t.profile);t.editor=t.mount(t.core,{embeds:host,toolbar:t.api.createRichToolbarV6(t.core,t.presentation,{embeds:host})});
  t.editor.execute(t.select("lead",4));return {depth:t.core.view().undoDepth,doc:t.core.documentJson(),selection:JSON.stringify(t.core.view().selection)};});
 await page.locator('[data-rich-control="math"] summary').click();
 const area=page.locator("[data-ink-area]");await expect(area).toBeVisible();
 const draw=async()=>{const ink=page.locator("[data-ink-area]");await ink.scrollIntoViewIfNeeded();const box=await ink.boundingBox();
  await page.mouse.move(box.x+20,box.y+20);await page.mouse.down();await page.mouse.move(box.x+60,box.y+40,{steps:5});await page.mouse.up();};
 await draw();
 // Cancelling keeps the document, its revision and the selection.
 await expect(area).toBeFocused();
 await page.keyboard.press("Escape");
 await expect(page.locator("[data-ink-capture]")).toHaveCount(0);
 expect(await page.evaluate(()=>{const t=window.t;return {depth:t.core.view().undoDepth,doc:t.core.documentJson(),selection:JSON.stringify(t.core.view().selection)};})).toEqual(before);
 await page.locator('[data-rich-control="math"] summary').click();
 await draw();
 await page.locator('[data-ink-action="recognize"]').click();
 await expect(page.locator("[data-ink-candidate]")).toHaveCount(2);
 await expect(page.locator("[data-ink-candidate]").first()).toHaveText("\\frac{1}{2}");
 await page.locator("[data-ink-candidate]").first().click();
 const source=page.locator('[data-rich-field="math-source"]');
 await expect(source).toHaveValue("\\frac{1}{2}");
 // Correct one recognized symbol, then apply: one embed, one Undo step.
 await source.fill("\\frac{1}{3}");
 await page.locator('[data-rich-action="math"]').click();
 expect(await page.evaluate(()=>{const t=window.t;return [t.children(t.core)[1].properties["breditor/source"],t.core.view().undoDepth];})).toEqual(["\\frac{1}{3}",before.depth+1]);
 // Chemistry: H2O through the notation mode, stored as \ce{H2O} and shown through the host renderer as plain LaTeX.
 await page.evaluate(()=>window.t.editor.execute(window.t.select("tail",4)));
 await page.locator('[data-rich-control="math"] summary').click();
 await page.locator('[data-rich-field="math-source"]').fill("H2O");
 await page.locator('[data-rich-field="math-mode"]').selectOption("chemistry");
 await page.locator('[data-rich-action="math"]').click();
 const embeds=page.locator('.breditor-embed[data-rich-embed="math"]');
 await expect(embeds).toHaveCount(2);
 await expect(embeds.nth(1)).toContainText("[{\\mathrm{H}_{2}\\mathrm{O}}]");
 expect(await page.evaluate(()=>window.t.children(window.t.core).filter(n=>n.type==="breditor/embed").map(n=>n.properties["breditor/source"]))).toEqual(["\\frac{1}{3}","\\ce{H2O}"]);
 // Reopen: the chemistry equation reads back in chemistry mode for editing.
 const id=await page.evaluate(()=>window.t.children(window.t.core).filter(n=>n.type==="breditor/embed")[1].properties["breditor/block-id"]);
 await page.evaluate(id=>window.t.editor.execute({kind:"setSelection",selection:{kind:"node",block:id}}),id);
 await page.locator('[data-rich-control="math"] summary').click();
 await expect(page.locator('[data-rich-field="math-mode"]')).toHaveValue("chemistry");
 await expect(page.locator('[data-rich-field="math-source"]')).toHaveValue("H2O");
 await page.keyboard.press("Escape");
 // Numbering: both equations are numbered by the counter, in document order.
 expect(await embeds.evaluateAll(list=>list.map(e=>[e.hasAttribute("data-equation-numbered"),getComputedStyle(e).counterIncrement]))).toEqual([[true,"breditor-equation 1"],[true,"breditor-equation 1"]]);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("inline math shows its source as one unit and the caret never stops inside it",async({page})=>{
 await page.evaluate(()=>{const t=window.t;t.core=t.open(t.profile,[t.paragraph("m",t.runs(["Area "],["\\pi r^2",[t.math("\\pi r^2")]],[" ok"]))]);t.editor=t.mount(t.core);});
 const math=page.locator(".breditor-inline-math");
 await expect(math).toHaveCount(1);
 await expect(math).toHaveText("\\pi r^2");
 // A caret inside the unit snaps to its edge, and typing there never extends it.
 const placed=await page.evaluate(()=>{const t=window.t;t.editor.execute(t.select("m",8));return t.core.view().selection.focus.offset;});
 expect(["5","12"]).toContain(placed);
 await page.evaluate(()=>window.t.editor.focus());
 await page.keyboard.type("Z");
 const stored=await page.evaluate(()=>JSON.parse(window.t.core.documentJson()).root.children[0].children.map(r=>[r.text,r.formats.map(f=>f.type)]));
 expect(stored.find(([text])=>text.includes("\\pi"))).toEqual(["\\pi r^2",["breditor/inline-math"]]);
 expect(stored.map(([text])=>text).join("")).toMatch(/^Area (Z\\pi r\^2|\\pi r\^2Z) ok$/);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});
