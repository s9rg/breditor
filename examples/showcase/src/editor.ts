/**
 * Opens the showcase editor with the public `@breditor/editor` API only, and mounts the opt-in surfaces a visitor
 * expects from a modern editor: a one-row toolbar with dropdown groups and overflow, a selection bubble, a block
 * handle, slash commands, `@` mentions, a context menu, keyboard-shortcut help and code colouring.
 *
 * Everything that edits goes through admitted toolbar controls or the SDK's own helpers, so every change is one
 * guarded Rust command and one Undo step. The few controls defined here (`sc-*`) only wrap stock controls with a
 * different presentation (headings 1 and 3, a no-form code block, swatch colour pickers, image upload).
 */
import {
  RichAssetStore,
  createSlashCommands,
  mountBlockToolbar,
  mountCodeHighlighting,
  mountContextMenu,
  mountMentions,
  mountSelectionToolbar,
  mountShortcutHelp,
  mountSlashCommands,
  openLocalEditor,
  standardSlashPicks,
  type FlowPosition,
  type LocalEditor,
  type LocalInitial,
  type RichShortcutHelp,
  type RichSlashItem,
  type RichSlashPick,
  type RichView,
  type ToolbarControl,
} from "@breditor/editor";
import { illustrationUrl } from "./illustration.js";
import { sampleImageAsset } from "./sample.js";

export interface ShowcaseCallbacks {
  /** Every accepted change (after Rust published it). */
  onChange(): void;
  /** A recoverable problem worth telling the visitor about, in plain words. */
  onNotice(message: string): void;
  onError(error: unknown): void;
}

export interface Showcase {
  readonly editor: LocalEditor;
  readonly help: RichShortcutHelp;
  dispose(): void;
}

/** Swatch palettes. Text colours keep at least 4.5:1 on the light page; highlights are pale fills behind dark text. */
const textColors: readonly (readonly [string, string])[] = [
  ["Grey", "#6b6b76"], ["Red", "#dc2626"], ["Orange", "#c2410c"], ["Amber", "#a16207"],
  ["Green", "#15803d"], ["Teal", "#0f766e"], ["Blue", "#2563eb"], ["Violet", "#7c3aed"],
  ["Pink", "#be185d"], ["Brown", "#8a5a3c"],
];
const highlightColors: readonly (readonly [string, string])[] = [
  ["Yellow", "#fde68a"], ["Orange", "#fed7aa"], ["Red", "#fecaca"], ["Pink", "#fbcfe8"],
  ["Violet", "#ddd6fe"], ["Blue", "#bfdbfe"], ["Teal", "#99f6e4"], ["Green", "#bbf7d0"],
  ["Grey", "#e4e4e7"], ["Brown", "#e7d3c1"],
];

/** Fictional teammates for the `@` menu; nothing leaves the page. */
const people = [
  { kind: "user", id: "u-mira", label: "Mira Chen", description: "Design" },
  { kind: "user", id: "u-jonas", label: "Jonas Berg", description: "Engineering" },
  { kind: "user", id: "u-amara", label: "Amara Okafor", description: "Product" },
  { kind: "user", id: "u-lucia", label: "Lucía Romero", description: "Research" },
  { kind: "user", id: "u-theo", label: "Theo Novak", description: "Support" },
] as const;

/** One line of help under each slash-menu item, keyed by the SDK's standard pick ids. */
const slashDescriptions: Readonly<Record<string, string>> = {
  paragraph: "Plain body text",
  "heading-1": "Large section title",
  "heading-2": "Medium section title",
  "heading-3": "Small section title",
  "bullet-list": "A simple bulleted list",
  "numbered-list": "A list with numbers",
  "task-list": "Track tasks with checkboxes",
  blockquote: "Set a passage apart",
  "code-block": "Monospaced code",
  "horizontal-rule": "A line between sections",
  table: "Rows and columns",
  details: "Content that folds away",
  "page-break": "Start a new page when printed",
};

