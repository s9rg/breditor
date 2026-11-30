# Link URL policy (`safeLinkV1`)

Breditor has one link URL policy. Every path that turns a string into a
navigable link target uses it, and each path runs the same case table, so the
paths cannot disagree about whether a URL is safe or how it is spelled.

## Owners

| Layer | Module | Role |
| --- | --- | --- |
| Rust core | `crates/breditor-core/src/rich_content/safe_link_href.rs` (`is_canonical_href`) | **Authoritative.** Native admission of image links and typed autolink targets. |
| `@breditor/browser` | `packages/breditor-browser/src/safe_link_href.ts` (`canonicalSafeLinkHrefV1`, `isSafeLinkHrefV1`) | TypeScript mirror. It is the only TypeScript code that parses, canonicalizes or admits a link URL. |
| `@breditor/interchange` | `packages/breditor-interchange/src/safe_link_href.ts` | Byte-identical copy, because interchange has no runtime dependency on `@breditor/browser`. A test compares the two files. |
| Shared table | `crates/breditor-core/src/rich_content/safe_link_href_v1_cases.json` | Expected results for every consumer path. |

The public browser names are unchanged. `canonicalImageLinkHrefV1`,
`isImageLinkHrefV1`, `imageLinkRenderAttributesV1` and
`resolveInlineFormatRenderAttributes` with a `safeLinkV1` policy all call the
module above. The interchange helper `safeUrl` and its autolink mirror call the
copy.

### Consumer paths

Each of these paths runs the table:

| Path | Code | Test |
| --- | --- | --- |
| Native admission (image links) | Rust `is_canonical_href`, `RichImageHref::try_new` | `safe_link_href.rs` `native_admission_matches_the_shared_table` |
| Typed autolink | Rust `rich_autolink_candidate` | `safe_link_href.rs` `typed_autolink_matches_the_shared_table` |
| Live rendering of inline and image links | `resolveInlineFormatRenderAttributes`, `imageLinkRenderAttributesV1` | `packages/breditor-browser/src/safe_link_href.test.ts` |
| Breditor clipboard HTML (copy and paste) | `inlineFormatRenderAttributesAreCanonicalSafeLinkV1`, `parseClipboardHtmlToPlainText` | `safe_link_href.test.ts`, `clipboard_html.test.ts` |
| Link editor (Link control) | `standardInlineControls` → `link` | `packages/breditor-experimental-rich-content/tests/standard_inline_controls.test.ts` |
| Static rendering | `staticSafeHref`, `renderStaticDocument` | `packages/breditor-editor/tests/static_document.test.ts` |
| Foreign HTML paste/import, Markdown import | `importHtml`, `importMarkdown` (`html_style.ts` `safeUrl`) | `packages/breditor-interchange/tests/safe_link_href.test.ts` |
| HTML, Markdown and DOCX export (and re-import) | `exportHtml`, `exportMarkdown`, `exportDocx` / `importDocx` | same |
| Markdown autolink literals | `autolinkCandidate` (mirror of the Rust rule) | same |

## Policy

The policy admits a target only when all of the following hold:

1. **Scheme.** The raw spelling starts with exactly `http://` or `https://`.
   The scheme is matched without regard to ASCII case. Every other scheme is
   rejected, including `javascript:`, `data:` (`data:text/html` and
   `data:image/*` alike), `vbscript:`, `file:`, `blob:`, `about:`, `ftp:`,
   `mailto:`, `tel:` and `sms:`.
2. **No repair.** The input must not contain a backslash, a C0 or C1 control,
   or Unicode whitespace anywhere. This includes tab, LF and CR inside a scheme
   (`java\tscript:`), leading or trailing spaces, NBSP, U+2028 and zero-width
   spaces. The authority must be non-empty visible ASCII without `%` or `@`.
   A WHATWG parser silently strips tabs and newlines, trims spaces, fixes
   slashes and backslashes, and converts Unicode hosts. The policy rejects
   those spellings instead, so the parser can never turn what was typed into a
   different target.
3. **Absolute only.** Relative forms are rejected: `/x`, `./x`, `../x`, `x`,
   `#frag`, `?q`, protocol-relative `//host`, and `\\host`. A bookmark link
   `#name` is a separate typed internal-link path that never yields an
   external URL; see [RICH_LANGUAGE_V4.md](RICH_LANGUAGE_V4.md).
