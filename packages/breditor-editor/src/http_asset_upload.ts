import {inspectRichRaster,type AssetInfo,type AssetUploader,type RasterMime} from "@breditor/experimental-rich-content";
import type {ImageRendition} from "./responsive_images.js";

export interface HttpAssetUploadProgress {
 readonly asset: string;
 /** Request and receipt phases, without a byte count or a durable completion signal. */
 readonly phase: "sending" | "validating";
}

export interface HttpAssetUploadOptions {
 /** Absolute HTTPS upload route. Plain HTTP is supported for loopback development. */
 readonly endpoint: string;
 readonly headers?: HeadersInit;
 /** Fetch credentials mode. Defaults to omit. */
 readonly credentials?: RequestCredentials;
 /** Approve each canonical, public rendition URL for this original asset digest. */
 readonly allowRenditionUrl?: (url: string, asset: string) => boolean;
 readonly onProgress?: (progress: HttpAssetUploadProgress) => void;
}

export interface HttpAssetUploadReceipt {
 readonly asset: string;
 /** Opaque asset-service key. The host resolves the primary delivery URL. */
 readonly binding: string;
 readonly renditions: readonly ImageRendition[];
}

export interface HttpAssetUploadAdapter {
 readonly upload: AssetUploader;
 /** Revalidate a committed receipt against the exact asset digest and active URL policy. */
 readonly readReceipt: (asset: Readonly<Pick<AssetInfo,"asset" | "status" | "storageRef">>) => HttpAssetUploadReceipt | undefined;
}

const filename: Readonly<Record<RasterMime,string>> = {"image/png":"image.png", "image/jpeg":"image.jpeg", "image/gif":"image.gif", "image/webp":"image.webp"};
const prefix = "breditor-http-upload:v1:";
const maxResponseBytes = 16 * 1024;
const maxReferenceLength = 4096;
const maxUrlLength = 2048;
const forbiddenUrl = /[\s,?#\\\u0000-\u001f\u007f]/u;
const transportHeader = /^(?:accept|connection|content-(?:type|length|encoding)|cookie2?|host|origin|referer|transfer-encoding|proxy-.*|sec-.*)$/u;
const assetId = /^sha256:[a-f0-9]{64}$/u;
const bindingId = /^[A-Za-z0-9][A-Za-z0-9._~-]{0,127}$/u;

function uploadUrl(value: unknown, loopback = false): URL | undefined {
 if (typeof value !== "string" || value.length > maxUrlLength || forbiddenUrl.test(value) || !/^https?:\/\/[^/]/iu.test(value)) return undefined;
 try {
  const url = new URL(value);
  if (url.username || url.password || /^https?:\/\/[^/]*@/iu.test(value) || url.href.length > maxUrlLength) return undefined;
  if (url.protocol === "https:" || (loopback && ["localhost","127.0.0.1","[::1]"].includes(url.hostname))) return url;
 } catch { /* Invalid URL */ }
 return undefined;
}

function object(value: unknown): value is Record<string,unknown> {
 return value !== null && typeof value === "object" && !Array.isArray(value);
}

const encodingError = () => new Error("Image upload returned an invalid receipt");

function checkedReceipt(value: unknown, asset: string, allowUrl: HttpAssetUploadOptions["allowRenditionUrl"]): HttpAssetUploadReceipt {
 if (!object(value) || !assetId.test(asset) || value["asset"] !== asset || typeof value["binding"] !== "string" ||
     !bindingId.test(value["binding"]) || Object.keys(value).some(key => !["asset","binding","renditions"].includes(key))) throw encodingError();
 const items = value["renditions"] === undefined ? [] : value["renditions"];
 if (!Array.isArray(items) || items.length > 16) throw encodingError();
 const urls = new Set<string>(), widths = new Set<number>();
 const renditions = items.map((item: unknown): ImageRendition => {
  if (!object(item) || Object.keys(item).length !== 2) throw encodingError();
  const raw = item["url"], width = item["width"];
  const url = uploadUrl(raw);
  if (!url || /%2f|%5c|%25/iu.test(url.pathname) || urls.has(url.href) || typeof width !== "number" ||
      !Number.isInteger(width) || width < 1 || width > 16384 || widths.has(width) || allowUrl?.(url.href,asset) !== true) throw encodingError();
  urls.add(url.href);
  widths.add(width);
  return Object.freeze({url:url.href,width});
 });
 return Object.freeze({asset,binding:value["binding"],renditions:Object.freeze(renditions.sort((a,b) => a.width - b.width))});
}

function discard(body: ReadableStream<Uint8Array> | null): void {
 if (body) void body.cancel().catch(() => {});
}

async function readResponse(body: ReadableStream<Uint8Array>, signal: AbortSignal): Promise<unknown> {
 const reader = body.getReader();
 const cancel = () => {void reader.cancel().catch(() => {});};
 signal.addEventListener("abort",cancel,{once:true});
 try {
  const bytes = new Uint8Array(maxResponseBytes);
  let used = 0;
  signal.throwIfAborted();
  for (;;) {
   const {done,value} = await reader.read();
   signal.throwIfAborted();
   if (done) return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes.subarray(0,used))) as unknown;
   if (value.byteLength > bytes.length - used) throw encodingError();
   bytes.set(value,used);
   used += value.byteLength;
  }
 } finally {
  signal.removeEventListener("abort",cancel);
  cancel();
  reader.releaseLock();
 }
}

