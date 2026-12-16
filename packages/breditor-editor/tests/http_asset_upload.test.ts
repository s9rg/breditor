// @vitest-environment node
import {once} from "node:events";
import {createServer} from "node:http";
import {IDBFactory} from "fake-indexeddb";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {defaultAssetLimits,RichAssetStore} from "@breditor/experimental-rich-content";
import {createHttpAssetUploadAdapter,type HttpAssetUploadProgress} from "../src/http_asset_upload.js";
import {renderStaticDocument} from "../src/static_document.js";
import {el,envelope} from "./static_document_fixture.js";
import {animatedGif,stillGif} from "../../breditor-experimental-rich-content/tests/gif_fixture.js";

const image = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGN4ZsT1HwAFRgIiVrEtLgAAAABJRU5ErkJggg==","base64"));
const raster = () => new Blob([image],{type:"image/png"});
const endpoint = "https://uploads.example.test/api/images";
const cdn = "https://cdn.example.test/published/";
const otherAsset = `sha256:${"0".repeat(64)}`;
const authorization = "Bearer test-request-only-value";
const stores: RichAssetStore[] = [];
const reply = (asset: string, binding = "asset-9") => ({asset,binding});
const allowUrl = (url: string) => url.startsWith(cdn);

beforeEach(() => {
 vi.stubGlobal("indexedDB",new IDBFactory());
 vi.stubGlobal("Image",class {
  src = "";
  naturalWidth = 1;
  naturalHeight = 1;
  async decode() {}
 });
});

afterEach(() => {
 for (const store of stores.splice(0)) store.close();
 vi.unstubAllGlobals();
});

async function stored() {
 const store = await RichAssetStore.open("http-upload-contract");
 stores.push(store);
 return {store,asset:await store.ingest(raster())};
}

it("flushes only admitted multipart data, reopens the typed binding, and publishes only authorized renditions",async () => {
 const {store,asset} = await stored();
 const progress: HttpAssetUploadProgress[] = [];
 const candidates = [{url:`${cdn}large.png`,width:640},{url:`${cdn}small.png`,width:320}];
 const fetchMock = vi.fn(async (url: string,request: RequestInit) => {
  expect(url).toBe(endpoint);
  expect(request).toMatchObject({method:"POST",credentials:"omit",redirect:"error",cache:"no-store",referrerPolicy:"no-referrer"});
  expect(Object.fromEntries(new Headers(request.headers))).toEqual({accept:"application/json",authorization});
  if (!(request.body instanceof FormData)) throw Error("Missing upload form");
  expect([...request.body.keys()]).toEqual(["asset","file"]);
  expect(request.body.get("asset")).toBe(asset.asset);
  const file = request.body.get("file");
  if (!(file instanceof File)) throw Error("Missing original file");
  expect(file.name).toBe("image.png");
  expect(file.type).toBe("image/png");
  expect(new Uint8Array(await file.arrayBuffer())).toEqual(image);
  return Response.json({...reply(asset.asset),renditions:candidates});
 });
 vi.stubGlobal("fetch",fetchMock);
 let allowed = true;
 const adapter = createHttpAssetUploadAdapter({endpoint,headers:{authorization},onProgress:stage => progress.push(stage),
  allowRenditionUrl:(url,digest) => allowed && digest === asset.asset && allowUrl(url)});
 await store.flush(adapter.upload);
 expect(progress).toEqual([{asset:asset.asset,phase:"sending"},{asset:asset.asset,phase:"validating"}]);
 const finished = (await store.get(asset.asset))!;
 expect(finished).toMatchObject({status:"uploaded",attempts:1,failure:null});
 expect(JSON.stringify(finished)).not.toContain(authorization);
 expect(JSON.stringify(finished)).not.toContain(endpoint);
 store.close();
 const reopened = await RichAssetStore.openRetained("http-upload-contract");
 stores.push(reopened);
 const current = (await reopened.get(asset.asset))!;
 expect(adapter.readReceipt(current)).toEqual({...reply(asset.asset),renditions:candidates.toReversed()});
 expect(adapter.readReceipt({...current,asset:otherAsset})).toBeUndefined();
 expect(adapter.readReceipt({...current,status:"pending"})).toBeUndefined();
 await reopened.flush(adapter.upload);
 expect(fetchMock).toHaveBeenCalledTimes(1);
 const document = envelope([el("image",{"block-id":"img","image-id":"img","asset-id":asset.asset,
  "asset-generation":"g1","alt-text":"Diagram",decorative:false,width:320,height:200})]);
 const publish = () => renderStaticDocument(document,{
  resolveAsset:() => "/published/image.png",
  imageRenditions:{resolve:binding => {
   const receipt = binding.generation === "g1" && binding.asset === current.asset ? adapter.readReceipt(current) : undefined;
   return receipt ? {candidates:receipt.renditions} : undefined;
  },allowUrl},
 });
 expect(publish()).toContain(`srcset="${cdn}small.png 320w, ${cdn}large.png 640w"`);
 expect(JSON.stringify(document)+publish()).not.toContain(authorization);
 allowed = false;
 expect(adapter.readReceipt(current)).toBeUndefined();
 expect(publish()).not.toContain("srcset=");
 expect(fetchMock).toHaveBeenCalledTimes(1);
});

