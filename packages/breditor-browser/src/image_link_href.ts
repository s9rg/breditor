/**
 * Rich V4 image-link targets.
 *
 * An image link uses the one shared link URL policy (`safeLinkV1`, see
 * `safe_link_href.ts` and `docs/LINK_URL_POLICY.md`): HTTP/HTTPS only, no
 * credentials, no whitespace, controls or backslashes, at most 2,048 UTF-8
 * bytes, stored in the closed canonical subset that Rust
 * `rich_content/safe_link_href.rs` admits natively (the Rust owner remains
 * authoritative). This module only names that policy for image links and
 * emits the shared `safeLinkV1` attribute set; it has no URL logic of its own.
 */
import {
  canonicalSafeLinkHrefV1,
  isSafeLinkHrefV1,
  MAX_SAFE_LINK_HREF_V1_BYTES,
} from "./safe_link_href.js";
import {
  resolveInlineFormatRenderAttributes,
  type InlineFormatRenderAttribute,
} from "./inline_format_render_attributes.js";

/** Inclusive UTF-8 ceiling, identical to `safeLinkV1`. */
export const MAX_IMAGE_LINK_HREF_V1_BYTES = MAX_SAFE_LINK_HREF_V1_BYTES;

const HREF = "breditor/image-href";
const NEW_WINDOW = "breditor/image-link-new-window";
const POLICY = Object.freeze({ kind: "safeLinkV1" as const, hrefProperty: HREF, openInNewWindowProperty: NEW_WINDOW });

/**
 * Whether `value` is an admitted canonical link target (the exact Rust
 * subset). Every admitted value is its own WHATWG URL serialization.
 */
export function isImageLinkHrefV1(value: unknown): value is string {
  return isSafeLinkHrefV1(value);
}

/**
 * Canonical admitted target for user or imported input, or `null`
 * (`HTTPS://Example.COM` becomes `https://example.com/`).
 */
export function canonicalImageLinkHrefV1(value: unknown): string | null {
  return canonicalSafeLinkHrefV1(value);
}

/**
 * Exact `<a>` attributes for one image link, produced by the inline
 * `safeLinkV1` attribute policy: `href`, plus `rel="noopener noreferrer"` and
 * `target="_blank"` for a new window. Unsafe input yields an empty list.
 */
export function imageLinkRenderAttributesV1(href: string, newWindow: boolean): readonly InlineFormatRenderAttribute[] {
  return resolveInlineFormatRenderAttributes(POLICY, [{ name: HREF, value: href }, { name: NEW_WINDOW, value: newWindow }]);
}
