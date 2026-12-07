import { describe, expect, it } from "vitest";
import SAFE_LINK_HREF_V2_TABLE from "../../../crates/breditor-core/src/rich_content/safe_link_href_v2_cases.json" with { type: "json" };
import SAFE_LINK_HREF_V1_TABLE from "../../../crates/breditor-core/src/rich_content/safe_link_href_v1_cases.json" with { type: "json" };
import {
  canonicalSafeLinkHrefV1,
  canonicalSafeLinkHrefV2,
  isContactHrefV2,
  isNewSafeLinkHrefV1,
  isNewSafeLinkHrefV2,
  isSafeLinkHrefV1,
  isSafeLinkHrefV2,
} from "./safe_link_href.js";
import {
  createInlineFormatRenderAttributePolicy,
  inlineFormatRenderAttributesAreCanonicalSafeLinkV2,
  resolveInlineFormatRenderAttributes,
} from "./inline_format_render_attributes.js";
import {
  canonicalImageLinkHrefV2,
  imageLinkRenderAttributesV1,
  imageLinkRenderAttributesV2,
  isImageLinkHrefV2,
} from "./image_link_href.js";

/** Shared rich V5 `safeLinkV2` table owned by Rust `safe_link_href_v2.rs`. */
interface Case {
  readonly group: string;
  readonly input: string;
  readonly admitted: string | null;
  readonly stored?: boolean;
  readonly note: string;
}
const CASES: readonly Case[] = SAFE_LINK_HREF_V2_TABLE.cases;
const V1_CASES: readonly { readonly input: string; readonly admitted: string | null }[] = SAFE_LINK_HREF_V1_TABLE.cases;
const label = (row: Case): string => `${row.group}: ${row.note} ${JSON.stringify(row.input).slice(0, 80)}`;
const V2 = Object.freeze({ kind: "safeLinkV2" as const, hrefProperty: "example/href", openInNewWindowProperty: "example/new-window" });
const V1 = Object.freeze({ ...V2, kind: "safeLinkV1" as const });
const resolve = (policy: typeof V1 | typeof V2, href: string, newWindow: boolean) =>
  resolveInlineFormatRenderAttributes(policy, [{ name: "example/href", value: href }, { name: "example/new-window", value: newWindow }]);

describe("safeLinkV2 shared table", () => {
  it("loads the Rust-owned table", () => {
    expect(SAFE_LINK_HREF_V2_TABLE.policy).toBe("safeLinkV2");
    expect(CASES.length).toBeGreaterThan(60);
  });

  it("canonicalizes and admits exactly like the Rust owner", () => {
    for (const row of CASES) {
      expect(canonicalSafeLinkHrefV2(row.input), label(row)).toBe(row.admitted);
      const fresh = row.admitted === row.input;
      expect(isNewSafeLinkHrefV2(row.input), label(row)).toBe(fresh);
      expect(isSafeLinkHrefV2(row.input), label(row)).toBe(row.stored ?? fresh);
      if (row.admitted !== null) {
        // Fixed point: the canonical form canonicalizes to itself.
        expect(canonicalSafeLinkHrefV2(row.admitted), label(row)).toBe(row.admitted);
        expect(isNewSafeLinkHrefV2(row.admitted), label(row)).toBe(true);
      }
    }
  });

  it("is exactly safeLinkV1 for http(s) and never widens V1", () => {
    for (const row of V1_CASES) {
      if (/^(mailto|tel|sms):/iu.test(row.input)) continue;
      expect(canonicalSafeLinkHrefV2(row.input), row.input).toBe(canonicalSafeLinkHrefV1(row.input));
      expect(isSafeLinkHrefV2(row.input), row.input).toBe(isSafeLinkHrefV1(row.input));
      expect(isNewSafeLinkHrefV2(row.input), row.input).toBe(isNewSafeLinkHrefV1(row.input));
    }
    for (const row of CASES.filter(row => row.group !== "http" && row.admitted !== null)) {
      expect(canonicalSafeLinkHrefV1(row.input), label(row)).toBeNull();
      expect(isSafeLinkHrefV1(row.admitted), label(row)).toBe(false);
    }
  });
});

describe("safeLinkV2 rendering", () => {
  it("accepts the safeLinkV2 attribute policy kind", () => {
    expect(createInlineFormatRenderAttributePolicy({ ...V2 })).toEqual(V2);
    expect(() => createInlineFormatRenderAttributePolicy({ ...V2, kind: "safeLinkV3" })).toThrow(TypeError);
  });

  it("renders every admitted row as an href and refuses everything else", () => {
    for (const row of CASES) {
      const attributes = resolve(V2, row.input, false);
      if (row.admitted === null) expect(attributes, label(row)).toEqual([]);
      else expect(attributes, label(row)).toEqual([{ name: "href", value: row.admitted }]);
      expect(inlineFormatRenderAttributesAreCanonicalSafeLinkV2(attributes), label(row)).toBe(true);
    }
  });

  it("renders contact links in the same window even when the stored flag asks for a new one", () => {
    for (const href of ["mailto:jane@example.com", "tel:+15555550100", "sms:+15555550100?body=Hi"]) {
      expect(resolve(V2, href, true)).toEqual([{ name: "href", value: href }]);
      expect(imageLinkRenderAttributesV2(href, true)).toEqual([{ name: "href", value: href }]);
      // safeLinkV1 (rich V1–V4) never renders them.
      expect(resolve(V1, href, false)).toEqual([]);
      expect(imageLinkRenderAttributesV1(href, false)).toEqual([]);
      expect(isContactHrefV2(href)).toBe(true);
      expect(isImageLinkHrefV2(href)).toBe(true);
      expect(canonicalImageLinkHrefV2(href.replace(/^[a-z]+/u, scheme => scheme.toUpperCase()))).toBe(href);
    }
    expect(resolve(V2, "https://example.com/", true)).toEqual([
      { name: "href", value: "https://example.com/" },
      { name: "rel", value: "noopener noreferrer" },
      { name: "target", value: "_blank" },
    ]);
  });

  it("the inverse check refuses a contact href with new-window attributes or a non-canonical spelling", () => {
    const href = { name: "href", value: "mailto:jane@example.com" } as const;
    expect(inlineFormatRenderAttributesAreCanonicalSafeLinkV2([href])).toBe(true);
    expect(inlineFormatRenderAttributesAreCanonicalSafeLinkV2([href, { name: "rel", value: "noopener noreferrer" }, { name: "target", value: "_blank" }])).toBe(false);
    expect(inlineFormatRenderAttributesAreCanonicalSafeLinkV2([{ name: "href", value: "MAILTO:jane@example.com" }])).toBe(false);
    expect(inlineFormatRenderAttributesAreCanonicalSafeLinkV2([{ name: "href", value: "javascript:alert(1)" }])).toBe(false);
  });
});
