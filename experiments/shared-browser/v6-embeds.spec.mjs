import {test,expect} from "@playwright/test";
// Shared rich V6 embeds over two real Rust/Wasm writers (docs/RICH_LANGUAGE_V6.md slice 12a): the shared Equation
// control publishes one insert_embed that both panes show, a peer's set_embed replaces the fields as one register,
// the HTML snippet control publishes only the sanitized subset, inline math converges as one unit, the shared Inline
// math control (slice 12c) publishes one insert_inline_math both panes render, and Undo is per writer. Handwritten
// equations (owner decision 2026-12-11) go through the same shared Equation form: a host recognizer stub, a reviewed
// candidate one writer applies and the other sees, and Escape publishing nothing.
async function install(page){
 await page.evaluate(async()=>{
  const shared=await import("/shared.js"),{createStandardRichInlinePresentationV1,createHandwritingTestStub}=await import("/rich.js"),tools=window.sharedTools;
  const configuration={format:"breditor/shared-rich-profile",formatVersion:6,schema:{name:"example/shared-v6-embeds",version:1},extensions:[]};
  const profile=shared.compileStandardRichSharedProfileV6(tools.wasm,configuration),descriptor=JSON.parse(profile.descriptor_json());
  const math={type:"breditor/inline-math",properties:{"breditor/math-source":"x^2"}};
  const node=(type,id,runs)=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id},children:runs});
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[node("paragraph","lead",[{kind:"text",text:"Lead ",formats:[]},{kind:"text",text:"x^2",formats:[math]}]),node("paragraph","tail",[{kind:"text",text:"Tail",formats:[]}])]};
  const a=new shared.SharedRichEditor(profile.create(JSON.stringify({format:"breditor/document",formatVersion:2,schema:descriptor.schema,schemaFingerprint:descriptor.schemaFingerprint,root:canonical(root)}),"101"));
  const b=new shared.SharedRichEditor(profile.join_frame("room","202",a.updateFrame())),errors=[];
  const presentation=createStandardRichInlinePresentationV1(profile.inline_catalog_json(),undefined,a.linkPolicyVersion());
  const embeds={html:true,styles:[{token:"callout",label:"Callout"}],handwriting:createHandwritingTestStub({1:["\\sqrt{2}","v2"]}),equationNumbers:true,inlineMath:(source,target)=>{const mi=document.createElement("mi");mi.textContent=source;target.append(mi);return true;}};
  const mount=(core,name)=>shared.mountSharedEditor(document.querySelector(`#${name}`),{core,inlinePresentation:presentation,toolbar:shared.createRichSharedToolbarV6(core,presentation,{embeds}),label:`Writer ${name}`,embeds,onError:error=>errors.push(String(error))});
  const da=mount(a,"a"),db=mount(b,"b");
  const synchronize=async()=>{const x=a.updateFrame(),y=b.updateFrame();await Promise.all([a.receiveFrame(y),b.receiveFrame(x)]);if(a.documentJson()!==b.documentJson())throw Error("replicas differ");};
  const children=core=>JSON.parse(core.documentJson()).root.children;
  window.fired=0;
  window.v6={a,b,da,db,errors,synchronize,children};
 });
}
test.beforeEach(async({page})=>{await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");await install(page);});

test("a read-only peer can open a saved iframe fallback link with the keyboard",async({page,context})=>{
 const url="https://embed.example/widget";
 await context.route(url,route=>route.fulfill({contentType:"text/html",body:"<title>Embed destination</title>"}));
 const original=await page.evaluate(async url=>{const t=window.v6;
  t.a.insertEmbed("widget",null,"tail",{"embed-kind":"iframe",url,title:"Widget"});
  await t.synchronize();
  t.db.select({kind:"node",block:"widget"});
  t.db.setReadOnly(true);
  t.db.surface.focus();
  return t.b.documentJson();
 },url);
 const link=page.locator("#b").getByRole("link",{name:"Widget"});
 await expect(page.locator('#b [data-rich-embed="iframe"] iframe')).toHaveCount(0);
 await expect(page.locator('#a [data-rich-embed="iframe"] a')).toHaveAttribute("tabindex","-1");
 await expect(page.locator('#b [data-rich-embed="iframe"]')).toHaveAttribute("data-node-selected","");
 await page.keyboard.press("Tab");
 await expect(link).toBeFocused();
 const [destination]=await Promise.all([page.waitForEvent("popup"),page.keyboard.press("Enter")]);
 await expect(destination).toHaveURL(url);
 await destination.close();
 await page.evaluate(()=>window.v6.db.setReadOnly(false));
 await expect(link).toHaveAttribute("tabindex","-1");
 expect(await page.evaluate(()=>[window.v6.a.documentJson(),window.v6.b.documentJson()])).toEqual([original,original]);
 expect(await page.evaluate(()=>window.v6.errors)).toEqual([]);
});

test("the shared Equation control publishes one embed both panes show; a peer edit replaces its fields",async({page})=>{
 expect(await page.evaluate(()=>[window.v6.a.supportsEmbeds(),window.v6.b.supportsEmbeds()])).toEqual([true,true]);
 await page.evaluate(()=>{const point={block:"tail",offset:"2",affinity:"after"};window.v6.a.select({kind:"text",anchor:point,focus:point});});
 await page.locator('#a [data-shared-control="math"] summary').click();
 await page.locator('#a [data-shared-field="math-source"]').fill("E = mc^2");
 await page.locator('#a [data-shared-action="math"]').click();
 await page.evaluate(()=>window.v6.synchronize());
 const inserted=await page.evaluate(()=>window.v6.children(window.v6.b).map(n=>[n.type,n.properties["breditor/embed-kind"]??null,n.properties["breditor/source"]??null]));
 expect(inserted).toEqual([["breditor/paragraph",null,null],["breditor/paragraph",null,null],["breditor/embed","math","E = mc^2"]]);
 for(const pane of ["#a","#b"])await expect(page.locator(`${pane} .breditor-embed`)).toContainText("E = mc^2");
 // Writer B replaces the fields (one register): both panes follow.
 await page.evaluate(async()=>{const t=window.v6,id=t.children(t.b)[2].properties["breditor/block-id"];t.b.setEmbed(id,{"embed-kind":"math",source:"a^2+b^2=c^2",title:"Pythagoras"});await t.synchronize();});
 for(const pane of ["#a","#b"])await expect(page.locator(`${pane} .breditor-embed`)).toContainText("a^2+b^2=c^2");
 // Writer A's Undo removes only its insert; the peer's later field edit goes with the block it targeted.
 await page.evaluate(async()=>{const t=window.v6;t.a.undo();await t.synchronize();});
 expect(await page.evaluate(()=>window.v6.children(window.v6.b).map(n=>n.properties["breditor/block-id"]))).toEqual(["lead","tail"]);
 expect(await page.evaluate(()=>window.v6.errors)).toEqual([]);
});

test("the shared HTML snippet control publishes only the sanitized subset; inline math converges as one unit",async({page})=>{
 await page.evaluate(()=>{const point={block:"lead",offset:"0",affinity:"after"};window.v6.b.select({kind:"text",anchor:point,focus:point});});
 await page.locator('#b [data-shared-control="html-embed"] summary').click();
 await page.locator('#b [data-shared-field="html-embed-source"]').fill(`<p onmouseover="window.fired++">Hi <i>you</i><iframe src="https://example.com"></iframe><a href="javascript:window.fired++">x</a></p>`);
 await page.locator('#b [data-shared-action="html-embed"]').click();
 await page.evaluate(()=>window.v6.synchronize());
 const source=await page.evaluate(()=>window.v6.children(window.v6.a).find(n=>n.type==="breditor/embed").properties["breditor/source"]);
 expect(source).toBe("<p>Hi <i>you</i><a>x</a></p>");
 for(const pane of ["#a","#b"]){
  await expect(page.locator(`${pane} .breditor-embed i`)).toHaveText("you");
  expect(await page.locator(`${pane} .breditor-embed`).evaluate(e=>e.querySelectorAll("script,iframe,[onmouseover],[href^='javascript']").length)).toBe(0);
 }
 await page.locator("#a .breditor-embed p").hover();
 expect(await page.evaluate(()=>window.fired)).toBe(0);
 // Inline math shows as one span in both panes; a peer refuses a split unit.
 for(const pane of ["#a","#b"]){await expect(page.locator(`${pane} .breditor-inline-math .breditor-inline-math-source`)).toHaveText("x^2");await expect(page.locator(`${pane} .breditor-inline-math`)).toHaveAttribute("data-inline-math-state","ready");}
 const refused=await page.evaluate(()=>{const t=window.v6,point={block:"lead",offset:"6",affinity:"after"};
  try{t.a.dispatch({commands:[{kind:"replace_text_range",data:{anchor:point,focus:point,runs:[{text:"Q",formats:[{type:"breditor/inline-math",properties:{"breditor/math-source":"x^2"}}]}]}}]});return false;}catch{return true;}});
 expect(refused).toBe(true);
 expect(await page.evaluate(()=>window.v6.errors)).toEqual([]);
});

test("the shared Inline math control publishes one formula both panes render; a peer replaces it whole",async({page})=>{
 expect(await page.evaluate(()=>[window.v6.a.supportsInlineMath(),window.v6.b.supportsInlineMath()])).toEqual([true,true]);
 const runs=core=>page.evaluate(name=>JSON.parse(window.v6[name].documentJson()).root.children[1].children.map(r=>[r.text,r.formats.map(f=>f.properties["breditor/math-source"]??f.type)]),core);
 await page.evaluate(()=>window.v6.a.select({kind:"text",anchor:{block:"tail",offset:"1",affinity:"after"},focus:{block:"tail",offset:"3",affinity:"after"}}));
 const depth=await page.evaluate(()=>window.v6.a.view().undoDepth);
 await page.locator('#a [data-shared-control="inline-math"] summary').click();
 await page.locator('#a [data-shared-field="inline-math-source"]').fill("\\alpha");
 await expect(page.locator('#a [data-shared-preview="inline-math"] mi')).toHaveText("\\alpha");
 await page.locator('#a [data-shared-action="inline-math"]').click();
 await page.evaluate(()=>window.v6.synchronize());
 expect(await runs("b")).toEqual([["T",[]],["\\alpha",["\\alpha"]],["l",[]]]);
 expect(await page.evaluate(()=>window.v6.a.view().undoDepth)).toBe(depth+1);
 for(const pane of ["#a","#b"]){
  const unit=page.locator(`${pane} [data-rich-block="tail"] .breditor-inline-math, ${pane} [data-shared-block="tail"] .breditor-inline-math`).first();
  await expect(unit).toHaveAttribute("data-inline-math-state","ready");
 }
 // Writer B selects inside the formula: the range widens to the whole unit, so the replacement is whole.
 await page.evaluate(async()=>{const t=window.v6;t.b.insertInlineMath({kind:"text",anchor:{block:"tail",offset:"2",affinity:"after"},focus:{block:"tail",offset:"3",affinity:"after"}},"\\beta");await t.synchronize();});
 expect(await runs("a")).toEqual([["T",[]],["\\beta",["\\beta"]],["l",[]]]);
 expect(await page.evaluate(()=>window.v6.errors)).toEqual([]);
});

test("the shared Placement control publishes one alignment and declared style both panes show",async({page})=>{
 await page.evaluate(async()=>{const t=window.v6;const point={block:"tail",offset:"0",affinity:"after"};t.a.select({kind:"text",anchor:point,focus:point});});
 await page.locator('#a [data-shared-control="math"] summary').click();
 await page.locator('#a [data-shared-field="math-source"]').fill("x");
 await page.locator('#a [data-shared-action="math"]').click();
 const id=await page.evaluate(async()=>{const t=window.v6;await t.synchronize();const id=t.children(t.a).find(n=>n.type==="breditor/embed").properties["breditor/block-id"];t.a.select({kind:"node",block:id});return id;});
 await page.locator('#a [data-shared-control="embed-placement"] summary').click();
 await page.locator('#a [data-shared-field="embed-placement-align"]').selectOption("end");
 await page.locator('#a [data-shared-field="embed-placement-style"]').selectOption("callout");
 await page.locator('#a [data-shared-action="embed-placement"]').click();
 await page.evaluate(()=>window.v6.synchronize());
 const stored=await page.evaluate(id=>window.v6.children(window.v6.b).find(n=>n.properties["breditor/block-id"]===id).properties,id);
 expect([stored["breditor/align"],stored["breditor/style"],stored["breditor/source"]]).toEqual(["end","callout","x"]);
 for(const pane of ["#a","#b"]){
  await expect(page.locator(`${pane} .breditor-embed`)).toHaveAttribute("data-breditor-embed-align","end");
  await expect(page.locator(`${pane} .breditor-embed`)).toHaveAttribute("data-breditor-embed-style","callout");
 }
 // The shared owner refuses an unlawful token from a peer.
 expect(await page.evaluate(id=>{try{window.v6.b.setEmbed(id,{"embed-kind":"math",source:"x",style:"url(x)"});return false;}catch{return true;}},id)).toBe(true);
 expect(await page.evaluate(()=>window.v6.errors)).toEqual([]);
});

test("a handwritten equation: Escape publishes nothing; a reviewed candidate one writer applies reaches the other",async({page})=>{
 const state=()=>page.evaluate(async()=>{const t=window.v6;await t.synchronize();return {a:t.a.documentJson(),b:t.b.documentJson(),depth:t.a.view().undoDepth};});
 await page.evaluate(()=>{const point={block:"tail",offset:"4",affinity:"after"};window.v6.a.select({kind:"text",anchor:point,focus:point});});
 const before=await state();
 const draw=async()=>{const ink=page.locator("#a [data-ink-area]");await ink.scrollIntoViewIfNeeded();const box=await ink.boundingBox();
  await page.mouse.move(box.x+20,box.y+20);await page.mouse.down();await page.mouse.move(box.x+70,box.y+50,{steps:5});await page.mouse.up();};
 const choose=async()=>{await draw();await page.locator('#a [data-ink-action="recognize"]').click();
  await expect(page.locator("#a [data-ink-candidate]")).toHaveCount(2);
  await expect(page.locator("#a [data-ink-candidate]").first()).toHaveText("\\sqrt{2}");
  await page.locator("#a [data-ink-candidate]").first().click();
  await expect(page.locator('#a [data-shared-field="math-source"]')).toHaveValue("\\sqrt{2}");};
 await page.locator('#a [data-shared-control="math"] summary').click();
 await expect(page.locator("#b [data-ink-area]")).toHaveCount(0);
 await choose();
 // Escape while drawing cancels (pen-down focuses the ink area): the form closes, nothing is published, and neither
 // replica changes.
 await draw();
 await expect(page.locator("#a [data-ink-area]")).toBeFocused();
 await page.keyboard.press("Escape");
 await expect(page.locator("#a [data-ink-capture]")).toHaveCount(0);
 expect(await state()).toEqual(before);
 // Reopen, choose, correct one symbol, apply: one insert_embed both panes show, numbered (1).
 await page.locator('#a [data-shared-control="math"] summary').click();
 await choose();
 await page.locator('#a [data-shared-field="math-source"]').fill("\\sqrt{3}");
 await page.locator('#a [data-shared-action="math"]').click();
 await page.evaluate(()=>window.v6.synchronize());
 expect(await page.evaluate(()=>window.v6.children(window.v6.b).filter(n=>n.type==="breditor/embed").map(n=>[n.properties["breditor/embed-kind"],n.properties["breditor/source"]]))).toEqual([["math","\\sqrt{3}"]]);
 expect(await page.evaluate(()=>window.v6.a.view().undoDepth)).toBe(before.depth+1);
 for(const pane of ["#a","#b"]){
  const figure=page.locator(`${pane} .breditor-embed[data-equation-numbered]`);
  await expect(figure).toHaveCount(1);await expect(figure).toContainText("\\sqrt{3}");
 }
 expect(await page.evaluate(()=>window.v6.errors)).toEqual([]);
});
