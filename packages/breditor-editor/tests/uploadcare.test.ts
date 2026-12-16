// @vitest-environment node
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {IDBFactory} from "fake-indexeddb";
import {RichAssetStore,defaultAssetLimits} from "@breditor/experimental-rich-content";
import {createUploadcareAssetUploader,type UploadcareAssetUploadRequest} from "../src/uploadcare.js";
import {stillGif} from "../../breditor-experimental-rich-content/tests/gif_fixture.js";

const png = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGN4ZsT1HwAFRgIiVrEtLgAAAABJRU5ErkJggg==", "base64"));
const pngFile = () => new Blob([png], {type: "image/png"});
const uuid = "17be4678-dab7-4bc7-8753-28914a22960a";
const otherUuid = "c1e37b28-0f5e-4b9d-8f2a-9b0e7ef1c8d1";
const otherAsset = `sha256:${"0".repeat(64)}`;
const reply = (asset: string, id = uuid) => ({asset, response: {file: id}});
const stores: RichAssetStore[] = [];
const unexpectedFetch = vi.fn(() => { throw new Error("Unexpected network request"); });

beforeEach(() => {
 vi.stubGlobal("indexedDB", new IDBFactory());
 vi.stubGlobal("fetch", unexpectedFetch);
 // Mock the browser decoder. The real store still reads the raster header, checks its limits and hashes its bytes.
 vi.stubGlobal("Image", class {
  src = "";
  naturalWidth = 1;
  naturalHeight = 1;
  async decode() {}
 });
});

afterEach(() => {
 for (const store of stores.splice(0)) store.close();
 expect(unexpectedFetch).not.toHaveBeenCalled();
 vi.unstubAllGlobals();
});

async function rasterStore() {
 const store = await RichAssetStore.open("uploadcare-contract");
 stores.push(store);
 return {store, asset: await store.ingest(pngFile())};
}

it("flushes a permanent original raster and reopens the durable UUID receipt without uploading again", async () => {
 const {store, asset} = await rasterStore();
 const uploadOnce = vi.fn(async ({asset: requestAsset, formData, signal}: UploadcareAssetUploadRequest) => {
  expect(requestAsset).toBe(asset.asset);
  expect([...formData.keys()]).toEqual(["UPLOADCARE_STORE", "file"]);
  expect(formData.get("UPLOADCARE_STORE")).toBe("1");
  const file = formData.get("file");
  if (!(file instanceof Blob)) throw Error("Missing image bytes");
  expect(file.type).toBe("image/png");
  expect(new Uint8Array(await file.arrayBuffer())).toEqual(png);
  expect(signal.aborted).toBe(false);
  return reply(requestAsset, uuid.toUpperCase());
 });
 const upload = createUploadcareAssetUploader(uploadOnce);
 await store.flush(upload);
 expect(await store.get(asset.asset)).toEqual({...asset, status: "uploaded", storageRef: `uploadcare:${uuid}`, attempts: 1});
 store.close();
 const reopened = await RichAssetStore.openRetained("uploadcare-contract");
 stores.push(reopened);
 expect(await reopened.get(asset.asset)).toMatchObject({asset: asset.asset, status: "uploaded", storageRef: `uploadcare:${uuid}`});
 expect(new Uint8Array(await (await reopened.blob(asset.asset))!.arrayBuffer())).toEqual(png);
 await reopened.flush(upload);
 expect(uploadOnce).toHaveBeenCalledTimes(1);
});

it("uploads a GIF's original bytes under a .gif name", async () => {
 const store = await RichAssetStore.open("uploadcare-gif");
 stores.push(store);
 const gif = stillGif(), asset = await store.ingest(new Blob([gif], {type: "image/gif"}));
 const uploadOnce = vi.fn(async ({asset: requestAsset, formData}: UploadcareAssetUploadRequest) => {
  const file = formData.get("file");
  if (!(file instanceof File)) throw Error("Missing image bytes");
  expect([file.name, file.type]).toEqual(["image.gif", "image/gif"]);
  expect(new Uint8Array(await file.arrayBuffer())).toEqual(gif);
  return reply(requestAsset);
 });
 await store.flush(createUploadcareAssetUploader(uploadOnce));
 expect(uploadOnce).toHaveBeenCalledOnce();
 expect(await store.get(asset.asset)).toMatchObject({mime: "image/gif", status: "uploaded", storageRef: `uploadcare:${uuid}`});
});

