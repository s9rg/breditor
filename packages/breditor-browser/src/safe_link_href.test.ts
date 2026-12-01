import { describe, expect, it } from "vitest";
import SAFE_LINK_HREF_TABLE from "../../../crates/breditor-core/src/rich_content/safe_link_href_v1_cases.json" with { type: "json" };
import {
  canonicalSafeLinkHrefV1,
  isNewSafeLinkHrefV1,
  isSafeLinkHrefV1,
  MAX_SAFE_LINK_HREF_V1_BYTES,
} from "./safe_link_href.js";
import {
  inlineFormatRenderAttributesAreCanonicalSafeLinkV1,
  MAX_INLINE_FORMAT_SAFE_LINK_HREF_UTF8_BYTES,
  resolveInlineFormatRenderAttributes,
} from "./inline_format_render_attributes.js";
import {
  canonicalImageLinkHrefV1,
  imageLinkRenderAttributesV1,
  isImageLinkHrefV1,
  MAX_IMAGE_LINK_HREF_V1_BYTES,
} from "./image_link_href.js";

/** Shared table owned by the Rust policy module; every consumer test reads this same file. */
interface Case {
  readonly group: string;
  readonly input: string;
  readonly html?: string;
  readonly admitted: string | null;
  /** Frozen stored-document admission, when it differs from new-input admission. */
  readonly stored?: boolean;
  readonly autolink: string | null;
  readonly note: string;
}
const CASES: readonly Case[] = SAFE_LINK_HREF_TABLE.cases;

const LINK_POLICY = Object.freeze({
  kind: "safeLinkV1" as const,
  hrefProperty: "example/href",
  openInNewWindowProperty: "example/open-in-new-window",
});
const label = (row: Case): string => `${row.group}: ${row.note} ${JSON.stringify(row.input).slice(0, 80)}`;

describe("one link URL policy (safeLinkV1)", () => {
  it("loads the shared table and covers every required group", () => {
    expect(CASES.length).toBeGreaterThan(60);
    expect(new Set(CASES.map(row => row.group))).toEqual(new Set([
      "http", "javascript", "data", "vbscript", "other", "relative", "mailto-tel", "idn", "autolink",
    ]));
    expect(MAX_SAFE_LINK_HREF_V1_BYTES).toBe(2_048);
    expect(MAX_INLINE_FORMAT_SAFE_LINK_HREF_UTF8_BYTES).toBe(MAX_SAFE_LINK_HREF_V1_BYTES);
    expect(MAX_IMAGE_LINK_HREF_V1_BYTES).toBe(MAX_SAFE_LINK_HREF_V1_BYTES);
  });

  it("canonicalizes exactly as the table says and stays a fixed point of the Rust subset", () => {
    for (const row of CASES) {
      expect(canonicalSafeLinkHrefV1(row.input), label(row)).toBe(row.admitted);
      // Mirror of Rust `is_canonical_href`: only the canonical spelling itself is admitted natively.
      expect(isNewSafeLinkHrefV1(row.input), label(row)).toBe(row.admitted === row.input);
      // Mirror of the frozen Rust stored-value admission: never narrower than new input.
      expect(isSafeLinkHrefV1(row.input), label(row)).toBe(row.stored ?? row.admitted === row.input);
      if (row.admitted !== null) {
        expect(isNewSafeLinkHrefV1(row.admitted), label(row)).toBe(true);
        expect(canonicalSafeLinkHrefV1(row.admitted), label(row)).toBe(row.admitted);
        expect(new URL(row.admitted).href, label(row)).toBe(row.admitted);
      }
      if (row.autolink !== null) expect(canonicalSafeLinkHrefV1(row.autolink), label(row)).toBe(row.autolink);
    }
  });

  it("render: inline links emit exactly the admitted href or an inert anchor", () => {
    for (const row of CASES) {
      for (const newWindow of [false, true]) {
        const attributes = resolveInlineFormatRenderAttributes(LINK_POLICY, [
          { name: LINK_POLICY.hrefProperty, value: row.input },
          { name: LINK_POLICY.openInNewWindowProperty, value: newWindow },
        ]);
        expect(attributes, label(row)).toEqual(row.admitted === null ? [] : [
          { name: "href", value: row.admitted },
          ...(newWindow ? [{ name: "rel", value: "noopener noreferrer" }, { name: "target", value: "_blank" }] : []),
        ]);
      }
    }
  });

  it("clipboard: Breditor HTML admits only an already canonical href", () => {
    for (const row of CASES) {
      expect(
        inlineFormatRenderAttributesAreCanonicalSafeLinkV1([{ name: "href", value: row.input }]),
        label(row),
      ).toBe(row.admitted === row.input);
    }
  });

  it("image links use the same policy for canonicalization, admission and rendering", () => {
    for (const row of CASES) {
      expect(canonicalImageLinkHrefV1(row.input), label(row)).toBe(row.admitted);
      expect(isImageLinkHrefV1(row.input), label(row)).toBe(row.stored ?? row.admitted === row.input);
      expect(imageLinkRenderAttributesV1(row.input, false), label(row))
        .toEqual(row.admitted === null ? [] : [{ name: "href", value: row.admitted }]);
    }
  });

  it("rejects non-string and lone-surrogate input", () => {
    for (const value of [undefined, null, 1, {}, ["https://example.com/"], "https://example.com/\ud800"]) {
      expect(canonicalSafeLinkHrefV1(value)).toBeNull();
      expect(isSafeLinkHrefV1(value)).toBe(false);
      expect(isNewSafeLinkHrefV1(value)).toBe(false);
    }
  });
});
