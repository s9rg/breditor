// @vitest-environment node
import {createHash} from "node:crypto";
import {afterEach,expect,it,vi} from "vitest";
import {SharedRelayAssets} from "../../breditor-collaboration/src/relay/assets.js";
import {animatedGif} from "../../breditor-experimental-rich-content/tests/gif_fixture.js";

const raster=Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGMw8k75DwADdQHhYC5MaQAAAABJRU5ErkJggg==","base64"));
const asset=`sha256:${createHash("sha256").update(raster).digest("hex")}`;
const token="a".repeat(64),mime="image/png";
const options={endpoint:"ws://127.0.0.1:49786/ws",principal:"alice",getToken:()=>token};
const info={asset,mime,bytes:raster.byteLength,width:1,height:1} as const;
const storedUrl="blob:https://fixture.example/admitted";

afterEach(()=>vi.unstubAllGlobals());

it("passes ordered response chunks through a single Blob to a custom raster cache",async()=>{
 const chunks=[raster.subarray(0,11),raster.subarray(11,33),raster.subarray(33)];
 const response=new Response(new ReadableStream({start(controller){
  for(const chunk of chunks)controller.enqueue(chunk);
  controller.close();
 }}),{headers:{"Content-Type":mime,"Content-Length":String(raster.byteLength)}});
 const fetch=vi.fn(async(_url:string,_init:RequestInit)=>response);
 vi.stubGlobal("fetch",fetch);
 const NativeBlob=Blob,blobParts=vi.fn();
 vi.stubGlobal("Blob",class extends NativeBlob {
  constructor(parts:BlobPart[],options?:BlobPropertyBag){super(parts,options);blobParts(parts);}
 });
 let committed=false;
 const resolve=vi.fn(async(_asset:string)=>committed?storedUrl:undefined);
 const cacheRemote=vi.fn(async(id:string,blob:Blob,receipt:string)=>{
  expect([id,blob.type,receipt]).toEqual([asset,mime,`breditor:relay-asset:1:${asset}`]);
  const bytes=new Uint8Array(await blob.arrayBuffer());
  expect(bytes).toEqual(raster);
  expect(`sha256:${createHash("sha256").update(bytes).digest("hex")}`).toBe(asset);
  committed=true;
  return info;
 });
 const peer=new SharedRelayAssets({...options,store:{resolve,cacheRemote,flush:vi.fn()}});
 try{
  await expect(peer.resolve(asset)).resolves.toBe(storedUrl);
  expect(blobParts).toHaveBeenCalledExactlyOnceWith(chunks);
  expect(cacheRemote).toHaveBeenCalledTimes(1);
  expect(resolve.mock.calls).toEqual([[asset],[asset]]);
  const [url,request]=fetch.mock.calls[0]!;
  expect(url).toBe(`http://127.0.0.1:49786/assets/${encodeURIComponent(asset)}`);
  expect(request).toMatchObject({credentials:"omit",redirect:"error",cache:"no-store"});
  expect(new Headers(request.headers).get("Authorization")).toBe(`Bearer ${token}`);
  expect(new Headers(request.headers).get("X-Breditor-Principal")).toBe("alice");
  expect(response.body?.locked).toBe(false);
 }finally{peer.dispose();}
});

it("still cancels a streamed raster over the body limit before calling the cache",async()=>{
 const chunk=new Uint8Array(1024*1024),cancel=vi.fn();
 const response=new Response(new ReadableStream({pull(controller){controller.enqueue(chunk);},cancel}),{
  headers:{"Content-Type":mime},
 });
 vi.stubGlobal("fetch",vi.fn(async()=>response));
 const cacheRemote=vi.fn(),resolve=vi.fn(async()=>undefined);
 const peer=new SharedRelayAssets({...options,store:{resolve,cacheRemote,flush:vi.fn()}});
 try{
  await expect(peer.resolve(asset)).rejects.toMatchObject({code:"asset_byte_budget"});
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(response.body?.locked).toBe(false);
  expect(cacheRemote).not.toHaveBeenCalled();
 }finally{peer.dispose();}
});

