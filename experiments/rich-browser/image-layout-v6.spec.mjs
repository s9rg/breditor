import {test,expect} from "@playwright/test";
import {fileURLToPath} from "node:url";
import {rolldown} from "rolldown";
// Rich V6 image layout over the actual Rust/Wasm owner (docs/RICH_LANGUAGE_V6.md slice 6a): the Image layout control
// wraps the selected image in one Undo step, the figure floats by logical edge (right in left-to-right text, left in
// right-to-left text) and shows as a block below the narrow breakpoint, checkpoints restore exactly, HTML export
// carries the layout, and V5 refuses it.
let interchange="";
test.beforeAll(async()=>{
 const bundle=await rolldown({input:fileURLToPath(new URL("../../packages/breditor-interchange/src/index.ts",import.meta.url)),platform:"browser",logLevel:"silent"});
 interchange=(await bundle.generate({format:"esm"})).output[0].code;await bundle.close();
});
test.beforeEach(async({page})=>{
 await page.setViewportSize({width:1024,height:768});
 await page.route("**/interchange.js",route=>route.fulfill({status:200,contentType:"text/javascript; charset=utf-8",body:interchange}));
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const api=await import("/rich.js"),{createRichInterchange}=await import("/interchange.js");
  const bootstrap=(formatVersion,version)=>JSON.stringify({format:"breditor/profile-bootstrap",formatVersion,schema:{name:"example/image-layout",version},extensions:[]});
  const paragraph=(id,text)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:text?[{kind:"text",text,formats:[]}]:[]});
  const image={kind:"element",type:"breditor/image",entityId:null,properties:{"breditor/block-id":"fig","breditor/image-id":"img","breditor/asset-id":"asset","breditor/asset-generation":"gen","breditor/decorative":false,"breditor/alt-text":"Chart","breditor/width":120,"breditor/height":80},children:[paragraph("cap","Caption")]};
  const root=()=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[paragraph("p","Before"),image,paragraph("q","Text that wraps beside the image.")]});
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const open=profile=>{const binding=profile.descriptor();return profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:canonical(root())}));};
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,bootstrap(11,6)),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,2);
  const core=open(profile),host=document.createElement("main"),errors=[];document.body.append(host);
  const editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV6(core,presentation),imageLayoutBreakpoint:600,onError:error=>errors.push(String(error))});
  const figure=()=>JSON.parse(core.documentJson()).root.children[1];
  window.t={api,bootstrap,open,profile,core,editor,host,errors,figure,createRichInterchange};
 });
});

test("V6 reports image layout and V5 refuses it",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.t,v5=t.api.compileStandardRichProfileV5(window.rich.wasm,t.bootstrap(10,5));
  try{const old=t.open(v5),before=old.checkpointJson();let refused=false;
   try{old.execute({kind:"setImageLayout",data:{image:"img",layout:"inline"}});}catch{refused=true;}
   const out={v6:[t.core.supportsImageLayout(),t.profile.descriptor().imageLayoutVersion],v5:[old.supportsImageLayout(),v5.descriptor().imageLayoutVersion??null],refused,unchanged:JSON.parse(old.checkpointJson()).document===JSON.parse(before).document};old.dispose();return out;}finally{v5.dispose();}});
 expect(result).toEqual({v6:[true,1],v5:[false,null],refused:true,unchanged:true});
});

test("the Image layout control wraps the image in one Undo step and floats by logical edge",async({page})=>{
 const before=await page.evaluate(()=>{const t=window.t;t.editor.execute({kind:"setSelection",selection:{kind:"node",block:"fig"}});return t.core.view().undoDepth;});
 await page.locator('[data-rich-control="image-layout"] summary').click();
 await page.locator('[data-rich-field="image-layout-layout"]').selectOption("wrap-end");
 await page.locator('[data-rich-action="image-layout"]').click();
 await expect.poll(()=>page.evaluate(()=>window.t.figure().properties["breditor/image-layout"])).toBe(3);
 expect(await page.evaluate(()=>window.t.core.view().undoDepth)).toBe(before+1);
 const figure=page.locator('figure[data-rich-image="img"]');
 await expect(figure).toHaveAttribute("data-rich-image-layout","wrap-end");
 // Computed float keeps the logical keyword, so check the side the figure actually sits on.
 const side=()=>figure.evaluate(node=>{const r=node.getBoundingClientRect(),p=node.parentElement.getBoundingClientRect();return r.left-p.left<p.right-r.right?"left":"right";});
 expect(await figure.evaluate(node=>getComputedStyle(node).float)).not.toBe("none");
 expect(await side()).toBe("right");
 // Right-to-left text puts the end edge on the left.
 await page.evaluate(()=>{window.t.host.dir="rtl";});
 expect(await side()).toBe("left");
 await page.evaluate(()=>{window.t.host.dir="";});
 // Below the host breakpoint (600 CSS px here) the image shows as a block.
 await page.setViewportSize({width:500,height:768});
 expect(await figure.evaluate(node=>getComputedStyle(node).float)).toBe("none");
 await page.setViewportSize({width:1024,height:768});
 const exact=await page.evaluate(()=>{const t=window.t,copy=t.profile.restoreEditor(t.core.checkpointJson());const same=copy.documentJson()===t.core.documentJson();copy.dispose();return same;});
 expect(exact).toBe(true);
 await page.evaluate(()=>window.t.editor.execute({kind:"undo"}));
 expect(await page.evaluate(()=>window.t.figure().properties["breditor/image-layout"]??null)).toBeNull();
 await expect(figure).not.toHaveAttribute("data-rich-image-layout",/./u);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("inline and block layouts, and HTML export and import of the layout",async({page})=>{
 const out=await page.evaluate(()=>{const t=window.t,node=()=>document.querySelector('figure[data-rich-image="img"]');
  t.editor.execute({kind:"setImageLayout",data:{image:"img",layout:"inline"}});
  const inline=[node().getAttribute("data-rich-image-layout"),getComputedStyle(node()).display];
  t.editor.execute({kind:"setImageLayout",data:{image:"img",layout:"wrap-start"}});
  const adapter=t.createRichInterchange(t.core,{exportImage:()=>"https://cdn.example/chart.png",resolveImage:()=>({asset:"asset",generation:"gen"})});
  const exported=adapter.exportHtml(t.core.copyWholeDocument().structuredJson);
  const back=adapter.importHtml(exported.value),layout=JSON.parse(back.value.structuredJson).document.root.children.find(n=>n.type==="breditor/image").properties["breditor/image-layout"];
  t.editor.execute({kind:"setImageLayout",data:{image:"img",layout:"block"}});
  return {inline,html:exported.value,layout,stored:t.figure().properties["breditor/image-layout"]??null,undo:t.core.view().undoDepth,errors:t.errors};
 });
 expect(out.inline).toEqual(["inline","inline-block"]);
 expect(out.html).toContain('<figure style="float:inline-start;margin-inline-end:16px"><img src="https://cdn.example/chart.png" alt="Chart" width="120" height="80">');
 expect(out).toMatchObject({layout:2,stored:null,undo:3,errors:[]});
});
