/** A persisted level-two contents block followed by top-level and nested headings. */
export const contentsEntries = ["Introduction", "Method", "Results"];
export const renamedContentsEntry = "Revised Method";

const element = (type, id, children = [], properties = {}) => ({
  kind: "element",
  type: `breditor/${type}`,
  entityId: null,
  properties: {"breditor/block-id": id, ...properties},
  children,
});
const text = value => ({kind: "text", text: value, formats: []});
const heading = (id, level, value) => element("heading", id, [text(value)], {"breditor/level": level});

export function contentsExportDocument() {
  const root = {
    kind: "element",
    type: "breditor/document",
    entityId: null,
    properties: {"breditor/document-id": "word-contents"},
    children: [
      element("paragraph", "lead", [text("Report")]),
      element("table-of-contents", "toc", [], {"breditor/max-level": 2}),
      heading("h1", 1, contentsEntries[0]),
      element("paragraph", "p1", [text("Body text.")]),
      heading("h2", 2, contentsEntries[1]),
      heading("h3", 3, "Deep detail"),
      heading("h4", 1, contentsEntries[2]),
    ],
  };
  return JSON.stringify({format: "breditor/document", formatVersion: 2, root});
}
