/**
 * One shared tooltip for icon-only buttons: the control's name plus its keyboard shortcut. It is presentation only
 * (`aria-hidden`); every button already has its accessible name, so nothing here is needed by assistive technology.
 */
const apple = /Mac|iPhone|iPad|iPod/.test(navigator.platform) || /Mac OS X/.test(navigator.userAgent);

/** Shortcuts of the stock controls, as the SDK binds them (primary = Command on Apple platforms, Control elsewhere). */
const shortcuts: Readonly<Record<string, string>> = {
  undo: "Mod+Z",
  redo: "Mod+Shift+Z",
  bold: "Mod+B",
  italic: "Mod+I",
  underline: "Mod+U",
  strike: "Mod+Shift+X",
  link: "Mod+K",
  highlight: "Mod+Shift+H",
  "clear-inline": "Mod+\\",
};

function formatShortcut(chord: string): string {
  const parts = chord.split("+");
  if (apple) {
    const glyph: Record<string, string> = { Mod: "⌘", Shift: "⇧", Alt: "⌥", Ctrl: "⌃" };
    return parts.map(part => glyph[part] ?? part).join("");
  }
  return parts.map(part => (part === "Mod" ? "Ctrl" : part)).join("+");
}

/** Elements that get a tooltip: header icon buttons and icon-only editor controls (not labelled popup items). */
const selector = [
  ".sc-header [data-tooltip]",
  ".sc-editor .breditor-toolbar-row>.breditor-inline-control>:is(button,summary)",
  ".sc-editor .breditor-toolbar-row>.breditor-toolbar-group>button",
  ".sc-editor .breditor-toolbar-overflow>button",
  ".sc-editor [data-breditor-context-ui=selection-toolbar]>.breditor-inline-control>:is(button,summary)",
  ".sc-editor [data-breditor-block-toolbar-button]",
].join(",");

function describe(target: HTMLElement): { label: string; shortcut: string | null } | null {
  const explicit = target.dataset["tooltip"];
  if (explicit) return { label: explicit, shortcut: target.dataset["shortcut"] ?? null };
  const control = target.closest<HTMLElement>("[data-rich-control]");
  const id = control?.dataset["richControl"];
  // A summary's own text is the control label; buttons may carry an aria-label (group, overflow, block handle).
  const label = (target.getAttribute("aria-label") ?? target.textContent ?? "").replace(/\s*▾\s*$/, "").trim();
  if (!label) return null;
  return { label: label.replace(/ formatting$/, ""), shortcut: id ? shortcuts[id] ?? null : null };
}

export function installTooltips(tip: HTMLElement): void {
  let current: HTMLElement | null = null;
  let timer: number | undefined;
  const hide = (): void => {
    clearTimeout(timer);
    current = null;
    tip.hidden = true;
    tip.classList.remove("is-visible");
  };
  const place = (target: HTMLElement): void => {
    const rect = target.getBoundingClientRect();
    const width = tip.offsetWidth;
    const height = tip.offsetHeight;
    const left = Math.min(Math.max(8, rect.left + rect.width / 2 - width / 2), innerWidth - width - 8);
    const below = rect.bottom + 8;
    const top = below + height > innerHeight - 8 ? rect.top - height - 8 : below;
    tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  };
  const show = (target: HTMLElement, delay: number): void => {
    if (current === target) return;
    hide();
    // A disclosure that is open already shows its content; a tooltip on top of it would only cover it.
    if (target.getAttribute("aria-expanded") === "true" || (target.tagName === "SUMMARY" && (target.parentElement as HTMLDetailsElement | null)?.open)) return;
    const text = describe(target);
    if (!text) return;
    current = target;
    timer = window.setTimeout(() => {
      if (current !== target || !target.isConnected) return;
      tip.replaceChildren(document.createTextNode(text.label));
      if (text.shortcut) {
        const kbd = document.createElement("kbd");
        kbd.textContent = formatShortcut(text.shortcut);
        tip.append(kbd);
      }
      tip.hidden = false;
      place(target);
      tip.classList.add("is-visible");
    }, delay);
  };
  document.addEventListener("pointerover", event => {
    if ((event as PointerEvent).pointerType === "touch") return;
    const target = (event.target as Element | null)?.closest?.<HTMLElement>(selector);
    if (target) show(target, 450);
    else if (current) hide();
  });
  document.addEventListener("focusin", event => {
    const target = (event.target as Element | null)?.closest?.<HTMLElement>(selector);
    // Keyboard focus shows the tooltip at once; pointer clicks also focus, so only react to visible focus.
    if (target && target.matches(":focus-visible")) show(target, 0);
    else hide();
  });
  document.addEventListener("pointerdown", hide, true);
  document.addEventListener("keydown", event => { if (event.key === "Escape") hide(); });
  addEventListener("scroll", hide, { passive: true, capture: true });
  addEventListener("blur", hide);
}
