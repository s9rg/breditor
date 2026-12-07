/**
 * The one link URL policy (`safeLinkV1`) for every TypeScript link path.
 *
 * Rendering, the link editor, Breditor clipboard HTML, foreign HTML/Markdown/
 * DOCX import and export, image links and Markdown autolink all decide link
 * targets here. This file mirrors the authoritative Rust owner
 * `crates/breditor-core/src/rich_content/safe_link_href.rs`;
 * `@breditor/interchange` (which has no runtime dependency on this package)
 * keeps a byte-identical copy in `src/safe_link_href.ts`, and a parity test
 * compares the two files. The shared case table
 * `crates/breditor-core/src/rich_content/safe_link_href_v1_cases.json` runs
 * against the Rust owner and every consumer path. See
 * `docs/LINK_URL_POLICY.md`.
 *
 * Policy: only absolute, credential-free `http:`/`https:` URLs are admitted.
 * Every other scheme (`javascript:`, `data:`, `vbscript:`, `mailto:`, `tel:`
 * …) and every relative form (`/x`, `./x`, `#frag`, `?q`, protocol-relative
 * `//host`) is rejected. Hosts are ASCII: an internationalized host must be
 * typed in its punycode (`xn--`) spelling, which must decode to a real
 * non-ASCII label; a raw Unicode host is rejected rather than converted, so a
 * homograph-prone host is always stored and shown as visible `xn--` text.
 *
 * Two levels mirror Rust: {@link isSafeLinkHrefV1} is the frozen stored-value
 * subset (V4 document admission; never tightened), and
 * {@link isNewSafeLinkHrefV1} adds the real-punycode check that every new input
 * and every render goes through ({@link canonicalSafeLinkHrefV1} uses it), so a
 * stored value that passes only the first check loads but renders inert.
 *
 * Rich V5 selects `safeLinkV2` instead ({@link canonicalSafeLinkHrefV2},
 * mirroring Rust `safe_link_href_v2.rs` and run by
 * `safe_link_href_v2_cases.json`): exactly this policy for http(s), plus
 * canonical `mailto:`, `tel:` and `sms:` targets. V1–V4 never use it.
 *
 * This module is self-contained (no imports) so the interchange copy stays
 * byte-identical, and it captures `URL` and its getters at load time.
 */

/** Inclusive UTF-8 ceiling of a link target, before and after canonicalization. */
export const MAX_SAFE_LINK_HREF_V1_BYTES = 2_048;

const APPLY = Reflect.apply;
const GET_OWN_PROPERTY_DESCRIPTOR = Reflect.getOwnPropertyDescriptor;
const GET_PROTOTYPE_OF = Reflect.getPrototypeOf;
const STRING_CHAR_CODE_AT = String.prototype.charCodeAt;
const URL_CONSTRUCTOR = URL;
const URL_PROTOCOL_GETTER = urlGetter("protocol");
const URL_USERNAME_GETTER = urlGetter("username");
const URL_PASSWORD_GETTER = urlGetter("password");
const URL_HOSTNAME_GETTER = urlGetter("hostname");
const URL_HREF_GETTER = urlGetter("href");

/**
 * Canonical admitted link target for user, stored or imported input, or `null`.
 *
 * The raw spelling must start with exactly `http://` or `https://` (ASCII
 * case-insensitive), have a non-empty visible-ASCII authority without `%` or
 * `@`, and contain no backslash, control or Unicode whitespace anywhere, so
 * WHATWG parser repair (tab/newline stripping, slash and backslash fixing,
 * credentials, Unicode-to-punycode host conversion) can never change what the
 * user wrote into something else. The WHATWG serialization must then be
 * credential-free HTTP(S). Characters a WHATWG parser leaves raw in the path,
 * query or fragment but the native subset excludes (`|`, `^`, `[`, `]`, a
 * backtick, `{`, `}`, and `#` inside the fragment) are percent-encoded, which
 * servers decode to the same bytes, so links such as `?var-x=a|b` keep working.
 * The result must fit 2,048 UTF-8 bytes and pass {@link isNewSafeLinkHrefV1},
 * so every admitted result is a value the Rust owner admits byte for byte.
 */
