/** The few rich-content source modules the live-provider harness needs, bundled without the compiled package. */
export {inspectRichRaster} from "../../packages/breditor-experimental-rich-content/src/assets/inspect_raster.js";
export {checkRichImageUrl,checkRichImageUrlPolicy,loadRichImageUrl,sniffRichRasterMime} from "../../packages/breditor-experimental-rich-content/src/assets/image_url.js";
export type {AssetInfo,AssetUploader,RasterMime} from "../../packages/breditor-experimental-rich-content/src/assets/types.js";
export type RichImageUrlPicker=(signal:AbortSignal)=>Promise<{readonly url:string;readonly alt?:string}|null>;
