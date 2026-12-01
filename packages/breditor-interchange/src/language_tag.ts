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
/** ISO 15924 scripts written right to left (Unicode `Bidi_Class` R/AL), including historic ones. */
export const RTL_SCRIPTS_V1: ReadonlySet<string> = new Set([
  "Adlm", "Arab", "Aran", "Armi", "Avst", "Chrs", "Cprt", "Elym", "Gara", "Hatr",
  "Hebr", "Hung", "Khar", "Lydi", "Mand", "Mani", "Mend", "Merc", "Mero", "Narb",
  "Nbat", "Nkoo", "Orkh", "Ougr", "Palm", "Phli", "Phlp", "Phlv", "Phnx", "Prti",
  "Rohg", "Samr", "Sarb", "Sidt", "Sogd", "Sogo", "Syrc", "Syre", "Syrj", "Syrn",
  "Thaa", "Yezi",
]);
/** ISO 15924 scripts written left to right. A script on neither list renders `auto`. */
export const LTR_SCRIPTS_V1: ReadonlySet<string> = new Set([
  "Ahom", "Armn", "Bali", "Bamu", "Bass", "Batk", "Beng", "Bhks", "Bopo", "Brah",
  "Brai", "Bugi", "Buhd", "Cakm", "Cans", "Cari", "Cham", "Cher", "Copt", "Cyrl",
  "Cyrs", "Deva", "Diak", "Dogr", "Dsrt", "Dupl", "Egyp", "Elba", "Ethi", "Geok",
  "Geor", "Glag", "Gong", "Gonm", "Goth", "Gran", "Grek", "Gujr", "Guru", "Hanb",
  "Hang", "Hani", "Hano", "Hans", "Hant", "Hira", "Hluw", "Hmng", "Hmnp", "Hrkt",
  "Ital", "Jamo", "Java", "Jpan", "Kali", "Kana", "Kawi", "Khmr", "Khoj", "Kits",
  "Knda", "Kore", "Kthi", "Lana", "Laoo", "Latf", "Latg", "Latn", "Lepc", "Limb",
  "Lina", "Linb", "Lisu", "Lyci", "Mahj", "Maka", "Marc", "Medf", "Mlym", "Modi",
  "Mong", "Mroo", "Mtei", "Mult", "Mymr", "Nagm", "Nand", "Newa", "Nshu", "Ogam",
  "Olck", "Onao", "Orya", "Osge", "Osma", "Perm", "Phag", "Plrd", "Rjng", "Runr",
  "Saur", "Sgnw", "Shaw", "Shrd", "Sidd", "Sind", "Sinh", "Sora", "Soyo", "Sund",
  "Sunu", "Sylo", "Tagb", "Takr", "Tale", "Talu", "Taml", "Tang", "Tavt", "Tayo",
  "Telu", "Tfng", "Tglg", "Thai", "Tibt", "Tirh", "Tnsa", "Todr", "Toto", "Tutg",
  "Ugar", "Vaii", "Vith", "Wara", "Wcho", "Xpeo", "Xsux", "Yiii", "Zanb",
]);
/**
 * Primary languages written right to left in every script they are commonly written in (CLDR default script
 * right to left, no left-to-right alternative in common use). Rohingya (`rhg`) is not listed: its CLDR
 * default script Hanifi Rohingya is right to left, but the Latin orthography is in common use too.
 */
export const RTL_LANGUAGES_V1: ReadonlySet<string> = new Set([
  "aao", "abh", "abv", "acm", "acq", "acw", "acx", "acy", "adf", "ae", "aeb", "aec",
  "afb", "aii", "ajp", "apc", "apd", "ar", "arb", "arc", "arq", "ars", "ary", "arz",
  "auz", "avl", "ayh", "ayl", "ayn", "ayp", "azb", "bal", "bqi", "ckb", "dv", "fa",
  "glk", "hbo", "he", "iw", "ji", "jpr", "jrb", "khw", "lki", "lrc", "mzn", "nqo",
  "ota", "pbu", "pes", "pnb", "prs", "ps", "sam", "sdh", "shu", "skr", "smp",
  "ssh", "syr", "ur", "uzs", "yi",
]);
/**
 * Primary languages written left to right in every script they are commonly written in. Languages written in
 * scripts of both directions (`az`, `ha`, `kk`, `ks`, `ku`, `ky`, `ms`, `pa`, `sd`, `ug`, `uz`, Manding, Fula,
 * Berber, Ladino, …) are on neither list and render `auto` unless a region below settles them.
 * Several left-to-right scripts (Serbian, Chinese, Mongolian) still render `ltr`.
 */
