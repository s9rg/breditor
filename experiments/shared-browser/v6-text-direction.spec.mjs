import {test,expect} from "@playwright/test";
// Shared rich V6 explicit per-run text direction over two real Rust/Wasm writers (docs/RICH_LANGUAGE_V6.md slice 7):
// the shared Run direction control publishes one `set_text_direction`, both panes render the explicit `dir` inside
// the language span, a concurrent peer edit converges, and per-writer Undo removes only that writer's change.
async function install(page){
 await page.evaluate(async()=>{
  const shared=await import("/shared.js"),{createStandardRichInlinePresentationV1}=await import("/rich.js"),tools=window.sharedTools;
  const configuration={format:"breditor/shared-rich-profile",formatVersion:6,schema:{name:"example/shared-v6-direction",version:1},extensions:[]};
  const profile=shared.compileStandardRichSharedProfileV6(tools.wasm,configuration),descriptor=JSON.parse(profile.descriptor_json());
  const lang={type:"breditor/text-language",properties:{"breditor/language-tag":"ar"}};
  const paragraph={kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"p"},children:[{kind:"text",text:"Call ",formats:[]},{kind:"text",text:"مرحبا",formats:[lang]},{kind:"text",text:" now",formats:[]}]};
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[paragraph]};
  const a=new shared.SharedRichEditor(profile.create(JSON.stringify({format:"breditor/document",formatVersion:2,schema:descriptor.schema,schemaFingerprint:descriptor.schemaFingerprint,root}),"101"));
  const b=new shared.SharedRichEditor(profile.join_frame("room","202",a.updateFrame())),errors=[];
  const presentation=createStandardRichInlinePresentationV1(profile.inline_catalog_json(),undefined,a.linkPolicyVersion());
  const mount=(core,name)=>shared.mountSharedEditor(document.querySelector(`#${name}`),{core,inlinePresentation:presentation,toolbar:shared.createRichSharedToolbarV6(core,presentation),label:`Writer ${name}`,onError:error=>errors.push(String(error))});
  const da=mount(a,"a"),db=mount(b,"b");
  const synchronize=async()=>{const x=a.updateFrame(),y=b.updateFrame();await Promise.all([a.receiveFrame(y),b.receiveFrame(x)]);if(a.documentJson()!==b.documentJson())throw Error("replicas differ");};
  const runs=core=>JSON.parse(core.documentJson()).root.children[0].children.map(r=>[r.text,r.formats.map(f=>f.type==="breditor/text-direction"?`dir:${f.properties["breditor/direction"]}`:f.type==="breditor/text-language"?"lang":f.type).sort().join(" ")]);
  window.v6={a,b,da,db,errors,synchronize,runs};
 });
}
test.beforeEach(async({page})=>{await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");await install(page);});

test("the shared Run direction control publishes one change that both panes render; per-writer Undo is selective",async({page})=>{
 expect(await page.evaluate(()=>[window.v6.a.supportsTextDirection(),window.v6.b.supportsTextDirection()])).toEqual([true,true]);
 await page.evaluate(()=>{const point=offset=>({block:"p",offset:String(offset),affinity:"after"});window.v6.a.select({kind:"text",anchor:point(5),focus:point(10)});});
 const control=page.locator('#a [data-shared-control="text-direction"]');
 await control.locator("summary").click();
 await page.locator('#a [data-shared-field="text-direction-value"]').selectOption("ltr");
 await page.locator('#a [data-shared-action="text-direction"]').click();
 // A concurrent peer edit at the paragraph end.
 await page.evaluate(async()=>{const t=window.v6,point={block:"p",offset:"14",affinity:"after"};t.b.dispatch({commands:[{kind:"replace_text_range",data:{anchor:point,focus:point,runs:[{text:"!",formats:[]}]}}]});await t.synchronize();});
 const merged=await page.evaluate(()=>({a:window.v6.runs(window.v6.a),b:window.v6.runs(window.v6.b)}));
 expect(merged.b).toEqual([["Call ",""],["مرحبا","dir:1 lang"],[" now!",""]]);expect(merged.a).toEqual(merged.b);
 for(const pane of ["#a","#b"]){
  const language=page.locator(`${pane} [data-rich-text="p"] span.breditor-text-language`);
  await expect(language).toHaveAttribute("dir","rtl");
  await expect(language.locator("span.breditor-text-direction")).toHaveAttribute("dir","ltr");
 }
 // Writer A's Undo removes A's direction and keeps B's "!".
 await page.evaluate(async()=>{const t=window.v6;t.a.undo();await t.synchronize();});
 expect(await page.evaluate(()=>window.v6.runs(window.v6.b))).toEqual([["Call ",""],["مرحبا","lang"],[" now!",""]]);
 await expect(page.locator('#b span.breditor-text-direction')).toHaveCount(0);
 expect(await page.evaluate(()=>window.v6.errors)).toEqual([]);
});
