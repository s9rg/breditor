import {test,expect} from "@playwright/test";
import {fileURLToPath} from "node:url";
import {crc32,deflateSync} from "node:zlib";
import {rolldown} from "rolldown";

const cdn="https://renditions.example.com",denied="https://denied.example.com";
const widths=[384,620,768,1232];
const fallback=960;

function png(width){
 const height=width/2,header=Buffer.alloc(13);
 header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;
 const chunk=(name,data)=>{
  const fields=Buffer.alloc(data.length+12);
  fields.writeUInt32BE(data.length);fields.write(name,4);data.copy(fields,8);
  fields.writeUInt32BE(crc32(fields.subarray(4,-4)),fields.length-4);
  return fields;
 };
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",header),
  chunk("IDAT",deflateSync(Buffer.alloc(height*(width*3+1)))),chunk("IEND",Buffer.alloc(0))]);
}

const raster=new Map([...widths,fallback].map(width=>[width,png(width)]));
const entries={
 static:"../../packages/breditor-editor/src/static_document.ts",
 interchange:"../../packages/breditor-interchange/src/index.ts",
};
const bundles=new Map();

test.beforeAll(async()=>{
 for(const [name,entry] of Object.entries(entries)){
  const bundle=await rolldown({input:fileURLToPath(new URL(entry,import.meta.url)),platform:"browser",logLevel:"silent"});
  try{bundles.set(name,(await bundle.generate({format:"esm"})).output[0].code);}finally{await bundle.close();}
 }
});

async function publish(page,path){
 for(const [name,body] of bundles)await page.route("**/responsive-"+name+".js",route=>route.fulfill({body,contentType:"text/javascript"}));
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 return page.evaluate(async({path,cdn,denied,widths,fallback})=>{
  const [api,{renderStaticDocumentWithReport},{createRichInterchange,exportHtmlPage,exportRootSetHtml}]=await Promise.all([
   import("/rich.js"),import("/responsive-static.js"),import("/responsive-interchange.js"),
  ]);
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,JSON.stringify({
   format:"breditor/profile-bootstrap",formatVersion:11,schema:{name:"example/responsive-images",version:6},extensions:[],
  }));
  const {schema,schemaFingerprint}=profile.descriptor();
  const paragraph=(id,text)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:[{kind:"text",text,formats:[]}]});
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"publication"},children:[
   paragraph("before","Before"),
   {kind:"element",type:"breditor/image",entityId:null,properties:{"breditor/block-id":"figure","breditor/image-id":"image",
    "breditor/asset-id":"chart","breditor/asset-generation":"sealed","breditor/decorative":false,
    "breditor/alt-text":"Quarterly chart","breditor/width":600,"breditor/height":300},children:[]},
   paragraph("after","After"),
  ]};
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"
   ?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const owner=profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root:canonical(root)}));
  try{
   const before=owner.checkpointJson(),document=owner.documentJson(),clipboard=owner.copyWholeDocument().structuredJson;
   const url=(origin,name)=>origin+"/"+path+"/"+name;
   const original=url(cdn,fallback+".png");
   const allowed=widths.map(width=>({url:url(cdn,width+".png")+"?v=sealed&fit=original",width}));
   const rejected=[
    {url:url(denied,"denied.png"),width:widths[0]},
    {url:url(cdn,"image.png,forged.png"),width:widths[1]},
    {url:url(cdn,"invalid width.png"),width:widths[2]},
    {url:"https://name:password@renditions.example.com/forbidden.png",width:widths[3]},
    {url:"javascript:void(0)",width:widths[3]},
   ];
   const checks=[],bindings=[];
   const imageRenditions={
    resolve(binding){bindings.push([binding.asset,binding.generation,binding.image??null]);return {candidates:[...rejected,...allowed.slice().reverse(),{url:url(cdn,"duplicate.png"),width:widths[0]}]};},
    allowUrl(candidate,binding){checks.push(candidate);return candidate.startsWith(cdn+"/")&&binding.asset==="chart"&&binding.generation==="sealed";},
   };
   const options={exportImage:()=>original,imageRenditions};
   const staticResult=renderStaticDocumentWithReport(document,{resolveAsset:()=>original,imageRenditions});
   const get=result=>{if(!result.ok)throw Error(result.error);return result.value;};
   const adapter=createRichInterchange(owner,options);
   const fragment=get(adapter.exportHtml(clipboard));
   const html=get(exportHtmlPage(owner,clipboard,{title:"Publication"},options));
   const set=get(exportRootSetHtml(owner,[{id:"main",clipboardJson:clipboard}],options));
   const deniedPolicy={...imageRenditions,allowUrl:()=>false};
   const staticFallback=renderStaticDocumentWithReport(document,{resolveAsset:()=>original,imageRenditions:deniedPolicy});
   const htmlFallback=get(createRichInterchange(owner,{...options,imageRenditions:deniedPolicy}).exportHtml(clipboard));
   const failedLookup=get(createRichInterchange(owner,{...options,imageRenditions:{...imageRenditions,resolve:()=>{throw Error("offline");}}}).exportHtml(clipboard));
   const markdown=get(adapter.exportMarkdown(clipboard));
   return {staticHtml:staticResult.html,fragment,html,set,staticFallback:staticFallback.html,htmlFallback,failedLookup,markdown,bindings,checks,
    allowed,original,unchanged:owner.checkpointJson()===before&&owner.documentJson()===document};
  }finally{owner.dispose();profile.dispose();}
 },{path,cdn,denied,widths,fallback});
}