export const LTR_LANGUAGES_V1: ReadonlySet<string> = new Set([
  "aa", "ab", "ady", "af", "ak", "am", "an", "as", "ast", "av", "awa", "ay", "ba", "be",
  "bg", "bh", "bho", "bi", "bn", "bo", "br", "brx", "bs", "ca", "ce", "ceb", "ch", "chm",
  "chr", "cmn", "co", "cr", "cs", "csb", "cu", "cv", "cy", "da", "de", "doi", "dsb",
  "dz", "ee", "el", "en", "eo", "es", "et", "eu", "fi", "fil", "fj", "fo", "fr", "frr",
  "fur", "fy", "ga", "gaa", "gan", "gd", "gl", "gn", "gsw", "gu", "gv", "hak", "haw",
  "hi", "hmn", "ho", "hr", "hsb", "hsn", "ht", "hu", "hy", "hz", "ia", "id", "ie", "ig",
  "ii", "ik", "in", "io", "is", "it", "iu", "ja", "jam", "jv", "jw", "ka", "kab", "kbd",
  "kea", "kg", "ki", "kj", "kl", "km", "kn", "ko", "kok", "kr", "krc", "kv", "kw", "la",
  "lb", "lg", "li", "lij", "lmo", "ln", "lo", "lt", "lu", "lv", "mag", "mai", "mdf", "mg",
  "mh", "mhr", "mi", "mk", "ml", "mn", "mni", "mo", "mr", "mt", "mwr", "my", "myv", "na",
  "nan", "nap", "nb", "nd", "nds", "ne", "ng", "nl", "nn", "no", "nr", "nso", "nv", "ny",
  "oc", "oj", "om", "or", "os", "pap", "pi", "pl", "pt", "qu", "raj", "rm", "rn", "ro",
  "rom", "ru", "rup", "rw", "sa", "sah", "sat", "sc", "scn", "sco", "se", "sg", "sh",
  "si", "sk", "sl", "sm", "sma", "smj", "smn", "sms", "sn", "so", "sq", "sr", "srn", "ss",
  "st", "su", "sv", "sw", "syl", "ta", "te", "tet", "tg", "th", "ti", "tk", "tl", "tn",
  "to", "tpi", "tr", "ts", "tsn", "tt", "tw", "ty", "tyv", "udm", "uk", "ve", "vec", "vi",
  "vo", "wa", "wo", "wuu", "xh", "yo", "yue", "za", "zgh", "zh", "zu",
]);
/**
 * Regions that settle the script of a language written in scripts of both directions: the CLDR likely
 * script for that language and region (`pa-PK` is `pa-Arab-PK`). Tajik (`tg-PK` is `tg-Arab-PK`) and Turkmen
 * are left to right by default but written in Arabic script in these regions. CLDR has no `tk-AF`/`tk-IR`
 * entry (it falls back to `tk-Latn`), but Turkmen in Afghanistan and Iran is written in Arabic script.
 */
export const REGION_DIRECTIONS_V1: ReadonlyMap<string, "ltr" | "rtl"> = new Map([
  ["az-AZ", "ltr"], ["az-IQ", "rtl"], ["az-IR", "rtl"], ["kk-CN", "rtl"], ["kk-KZ", "ltr"],
  ["ku-TR", "ltr"], ["ky-CN", "rtl"], ["ky-KG", "ltr"], ["pa-IN", "ltr"], ["pa-PK", "rtl"],
  ["sd-IN", "ltr"], ["sd-PK", "rtl"], ["tg-PK", "rtl"], ["tk-AF", "rtl"], ["tk-IR", "rtl"],
  ["ug-CN", "rtl"], ["ug-KZ", "ltr"], ["uz-AF", "rtl"], ["uz-UZ", "ltr"],
]);

/**
 * The `dir` a canonical text-language tag renders with (docs/RICH_LANGUAGE_V4.md, "Inline direction"):
 * 1. a script subtag on `RTL_SCRIPTS_V1` is `rtl`, on `LTR_SCRIPTS_V1` is `ltr`, any other script is `auto`;
 *    the special codes (`Z…`, `Qaaa`–`Qabx`) say nothing and fall through;
 * 2. a language whose region is on `REGION_DIRECTIONS_V1` takes that direction (the region's script);
 * 3. a language on `RTL_LANGUAGES_V1` is `rtl`, on `LTR_LANGUAGES_V1` is `ltr`;
 * 4. anything else (`und`, a language written in both directions, an unlisted language) is `auto`.
 * Returns `null` for a value that is not a canonical tag.
 */
export function languageTagDirectionV1(value: unknown): LanguageTagDirectionV1 | null {
  if (!isCanonicalLanguageTagV1(value)) return null;
  const subtags = value.split("-");
  const language = subtags[0]!;
  let index = 1;
  const script = subtags[index];
  if (script !== undefined && script.length === 4 && ALPHA.test(script)) {
    index++;
    if (!/^(?:Z|Qa)/u.test(script)) return RTL_SCRIPTS_V1.has(script) ? "rtl" : LTR_SCRIPTS_V1.has(script) ? "ltr" : "auto";
  }
  const region = subtags[index];
  const pinned = region === undefined ? undefined : REGION_DIRECTIONS_V1.get(`${language}-${region}`);
  if (pinned !== undefined) return pinned;
  return RTL_LANGUAGES_V1.has(language) ? "rtl" : LTR_LANGUAGES_V1.has(language) ? "ltr" : "auto";
}
