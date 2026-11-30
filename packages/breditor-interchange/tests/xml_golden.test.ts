/**
 * The `xml-export` catalog case (docs/v1-catalog-cases.json): golden bytes, published-schema
 * validation with an independent parser, structural round trip and deterministic output.
 * Regenerate the golden files with `BREDITOR_UPDATE_XML_GOLDEN=1` after a deliberate,
 * versioned format change only (docs/XML_EXPORT.md).
 */
import {describe, expect, it, vi} from "vitest";
import {execFileSync, spawnSync} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {exportDocumentXml, exportXml} from "../src/xml.js";
import type {InterchangeOwner} from "../src/types.js";
import {kids, parseXml, type XmlElement} from "./docx_support.js";

type Json = Record<string, unknown>;
interface Element {kind: "element"; type: string; entityId: string | null; properties: Json; children: Node[]}
interface Text {kind: "text"; text: string; formats: {type: string; properties: Json}[]}
type Node = Element | Text;

const fixtures = fileURLToPath(new URL("./fixtures/xml/", import.meta.url));
const schemas = fileURLToPath(new URL("../schema/", import.meta.url));
const update = process.env["BREDITOR_UPDATE_XML_GOLDEN"] === "1";
/**
 * The schema checks need libxml2's `xmllint`. A missing tool fails them, so a CI image cannot
 * silently drop schema validation. Set `BREDITOR_SKIP_XMLLINT=1` to opt out explicitly.
 */
const skipXmllint = process.env["BREDITOR_SKIP_XMLLINT"] === "1";
const xmllintAvailable = spawnSync("xmllint", ["--version"]).status === 0;

let ids = 0;
const el = (type: string, properties: Json = {}, children: Node[] = [], entityId: string | null = null): Element =>
  ({kind: "element", type, entityId, properties: {"breditor/block-id": `b${++ids}`, ...properties}, children});
const t = (text: string, ...formats: [string, Json?][]): Text =>
  ({kind: "text", text, formats: formats.map(([type, properties = {}]) => ({type, properties}))});
const root = (documentId: string): Element =>
  ({kind: "element", type: "breditor/document", entityId: null, properties: {"breditor/document-id": documentId}, children: catalogBody()});
const p = (...children: Node[]) => el("breditor/paragraph", {}, children);
const item = (...children: Node[]) => el("breditor/list-item", {}, children);
const cell = (column: string, header: boolean, ...children: Node[]) =>
  el("breditor/table-cell", {"breditor/column-id": column, "breditor/header": header}, children.length ? children : [p()]);

