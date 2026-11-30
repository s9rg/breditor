/**
 * Bounded BCP 47 language-tag grammar of rich V4 text language. This package has no
 * runtime dependency on `@breditor/browser`, so it keeps an identical copy of
 * `packages/breditor-browser/src/language_tag.ts`; a parity test compares both.
 *
 * Mirrors Rust `rich_content/text_language.rs` exactly (the Rust owner remains
 * authoritative):
 * `language ["-" script] ["-" region] *("-" variant)`, at most 35 ASCII bytes,
 * language 2–3 or 5–8 letters, script 4 letters, region 2 letters or 3 digits,
 * variant 5–8 alphanumerics or a digit plus 3 alphanumerics, no duplicate
 * variants. Extended language subtags, extensions, private use (`x-…`) and
 * grandfathered irregular tags are rejected; `_` is not a separator.
 */
export const MAX_LANGUAGE_TAG_V1_BYTES = 35;
export const MIN_LANGUAGE_TAG_V1_BYTES = 2;
const ALPHA = /^[A-Za-z]+$/u;
const DIGITS = /^[0-9]+$/u;
const SHAPE = /^[A-Za-z0-9-]+$/u;

/**
 * Canonical case form of a well-formed tag (language lowercase, Script
 * titlecase, REGION uppercase, variants lowercase), or `null` when the value is
 * not a well-formed bounded tag. Case alone never causes rejection.
 */
export function canonicalLanguageTagV1(value: unknown): string | null {
  if (typeof value !== "string" || value.length < MIN_LANGUAGE_TAG_V1_BYTES ||
    value.length > MAX_LANGUAGE_TAG_V1_BYTES || !SHAPE.test(value)) return null;
  const subtags = value.split("-");
  const output: string[] = [];
  let index = 0;
  const language = subtags[index++]!;
  if (!ALPHA.test(language) || !(language.length <= 3 && language.length >= 2 || language.length >= 5 && language.length <= 8)) return null;
  output.push(language.toLowerCase());
  const script = subtags[index];
  if (script !== undefined && script.length === 4 && ALPHA.test(script)) {
    output.push(script[0]!.toUpperCase() + script.slice(1).toLowerCase());
    index++;
  }
  const region = subtags[index];
  if (region !== undefined && (region.length === 2 && ALPHA.test(region) || region.length === 3 && DIGITS.test(region))) {
    output.push(region.toUpperCase());
    index++;
  }
  const variants = new Set<string>();
  for (; index < subtags.length; index++) {
    const variant = subtags[index]!;
    const shaped = variant.length >= 5 && variant.length <= 8 || variant.length === 4 && DIGITS.test(variant[0]!);
    const lower = variant.toLowerCase();
    if (!shaped || variants.has(lower)) return null;
    variants.add(lower);
    output.push(lower);
  }
  return output.join("-");
}

/** Whether a value is already exactly the canonical stored form. */
export function isCanonicalLanguageTagV1(value: unknown): value is string {
  return typeof value === "string" && canonicalLanguageTagV1(value) === value;
}

/** Inline base direction a text-language run renders with (`dir` attribute). */
export type LanguageTagDirectionV1 = "ltr" | "rtl" | "auto";
/**
 * ISO 15924 scripts written right to left (Unicode `Bidi_Class` R/AL scripts,
 * including historic ones).
 */
const RTL_SCRIPTS: ReadonlySet<string> = new Set([
  "Adlm", "Arab", "Aran", "Armi", "Avst", "Chrs", "Cprt", "Elym", "Hatr", "Hebr",
  "Hung", "Khar", "Lydi", "Mand", "Mani", "Mend", "Merc", "Mero", "Narb", "Nbat",
  "Nkoo", "Orkh", "Ougr", "Palm", "Phli", "Phlp", "Phnx", "Prti", "Rohg", "Samr",
  "Sarb", "Sogd", "Sogo", "Syrc", "Syre", "Syrj", "Syrn", "Thaa", "Yezi",
]);
/**
 * Primary languages whose default script (CLDR likely subtags) is written right
 * to left. A tag naming one of these without a script subtag renders `rtl`.
 */
const RTL_LANGUAGES: ReadonlySet<string> = new Set([
  "ar", "arc", "arq", "ars", "ary", "arz", "acm", "aeb", "afb", "ajp", "apc", "apd",
  "azb", "bal", "bqi", "ckb", "dv", "fa", "glk", "he", "iw", "ji", "khw", "ks",
  "lad", "lrc", "mzn", "nqo", "pnb", "prs", "ps", "sd", "sdh", "skr", "syr", "ug",
  "ur", "yi",
]);

/**
 * The `dir` a canonical text-language tag renders with (docs/RICH_LANGUAGE_V4.md,
 * "Inline direction"). A script subtag decides first: a right-to-left script is
 * `rtl`, any other real script is `ltr`, and the special or private-use codes
 * (`Zyyy`, `Zinh`, `Zxxx`, `Zzzz`, `Zmth`, `Zsym`, `Zsye`, `Qaaa`–`Qabx`) say
 * nothing and fall through. Without a usable script, a primary language whose
 * default script is right to left is `rtl`; every other tag (including `und`)
 * is `auto`, so the browser takes the run's direction from its first strong
 * character. Returns `null` for a value that is not a canonical tag.
 */
export function languageTagDirectionV1(value: unknown): LanguageTagDirectionV1 | null {
  if (!isCanonicalLanguageTagV1(value)) return null;
  const subtags = value.split("-");
  const script = subtags[1];
  if (script !== undefined && script.length === 4 && ALPHA.test(script) && !/^(?:Z|Qa)/u.test(script)) {
    return RTL_SCRIPTS.has(script) ? "rtl" : "ltr";
  }
  return RTL_LANGUAGES.has(subtags[0]!) ? "rtl" : "auto";
}
