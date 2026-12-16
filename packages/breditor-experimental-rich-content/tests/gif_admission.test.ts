// @vitest-environment node
import {createHash} from "node:crypto";
import {IDBFactory} from "fake-indexeddb";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {checkGifFrames,GIF_DECODED_PIXEL_FACTOR,MAX_GIF_FRAMES} from "../src/assets/gif.js";
import {admitRaster} from "../src/assets/admit_raster.js";
import {inspectRichRaster} from "../src/assets/inspect_raster.js";
import {checkRichImageUrlPolicy,loadRichImageUrl,sniffRichRasterMime} from "../src/assets/image_url.js";
import {prepareRichRasterRendition} from "../src/assets/prepare_raster_rendition.js";
import {prepareRichRasterUrl} from "../src/assets/prepare_raster_url.js";
import {resizeRichRaster} from "../src/assets/resize_raster.js";
import {RichAssetStore} from "../src/assets/store.js";
import {defaultAssetLimits} from "../src/assets/types.js";
import {animatedGif,gifBytes,stillGif} from "./gif_fixture.js";
import {importDocx} from "../../breditor-interchange/src/docx_import.js";
import {docx,para,stagingOwner} from "../../breditor-interchange/tests/docx_import_support.js";

const digest=(bytes:Uint8Array)=>`sha256:${createHash("sha256").update(bytes).digest("hex")}`;
const blob=(bytes:Uint8Array,type="image/gif")=>new Blob([bytes],{type});
const refused=async(work:Promise<unknown>)=>{try{await work;}catch(error){return String((error as Error).message);}return "accepted";};
const decodes:{src:string}[]=[];
const stores:RichAssetStore[]=[];

beforeEach(()=>{
 decodes.length=0;
 vi.stubGlobal("indexedDB",new IDBFactory());
 const urls=new Map<string,Blob>();let next=0;
 // Node has no image decoder: the stub reports the logical screen of the decoded first frame.
 vi.stubGlobal("Image",class {
  src="";naturalWidth=0;naturalHeight=0;
  async decode(){
   const source=urls.get(this.src);if(!source)throw Error("unknown object URL");const bytes=new Uint8Array(await source.arrayBuffer());
   decodes.push({src:this.src});
   this.naturalWidth=bytes[6]!|(bytes[7]!<<8);this.naturalHeight=bytes[8]!|(bytes[9]!<<8);
  }
 });
 vi.stubGlobal("URL",Object.assign(class extends URL {},{createObjectURL:(value:Blob)=>{const id=`blob:gif-test/${next++}`;urls.set(id,value);return id;},revokeObjectURL:(id:string)=>{urls.delete(id);}}));
});
afterEach(()=>{for(const store of stores.splice(0))store.close();vi.unstubAllGlobals();});

describe("GIF frame walk",()=>{
 it("admits still and animated GIFs and decodes every frame",()=>{
  expect(checkGifFrames(stillGif(),defaultAssetLimits)).toBe("ok");
  expect(checkGifFrames(animatedGif(),defaultAssetLimits)).toBe("ok");
  expect(checkGifFrames(gifBytes({width:3,height:2,frames:[{width:3,height:2,localPalette:true}],globalPalette:false}),defaultAssetLimits)).toBe("ok");
  // More than 255 bytes of image data spans several sub-blocks.
  expect(checkGifFrames(gifBytes({width:40,height:40,frames:[{width:40,height:40}]}),defaultAssetLimits)).toBe("ok");
 });
 it("refuses every truncation of an animated GIF",()=>{
  const bytes=animatedGif();
  for(let cut=0;cut<bytes.length;cut++)expect([cut,checkGifFrames(bytes.subarray(0,cut),defaultAssetLimits)]).toEqual([cut,"malformed"]);
 });
 it("refuses malformed structure, palettes, frame rectangles and image streams",()=>{
  const bad=[
   gifBytes({width:1,height:1,frames:[]}),
   gifBytes({width:1,height:1,frames:[{width:1,height:1}],trailer:false}),
   gifBytes({width:1,height:1,frames:[{width:1,height:1}],globalPalette:false}),
   gifBytes({width:2,height:2,frames:[{left:1,width:2,height:1}]}),
   gifBytes({width:2,height:2,frames:[{top:2,width:1,height:1}]}),
   gifBytes({width:1,height:1,frames:[{width:0,height:1,pixels:1}]}),
   gifBytes({width:2,height:2,frames:[{width:2,height:2,pixels:3}]}),
   gifBytes({width:1,height:1,frames:[{width:1,height:1,minimumCodeSize:1}]}),
   gifBytes({width:1,height:1,frames:[{width:1,height:1,minimumCodeSize:9}]}),
   gifBytes({width:2,height:1,frames:[{width:2,height:1,pixels:0,codes:[4,7]}]}),
  ];
  for(const [index,bytes] of bad.entries())expect([index,checkGifFrames(bytes,defaultAssetLimits)]).toEqual([index,"malformed"]);
  const unknownBlock=stillGif();unknownBlock[unknownBlock.length-1]=0x00;
  expect(checkGifFrames(unknownBlock,defaultAssetLimits)).toBe("malformed");
  expect(checkGifFrames(new TextEncoder().encode("GIF89b\x01\x00\x01\x00\x00\x00\x00;"),defaultAssetLimits)).toBe("malformed");
 });
 it("refuses frame bombs by frame count and by composited decoded pixels",()=>{
  const frames=(count:number)=>Array.from({length:count},()=>({width:1,height:1}));
  expect(checkGifFrames(gifBytes({width:1,height:1,frames:frames(MAX_GIF_FRAMES)}),defaultAssetLimits)).toBe("ok");
  expect(checkGifFrames(gifBytes({width:1,height:1,frames:frames(MAX_GIF_FRAMES+1)}),defaultAssetLimits)).toBe("budget");
  // 16 000 × 2 000 = 32 M composited pixels per frame: four fit 4 × maxPixels, five do not.
  const screen=16_000*2_000;
  expect(screen*4).toBeLessThanOrEqual(GIF_DECODED_PIXEL_FACTOR*defaultAssetLimits.maxPixels);
  expect(checkGifFrames(gifBytes({width:16_000,height:2_000,frames:frames(4)}),defaultAssetLimits)).toBe("ok");
  expect(checkGifFrames(gifBytes({width:16_000,height:2_000,frames:frames(5)}),defaultAssetLimits)).toBe("budget");
  // A host-tightened pixel limit tightens the composited budget too.
  expect(checkGifFrames(gifBytes({width:10,height:10,frames:frames(5)}),{...defaultAssetLimits,maxPixels:100})).toBe("budget");
 });
});