/** The main toolbar: one row, Undo/Redo first, everything that does not fit goes into "Show more items". */
const toolbarLayout = {
  groupWhenFull: true,
  items: [
    "undo", "redo", "|",
    { kind: "group", id: "sc-blocks", label: "Text style", items: ["paragraph", "sc-h1", "heading", "sc-h3", "blockquote", "sc-code-block"] },
    "|", "bold", "italic", "underline", "strike", "code", "sc-highlight", "sc-color",
    "|", "bullet", "numbered", "tasks", "outdent", "indent",
    "|", "link", "sc-image",
    { kind: "group", id: "sc-table", label: "Table", items: ["table", "row", "column", "delete-row", "delete-column", "merge", "split", "header", "table-caption"] },
    { kind: "group", id: "sc-insert", label: "Insert", items: ["horizontal-rule", "details", "page-break"] },
    "|", "clear-inline",
  ],
} as const;

/** Every control id the toolbar lays out. Only these are admitted: an admitted control the layout does not list would
 * follow the row (and land in "Show more items"), so stock controls this page does not use stay out entirely. */
const toolbarIds: ReadonlySet<string> = new Set(
  toolbarLayout.items.flatMap(item => (typeof item === "string" ? (item === "|" ? [] : [item]) : [...item.items])),
);

type View = RichView;
type Selection = { kind: string; block?: string; anchor?: { block: string }; focus?: { block: string } } | null;
type JsonNode = { kind: string; properties?: Record<string, unknown>; children?: JsonNode[] };

/** The text block holding a collapsed or single-block text selection. */
function selectedTextBlock(selection: Selection): string | null {
  return selection?.kind === "text" && selection.anchor && selection.focus && selection.anchor.block === selection.focus.block ? selection.anchor.block : null;
}

function containsBlock(node: JsonNode, block: string): boolean {
  if (node.properties?.["breditor/block-id"] === block) return true;
  return (node.children ?? []).some(child => child.kind === "element" && containsBlock(child, block));
}

/** Insert new top-level blocks after the top-level block that holds the selection (or at the end). */
function insertionPoint(view: View): FlowPosition {
  const root = (JSON.parse(view.documentJson) as { root: JsonNode }).root;
  const selection = view.selection as unknown as Selection;
  const anchor = selection?.kind === "node" ? selection.block ?? null : selection?.anchor?.block ?? null;
  const top = (root.children ?? []).filter(child => child.kind === "element");
  const index = anchor === null ? -1 : top.findIndex(child => containsBlock(child, anchor));
  const next = index >= 0 ? top[index + 1] : undefined;
  const before = next?.properties?.["breditor/block-id"];
  return { parent: { kind: "document" }, before: typeof before === "string" ? before : null };
}

function stockControl(controls: readonly ToolbarControl[], id: string): ToolbarControl {
  const control = controls.find(candidate => candidate.id === id);
  if (!control) throw new Error(`The stock rich V4 toolbar has no "${id}" control`);
  return control;
}

/** Headings 1 and 3 beside the stock "heading" (level 2). Pressing an active level turns the block back into text. */
function headingControl(level: 1 | 3, paragraph: ToolbarControl): ToolbarControl {
  return {
    id: `sc-h${level}`,
    label: `Heading ${level}`,
    enabled: context => selectedTextBlock(context.model.view.selection as unknown as Selection) !== null,
    read: context => {
      const block = selectedTextBlock(context.model.view.selection as unknown as Selection);
      const node = block === null ? undefined : context.model.nodes.get(block);
      if (!node) return { kind: "unavailable" };
      return { kind: "uniform", pressed: node.type === "breditor/heading" && node.properties["breditor/level"] === level };
    },
    command: context => {
      const block = selectedTextBlock(context.model.view.selection as unknown as Selection);
      if (block === null) return null;
      const node = context.model.nodes.get(block);
      if (node?.type === "breditor/heading" && node.properties["breditor/level"] === level) return paragraph.command(context);
      return { kind: "setHeading", block, level };
    },
  };
}

/** The stock code-block control without its form: one click converts, dropping inline formats like a paste would. */
function codeBlockControl(stock: ToolbarControl): ToolbarControl {
  return {
    id: "sc-code-block",
    label: "Code block",
    enabled: context => stock.enabled(context),
    ...(stock.read ? { read: stock.read } : {}),
    command: context => stock.command(context, undefined, { language: "", policy: "removeFormats" }),
  };
}

