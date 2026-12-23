/**
 * The Breditor fixture for the live LibreOffice Writer and Microsoft Word checks of `targets-v1` cross-references
 * and numbered captions (`document-utilities`, docs/RICH_LANGUAGE_V6.md). Pure: no exporter, no Office.
 *
 * Every reference sits in its own paragraph that starts with a probe label ("R01 "), so an Office application's
 * updated field results can be read back as paragraph text and compared with the value Breditor holds for the
 * field. Captions are compared as whole paragraphs ("Table 2: Costs"). Page fields store a deliberately stale
 * cached page ("9"): Breditor does not measure pages, so the application's computed page ("1" in this one-page
 * fixture) is the expected result, and a changed value proves that the application really updated the fields.
 */
const xrefFormat = "breditor/cross-reference";
const el = (type, properties, children = []) => ({kind: "element", type: `breditor/${type}`, entityId: null,
  properties: Object.fromEntries(Object.entries(properties).map(([key, value]) => [`breditor/${key}`, value])), children});
const t = (text, ...formats) => ({kind: "text", text, formats});
const p = (id, ...runs) => el("paragraph", {"block-id": id}, runs);
const xref = (target, display, cached) => t(cached, {type: xrefFormat, properties: {
  "breditor/xref-cached": cached, "breditor/xref-display": display, "breditor/xref-target": target}});
const noteMark = (id, kind) => ({type: "breditor/note-reference", properties: {"breditor/note-id": id, "breditor/note-kind": kind}});
const table = (id, caption) => el("table", {"block-id": id, "table-id": `${id}-t`, columns: [{id: "c", width: 120}], merges: [], "retracted-merges": []}, [
  el("table-row", {"block-id": `${id}-r`, "row-id": "r"}, [el("table-cell", {"block-id": `${id}-c`, "column-id": "c", header: false}, [p(`${id}-p`, t(`${caption} cell`))])]),
  p(`${id}-cap`, t(caption)),
]);
const image = (id, caption) => el("image", {"block-id": id, "asset-id": `${id}-asset`, "asset-generation": "g1", "alt-text": caption}, [p(`${id}-cap`, t(caption))]);

/** Display codes of `breditor/xref-display`. */
export const display = Object.freeze({text: 1, number: 2, page: 3, relative: 4});

/**
 * The probes: label, stored target, display, the cached value Breditor stores, and the value Breditor holds for
 * the field (its live label, ordinal, note number or relative position; the computed page for page fields).
 */
export const probes = Object.freeze([
  {label: "R00", target: "heading:methods", display: display.relative, cached: "below", expected: "below", before: true},
  {label: "R01", target: "heading:methods", display: display.text, cached: "Methods", expected: "Methods"},
  // A heading ordinal is exported as static linked text (owner decision 2026-12-22): Word `REF \n` and ODF
  // `number` would show the target paragraph's list number, and exported headings are not list-numbered.
  {label: "R02", target: "heading:methods", display: display.number, cached: "2", expected: "2"},
  {label: "R03", target: "heading:intro", display: display.page, cached: "9", expected: "1"},
  {label: "R04", target: "heading:intro", display: display.relative, cached: "above", expected: "above"},
  {label: "R05", target: "bookmark:para", display: display.text, cached: "Bookmarked text", expected: "Bookmarked text"},
  {label: "R06", target: "bookmark:para", display: display.page, cached: "9", expected: "1"},
  {label: "R07", target: "note:fn", display: display.number, cached: "1", expected: "1"},
  {label: "R08", target: "note:en", display: display.number, cached: "1", expected: "1"},
  {label: "R09", target: "note:fn", display: display.relative, cached: "above", expected: "above"},
  {label: "R10", target: "caption:t2", display: display.text, cached: "Costs", expected: "Costs"},
  {label: "R11", target: "caption:t2", display: display.number, cached: "2", expected: "2"},
  {label: "R12", target: "caption:t1", display: display.number, cached: "1", expected: "1"},
  {label: "R13", target: "caption:pic2", display: display.number, cached: "2", expected: "2"},
  {label: "R14", target: "caption:pic1", display: display.text, cached: "First chart", expected: "First chart"},
  {label: "R15", target: "caption:t1", display: display.relative, cached: "above", expected: "above"},
  {label: "R16", target: "caption:t1", display: display.page, cached: "9", expected: "1"},
  // A bookmark's number is the ordinal of its heading, written as static linked text too.
  {label: "R17", target: "bookmark:para", display: display.number, cached: "1", expected: "1"},
]);

