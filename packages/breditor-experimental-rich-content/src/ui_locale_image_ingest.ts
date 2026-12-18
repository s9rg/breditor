/**
 * End-user text of the typed image-file refusals (`RichImageIngestError`): paste, drop, file selection and image
 * replacement admit raster files through the asset store, and each refusal reason has one catalog key here.
 * `ui_locale.ts` merges these keys into `RichUiStrings`; they are validated and overridden like any other key.
 * The keys are optional in the interface so catalogs written before they existed keep type-checking.
 */
export interface RichImageIngestUiStrings {
 readonly imageIngestRefusedSize?:string;readonly imageIngestRefusedType?:string;readonly imageIngestRefusedDimensions?:string;
 readonly imageIngestRefusedRaster?:string;readonly imageIngestRefusedBudget?:string;readonly imageIngestRefusedCount?:string;
}
/** English defaults. None of these strings take placeholders. */
export const richImageIngestUiStringsEn:Readonly<Required<RichImageIngestUiStrings>>=Object.freeze({
 imageIngestRefusedSize:"The image file is empty or larger than the allowed size.",
 imageIngestRefusedType:"Only PNG, JPEG, GIF and WebP images can be added.",
 imageIngestRefusedDimensions:"The image is too wide or too tall, or has too many pixels or frames.",
 imageIngestRefusedRaster:"The image could not be decoded.",
 imageIngestRefusedBudget:"There is not enough image storage left in this editor.",
 imageIngestRefusedCount:"Add between 1 and 16 images at a time.",
});
