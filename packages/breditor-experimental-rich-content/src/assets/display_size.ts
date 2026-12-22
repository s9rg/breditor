import {RICH_IMAGE_SIZE_MAX,RICH_IMAGE_SIZE_MIN,type RichImageSize} from "../image_resize.js";

/**
 * Initial display size of an inserted raster: its decoded size, scaled down with its aspect ratio so neither axis
 * leaves the admitted display domain (1–4096 logical pixels). Ingest admits rasters up to 16,384 pixels per side,
 * so a larger image is displayed smaller instead of failing the insertion after its bytes are stored.
 */
export function insertedImageDisplaySize(width:number,height:number):RichImageSize {
 const factor=Math.min(1,RICH_IMAGE_SIZE_MAX/Math.max(width,height));
 const axis=(value:number)=>Math.min(RICH_IMAGE_SIZE_MAX,Math.max(RICH_IMAGE_SIZE_MIN,Math.round(value*factor)));
 return Object.freeze({width:axis(width),height:axis(height)});
}
