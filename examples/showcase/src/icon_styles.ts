/**
 * Turns the SDK's text-labelled toolbar widgets into icon buttons from the page's own stylesheet.
 *
 * The SDK renders each admitted control as `span[data-rich-control=<id>] > button[data-rich-action=<id>]`, or as
 * `details[data-rich-control=<id>] > summary` when it has a form or panel. Those stable attributes are the only hooks
 * used here. The label text stays in the DOM (it is the button's accessible name); in compact contexts it is
 * visually hidden and a CSS-mask icon is drawn instead. In popups and menus the label stays visible next to the icon.
 */
import { controlIcons, groupIcons, iconUrl, slashIcons, type IconName } from "./icons.js";

const scope = "#editor";
/** Where a control is shown as an icon only. Everywhere else (popups, menus) it keeps its label. */
const compact = [
  ".breditor-toolbar-row",
  "[data-breditor-context-ui=selection-toolbar]",
  "[data-breditor-context-ui=block-toolbar]",
];

const css = (value: string): string => value.replace(/["\\]/g, "\\$&");

function controlRules(id: string, icon: IconName): string {
  const key = css(id);
  const targets = `:is(span[data-rich-control="${key}"]>button[data-rich-action="${key}"],details[data-rich-control="${key}"]>summary)`;
  const iconOnly = compact.map(context => `${scope} ${context}>[data-rich-control="${key}"]>:is(button[data-rich-action],summary)`).join(",");
  return [
    `${scope} ${targets}{--sc-icon:${iconUrl(icon)}}`,
    `${scope} ${targets}::before{content:""}`,
    // Icon controls are exempt from the "unlisted controls overflow" rule in styles.css (same specificity plus one).
    `${scope} .breditor-toolbar-row>.breditor-inline-control[data-rich-control="${key}"]{min-inline-size:0}`,
    `${iconOnly}{font-size:0;letter-spacing:0}`,
  ].join("\n");
}

function groupRules(id: string, icon: IconName): string {
  const key = css(id);
  return `${scope} [data-breditor-toolbar-group-button="${key}"]{--sc-icon:${iconUrl(icon)}}\n${scope} [data-breditor-toolbar-group-button="${key}"]::before{content:""}`;
}

function slashRules(id: string, icon: IconName): string {
  return `[data-breditor-slash] [data-slash-item="${css(id)}"]{--sc-icon:${iconUrl(icon)}}`;
}

/** Install once, before the editor mounts, so the toolbar never paints as text. */
export function installIconStyles(): void {
  const rules = [
    ...Object.entries(controlIcons).map(([id, icon]) => controlRules(id, icon)),
    ...Object.entries(groupIcons).map(([id, icon]) => groupRules(id, icon)),
    ...Object.entries(slashIcons).map(([id, icon]) => slashRules(id, icon)),
    `${scope} [data-breditor-toolbar-more]{--sc-icon:${iconUrl("more")}}`,
    `${scope} [data-breditor-toolbar-more]::before{content:""}`,
    `${scope} [data-breditor-block-toolbar-button]{--sc-icon:${iconUrl("grip")}}`,
    `:root{--sc-chevron:${iconUrl("chevronDown")};--sc-check:${iconUrl("check")};--sc-at:${iconUrl("at")}}`,
  ];
  const style = document.createElement("style");
  style.dataset["showcaseIcons"] = "";
  style.textContent = rules.join("\n");
  document.head.append(style);
  // Header and page icons (`data-icon` attributes outside the editor).
  const page = document.createElement("style");
  page.dataset["showcasePageIcons"] = "";
  const names: IconName[] = ["keyboard", "reset", "moon", "sun", "book"];
  page.textContent = names.map(name => `[data-icon="${name}"]{--sc-icon:${iconUrl(name)}}`).join("\n");
  document.head.append(page);
}
