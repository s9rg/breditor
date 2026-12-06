# Link URL policy (`safeLinkV1`)

Breditor has one link URL policy. Every path that turns a string into a
navigable link target uses it, and each path runs the same case table, so the
paths cannot disagree about whether a URL is safe or how it is spelled.

## Owners

| Layer | Module | Role |
| --- | --- | --- |
| Rust core | `crates/breditor-core/src/rich_content/safe_link_href.rs` | **Authoritative.** `is_canonical_href` is the frozen stored-value check; `is_new_canonical_href` is the new-input check. |
| `@breditor/browser` | `packages/breditor-browser/src/safe_link_href.ts` (`canonicalSafeLinkHrefV1`, `isNewSafeLinkHrefV1`, `isSafeLinkHrefV1`) | TypeScript mirror. It is the only TypeScript code that parses, canonicalizes or admits a link URL. |
| `@breditor/interchange` | `packages/breditor-interchange/src/safe_link_href.ts` | Byte-identical copy, because interchange has no runtime dependency on `@breditor/browser`. A test compares the two files. |
| Shared table | `crates/breditor-core/src/rich_content/safe_link_href_v1_cases.json` | Expected results for every consumer path. |

The public browser names are unchanged. `canonicalImageLinkHrefV1`,
`isImageLinkHrefV1`, `imageLinkRenderAttributesV1` and
`resolveInlineFormatRenderAttributes` with a `safeLinkV1` policy all call the
module above. The interchange helper `safeUrl` and its autolink mirror call the
copy.

### Two admission levels

| Level | Rust | TypeScript | Used by |
| --- | --- | --- | --- |
| Stored value (frozen) | `is_canonical_href` | `isSafeLinkHrefV1`, `isImageLinkHrefV1` | V4 document admission of image links (`RichImageHref::try_new`), local journals, shared replay (`set_image_link`), and TypeScript checks of stored documents. |
| New input | `is_new_canonical_href` | `isNewSafeLinkHrefV1`, which `canonicalSafeLinkHrefV1` applies | Typed autolink, the link editor, paste and import, live and static rendering, and every export. |

