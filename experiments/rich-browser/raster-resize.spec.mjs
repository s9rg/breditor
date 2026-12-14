import {expect,test} from "@playwright/test";
import {fileURLToPath} from "node:url";
import {crc32,deflateSync} from "node:zlib";
import {rolldown} from "rolldown";

const cdn="https://resize-fixture.example.test";
const denied="https://denied-resize.example.test";
const alt="Original color chart";
const entries={
 editor:fileURLToPath(new URL("../../packages/breditor-editor/src/index.ts",import.meta.url)),
 interchange:fileURLToPath(new URL("../../packages/breditor-interchange/src/index.ts",import.meta.url)),
};
const bundles=new Map();

test.use({deviceScaleFactor:1});

test.beforeAll(async()=>{
 const wasm="@breditor/experimental-rich-content/wasm";
 for(const [name,input] of Object.entries(entries)){
  const bundle=await rolldown({input,external:[wasm],platform:"browser",logLevel:"silent"});
  try{bundles.set(name,(await bundle.generate({format:"esm",paths:{[wasm]:"/wasm.js"}})).output[0].code);}finally{await bundle.close();}
 }
});

async function start(page){
 await page.goto("/");
 await expect(page.locator("#status")).toHaveText("Ready");
}

test("local optimization scales two admitted variants for live and static display across exact restore",async({page,browser},info)=>{
 await page.setViewportSize({width:300,height:600});
 for(const [name,body] of bundles)await page.route("**/resize-"+name+".js",route=>route.fulfill({body,contentType:"text/javascript"}));
 await start(page);
 const fixture=await page.evaluate(async({cdn,denied,alt})=>{
  const [api,{exportHtmlPage}]=await Promise.all([import("/resize-editor.js"),import("/resize-interchange.js")]);
  const canvas=document.createElement("canvas");canvas.width=960;canvas.height=480;
  const ctx=canvas.getContext("2d"),pixels=ctx.createImageData(canvas.width,canvas.height);
  let seed=17;
  for(let i=0;i<pixels.data.length;i+=4){
   seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;
   pixels.data.set([seed&255,(seed>>>8)&255,(seed>>>16)&255,255],i);
  }
  ctx.putImageData(pixels,0,0);
  ctx.fillStyle="#133d99";ctx.fillRect(0,0,96,96);ctx.clearRect(96,0,96,96);
  const original=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
  canvas.width=0;canvas.height=0;
  const pinned=await api.inspectRichRaster(original);
  const result=await api.resizeRichRaster(original,{originalAsset:pinned.asset,widths:[640,320,960]});
  const repeat=await api.resizeRichRaster(original,{originalAsset:pinned.asset,widths:[320,640]});
  const variants=result.renditions;
  const sample=async(item,x)=>{
   const image=await createImageBitmap(item.blob),one=document.createElement("canvas");one.width=1;one.height=1;
   const context=one.getContext("2d");
   try{context.drawImage(image,x,10,1,1,0,0,1,1);return Array.from(context.getImageData(0,0,1,1).data);}
   finally{image.close();}
  };
  const observations=await Promise.all(variants.map(async item=>({
   asset:item.asset,width:item.width,height:item.height,bytes:item.bytes,mime:item.mime,
   pixel:await sample(item,10),transparent:await sample(item,item.width/8),
  })));
  const host=document.createElement("main");host.id="resize-test";document.body.append(host);
  let store=await api.RichAssetStore.open("resize-proof"),editor,mode="approved";
  const variantsByUrl=new Map(variants.map(item=>[cdn+"/"+item.width+".png",item]));
  const urls=new Map(),loads=[];
  const approved=variants.map(({width,asset})=>({width,url:cdn+"/"+width+".png",expectedAsset:asset}));
  const resolveAsset=async binding=>{
   const retained=await store.blob(binding.asset);
   if(!retained)return undefined;
   const candidates=mode==="offline"?[]:mode==="denied"?approved.map(item=>({...item,url:denied+"/"+item.width+".png"})):approved;
   const selected=await api.prepareRichRasterRendition(retained,{
    originalAsset:binding.asset,requestedWidth:Math.min(640,innerWidth),candidates,
    limits:{maxFileBytes:original.size},allowUrl:url=>variantsByUrl.has(url),
    load:({url})=>{
     loads.push(url);
     const blob=mode==="oversized"?new Blob([new Uint8Array(original.size+1)],{type:"image/png"}):variantsByUrl.get(url).blob;
     return {url,blob};
    },
   });
   if(selected.kind==="original")return store.resolve(binding.asset);
   let url=urls.get(selected.raster.asset);
   if(!url){url=URL.createObjectURL(selected.raster.blob);urls.set(selected.raster.asset,url);}
   return url;
  };
  const opening={host,richLanguage:4,resolveAsset};
  editor=await api.openLocalEditor({...opening,initial:{kind:"empty",documentId:"resize",blockId:"body"}});
  const [admitted]=await editor.insertImageFiles(store,[new File([original],"chart.png",{type:"image/png"})],{parent:{kind:"document"},before:null});
  const image=JSON.parse(editor.view().documentJson).root.children.find(node=>node.type==="breditor/image").properties;
  editor.execute({kind:"setImageAlt",data:{image:image["breditor/image-id"],alt:{kind:"description",text:alt}}});
  const doc=editor.view().documentJson,checkpoint=editor.checkpointJson();
  const matches=binding=>binding.asset===admitted.asset&&binding.generation===image["breditor/asset-generation"];
  const resolveAssetUrl=binding=>matches(binding)?cdn+"/original.png":undefined;
  const imageRenditions={resolve:()=>({candidates:[{url:denied+"/small.png",width:100},...approved],displayWidth:640}),
   allowUrl:(url,binding)=>matches(binding)&&variantsByUrl.has(url)};
  const staticHtml=api.renderStaticDocument(doc,{resolveAsset:resolveAssetUrl,imageRenditions});
  const profile=await api.createLocalProfileV4(),headless=profile.restoreEditor(checkpoint);
  let interchangeHtml;
  try{
   const exported=exportHtmlPage(headless,headless.copyWholeDocument().structuredJson,{title:"Rendition proof"},
    {exportImage:resolveAssetUrl,imageRenditions});
   if(!exported.ok||headless.checkpointJson()!==checkpoint)throw Error("Semantic export did not preserve the native source");
   interchangeHtml=exported.value;
  }finally{headless.dispose();profile.dispose();}
  window.resizeProof={
   refresh(next){mode=next;editor.refreshAssets();},
   async reopen(){
    editor.dispose();store.close();
    store=await api.RichAssetStore.openRetained("resize-proof");mode="offline";
    editor=await api.openLocalEditor({...opening,initial:{kind:"checkpoint",checkpointJson:checkpoint}});
    const retained=await store.blob(admitted.asset);
    return {same:editor.checkpointJson()===checkpoint&&editor.view().documentJson===doc,
     assets:(await store.list()).map(item=>item.asset),original:(await api.inspectRichRaster(retained)).asset};
   },
   state(){return {loads:[...loads],same:editor.checkpointJson()===checkpoint&&editor.view().documentJson===doc};},
   close(){editor.dispose();store.close();for(const url of urls.values())URL.revokeObjectURL(url);},
  };
  const base64=async blob=>{
   const bytes=new Uint8Array(await blob.arrayBuffer());let binary="";
   for(let at=0;at<bytes.length;at+=8192)binary+=String.fromCharCode(...bytes.subarray(at,at+8192));
   return btoa(binary);
  };
  return {asset:admitted.asset,original:pinned.asset,sourceBytes:original.size,observations,repeat:repeat.renditions.map(item=>item.asset),staticHtml,interchangeHtml,
   resources:Object.fromEntries(await Promise.all([[cdn+"/original.png",pinned],...variantsByUrl].map(async([url,item])=>[url,await base64(item.blob)])))};
 },{cdn,denied,alt});
 expect(fixture.asset).toBe(fixture.original);
 expect(fixture.observations.map(({width,height,mime})=>[width,height,mime])).toEqual([[320,160,"image/png"],[640,320,"image/png"]]);
 expect(fixture.observations.map(item=>item.asset)).toEqual(fixture.repeat);
 expect(fixture.observations[0].bytes).toBeLessThan(fixture.observations[1].bytes);
 expect(fixture.observations[1].bytes).toBeLessThan(fixture.sourceBytes);
 for(const item of fixture.observations){
  expect(item.pixel).toEqual([19,61,153,255]);
  expect(item.transparent).toEqual([0,0,0,0]);
 }
 const live=page.locator("#resize-test").getByRole("img",{name:alt});
 const liveWidth=width=>expect.poll(()=>live.evaluate(image=>[image.naturalWidth,image.naturalHeight])).toEqual([width,width/2]);
 await liveWidth(320);
 await page.setViewportSize({width:600,height:600});
 await page.evaluate(()=>window.resizeProof.refresh("approved"));
 await liveWidth(640);
 const before=await page.evaluate(()=>window.resizeProof.state());
 await page.evaluate(()=>window.resizeProof.refresh("denied"));
 await liveWidth(960);
 expect((await page.evaluate(()=>window.resizeProof.state())).loads).toEqual(before.loads);
 await page.evaluate(()=>window.resizeProof.refresh("oversized"));
 await expect.poll(async()=>(await page.evaluate(()=>window.resizeProof.state())).loads.length).toBe(before.loads.length+1);
 await liveWidth(960);
 expect(await page.evaluate(()=>window.resizeProof.reopen())).toEqual({same:true,assets:[fixture.original],original:fixture.original});
 await liveWidth(960);
 await page.evaluate(()=>window.resizeProof.refresh("approved"));
 await liveWidth(640);
 expect((await page.evaluate(()=>window.resizeProof.state())).same).toBe(true);

 for(const html of [fixture.staticHtml,fixture.interchangeHtml]){
  expect(html).not.toContain(denied);
  for(const [viewport,chosen] of [[300,320],[600,640]]){
   const publication=await page.context().newPage(),requests=[];
   try{
    await publication.setViewportSize({width:viewport,height:600});
    await publication.route(/https?:\/\//,route=>{
     const url=route.request().url(),base64=fixture.resources[url];requests.push(url);
     return base64?route.fulfill({body:Buffer.from(base64,"base64"),contentType:"image/png"}):route.abort();
    });
    await publication.setContent(html);
    expect(await publication.evaluate(()=>[innerWidth,devicePixelRatio])).toEqual([viewport,1]);
    const image=publication.getByRole("img",{name:alt});
    await expect.poll(()=>image.evaluate(bitmap=>[bitmap.currentSrc,bitmap.complete,bitmap.naturalWidth>0]))
     .toEqual([cdn+"/"+chosen+".png",true,true]);
    expect(requests).toContain(cdn+"/"+chosen+".png");
    expect(requests.every(url=>Object.hasOwn(fixture.resources,url))).toBe(true);
   }finally{await publication.close();}
  }
 }
 await page.evaluate(()=>window.resizeProof.close());
 await info.attach("local-raster-resize",{contentType:"application/json",body:JSON.stringify({
  browser:browser.version(),original:{asset:fixture.original,bytes:fixture.sourceBytes},renditions:fixture.observations,publishers:["editor/static","interchange"],
 })});
});

