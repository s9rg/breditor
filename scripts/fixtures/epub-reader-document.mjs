import {conversionRoot, fixturePng} from "../conversion-fixture-document.mjs";

export const epubReaderOptions = {
  title: "Breditor conversion fixture",
  language: "en",
  identifier: "urn:uuid:7d3c1c3e-2b1a-4f5e-9a59-0c7e3b6f2d10",
  modified: "2026-01-01T00:00:00Z",
  split: "heading-1",
  image: fixturePng,
};

export const reflowText = "The illustration chapter keeps the same reading order at different viewport widths. "
  + "A reader can follow a bookmark from an earlier chapter, read this paragraph, and reach the chart. "
  + "The paragraph uses a single normal flow without fixed columns, so every sentence stays visible on a narrow viewport.";

/** A conversion fixture with a cross-chapter link from the opening paragraph to the illustration. */
export function epubReaderDocument() {
  const root = conversionRoot();
  const image = root.children.find(node => node.type === "breditor/image");
  if (!image) throw new Error("Expected an image in the conversion fixture");
  const element = (type, id, properties, children) => ({
    kind: "element", type: `breditor/${type}`, entityId: null,
    properties: {"breditor/block-id": id, ...properties}, children,
  });
  const run = (text, formats = []) => ({kind: "text", text, formats});
  const link = {type: "breditor-inline/link", properties: {"breditor-inline/href": "#illustration", "breditor-inline/new-window": false}};
  root.children.unshift(element("paragraph", "browser-reader-opener", {}, [run("Jump to the illustration", [link])]));
  root.children.push(
    element("heading", "browser-reader-illustration", {"breditor/level": 1, "breditor/bookmark": "illustration"}, [run("Illustration")]),
    element("paragraph", "browser-reader-reflow", {}, [run(reflowText)]),
    {...image, properties: {...image.properties, "breditor/block-id": "browser-reader-image", "breditor/image-id": "browser-reader-chart"}},
  );
  return JSON.stringify({format: "breditor/document", formatVersion: 2, schema: {name: "breditor-editor/standard", version: 4}, root});
}
