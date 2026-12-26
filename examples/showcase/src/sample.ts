/**
 * The showcase's sample document, written as a Breditor document for the stock rich V4 profile.
 *
 * The document is plain data: Rust admits it against the exact compiled schema when the editor opens (and rejects it
 * outright if anything here drifts from the grammar), so nothing on this page is faked. The content doubles as the
 * tour: it tells the visitor what to try.
 */
import { createLocalProfileV4 } from "@breditor/editor";

/** Asset id of the bundled illustration; `resolveSampleAsset` in `illustration.ts` maps it to an inline SVG. */
export const sampleImageAsset = "showcase-illustration";

type Format = { readonly type: string; readonly properties: Readonly<Record<string, unknown>> };
type Text = { readonly kind: "text"; readonly text: string; readonly formats: readonly Format[] };
type Element = {
  readonly kind: "element";
  readonly type: string;
  readonly entityId: null;
  readonly properties: Readonly<Record<string, unknown>>;
  readonly children: readonly (Element | Text)[];
};
type Inline = string | Text;

// Inline formats of the standard V1 inline preset (the stock V4 profile uses it).
const strong: Format = { type: "breditor/strong", properties: {} };
const italic: Format = { type: "breditor-inline/italic", properties: {} };
const underline: Format = { type: "breditor-inline/underline", properties: {} };
const strike: Format = { type: "breditor-inline/strike", properties: {} };
const code: Format = { type: "breditor-inline/code", properties: {} };
const highlight: Format = { type: "breditor-inline/background-color", properties: { "breditor-inline/rgb24": 0xfde68a } };
const violet: Format = { type: "breditor-inline/text-color", properties: { "breditor-inline/rgb24": 0x7c3aed } };
const link = (href: string): Format => ({
  type: "breditor-inline/link",
  properties: { "breditor-inline/href": href, "breditor-inline/new-window": false },
});

/** A text run. Formats are kept in the canonical order (sorted by type), as Rust stores them. */
const t = (text: string, ...formats: Format[]): Text => ({
  kind: "text",
  text,
  formats: [...formats].sort((a, b) => (a.type < b.type ? -1 : a.type > b.type ? 1 : 0)),
});
const runs = (content: readonly Inline[]): Text[] => content.map(part => (typeof part === "string" ? t(part) : part));

