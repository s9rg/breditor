import type { LocalEditorOptions } from "@breditor/editor";

/**
 * A compact one-row toolbar for `mountLocalEditor`: the everyday controls, related ones in dropdowns, and whatever
 * does not fit behind "Show more items". Control ids are the SDK's own; `theme.css` draws their icons.
 */
const toolbarLayout = {
  groupWhenFull: true,
  items: [
    "undo", "redo", "|",
    { kind: "group", id: "blocks", label: "Text style", items: ["paragraph", "heading"] },
    "|", "bold", "italic", "underline", "strike", "code", "highlight",
    "|", "link",
    { kind: "group", id: "lists", label: "Lists", items: ["bullet", "numbered", "unlist", "indent", "outdent"] },
    { kind: "group", id: "table-tools", label: "Table", items: ["table", "row", "column", "delete-row", "delete-column", "merge", "split", "header"] },
    "|", "clear-inline",
  ],
} as const;

const shown: ReadonlySet<string> = new Set(toolbarLayout.items.flatMap(item => (typeof item === "string" ? [item] : [...item.items])));

export const editorUi: Pick<LocalEditorOptions, "toolbar" | "toolbarLayout"> = {
  toolbarLayout,
  // Controls the layout does not list would still land in the overflow menu, so leave them out.
  toolbar: (_core, standard) => standard.filter(control => shown.has(control.id)),
};