/**
 * A swatch-grid colour picker in place of the stock `#RRGGBB` text field. It applies through the stock colour
 * control's own command (one Undo step), and "Default" runs the stock reset control.
 */
function swatchControl(id: string, label: string, stock: ToolbarControl, reset: ToolbarControl, colors: readonly (readonly [string, string])[], kind: "text" | "fill"): ToolbarControl {
  return {
    id,
    label,
    enabled: context => stock.enabled(context),
    ...(stock.read ? { read: stock.read } : {}),
    command: (context, value, fields) => (fields?.["value"] === "none" ? reset.command(context) : stock.command(context, value, fields)),
    panel(body, port) {
      const grid = document.createElement("div");
      grid.className = "sc-swatches";
      grid.setAttribute("role", "group");
      grid.setAttribute("aria-label", label);
      const add = (name: string, value: string, swatch: string | null): void => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = swatch === null ? "sc-swatch sc-swatch--none" : "sc-swatch";
        button.dataset["kind"] = kind;
        button.setAttribute("aria-label", name);
        button.title = name;
        if (swatch !== null) button.style.setProperty("--sc-swatch", swatch);
        button.addEventListener("click", () => {
          if (port.enabled()) port.apply({ value });
        }, { signal: port.signal });
        grid.append(button);
      };
      add(kind === "text" ? "Default colour" : "No highlight", "none", null);
      for (const [name, color] of colors) add(name, color, color);
      body.append(grid);
    },
  };
}

/** "Image": a small popover with an upload button; the bytes go through the SDK's asset store and image insertion. */
function imageControl(pick: () => void): ToolbarControl {
  return {
    id: "sc-image",
    label: "Image",
    enabled: context => context.model.view.readOnly !== true && context.model.view.selection !== null,
    command: () => null,
    panel(body, port) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "sc-upload";
      button.textContent = "Upload an image";
      const hint = document.createElement("p");
      hint.className = "sc-upload__hint";
      hint.textContent = "PNG, JPEG, GIF or WebP. You can also paste or drop images straight into the page.";
      button.addEventListener("click", () => {
        port.close();
        pick();
      }, { signal: port.signal });
      body.append(button, hint);
    },
  };
}

/** Initials avatars for the mention menu, keyed by the SDK's `data-mention-item="kind:id"` attribute. */
function mountAvatarStyles(): { dispose(): void } {
  const style = document.createElement("style");
  style.dataset["showcaseAvatars"] = "";
  style.textContent = people.map((person, index) => {
    const initials = person.label.split(/\s+/).map(part => part[0] ?? "").join("").slice(0, 2).toUpperCase();
    return `[data-breditor-mention] [data-mention-item="${person.kind}:${person.id}"]{--sc-avatar:"${initials}";--sc-avatar-hue:${(index * 67 + 150) % 360}}`;
  }).join("\n");
  document.head.append(style);
  return { dispose: () => style.remove() };
}

