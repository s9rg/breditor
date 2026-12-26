/**
 * The showcase's own icon set: 20 px grid, 1.5 px stroke, round caps and joins. Drawn for this page, so it adds no
 * third-party artwork or licence. Each entry is the inner markup of a `viewBox="0 0 20 20"` SVG; strokes inherit
 * from the wrapper, and the few solid dots use `fill`.
 *
 * Icons are painted with CSS masks (`background: currentColor`), so they follow the text colour of the button they
 * sit in, including hover, pressed, disabled and dark-theme states.
 */
const dot = (x: number, y: number, r = 1.15): string => `<circle cx="${x}" cy="${y}" r="${r}" fill="#000" stroke="none"/>`;

export const icons = {
  undo: `<path d="M7.5 4.75 4 8.25l3.5 3.5"/><path d="M4.5 8.25h7.25a4.25 4.25 0 0 1 0 8.5H10"/>`,
  redo: `<path d="m12.5 4.75 3.5 3.5-3.5 3.5"/><path d="M15.5 8.25H8.25a4.25 4.25 0 0 0 0 8.5H10"/>`,
  text: `<path d="M5 5.75V4h10v1.75"/><path d="M10 4v12"/><path d="M7.75 16h4.5"/>`,
  h1: `<path d="M3.5 5v10M10 5v10M3.5 10H10"/><path d="m13.5 8 2.25-1.5V15"/>`,
  h2: `<path d="M3 5v10M9.5 5v10M3 10h6.5"/><path d="M13 8.25a1.9 1.9 0 0 1 3.75.4c0 .85-.55 1.45-1.3 2.2L13 13.5V15h4"/>`,
  h3: `<path d="M3 5v10M9.5 5v10M3 10h6.5"/><path d="M13 6.75h3.75l-2 2.6a2.25 2.25 0 1 1-1.95 3.9"/>`,
  bold: `<path d="M6 4h4.75a3 3 0 0 1 0 6H6z"/><path d="M6 10h5.5a3 3 0 0 1 0 6H6z"/>`,
  italic: `<path d="M9 4h6M5 16h6M12 4 8 16"/>`,
  underline: `<path d="M6 3.5v5.75a4 4 0 0 0 8 0V3.5"/><path d="M5 16.5h10"/>`,
  strike: `<path d="M3.5 10h13"/><path d="M13.6 6.4C13.1 5 11.8 4 10 4 8 4 6.5 5.1 6.5 6.75c0 1.05.6 1.8 1.75 2.35"/><path d="M6.6 13.6c.5 1.45 1.85 2.4 3.65 2.4 2 0 3.5-1.05 3.5-2.75 0-.5-.12-.93-.35-1.3"/>`,
  code: `<path d="M7 5.5 2.75 10 7 14.5"/><path d="m13 5.5 4.25 4.5L13 14.5"/>`,
  link: `<path d="M8.6 11.4a3.4 3.4 0 0 0 4.8 0l2.55-2.55a3.4 3.4 0 0 0-4.8-4.8l-.95.95"/><path d="M11.4 8.6a3.4 3.4 0 0 0-4.8 0L4.05 11.15a3.4 3.4 0 0 0 4.8 4.8l.95-.95"/>`,
  unlink: `<path d="m12.9 12.4 3.05-3.05a3.4 3.4 0 0 0-4.8-4.8L9.6 6.1"/><path d="M7.1 7.6 4.05 10.65a3.4 3.4 0 0 0 4.8 4.8l1.55-1.55"/><path d="m3.5 3.5 13 13"/>`,
  highlight: `<path d="m12.25 3.5 4.25 4.25-6.75 6.75H5.5v-4.25z"/><path d="m9.75 6 4.25 4.25"/><path d="M3.5 17.25h13"/>`,
  color: `<path d="M5.75 13.5 10 3.5l4.25 10"/><path d="M7.35 9.75h5.3"/><path d="M3.5 17h13"/>`,
  clear: `<path d="M6 4h9"/><path d="m10.75 4-2.5 12"/><path d="M6.25 16h4"/><path d="m13 12 3.5 3.5M16.5 12 13 15.5"/>`,
  bullet: `<path d="M8 5.5h8.5M8 10h8.5M8 14.5h8.5"/>${dot(4.25, 5.5)}${dot(4.25, 10)}${dot(4.25, 14.5)}`,
  numbered: `<path d="M9 5.5h7.5M9 10h7.5M9 14.5h7.5"/><path d="m3.25 4.25 1.25-.75v4"/><path d="M3.25 12a1.1 1.1 0 0 1 2.15.3c0 .45-.3.75-.75 1.15l-1.4 1.3h2.2"/>`,
  tasks: `<rect x="3" y="3.5" width="5" height="5" rx="1.25"/><path d="m4.25 6.1.95.95 1.6-1.9"/><rect x="3" y="11.5" width="5" height="5" rx="1.25"/><path d="M11 6h5.5M11 14h5.5"/>`,
  quote: `<path d="M4 4v12"/><path d="M8 6h8.5M8 10h8.5M8 14h5.5"/>`,
  codeBlock: `<rect x="2.75" y="3.75" width="14.5" height="12.5" rx="2.25"/><path d="M8 8 6 10l2 2M12 8l2 2-2 2"/>`,
  image: `<rect x="2.75" y="3.75" width="14.5" height="12.5" rx="2.25"/><circle cx="7.25" cy="8" r="1.25"/><path d="m3 14 4-4 3.5 3.5 2-2 4.25 4.25"/>`,
  table: `<rect x="2.75" y="3.75" width="14.5" height="12.5" rx="2.25"/><path d="M2.75 8.25h14.5M2.75 12.25h14.5M8.25 8.25v8"/>`,
  rowAdd: `<rect x="2.75" y="3.25" width="14.5" height="6" rx="1.5"/><path d="M10 12v5M7.5 14.5h5"/>`,
  columnAdd: `<rect x="3.25" y="2.75" width="6" height="14.5" rx="1.5"/><path d="M12 10h5M14.5 7.5v5"/>`,
  rowDelete: `<rect x="2.75" y="3.25" width="14.5" height="6" rx="1.5"/><path d="M7.5 14.5h5"/>`,
  columnDelete: `<rect x="3.25" y="2.75" width="6" height="14.5" rx="1.5"/><path d="M12 10h5"/>`,
  merge: `<rect x="2.75" y="3.75" width="14.5" height="12.5" rx="2.25"/><path d="M5.5 10h3m0 0-1.5-1.5M8.5 10 7 11.5M14.5 10h-3m0 0 1.5-1.5M11.5 10l1.5 1.5"/>`,
  split: `<rect x="2.75" y="3.75" width="14.5" height="12.5" rx="2.25"/><path d="M10 3.75v12.5"/>`,
  header: `<rect x="2.75" y="3.75" width="14.5" height="12.5" rx="2.25"/><path d="M2.75 8.25h14.5"/><path d="M5.5 6h9" stroke-width="2.5"/>`,
  caption: `<rect x="2.75" y="3" width="14.5" height="9" rx="2"/><path d="M5 15.5h10M7 18h6"/>`,
  divider: `<path d="M2.75 10h14.5"/><path d="M6 5.75h8M6 14.25h8" opacity=".45"/>`,
  details: `<path d="m4.5 5.25 2.75 2.5-2.75 2.5"/><path d="M10 7.75h6.5M4.5 14h12"/>`,
  pageBreak: `<path d="M4.5 2.75v4h11v-4M4.5 17.25v-4h11v4"/><path d="M2.75 10h1.5M6.75 10h2M11.25 10h2M15.75 10h1.5"/>`,
  indent: `<path d="M3.5 4.5h13M9.5 8.5h7M9.5 12h7M3.5 16h13"/><path d="m3.5 8 2.5 2.25-2.5 2.25"/>`,
  outdent: `<path d="M3.5 4.5h13M9.5 8.5h7M9.5 12h7M3.5 16h13"/><path d="M6 8 3.5 10.25 6 12.5"/>`,
  unlist: `<path d="M8 5.5h8.5M8 10h8.5M8 14.5h4.5"/><path d="m3 3 14 14"/>`,
  check: `<path d="m4.5 10.5 3.5 3.5 7.5-8"/>`,
  trash: `<path d="M3.5 5.5h13"/><path d="M8 5.5V4h4v1.5"/><path d="M5.25 5.5 6 16.25h8l.75-10.75"/>`,
  more: `${dot(4.75, 10, 1.3)}${dot(10, 10, 1.3)}${dot(15.25, 10, 1.3)}`,
  chevronDown: `<path d="m6 8 4 4 4-4"/>`,
  grip: `${dot(7.5, 5)}${dot(12.5, 5)}${dot(7.5, 10)}${dot(12.5, 10)}${dot(7.5, 15)}${dot(12.5, 15)}`,
  plus: `<path d="M10 4.5v11M4.5 10h11"/>`,
  sun: `<circle cx="10" cy="10" r="3.25"/><path d="M10 2.5V4M10 16v1.5M2.5 10H4M16 10h1.5M4.7 4.7l1.06 1.06M14.24 14.24l1.06 1.06M4.7 15.3l1.06-1.06M14.24 5.76l1.06-1.06"/>`,
  moon: `<path d="M16.25 12.25A6.75 6.75 0 0 1 7.75 3.75a6.75 6.75 0 1 0 8.5 8.5z"/>`,
  keyboard: `<rect x="2.25" y="5" width="15.5" height="10" rx="2"/><path d="M8 12h4"/>${dot(5.5, 8.25, .85)}${dot(8.5, 8.25, .85)}${dot(11.5, 8.25, .85)}${dot(14.5, 8.25, .85)}${dot(5.5, 12, .85)}${dot(14.5, 12, .85)}`,
  reset: `<path d="M3.75 10a6.25 6.25 0 1 0 1.9-4.5"/><path d="M3.5 3.5v3.75h3.75"/>`,
  book: `<path d="M4 4.75A1.75 1.75 0 0 1 5.75 3H16v11.5H5.75A1.75 1.75 0 0 0 4 16.25z"/><path d="M4 16.25A1.75 1.75 0 0 0 5.75 18H16v-3.5"/>`,
  at: `<circle cx="10" cy="10" r="3"/><path d="M13 7v4.25a2 2 0 0 0 4 0V10a7 7 0 1 0-2.75 5.55"/>`,
} as const;

