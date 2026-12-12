# Link URL policy (`safeLinkV1`, `safeLinkV2`)

Breditor has one link URL policy. Every path that turns a string into a
navigable link target uses it, and each path runs the same case table, so the
paths cannot disagree about whether a URL is safe or how it is spelled.
Rich languages V1–V4 use `safeLinkV1` (absolute http(s) only, described
first). Rich V5 uses [`safeLinkV2`](#safelinkv2-rich-v5): `safeLinkV1` plus
canonical `mailto:`, `tel:` and `sms:` targets.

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
| Browser: stored admission and the rendered `<a>`, the real Link control, foreign HTML paste through native paste admission, and a Breditor copy/paste round trip between two editors (V1 rows through a rich V4 owner) | real Wasm owner in Chromium, Firefox and WebKit | `experiments/rich-browser/link-cases.spec.mjs` |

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

## safeLinkV2 (rich V5)

Rich language V5 ([RICH_LANGUAGE_V5.md](RICH_LANGUAGE_V5.md)) is V4 with one
change: its links use `safeLinkV2`. `safeLinkV2` admits exactly what
`safeLinkV1` admits for `http:` and `https:` (both levels, unchanged) and adds
the three contact schemes the common editors allow by default: `mailto:`,
`tel:` and `sms:` (Quill and Lexical allow exactly these five schemes; Tiptap
allows a superset; CKEditor 5 allows http, https, ftp and mailto). Rich V1–V4
keep `safeLinkV1` everywhere, so a V1–V4 document, journal or peer can never
store a contact link.

| Layer | Module | Role |
| --- | --- | --- |
| Rust core | `crates/breditor-core/src/rich_content/safe_link_href_v2.rs` (`RichLinkPolicy`, `is_canonical_contact_href`) | **Authoritative.** `RichLinkPolicy::SafeLinkV2.admits_stored` / `admits_new`; `CompiledSchema::rich_link_policy()` picks the policy of an exact rich language (`rich_link_policy_version()` is `1` for V1–V4, `2` for V5). |
| TypeScript | `canonicalSafeLinkHrefV2`, `isSafeLinkHrefV2`, `isNewSafeLinkHrefV2`, `isContactHrefV2` in the same `safe_link_href.ts` (and its interchange copy) | Mirror. |
| Shared table | `crates/breditor-core/src/rich_content/safe_link_href_v2_cases.json` | Expected results for Rust admission and every TypeScript V2 path. |

### Contact grammar

A contact target is ASCII, at most 2,048 UTF-8 bytes (the whole value), and
already canonical: there is no repair except that the TypeScript
canonicalizer lowercases an ASCII scheme (`MAILTO:` becomes `mailto:`). It
never contains whitespace, controls, backslashes, a fragment (`#`) or raw
`"<>[]^{|}` or a backtick. Each admitted value is its own WHATWG URL
serialization, so a browser never rewrites it. Contact targets have one
admission level: the stored and the new-input check are identical.

```text
mailto-href   = "mailto:" addr-list ["?" hfield *("&" hfield)]
addr-list     = addr *("," addr)
addr          = local "@" domain
local         = atom *("." atom)                  ; 1-64 bytes
atom          = 1*(ALPHA / DIGIT / "!" / "$" / "'" / "*" / "+" / "-" / "_" / "~")
domain        = label 1*("." label)               ; at most 253 bytes, at least two labels
label         = 1-63 of (a-z / 0-9 / "-"), not starting or ending with "-";
                an "xn--" label must be real punycode; the final label is not all digits
hfield        = ("subject" / "body") "=" *text-char
              / ("cc" / "bcc") "=" addr-list     ; each name at most once, in any order
tel-href      = "tel:" global-number
sms-href      = "sms:" global-number ["?body=" *text-char]
global-number = "+" DIGIT *(DIGIT / "-" / "." / "(" / ")")
                                                  ; 3-15 digits in all, ends with a DIGIT
text-char     = ALPHA / DIGIT / "-" / "." / "_" / "~"
              / "!" / "$" / "'" / "(" / ")" / "*" / "+" / "," / ";" / ":" / "@" / "/" / "?"
              / "%" HEXUP HEXUP                   ; uppercase hex, never an unreserved byte
```

This is a closed subset of RFC 6068 (`mailto`), RFC 3966 (`tel` global
numbers) and RFC 5724 (`sms`). It deliberately leaves out: quoted or escaped
local parts and local-part characters that RFC 6068 requires to be
percent-encoded (`#%&/=?^` and friends), address literals and single-label
domains, `to=` and other header fields, local numbers and `tel` parameters
(`;ext=`, `;phone-context=`), `sms` recipient lists, lower-case or redundant
percent escapes (`%2f`, `%41`) and raw spaces (write `%20`). A `+` in a
`subject` or `body` is a literal plus. Escaped bytes are not interpreted.

### Rendering, editing and new-window flag

- **Rendering.** A V5 owner's standard inline presentation
  (`createStandardRichInlinePresentationV1(catalog, extra, 2)`) renders its
  Link recipe with the `safeLinkV2` attribute policy, and V5 image links use
  `imageLinkRenderAttributesV2`. A contact link renders as `<a href>`; a
  scheme outside the policy never renders an href (the anchor stays inert).
  The static renderer does the same with `linkPolicyVersion: 2`.
- **New window.** The stored `new-window` flag of a contact link is kept
  exactly (it is document data), but a contact link always renders in the
  same window: no `target="_blank"`, no `rel`. A mail, phone or SMS handler
  opens outside the page, and a new tab would be left blank (Quill, Lexical
  and Google Docs also open `mailto:` in the same window). http(s) links keep
  their new-window attributes.
- **Link editor.** The Link and Image link controls of a V5 owner canonicalize
  with `canonicalSafeLinkHrefV2`; V1–V4 owners keep `canonicalSafeLinkHrefV1`.
  Typed autolink is unchanged (http(s) and `www.` only) in every language.

### Consumer paths (V2)

| Path | Code | Test |
| --- | --- | --- |
| Native admission (inline and image links) | `validate_safe_inline_link_href`, `image_link::validate` with `CompiledSchema::rich_link_policy()` | `safe_link_href_v2.rs` `native_v2_admission_matches_the_shared_v2_table`; `crates/breditor-core/tests/rich_link_policy_v5.rs`; `crates/breditor-wasm/tests/rich_link_policy_v5.rs` |
| Live rendering (inline and image links) | `safeLinkV2` attribute policy, `imageLinkRenderAttributesV2` | `packages/breditor-browser/src/safe_link_href_v2.test.ts`, `packages/breditor-experimental-rich-content/tests/image_link.test.ts` |
| Link editor (Link control) | `standardInlineControls` → `link` over a V5 presentation | `standard_inline_controls.test.ts` |
| Static rendering | `renderStaticDocument(..., {linkPolicyVersion: 2})` | `static_document.test.ts` |
| Browser | real Link control, render and reload; V4 refusal | `experiments/rich-browser/link-policy-v5.spec.mjs`, `experiments/shared-browser/v5-link-policy.spec.mjs` |
| Foreign HTML/Markdown paste and import, HTML/Markdown export | `createRichInterchange` with an owner whose `linkPolicyVersion()` is `2` (`safeUrl(value, 2)`) | `packages/breditor-interchange/tests/safe_link_href_v2.test.ts` |
| DOCX, ODT and EPUB export; DOCX import | the file exporters write `safeLinkV2` (`FILE_LINK_POLICY`); DOCX import uses the owner's policy | `packages/breditor-interchange/tests/link_files_v5.test.ts` |
| Browser: the same four paths as V1, for every V2 row through a rich V5 owner | real Wasm owner in Chromium, Firefox and WebKit | `experiments/rich-browser/link-cases.spec.mjs` |
| Native Rust export (and the relay export endpoint) | `RichExportOptions::link_policy` | `crates/breditor-core/tests/rich_export_goldens.rs` (`v5-contact-links`) |
| Shared replicas, journals and relay rooms | shared V5 materialization under the V5 schema | `crates/breditor-collaboration/tests/shared_v5_contracts.rs`, `experiments/relay/tests/language_v5_room.rs` |

## Browser run of the shared tables

`experiments/rich-browser/link-cases.spec.mjs` runs every row of both tables in
Chromium, Firefox and WebKit over the real Wasm owner: V1 rows through a rich
V4 owner and V2 rows through a rich V5 owner. Each row goes through four
paths:

- **Stored admission and rendering.** A document holding the raw value is
  admitted exactly when the value is canonical, stored-only (`stored`), or a
  `#name` bookmark target, which has its own typed path. A canonical target
  renders as that exact `href`; a stored-only value renders inert.
- **The real Link control.** Ctrl+K, the URL typed into the field, then Enter.
  The stored target is the row's `admitted` value, or nothing. A text field
  strips line breaks, so the few rows holding one can't be typed; the other
  paths cover them.
- **Foreign HTML paste.** `<a href>` goes through `importHtml`, then native
  paste admission, and the result is the row's `admitted` value. A `#name`
  becomes an internal bookmark link. A source holding NUL or a lone surrogate
  is refused whole (`invalid-source`) before any link policy runs.
- **Breditor copy and paste.** Every canonical target survives a real copy
  and paste between two mounted editors.

Release qualification (2026-12-12) reran this spec, 24/24, on a freshly built
rich runtime whose Wasm is byte-identical to the installed consumer's:
`docs/archive/qualification/2026-12-12-link-release.json`.

## Producer interchange

`scripts/check-link-producers.mjs` takes every canonical target of both tables
(web links from V1, and contact links from V2) and has real producers open and
re-save them:

- Breditor's own DOCX, HTML and Markdown;
- LibreOffice Writer: DOCX to DOCX, ODT to DOCX, and HTML to HTML;
- Cocoa (`textutil`): HTML to RTF to HTML.

Each target must come back exact, and so must each new-window flag, except
where a documented producer reason applies. The only accepted difference is
that RTF hyperlinks have no target frame, so Cocoa drops `target="_blank"`.

The last run is recorded in
`docs/archive/qualification/2026-12-12-link-interchange.json`. The check led to
two changes:

- **Contact links in files.** DOCX, ODT and EPUB export now write canonical
  `safeLinkV2` targets. These exporters take a stored document, and native
  admission already keeps V1–V4 documents to `safeLinkV1`, so their output is
  unchanged. A contact link is written without a new-window target, as in HTML
  export. DOCX import follows the owner's policy, so a V5 owner keeps the
  contact links and a V4 owner drops them with `unsafe-link`.
- **IRI targets.** LibreOffice writes a contact link's escaped UTF-8 query back
  decoded, as an IRI (`mailto:…?subject=✓`). DOCX import re-escapes non-ASCII
  characters of a `mailto:` or `sms:` query as UTF-8 (RFC 3987, section 3.1)
  before the policy decides. The address part is left alone, so a raw Unicode
  address is still refused.

## Adding a case

Add a `safeLinkV2` row to `safe_link_href_v2_cases.json` with the same
`group`, `input`, `admitted`, optional `stored` and `note` fields (there is no
`autolink` field: autolink is unchanged). Add a `safeLinkV1` row to
`safe_link_href_v1_cases.json`:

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