/** Open the editor and its surfaces. The returned handle disposes them in the right order. */
export async function openShowcase(host: HTMLElement, initial: LocalInitial, callbacks: ShowcaseCallbacks): Promise<Showcase> {
  let store: RichAssetStore | null = null;
  try {
    store = await RichAssetStore.open("breditor-showcase-images");
  } catch {
    // Private browsing or disabled storage: the sample still renders; uploads explain why they are unavailable.
  }

  let editor: LocalEditor | null = null;
  let controls: readonly ToolbarControl[] = [];

  const fileInput = document.createElement("input");
  fileInput.type = "file";
  fileInput.accept = "image/png,image/jpeg,image/gif,image/webp";
  fileInput.multiple = true;
  fileInput.hidden = true;
  document.body.append(fileInput);

  const insert = async (files: readonly File[], position: FlowPosition): Promise<void> => {
    if (!editor) return;
    if (!store) {
      callbacks.onNotice("Images need browser storage, which is unavailable here.");
      return;
    }
    try {
      await editor.insertImageFiles(store, files, position);
    } catch (error) {
      callbacks.onNotice(error instanceof Error && error.message ? error.message : "That image could not be added.");
    }
  };
  const pickImage = (): void => {
    fileInput.value = "";
    fileInput.click();
  };
  fileInput.addEventListener("change", () => {
    const files = [...(fileInput.files ?? [])];
    if (editor && files.length) void insert(files, insertionPoint(editor.view()));
  });

  try {
    editor = await openLocalEditor({
      host,
      initial,
      label: "Document",
      richLanguage: 4,
      history: "typing-v1",
      placeholder: "Write something, or press / for commands…",
      inputRules: "markdown-v1",
      toolbarLayout,
      toolbar: (_core, standard) => {
        const paragraph = stockControl(standard, "paragraph");
        controls = [
          ...standard,
          headingControl(1, paragraph),
          headingControl(3, paragraph),
          codeBlockControl(stockControl(standard, "code-block")),
          swatchControl("sc-color", "Text colour", stockControl(standard, "text-color"), stockControl(standard, "reset-text-color"), textColors, "text"),
          swatchControl("sc-highlight", "Highlight colour", stockControl(standard, "background-color"), stockControl(standard, "reset-background-color"), highlightColors, "fill"),
          imageControl(pickImage),
        ];
        // The slash menu reuses the full list; the toolbar (and the context UI built on it) gets only what it lays out.
        return controls.filter(control => toolbarIds.has(control.id));
      },
      resolveAsset: binding => (binding.asset === sampleImageAsset ? illustrationUrl() : store?.resolve(binding.asset)),
      onFiles: (files, position) => insert(files, position),
      onChange: () => callbacks.onChange(),
      onError: error => callbacks.onError(error),
    });
  } catch (error) {
    fileInput.remove();
    store?.close();
    throw error;
  }

  const opened = editor;
  const ui = opened.contextUi();
  const mounted: { dispose(): void }[] = [];
  try {
    mounted.push(mountCodeHighlighting(opened));
    mounted.push(mountSelectionToolbar(ui, {
      controls: ["bold", "italic", "underline", "strike", "code", "sc-highlight", "sc-color", "link", "clear-inline"],
    }));
    mounted.push(mountBlockToolbar(ui, {
      controls: ["paragraph", "sc-h1", "heading", "sc-h3", "bullet", "numbered", "tasks", "blockquote", "sc-code-block", "indent", "outdent"],
    }));
    mounted.push(mountContextMenu(ui, {
      controls: ["undo", "redo", "bold", "italic", "link", "paragraph", "heading", "bullet", "numbered", "tasks", "blockquote", "row", "column", "delete-row", "delete-column", "merge", "split"],
    }));
    const help = mountShortcutHelp(ui);
    mounted.push(help);

    const picks: RichSlashPick[] = standardSlashPicks.map(pick => {
      const description = slashDescriptions[pick.id];
      return description === undefined ? pick : { ...pick, description };
    });
    const imageItem: RichSlashItem = {
      id: "image",
      label: "Image",
      keywords: ["picture", "photo", "upload", "img"],
      description: "Upload from your device",
      enabled: context => context.model.view.readOnly !== true,
      command: () => null,
      open: pickImage,
    };
    mounted.push(mountSlashCommands(opened, { items: [...createSlashCommands(controls, picks, opened.uiLocale()), imageItem] }));
    mounted.push(mountMentions(opened, { items: people }));
    mounted.push(mountAvatarStyles());

    let disposed = false;
    return {
      editor: opened,
      help,
      dispose() {
        if (disposed) return;
        disposed = true;
        for (const item of mounted.reverse()) {
          try { item.dispose(); } catch (error) { callbacks.onError(error); }
        }
        opened.dispose();
        fileInput.remove();
        store?.close();
      },
    };
  } catch (error) {
    for (const item of mounted.reverse()) {
      try { item.dispose(); } catch { /* Already failing; report the original error. */ }
    }
    opened.dispose();
    fileInput.remove();
    store?.close();
    throw error;
  }
}
