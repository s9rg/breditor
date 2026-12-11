import {test,expect} from "@playwright/test";
// Shared rich V6 General HTML Support over two real Rust/Wasm writers (docs/RICH_LANGUAGE_V6.md slice 17): the
// shared HTML element control publishes one wrap_html_block both panes show, a peer's set_html_attributes and
// set_html_inline converge (one owned register per stored field), Remove unwraps, Undo is per writer, and each
// writer's host allowlist refuses its own changes that add markup it does not list.
async function install(page){
 await page.evaluate(async()=>{
  const shared=await import("/shared.js"),{createStandardRichInlinePresentationV1}=await import("/rich.js"),tools=window.sharedTools;
  const configuration={format:"breditor/shared-rich-profile",formatVersion:6,schema:{name:"example/shared-v6-general-html",version:1},extensions:[]};
  const profile=shared.compileStandardRichSharedProfileV6(tools.wasm,configuration),descriptor=JSON.parse(profile.descriptor_json());
  const text=value=>value?[{kind:"text",text:value,formats:[]}]:[];
  const node=(type,id,children)=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id},children});
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[node("paragraph","lead",text("Lead")),node("paragraph","body",text("Body text"))]};
  const a=new shared.SharedRichEditor(profile.create(JSON.stringify({format:"breditor/document",formatVersion:2,schema:descriptor.schema,schemaFingerprint:descriptor.schemaFingerprint,root}),"101"));
  const b=new shared.SharedRichEditor(profile.join_frame("room","202",a.updateFrame())),errors=[];
  const presentation=createStandardRichInlinePresentationV1(profile.inline_catalog_json(),undefined,a.linkPolicyVersion());
  const mount=(core,name)=>shared.mountSharedEditor(document.querySelector(`#${name}`),{core,inlinePresentation:presentation,toolbar:shared.createRichSharedToolbarV6(core,presentation),label:`Writer ${name}`,onError:error=>errors.push(String(error))});
  // Each writer's host allowlist (empty by default) gates only that writer's own changes.
  for(const core of [a,b])core.setGeneralHtmlPolicy({elements:["section","aside","abbr"],attributes:["class","title"]});
  const da=mount(a,"a"),db=mount(b,"b");
  const synchronize=async()=>{const x=a.updateFrame(),y=b.updateFrame();await Promise.all([a.receiveFrame(y),b.receiveFrame(x)]);if(a.documentJson()!==b.documentJson())throw Error("replicas differ");};
  const root2=core=>JSON.parse(core.documentJson()).root;
  window.v6={a,b,da,db,errors,synchronize,root:root2,descriptor};
 });
}
test.beforeEach(async({page})=>{await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");await install(page);});

test("the shared HTML element control publishes one block both panes show; peers converge; Undo is per writer",async({page})=>{
 expect(await page.evaluate(()=>[window.v6.a.supportsGeneralHtml(),window.v6.b.supportsGeneralHtml(),window.v6.descriptor.generalHtmlVersion])).toEqual([true,true,1]);
 await page.evaluate(()=>{const point={block:"body",offset:"1",affinity:"after"};window.v6.a.select({kind:"text",anchor:point,focus:point});});
 await page.locator('#a [data-shared-control="html-block"] summary').click();
 await page.locator('#a [data-shared-field="html-block-name"]').selectOption("aside");
 await page.locator('#a [data-shared-field="html-block-attributes"]').fill('title="Aside"');
 await page.locator('#a [data-shared-action="html-block"]').click();
 await page.evaluate(()=>window.v6.synchronize());
 for(const pane of ["#a","#b"]){
  const block=page.locator(`${pane} aside.breditor-html-block`);
  await expect(block).toHaveCount(1);await expect(block).toHaveAttribute("title","Aside");
 }
 const wrapper=await page.evaluate(()=>{const n=window.v6.root(window.v6.b).children[1];return n.type==="breditor/html-block"?n.properties["breditor/block-id"]:null;});
 expect(wrapper).not.toBeNull();
 // Writer B changes the attributes and adds an inline element; both converge.
 await page.evaluate(async wrapper=>{const t=window.v6;
  t.b.dispatch({commands:[{kind:"set_html_attributes",data:{block:wrapper,attributes:'class="note" title="Changed"'}}]});
  t.b.select({kind:"text",anchor:{block:"body",offset:"0",affinity:"after"},focus:{block:"body",offset:"4",affinity:"after"}});t.b.setHtmlInline('<abbr title="B">');
  await t.synchronize();},wrapper);
 for(const pane of ["#a","#b"]){
  await expect(page.locator(`${pane} aside.breditor-html-block`)).toHaveAttribute("title","Changed");
  await expect(page.locator(`${pane} [data-rich-text="body"] abbr.breditor-html-inline`)).toHaveText("Body");
 }
 expect(await page.evaluate(()=>window.v6.root(window.v6.a).children[1].properties["breditor/html-attributes"])).toBe('class="note" title="Changed"');
 // Writer A's Undo removes its wrap; B's later edits stay with the content they reached.
 await page.evaluate(async()=>{const t=window.v6;t.a.undo();await t.synchronize();});
 for(const pane of ["#a","#b"])await expect(page.locator(`${pane} .breditor-html-block`)).toHaveCount(0);
 expect(await page.evaluate(()=>window.v6.root(window.v6.a).children.map(n=>n.type))).toEqual(["breditor/paragraph","breditor/paragraph"]);
 expect(await page.evaluate(()=>window.v6.errors)).toEqual([]);
});

test("Remove HTML element unwraps a shared block in one writer step",async({page})=>{
 await page.evaluate(async()=>{const t=window.v6;t.a.dispatch({commands:[{kind:"wrap_html_block",data:{first:"lead",last:"body",wrapper:"w",name:"section",attributes:null}}]});await t.synchronize();});
 await expect(page.locator("#b section.breditor-html-block")).toHaveCount(1);
 const depth=await page.evaluate(()=>window.v6.b.view().undoDepth);
 await page.evaluate(()=>{const point={block:"lead",offset:"1",affinity:"after"};window.v6.b.select({kind:"text",anchor:point,focus:point});});
 await page.locator('#b [data-shared-control="unwrap-html-block"] button, #b button[data-shared-control="unwrap-html-block"]').first().click();
 await page.evaluate(()=>window.v6.synchronize());
 for(const pane of ["#a","#b"])await expect(page.locator(`${pane} .breditor-html-block`)).toHaveCount(0);
 expect(await page.evaluate(()=>window.v6.b.view().undoDepth)).toBe(depth+1);
 expect(await page.evaluate(()=>window.v6.errors)).toEqual([]);
});

test("a writer's host allowlist refuses its own new markup but never a peer's",async({page})=>{
 const result=await page.evaluate(async()=>{const t=window.v6;
  t.a.setGeneralHtmlPolicy(null);
  const before=t.a.documentJson();let code=null;
  try{t.a.wrapHtmlBlock("lead","lead","w1","section",null);}catch(error){code=error.code;}
  const same=t.a.documentJson()===before;
  t.b.wrapHtmlBlock("lead","body","w2","aside",'class="peer"');await t.synchronize();
  return {code,same,policy:t.a.generalHtmlPolicy(),peer:t.root(t.a).children[0].type};});
 expect(result).toEqual({code:"breditor_shared.general_html_policy",same:true,policy:null,peer:"breditor/html-block"});
 // With an empty allowlist the toolbar offers no element to add, even where a block is selected.
 await page.evaluate(()=>{const point={block:"lead",offset:"1",affinity:"after"};window.v6.a.select({kind:"text",anchor:point,focus:point});});
 await expect(page.locator('#a [data-shared-action="html-block"]')).toBeDisabled();
 expect(await page.evaluate(()=>window.v6.errors)).toEqual([]);
});
