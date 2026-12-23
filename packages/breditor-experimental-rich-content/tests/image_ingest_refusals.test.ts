// @vitest-environment node
// Typed client raster ingest refusals (docs/SUPPORTED_LIMITS.md#images): paste, drop, file selection and image
// replacement admit files through RichAssetStore.ingest, and every refusal is a RichImageIngestError with a stable
// reason, a `breditor_rich.image_ingest.<reason>` code and a catalog string. Each limit is checked at the limit and
// one past it.
import {IDBFactory,IDBObjectStore} from "fake-indexeddb";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {admitRaster} from "../src/assets/admit_raster.js";
import {RichImageIngestError,type RichImageIngestRefusal} from "../src/assets/ingest_error.js";
import {richImageUrlIngestRefusal} from "../src/assets/image_url.js";
import {insertImageFiles} from "../src/assets/insert_image_files.js";
import {RichAssetStore} from "../src/assets/store.js";
import {defaultAssetLimits} from "../src/assets/types.js";
import {defaultRichUi,resolveRichUi} from "../src/ui_locale.js";
import {richImageIngestUiStringsEn} from "../src/ui_locale_image_ingest.js";
import {gifBytes,stillGif} from "./gif_fixture.js";
import {insertSharedImageFiles} from "../../breditor-collaboration/src/insert_image_files.js";
import uiDe from "../../breditor-editor/src/locales/de.js";
import uiAr from "../../breditor-editor/src/locales/ar.js";
import uiEs from "../../breditor-editor/src/locales/es.js";
import uiFr from "../../breditor-editor/src/locales/fr.js";
import uiUk from "../../breditor-editor/src/locales/uk.js";

const blob=(bytes:Uint8Array,type="image/gif")=>new Blob([bytes],{type});
let failDecode=false;
const stores:RichAssetStore[]=[];
async function refusal(work:Promise<unknown>):Promise<RichImageIngestError>{
 try{await work;}catch(error){expect(error).toBeInstanceOf(RichImageIngestError);return error as RichImageIngestError;}
 throw Error("expected a typed ingest refusal");
}
function expectReason(error:RichImageIngestError,reason:RichImageIngestRefusal):void{
 expect(error).toMatchObject({name:"RichImageIngestError",reason,code:`breditor_rich.image_ingest.${reason}`});
}

beforeEach(()=>{
 failDecode=false;
 vi.stubGlobal("indexedDB",new IDBFactory());
 const urls=new Map<string,Blob>();let next=0;
 // Node has no image decoder: the stub reports the GIF logical screen, or fails when asked to.
 vi.stubGlobal("Image",class {
  src="";naturalWidth=0;naturalHeight=0;
  async decode(){
   const source=urls.get(this.src);if(!source||failDecode)throw Error("decode failed");const bytes=new Uint8Array(await source.arrayBuffer());
   this.naturalWidth=bytes[6]!|(bytes[7]!<<8);this.naturalHeight=bytes[8]!|(bytes[9]!<<8);
  }
 });
 vi.stubGlobal("URL",Object.assign(class extends URL {},{createObjectURL:(value:Blob)=>{const id=`blob:ingest-test/${next++}`;urls.set(id,value);return id;},revokeObjectURL:(id:string)=>{urls.delete(id);}}));
});
afterEach(()=>{for(const store of stores.splice(0))store.close();vi.unstubAllGlobals();});

describe("resolving a just-ingested asset",()=>{
 it("serves the admitted bytes without reading the payload back, and nothing once the record is gone",async()=>{
  const bytes=stillGif(),store=await RichAssetStore.open("ingest-resolve");stores.push(store);
  const saved=await store.ingest(blob(bytes));
  const get=vi.spyOn(IDBObjectStore.prototype,"get");
  const url=await store.resolve(saved.asset);
  expect(get).not.toHaveBeenCalled();
  const image=new Image();image.src=url!;await image.decode();
  expect([image.naturalWidth,image.naturalHeight]).toEqual([bytes[6]!|(bytes[7]!<<8),bytes[8]!|(bytes[9]!<<8)]);
  expect(await store.resolve(saved.asset)).toBe(url);
  get.mockRestore();
  // The record removed by another connection: the first resolve after ingest finds nothing, as a read would.
  const other=await RichAssetStore.open("ingest-resolve-gone");stores.push(other);
  const gone=await other.ingest(blob(bytes));
  await new Promise<void>((resolve,reject)=>{const open=indexedDB.open("ingest-resolve-gone");open.onerror=()=>reject(open.error);
   open.onsuccess=()=>{const db=open.result,tx=db.transaction("assets","readwrite");tx.objectStore("assets").delete(gone.asset);tx.oncomplete=()=>{db.close();resolve();};tx.onerror=()=>reject(tx.error);};});
  expect(await other.resolve(gone.asset)).toBeUndefined();
 });
});