function uploadHeaders(input: HeadersInit | undefined): Headers {
 let headers: Headers;
 try {headers = new Headers(input);} catch {throw new TypeError("Invalid configured image upload headers");}
 for (const name of headers.keys()) if (transportHeader.test(name)) throw new TypeError("A configured image upload header is reserved by the transport");
 headers.set("Accept","application/json");
 return headers;
}

/** Opt-in multipart POST adapter for the ordinary durable raster upload queue. */
export function createHttpAssetUploadAdapter(options: HttpAssetUploadOptions): HttpAssetUploadAdapter {
 const endpoint = uploadUrl(options?.endpoint,true)?.href;
 if (!endpoint) throw new TypeError("Expected an HTTPS or loopback image upload endpoint without credentials, query, or fragment");
 const credentials = options.credentials ?? "omit";
 if (!["omit","same-origin","include"].includes(credentials)) throw new TypeError("Invalid image upload credentials mode");
 const headers = uploadHeaders(options.headers);
 const {onProgress,allowRenditionUrl} = options;
 if ((onProgress !== undefined && typeof onProgress !== "function") || (allowRenditionUrl !== undefined && typeof allowRenditionUrl !== "function")) {
  throw new TypeError("Invalid image upload callback");
 }
 const progress = (asset: string, phase: HttpAssetUploadProgress["phase"]) => {
  try {onProgress?.(Object.freeze({asset,phase}));} catch { /* An observer cannot fail the upload. */ }
 };
 const upload: AssetUploader = async (asset,input,signal) => {
  const raster = await inspectRichRaster(input,{signal});
  if (raster.asset !== asset.asset || raster.mime !== asset.mime || raster.bytes !== asset.bytes ||
      raster.width !== asset.width || raster.height !== asset.height) throw new Error("Image upload bytes differ from the admitted asset");
  const form = new FormData();
  form.set("asset",raster.asset);
  form.set("file",raster.blob,filename[raster.mime]);
  signal.throwIfAborted();
  progress(raster.asset,"sending");
  signal.throwIfAborted();
  let response: Response;
  try {
   response = await fetch(endpoint,{method:"POST",body:form,headers:new Headers(headers),credentials,
    signal,redirect:"error",cache:"no-store",referrerPolicy:"no-referrer"});
  } catch {
   signal.throwIfAborted();
   throw new Error("Image upload request failed");
  }
  const body = response.body;
  if (signal.aborted || response.redirected || !response.ok) {
   discard(body);
   signal.throwIfAborted();
   throw new Error("Image upload service rejected the request");
  }
  const mediaType = response.headers.get("content-type")?.split(";",1)[0]?.trim().toLowerCase();
  const contentLength = Number(response.headers.get("content-length"));
  if (!body || mediaType !== "application/json" || contentLength > maxResponseBytes) {
   discard(body);
   throw encodingError();
  }
  progress(raster.asset,"validating");
  try {
   const value = await readResponse(body,signal);
   const checked = checkedReceipt(value,raster.asset,allowRenditionUrl);
   // GIF keeps its original bytes (and animation): service renditions are validated, then not recorded.
   const receipt = raster.mime === "image/gif" ? Object.freeze({...checked,renditions:Object.freeze([])}) : checked;
   signal.throwIfAborted();
   const reference = prefix + JSON.stringify(receipt);
   if (reference.length > maxReferenceLength) throw encodingError();
   return reference;
  } catch {
   signal.throwIfAborted();
   throw encodingError();
  }
 };
 const readReceipt: HttpAssetUploadAdapter["readReceipt"] = asset => {
  const reference = asset.storageRef;
  if (asset.status !== "uploaded" || typeof reference !== "string" || reference.length > maxReferenceLength || !reference.startsWith(prefix)) return undefined;
  try {return checkedReceipt(JSON.parse(reference.slice(prefix.length)),asset.asset,allowRenditionUrl);} catch {return undefined;}
 };
 return Object.freeze({upload,readReceipt});
}