describe("GIF raster admission",()=>{
 it("stores the original animated bytes under their digest and the logical screen size",async()=>{
  const bytes=animatedGif(),admitted=await admitRaster(blob(bytes),defaultAssetLimits);
  expect(admitted).toMatchObject({mime:"image/gif",width:2,height:2,asset:digest(bytes)});
  expect(new Uint8Array(admitted.payload)).toEqual(bytes);
  expect(new Uint8Array(await admitted.blob.arrayBuffer())).toEqual(bytes);
  expect(decodes).toHaveLength(1);
  const inspected=await inspectRichRaster(blob(stillGif()));
  expect(inspected).toMatchObject({mime:"image/gif",width:1,height:1,bytes:stillGif().length});
 });
 it("refuses oversized, mismatched, malformed, truncated and frame-bomb GIFs before the browser decodes them",async()=>{
  const bytes=animatedGif();
  expect(await refused(admitRaster(blob(bytes),{...defaultAssetLimits,maxFileBytes:bytes.length-1}))).toMatch(/encoded file budget/);
  expect(await refused(admitRaster(blob(bytes,"image/png"),defaultAssetLimits))).toMatch(/MIME/);
  expect(await refused(admitRaster(blob(gifBytes({width:20_000,height:1,frames:[{width:1,height:1}]})),defaultAssetLimits))).toMatch(/dimension budget/);
  expect(await refused(admitRaster(blob(gifBytes({width:100,height:100,frames:[{width:1,height:1}]})),{...defaultAssetLimits,maxPixels:9_999}))).toMatch(/dimension budget/);
  expect(await refused(admitRaster(blob(bytes.subarray(0,bytes.length-1)),defaultAssetLimits))).toMatch(/decode failed/);
  expect(await refused(admitRaster(blob(gifBytes({width:2,height:2,frames:[{width:2,height:2,pixels:1}]})),defaultAssetLimits))).toMatch(/decode failed/);
  const bomb=gifBytes({width:1,height:1,frames:Array.from({length:MAX_GIF_FRAMES+1},()=>({width:1,height:1}))});
  expect(await refused(admitRaster(blob(bomb),defaultAssetLimits))).toMatch(/dimension budget/);
  expect(decodes).toHaveLength(0);
  expect(await refused(inspectRichRaster(blob(bomb)))).toMatch(/ordinary image admission/);
 });
 it("ingests pasted or dropped GIF files into the durable asset store with their original bytes",async()=>{
  const store=await RichAssetStore.open("gif-admission");stores.push(store);
  const bytes=animatedGif(),file=new File([bytes],"party.gif",{type:"image/gif"});
  const info=await store.ingest(file);
  expect(info).toMatchObject({asset:digest(bytes),mime:"image/gif",bytes:bytes.length,width:2,height:2,status:"pending"});
  expect(new Uint8Array(await (await store.blob(info.asset))!.arrayBuffer())).toEqual(bytes);
  // A repeated paste reuses the retained record (its archive metadata admits GIF).
  await expect(store.ingest(new File([bytes],"again.gif",{type:"image/gif"}))).resolves.toMatchObject({asset:info.asset,mime:"image/gif"});
  const uploaded:Uint8Array[]=[];
  await store.flush(async(asset,payload)=>{expect(asset).toMatchObject({mime:"image/gif",width:2,height:2});uploaded.push(new Uint8Array(await payload.arrayBuffer()));return "ref:gif";});
  expect(uploaded).toEqual([bytes]);
  await expect(store.ingest(new File([bytes.subarray(0,20)],"cut.gif",{type:"image/gif"}))).rejects.toThrow();
  store.close();stores.splice(0);
  const reopened=await RichAssetStore.open("gif-admission");stores.push(reopened);
  expect(await reopened.get(info.asset)).toMatchObject({mime:"image/gif",bytes:bytes.length,status:"uploaded",storageRef:"ref:gif"});
 });
});

