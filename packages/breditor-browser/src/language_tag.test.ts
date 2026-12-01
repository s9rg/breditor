import { describe, expect, it } from "vitest";
import { canonicalLanguageTagV1, isCanonicalLanguageTagV1, languageTagDirectionV1 } from "./language_tag.js";
import {
  createInlineFormatRenderAttributePolicy,
  inlineFormatRenderAttributePolicyMatchesFormatDescriptor,
  inlineFormatRenderAttributesAreCanonicalForPolicy,
  resolveInlineFormatRenderAttributes,
} from "./inline_format_render_attributes.js";
import { createInlineFormatRenderManifest } from "./inline_format_render_manifest.js";
import type { BrowserProfileFormatDescriptor } from "./wasm_profile_descriptor.js";

const format = (min = 2, max = 35, presence = "required"): BrowserProfileFormatDescriptor => ({
  kind: "breditor/text-language",
  revision: 1,
  properties: [{ name: "breditor/language-tag", presence, valueType: { kind: "string", minimumUtf8Bytes: min, maximumUtf8Bytes: max } }],
}) as unknown as BrowserProfileFormatDescriptor;

/** Inline direction policy table; the same table is in packages/breditor-interchange/tests/text_language.test.ts. */
const languageDirectionTable: readonly [unknown, "ltr" | "rtl" | "auto" | null][] = [["ar","rtl"],["ar-EG","rtl"],["he","rtl"],["fa-IR","rtl"],["ur","rtl"],["yi","rtl"],["ckb","rtl"],["dv","rtl"],["arb","rtl"],["pes","rtl"],["hbo","rtl"],["rhg","auto"],["rhg-Rohg","rtl"],["rhg-Latn","ltr"],["rhg-MM","auto"],
 ["az-Arab","rtl"],["pa-Arab-PK","rtl"],["und-Hebr","rtl"],["syr-Syrc","rtl"],["und-Gara","rtl"],["und-Phlv","rtl"],["sr-Cyrl","ltr"],["ar-Latn","ltr"],["uz-Latn-UZ","ltr"],["en-Abcd","auto"],
 ["en","ltr"],["fr-CA","ltr"],["zh-Hant-TW","ltr"],["sr","ltr"],["de-CH-1996","ltr"],["pa","auto"],["pa-PK","rtl"],["pa-IN","ltr"],["az-IR","rtl"],["ku","auto"],["ku-TR","ltr"],["ug","auto"],
 ["ug-CN","rtl"],["tg","ltr"],["tg-TJ","ltr"],["tg-PK","rtl"],["tk","ltr"],["tk-TM","ltr"],["tk-AF","rtl"],["tk-IR","rtl"],["tk-Latn-AF","ltr"],["sd","auto"],["ks","auto"],["ms","auto"],["und","auto"],["qya","auto"],["ar-Zyyy","rtl"],["en-Zxxx","ltr"],["he-Qaaa","rtl"],["ar-1996","rtl"],["AR",null],["fr-ca",null],["x-none",null],["",null],[7,null]];

