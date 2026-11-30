# Versioned XML export

Status: opt-in. `@breditor/interchange/xml` writes a native rich document as
namespaced, explicitly versioned XML 1.0. It is the `document-conversion`
adapter for the `xml-export@1` catalog case
([`v1-catalog-cases.json`](v1-catalog-cases.json)). That case exports a saved
document with multilingual text, XML metacharacters, formats, nested lists, a
table and an approved image reference. An independent XML parser must read the
result, which must match the published versioned schema, report unsupported
features as explicit losses and give identical output on repeated exports.

The exporter adds no document format, command, history family, saved setting,
Rust capability or npm dependency. Nothing loads unless a host imports the
entry point. Usage examples are in the
[package README](../packages/breditor-interchange/README.md#xml-export-breditorinterchangexml).
The other exporters are described in [document conversion](DOCUMENT_CONVERSION.md).

## Decisions

| Question | Decision |
| --- | --- |
| Authority | The Rust core owns the document model and admits every record. The exporter serializes the native projection it is given. It does not interpret or normalize native content, and it keeps native order: children, runs and formats as given, property names and JSON object keys in the native Unicode code-point order (see [Byte stability](#byte-stability)). A new block, format or extension needs no exporter change. |
| Vocabulary | A generic node vocabulary: `element`, `property`, `run`, `format`, `value`. Native names (`breditor/paragraph`, `breditor-inline/link`, `breditor-footnote/footnote`, …) appear as attribute values, not element names. The schema stays stable while the native grammar grows, and an extension's content is exported with the same structure as built-in content. |
| Versioning | The version is in the namespace URI and in a required `version` attribute on the root. Both name the same version. A consumer must check the namespace URI. Any change that alters the bytes written for an input, or the meaning of a construct, is a new version with a new namespace, a new XSD file and new golden fixtures. Version 1 remains readable and documented. |
| Two documents | `exportXml` writes the **clipboard projection** (namespace `urn:breditor:interchange:xml:1`), which is what copy/paste and the other exporters use. `exportDocumentXml` writes a **source-bound snapshot** (namespace `urn:breditor:interchange:document-xml:1`) of one Document V2 view with its original document ID and schema binding. Both share one node vocabulary. |
| Schema | W3C XML Schema 1.0, shipped in the package under `schema/`: [`xml-1.xsd`](../packages/breditor-interchange/schema/xml-1.xsd), [`document-xml-1.xsd`](../packages/breditor-interchange/schema/document-xml-1.xsd) and the shared node vocabulary [`nodes-1.xsd`](../packages/breditor-interchange/schema/nodes-1.xsd), which has no namespace and takes each including schema's namespace. Validation needs no network and no catalog. |
| Licensing | Breditor's own MIT OR Apache-2.0 code and schemas. No third-party code, schema or service is involved. |

## Vocabulary (version 1)

All elements are in the version's namespace and use the `breditor` prefix.
Attributes are unprefixed.

```xml
<?xml version="1.0" encoding="UTF-8"?><breditor:document xmlns:breditor="urn:breditor:interchange:xml:1" version="1" kind="flow"><breditor:element type="breditor/document"><breditor:property name="breditor/document-id">&quot;breditor-clipboard&quot;</breditor:property><breditor:element type="breditor/paragraph"><breditor:property name="breditor/block-id">&quot;b1&quot;</breditor:property><breditor:run><breditor:format type="breditor/strong"></breditor:format><breditor:value>Bold &amp; brave</breditor:value></breditor:run></breditor:element></breditor:element></breditor:document>
```

| Construct | Content | Attributes |
| --- | --- | --- |
| `document` | Exactly one `element` whose `type` is `breditor/document`. | Clipboard: `xmlns:breditor`, `version="1"`, `kind` (`text`, `flow` or `grid`, the native transfer kind). Snapshot: `xmlns:breditor`, `version="1"`, `document-format-version="2"`, `schema-name`, `schema-version` (integer ≥ 1), `schema-fingerprint` (`sha256:` and 64 lowercase hex digits). |
| `element` | Zero or more `property`, then its ordered children, each an `element` or a `run`. | `type`: native qualified name. `entity-id`: optional native entity ID. |
| `run` | Zero or more `format`, then exactly one `value`. | — |
| `format` | Zero or more `property`. | `type`: native qualified name. |
| `property` | Exactly one JSON value as text. | `name`: native qualified name. |
| `value` | The run's Unicode text. Every character is significant, including spaces, tabs and line breaks. | — |

A native qualified name is `namespace/local`. Each part starts with a lowercase
ASCII letter and continues with lowercase letters, digits, `.`, `_` or `-`.
The whole name is at most 128 bytes (Rust `QualifiedName`).

### Fidelity map

The vocabulary is lossless for the document model. The table shows how each
part of the model appears. Names are examples from the standard profile, not a
closed list.

| Model | XML |
| --- | --- |
| Blocks (paragraph, heading, quote, code block, rule, page break, details) | `element type="breditor/heading"` with properties such as `breditor/level`, alignment, indent and direction. |
| Block identity | `property name="breditor/block-id"` (and `table-id`, `row-id`, `column-id`, `image-id`). |
| Text | `run` / `value`, in document order. Adjacent runs are not merged or split. |
| Inline formats (marks) | One `format` per native literal on the run, in native order, with its parameters as properties (for example `breditor-inline/href` on a link, `breditor-inline/rgb24` on a color). Conflicting literals that the model permits, such as subscript and superscript together, are kept as they are. |
| Atoms and anchors | Inline atoms are formats on their anchor text (mention, footnote, ruby). A bookmark is the `breditor/bookmark` property of its block, and an internal link is a link format. Block atoms (image, rule, page break) are `element`s. An image keeps `breditor/asset-id` and `breditor/asset-generation`, so the host can resolve the bytes. The bytes themselves are not embedded. |
| Lists | Nested `bullet-list`, `ordered-list` and `task-list` elements with `list-item` / `task-item` children. Start, style, reversal and checked state are properties. Numbers are not written: they are derived, as in the editor. |
| Tables | `table` with `breditor/columns`, `breditor/merges` and `breditor/retracted-merges` as JSON properties, ordered `table-row` / `table-cell` elements and an optional caption paragraph. Cells covered by a merge stay in place. |
| Opt-in extensions | Exported unchanged under their own names (for example `breditor-footnote/footnote` with `breditor-footnote/id` and `breditor-footnote/text`, or a host extension's `example-widget/card` with its `entity-id` and nested JSON properties). Extension content is not a loss and needs no fallback. A consumer that does not know a name can skip the subtree, or keep it, without misreading anything around it. |
| Document identity | Clipboard: the neutral clipboard document ID. Snapshot: the original `breditor/document-id` and the schema name, version and fingerprint on the root. |

What the exporter **refuses** instead of approximating: a record the native
owner does not admit, a clipboard record other than
`breditor/rich-clipboard-transfer` version 1, a snapshot other than Document V2,
a node kind other than `element` or `text`, and a root other than
`breditor/document`. Each fails with `native-admission` and returns no XML.

### Reading

To rebuild the native tree, read the elements in document order. For each
`property`, take its text content and parse it as JSON. A `format` becomes
`{type, properties}` and a `run` becomes
`{kind: "text", text, formats}`. An `element` becomes
`{kind: "element", type, entityId, properties, children}`, with `entityId` set
to `null` when the attribute is missing. The round-trip test does this with the
golden output and compares the result with the source tree.

Consumers must parse the XML with DTD processing and external entities turned
off, as they should for any input. The exporter never writes a DTD.

## Escaping policy

The output is UTF-8 XML 1.0 with the declaration
`<?xml version="1.0" encoding="UTF-8"?>`. No byte-order mark is written.

- In element text and in attribute values, `&`, `<`, `>`, `"` and `'` are
  written as `&amp;`, `&lt;`, `&gt;`, `&quot;` and `&apos;`. Tab, LF and CR are
  written as `&#9;`, `&#10;` and `&#13;`. As a result, no parser's line-ending
  or attribute-value normalization can change them. `]]>` cannot occur because
  `>` is always escaped.
- Attribute values are always quoted with `"`.
- XML 1.0 text cannot carry C0 controls other than tab, LF and CR, unpaired
  UTF-16 surrogates, U+FFFE or U+FFFF. Each such character in a `value` or an
  attribute value is replaced with U+FFFD and counted in a `removed-content`
  loss (one count per character). This is the same policy as the DOCX and EPUB
  exporters, except that they remove the character instead of replacing it.
- Property values have no such loss. JSON already escapes controls and unpaired
  surrogates (`\u0001`, `\ud800`), and the exporter writes U+FFFE and U+FFFF as
  the JSON escapes `\ufffe` and `\uffff`. Every property therefore round-trips
  exactly.
- C1 controls (U+0080 to U+009F) and other characters XML 1.0 allows but
  discourages are written unchanged.
- No CDATA sections, comments, processing instructions (other than the
  declaration), DTD or entity declarations are written. The exporter only
  writes; it parses no XML, so it has no external-entity attack surface.

## Byte stability

The bytes depend only on the exported native record. The output contains no
timestamps, random values, host paths or environment data.

- No insignificant whitespace is written: no newline, indent or trailing
  newline. Every whitespace character in the output belongs to a value.
  Applying a fixed indentation would put whitespace next to the significant
  text of `value`, so version 1 writes none.
- Root attributes come in the order listed above. On every `element`, `type`
  comes before `entity-id`.
- Properties are sorted by name in ascending Unicode code-point order (the same
  as UTF-8 byte order). Children, runs and formats keep native document order.
- Property JSON is canonical. Object keys are sorted in ascending Unicode
  code-point order at every depth, which is the order of the native record
  (a Rust `BTreeMap<String, _>`). Arrays keep their order, and there is no
  whitespace. Strings and numbers are written as ECMAScript `JSON.stringify`
  writes them. Native numbers are safe integers, so they are plain decimal
  integers. The output therefore does not depend on the key order of the parsed
  object. In particular, ECMAScript objects always list integer-like keys such
  as `"9"` and `"10"` first, and a UTF-16 code-unit sort would put astral keys
  (such as U+1F600) before U+E000 to U+FFFF. Neither affects the output.
- Alpha-period correction: before this rule, v1 wrote property JSON with
  `JSON.stringify` on the parsed object. Output differs from that only for
  objects with integer-like keys, which were then hoisted out of native order.
  All other native records give the same bytes as before. The namespace and
  version stay `1`, because the corrected output now matches the native record,
  which is the authority.

Golden fixtures pin the bytes:
[`catalog.xml`](../packages/breditor-interchange/tests/fixtures/xml/catalog.xml)
for `exportXml` and
[`catalog-document.xml`](../packages/breditor-interchange/tests/fixtures/xml/catalog-document.xml)
for `exportDocumentXml`. A change to either is a format change and needs a new
version.

## Losses

`result.losses` has the same shape as the other exporters:
`{code, count, effect: "loss"}`, aggregated and sorted by code. The XML
vocabulary represents the whole model, so the only loss code is
`removed-content`, for XML-incompatible text characters (see above). Image
bytes are not embedded: the host resolves them from the exported asset binding,
and the exporter does not count that as a loss.

## Bounds

| Bound | Value | Error |
| --- | --- | --- |
| Source record | 1 MiB (UTF-8 and UTF-16 length) | `resource-limit` before the owner validates it |
| Output | 4 MiB of UTF-8 | `resource-limit`, no partial XML |
| Nodes | 16,384 elements and runs | `resource-limit` |
| Depth | 48 nested elements (the package-wide interchange depth limit), and 128 nested JSON levels in one property value. 128 is the `serde_json` recursion limit for a whole native record, so every value the native owner admits fits. | `resource-limit` |

## Validation

- `packages/breditor-interchange/tests/xml_golden.test.ts` is the catalog case.
  It builds a document with multilingual text (CJK, Arabic, Greek, Hebrew,
  Devanagari, an emoji and a combining mark), metacharacters in text,
  properties and link targets, strong, italic, link, language, mention,
  footnote and color formats, three levels of nested lists, a task list, a
  table with a merge, header cells and a caption, an approved image reference,
  details, a rule, a page break, an extension node with an entity and nested
  JSON, and XML-incompatible characters.
  - It compares `exportXml` and `exportDocumentXml` with the golden bytes and
    checks the `removed-content` loss count.
  - It checks that repeated exports, and exports of the same record with every
    object's keys reversed, give identical output.
  - It parses the output with the strict test parser, rebuilds the native tree
    and compares it with the source, with only the reported replacements
    differing.
  - It pins the key-order rule with a third golden,
    [`key-order.xml`](../packages/breditor-interchange/tests/fixtures/xml/key-order.xml).
    The keys are `""`, `"!a"`, `"10"`, `"9"`, `"a"`, U+E000, U+FFFD, U+1D538
    and U+1F600, in native order. A UTF-16 comparator, or `JSON.stringify` of
    the parsed object, fails that test.
  - With `xmllint` (libxml2), it validates the three goldens against the XSDs
    with `--nonet` and reads the text values with XPath, as an independent
    parser. It also checks that six schema violations are rejected: a wrong
    version, kind, root type, malformed name, missing `value` and foreign
    namespace. These tests **fail** when `xmllint` is not installed. Set
    `BREDITOR_SKIP_XMLLINT=1` to skip them explicitly, for example on a machine
    without libxml2.
  - Every fixture value is valid native content: properties use safe integers,
    strings, booleans, null, arrays and objects only. A unit test in
    `xml.test.ts` covers the defensive replacement of unpaired surrogates,
    which native strings cannot contain.
- `packages/breditor-interchange/tests/xml.test.ts` covers owner admission,
  the source and output limits and the snapshot header.
- `scripts/probe-browser-interchange.mjs` exports a document restored from a
  real local and shared checkpoint through the Wasm owner and reads it with the
  browser's `DOMParser`. `scripts/check-interchange-package.mjs` repeats the
  probe from packed and installed archives.
- To regenerate the goldens after a deliberate, versioned change, run
  `BREDITOR_UPDATE_XML_GOLDEN=1 npx vitest run tests/xml_golden.test.ts` in
  the package.

## Non-goals (version 1)

- No XML import. The format is for archiving, inspection and downstream
  tooling. The native checkpoint is still what restores a document and its
  history.
- No embedded asset bytes, and no presentation markup (XHTML, DocBook, JATS,
  TEI). Those mappings belong in separate exporters with their own loss
  reporting.
- No RELAX NG schema. The XSD 1.0 cannot check that a property's text is valid
  JSON, or a `type`'s grammar-level meaning, such as which properties a
  heading needs. The native grammar is the authority for those.