/** The catalog scenario: multilingual text with metacharacters, formats, nested lists, a table, an approved image and extensions. */
function catalogBody(): Node[] {
  ids = 0;
  const link: [string, Json] = ["breditor-inline/link", {"breditor-inline/href": "https://example.com/a?b=1&c=<2>"}];
  return [
    el("breditor/heading", {"breditor/level": 1}, [t("Catalog <export> & \"quotes\" 'apostrophes'")]),
    p(
      t("日本語 العربية Ελληνικά עברית हिन्दी 🙂 é "),
      t("bold", ["breditor/strong"]),
      t(" bold italic", ["breditor-inline/italic"], ["breditor/strong"]),
      t(" link", link),
      t(" bonjour", ["breditor/text-language", {"breditor/language-tag": "fr-CA"}]),
      t(" @Ada", ["breditor/mention", {"breditor/mention-id": "u-1", "breditor/mention-kind": "user", "breditor/mention-label": "Ada <admin>"}]),
      t("*", ["breditor-footnote/footnote", {"breditor-footnote/id": "n1", "breditor-footnote/text": "A note & more"}]),
      t(" line\nbreak\ttab\r\nend ]]> "),
      t("red", ["breditor-inline/text-color", {"breditor-inline/rgb24": 0xff0000}]),
    ),
    el("breditor/bullet-list", {}, [
      item(p(t("one")), el("breditor/ordered-list", {"breditor/start": 3, "breditor/list-style": 4}, [
        item(p(t("iii")), el("breditor/bullet-list", {}, [item(p(t("deepest")))])),
        item(p(t("iv"))),
      ])),
      item(p(t("two"))),
    ]),
    el("breditor/task-list", {}, [el("breditor/task-item", {"breditor/checked": true}, [p(t("done"))])]),
    el("breditor/table", {
      "breditor/table-id": "t1",
      "breditor/columns": [{width: 100, id: "a"}, {width: 200, id: "b"}],
      "breditor/merges": [{"last-row": "r2", "first-row": "r1", "first-column": "a", "last-column": "a", id: "m1"}],
      "breditor/retracted-merges": [],
    }, [
      el("breditor/table-row", {"breditor/row-id": "r1"}, [cell("a", true, p(t("Name"))), cell("b", true, p(t("Wert <€>")))]),
      el("breditor/table-row", {"breditor/row-id": "r2"}, [cell("a", false), cell("b", false, p(t("42 & counting")))]),
      p(t("Table caption")),
    ]),
    el("breditor/image", {
      "breditor/image-id": "i1", "breditor/asset-id": "approved-asset", "breditor/asset-generation": "g7",
      "breditor/decorative": false, "breditor/alt-text": "Chart of <x> & \"y\"", "breditor/width": 340, "breditor/height": 150,
    }, [p(t("Image caption"))]),
    el("breditor/details", {"breditor/details-open": true}, [el("breditor/details-summary", {}, [t("Summary")]), p(t("Body"))]),
    el("breditor/horizontal-rule"),
    el("breditor/page-break"),
    // An extension node with an entity, out-of-order keys and JSON-only characters in properties.
    el("example-widget/card", {"example-widget/config": {z: 1, a: {y: [-9007199254740991, "\u0001\uFFFE\uFFFF"], b: null}}}, [t("extension text")], "entity-7"),
    // XML 1.0 cannot carry these text scalars: two replacements, one removed-content loss each.
    p(t("bell\u0007 nonchar\uFFFE end")),
  ];
}

function clipboardFixture() {
  const structuredJson = JSON.stringify({document: {root: root("breditor-clipboard")}});
  const owner = {
    supportsClipboardInterchange: () => true,
    validateClipboard: vi.fn((source: string) => {
      if (source !== structuredJson) throw Error("Unexpected native record");
      return {format: "breditor/rich-clipboard-transfer", formatVersion: 1, kind: "flow", structuredJson, plainText: ""} as const;
    }),
  } satisfies InterchangeOwner;
  return {owner, structuredJson};
}

function documentFixture() {
  const json = JSON.stringify({
    format: "breditor/document", formatVersion: 2, schema: {name: "breditor/rich-v4", version: 4},
    schemaFingerprint: `sha256:${"ab".repeat(32)}`, root: root("room-42"),
  });
  return {json};
}

/** Reverse every object's key order: the export must not depend on producer key order. */
function reverseKeys(json: string): string {
  return JSON.stringify(JSON.parse(json), (_key, value: unknown) => value !== null && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).reverse()) : value);
}

function golden(name: string, actual: string): void {
  const path = join(fixtures, name);
  if (update) writeFileSync(path, actual);
  expect(actual).toBe(readFileSync(path, "utf8"));
}

/** Rebuild native nodes from the XML vocabulary (docs/XML_EXPORT.md, "Reading"). */
function nativeNode(xml: XmlElement): Node {
  const text = (node: XmlElement) => node.children.map(child => typeof child === "string" ? child : "").join("");
  const properties = (node: XmlElement) => Object.fromEntries(kids(node, "breditor:property").map(property =>
    [property.attributes["name"]!, JSON.parse(text(property)) as unknown]));
  if (xml.name === "breditor:run") {
    return {kind: "text", text: text(kids(xml, "breditor:value")[0]!), formats: kids(xml, "breditor:format").map(format =>
      ({type: format.attributes["type"]!, properties: properties(format)}))};
  }
  expect(xml.name).toBe("breditor:element");
  return {kind: "element", type: xml.attributes["type"]!, entityId: xml.attributes["entity-id"] ?? null, properties: properties(xml),
    children: kids(xml).filter(child => child.name !== "breditor:property").map(nativeNode)};
}

