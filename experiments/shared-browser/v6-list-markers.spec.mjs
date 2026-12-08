import {test,expect} from "@playwright/test";
// Shared rich V6 list markers and stored legal numbering over two real Rust/Wasm writers: a stored bullet marker, decimal-leading-zero and
// an explicit item ordinal. Each is one owned field: concurrent edits converge, both panes render the same native
// markers, a concurrent kind change hides (not loses) a bullet marker, and per-writer Undo is selective.
async function install(page){
 await page.evaluate(async()=>{
  const shared=await import("/shared.js"),{createStandardRichInlinePresentationV1}=await import("/rich.js"),tools=window.sharedTools;
  const configuration={format:"breditor/shared-rich-profile",formatVersion:6,schema:{name:"example/shared-v6-markers",version:1},extensions:[]};
  const profile=shared.compileStandardRichSharedProfileV6(tools.wasm,configuration),descriptor=JSON.parse(profile.descriptor_json());
  const element=(type,id,children=[],extra={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id,...extra},children});
  const item=id=>element("list-item",id,[element("paragraph",`${id}-p`,[{kind:"text",text:id,formats:[]}])]);
  const root={...element("document","unused",[element("ordered-list","num",[item("a"),item("b"),item("c")],{"breditor/start":4}),
   element("bullet-list","bul",[item("x"),item("y")])]),properties:{"breditor/document-id":"room"}};
  const input={format:"breditor/document",formatVersion:2,schema:descriptor.schema,schemaFingerprint:descriptor.schemaFingerprint,root};
  const a=new shared.SharedRichEditor(profile.create(JSON.stringify(input),"101"));
  const b=new shared.SharedRichEditor(profile.join_frame("room","202",a.updateFrame())),errors=[];
  const presentation=createStandardRichInlinePresentationV1(profile.inline_catalog_json(),undefined,a.linkPolicyVersion());
  const mount=(core,name)=>shared.mountSharedEditor(document.querySelector(`#${name}`),{core,inlinePresentation:presentation,toolbar:shared.createRichSharedToolbarV6(core,presentation),label:`Writer ${name}`,onError:error=>errors.push(String(error))});
  const da=mount(a,"a"),db=mount(b,"b");
  const synchronize=async()=>{const x=a.updateFrame(),y=b.updateFrame();await Promise.all([a.receiveFrame(y),b.receiveFrame(x)]);if(a.documentJson()!==b.documentJson())throw Error("replicas differ");};
  const markers=name=>[...document.querySelectorAll(`#${name} ol,#${name} ul`)].filter(list=>list.dataset.richBlock).map(list=>[list.dataset.richBlock,getComputedStyle(list).listStyleType,[...list.children].map(li=>li.getAttribute("value"))]);
  window.v6={a,b,da,db,errors,synchronize,markers};
 });
}
test.beforeEach(async({page})=>{await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");});

test("two writers set disjoint markers that converge and render alike in both panes",async({page})=>{
 await install(page);
 const result=await page.evaluate(async()=>{const t=window.v6;
  const capability=[t.a.supportsListMarkers(),t.b.supportsListMarkers()];
  t.a.setBulletStyle({list:"bul",style:"square"});
  t.b.setListNumbering({list:"num",style:"decimal-leading-zero"});t.b.setListItemValue({item:"b",value:10});
  await t.synchronize();
  const both=[t.markers("a"),t.markers("b")];
  // A concurrent kind change hides the bullet marker; undoing it shows the marker again.
  t.b.dispatch({commands:[{kind:"set_list_kind",data:{container:"bul",style:{kind:"ordered",start:1}}}]});
  await t.synchronize();const hidden=JSON.parse(t.a.documentJson()).root.children[1].properties["breditor/bullet-style"]??null;
  t.b.undo();await t.synchronize();const shown=JSON.parse(t.a.documentJson()).root.children[1].properties["breditor/bullet-style"];
  // Selective Undo: writer A's marker goes, writer B's ordinal and style stay.
  t.a.undo();await t.synchronize();
  const after=t.markers("a");
  // Stored legal numbering converges and renders on the peer; one Undo removes it.
  t.b.setListNumbering({list:"num",legal:true});await t.synchronize();
  const legal=[...document.querySelectorAll('#a [data-rich-block="num"] > li')].map(li=>li.getAttribute("data-rich-legal-marker"));
  t.b.undo();await t.synchronize();
  const unlegal=!document.querySelector("#a [data-rich-legal]");
  return {capability,both,hidden,shown,after,legal,unlegal,errors:t.errors};
 });
 const expected=[["num","decimal-leading-zero",[null,"10",null]],["bul","square",[null,null]]];
 expect(result.capability).toEqual([true,true]);
 expect(result.both).toEqual([expected,expected]);
 expect(result).toMatchObject({hidden:null,shown:3,errors:[]});
 expect(result.after).toEqual([["num","decimal-leading-zero",[null,"10",null]],["bul","disc",[null,null]]]);
 expect(result.legal).toEqual(["4.","10.","11."]);expect(result.unlegal).toBe(true);
});

test("the shared Bullet style and Item number controls apply one native change each",async({page})=>{
 await install(page);
 await page.evaluate(()=>window.v6.da.select({kind:"text",anchor:{block:"y-p",offset:"0",affinity:"after"},focus:{block:"y-p",offset:"0",affinity:"after"}}));
 await page.locator('#a [data-shared-control="bullet-style"] summary').click();
 await page.locator('#a [data-shared-field="bullet-style-style"]').selectOption("circle");
 await page.locator('#a [data-shared-action="bullet-style"]').click();
 await page.evaluate(()=>window.v6.da.select({kind:"text",anchor:{block:"c-p",offset:"0",affinity:"after"},focus:{block:"c-p",offset:"0",affinity:"after"}}));
 await page.locator('#a [data-shared-control="list-item-value"] summary').click();
 await page.locator('#a [data-shared-field="list-item-value-value"]').fill("20");
 await page.locator('#a [data-shared-action="list-item-value"]').click();
 await page.evaluate(async()=>{await window.v6.synchronize();});
 await expect(page.locator('#b li[data-rich-block="c"]')).toHaveAttribute("value","20");
 await expect(page.locator('#b ul[data-rich-block="bul"]')).toHaveAttribute("type","circle");
 expect(await page.evaluate(()=>({depth:window.v6.a.view().undoDepth,errors:window.v6.errors}))).toEqual({depth:2,errors:[]});
});