describe("typed raster ingest refusals",()=>{
 it("size: an empty file or one byte past the encoded budget",async()=>{
  const bytes=stillGif();
  await expect(admitRaster(blob(bytes),{...defaultAssetLimits,maxFileBytes:bytes.length})).resolves.toMatchObject({mime:"image/gif"});
  expectReason(await refusal(admitRaster(blob(bytes),{...defaultAssetLimits,maxFileBytes:bytes.length-1})),"size");
  expectReason(await refusal(admitRaster(blob(new Uint8Array()),defaultAssetLimits)),"size");
 });
 it("type: bytes that are no admitted raster, or a declared type that differs from the bytes",async()=>{
  const text=await refusal(admitRaster(blob(new TextEncoder().encode("not an image"),"text/plain"),defaultAssetLimits));
  expectReason(text,"type");expect(text.message).toBe("Only valid PNG, JPEG, GIF and WebP raster files are supported");
  expectReason(await refusal(admitRaster(blob(stillGif(),"image/png"),defaultAssetLimits)),"type");
 });
 it("dimensions: width, pixels and GIF frame budgets at the limit and one past it",async()=>{
  const wide=(width:number)=>blob(gifBytes({width,height:1,frames:[{width:1,height:1}]}));
  await expect(admitRaster(wide(defaultAssetLimits.maxDimension),defaultAssetLimits)).resolves.toMatchObject({width:defaultAssetLimits.maxDimension});
  expectReason(await refusal(admitRaster(wide(defaultAssetLimits.maxDimension+1),defaultAssetLimits)),"dimensions");
  const square=blob(gifBytes({width:100,height:100,frames:[{width:1,height:1}]}));
  await expect(admitRaster(square,{...defaultAssetLimits,maxPixels:10_000})).resolves.toMatchObject({width:100});
  expectReason(await refusal(admitRaster(square,{...defaultAssetLimits,maxPixels:9_999})),"dimensions");
  const frames=(count:number)=>blob(gifBytes({width:1,height:1,frames:Array.from({length:count},()=>({width:1,height:1}))}));
  await expect(admitRaster(frames(500),defaultAssetLimits)).resolves.toMatchObject({mime:"image/gif"});
  expectReason(await refusal(admitRaster(frames(501),defaultAssetLimits)),"dimensions");
 });
 it("raster: a truncated frame or a browser decode failure",async()=>{
  const bytes=stillGif();
  expectReason(await refusal(admitRaster(blob(bytes.subarray(0,bytes.length-1)),defaultAssetLimits)),"raster");
  failDecode=true;
  const failed=await refusal(admitRaster(blob(bytes),defaultAssetLimits));
  expectReason(failed,"raster");expect(failed.message).toBe("Image decode failed or exceeded its budget");
 });
 it("budget: the store admits bytes up to maxStoredBytes and refuses one more without storing them",async()=>{
  const first=stillGif(),second=gifBytes({width:2,height:1,frames:[{width:2,height:1}]});
  const store=await RichAssetStore.open("ingest-budget",{limits:{maxStoredBytes:first.length+second.length}});stores.push(store);
  await store.ingest(blob(first));await store.ingest(blob(second));
  const third=gifBytes({width:3,height:1,frames:[{width:3,height:1}]});
  expectReason(await refusal(store.ingest(blob(third))),"budget");
  expect(await store.list()).toHaveLength(2);
  // A duplicate of retained bytes needs no new budget.
  await expect(store.ingest(blob(first))).resolves.toMatchObject({bytes:first.length});
 });
 it("count: one insertion admits 1 to 16 files, locally and in a shared editor",async()=>{
  const editor={view:vi.fn(()=>({readOnly:false,readOnlyRevision:"0"})),execute:vi.fn()},store={ingest:vi.fn()};
  const position={parent:{kind:"document"},before:null} as never;
  const file=new File([stillGif()],"a.gif",{type:"image/gif"});
  expectReason(await refusal(insertImageFiles(editor as never,store as never,[],position)),"count");
  expectReason(await refusal(insertImageFiles(editor as never,store as never,Array.from({length:17},()=>file),position)),"count");
  // The shared facade imports the class through the package entry, so match by its stable fields.
  const core={view:()=>({revision:"1",readOnly:false})},shared={name:"RichImageIngestError",reason:"count",code:"breditor_rich.image_ingest.count"};
  await expect(insertSharedImageFiles(core as never,store,[],{parent:null,before:null},"1")).rejects.toMatchObject(shared);
  await expect(insertSharedImageFiles(core as never,store,Array.from({length:17},()=>file),{parent:null,before:null},"1")).rejects.toMatchObject(shared);
  expect(store.ingest).not.toHaveBeenCalled();expect(editor.execute).not.toHaveBeenCalled();
 });
 it("inserts admitted rasters past 4,096 pixels per side at a display size inside the 1–4,096 domain",async()=>{
  // Ingest admits up to 16,384 pixels per side and 32,000,000 pixels; the native display size admits 1–4,096 per side.
  const rasters=[[16_000,2_000],[16_384,1],[1,16_384],[4_096,4_096],[640,400]] as const;
  const expected=[{width:4096,height:512},{width:4096,height:1},{width:1,height:4096},{width:4096,height:4096},{width:640,height:400}];
  const sizes=(execute:ReturnType<typeof vi.fn>)=>execute.mock.calls.map(([command])=>(command as {data:{blocks?:{size:unknown}[]}}).data.blocks?.[0]?.size);
  const editor={view:vi.fn(()=>({readOnly:false,readOnlyRevision:"0"})),execute:vi.fn()};
  const position={parent:{kind:"document"},before:null} as never;
  for(const [width,height] of rasters){
   const store={ingest:vi.fn(async()=>({asset:"sha256:"+"0".repeat(64),width,height}))};
   await insertImageFiles(editor as never,store as never,[new File([stillGif()],"wide.gif",{type:"image/gif"})],position);
  }
  expect(sizes(editor.execute)).toEqual(expected);
  const dispatched:unknown[]=[];
  const core={view:()=>({revision:"1",readOnly:false}),holdRemotes:()=>()=>{},dispatch:(intent:{commands:{data:{nodes:{properties:Record<string,unknown>}[]}}[]})=>{
   const properties=intent.commands[0]!.data.nodes[0]!.properties;dispatched.push({width:properties["breditor/width"],height:properties["breditor/height"]});
  }};
  for(const [width,height] of rasters){
   const store={ingest:vi.fn(async()=>({asset:"sha256:"+"0".repeat(64),width,height}))};
   await insertSharedImageFiles(core as never,store,[new File([stillGif()],"wide.gif",{type:"image/gif"})],{parent:null,before:null},"1");
  }
  expect(dispatched).toEqual(expected);
 });
 it("keeps size and type meaning when an image URL insertion fails at ingest",()=>{
  expect(richImageUrlIngestRefusal(new RichImageIngestError("size","x"))).toBe("size");
  expect(richImageUrlIngestRefusal(new RichImageIngestError("type","x"))).toBe("type");
  for(const reason of ["dimensions","raster","budget","count"] as const)expect(richImageUrlIngestRefusal(new RichImageIngestError(reason,"x"))).toBe("raster");
  expect(richImageUrlIngestRefusal(Error("plain"))).toBe("raster");
  expect(richImageUrlIngestRefusal(undefined)).toBe("raster");
 });
 it("is described by the catalog in English and every shipped locale",()=>{
  const reasons=["size","type","dimensions","raster","budget","count"] as const;
  const key=(reason:typeof reasons[number])=>`imageIngestRefused${reason[0]!.toUpperCase()}${reason.slice(1)}` as keyof typeof richImageIngestUiStringsEn;
  for(const reason of reasons){
   const error=new RichImageIngestError(reason,"developer text");
   expect(defaultRichUi.describe(error,"x")).toBe(richImageIngestUiStringsEn[key(reason)]);
   for(const catalog of [uiDe,uiFr,uiEs,uiUk,uiAr]){
    const text=resolveRichUi(catalog).describe(error,"x");
    expect(text,`${catalog.lang} ${reason}`).toBe(catalog.strings![key(reason)]);
    expect(text).not.toBe(richImageIngestUiStringsEn[key(reason)]);
   }
  }
 });
});
