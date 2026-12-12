# Rich language V5

Rich V5 is **V4 plus the `safeLinkV2` link URL policy**. Its grammar, its
eight V4 slices (ordered-list numbering, text-run language, image links,
collapsible sections, mentions, table captions, page breaks, bookmarks with
internal links) and every V4 rule are exactly those of
[rich V4](RICH_LANGUAGE_V4.md). The one change: inline links
(`breditor-inline/link` href) and image links (`breditor/image-href`) admit
canonical `mailto:`, `tel:` and `sms:` targets in addition to absolute
http(s) URLs. The contact grammar, rendering and new-window rule are
specified in [LINK_URL_POLICY.md](LINK_URL_POLICY.md#safelinkv2-rich-v5).

Because a stored-value admission law changed, V5 is a new language with its
own sealed rule revision and fingerprint: a V4 document can never carry a
contact link, and V4 stays frozen and byte-exact.

## Selection and compatibility

V1–V4 remain byte-exact: their compiled specifications, fingerprints, saved
documents, descriptors, selectors and defaults are unchanged, and they keep
`safeLinkV1` everywhere. V5 never migrates or reinterprets an older document.
An omitted `richLanguage` still selects language 1; unknown values (6 and
above) are rejected, never mapped to an older language.

| Layer | V5 selector |
| --- | --- |
| Rust | `CompiledSchema::try_compile_rich_content_profile_v5`, `rich_content_revision() == Some(5)`, sealed rich rule revision 5 under compiler contract 6 (the element and format declarations are V4's) |
| Capability queries | every V4 query is also true for V5 (`supports_rich_block_layout()`, `supports_rich_list_numbering()`, `supports_rich_text_language()`, `supports_rich_image_links()`, `supports_rich_details()`, `supports_rich_mentions()`, `supports_rich_table_captions()`, `supports_rich_page_breaks()`, `supports_rich_bookmarks()`); `rich_link_policy()` is `RichLinkPolicy::SafeLinkV2` and `rich_link_policy_version() == Some(2)` (V1–V4: `Some(1)`) |
| Wasm | explicit profile bootstrap **format 10**: `BreditorRichProfile.fromBootstrapJsonV5` / `fromStandardBootstrapJsonV5`; descriptor is V4's with `richLanguageVersion: 5` and `linkPolicyVersion: 2` (no V1–V4 descriptor carries `linkPolicyVersion`) |
| JavaScript factories | `compileRichProfileV5`, `compileStandardRichProfileV5` (`@breditor/experimental-rich-content`); owner `richLanguageVersion() === 5`, `linkPolicyVersion() === 2`; `createLocalProfileV5`, `profileBootstrapJsonV5` (`@breditor/editor`, schema `breditor-editor/standard@5`) |
| Inline presentation | `createStandardRichInlinePresentationV1(catalogJson, additional, 2)` renders the Link recipe with the `safeLinkV2` attribute policy; the SDK passes `2` for a V5 opening |
| SDK openings | `openLocalEditor({richLanguage: 5})`, `openLocalDocumentEditor({richLanguage: 5, ...})` and both local React components' `initialOptions` |
| Toolbar | `createRichToolbarV5(core, presentation)`: exactly the V4 controls; **Link** and **Image link** also accept canonical contact targets |
| Persistence | `RichDocumentSessionStore.open(name, {richLanguage: 5, schemaFingerprint})` writes record V2 bound to the exact V5 fingerprint, like V4 |
| Static rendering | `renderStaticDocument(document, {linkPolicyVersion: 2})` renders contact links of a V5 document |

### Shared V5

Shared editing supports V5 explicitly with the same compiled grammar and
fingerprint as local V5:

| Layer | Shared V5 selector |
| --- | --- |
| Rust | `SharedRichProfile::from_schema_v5`, `from_configuration_json_v5`, `from_standard_configuration_json_v5`; shared configuration **format 5**, causal model **15**, journal **16**; profile and owner descriptors are V4's with `richLanguageVersion: 5` and `linkPolicyVersion: 2` |
| Wasm | `SharedRichProfile.from_configuration_json_v5` / `from_standard_configuration_json_v5`; owner `rich_language_version() === "5"`, `link_policy_version() === "2"` and every V4 slice version `"1"` |
| JavaScript | `compileRichSharedProfileV5`, `compileStandardRichSharedProfileV5`, `SharedProfileConfigurationV5`, `createRichSharedToolbarV5` (`@breditor/collaboration`); `SharedRichEditor.linkPolicyVersion()`; `createRichSharedProfileV5`, `richSharedProfileConfigurationV5` (`@breditor/editor/collaboration`, schema `breditor-editor/standard@5`) |
| SDK openings | `openSharedEditor`, `openSharedSearchEditor`, `openSharedDocumentEditor`, `openSharedDocumentSearchEditor` and the shared React components with `richLanguage: 5`; durable shared records bind language 5 and journal 16 |
| Relay | explicit V5 rooms: `Room::create_language_v5` / `create_standard_language_v5`, the durable `SeedLanguageV5` seed tag, atomic transport V2 `LanguageV5`, document server `languageVersion: 5`, and the `init-v5` / `init-standard-v5` commands |

Every V4 replica encoding, conflict policy and merge repair applies unchanged
(see [SHARED_RICH_V4.md](SHARED_RICH_V4.md)); the only difference is that the
materialized document is admitted under `safeLinkV2`, so a contact link
replicates, persists and replays exactly, and a V4 peer, journal, seed frame
or room never accepts one. V4 profiles refuse V5 journals and frames and vice
versa.

Each factory checks its exact descriptor tuple. A V4 factory refuses a
format 10 bootstrap and a V5 factory refuses formats 6–9 and 11. A V5
descriptor without `linkPolicyVersion: 2`, or a V1–V4 descriptor with one, is
refused. `createRichToolbarV5` rejects V1–V4 owners and `createRichToolbarV4`
rejects a V5 owner. A V4 profile refuses V5 documents and checkpoints (the
fingerprints differ) and a V5 profile refuses V4 ones; a V4 store never reads
a V5 record and vice versa.

## Durable identity

V5 is **not frozen yet**: there is no frozen V5 lock, so its fingerprint may
still change if V5 changes before it is released as frozen. Saved V5 records
bind the exact fingerprint the matching native V5 profile reports
(`profile.descriptor().schemaFingerprint`), so a later change is refused
rather than misread. The V4 freeze lock (`tests/support/rich_v4_frozen.rs`,
`rich_language_v4_frozen.rs`) is unchanged and still passes.

## Links

| | V1–V4 (`safeLinkV1`) | V5 (`safeLinkV2`) |
| --- | --- | --- |
| `http:`, `https:` | admitted (canonical subset) | identical |
| `mailto:`, `tel:`, `sms:` | refused | admitted in the canonical contact grammar |
| any other scheme, relative forms | refused | refused |
| typed autolink | http(s) and `www.` | unchanged |
| new-window flag on a contact link | n/a | stored exactly, rendered in the same window |
| bookmark `#name` internal links | V4 grammar | unchanged |

## Interchange

`@breditor/interchange` reads the owner's `linkPolicyVersion()` (local and
shared V5 owners report `2`; an absent or other value means `safeLinkV1`). For
a V5 owner, HTML import and paste (including Office/Google Docs and Breditor
clipboard HTML), Markdown import (link destinations and `<…>` autolinks),
linked-image import, and HTML, email HTML and Markdown export keep canonical
`mailto:`, `tel:` and `sms:` links instead of dropping them with
`unsafe-link`; a contact link is written without `target`/`rel`. V1–V4 owners
keep the original conversion byte for byte. The native Rust exporter mirrors
this through `RichExportOptions::link_policy` (`RichExportOptions::for_schema`),
and the relay's export endpoint uses the room language's policy. DOCX, ODT and
EPUB export write canonical contact links too (same window), and DOCX import
keeps them for a V5 owner
([LINK_URL_POLICY.md](LINK_URL_POLICY.md#producer-interchange)). Markdown
autolink literals stay http(s)/`www.` only.

## Tests

- Rust: `crates/breditor-core/src/rich_content/safe_link_href_v2.rs` (shared
  table), `crates/breditor-core/src/schema/rich_content_profile_tests.rs`
  (V5 is V4 plus revision 5), `crates/breditor-core/tests/rich_link_policy_v5.rs`
  (admission, refusal, V4 refusal, cross-language documents and checkpoints),
  `crates/breditor-wasm/tests/rich_link_policy_v5.rs` (bootstrap, descriptor,
  commands, checkpoints).
- TypeScript: `packages/breditor-browser/src/safe_link_href_v2.test.ts`,
  `packages/breditor-experimental-rich-content/tests/standard_inline_controls.test.ts`,
  `image_link.test.ts`, `packages/breditor-editor/tests/local_v5.test.ts`,
  `local_document_storage.test.ts`, `static_document.test.ts`.
- Browser: `experiments/rich-browser/link-policy-v5.spec.mjs` (Chromium,
  Firefox, WebKit).