export function canonicalSafeLinkHrefV1(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const sourceBytes = unicodeScalarUtf8Length(value);
  if (
    sourceBytes === null ||
    sourceBytes === 0 ||
    sourceBytes > MAX_SAFE_LINK_HREF_V1_BYTES ||
    !rawAbsoluteHttpUrlIsAdmissible(value)
  ) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL_CONSTRUCTOR(value);
  } catch {
    return null;
  }
  const protocol = readUrlString(URL_PROTOCOL_GETTER, parsed);
  const username = readUrlString(URL_USERNAME_GETTER, parsed);
  const password = readUrlString(URL_PASSWORD_GETTER, parsed);
  const hostname = readUrlString(URL_HOSTNAME_GETTER, parsed);
  const canonical = readUrlString(URL_HREF_GETTER, parsed);
  if (
    (protocol !== "http:" && protocol !== "https:") ||
    username !== "" ||
    password !== "" ||
    hostname === "" ||
    canonical === null
  ) {
    return null;
  }
  const encoded = encodeOutsideSubset(canonical);
  return isNewSafeLinkHrefV1(encoded) ? encoded : null;
}

const SUBSET_ESCAPES: Readonly<Record<string, string>> = Object.freeze({
  "|": "%7C", "^": "%5E", "[": "%5B", "]": "%5D", "`": "%60", "{": "%7B", "}": "%7D",
});

/** Percent-encodes subset-excluded ASCII after the authority (the host is untouched). */
function encodeOutsideSubset(canonical: string): string {
  const scheme = canonical.indexOf("://") + 3;
  const slash = canonical.indexOf("/", scheme);
  if (scheme < 3 || slash < 0) return canonical;
  let out = canonical.slice(0, slash), fragment = false;
  for (let index = slash; index < canonical.length; index += 1) {
    const c = canonical[index]!;
    if (c === "#") {
      out += fragment ? "%23" : c;
      fragment = true;
    } else out += SUBSET_ESCAPES[c] ?? c;
  }
  return out;
}