const sortedKeys = (map: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(map).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

const element = (type: string, block: string, children: readonly (Element | Text)[] = [], properties: Record<string, unknown> = {}): Element => ({
  kind: "element",
  type: `breditor/${type}`,
  entityId: null,
  // The document format is canonical JSON: Rust rejects property maps whose keys are not in sorted order.
  properties: sortedKeys({ "breditor/block-id": block, ...properties }),
  children,
});
const p = (block: string, ...content: Inline[]): Element => element("paragraph", block, runs(content));
const h = (block: string, level: 1 | 2 | 3, ...content: Inline[]): Element =>
  element("heading", block, runs(content), { "breditor/level": level });
const li = (block: string, ...children: Element[]): Element => element("list-item", block, children);
const task = (block: string, checked: boolean, ...content: Inline[]): Element =>
  element("task-item", block, [p(`${block}-text`, ...content)], { "breditor/checked": checked });

function table(id: string, widths: readonly number[], rows: readonly (readonly string[])[]): Element {
  const columns = widths.map((width, index) => ({ id: `${id}-c${index}`, width }));
  return element(
    "table",
    `${id}-block`,
    rows.map((cells, row) =>
      element(
        "table-row",
        `${id}-r${row}-block`,
        cells.map((text, column) =>
          element("table-cell", `${id}-r${row}c${column}`, [p(`${id}-r${row}c${column}-p`, text)], {
            "breditor/column-id": `${id}-c${column}`,
            "breditor/header": row === 0,
          }),
        ),
        { "breditor/row-id": `${id}-r${row}` },
      ),
    ),
    { "breditor/table-id": id, "breditor/columns": columns, "breditor/merges": [], "breditor/retracted-merges": [] },
  );
}

const sampleCode = [
  'import { openLocalEditor } from "@breditor/editor";',
  "",
  "const editor = await openLocalEditor({",
  '  host: document.querySelector("#editor")!,',
  "  richLanguage: 4,",
  '  placeholder: "Write something…",',
  "});",
].join("\n");

const readme = "https://github.com/s9rg/breditor#readme";

function sampleRoot(): Element {
  return element("document", "root", [
    h("title", 1, "Write without friction"),
    p(
      "intro",
      "Breditor is a rich-text editor with a ",
      t("Rust core", strong),
      " compiled to WebAssembly. Every edit is a typed command that Rust checks against the document schema before the page changes, so what you see is always a valid document.",
    ),

    h("try", 2, "Try it"),
    element("task-list", "try-list", [
      task("try-open", true, "Open this page"),
      task("try-select", false, "Select a few words to bring up the formatting bubble"),
      task("try-slash", false, "Type / on an empty line to insert a block"),
      task("try-mention", false, "Type @ to mention a teammate"),
      task("try-markdown", false, "Start a line with ", t("## ", code), " or ", t("- ", code), " to use Markdown shortcuts"),
      task("try-image", false, "Paste, drop or insert an image of your own"),
    ]),

    h("marks", 2, "Inline formatting"),
    p(
      "marks-text",
      "Text can be ",
      t("bold", strong),
      ", ",
      t("italic", italic),
      ", ",
      t("underlined", underline),
      ", ",
      t("struck through", strike),
      ", ",
      t("inline code", code),
      ", ",
      t("highlighted", highlight),
      " or ",
      t("coloured", violet),
      ". Links such as ",
      t("the project README", link(readme)),
      " pass a safe-URL policy before they are stored.",
    ),

    h("blocks", 2, "Blocks"),
    element("bullet-list", "blocks-list", [
      li("blocks-1", p("blocks-1-p", "Headings, paragraphs and lists that nest"), element("bullet-list", "blocks-1-list", [
        li("blocks-1a", p("blocks-1a-p", "Tab nests an item under the one above it")),
        li("blocks-1b", p("blocks-1b-p", "Shift+Tab brings it back out")),
      ])),
      li("blocks-2", p("blocks-2-p", "Quotes, code blocks, dividers and collapsible sections")),
      li("blocks-3", p("blocks-3-p", "Tables with header rows, captions and merged cells")),
      li("blocks-4", p("blocks-4-p", "Images with captions and alternative text")),
    ]),
    element("ordered-list", "flow-list", [
      li("flow-1", p("flow-1-p", "Your keystroke arrives as an intent.")),
      li("flow-2", p("flow-2-p", "Rust admits it as one command, or refuses it.")),
      li("flow-3", p("flow-3-p", "The page re-renders from the new document.")),
    ], { "breditor/start": 1 }),
    element("blockquote", "quote", [
      p("quote-p", "The browser proposes; Rust decides. Each accepted change becomes a step you can undo."),
    ]),

    h("code", 2, "Code"),
    p("code-intro", "Code blocks keep their language, and the editor colours them as you type."),
    element("code-block", "code-sample", [t(sampleCode)], { "breditor/language": "typescript" }),

    h("tables", 2, "Tables"),
    table("keys", [220, 420], [
      ["Shortcut", "What it does"],
      ["⌘B or Ctrl+B", "Bold"],
      ["⌘K or Ctrl+K", "Add or edit a link"],
      ["⌘Z or Ctrl+Z", "Undo, one step at a time"],
      ["Alt+F10", "Focus the formatting bubble or block menu"],
      ["Alt+0", "List every keyboard shortcut"],
    ]),

    h("images", 2, "Images"),
    element("image", "illustration", [
      p("illustration-caption", "Drawn for this page. Click this caption to edit it."),
    ], {
      "breditor/image-id": "illustration-image",
      "breditor/asset-id": sampleImageAsset,
      "breditor/asset-generation": "1",
      "breditor/alt-text": "Abstract illustration: stacked document blocks flowing into a hexagonal core and out again as a rendered page",
      "breditor/decorative": false,
      "breditor/width": 720,
      "breditor/height": 360,
    }),

    element("details", "faq", [
      element("details-summary", "faq-summary", [t("What is not in this demo?")]),
      p(
        "faq-body",
        "Comments, suggestions and live cursors belong to Breditor's collaboration package. They need a shared session, so this single-page demo leaves them out rather than imitate them.",
      ),
    ], { "breditor/details-open": true }),

    element("horizontal-rule", "end-rule"),
    p("outro", "Everything you change stays in this browser. Use ", t("Restore", strong), " in the header to bring this page back."),
  ], {});
}

/**
 * Build the sample as Breditor document JSON bound to the exact schema and fingerprint the matching native V4
 * profile reports, the same way `examples/vanilla` seeds its document.
 */
export async function sampleDocumentJson(): Promise<string> {
  const profile = await createLocalProfileV4();
  try {
    const { schema, schemaFingerprint } = profile.descriptor();
    const root = sampleRoot();
    return JSON.stringify({
      format: "breditor/document",
      formatVersion: 2,
      schema,
      schemaFingerprint,
      root: { ...root, properties: { "breditor/document-id": "breditor-showcase" } },
    });
  } finally {
    profile.dispose();
  }
}
