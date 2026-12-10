import {test,expect} from "@playwright/test";
// Shared rich V6 skip-level list items over two real Rust/Wasm writers: Tab on a list's first item wraps it into a
// skip item that replicates and renders with no marker in both panes, Backspace at the start of its first item
// outdents it back for both writers, and a concurrent deletion of a skip item's list normalizes it.
async function install(page){
 await page.evaluate(async()=>{
  const shared=await import("/shared.js"),{createStandardRichInlinePresentationV1}=await import("/rich.js"),tools=window.sharedTools;
  const configuration={format:"breditor/shared-rich-profile",formatVersion:6,schema:{name:"example/shared-v6-skip",version:1},extensions:[]};
  const profile=shared.compileStandardRichSharedProfileV6(tools.wasm,configuration),descriptor=JSON.parse(profile.descriptor_json());
  const paragraph=(id,text)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:[{kind:"text",text,formats:[]}]});
  const item=id=>({kind:"element",type:"breditor/list-item",entityId:null,properties:{"breditor/block-id":id},children:[paragraph(`${id}-p`,id)]});
  // The intro paragraph keeps the list off the document start: WebKit fires no beforeinput for Backspace there.
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[paragraph("intro","Intro"),{kind:"element",type:"breditor/ordered-list",entityId:null,properties:{"breditor/block-id":"num","breditor/start":1},children:[item("a"),item("b")]}]};
  const input={format:"breditor/document",formatVersion:2,schema:descriptor.schema,schemaFingerprint:descriptor.schemaFingerprint,root};
  const a=new shared.SharedRichEditor(profile.create(JSON.stringify(input),"101"));
  const b=new shared.SharedRichEditor(profile.join_frame("room","202",a.updateFrame())),errors=[];
  const presentation=createStandardRichInlinePresentationV1(profile.inline_catalog_json(),undefined,a.linkPolicyVersion());
  const mount=(core,name)=>shared.mountSharedEditor(document.querySelector(`#${name}`),{core,inlinePresentation:presentation,toolbar:shared.createRichSharedToolbarV6(core,presentation),label:`Writer ${name}`,onError:error=>errors.push(String(error))});
  const da=mount(a,"a"),db=mount(b,"b");
  const synchronize=async()=>{const x=a.updateFrame(),y=b.updateFrame();await Promise.all([a.receiveFrame(y),b.receiveFrame(x)]);if(a.documentJson()!==b.documentJson())throw Error("replicas differ");};
  const shape=node=>node.type==="breditor/list-item"?(node.children.length===1&&/list$/u.test(node.children[0].type)?{skip:shape(node.children[0])}:node.children.map(c=>c.type==="breditor/paragraph"?c.children.map(r=>r.text).join(""):shape(c))):node.children.map(shape);
  const lists=core=>JSON.parse(core.documentJson()).root.children.slice(1).map(shape);
  const caret=(block,offset)=>({kind:"text",anchor:{block,offset:String(offset),affinity:"after"},focus:{block,offset:String(offset),affinity:"after"}});
  window.v6={a,b,da,db,errors,synchronize,lists,caret};
 });
}
test.beforeEach(async({page})=>{await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");});

test("Tab on a first item makes a skip item that replicates; Backspace outdents it for both writers",async({page})=>{
 await install(page);
 expect(await page.evaluate(()=>[window.v6.a.supportsSkipItems(),window.v6.b.supportsSkipItems()])).toEqual([true,true]);
 await page.evaluate(()=>{const t=window.v6;t.da.select(t.caret("a-p",0));t.da.focus();});
 await page.keyboard.press("Tab");
 const skipped=await page.evaluate(async()=>{const t=window.v6;await t.synchronize();return {a:t.lists(t.a),b:t.lists(t.b),markers:[...document.querySelectorAll("li[data-rich-skip-item]")].map(li=>[li.closest("#a,#b").id,getComputedStyle(li).listStyleType])};});
 expect(skipped).toEqual({a:[[{skip:[["a"]]},["b"]]],b:[[{skip:[["a"]]},["b"]]],markers:[["a","none"],["b","none"]]});
 await page.evaluate(()=>{const t=window.v6;t.da.select(t.caret("a-p",0));t.da.focus();});
 await page.keyboard.press("Backspace");
 const back=await page.evaluate(async()=>{const t=window.v6;await t.synchronize();return {b:t.lists(t.b),errors:t.errors};});
 expect(back).toEqual({b:[[["a"],["b"]]],errors:[]});
});

test("a concurrent deletion of a skip item's list leaves an ordinary empty item",async({page})=>{
 await install(page);
 const result=await page.evaluate(async()=>{const t=window.v6;
  t.a.dispatch({commands:[{kind:"indent_list_items",data:{container:"num",first:"a",last:"a",new_nested:{block:"deep",style:{kind:"ordered",start:1}},skip_item:"s"}}]});
  await t.synchronize();
  t.b.dispatch({commands:[{kind:"delete_block",data:{block:"deep"}}]});
  await t.synchronize();
  return {lists:t.lists(t.a),skipMarkers:document.querySelectorAll("li[data-rich-skip-item]").length,errors:t.errors};});
 expect(result).toEqual({lists:[[[""],["b"]]],skipMarkers:0,errors:[]});
});