it("keeps the same digest and bytes on an explicit retry after a lost acknowledgement", async () => {
 const {store, asset} = await rasterStore();
 // A mock host-side receipt map models the transport's idempotent outcome lookup on a retry.
 const receipts = new Map<string, string>();
 const submitted: Uint8Array[] = [];
 const uploadOnce = vi.fn(async ({asset: digest, formData}: UploadcareAssetUploadRequest) => {
  const file = formData.get("file");
  if (!(file instanceof Blob)) throw Error("Missing image bytes");
  submitted.push(new Uint8Array(await file.arrayBuffer()));
  const known = receipts.get(digest);
  if (known) return reply(digest, known);
  receipts.set(digest, uuid);
  throw Error("Upload acknowledgement was lost");
 });
 const upload = createUploadcareAssetUploader(uploadOnce);
 await store.flush(upload);
 expect(await store.get(asset.asset)).toMatchObject({status: "failed", failure: "upload_failed", storageRef: null, attempts: 1});
 await store.flush(upload);
 expect(uploadOnce).toHaveBeenCalledTimes(1);
 await store.retry(asset.asset);
 await store.flush(upload);
 expect(uploadOnce.mock.calls.map(([request]) => request.asset)).toEqual([asset.asset, asset.asset]);
 expect(submitted).toEqual([png, png]);
 expect(receipts.size).toBe(1);
 expect(await store.get(asset.asset)).toMatchObject({status: "uploaded", storageRef: `uploadcare:${uuid}`, attempts: 2, failure: null});
});

it.each([
 {name: "a different digest", bind: () => reply(otherAsset)},
 {name: "a delivery URL", bind: (asset: string) => ({asset, response: {file: "https://delivery.example.test/asset/"}})},
 {name: "two file IDs", bind: (asset: string) => ({asset, response: {file: uuid, file2: otherUuid}})},
 {name: "an error payload", bind: (asset: string) => ({asset, response: {error_code: "UploadFailedError"}})},
])("does not store a receipt for $name", async ({bind}) => {
 const {store, asset} = await rasterStore();
 await store.flush(createUploadcareAssetUploader(async request => bind(request.asset)));
 expect(await store.get(asset.asset)).toMatchObject({status: "failed", failure: "upload_failed", storageRef: null, attempts: 1});
});

it("rejects mismatched bytes, foreign MIME and exceeded raster budgets before calling the host", async () => {
 const {asset} = await rasterStore();
 const host = vi.fn(async ({asset: digest}: UploadcareAssetUploadRequest) => reply(digest));
 const upload = createUploadcareAssetUploader(host);
 const signal = new AbortController().signal;
 const oversized = new Blob([new Uint8Array(defaultAssetLimits.maxFileBytes + 1)], {type: "image/png"});
 const oversizedHeader = png.slice();
 new DataView(oversizedHeader.buffer).setUint32(16, defaultAssetLimits.maxDimension + 1);
 const oversizedPixels = png.slice();
 new DataView(oversizedPixels.buffer).setUint32(16, 8000);
 new DataView(oversizedPixels.buffer).setUint32(20, 8000);
 await expect(upload({...asset, asset: otherAsset}, pngFile(), signal)).rejects.toThrow(/differ/);
 await expect(upload({...asset, width: 2}, pngFile(), signal)).rejects.toThrow(/differ/);
 const rejectedRasters = [oversized, new Blob([oversizedHeader], {type: "image/png"}),
  new Blob([oversizedPixels], {type: "image/png"}), new Blob([png], {type: "image/gif"}),
  new Blob(["malformed raster"], {type: "image/png"})];
 for (const rejected of rejectedRasters) {
  await expect(upload(asset, rejected, signal)).rejects.toMatchObject({code: "asset_backup_raster"});
 }
 expect(host).not.toHaveBeenCalled();
});

it("does not let a late cancelled result overwrite the successful retry", async () => {
 const {store, asset} = await rasterStore();
 let markStarted!: (signal: AbortSignal) => void;
 const started = new Promise<AbortSignal>(resolve => {markStarted = resolve;});
 let finishOld!: (result: ReturnType<typeof reply>) => void;
 const late = new Promise<ReturnType<typeof reply>>(resolve => {finishOld = resolve;});
 const uploadOnce = vi.fn(async ({asset: digest, signal}: UploadcareAssetUploadRequest) => {
  if (uploadOnce.mock.calls.length !== 1) return reply(digest, otherUuid);
  markStarted(signal);
  return late;
 });
 const upload = createUploadcareAssetUploader(uploadOnce);
 const first = store.flush(upload);
 const signal = await started;
 await store.cancel(asset.asset);
 await first;
 expect(signal.aborted).toBe(true);
 expect(await store.get(asset.asset)).toMatchObject({status: "cancelled", storageRef: null});
 await store.retry(asset.asset);
 await store.flush(upload);
 finishOld(reply(asset.asset));
 await late;
 expect(await store.get(asset.asset)).toMatchObject({status: "uploaded", storageRef: `uploadcare:${otherUuid}`, attempts: 2});
});
