import {test,expect} from "@playwright/test";
// Default bullet marker cycle over the actual Rust/Wasm V4 owner (docs/LIST_STRUCTURE.md): disc, circle,
// square by list depth, repeating, as derived presentation. V1–V4 store no bullet style, so the document
// and the frozen V4 fingerprint are untouched; the renderer writes `<ul type>` only from depth 3, where
// every engine's user-agent stylesheet stops cycling.
test.beforeEach(async({page})=>{
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const api=await import("/rich.js");
  const bootstrap=JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:9,schema:{name:"example/bullet-markers",version:4},extensions:[]});
  const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==="object"?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
  const element=(type,id,children=[],extra={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id,...extra},children});
  const paragraph=(id,text)=>element("paragraph",id,[{kind:"text",text,formats:[]}]);
  const item=(id,...children)=>element("list-item",id,children);
  const profile=api.compileStandardRichProfileV4(window.rich.wasm,bootstrap),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson());
  const binding=profile.descriptor(),root=element("document","unused",[
   // b0 > b1 > o2 (numbered) > b3 > b4 [x, y]
   element("bullet-list","b0",[item("i0",paragraph("p0","zero"),element("bullet-list","b1",[item("i1",paragraph("p1","one"),
    element("ordered-list","o2",[item("i2",paragraph("p2","two"),element("bullet-list","b3",[item("i3",paragraph("p3","three"),
     element("bullet-list","b4",[item("x",paragraph("px","x")),item("y",paragraph("py","y"))]))]))],{"breditor/start":1}))]))]),
  ]);root.properties={"breditor/document-id":"doc"};
  const core=profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:canonical(root)}));
  const host=document.createElement("main");document.body.append(host);
  const editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV4(core,presentation)});
  editor.focus();
  window.t={core,editor,documentJson:()=>core.documentJson()};
 });
});
const markers=page=>page.evaluate(()=>[...document.querySelectorAll("main ul")].map(list=>[list.dataset.richBlock,getComputedStyle(list).listStyleType,list.getAttribute("type")]));

test("nested bullet lists cycle disc, circle, square through Tab and Undo without a document change",async({page})=>{
 expect(await markers(page)).toEqual([["b0","disc",null],["b1","circle",null],["b3","disc","disc"],["b4","circle","circle"]]);
 // A numbered level counts; its own marker stays the user-agent decimal.
 expect(await page.evaluate(()=>getComputedStyle(document.querySelector('[data-rich-block="o2"]')).listStyleType)).toBe("decimal");
 const before=await page.evaluate(()=>window.t.documentJson());
 expect(before).not.toContain("list-style");
 // Tab indents y under x: a sixth level (depth 5) is square, which no engine draws without the explicit cycle at depth 3.
 await page.evaluate(()=>window.t.editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block:"py",offset:"1",affinity:"after"},focus:{block:"py",offset:"1",affinity:"after"}}}));
 await page.keyboard.press("Tab");
 await expect(page.locator('li[data-rich-block="x"] > ul')).toHaveCount(1);
 const nested=await markers(page);expect(nested.map(([,style])=>style)).toEqual(["disc","circle","disc","circle","square"]);expect(nested[4][2]).toBe("square");
 await page.keyboard.press(process.platform==="darwin"?"Meta+z":"Control+z");
 await expect(page.locator('li[data-rich-block="x"] > ul')).toHaveCount(0);
 expect(await markers(page)).toEqual([["b0","disc",null],["b1","circle",null],["b3","disc","disc"],["b4","circle","circle"]]);
 expect(await page.evaluate(()=>window.t.documentJson())).toBe(before);
});