/** The source tree as XML 1.0 can carry it: text scalars outside `Char` become U+FFFD. */
function xmlVisible(node: Node): Node {
  const clean = (value: string) => value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "\uFFFD");
  return node.kind === "text" ? {...node, text: clean(node.text)} : {...node, children: node.children.map(xmlVisible)};
}

function validate(xml: string, schema: string): {status: number | null; stderr: string} {
  if (!xmllintAvailable) throw Error("xmllint (libxml2) is required for XSD validation; set BREDITOR_SKIP_XMLLINT=1 to skip explicitly");
  const dir = mkdtempSync(join(tmpdir(), "breditor-xml-"));
  try {
    const file = join(dir, "export.xml");
    writeFileSync(file, xml);
    const run = spawnSync("xmllint", ["--nonet", "--noout", "--schema", join(schemas, schema), file], {encoding: "utf8"});
    return {status: run.status, stderr: run.stderr};
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
}

const expectedLosses = [{code: "removed-content", count: 2, effect: "loss"}];

/**
 * Keys in native order (Rust `BTreeMap<String, _>`, so Unicode code-point order). ECMAScript
 * enumerates the integer-like "10" and "9" first, and a UTF-16 comparator would put the astral
 * keys (lead surrogates D835 and D83D) before U+E000 and U+FFFD.
 */
const nativeKeyOrder = ["", "!a", "10", "9", "a", "\uE000", "\uFFFD", "\u{1D538}", "\u{1F600}"];

function keyOrderFixture() {
  const map = Object.fromEntries(nativeKeyOrder.map((key, index) => [key, index]));
  const paragraph = {kind: "element", type: "breditor/paragraph", entityId: null, properties: {"example-keys/map": map}, children: [t("keys")]};
  const root = {kind: "element", type: "breditor/document", entityId: null, properties: {"breditor/document-id": "breditor-clipboard"}, children: [paragraph]};
  // Serialize the object exactly as the native record does: keys in code-point order.
  const nativeMap = `{${nativeKeyOrder.map((key, index) => `${JSON.stringify(key)}:${index}`).join(",")}}`;
  const structuredJson = JSON.stringify({document: {root}}).replace(JSON.stringify(map), nativeMap);
  expect(structuredJson).toContain(nativeMap);
  const owner = {
    supportsClipboardInterchange: () => true,
    validateClipboard: () => ({format: "breditor/rich-clipboard-transfer", formatVersion: 1, kind: "flow", structuredJson, plainText: ""} as const),
  } satisfies InterchangeOwner;
  return {owner, structuredJson, nativeMap};
}

describe("XML export catalog case (xml-export@1)", () => {
  it("orders property object keys by Unicode code point, as the native record does", () => {
    const {owner, structuredJson, nativeMap} = keyOrderFixture();
    // JSON.parse hoists integer-like keys, so plain JSON.stringify would not keep native order.
    expect(Object.keys(JSON.parse(nativeMap) as Json).slice(0, 2)).toEqual(["9", "10"]);
    const output = exportXml(owner, structuredJson);
    if (!output.ok) throw Error(output.error);
    expect(output.losses).toEqual([]);
    const paragraph = kids(kids(parseXml(output.value))[0]!, "breditor:element")[0]!;
    expect(kids(paragraph, "breditor:property")[0]!.children).toEqual([nativeMap]);
    golden("key-order.xml", output.value);
  });

  it("matches the checked-in clipboard golden bytes and reports XML-incompatible text", () => {
    const {owner, structuredJson} = clipboardFixture();
    const output = exportXml(owner, structuredJson);
    if (!output.ok) throw Error(output.error);
    expect(output.losses).toEqual(expectedLosses);
    golden("catalog.xml", output.value);
    expect(output.value).not.toMatch(/[\n\r]|<!|<\?xml-stylesheet|\]\]>/);
  });

  it("matches the checked-in source-bound document golden bytes", () => {
    const {json} = documentFixture();
    const output = exportDocumentXml({documentJson: () => json});
    if (!output.ok) throw Error(output.error);
    expect(output.losses).toEqual(expectedLosses);
    golden("catalog-document.xml", output.value);
  });

  it("is byte-stable across repeated exports and producer key order", () => {
    const {owner, structuredJson} = clipboardFixture();
    const first = exportXml(owner, structuredJson);
    expect(exportXml(owner, structuredJson)).toEqual(first);
    const reordered = reverseKeys(structuredJson);
    expect(reordered).not.toBe(structuredJson);
    const shuffled = {
      supportsClipboardInterchange: () => true,
      validateClipboard: () => ({format: "breditor/rich-clipboard-transfer", formatVersion: 1, kind: "flow", structuredJson: reordered, plainText: ""} as const),
    } satisfies InterchangeOwner;
    expect(exportXml(shuffled, reordered)).toEqual(first);
    const {json} = documentFixture();
    expect(exportDocumentXml({documentJson: () => reverseKeys(json)})).toEqual(exportDocumentXml({documentJson: () => json}));
  });

  it("round-trips document order, text and typed properties through the vocabulary", () => {
    const {structuredJson, owner} = clipboardFixture();
    const output = exportXml(owner, structuredJson);
    if (!output.ok) throw Error(output.error);
    const parsed = parseXml(output.value);
    expect(parsed.name).toBe("breditor:document");
    const [only, ...rest] = kids(parsed);
    expect(rest).toEqual([]);
    const source = (JSON.parse(structuredJson) as {document: {root: Node}}).document.root;
    expect(nativeNode(only!)).toEqual(xmlVisible(source));
    // Property JSON keeps characters XML text cannot carry.
    const card = JSON.parse(structuredJson).document.root.children.at(-2);
    expect((nativeNode(only!) as Element).children.at(-2)).toEqual(card);
  });

  it.skipIf(skipXmllint)("validates both goldens against the published XSDs with xmllint", () => {
    expect(validate(readFileSync(join(fixtures, "catalog.xml"), "utf8"), "xml-1.xsd")).toMatchObject({status: 0});
    expect(validate(readFileSync(join(fixtures, "catalog-document.xml"), "utf8"), "document-xml-1.xsd")).toMatchObject({status: 0});
    expect(validate(readFileSync(join(fixtures, "key-order.xml"), "utf8"), "xml-1.xsd")).toMatchObject({status: 0});
    // The independent parser reads the same text values in document order.
    if (!xmllintAvailable) throw Error("xmllint (libxml2) is required; set BREDITOR_SKIP_XMLLINT=1 to skip explicitly");
    const values = execFileSync("xmllint", ["--nonet", "--xpath", "//*[local-name()='value']/text()", join(fixtures, "catalog.xml")], {encoding: "utf8"});
    expect(values).toContain("日本語 العربية Ελληνικά עברית हिन्दी 🙂 é ");
    expect(values).toContain("42 &amp; counting");
  });

  it.skipIf(skipXmllint)("rejects documents outside the published schema", () => {
    const xml = readFileSync(join(fixtures, "catalog.xml"), "utf8");
    const broken = [
      xml.replace('version="1"', 'version="2"'),
      xml.replace('kind="flow"', 'kind="page"'),
      xml.replace('<breditor:element type="breditor/document">', '<breditor:element type="breditor/paragraph">'),
      xml.replace('<breditor:element type="breditor/page-break">', '<breditor:element type="Breditor/Page">'),
      xml.replace("<breditor:value>bold</breditor:value>", ""),
      xml.replace('urn:breditor:interchange:xml:1', "urn:breditor:interchange:xml:2"),
    ];
    for (const candidate of broken) {
      expect(candidate).not.toBe(xml);
      expect(validate(candidate, "xml-1.xsd").status).not.toBe(0);
    }
    const document = readFileSync(join(fixtures, "catalog-document.xml"), "utf8");
    expect(validate(document, "xml-1.xsd").status).not.toBe(0);
    expect(validate(document.replace('schema-version="4"', 'schema-version="0"'), "document-xml-1.xsd").status).not.toBe(0);
  });
});
