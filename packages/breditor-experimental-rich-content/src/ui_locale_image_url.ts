/**
 * Chrome strings of the opt-in "Image from URL" workflow (docs/IMAGE_URL_INSERTION.md).
 * Kept in a separate block so the original catalog keys and their English defaults stay byte-identical.
 * `ui_locale.ts` merges these keys into `RichUiStrings`; they are validated and overridden like any other key.
 * Each `imageUrlRefused*` key is the end-user text of one `RichImageUrlError` reason.
 */
export interface RichImageUrlUiStrings {
 readonly imageUrlLoading:string;readonly imageUrlInserted:string;
 readonly imageUrlPick?:string;readonly imageUrlPickerFailed?:string;
 readonly imageUrlRefusedPolicy:string;readonly imageUrlRefusedUrl:string;readonly imageUrlRefusedScheme:string;
 readonly imageUrlRefusedCredentials:string;readonly imageUrlRefusedIpLiteral:string;readonly imageUrlRefusedHost:string;
 readonly imageUrlRefusedLoad:string;readonly imageUrlRefusedRedirect:string;readonly imageUrlRefusedType:string;
 readonly imageUrlRefusedSize:string;readonly imageUrlRefusedRaster:string;readonly imageUrlRefusedAlt:string;
 readonly imageUrlRefusedReadOnly:string;readonly imageUrlRefusedStale:string;readonly imageUrlRefusedBusy:string;
}
/** English defaults. None of these strings take placeholders. */
export const richImageUrlUiStringsEn:Readonly<Required<RichImageUrlUiStrings>>=Object.freeze({
 imageUrlLoading:"Loading image…",imageUrlInserted:"Image inserted.",
 imageUrlPick:"Choose image",imageUrlPickerFailed:"The image picker could not select an image.",
 imageUrlRefusedPolicy:"Inserting images from a web address is not enabled in this editor.",
 imageUrlRefusedUrl:"Enter a complete image address, such as https://example.com/image.png.",
 imageUrlRefusedScheme:"Only secure https:// image addresses can be inserted.",
 imageUrlRefusedCredentials:"Image addresses cannot contain a user name or password.",
 imageUrlRefusedIpLiteral:"Image addresses must use a host name, not an IP address.",
 imageUrlRefusedHost:"Images from this address are not allowed.",
 imageUrlRefusedLoad:"The image could not be loaded.",
 imageUrlRefusedRedirect:"The image address redirected somewhere else, so it was not inserted.",
 imageUrlRefusedType:"Only PNG, JPEG, GIF and WebP images can be inserted.",
 imageUrlRefusedSize:"The image is empty or larger than the allowed size.",
 imageUrlRefusedRaster:"The image could not be decoded or stored.",
 imageUrlRefusedAlt:"Describe the image, or mark it as decorative.",
 imageUrlRefusedReadOnly:"The document is read-only.",
 imageUrlRefusedStale:"The place for the image no longer exists. Try again.",
 imageUrlRefusedBusy:"Another image is still loading.",
});
