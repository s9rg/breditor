import {inspectRasterDisplay,type RichRasterInspection,type RichRasterInspectionOptions} from "./inspect_raster.js";
import {checkedAssetLimits} from "./limits.js";
import {isPinnedRasterAsset,RichRasterUrlError} from "./prepare_raster_url.js";
import {awaitRasterOperation,checkRasterSignal} from "./raster_decode.js";

export interface RichRasterResizeOptions extends RichRasterInspectionOptions {
 /** The original content digest from the saved image binding. */
 readonly originalAsset: string;
 /** Up to 16 distinct whole-pixel widths within the raster dimension limit. */
 readonly widths: readonly number[];
}

export interface RichRasterResizeResult {
 readonly originalAsset: string;
 /** Admitted smaller PNGs ordered by increasing decoded width. */
 readonly renditions: readonly RichRasterInspection[];
}

function resizeWidths(widths: readonly number[], maxDimension: number): number[] {
 if (!Array.isArray(widths) || widths.length > 16) throw new RangeError("Choose at most 16 raster resize widths");
 const snapshot = [...widths];
 if (snapshot.some(width => !Number.isSafeInteger(width) || width < 1 || width > maxDimension) || new Set(snapshot).size !== snapshot.length) {
  throw new RangeError("Raster resize widths must be distinct integers within the dimension limit");
 }
 return snapshot.sort((a,b) => a - b);
}

/** Refuse animation or uncertain framing before using a single Canvas image frame. */
async function isStill(raster: RichRasterInspection, signal: AbortSignal | undefined): Promise<boolean> {
 if (raster.mime === "image/jpeg") return true;
 // GIF is never re-encoded: the stored original (and any animation) is always what is shown.
 if (raster.mime === "image/gif") return false;
 const view = new DataView(await raster.blob.arrayBuffer());
 checkRasterSignal(signal);
 if (raster.mime === "image/png") {
  for (let offset = 8; offset + 12 <= view.byteLength;) {
   const size = view.getUint32(offset), kind = view.getUint32(offset + 4);
   offset += size + 12;
   if (offset > view.byteLength || kind === 0x6163544c) return false; // acTL (APNG)
   if (kind === 0x49454e44) return size === 0 && offset === view.byteLength; // IEND
  }
  return false;
 }
 let offset = 12;
 for (; offset + 8 <= view.byteLength;) {
  const kind = view.getUint32(offset), size = view.getUint32(offset + 4,true);
  const payload = offset + 8;
  offset = payload + size + (size & 1);
  if (offset > view.byteLength || kind === 0x414e494d || kind === 0x414e4d46) return false; // ANIM or ANMF
  if (kind === 0x56503858 && (size !== 10 || (view.getUint8(payload) & 2) !== 0)) return false; // VP8X animation flag
 }
 return offset === view.byteLength;
}

/** Scale a verified local original with the current browser's PNG encoder. It does not write an asset store or publish URLs. */
export async function resizeRichRaster(original: Blob, options: RichRasterResizeOptions): Promise<RichRasterResizeResult> {
 const {originalAsset,widths,signal,limits:supplied} = options;
 checkRasterSignal(signal);
 if (!isPinnedRasterAsset(originalAsset)) throw new RichRasterUrlError("integrity","Expected the pinned original SHA-256 raster address");
 const limits = checkedAssetLimits(supplied);
 const requested = resizeWidths(widths,limits.maxDimension);
 const admission = {limits,...(signal === undefined ? {} : {signal})};
 let decoded: HTMLImageElement | undefined;
 const {raster,displayWidth,displayHeight} = await inspectRasterDisplay(original,admission,image => {decoded = image;});
 if (raster.asset !== originalAsset) throw new RichRasterUrlError("integrity","The original raster differs from the bound asset");
 const smaller = requested.filter(width => width < displayWidth);
 const renditions: RichRasterInspection[] = [];
 const finish = (): RichRasterResizeResult => Object.freeze({originalAsset,renditions:Object.freeze(renditions)});
 if (!decoded || !smaller.length || !(await isStill(raster,signal))) return finish();
 checkRasterSignal(signal);
 const canvas = document.createElement("canvas"), context = canvas.getContext("2d");
 if (!context) return finish();
 let remaining = limits.maxStoredBytes;
 try {
  for (const width of smaller) {
   checkRasterSignal(signal);
   const height = Math.max(1,Math.round(displayHeight * width / displayWidth));
   try {
    canvas.width = width;
    canvas.height = height;
    context.imageSmoothingQuality = "high";
    context.drawImage(decoded,0,0,width,height);
    const encoded = await awaitRasterOperation(() => new Promise<Blob | null>(resolve => canvas.toBlob(resolve,"image/png")),signal);
    if (!encoded || encoded.size >= raster.bytes || encoded.size > remaining) continue;
    const resized = await inspectRasterDisplay(encoded,admission);
    const item = resized.raster;
    if (item.mime !== "image/png" || item.width !== width || item.height !== height ||
        resized.displayWidth !== width || resized.displayHeight !== height) continue;
    renditions.push(item);
    remaining -= item.bytes;
   } catch {
    // An unavailable encoder or refused candidate leaves the original available.
    checkRasterSignal(signal);
   }
  }
  checkRasterSignal(signal);
  return finish();
 } finally {
  canvas.width = 0;
  canvas.height = 0;
 }
}