const PCHAR = /^[A-Za-z0-9\-._~!$&'()*+,;=:@]$/u;
const isPchar = (c: string): boolean => PCHAR.test(c);
const isQueryChar = (c: string): boolean => c === "/" || c === "?" || isPchar(c);
const HEX = /^[0-9A-Fa-f]{2}$/u;

function validChars(value: string, allowed: (c: string) => boolean): boolean {
  for (let index = 0; index < value.length;) {
    const c = value[index]!;
    if (c === "%") {
      if (!HEX.test(value.slice(index + 1, index + 3))) return false;
      index += 3;
    } else if (allowed(c)) index += 1;
    else return false;
  }
  return true;
}

function validSegment(segment: string): boolean {
  const lower = segment.toLowerCase();
  return ![".", "..", "%2e", ".%2e", "%2e.", "%2e%2e"].includes(lower) && validChars(segment, isPchar);
}

function validPort(port: string, defaultPort: number): boolean {
  if (!/^(0|[1-9][0-9]{0,4})$/u.test(port)) return false;
  const value = Number(port);
  return value <= 65_535 && value !== defaultPort;
}

function validHost(host: string): boolean {
  if (host === "") return false;
  const labels = host.split(".");
  if (labels.some(label => !/^[a-z0-9_-]+$/u.test(label))) return false;
  const last = labels[labels.length - 1]!;
  const numeric = /^[0-9]+$/u.test(last) || last.startsWith("0x");
  if (!numeric) return true;
  return labels.length === 4 && labels.every(label => /^(0|[1-9][0-9]{0,2})$/u.test(label) && Number(label) <= 255);
}

/** RFC 3492 punycode for at least one admissible non-ASCII scalar (Rust `valid_punycode`). */
function validPunycode(encoded: string): boolean {
  const dash = encoded.lastIndexOf("-");
  const basicLength = dash < 0 ? 0 : dash, extended = encoded.slice(dash + 1);
  if (extended === "") return false;
  let length = basicLength, codePoint = 0x80, index = 0, bias = 72, position = 0;
  while (position < extended.length) {
    const previous = index;
    let weight = 1;
    for (let k = 36; ; k += 36) {
      const unit = extended.charCodeAt(position++);
      const digit = unit >= 0x61 && unit <= 0x7a ? unit - 0x61 : unit >= 0x30 && unit <= 0x39 ? unit - 0x30 + 26 : -1;
      if (digit < 0) return false;
      index += digit * weight;
      if (index > 0xffff_ffff) return false;
      const threshold = k <= bias ? 1 : k >= bias + 26 ? 26 : k - bias;
      if (digit < threshold) break;
      weight *= 36 - threshold;
      if (weight > 0xffff_ffff) return false;
    }
    length += 1;
    bias = punycodeAdapt(index - previous, length, previous === 0);
    codePoint += Math.floor(index / length);
    if (codePoint > 0xffff_ffff) return false;
    index %= length;
    if (!admissibleIdnScalar(codePoint)) return false;
    index += 1;
  }
  return true;
}

function punycodeAdapt(delta: number, points: number, first: boolean): number {
  delta = first ? Math.floor(delta / 700) : Math.floor(delta / 2);
  delta += Math.floor(delta / points);
  let k = 0;
  while (delta > ((36 - 1) * 26) / 2) {
    delta = Math.floor(delta / (36 - 1));
    k += 36;
  }
  return k + Math.floor((36 * delta) / (delta + 38));
}

function admissibleIdnScalar(value: number): boolean {
  return value >= 0xa0 && value <= 0x10_ffff && !(value >= 0xd800 && value <= 0xdfff) &&
    !isControlOrUnicodeWhitespace(value);
}

/**
 * New-input admission (Rust `is_new_canonical_href`): {@link isSafeLinkHrefV1}
 * plus valid punycode for every `xn--` host label. Inputs, renders, exports and
 * autolink use this; stored-document admission uses {@link isSafeLinkHrefV1}.
 */
export function isNewSafeLinkHrefV1(value: unknown): value is string {
  if (!isSafeLinkHrefV1(value)) return false;
  const rest = value.slice(value.indexOf("://") + 3), end = rest.search(/[/?#]/u);
  const authority = end < 0 ? rest : rest.slice(0, end), colon = authority.indexOf(":");
  const host = colon < 0 ? authority : authority.slice(0, colon);
  return host.split(".").every(label => !label.startsWith("xn--") || validPunycode(label.slice(4)));
}

/**
 * Whether `value` is an admitted stored link target: exactly the frozen Rust
 * `is_canonical_href` subset (V4 document admission; no punycode check). Every admitted value is its own WHATWG URL
 * serialization (all ASCII, at most 2,048 bytes, lowercase host, no default
 * port, no dot segments, no quotes, angle brackets, backticks, braces, pipes
 * or carets). No canonicalization is attempted.
 */
export function isSafeLinkHrefV1(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_SAFE_LINK_HREF_V1_BYTES) return false;
  for (let index = 0; index < value.length; index += 1) if (value.charCodeAt(index) > 0x7f) return false;
  let rest: string, defaultPort: number;
  if (value.startsWith("https://")) { rest = value.slice(8); defaultPort = 443; }
  else if (value.startsWith("http://")) { rest = value.slice(7); defaultPort = 80; }
  else return false;
  const end = rest.search(/[/?#]/u), authorityEnd = end < 0 ? rest.length : end;
  const authority = rest.slice(0, authorityEnd);
  rest = rest.slice(authorityEnd);
  const colon = authority.indexOf(":");
  const host = colon < 0 ? authority : authority.slice(0, colon);
  if (!validHost(host) || colon >= 0 && !validPort(authority.slice(colon + 1), defaultPort)) return false;
  if (!rest.startsWith("/")) return false;
  rest = rest.slice(1);
  const hash = rest.indexOf("#");
  const beforeFragment = hash < 0 ? rest : rest.slice(0, hash), fragment = hash < 0 ? null : rest.slice(hash + 1);
  const question = beforeFragment.indexOf("?");
  const path = question < 0 ? beforeFragment : beforeFragment.slice(0, question), query = question < 0 ? null : beforeFragment.slice(question + 1);
  return path.split("/").every(validSegment) &&
    (query === null || validChars(query, c => c !== "'" && isQueryChar(c))) &&
    (fragment === null || validChars(fragment, isQueryChar));
}

/** Inclusive UTF-8 ceiling of a `safeLinkV2` target (identical to `safeLinkV1`). */
export const MAX_SAFE_LINK_HREF_V2_BYTES = MAX_SAFE_LINK_HREF_V1_BYTES;

/**
 * Rich V5 `safeLinkV2` (Rust `safe_link_href_v2.rs`): `safeLinkV1` plus
 * canonical `mailto:`, `tel:` and `sms:` targets. An `http:`/`https:` input
 * goes through {@link canonicalSafeLinkHrefV1} unchanged. A contact input only
 * has its ASCII scheme lowercased (`MAILTO:` becomes `mailto:`); everything
 * after the colon must already be canonical (no other repair), so the result
 * is admitted by {@link isNewSafeLinkHrefV2} and by the Rust owner byte for
 * byte. Every other scheme and every relative form is `null`.
 */
export function canonicalSafeLinkHrefV2(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const colon = value.indexOf(":");
  const scheme = colon > 0 && /^[A-Za-z]+$/u.test(value.slice(0, colon)) ? value.slice(0, colon).toLowerCase() : "";
  if (scheme === "mailto" || scheme === "tel" || scheme === "sms") {
    const candidate = scheme + value.slice(colon);
    return isContactHrefV2(candidate) ? candidate : null;
  }
  return canonicalSafeLinkHrefV1(value);
}

/** Stored-value `safeLinkV2` admission (Rust `RichLinkPolicy::SafeLinkV2.admits_stored`). */
export function isSafeLinkHrefV2(value: unknown): value is string {
  return isSafeLinkHrefV1(value) || isContactHrefV2(value);
}

/** New-input `safeLinkV2` admission (Rust `RichLinkPolicy::SafeLinkV2.admits_new`). */
export function isNewSafeLinkHrefV2(value: unknown): value is string {
  return isNewSafeLinkHrefV1(value) || isContactHrefV2(value);
}

/**
 * Whether `value` is a canonical `safeLinkV2` contact target (Rust
 * `is_canonical_contact_href`): `mailto:` address lists with optional
 * `subject`/`body`/`cc`/`bcc` fields, or `tel:`/`sms:` global numbers (`sms:`
 * with an optional `?body=`). See `docs/LINK_URL_POLICY.md`, "safeLinkV2".
 */
export function isContactHrefV2(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_SAFE_LINK_HREF_V2_BYTES) return false;
  for (let index = 0; index < value.length; index += 1) if (value.charCodeAt(index) > 0x7f) return false;
  if (value.startsWith("mailto:")) return contactMailto(value.slice(7));
  if (value.startsWith("tel:")) return contactGlobalNumber(value.slice(4));
  if (value.startsWith("sms:")) {
    const rest = value.slice(4), question = rest.indexOf("?");
    if (question < 0) return contactGlobalNumber(rest);
    const query = rest.slice(question + 1);
    return contactGlobalNumber(rest.slice(0, question)) && query.startsWith("body=") && contactTextValue(query.slice(5));
  }
  return false;
}

function contactMailto(rest: string): boolean {
  const question = rest.indexOf("?");
  if (!contactAddressList(question < 0 ? rest : rest.slice(0, question))) return false;
  if (question < 0) return true;
  const seen = new Set<string>();
  return rest.slice(question + 1).split("&").every(field => {
    const equals = field.indexOf("=");
    if (equals < 0) return false;
    const name = field.slice(0, equals), value = field.slice(equals + 1);
    let valid: boolean;
    if (name === "subject" || name === "body") valid = contactTextValue(value);
    else if (name === "cc" || name === "bcc") valid = contactAddressList(value);
    else return false;
    if (!valid || seen.has(name)) return false;
    seen.add(name);
    return true;
  });
}

function contactAddressList(value: string): boolean {
  return value.split(",").every(address => {
    const at = address.indexOf("@");
    if (at < 0) return false;
    const local = address.slice(0, at), domain = address.slice(at + 1);
    return local.length >= 1 && local.length <= 64 &&
      local.split(".").every(atom => /^[A-Za-z0-9!$'*+_~-]+$/u.test(atom)) &&
      contactDomain(domain);
  });
}

function contactDomain(domain: string): boolean {
  if (domain.length === 0 || domain.length > 253) return false;
  const labels = domain.split(".");
  return labels.length >= 2 &&
    labels.every(label => /^[a-z0-9-]{1,63}$/u.test(label) && !label.startsWith("-") && !label.endsWith("-") &&
      (!label.startsWith("xn--") || validPunycode(label.slice(4)))) &&
    !/^[0-9]+$/u.test(labels[labels.length - 1]!);
}

function contactGlobalNumber(value: string): boolean {
  if (!/^\+[0-9][0-9().-]*$/u.test(value) || !/[0-9]$/u.test(value)) return false;
  const digits = value.replace(/[^0-9]/gu, "").length;
  return digits >= 3 && digits <= 15;
}

/** `subject`/`body` text: uppercase escapes that never encode an unreserved byte. */
function contactTextValue(value: string): boolean {
  for (let index = 0; index < value.length;) {
    const c = value[index]!;
    if (c === "%") {
      const pair = value.slice(index + 1, index + 3);
      if (!/^[0-9A-F]{2}$/u.test(pair) || /^[A-Za-z0-9._~-]$/u.test(String.fromCharCode(Number.parseInt(pair, 16)))) return false;
      index += 3;
    } else if (/^[A-Za-z0-9._~!$'()*+,;:@/?-]$/u.test(c)) index += 1;
    else return false;
  }
  return true;
}

/**
 * Rejects ambiguous special-URL spellings before invoking the URL parser.
 *
 * WHATWG parsers intentionally repair inputs such as excess slashes and
 * backslashes. That behavior is useful for navigation but is too permissive
 * for a security boundary. The raw spelling must therefore contain exactly
 * `http://` or `https://`, followed immediately by a non-empty visible-ASCII
 * authority. Raw credentials, percent escapes in the authority, and every
 * backslash are rejected even if parsing would later erase or reinterpret
 * them. Internationalized host names remain available through their explicit
 * ASCII-compatible (`xn--`) spelling.
 */
function rawAbsoluteHttpUrlIsAdmissible(value: string): boolean {
  const authorityStart = rawHttpAuthorityStart(value);
  if (authorityStart === null || authorityStart >= value.length) return false;
  let authorityLength = 0;
  let insideAuthority = true;
  for (let index = authorityStart; index < value.length; index += 1) {
    const unit = stringCharCodeAt(value, index);
    if (unit === 0x5c || isControlOrUnicodeWhitespace(unit)) return false;
    if (insideAuthority && (unit === 0x2f || unit === 0x3f || unit === 0x23)) {
      if (authorityLength === 0) return false;
      insideAuthority = false;
      continue;
    }
    if (insideAuthority) {
      if (unit > 0x7e || unit === 0x25 || unit === 0x40) return false;
      authorityLength += 1;
    }
  }
  return authorityLength > 0;
}

function rawHttpAuthorityStart(value: string): 7 | 8 | null {
  if (
    value.length >= 7 &&
    asciiUnitEqualsIgnoreCase(stringCharCodeAt(value, 0), 0x68) &&
    asciiUnitEqualsIgnoreCase(stringCharCodeAt(value, 1), 0x74) &&
    asciiUnitEqualsIgnoreCase(stringCharCodeAt(value, 2), 0x74) &&
    asciiUnitEqualsIgnoreCase(stringCharCodeAt(value, 3), 0x70)
  ) {
    if (
      stringCharCodeAt(value, 4) === 0x3a &&
      stringCharCodeAt(value, 5) === 0x2f &&
      stringCharCodeAt(value, 6) === 0x2f
    ) {
      return 7;
    }
    if (
      asciiUnitEqualsIgnoreCase(stringCharCodeAt(value, 4), 0x73) &&
      value.length >= 8 &&
      stringCharCodeAt(value, 5) === 0x3a &&
      stringCharCodeAt(value, 6) === 0x2f &&
      stringCharCodeAt(value, 7) === 0x2f
    ) {
      return 8;
    }
  }
  return null;
}

function asciiUnitEqualsIgnoreCase(unit: number, lowercase: number): boolean {
  return unit === lowercase || unit === lowercase - 0x20;
}

function isControlOrUnicodeWhitespace(unit: number): boolean {
  return unit <= 0x20 ||
    (unit >= 0x7f && unit <= 0x9f) ||
    unit === 0x00a0 ||
    unit === 0x1680 ||
    (unit >= 0x2000 && unit <= 0x200a) ||
    unit === 0x2028 ||
    unit === 0x2029 ||
    unit === 0x202f ||
    unit === 0x205f ||
    unit === 0x3000;
}

type UrlGetter = (this: URL) => unknown;

function urlGetter(name: string): UrlGetter | null {
  try {
    let current: object | null = URL_CONSTRUCTOR.prototype;
    for (let depth = 0; depth < 4 && current !== null; depth += 1) {
      const descriptor = GET_OWN_PROPERTY_DESCRIPTOR(current, name);
      if (typeof descriptor?.get === "function") return descriptor.get as UrlGetter;
      current = GET_PROTOTYPE_OF(current);
    }
    return null;
  } catch {
    return null;
  }
}

function readUrlString(getter: UrlGetter | null, value: URL): string | null {
  if (getter === null) return null;
  try {
    const candidate = APPLY(getter, value, []);
    return typeof candidate === "string" ? candidate : null;
  } catch {
    return null;
  }
}

function unicodeScalarUtf8Length(value: string): number | null {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const unit = stringCharCodeAt(value, index);
    if (unit <= 0x7f) {
      bytes += 1;
    } else if (unit <= 0x7ff) {
      bytes += 2;
    } else if (unit >= 0xd800 && unit <= 0xdbff) {
      const trailing = stringCharCodeAt(value, index + 1);
      if (!Number.isInteger(trailing) || trailing < 0xdc00 || trailing > 0xdfff) return null;
      bytes += 4;
      index += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return null;
    } else {
      bytes += 3;
    }
    if (bytes > MAX_SAFE_LINK_HREF_V1_BYTES) return bytes;
  }
  return bytes;
}

function stringCharCodeAt(value: string, index: number): number {
  return APPLY(STRING_CHAR_CODE_AT, value, [index]) as number;
}
