/**
 * Typed refusals of the client raster ingest that paste, drop, file selection and image replacement share
 * (`RichAssetStore.ingest`, docs/SUPPORTED_LIMITS.md#images). The English `message` is developer text and is
 * unchanged from the untyped errors it replaces; `RichUiLocale.describe` shows the catalog's `imageIngestRefused*`
 * string for the same reason.
 */
import {tagRichUiError,type RichUiStringKey} from "../ui_locale.js";

/**
 * Why a raster file was refused before it was stored:
 * - `size`: the encoded file is empty or larger than `maxFileBytes`;
 * - `type`: the bytes are not PNG, JPEG, GIF or WebP, or the declared MIME type differs from the bytes;
 * - `dimensions`: the width, height, decoded pixels or GIF frame budget exceeds the limits;
 * - `raster`: the browser (or the GIF frame walk) could not decode the image;
 * - `budget`: storing the bytes would exceed the store's `maxStoredBytes`;
 * - `count`: one insertion selected no files or more than 16.
 */
export type RichImageIngestRefusal="size"|"type"|"dimensions"|"raster"|"budget"|"count";
const keys:Readonly<Record<RichImageIngestRefusal,RichUiStringKey>>=Object.freeze({
 size:"imageIngestRefusedSize",type:"imageIngestRefusedType",dimensions:"imageIngestRefusedDimensions",
 raster:"imageIngestRefusedRaster",budget:"imageIngestRefusedBudget",count:"imageIngestRefusedCount",
});
/** A typed, localized raster ingest refusal. `code` is `breditor_rich.image_ingest.<reason>` (also usable as a `ui.refusals` key). */
export class RichImageIngestError extends Error {
 readonly code:`breditor_rich.image_ingest.${RichImageIngestRefusal}`;
 constructor(readonly reason:RichImageIngestRefusal,message:string,options?:{cause?:unknown}){
  super(message,options);this.name="RichImageIngestError";this.code=`breditor_rich.image_ingest.${reason}`;
  tagRichUiError(this,keys[reason]);
 }
}
