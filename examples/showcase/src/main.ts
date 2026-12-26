/**
 * Page shell for the Breditor showcase: theme, header actions, local persistence, tooltips and the loading state.
 * The editor itself is opened in `editor.ts`.
 */
import "./styles.css";
import type { LocalInitial } from "@breditor/editor";
import { openShowcase, type Showcase } from "./editor.js";
import { installIconStyles } from "./icon_styles.js";
import { sampleDocumentJson } from "./sample.js";
import { installTooltips } from "./tooltips.js";

const checkpointKey = "breditor-showcase-checkpoint-v1";
const themeKey = "breditor-showcase-theme";

const element = <T extends HTMLElement>(id: string): T => {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing #${id}`);
  return found as T;
};
const host = element<HTMLDivElement>("editor");
const saved = element<HTMLOutputElement>("saved");
const errorBox = element<HTMLDivElement>("error");
const themeButton = element<HTMLButtonElement>("theme");
const resetButton = element<HTMLButtonElement>("reset");
const shortcutsButton = element<HTMLButtonElement>("shortcuts");

installIconStyles();
installTooltips(element<HTMLDivElement>("tooltip"));

// ---- Theme: follows the system until the visitor picks one; the choice is remembered. ----
const systemDark = matchMedia("(prefers-color-scheme: dark)");
const currentTheme = (): "light" | "dark" => {
  const chosen = document.documentElement.dataset["theme"];
  return chosen === "light" || chosen === "dark" ? chosen : systemDark.matches ? "dark" : "light";
};
function paintThemeButton(): void {
  const next = currentTheme() === "dark" ? "light" : "dark";
  const label = `Switch to ${next} theme`;
  themeButton.dataset["icon"] = next === "dark" ? "moon" : "sun";
  themeButton.dataset["tooltip"] = label;
  themeButton.setAttribute("aria-label", label);
}
themeButton.addEventListener("click", () => {
  const next = currentTheme() === "dark" ? "light" : "dark";
  document.documentElement.dataset["theme"] = next;
  try { localStorage.setItem(themeKey, next); } catch { /* The choice still applies to this visit. */ }
  paintThemeButton();
});
systemDark.addEventListener("change", paintThemeButton);
paintThemeButton();

// ---- "Saved" pill ----
let savedTimer: number | undefined;
function showSaved(text: string, tone: "ok" | "warn" = "ok"): void {
  saved.hidden = false;
  saved.textContent = text;
  saved.dataset["tone"] = tone;
  saved.classList.remove("is-fading");
  clearTimeout(savedTimer);
  if (tone === "ok") savedTimer = window.setTimeout(() => saved.classList.add("is-fading"), 2400);
}

// ---- Editor lifecycle ----
let showcase: Showcase | null = null;
let saveTimer: number | undefined;

function readCheckpoint(): string | null {
  try { return localStorage.getItem(checkpointKey); } catch { return null; }
}
function forgetCheckpoint(): void {
  try { localStorage.removeItem(checkpointKey); } catch { /* Nothing stored. */ }
}
/** The document as last saved: selection-only changes are saved quietly, without the "Saved" pill. */
let savedDocument: string | null = null;
function saveNow(): void {
  saveTimer = undefined;
  const editor = showcase?.editor;
  if (!editor) return;
  try {
    const document = editor.view().documentJson;
    localStorage.setItem(checkpointKey, editor.checkpointJson());
    if (savedDocument !== null && document !== savedDocument) showSaved("Saved");
    savedDocument = document;
  } catch {
    showSaved("Not saved: browser storage is full or blocked", "warn");
  }
}
function scheduleSave(): void {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(saveNow, 600);
}

function report(error: unknown): void {
  console.error(error);
}

async function sampleInitial(): Promise<LocalInitial> {
  return { kind: "document", documentJson: await sampleDocumentJson() };
}

async function open(initial: LocalInitial): Promise<void> {
  showcase = await openShowcase(host, initial, {
    onChange: scheduleSave,
    onNotice: message => showSaved(message, "warn"),
    onError: report,
  });
  savedDocument = showcase.editor.view().documentJson;
  host.removeAttribute("aria-busy");
  host.classList.add("is-ready");
  resetButton.disabled = false;
  shortcutsButton.disabled = false;
}

async function start(): Promise<void> {
  const checkpoint = readCheckpoint();
  if (checkpoint !== null) {
    try {
      await open({ kind: "typingCheckpoint", checkpointJson: checkpoint });
      return;
    } catch (error) {
      // A checkpoint from an older build of this page: start again from the sample rather than fail.
      report(error);
      forgetCheckpoint();
    }
  }
  await open(await sampleInitial());
}

// ---- Header actions ----
shortcutsButton.addEventListener("click", () => {
  showcase?.help.open();
});

// Restoring discards the visitor's edits, so it asks for a second click instead of a modal dialog.
let armTimer: number | undefined;
function disarm(): void {
  clearTimeout(armTimer);
  delete resetButton.dataset["armed"];
  resetButton.dataset["tooltip"] = "Restore the sample document";
  resetButton.setAttribute("aria-label", "Restore the sample document");
}
resetButton.addEventListener("click", () => {
  if (resetButton.dataset["armed"] === undefined) {
    resetButton.dataset["armed"] = "";
    resetButton.dataset["tooltip"] = "Click again to discard your edits";
    resetButton.setAttribute("aria-label", "Discard your edits and restore the sample document");
    armTimer = window.setTimeout(disarm, 3500);
    return;
  }
  disarm();
  void restore();
});
resetButton.addEventListener("blur", disarm);

async function restore(): Promise<void> {
  clearTimeout(saveTimer);
  resetButton.disabled = true;
  shortcutsButton.disabled = true;
  showcase?.dispose();
  showcase = null;
  forgetCheckpoint();
  try {
    await open(await sampleInitial());
    showSaved("Sample restored");
    (showcase as Showcase | null)?.editor.focus();
  } catch (error) {
    fail(error);
  }
}

addEventListener("pagehide", () => {
  if (saveTimer !== undefined) {
    clearTimeout(saveTimer);
    saveNow();
  }
});

function fail(error: unknown): void {
  report(error);
  host.removeAttribute("aria-busy");
  host.classList.add("is-failed");
  errorBox.hidden = false;
  errorBox.textContent = "The editor could not start in this browser. Details are in the developer console.";
}

start().catch(fail);
