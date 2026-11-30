/**
 * Rich V4 image-link target subset: the one shared link URL policy. This package has no runtime
 * dependency on `@breditor/browser`, so `safe_link_href.ts` is a byte-identical copy of
 * `packages/breditor-browser/src/safe_link_href.ts` (a parity test compares the files), which
 * mirrors Rust `rich_content/safe_link_href.rs` (the Rust owner remains authoritative). See
 * `docs/LINK_URL_POLICY.md`.
 */
import {isSafeLinkHrefV1,MAX_SAFE_LINK_HREF_V1_BYTES} from "./safe_link_href.js";
export const MAX_IMAGE_LINK_HREF_V1_BYTES = MAX_SAFE_LINK_HREF_V1_BYTES;
export const imageHrefProperty = "breditor/image-href";
export const imageLinkNewWindowProperty = "breditor/image-link-new-window";

/** Whether `value` is an admitted canonical link target (the exact Rust subset). */
export function isImageLinkHrefV1(value: unknown): value is string {
  return isSafeLinkHrefV1(value);
}