it.each([
 {name:"wrong digest",value:() => reply(otherAsset)},
 {name:"unexpected property",value:(asset: string) => ({...reply(asset),authorization})},
 {name:"URL-shaped storage binding",value:(asset: string) => reply(asset,`${cdn}file.png`)},
 {name:"wrong rendition shape",value:(asset: string) => ({...reply(asset),renditions:{}})},
 {name:"denied destination",value:(asset: string) => ({...reply(asset),renditions:[{url:"https://denied.test/r.png",width:320}]})},
 {name:"credentials in rendition",value:(asset: string) => ({...reply(asset),renditions:[{url:`${cdn}r.png?token=test`,width:320}]})},
 {name:"encoded path separator",value:(asset: string) => ({...reply(asset),renditions:[{url:`${cdn}safe%2F..%2Fprivate.png`,width:320}]})},
 {name:"duplicate width",value:(asset: string) => ({...reply(asset),renditions:[{url:`${cdn}one.png`,width:320},{url:`${cdn}two.png`,width:320}]})},
 {name:"exceeded rendition count",value:(asset: string) => ({...reply(asset),renditions:Array.from({length:17},(_,index) => ({url:`${cdn}${index}.png`,width:index+1}))})},
 {name:"exceeded durable reference length",value:(asset: string) => ({...reply(asset),renditions:Array.from({length:4},(_,index) => ({url:`${cdn}${index}${"x".repeat(1200)}.png`,width:index+1}))})},
])("refuses an invalid receipt with $name without an additional request",async ({value}) => {
 const {store,asset} = await stored();
 const fetchMock = vi.fn(async () => Response.json(value(asset.asset)));
 vi.stubGlobal("fetch",fetchMock);
 const adapter = createHttpAssetUploadAdapter({endpoint,allowRenditionUrl:allowUrl});
 await store.flush(adapter.upload);
 const failed = (await store.get(asset.asset))!;
 expect(failed).toMatchObject({status:"failed",failure:"upload_failed",storageRef:null,attempts:1});
 expect(adapter.readReceipt(failed)).toBeUndefined();
 expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("uploads a GIF's original bytes as image.gif and records no service renditions for it",async () => {
 const store = await RichAssetStore.open("http-upload-gif");
 stores.push(store);
 const gif = stillGif(),asset = await store.ingest(new Blob([gif],{type:"image/gif"}));
 expect(asset).toMatchObject({mime:"image/gif",bytes:gif.length,width:1,height:1});
 // A truncated animation is refused before it can be queued or sent.
 const cut = animatedGif();
 await expect(store.ingest(new Blob([cut.subarray(0,cut.length-1)],{type:"image/gif"}))).rejects.toThrow(/decode/);
 const fetchMock = vi.fn(async (_url: string,request: RequestInit) => {
  const file = (request.body as FormData).get("file");
  if (!(file instanceof File)) throw Error("Missing original file");
  expect([file.name,file.type]).toEqual(["image.gif","image/gif"]);
  expect(new Uint8Array(await file.arrayBuffer())).toEqual(gif);
  return Response.json({...reply(asset.asset),renditions:[{url:`${cdn}party-320.png`,width:320}]});
 });
 vi.stubGlobal("fetch",fetchMock);
 const adapter = createHttpAssetUploadAdapter({endpoint,allowRenditionUrl:allowUrl});
 await store.flush(adapter.upload);
 expect(fetchMock).toHaveBeenCalledOnce();
 const current = (await store.get(asset.asset))!;
 expect(current).toMatchObject({status:"uploaded",mime:"image/gif"});
 expect(adapter.readReceipt(current)).toEqual({...reply(asset.asset),renditions:[]});
});

it("cancels oversized success and error streams and records a redacted failure",async () => {
 const {store,asset} = await stored();
 const cancel = vi.fn(), streamed = vi.fn();
 const overLimit = new Response(new ReadableStream({pull(controller) {
  streamed();
  controller.enqueue(new Uint8Array(9 * 1024));
 },cancel}),{headers:{"Content-Type":"application/json"}});
 const cancelErrorBody = vi.fn();
 const error = new Response(new ReadableStream({start(controller) {
  controller.enqueue(new TextEncoder().encode(authorization));
 },cancel:cancelErrorBody}),{status:503,headers:{"Content-Type":"application/json"}});
 const fetchMock = vi.fn().mockResolvedValueOnce(overLimit).mockResolvedValueOnce(error);
 vi.stubGlobal("fetch",fetchMock);
 const {upload} = createHttpAssetUploadAdapter({endpoint,headers:{authorization}});
 await store.flush(upload);
 expect(cancel).toHaveBeenCalledTimes(1);
 expect(streamed.mock.calls.length).toBeLessThanOrEqual(3);
 await store.retry(asset.asset);
 await store.flush(upload);
 expect(cancelErrorBody).toHaveBeenCalledTimes(1);
 const failed = await store.get(asset.asset);
 expect(failed).toMatchObject({status:"failed",attempts:2,failure:"upload_failed",storageRef:null});
 expect(JSON.stringify(failed)).not.toContain(authorization);
});

it("refuses byte or MIME mismatches before network work",async () => {
 const {asset} = await stored();
 const fetchMock = vi.fn();
 vi.stubGlobal("fetch",fetchMock);
 const {upload} = createHttpAssetUploadAdapter({endpoint});
 const signal = new AbortController().signal;
 await expect(upload({...asset,asset:otherAsset},raster(),signal)).rejects.toThrow(/differ/);
 await expect(upload(asset,new Blob([image],{type:"image/gif"}),signal)).rejects.toMatchObject({code:"asset_backup_raster"});
 await expect(upload(asset,new Blob([new Uint8Array(defaultAssetLimits.maxFileBytes+1)],{type:"image/png"}),signal)).rejects.toMatchObject({code:"asset_backup_raster"});
 expect(fetchMock).not.toHaveBeenCalled();
});

it("aborts the active request and keeps an ignored late completion from replacing the successful retry",async () => {
 const {store,asset} = await stored();
 const started = Promise.withResolvers<AbortSignal>();
 const late = Promise.withResolvers<Response>();
 const progress = vi.fn();
 const fetchMock = vi.fn()
  .mockImplementationOnce((_url: string,request: RequestInit) => {started.resolve(request.signal!);return late.promise;})
  .mockImplementationOnce(async () => Response.json(reply(asset.asset,"new-binding")));
 vi.stubGlobal("fetch",fetchMock);
 const adapter = createHttpAssetUploadAdapter({endpoint,onProgress:progress});
 const first = store.flush(adapter.upload);
 const signal = await started.promise;
 await store.cancel(asset.asset);
 await first;
 expect(signal.aborted).toBe(true);
 expect(await store.get(asset.asset)).toMatchObject({status:"cancelled",storageRef:null});
 await store.retry(asset.asset);
 await store.flush(adapter.upload);
 const lateBody = vi.fn();
 late.resolve(new Response(new ReadableStream({cancel:lateBody}),{headers:{"Content-Type":"application/json"}}));
 await vi.waitFor(() => expect(lateBody).toHaveBeenCalledTimes(1));
 expect(progress.mock.calls.map(([stage]) => stage.phase)).toEqual(["sending","sending","validating"]);
 const current = (await store.get(asset.asset))!;
 expect(current).toMatchObject({status:"uploaded",attempts:2});
 expect(adapter.readReceipt(current)?.binding).toBe("new-binding");
});

it("cancels receipt reading while the response stream remains open",async () => {
 const {store,asset} = await stored();
 const validating = Promise.withResolvers<void>();
 const cancelled = vi.fn();
 const response = new Response(new ReadableStream({start(controller) {
  controller.enqueue(new TextEncoder().encode('{"asset":'));
 },cancel:cancelled}),{headers:{"Content-Type":"application/json"}});
 vi.stubGlobal("fetch",vi.fn(async () => response));
 const {upload} = createHttpAssetUploadAdapter({endpoint,onProgress:({phase}) => {if (phase === "validating") validating.resolve();}});
 const work = store.flush(upload);
 await validating.promise;
 await store.cancel(asset.asset);
 await work;
 expect(cancelled).toHaveBeenCalledTimes(1);
 expect(await store.get(asset.asset)).toMatchObject({status:"cancelled",storageRef:null});
});

it("POSTs through Fetch to a configured loopback service, refuses redirects, and retries the same immutable request",async () => {
 const {store,asset} = await stored();
 const hits: Array<{url: string | undefined; authorization: string | undefined; digest: FormDataEntryValue | null; file: Uint8Array}> = [];
 const server = createServer(async (request,response) => {
  try {
   const buffers: Buffer[] = [];
   for await (const chunk of request) buffers.push(chunk);
   const form = await new Response(Buffer.concat(buffers),{headers:{"Content-Type":request.headers["content-type"] ?? ""}}).formData();
   const file = form.get("file");
   if (!(file instanceof File)) throw Error("Missing file");
   hits.push({url:request.url,authorization:request.headers.authorization,digest:form.get("asset"),file:new Uint8Array(await file.arrayBuffer())});
   if (hits.length === 1) response.writeHead(307,{Location:"/denied"}).end();
   else response.writeHead(200,{"Content-Type":"application/json"}).end(JSON.stringify(reply(asset.asset)));
  } catch {response.writeHead(500).end();}
 });
 server.listen(0,"127.0.0.1");
 await once(server,"listening");
 const address = server.address();
 if (!address || typeof address === "string") throw Error("Missing loopback listener");
 try {
  const adapter = createHttpAssetUploadAdapter({endpoint:`http://127.0.0.1:${address.port}/upload`,headers:{authorization}});
  await store.flush(adapter.upload);
  expect(await store.get(asset.asset)).toMatchObject({status:"failed",storageRef:null});
  await store.flush(adapter.upload);
  expect(hits).toHaveLength(1);
  await store.retry(asset.asset);
  await store.flush(adapter.upload);
  expect(hits).toEqual(Array.from({length:2},() => ({url:"/upload",authorization,digest:asset.asset,file:image})));
  expect(adapter.readReceipt((await store.get(asset.asset))!)).toEqual({...reply(asset.asset),renditions:[]});
 } finally {
  server.closeAllConnections();
  await new Promise<void>((resolve,reject) => server.close(error => error ? reject(error) : resolve()));
 }
});

it("refuses unsafe configured endpoints and transport-controlled headers",() => {
 for (const unsafe of ["http://uploads.example.test/api/images","https://username@uploads.example.test/api/images",`${endpoint}?key=bad`,`${endpoint}#fragment`,"/uploads"]){
  expect(() => createHttpAssetUploadAdapter({endpoint:unsafe})).toThrow(/endpoint/);
 }
 expect(() => createHttpAssetUploadAdapter({endpoint,headers:{"Content-Type":"text/plain"}})).toThrow(/reserved/);
 expect(() => createHttpAssetUploadAdapter({endpoint,headers:{Cookie:"request-secret"}})).toThrow(/reserved/);
});