export type IconName = keyof typeof icons;

/** A complete standalone SVG document for one icon, black on transparent (masks only read alpha). */
export function iconSvg(name: IconName): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="none" stroke="#000" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`;
}

/** `url("data:…")` for CSS `mask-image`. */
export function iconUrl(name: IconName): string {
  return `url("data:image/svg+xml,${encodeURIComponent(iconSvg(name))}")`;
}

/**
 * Which icon each Breditor toolbar control id gets. Ids are the SDK's stable admitted control ids
 * (`data-rich-action` on plain buttons, `data-rich-control` on form controls); `sc-*` ids are this page's own
 * controls. A control without an entry keeps its text label, which is what the overflow menu shows anyway.
 */
export const controlIcons: Readonly<Record<string, IconName>> = {
  undo: "undo",
  redo: "redo",
  paragraph: "text",
  "sc-h1": "h1",
  heading: "h2",
  "sc-h3": "h3",
  bold: "bold",
  italic: "italic",
  underline: "underline",
  strike: "strike",
  code: "code",
  link: "link",
  unlink: "unlink",
  highlight: "highlight",
  "sc-highlight": "highlight",
  "sc-color": "color",
  "clear-inline": "clear",
  bullet: "bullet",
  numbered: "numbered",
  tasks: "tasks",
  unlist: "unlist",
  indent: "indent",
  outdent: "outdent",
  blockquote: "quote",
  "sc-code-block": "codeBlock",
  "code-block": "codeBlock",
  "sc-image": "image",
  table: "table",
  row: "rowAdd",
  column: "columnAdd",
  "delete-row": "rowDelete",
  "delete-column": "columnDelete",
  merge: "merge",
  split: "split",
  header: "header",
  "table-caption": "caption",
  "horizontal-rule": "divider",
  details: "details",
  "page-break": "pageBreak",
  "delete-node": "trash",
};

/** Icons for toolbar dropdown groups (`data-breditor-toolbar-group-button`). */
export const groupIcons: Readonly<Record<string, IconName>> = {
  "sc-blocks": "text",
  "sc-lists": "bullet",
  "sc-table": "table",
  "sc-insert": "plus",
};

/** Icons for slash-menu items (`data-slash-item`), keyed by item id. */
export const slashIcons: Readonly<Record<string, IconName>> = {
  paragraph: "text",
  "heading-1": "h1",
  "heading-2": "h2",
  "heading-3": "h3",
  "bullet-list": "bullet",
  "numbered-list": "numbered",
  "task-list": "tasks",
  blockquote: "quote",
  "code-block": "codeBlock",
  "horizontal-rule": "divider",
  table: "table",
  details: "details",
  "page-break": "pageBreak",
  image: "image",
};