const css="<style>body,figure{margin:0}img{display:block;max-width:100%;height:auto}</style>";
async function viewPublication(page,body,requestLog){
 await page.route("**/published.html",route=>route.fulfill({contentType:"text/html",body:body.startsWith("<!doctype")?body.replace("</head>",css+"</head>"):
  "<!doctype html><html><head><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">"+css+"</head><body>"+body+"</body></html>"}));
 for(const origin of [cdn,denied])await page.route(origin+"/**",route=>{
  const url=new URL(route.request().url());
  requestLog.push(url.href);
  const body=url.origin===cdn?raster.get(Number(url.pathname.split("/").at(-1).replace(".png",""))):undefined;
  return body?route.fulfill({contentType:"image/png",body}):route.abort();
 });
 await page.goto("/published.html");
 return page.locator("img");
}

for(const [width,dpr,selected] of [[360,1,384],[360,2,768],[900,1,620],[900,2,1232]]){
 test.describe("responsive publication at "+width+" CSS pixels and DPR "+dpr,()=>{
  test.use({viewport:{width,height:720},deviceScaleFactor:dpr});
  test("browser selects the approved native-width rendition",async({page})=>{
   const published=await publish(page,"responsive-"+width+"-"+dpr),requests=[];
   expect(published.unchanged).toBe(true);
   expect(published.bindings.slice(0,4)).toEqual([["chart","sealed","image"],["chart","sealed",null],["chart","sealed",null],["chart","sealed",null]]);
   expect(published.checks).toContain(denied+"/responsive-"+width+"-"+dpr+"/denied.png");
   expect(published.checks.filter(url=>url.includes("forbidden")||url.includes("forged")||url.includes("invalid")||url.includes("duplicate"))).toEqual([]);
   expect(published.markdown).not.toContain("srcset");
   expect(published.html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">');
   const srcset=published.allowed.map(({url,width})=>url+" "+width+"w").join(", ");
   for(const body of [published.staticHtml,published.fragment,published.html,published.set])
    expect(body).toContain('srcset="'+srcset.replaceAll("&","&amp;")+'" sizes="(max-width: 600px) 100vw, 600px"');
   const img=await viewPublication(page,width===360?published.html:published.staticHtml,requests);
   expect(await page.evaluate(()=>[innerWidth,devicePixelRatio])).toEqual([width,dpr]);
   const expected=published.allowed.find(candidate=>candidate.width===selected).url;
   await expect.poll(()=>img.evaluate(node=>node.complete&&node.naturalWidth?node.currentSrc:null)).toBe(expected);
   await expect(img).toHaveAttribute("src",published.original);
   await expect(img).toHaveAttribute("srcset",srcset);
   await expect(img).toHaveAttribute("alt","Quarterly chart");
   const box=await img.boundingBox();
   expect(box.width).toBeCloseTo(Math.min(width,600),2);
   expect(box.height).toBeCloseTo(Math.min(width,600)/2,1);
   expect(requests).toEqual([expected]);
  });
 });
}

test("denied or unavailable renditions keep the original URL, layout and alternative text",async({page})=>{
 const published=await publish(page,"fallback"),requests=[];
 expect(published.staticFallback).not.toContain("srcset");
 expect(published.htmlFallback).not.toContain("srcset");
 expect(published.failedLookup).toBe(published.htmlFallback);
 const img=await viewPublication(page,published.htmlFallback,requests);
 await expect.poll(()=>img.evaluate(node=>node.complete&&node.naturalWidth?node.currentSrc:null)).toBe(published.original);
 await expect(img).toHaveAttribute("width","600");
 await expect(img).toHaveAttribute("height","300");
 await expect(img).toHaveAttribute("alt","Quarterly chart");
 expect(requests).toEqual([published.original]);
});
