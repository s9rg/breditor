/**
 * Rich V4 image-link target subset: the one shared link URL policy. This package has no runtime
 * dependency on `@breditor/browser`, so `safe_link_href.ts` is a byte-identical copy of
 * `packages/breditor-browser/src/safe_link_href.ts` (a parity test compares the files), which
 * mirrors Rust `rich_content/safe_link_href.rs` (the Rust owner remains authoritative). See
 * `docs/LINK_URL_POLICY.md`.
 */
import {isNewSafeLinkHrefV1,isNewSafeLinkHrefV2,isSafeLinkHrefV1,isSafeLinkHrefV2,MAX_SAFE_LINK_HREF_V1_BYTES} from "./safe_link_href.js";
/** Rich V5 (`safeLinkV2`) stored image-link target, or the V1 subset for `linkPolicy` 1. */
export function isImageLinkHrefFor(value: unknown, linkPolicy: 1|2): value is string {
  return linkPolicy === 2 ? isSafeLinkHrefV2(value) : isSafeLinkHrefV1(value);
}
/** Rich V5 (`safeLinkV2`) emittable image-link target, or the V1 subset for `linkPolicy` 1. */
export function isEmittableImageLinkHrefFor(value: unknown, linkPolicy: 1|2): value is string {
  return linkPolicy === 2 ? isNewSafeLinkHrefV2(value) : isNewSafeLinkHrefV1(value);
}
export const MAX_IMAGE_LINK_HREF_V1_BYTES = MAX_SAFE_LINK_HREF_V1_BYTES;
export const imageHrefProperty = "breditor/image-href";
export const imageLinkNewWindowProperty = "breditor/image-link-new-window";

/** Whether `value` is an admitted stored link target (the frozen Rust document-admission subset). */
export function isImageLinkHrefV1(value: unknown): value is string {
  return isSafeLinkHrefV1(value);
}

/** Whether a stored target may be emitted as a link: new-input admission (real punycode too). */
export function isEmittableImageLinkHrefV1(value: unknown): value is string {
  return isNewSafeLinkHrefV1(value);
}