function animatedPng(){
 const width=64,height=32,header=Buffer.alloc(13),control=Buffer.alloc(8);
 header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=6;
 control.writeUInt32BE(2);
 const chunk=(name,data)=>{
  const out=Buffer.alloc(data.length+12);
  out.writeUInt32BE(data.length);out.write(name,4);data.copy(out,8);
  out.writeUInt32BE(crc32(out.subarray(4,-4)),out.length-4);
  return out;
 };
 const frame=(sequence)=>{
  const data=Buffer.alloc(26);data.writeUInt32BE(sequence);data.writeUInt32BE(width,4);data.writeUInt32BE(height,8);
  data.writeUInt16BE(1,20);data.writeUInt16BE(2,22);return chunk("fcTL",data);
 };
 const pixels=value=>deflateSync(Buffer.alloc(height*(width*4+1),value));
 const second=Buffer.alloc(4);second.writeUInt32BE(2);
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",header),chunk("acTL",control),
  frame(0),chunk("IDAT",pixels(0)),frame(1),chunk("fdAT",Buffer.concat([second,pixels(1)])),chunk("IEND",Buffer.alloc(0))]).toString("base64");
}

test("the local encoder preserves original fallbacks for animation, invalid output, and cancellation",async({page})=>{
 await start(page);
 // Two 64×32 lossless WebP frames, one red and one blue.
 const animatedWebp="UklGRpAAAABXRUJQVlA4WAoAAAACAAAAPwAAHwAAQU5JTQYAAAD/////AABBTk1GLgAAAAAAAAAAAD8AAB8AAGQAAAJWUDhMFQAAAC8/wAcABxD9j/4HgITw/7wa0f/UBwBBTk1GLgAAAAAAAAAAAD8AAB8AAGQAAABWUDhMFQAAAC8/wAcABxDR//4HgITw/7wa0f/UBwA=";
 const result=await page.evaluate(async ({png,webp})=>{
  const api=await import("/rich.js"),base=HTMLCanvasElement.prototype.toBlob;
  const build=async(width,height,mime="image/png")=>{
   const canvas=document.createElement("canvas");canvas.width=width;canvas.height=height;
   const context=canvas.getContext("2d");context.fillStyle="royalblue";context.fillRect(0,0,width,height);
   return new Promise(resolve=>base.call(canvas,resolve,mime));
  };
  const original=await build(400,200),small=await build(2,2);
  const metadata=await api.inspectRichRaster(original);
  const options={originalAsset:metadata.asset,widths:[200]};
  const jpeg=await api.inspectRichRaster(await build(400,200,"image/jpeg"));
  const jpegResize=await api.resizeRichRaster(jpeg.blob,{originalAsset:jpeg.asset,widths:[40]});
  const fails=async operation=>{try{await operation();return "accepted";}catch(error){return typeof error.code==="string"?error.code:error.name;}};
  const rejects=await Promise.all([
   fails(()=>api.resizeRichRaster(original,{...options,originalAsset:"sha256:"+"a".repeat(64)})),
   fails(()=>api.resizeRichRaster(original,{...options,widths:[200,200]})),
   fails(()=>api.resizeRichRaster(original,{...options,limits:{maxFileBytes:1}})),
   fails(()=>api.resizeRichRaster(new Blob([original],{type:"image/gif"}),options)),
  ]);
  const unscaled=await api.resizeRichRaster(original,{...options,widths:[400,500]});
  const byteBudget=await api.resizeRichRaster(original,{...options,limits:{maxStoredBytes:1}});
  const animations=await Promise.all([[png,"image/png"],[webp,"image/webp"]].map(([encoded,type])=>
   api.inspectRichRaster(new Blob([Uint8Array.from(atob(encoded),character=>character.charCodeAt(0))],{type}))));
  let encoderCalls=0;
  try{
   HTMLCanvasElement.prototype.toBlob=function(callback){encoderCalls++;callback(small);};
   const skipped=await Promise.all(animations.map(item=>api.resizeRichRaster(item.blob,{originalAsset:item.asset,widths:[32]})));
   const animationEncoded=encoderCalls;
   const wrongDimensions=await api.resizeRichRaster(original,options);
   const expectedCalls=encoderCalls;
   HTMLCanvasElement.prototype.toBlob=function(callback){callback(original);};
   const sameBytes=await api.resizeRichRaster(original,options);
   const aborter=new AbortController();
   let finish,started;
   const inEncoder=new Promise(resolve=>{started=resolve;});
   HTMLCanvasElement.prototype.toBlob=function(callback){finish=callback;started();};
   const pending=fails(()=>api.resizeRichRaster(original,{...options,signal:aborter.signal}));
   await inEncoder;aborter.abort();
   const cancelled=await pending;finish(small);
   return {rejects,unscaled:unscaled.renditions.length,byteBudget:byteBudget.renditions.length,animationEncoded,animationKept:skipped.every((item,index)=>item.originalAsset===animations[index].asset),
    animatedVariants:skipped.map(item=>item.renditions.length),jpegResize:jpegResize.renditions.map(item=>[item.mime,item.width,item.height,item.bytes<jpeg.bytes]),
    wrongDimensions:wrongDimensions.renditions.length,expectedCalls,sameBytes:sameBytes.renditions.length,cancelled};
  }finally{HTMLCanvasElement.prototype.toBlob=base;}
 },{png:animatedPng(),webp:animatedWebp});
 expect(result).toEqual({rejects:["integrity","RangeError","asset_backup_raster","asset_backup_raster"],
  unscaled:0,byteBudget:0,animationEncoded:0,animationKept:true,animatedVariants:[0,0],jpegResize:[["image/png",40,20,true]],wrongDimensions:0,expectedCalls:1,sameBytes:0,cancelled:"AbortError"});
});