it("leaves the cache untouched when a download finishes after going offline",async()=>{
 let begin!:()=>void;
 const began=new Promise<void>(resolve=>{begin=resolve;});
 let stream:ReadableStreamDefaultController<Uint8Array>|undefined;
 const response=new Response(new ReadableStream({start(controller){stream=controller;}}),{
  headers:{"Content-Type":mime},
 });
 vi.stubGlobal("fetch",vi.fn(async()=>{begin();return response;}));
 const cacheRemote=vi.fn(),resolve=vi.fn(async()=>undefined);
 const peer=new SharedRelayAssets({...options,store:{resolve,cacheRemote,flush:vi.fn()}});
 try{
  const download=peer.resolve(asset);
  const declined=expect(download).rejects.toMatchObject({code:"asset_cancelled"});
  await began;
  peer.setOnline(false);
  stream!.enqueue(raster);
  stream!.close();
  await declined;
  expect(cacheRemote).not.toHaveBeenCalled();
 }finally{peer.dispose();}
});

it("still hashes the full split body when reading verified transport bytes without a cache",async()=>{
 vi.stubGlobal("fetch",vi.fn(async()=>new Response(new ReadableStream({start(controller){
  controller.enqueue(raster.subarray(0,20));
  controller.enqueue(raster.subarray(20));
  controller.close();
 }}),{headers:{"Content-Type":mime}})));
 const cacheRemote=vi.fn(),resolve=vi.fn(async()=>undefined);
 const peer=new SharedRelayAssets({...options,store:{resolve,cacheRemote,flush:vi.fn()}});
 try{
  const verified=await peer.readBytes(asset);
  expect(verified).toMatchObject({asset,mime,bytes:raster.byteLength});
  expect(new Uint8Array(await verified!.blob.arrayBuffer())).toEqual(raster);
  await expect(peer.readBytes(`sha256:${"0".repeat(64)}`)).rejects.toMatchObject({code:"asset_digest_mismatch"});
  expect(cacheRemote).not.toHaveBeenCalled();
  expect(resolve).not.toHaveBeenCalled();
 }finally{peer.dispose();}
});

it("uploads and downloads original GIF bytes with their own content type",async()=>{
 const gif=animatedGif(),gifAsset=`sha256:${createHash("sha256").update(gif).digest("hex")}`;
 const gifInfo={asset:gifAsset,mime:"image/gif",bytes:gif.byteLength,width:2,height:2} as const;
 const fetch=vi.fn(async(_url:string,init:RequestInit)=>{
  if(init.method==="PUT"){
   expect(new Headers(init.headers).get("Content-Type")).toBe("image/gif");
   expect(new Uint8Array(await (init.body as Blob).arrayBuffer())).toEqual(gif);
   return Response.json({format:"breditor/relay-asset-receipt",formatVersion:1,...gifInfo,duplicate:false});
  }
  return new Response(gif,{headers:{"Content-Type":"image/gif"}});
 });
 vi.stubGlobal("fetch",fetch);
 const peer=new SharedRelayAssets({...options,store:{resolve:vi.fn(async()=>undefined),cacheRemote:vi.fn(),flush:vi.fn()}});
 try{
  await expect(peer.uploader(gifInfo,new Blob([gif],{type:"image/gif"}),new AbortController().signal)).resolves.toBe(`breditor:relay-asset:1:${gifAsset}`);
  const verified=await peer.readBytes(gifAsset);
  expect(verified).toMatchObject({asset:gifAsset,mime:"image/gif",bytes:gif.byteLength});
  expect(new Uint8Array(await verified!.blob.arrayBuffer())).toEqual(gif);
  // A GIF declared as another raster type is refused before upload.
  await expect(peer.uploader({...gifInfo,mime:"image/png"},new Blob([gif],{type:"image/gif"}),new AbortController().signal)).rejects.toMatchObject({code:"asset_metadata_mismatch"});
 }finally{peer.dispose();}
});