4. **Canonical result.** The WHATWG serialization must have an HTTP(S)
   protocol, no username or password, and a non-empty host. It must also
   belong to the native subset that Rust admits byte for byte:

   ```text
   href      = ("http" / "https") "://" host [":" port] path ["?" query] ["#" fragment]
   host      = ipv4 / domain              ; lowercase a-z 0-9 - _ labels, none empty, no trailing dot;
                                          ; a numeric final label must be a canonical dotted IPv4;
                                          ; an "xn--" label must be valid punycode (see IDN below)
   port      = 0-65535, no leading zero, never the scheme default (80 / 443)
   path      = "/" segments               ; no ".", "..", "%2e" dot segments
   pchar     = ALPHA / DIGIT / "-._~!$&'()*+,;=:@" / %HH
   query     = *(pchar / "/" / "?") except "'"
   fragment  = *(pchar / "/" / "?")
   ```

   IPv6 hosts and raw characters such as `|`, `^`, `[`, `]` and backticks fall
   outside the subset. They are rejected rather than repaired.
5. **Size.** Both the input and the result are at most 2,048 UTF-8 bytes.

In TypeScript, `canonicalSafeLinkHrefV1(input)` returns the canonical target or
`null`. Examples: `HTTPS://Example.COM` becomes `https://example.com/`,
`https://example.com:443/a/../b` becomes `https://example.com/b`, and
`https://example.com/ü` becomes `https://example.com/%C3%BC`.

Native admission (`is_canonical_href` and its mirror `isSafeLinkHrefV1`) has no
canonicalizer. It admits a value only when the value is already its own
canonical form. Typed autolink therefore leaves non-canonical spellings as
literal text, apart from the single empty-path repair (`https://example.com` →
`https://example.com/`).

### Entities and obfuscation

The policy works on decoded strings. HTML entities are decoded by the HTML
parser before the policy sees the value. `java&#x09;script:` therefore reaches
the policy as `java<TAB>script:` and is rejected, while `https&#58;//example.com/`
is the ordinary HTTPS URL `https://example.com/`. A literal string such as
`javascript&#58;alert(1)` that was never decoded is not an HTTP(S) URL either.
Percent-encoding does not create a scheme: `javascript%3Aalert(1)` is a
relative path and is rejected.

Markdown import passes link destinations through unchanged. markdown-it's
`normalizeLink` percent-encoding and Unicode-to-punycode host conversion are
disabled, so `[x](https://bücher.de/)` is rejected exactly as it is in the link
editor and in HTML paste.

### Internationalized domain names

- **Unicode hosts are rejected, not converted.** `https://bücher.de/`,
  `https://例え.jp/`, full-width letters (`ｅｘａｍｐｌｅ`), the ideographic full
  stop `。` and the raw Cyrillic look-alike `https://аpple.com/` are all
  rejected. Users write the ASCII-compatible punycode form
  (`https://xn--bcher-kva.de/`). Upper-case `XN--` is lowercased by
  canonicalization.
- **Punycode must be real.** Each `xn--` label must be valid RFC 3492 punycode
  that decodes to at least one non-ASCII scalar. No decoded scalar may be a
  control, a surrogate or Unicode whitespace. `xn--a` (which decodes to U+0080),
  `xn--abc-`, `xn--` and `xn--zz--` are rejected even where a browser URL
  parser would accept them.
- **Homographs stay visible.** Mixed-script and whole-script look-alike labels,
  such as `xn--pple-43d` (Cyrillic а + `pple`), are admitted. Breditor does not
  judge scripts. Breditor always stores, renders and shows the target in its
  `xn--` form and never decodes it to Unicode, so the look-alike stays
  visible in Breditor's own UI. Browsers apply their own IDN display rules
  outside the page, for example in the status bar. Applications that need a script-mixing or allowlist policy can add it
  on top.
- **Limit.** The punycode check is not full UTS #46 validation. A label can be
  decodable yet contain a scalar that a browser's IDNA mapping rejects, such as
  an upper-case non-ASCII letter. The TypeScript canonicalizer still runs the
  browser parser first, so such a value is never admitted at an input boundary
  or rendered as a link. Rust native admission alone does not run UTS #46.

## Adding a case

Add a row to `safe_link_href_v1_cases.json`:

| Field | Meaning |
| --- | --- |
| `group` | Case group |
| `input` | Decoded string |
| `html` (optional) | Raw attribute source text that decodes to `input` |
| `admitted` | Canonical target, or `null` |
| `autolink` | href that typed autolink produces when `input` is the text before a typed boundary, or `null` |
| `note` | Short description |

Then run `cargo test -p breditor-core --lib safe_link_href` and the browser,
rich-content, editor and interchange vitest suites. A change to the policy must
change the Rust owner, the TypeScript module and its interchange copy, and this
document together.