describe("safeLanguageTagV1", () => {
  it("derives the inline dir from the script, region-settled language or language, else auto", () => {
    for (const [tag, direction] of languageDirectionTable) expect(languageTagDirectionV1(tag)).toBe(direction);
  });
  it("canonicalizes the bounded grammar", () => {
    expect(canonicalLanguageTagV1("zh-hant-tw")).toBe("zh-Hant-TW");
    expect(canonicalLanguageTagV1("x-private")).toBeNull();
    expect(isCanonicalLanguageTagV1("fr-CA")).toBe(true);
    expect(isCanonicalLanguageTagV1("fr-ca")).toBe(false);
  });
  it("binds the exact property domain and emits a canonical lang with its derived dir", () => {
    const policy = createInlineFormatRenderAttributePolicy({ kind: "safeLanguageTagV1", propertyName: "breditor/language-tag" });
    expect(inlineFormatRenderAttributePolicyMatchesFormatDescriptor(policy, format())).toBe(true);
    for (const other of [format(1), format(2, 36), format(2, 35, "optional")]) {
      expect(inlineFormatRenderAttributePolicyMatchesFormatDescriptor(policy, other)).toBe(false);
    }
    expect(resolveInlineFormatRenderAttributes(policy, [{ name: "breditor/language-tag", value: "fr-CA" }])).toEqual([{ name: "lang", value: "fr-CA" }, { name: "dir", value: "ltr" }]);
    expect(resolveInlineFormatRenderAttributes(policy, [{ name: "breditor/language-tag", value: "und" }])).toEqual([{ name: "lang", value: "und" }, { name: "dir", value: "auto" }]);
    expect(resolveInlineFormatRenderAttributes(policy, [{ name: "breditor/language-tag", value: "ar" }])).toEqual([{ name: "lang", value: "ar" }, { name: "dir", value: "rtl" }]);
    expect(resolveInlineFormatRenderAttributes(policy, [{ name: "breditor/language-tag", value: "sr-Latn" }])).toEqual([{ name: "lang", value: "sr-Latn" }, { name: "dir", value: "ltr" }]);
    for (const value of ["fr-ca", "x-none", "", 7, true]) {
      expect(resolveInlineFormatRenderAttributes(policy, [{ name: "breditor/language-tag", value: value as string }])).toEqual([]);
    }
    expect(resolveInlineFormatRenderAttributes(policy, [{ name: "other/tag", value: "en" }])).toEqual([]);
    expect(inlineFormatRenderAttributesAreCanonicalForPolicy(policy, [{ name: "lang", value: "en-GB" }, { name: "dir", value: "ltr" }])).toBe(true);
    expect(inlineFormatRenderAttributesAreCanonicalForPolicy(policy, [{ name: "lang", value: "he" }, { name: "dir", value: "rtl" }])).toBe(true);
    expect(inlineFormatRenderAttributesAreCanonicalForPolicy(policy, [{ name: "lang", value: "en-GB" }])).toBe(false);
    expect(inlineFormatRenderAttributesAreCanonicalForPolicy(policy, [{ name: "lang", value: "he" }, { name: "dir", value: "ltr" }])).toBe(false);
    expect(inlineFormatRenderAttributesAreCanonicalForPolicy(policy, [{ name: "dir", value: "ltr" }, { name: "lang", value: "en-GB" }])).toBe(false);
    expect(inlineFormatRenderAttributesAreCanonicalForPolicy(policy, [{ name: "lang", value: "en-gb" }, { name: "dir", value: "ltr" }])).toBe(false);
    expect(inlineFormatRenderAttributesAreCanonicalForPolicy(policy, [{ name: "lang", value: "en-GB" }, { name: "dir", value: "auto" }])).toBe(false);
    expect(inlineFormatRenderAttributesAreCanonicalForPolicy(policy, [{ name: "style", value: "x" }])).toBe(false);
    expect(() => createInlineFormatRenderAttributePolicy({ kind: "safeLanguageTagV1", propertyName: "bad" })).toThrow(TypeError);
    expect(() => createInlineFormatRenderAttributePolicy({ kind: "safeLanguageTagV1", propertyName: "a/b", extra: 1 })).toThrow(TypeError);
  });
  it("requires the canonical span signature in a render manifest", () => {
    const attributes = { kind: "safeLanguageTagV1", propertyName: "breditor/language-tag" };
    expect(createInlineFormatRenderManifest({ recipes: [{ formatKind: "breditor/text-language", element: "span", classes: ["breditor-text-language"], attributes }] }).recipes).toHaveLength(1);
    expect(() => createInlineFormatRenderManifest({ recipes: [{ formatKind: "breditor/text-language", element: "span", classes: ["other"], attributes }] })).toThrow(TypeError);
    expect(() => createInlineFormatRenderManifest({ recipes: [{ formatKind: "breditor/text-language", element: "em", classes: ["breditor-text-language"], attributes }] })).toThrow(TypeError);
  });
});