/** Numbered captions in document order, as Breditor numbers them per label. */
export const captions = Object.freeze(["Figure 1: First chart", "Table 1: Sales", "Table 2: Costs", "Figure 2: Second chart"]);

const probe = item => p(`probe-${item.label}`, t(`${item.label} `), xref(item.target, item.display, item.cached));

/** The native `breditor/document` JSON the exporters read (formatVersion 2, `targets-v1` fields). */
export function fixtureDocument() {
  const root = el("document", {"document-id": "breditor-office-xref-fixture"}, [
    ...probes.filter(item => item.before).map(probe),
    el("heading", {"block-id": "intro", level: 1}, [t("Introduction")]),
    el("paragraph", {"block-id": "para", bookmark: "para"}, [t("Bookmarked text")]),
    p("claims", t("Claim"), t(".", noteMark("fn", 1)), t(" More"), t(".", noteMark("en", 2))),
    el("heading", {"block-id": "methods", level: 1}, [t("Methods")]),
    image("pic1", "First chart"),
    table("t1", "Sales"),
    table("t2", "Costs"),
    image("pic2", "Second chart"),
    ...probes.filter(item => !item.before).map(probe),
    el("notes", {"block-id": "breditor-notes"}, [
      el("note", {"block-id": "n1", "note-id": "fn", "note-kind": 1}, [p("fb", t("Footnote body"))]),
      el("note", {"block-id": "n2", "note-id": "en", "note-kind": 2}, [p("eb", t("Endnote body"))]),
    ]),
  ]);
  return JSON.stringify({format: "breditor/document", formatVersion: 2, root});
}

/** Paragraph text as an Office application reports it, without paragraph, cell or field control characters. */
export function normalizeParagraph(text) {
  return String(text).replace(/[\u0000-\u0008\u000b-\u001f\u007f​﻿]/gu, "").replace(/ /gu, " ").replace(/\s+/gu, " ").trim();
}

/**
 * Compare the body paragraph texts an application reported after updating its fields with Breditor's values.
 * Returns the observed result of every probe and caption and the mismatches (an empty list passes);
 * `unexpected` leaves out the mismatches of probes with a recorded open issue.
 */
export function compareParagraphs(paragraphs) {
  const lines = paragraphs.map(normalizeParagraph).filter(Boolean);
  const mismatches = [];
  const results = probes.map(item => {
    const line = lines.find(text => text === item.label || text.startsWith(`${item.label} `));
    const observed = line === undefined ? null : line.slice(item.label.length).trim();
    if (observed !== item.expected) mismatches.push({probe: item.label, target: item.target, display: item.display, expected: item.expected, observed,
      ...(item.openIssue ? {openIssue: item.openIssue} : {})});
    return {probe: item.label, target: item.target, display: item.display, expected: item.expected, observed};
  });
  const observedCaptions = lines.filter(text => /^(Table|Figure) [^:]*:/u.test(text));
  if (JSON.stringify(observedCaptions) !== JSON.stringify(captions)) mismatches.push({captions: true, expected: captions, observed: observedCaptions});
  const unexpected = mismatches.filter(item => !item.openIssue);
  return {results, captions: observedCaptions, mismatches, passed: mismatches.length === 0, passedExceptOpenIssues: unexpected.length === 0};
}