Stored-value admission is part of the frozen V4 contract and is never
tightened. A document or shared operation that an earlier build admitted loads
and replays identically, which keeps mixed-version rooms from diverging. New
input adds the real-punycode check described under
[IDN](#internationalized-domain-names). A stored value that passes only the
stored check, such as `https://xn--a.com/`, still loads. It renders as an inert
link, and export drops it with an `unsafe-link` notice.

### Scope

- **Inline links are natively admitted.** Rust schema admission requires the
  `breditor-inline/href` of every `breditor-inline/link` format to pass the
  frozen stored-value check `is_canonical_href`, the same check image links
  use. In a V4 profile with bookmarks, a `#` + bookmark-name internal target is
  admitted instead under its own grammar. Every native path goes through this
  one check: document and clipboard admission, actions, operations, local
  journal replay and shared materialization of peer frames. So no API call,
  journal or peer can store a `javascript:`, `data:`, relative or
  non-canonical target. A document or journal that holds such a target is
  **refused**, not neutralised: repairing it would change bytes and let
  replicas diverge. Every SDK input path already stored only canonical
  targets, so only hand-built input is affected. The TypeScript boundaries
  still apply the stricter new-input check.
- **Image sources follow different policies.**
  - `staticImageUrl` in `@breditor/editor` decides static `<img src>` values.
    It allows bounded `data:image/*` and root-relative paths, which a link
    never allows. Only its absolute branch reuses this canonicalizer.
  - `assets/image_url.ts` in `@breditor/experimental-rich-content` handles URL
    image insertion. It admits only `https:` URLs that pass a host allowlist,
    and it has no fragments or IP literals; see
    [IMAGE_URL_INSERTION.md](IMAGE_URL_INSERTION.md).

  Neither policy is a link policy, and the table does not cover them.

### Consumer paths

Each of these paths runs the table:

| Path | Code | Test |
| --- | --- | --- |
| Native admission (image links) | Rust `is_canonical_href` (stored) and `is_new_canonical_href` (new) | `safe_link_href.rs` `native_admission_matches_the_shared_table`, `stored_admission_stays_frozen_for_xn_labels` |
| Native admission (inline links) | Rust schema validation (`rich_content_validation.rs` `validate_safe_inline_link_href`) with `is_canonical_href` | `crates/breditor-core/tests/standard_inline_v1.rs` `native_inline_link_admission_matches_the_shared_safe_link_table` |
| Typed autolink | Rust `rich_autolink_candidate` | `safe_link_href.rs` `typed_autolink_matches_the_shared_table` |
| Live rendering of inline and image links | `resolveInlineFormatRenderAttributes`, `imageLinkRenderAttributesV1` | `packages/breditor-browser/src/safe_link_href.test.ts` |
| Breditor clipboard HTML (copy and paste) | `inlineFormatRenderAttributesAreCanonicalSafeLinkV1`, `parseClipboardHtmlToPlainText` | `safe_link_href.test.ts`, `clipboard_html.test.ts` |
| Link editor (Link control) | `standardInlineControls` → `link` | `packages/breditor-experimental-rich-content/tests/standard_inline_controls.test.ts` |
| Static rendering | `staticSafeHref`, `renderStaticDocument` | `packages/breditor-editor/tests/static_document.test.ts` |
| Foreign HTML paste/import, Markdown import | `importHtml`, `importMarkdown` (`html_style.ts` `safeUrl`) | `packages/breditor-interchange/tests/safe_link_href.test.ts` |
| HTML, Markdown and DOCX export (and re-import) | `exportHtml`, `exportMarkdown`, `exportDocx` / `importDocx` | same, plus `image_link.test.ts` for stored-only image links |
| Markdown autolink literals | `autolinkCandidate` (mirror of the Rust rule) | same |

## Policy

The policy admits a target only when all of the following hold:

1. **Scheme.** The raw spelling starts with exactly `http://` or `https://`.
   The scheme is matched without regard to ASCII case. Every other scheme is
   rejected, including `javascript:`, `data:` (`data:text/html` and
   `data:image/*` alike), `vbscript:`, `file:`, `blob:`, `about:`, `ftp:`,
   `mailto:`, `tel:` and `sms:`. The following spellings are therefore
   rejected:
   - `https:evil`, `https:/\evil`
   - the percent-encoded schemes `%6Aavascript:` and `https%3A//`
2. **No repair.** The input must not contain a backslash, a C0 or C1 control,
   or Unicode whitespace anywhere. This includes:
   - tab, LF and CR inside a scheme (`java\tscript:`)
   - leading or trailing spaces
   - NBSP, U+2028 and zero-width spaces

   The authority must be non-empty visible ASCII without `%` or `@`, so
   `https://good.com:443@evil.com/` and `https://evil.com\@good.com/` are
   rejected. Any non-ASCII character in the host is rejected too, including a
   BOM, a soft hyphen or a ZWJ. A WHATWG parser silently strips tabs and
   newlines, trims spaces, fixes slashes and backslashes, and converts Unicode
   hosts. The policy rejects those spellings instead, so the parser can never
   turn what was typed into a different target.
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
                                          ; a numeric final label must be a canonical dotted IPv4
   port      = 0-65535, no leading zero, never the scheme default (80 / 443)
   path      = "/" segments               ; no ".", "..", "%2e" dot segments
   pchar     = ALPHA / DIGIT / "-._~!$&'()*+,;=:@" / %HH
   query     = *(pchar / "/" / "?") except "'"
   fragment  = *(pchar / "/" / "?")
   ```

   A WHATWG parser leaves some ASCII characters raw that this subset excludes:
   `|`, `^`, `[`, `]`, a backtick, `{`, `}`, and a second `#` in the fragment.
   The canonicalizer percent-encodes them after the authority. For example,
   `https://grafana.example/d/x?var-x=a|b` becomes `…?var-x=a%7Cb`. Servers
   decode `%7C` to the same byte, so such links keep working.

   Some inputs are still rejected:
   - IPv6 hosts, which the subset has no form for
   - incomplete escapes such as `%zz`, because encoding the `%` would change
     the target

   Decimal, octal and hex IPv4 spellings canonicalize to the dotted form:
   `https://2130706433/` and `https://0177.0.0.1/` both become
   `https://127.0.0.1/`. A right-to-left override in the path is
   percent-encoded (`%E2%80%AE`), so it cannot reorder the displayed URL.
5. **Size.** Both the input and the result are at most 2,048 UTF-8 bytes.

In TypeScript, `canonicalSafeLinkHrefV1(input)` returns the canonical target or
`null`. Examples:

- `HTTPS://Example.COM` becomes `https://example.com/`.
- `https://example.com:443/a/../b` becomes `https://example.com/b`.
- `https://example.com/ü` becomes `https://example.com/%C3%BC`.

Native admission has no canonicalizer. It admits a value only when the value is
already its own canonical form. Typed autolink therefore leaves non-canonical
spellings as literal text, apart from the single empty-path repair
(`https://example.com` → `https://example.com/`).

### Entities and obfuscation

The policy works on decoded strings. HTML entities are decoded by the HTML
parser before the policy sees the value. `java&#x09;script:` therefore reaches
the policy as `java<TAB>script:` and is rejected, while `https&#58;//example.com/`
is the ordinary HTTPS URL `https://example.com/`. A literal string such as
`javascript&#58;alert(1)` that was never decoded is not an HTTP(S) URL either.
Percent-encoding does not create a scheme: `javascript%3Aalert(1)` is a
relative path and is rejected.

Markdown import keeps markdown-it's CommonMark destination normalization, which
the GFM conformance harness depends on. That normalization percent-encodes
spaces, controls, a stray `%` and non-ASCII characters in the path, query and
fragment. The one exception is a destination whose authority contains a
non-ASCII character. Breditor passes it through unchanged instead of letting
markdown-it convert the host to punycode. As a result `[x](https://bücher.de/)`
is rejected, exactly as it is in the link editor and in HTML paste.

### Internationalized domain names

- **Unicode hosts are rejected, not converted.** The policy rejects:
  - `https://bücher.de/` and `https://例え.jp/`
  - full-width letters (`ｅｘａｍｐｌｅ`) and the ideographic full stop `。`
  - the raw Cyrillic look-alike `https://аpple.com/`

  Users write the ASCII-compatible punycode form (`https://xn--bcher-kva.de/`).
  Canonicalization lowercases an upper-case `XN--`.
- **New input requires real punycode.** Each `xn--` label must be valid RFC 3492
  punycode that decodes to at least one non-ASCII scalar. No decoded scalar may
  be a control, a surrogate or Unicode whitespace. New input rejects `xn--a`
  (which decodes to U+0080), `xn--abc-`, `xn--` and `xn--zz--`, even though
  Chromium and WebKit URL parsers accept some of them. Stored-value admission
  does not run this check, so existing documents are unaffected; see
  [Two admission levels](#two-admission-levels).
- **Homographs stay visible.** Mixed-script and whole-script look-alike labels,
  such as `xn--pple-43d` (Cyrillic а + `pple`), are admitted. Breditor does not
  judge scripts. Breditor always stores, renders and shows the target in its
  `xn--` form and never decodes it to Unicode, so the look-alike stays visible
  in Breditor's own UI. Browsers apply their own IDN display rules outside the
  page, for example in the status bar. Applications that need a script-mixing
  or allowlist policy can add it on top.
- **Limit.** The punycode check is not full UTS #46 validation. A label can be
  decodable yet contain a scalar that a browser's IDNA mapping rejects, such as
  an upper-case non-ASCII letter. The TypeScript canonicalizer still runs the
  browser parser first, so such a value is never admitted at an input boundary
  or rendered as a link. Rust typed autolink alone does not run UTS #46.

## Adding a case

Add a row to `safe_link_href_v1_cases.json`:

| Field | Meaning |
| --- | --- |
| `group` | Case group |
| `input` | Decoded string |
| `html` (optional) | Raw attribute source text that decodes to `input` |
| `admitted` | Canonical target for new input, or `null`. Native new-input admission accepts exactly the rows where `admitted` equals `input`. |
| `stored` (optional) | Frozen stored-value admission, present only when it differs from new-input admission |
| `autolink` | href that typed autolink produces when `input` is the text before a typed boundary, or `null` |
| `note` | Short description |

Then run `cargo test -p breditor-core --lib safe_link_href` and the browser,
rich-content, editor and interchange vitest suites. A change to the policy must
change the Rust owner, the TypeScript module and its interchange copy, and this
document together. Stored-value admission must not become narrower.
