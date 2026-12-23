import assert from "node:assert/strict";
import test from "node:test";
import {captions, compareParagraphs, display, fixtureDocument, normalizeParagraph, probes} from "./fixtures/office-cross-reference-fixture.mjs";

const fields = node => node.kind === "text"
  ? node.formats.filter(mark => mark.type === "breditor/cross-reference").map(mark => mark.properties)
  : node.children.flatMap(fields);
const expectedParagraphs = () => [...probes.map(item => `${item.label} ${item.expected}`), ...captions];

test("the fixture holds one field per probe, in probe order, with the stored target and display", () => {
  const {format, formatVersion, root} = JSON.parse(fixtureDocument());
  assert.deepEqual([format, formatVersion, root.type], ["breditor/document", 2, "breditor/document"]);
  assert.deepEqual(fields(root).map(props => [props["breditor/xref-target"], props["breditor/xref-display"], props["breditor/xref-cached"]]),
    probes.map(item => [item.target, item.display, item.cached]));
  // Every target kind and display the `targets-v1` profile writes as an Office field is probed.
  assert.deepEqual(new Set(probes.map(item => item.target.split(":")[0])), new Set(["heading", "bookmark", "note", "caption"]));
  assert.deepEqual(new Set(probes.map(item => item.display)), new Set(Object.values(display)));
  // Page fields carry a stale cache, so an application that updates them changes the value.
  for (const item of probes.filter(item => item.display === display.page)) assert.notEqual(item.cached, item.expected);
});

test("Office paragraph text is compared without paragraph, cell and field control characters", () => {
  assert.equal(normalizeParagraph("R07 \u00131\u0014\r\u0007"), "R07 1");
  assert.equal(normalizeParagraph("Table 1:  Sales​"), "Table 1: Sales");
  const word = expectedParagraphs().map(text => `${text}\r`).concat(["Sales cell\r\u0007", "", "Claim.1 More.1"]);
  const result = compareParagraphs(word);
  assert.equal(result.passed, true, JSON.stringify(result.mismatches));
  assert.deepEqual(result.captions, captions);
  assert.equal(result.results.length, probes.length);
});

test("a changed, missing or emptied field and a wrong caption number are mismatches", () => {
  const lines = expectedParagraphs().map(text => text === "R02 2" ? "R02 0" : text === "R05 Bookmarked text" ? "R05" : text)
    .filter(text => text !== "R08 1").map(text => text === "Table 2: Costs" ? "Table 3: Costs" : text);
  const {passed, passedExceptOpenIssues, mismatches} = compareParagraphs(lines);
  assert.deepEqual([passed, passedExceptOpenIssues], [false, false]);
  assert.deepEqual(mismatches.filter(item => item.probe).map(item => [item.probe, item.observed]), [["R02", "0"], ["R05", ""], ["R08", null]]);
  assert.deepEqual(mismatches.find(item => item.captions)?.observed, ["Figure 1: First chart", "Table 1: Sales", "Table 3: Costs", "Figure 2: Second chart"]);
});

test("only probes with a recorded open issue can pass with a mismatch", () => {
  assert.deepEqual(probes.filter(item => item.openIssue).map(item => [item.label, item.target, item.display]), [["R02", "heading:methods", display.number]]);
  const {passed, passedExceptOpenIssues, mismatches} = compareParagraphs(expectedParagraphs().map(text => text === "R02 2" ? "R02 0" : text));
  assert.deepEqual([passed, passedExceptOpenIssues, mismatches.map(item => item.openIssue)], [false, true, ["heading-number-unnumbered"]]);
});
