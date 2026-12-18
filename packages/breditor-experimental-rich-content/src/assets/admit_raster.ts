import type {AssetLimits, RasterMime} from "./types.js";
import {checkRasterSignal,decodeRaster} from './raster_decode.js';
import {checkGifFrames,gifScreen,isGifSignature} from "./gif.js";
import {RichImageIngestError} from "./ingest_error.js";

interface Raster {mime: RasterMime; width: number; height: number}
type AdmittedRaster=Raster&{payload:ArrayBuffer;asset:string;blob:Blob};
const readBlobBytes = Blob.prototype.arrayBuffer;
const u16 = (bytes: Uint8Array, at: number): number => ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0);
const be32 = (bytes: Uint8Array, at: number): number => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(at);
const le24 = (bytes: Uint8Array, at: number): number => (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8) | ((bytes[at + 2] ?? 0) << 16);
const ascii = (bytes: Uint8Array, at: number, length: number): string => String.fromCharCode(...bytes.subarray(at, at + length));

/** Read declared dimensions before asking the browser to decode the raster. */
function header(bytes: Uint8Array): Raster {
  if (isGifSignature(bytes)) return {mime: "image/gif", ...gifScreen(bytes)};
  if (bytes.length >= 33 && bytes[0] === 137 && ascii(bytes, 1, 7) === "PNG\r\n\x1a\n"
    && be32(bytes, 8) === 13 && ascii(bytes, 12, 4) === "IHDR") {
    return {mime: "image/png", width: be32(bytes, 16), height: be32(bytes, 20)};
  }
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.getUint32(4, true) + 8 !== bytes.length) throw new RichImageIngestError("type","Invalid WebP container length");
    for (let at = 12; at + 8 <= bytes.length;) {
      const type = ascii(bytes, at, 4), size = view.getUint32(at + 4, true), payload = at + 8;
      if (payload + size > bytes.length) break;
      if (type === "VP8X" && size >= 10) return {mime: "image/webp", width: le24(bytes, payload + 4) + 1, height: le24(bytes, payload + 7) + 1};
      if (type === "VP8 " && size >= 10 && ascii(bytes, payload + 3, 3) === "\x9d\x01\x2a") {
        return {mime: "image/webp", width: view.getUint16(payload + 6, true) & 0x3fff, height: view.getUint16(payload + 8, true) & 0x3fff};
      }
      if (type === "VP8L" && size >= 5 && bytes[payload] === 0x2f) {
        const bits = view.getUint32(payload + 1, true);
        return {mime: "image/webp", width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1};
      }
      at = payload + size + (size & 1);
    }
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let at = 2;
    while (at + 4 <= bytes.length) {
      if (bytes[at++] !== 0xff) break;
      while (bytes[at] === 0xff) at++;
      const marker = bytes[at++];
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 0x01 || (marker !== undefined && marker >= 0xd0 && marker <= 0xd7)) continue;
      const size = u16(bytes, at);
      if (size < 2 || at + size > bytes.length) break;
      if ([0xc0, 0xc1, 0xc2].includes(marker ?? 0) && size >= 8) {
        return {mime: "image/jpeg", width: u16(bytes, at + 5), height: u16(bytes, at + 3)};
      }
      at += size;
    }
  }
  throw new RichImageIngestError("type","Only valid PNG, JPEG, GIF and WebP raster files are supported");
}

export async function admitRaster(file: Blob, limits: Readonly<AssetLimits>, signal?:AbortSignal,
  observeDecode?:(width:number,height:number,image:HTMLImageElement)=>void): Promise<AdmittedRaster> {
  checkRasterSignal(signal);
  if (file.size === 0 || file.size > limits.maxFileBytes) throw new RichImageIngestError("size","Image exceeds the encoded file budget");
  const read = file.arrayBuffer;
  const payload = await Reflect.apply(read, file, []);
  // The native read produces a fresh buffer. Keep custom reads and observed or cancellable decodes in their original order.
  const overlapDigest = read === readBlobBytes && signal === undefined && observeDecode === undefined;
  return admitRasterSnapshot(payload,file.type,limits,signal,observeDecode,overlapDigest);
}

/** The caller owns these bytes and does not publish or modify them during admission. */
export function admitOwnedRaster(payload:ArrayBuffer,mime:string,limits:Readonly<AssetLimits>,signal?:AbortSignal,
  observeDecode?:(width:number,height:number,image:HTMLImageElement)=>void):Promise<AdmittedRaster> {
  return admitRasterSnapshot(payload,mime,limits,signal,observeDecode,false);
}

async function admitRasterSnapshot(payload:ArrayBuffer,mime:string,limits:Readonly<AssetLimits>,signal:AbortSignal|undefined,
  observeDecode:((width:number,height:number,image:HTMLImageElement)=>void)|undefined,overlapDigest:boolean):Promise<AdmittedRaster> {
  checkRasterSignal(signal);
  if (payload.byteLength === 0 || payload.byteLength > limits.maxFileBytes) throw new RichImageIngestError("size","Image exceeds the encoded file budget");
  const bytes = new Uint8Array(payload),raster = header(bytes);
  if (mime && mime !== raster.mime) throw new RichImageIngestError("type","Image MIME does not match its bytes");
  if (!raster.width || !raster.height || raster.width > limits.maxDimension || raster.height > limits.maxDimension
    || raster.width * raster.height > limits.maxPixels) throw new RichImageIngestError("dimensions","Image exceeds the decoded dimension budget");
  // GIF is stored as its original (possibly animated) bytes: every frame is walked and decoded before the browser
  // decodes the first frame, within a frame-count and composited-pixel budget.
  if (raster.mime === "image/gif") {
    const frames = checkGifFrames(bytes, limits);
    if (frames === "budget") throw new RichImageIngestError("dimensions","Image exceeds the decoded dimension budget");
    if (frames !== "ok") throw new RichImageIngestError("raster","Image decode failed or exceeded its budget");
  }
  const blob = new Blob([bytes], {type: raster.mime}), url = URL.createObjectURL(blob);
  const pendingDigest = overlapDigest ? Promise.resolve().then(() => crypto.subtle.digest("SHA-256", bytes)) : undefined;
  // Observe an early digest rejection while the decoder still owns the outcome.
  void pendingDigest?.catch(() => {});
  try {
    const image = new Image(); image.src = url;
    await decodeRaster(image,signal);checkRasterSignal(signal);
    if (!image.naturalWidth || !image.naturalHeight) throw new RichImageIngestError("raster","Image decode failed or exceeded its budget");
    if (image.naturalWidth * image.naturalHeight > limits.maxPixels
      || image.naturalWidth > limits.maxDimension || image.naturalHeight > limits.maxDimension) throw new RichImageIngestError("dimensions","Image decode failed or exceeded its budget");
    observeDecode?.(image.naturalWidth,image.naturalHeight,image);
  } catch (error) {
    // A decoded size past the limits keeps its reason; every other decode failure (as before) is a raster refusal.
    if (error instanceof RichImageIngestError) throw error;
    throw new RichImageIngestError("raster","Image decode failed or exceeded its budget");
  }
  finally { URL.revokeObjectURL(url); }
  checkRasterSignal(signal);const digest = await (pendingDigest ?? crypto.subtle.digest("SHA-256", bytes));checkRasterSignal(signal);
  const hash = [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, "0")).join("");
  return {...raster, payload, asset: `sha256:${hash}`, blob};
}
