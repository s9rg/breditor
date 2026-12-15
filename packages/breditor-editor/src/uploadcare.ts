import {inspectRichRaster,type AssetUploader,type RasterMime} from "@breditor/experimental-rich-content";

export interface UploadcareAssetUploadRequest {
 /** The original Breditor content digest. Scope idempotence by project and this digest. */
 readonly asset: string;
 /** Multipart fields for one permanently stored file. The host supplies the project key. */
 readonly formData: FormData;
 readonly signal: AbortSignal;
}

/** Send or recover a permanent Uploadcare direct upload once for this project and asset digest.
 * Return the digest associated with the verified receipt and the successful Upload API JSON. */
export type UploadcareAssetUploadOnce = (request: UploadcareAssetUploadRequest) => Promise<Readonly<{
 asset: string;
 response: unknown;
}>>;

const filename: Readonly<Record<RasterMime, string>> = {
 "image/png": "image.png",
 "image/jpeg": "image.jpeg",
 "image/gif": "image.gif",
 "image/webp": "image.webp",
};
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu;

/** Opt-in uploader for `RichAssetStore.flush`. The host owns the transport, credentials and durable retry policy. */
export function createUploadcareAssetUploader(uploadOnce: UploadcareAssetUploadOnce): AssetUploader {
 if (typeof uploadOnce !== "function") throw new TypeError("Expected a host Uploadcare upload function");
 return async (asset, input, signal) => {
  signal.throwIfAborted();
  const raster = await inspectRichRaster(input, {signal});
  if (raster.asset !== asset.asset || raster.mime !== asset.mime || raster.bytes !== asset.bytes ||
      raster.width !== asset.width || raster.height !== asset.height) {
   throw new Error("Uploadcare raster bytes differ from the admitted asset");
  }
  signal.throwIfAborted();
  const formData = new FormData();
  formData.set("UPLOADCARE_STORE", "1");
  formData.set("file", raster.blob, filename[raster.mime]);
  const receipt = await uploadOnce(Object.freeze({asset: raster.asset, formData, signal}));
  signal.throwIfAborted();
  if (!receipt || receipt.asset !== raster.asset) throw new Error("Uploadcare receipt belongs to a different asset");
  const result = receipt.response;
  if (!result || typeof result !== "object" || Array.isArray(result) || Object.keys(result).length !== 1) {
   throw new Error("Expected a single-file Uploadcare receipt");
  }
  const file: unknown = Object.getOwnPropertyDescriptor(result, "file")?.value;
  if (typeof file !== "string" || file.length !== 36 || !uuid.test(file)) {
   throw new Error("Expected a single-file Uploadcare receipt");
  }
  return `uploadcare:${file.toLowerCase()}`;
 };
}
