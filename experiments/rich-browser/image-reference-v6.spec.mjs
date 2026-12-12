import {test,expect} from "@playwright/test";
import {fileURLToPath} from "node:url";
import {rolldown} from "rolldown";
// Rich V6 reference images over the actual Rust/Wasm owner (docs/RICH_LANGUAGE_V6.md slice 6b): insertImageReference
// inserts one image carrying its URL in one Undo step; the editor loads an origin the host lists without a referrer
// and never requests any other origin; replacing the image with an upload drops the URL and Undo restores it;
// checkpoints restore exactly; HTML export writes the URL; and V5 refuses a reference image.
const PNG=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==","base64");
let interchange="";
test.beforeAll(async()=>{
 const bundle=await rolldown({input:fileURLToPath(new URL("../../packages/breditor-interchange/src/index.ts",import.meta.url)),platform:"browser",logLevel:"silent"});
 interchange=(await bundle.generate({format:"esm"})).output[0].code;await bundle.close();
});
/** @type {{url:string,referer:string|undefined}[]} */
let requests=[];
test.beforeEach(async({page})=>{
 requests=[];
 await page.setViewportSize({width:1024,height:768});
 await page.route("**/interchange.js",route=>route.fulfill({status:200,contentType:"text/javascript; charset=utf-8",body:interchange}));
 for(const origin of ["https://images.example.com","https://elsewhere.example.net"])
  await page.route(`${origin}/**`,route=>{requests.push({url:route.request().url(),referer:route.request().headers()["referer"]});return route.fulfill({status:200,contentType:"image/png",body:PNG});});
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const api=await import("/rich.js"),{createRichInterchange}=await import("/interchange.js");
  const bootstrap=(formatVersion,version)=>JSON.stringify({format:"breditor/profile-bootstrap",formatVersion,schema:{name:"example/image-reference",version},extensions:[]});
  const paragraph=(id,text)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:text?[{kind:"text",text,formats:[]}]:[]});
  const root=()=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[paragraph("p","Before"),paragraph("q","After")]});
  const open=profile=>{const binding=profile.descriptor();return profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:root()}));};
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,bootstrap(11,6)),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,2);
  const core=open(profile),host=document.createElement("main"),errors=[];document.body.append(host);
  const editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,imageReferencePolicy:{origins:["https://images.example.com"]},onError:error=>errors.push(String(error))});
  const images=()=>JSON.parse(core.documentJson()).root.children.filter(node=>node.type==="breditor/image");
  const insert=(url,alt)=>api.insertImageReference(editor,{url,alt:{kind:"description",text:alt}},{parent:{kind:"document"},before:"q"});
  window.t={api,bootstrap,open,profile,core,editor,host,errors,images,insert,createRichInterchange};
 });
});

test("V6 reports reference images and V5 refuses one",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.t,v5=t.api.compileStandardRichProfileV5(window.rich.wasm,t.bootstrap(10,5));
  try{const old=t.open(v5);let refused=false;
   try{old.execute({kind:"insertBlocks",data:{position:{parent:{kind:"document"},before:"q"},blocks:[{kind:"image",block:"ref:b",image:"ref:i",src:"https://images.example.com/a.png",alt:{kind:"decorative"},size:null,caption:null}]}});}catch{refused=true;}
   const out={v6:t.core.supportsImageReferences(),v5:old.supportsImageReferences(),refused,images:JSON.parse(old.documentJson()).root.children.filter(n=>n.type==="breditor/image").length};old.dispose();return out;}
  finally{v5.dispose?.();}});
 expect(result).toEqual({v6:true,v5:false,refused:true,images:0});
});

test("an admitted origin loads without a referrer in one Undo step; another origin is never requested",async({page})=>{
 const before=await page.evaluate(()=>window.t.core.view().undoDepth);
 await page.evaluate(()=>{window.t.insert("https://images.example.com/chart.png","Chart");window.t.insert("https://elsewhere.example.net/other.png","Other");});
 expect(await page.evaluate(()=>window.t.images().map(n=>[n.properties["breditor/image-src"],n.properties["breditor/asset-id"]??null]))).toEqual([["https://images.example.com/chart.png",null],["https://elsewhere.example.net/other.png",null]]);
 expect(await page.evaluate(()=>window.t.core.view().undoDepth)).toBe(before+2);
 const loaded=page.locator('figure[data-rich-image-reference="loaded"] img');
 await expect(loaded).toHaveAttribute("src","https://images.example.com/chart.png");
 await expect.poll(()=>loaded.evaluate(img=>img.complete&&img.naturalWidth)).toBe(1);
 await expect(page.locator('figure[data-rich-image-reference="blocked"] img')).not.toHaveAttribute("src",/./u);
 expect(requests.map(r=>r.url)).toEqual(["https://images.example.com/chart.png"]);
 expect(requests[0].referer).toBeUndefined();
 const exact=await page.evaluate(()=>{const t=window.t,copy=t.profile.restoreEditor(t.core.checkpointJson());const same=copy.documentJson()===t.core.documentJson();copy.dispose();return same;});
 expect(exact).toBe(true);
 await page.evaluate(()=>window.t.editor.execute({kind:"undo"}));
 expect(await page.evaluate(()=>window.t.images().length)).toBe(1);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("replacing a reference with an upload drops the URL; HTML export writes the URL",async({page})=>{
 const out=await page.evaluate(()=>{const t=window.t;t.insert("https://images.example.com/chart.png","Chart");
  const adapter=t.createRichInterchange(t.core,{exportImage:()=>"https://cdn.example/asset.png"});
  const html=adapter.exportHtml(t.core.copyWholeDocument().structuredJson).value;
  const image=t.images()[0].properties["breditor/image-id"];
  t.editor.execute({kind:"replaceImage",data:{image,asset:"uploaded",generation:"g1"}});
  const replaced=t.images()[0].properties;
  t.editor.execute({kind:"undo"});
  return {html,replaced:[replaced["breditor/asset-id"],replaced["breditor/image-src"]??null],restored:t.images()[0].properties["breditor/image-src"],errors:t.errors};
 });
 expect(out.html).toContain('<img src="https://images.example.com/chart.png" alt="Chart">');
 expect(out).toMatchObject({replaced:["uploaded",null],restored:"https://images.example.com/chart.png",errors:[]});
});
