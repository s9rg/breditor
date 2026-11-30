import {test,expect} from "@playwright/test";

// "Image from URL" (docs/IMAGE_URL_INSERTION.md) against the real Rust/Wasm owner: a routed HTTPS image is
// fetched by a host loader, ingested into the asset store and inserted through the toolbar form.
const url="https://images.example.test/photos/chart.png";
test.beforeEach(async({page})=>{
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 const body=Buffer.from(await page.evaluate(async()=>{
  const canvas=document.createElement("canvas");canvas.width=3;canvas.height=2;
  const draw=canvas.getContext("2d");draw.fillStyle="seagreen";draw.fillRect(0,0,3,2);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
  return Array.from(new Uint8Array(await blob.arrayBuffer()));
 }));
 await page.route("https://images.example.test/**",route=>route.fulfill({status:200,headers:{"access-control-allow-origin":"*"},contentType:"image/png",body}));
 await page.evaluate(async()=>{
  const api=await import("/rich.js");window.urlApi=api;window.loads=[];
  const store=await api.RichAssetStore.open(`image-url:${crypto.randomUUID()}`);
  const profile=window.rich.compileRichProfile(window.rich.wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:6,schema:{name:"example/image-url",version:1},extensions:[]}));
  const binding=profile.descriptor(),canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const core=profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:canonical(window.rich.root)}));
  const policy=api.checkRichImageUrlPolicy({mode:"fetch",limits:{maxFileBytes:4096},
   allowUrl:candidate=>new URL(candidate).hostname==="images.example.test",
   async load(request){window.loads.push([request.url,request.maxBytes,request.redirect]);const response=await fetch(request.url,{redirect:request.redirect,signal:request.signal});return {url:response.url,blob:await response.blob()};}});
  let dom;const control=api.richLocalImageUrlControl({policy,store,editor:()=>dom});
  const root=document.createElement("main");document.body.append(root);
  dom=window.rich.mountRichEditor(root,{core,toolbar:[...window.rich.defaultToolbar,control.control],resolveAsset:asset=>store.resolve(asset.asset)});
  window.urlEditor=dom;window.urlControl=control;
 });
});

test("the toolbar form loads an allowlisted HTTPS image into the asset store and inserts it as one Undo step",async({page})=>{
 const network=[];page.on("request",request=>{if(/^https?:\/\/images/.test(request.url()))network.push(request.url());});
 const before=await page.evaluate(()=>{const view=window.urlEditor.view();return {documentJson:view.documentJson,undo:view.undoDepth,images:document.querySelectorAll("figure img").length};});
 await page.locator('[data-rich-control="image-url"] summary').click();
 await page.locator('[data-rich-field="image-url-url"]').fill(url);
 await page.locator('[data-rich-field="image-url-alt"]').fill("A green chart");
 await page.locator('[data-rich-action="image-url"]').click();
 await expect(page.locator("main .breditor-rich-status")).toHaveText("Image inserted.");
 await expect(page.locator("figure img")).toHaveCount(before.images+1);
 await expect.poll(()=>page.locator("figure img").last().evaluate(image=>image.complete&&image.naturalWidth)).toBe(3);
 const after=await page.evaluate(()=>{const view=window.urlEditor.view();window.urlEditor.execute({kind:"undo"});return {documentJson:view.documentJson,undo:view.undoDepth,undone:window.urlEditor.view().documentJson,loads:window.loads,alt:document.querySelector("figure img:last-of-type")?.getAttribute("alt")};});
 expect(after.undo-before.undo).toBe(1);expect(after.undone).toBe(before.documentJson);
 expect(after.documentJson).toMatch(/"breditor\/asset-id":"sha256:[0-9a-f]{64}"/);expect(after.documentJson).not.toContain("images.example.test");
 expect(after.documentJson).toContain("A green chart");expect(after.loads).toEqual([[url,4096,"error"]]);expect(network).toEqual([url]);
});

test("refused addresses keep the form, show a localized refusal and make no request",async({page})=>{
 const network=[];page.on("request",request=>{if(/images|example\.org/.test(request.url()))network.push(request.url());});
 await page.locator('[data-rich-control="image-url"] summary').click();
 const status=page.locator("main .breditor-rich-status");
 for(const [input,message] of [["http://images.example.test/a.png","Only secure https:// image addresses can be inserted."],["https://user:pw@images.example.test/a.png","Image addresses cannot contain a user name or password."],["https://198.51.100.4/a.png","Image addresses must use a host name, not an IP address."],["https://cdn.example.org/a.png","Images from this address are not allowed."]]){
  await page.locator('[data-rich-field="image-url-url"]').fill(input);
  await page.locator('[data-rich-field="image-url-alt"]').fill("x");
  await page.locator('[data-rich-action="image-url"]').click();
  await expect(status).toHaveText(message);
  await expect(page.locator('[data-rich-control="image-url"]')).toHaveAttribute("open","");
 }
 const undo=await page.evaluate(()=>window.urlEditor.view().undoDepth);
 expect(undo).toBe(0);expect(network).toEqual([]);
});
