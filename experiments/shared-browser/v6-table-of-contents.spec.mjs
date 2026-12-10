import {test,expect} from "@playwright/test";
// Shared rich V6 contents block over two real Rust/Wasm writers (docs/RICH_LANGUAGE_V6.md slice 11): the shared
// Contents control publishes one insert_table_of_contents, both panes list the current headings, a peer's heading
// edit updates both lists without touching the block, an entry navigates without authoring, and Undo is per writer.
async function install(page){
 await page.evaluate(async()=>{
  const shared=await import("/shared.js"),{createStandardRichInlinePresentationV1}=await import("/rich.js"),tools=window.sharedTools;
  const configuration={format:"breditor/shared-rich-profile",formatVersion:6,schema:{name:"example/shared-v6-contents",version:1},extensions:[]};
  const profile=shared.compileStandardRichSharedProfileV6(tools.wasm,configuration),descriptor=JSON.parse(profile.descriptor_json());
  const text=value=>value?[{kind:"text",text:value,formats:[]}]:[];
  const node=(type,id,value,extra={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id,...extra},children:text(value)});
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[node("paragraph","lead","Lead"),node("heading","h1","Intro",{"breditor/level":1}),node("paragraph","p","Text"),node("heading","h2","Details",{"breditor/level":2})]};
  const a=new shared.SharedRichEditor(profile.create(JSON.stringify({format:"breditor/document",formatVersion:2,schema:descriptor.schema,schemaFingerprint:descriptor.schemaFingerprint,root:canonical(root)}),"101"));
  const b=new shared.SharedRichEditor(profile.join_frame("room","202",a.updateFrame())),errors=[];
  const presentation=createStandardRichInlinePresentationV1(profile.inline_catalog_json(),undefined,a.linkPolicyVersion());
  const mount=(core,name)=>shared.mountSharedEditor(document.querySelector(`#${name}`),{core,inlinePresentation:presentation,toolbar:shared.createRichSharedToolbarV6(core,presentation),label:`Writer ${name}`,onError:error=>errors.push(String(error))});
  const da=mount(a,"a"),db=mount(b,"b");
  const synchronize=async()=>{const x=a.updateFrame(),y=b.updateFrame();await Promise.all([a.receiveFrame(y),b.receiveFrame(x)]);if(a.documentJson()!==b.documentJson())throw Error("replicas differ");};
  const ids=core=>JSON.parse(core.documentJson()).root.children.map(n=>n.properties["breditor/block-id"]);
  window.v6={a,b,da,db,errors,synchronize,ids};
 });
}
test.beforeEach(async({page})=>{await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");await install(page);});

test("the shared Contents control publishes one block that both panes list; a peer heading edit updates both",async({page})=>{
 expect(await page.evaluate(()=>[window.v6.a.supportsTableOfContents(),window.v6.b.supportsTableOfContents()])).toEqual([true,true]);
 await page.evaluate(()=>{const point={block:"lead",offset:"2",affinity:"after"};window.v6.a.select({kind:"text",anchor:point,focus:point});});
 const control=page.locator('#a [data-shared-control="table-of-contents"]');
 await control.locator("summary").click();
 await page.locator('#a [data-shared-field="table-of-contents-level"]').selectOption("all");
 await page.locator('#a [data-shared-action="table-of-contents"]').click();
 await page.evaluate(()=>window.v6.synchronize());
 for(const pane of ["#a","#b"])await expect(page.locator(`${pane} nav.breditor-table-of-contents a`)).toHaveText(["Intro","Details"]);
 const inserted=await page.evaluate(()=>window.v6.ids(window.v6.b));
 expect(inserted[0]).toBe("lead");expect(inserted.slice(2)).toEqual(["h1","p","h2"]);
 // The peer edits a heading: both lists follow, the stored block stays childless.
 await page.evaluate(async()=>{const t=window.v6,point={block:"h2",offset:"7",affinity:"after"};t.b.dispatch({commands:[{kind:"replace_text_range",data:{anchor:point,focus:point,runs:[{text:" and more",formats:[]}]}}]});await t.synchronize();});
 for(const pane of ["#a","#b"])await expect(page.locator(`${pane} nav.breditor-table-of-contents a`)).toHaveText(["Intro","Details and more"]);
 expect(await page.evaluate(()=>JSON.parse(window.v6.a.documentJson()).root.children[1].children)).toEqual([]);
 // An entry navigates writer B without a content change.
 const depth=await page.evaluate(()=>window.v6.b.view().undoDepth);
 await page.locator("#b nav.breditor-table-of-contents a",{hasText:"Intro"}).click();
 await expect.poll(()=>page.evaluate(()=>window.v6.b.view().selection?.focus?.block)).toBe("h1");
 expect(await page.evaluate(()=>window.v6.b.view().undoDepth)).toBe(depth);
 // Writer A's Undo removes the block; B's heading edit stays.
 await page.evaluate(async()=>{const t=window.v6;t.a.undo();await t.synchronize();});
 expect(await page.evaluate(()=>window.v6.ids(window.v6.b))).toEqual(["lead","h1","p","h2"]);
 await expect(page.locator("#b nav.breditor-table-of-contents")).toHaveCount(0);
 await expect(page.locator('#b [data-rich-text="h2"]')).toHaveText("Details and more");
 expect(await page.evaluate(()=>window.v6.errors)).toEqual([]);
});