describe("GIF from DOCX import",()=>{
 const imageRun=(id:string,descr:string)=>`<w:r><w:drawing><wp:inline><wp:extent cx="95250" cy="95250"/><wp:docPr id="1" name="P" descr="${descr}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:blipFill><a:blip r:embed="${id}"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
 it("hands embedded GIFs to the host, whose asset store admits valid ones and refuses damaged ones",async()=>{
  const store=await RichAssetStore.open("gif-docx");stores.push(store);
  const bytes=animatedGif(),cut=bytes.subarray(0,bytes.length-4),bomb=gifBytes({width:1,height:1,frames:Array.from({length:MAX_GIF_FRAMES+1},()=>({width:1,height:1}))});
  const body=para(imageRun("rIdA","Dancing"))+para(imageRun("rIdB","Cut"))+para(imageRun("rIdC","Bomb"));
  const parts={body,rels:[["rIdA","image","media/a.gif"],["rIdB","image","media/b.gif"],["rIdC","image","media/c.gif"]] as const,media:{"a.gif":bytes,"b.gif":cut,"c.gif":bomb}};
  const offered:string[]=[],refusals:string[]=[];
  const result=await importDocx(stagingOwner().owner,docx(parts),{async image(image){
   offered.push(image.contentType);
   try{const info=await store.ingest(new Blob([image.bytes as Uint8Array<ArrayBuffer>],{type:image.contentType}));return {asset:info.asset,generation:"docx-1"};}
   catch(error){refusals.push(String((error as Error).message));return undefined;}
  }});
  expect(result.ok).toBe(true);
  expect(offered).toEqual(["image/gif","image/gif","image/gif"]);
  expect(refusals).toEqual([expect.stringMatching(/decode failed/),expect.stringMatching(/dimension budget/)]);
  const stored=await store.list();
  expect(stored.map(info=>[info.asset,info.mime])).toEqual([[digest(bytes),"image/gif"]]);
  const json=JSON.stringify(result);
  expect(json).toContain(digest(bytes));expect(json).toContain("Cut");expect(json).toContain("Bomb");
 });
});

describe("GIF by URL and renditions",()=>{
 const url="https://images.example.com/party.gif";
 it("sniffs and loads declared GIF bytes, refusing a mismatched declaration",async()=>{
  expect(sniffRichRasterMime(stillGif())).toBe("image/gif");
  expect(sniffRichRasterMime(animatedGif())).toBe("image/gif");
  const policy=(type:string)=>checkRichImageUrlPolicy({mode:"fetch",allowUrl:()=>true,load:request=>({url:request.url,blob:blob(animatedGif(),type)})});
  const loaded=await loadRichImageUrl(url,policy("image/gif"));
  expect(loaded.type).toBe("image/gif");expect(new Uint8Array(await loaded.arrayBuffer())).toEqual(animatedGif());
  await expect(loadRichImageUrl(url,policy("image/png"))).rejects.toMatchObject({reason:"type"});
 });
 it("verifies pinned GIF bytes and never loads a rendition for a GIF original",async()=>{
  const bytes=animatedGif(),asset=digest(bytes);
  const load=vi.fn((request:{url:string})=>({url:request.url,blob:blob(bytes)}));
  await expect(prepareRichRasterUrl(url,{allowUrl:()=>true,load,expectedAsset:asset})).resolves.toMatchObject({mime:"image/gif",asset});
  load.mockClear();
  const result=await prepareRichRasterRendition(blob(bytes),{originalAsset:asset,requestedWidth:1,allowUrl:()=>true,load,
   candidates:[{width:1,url:"https://images.example.com/party-1.png",expectedAsset:digest(new Uint8Array([1]))}]});
  expect(result).toMatchObject({kind:"original",reason:"no-rendition",originalAsset:asset,raster:{mime:"image/gif"}});
  expect(load).not.toHaveBeenCalled();
 });
 it("never re-encodes a GIF into smaller renditions",async()=>{
  const bytes=gifBytes({width:8,height:4,frames:[{width:8,height:4},{width:2,height:2}]});
  const createElement=vi.fn();vi.stubGlobal("document",{createElement});
  const result=await resizeRichRaster(blob(bytes),{originalAsset:digest(bytes),widths:[2,4]});
  expect(result).toEqual({originalAsset:digest(bytes),renditions:[]});
  expect(createElement).not.toHaveBeenCalled();
 });
});
