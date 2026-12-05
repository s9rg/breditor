import AxeBuilder from "@axe-core/playwright";
import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { expectAutosavedAction } from "./autosave_observation";

const EDITOR_LABEL = "Breditor showcase document";
const SAMPLE_TEXT = "Breditor showcase";
const TARGET_TEXT = "showcase";
const TARGET_START = SAMPLE_TEXT.indexOf(TARGET_TEXT);
const FIRST_WORD = "Breditor";
const SECOND_PARAGRAPH = " showcase";
const APPENDED_TEXT = " demo-ready";
const REFERENCE_LINK_URL = "https://example.test/reference";
const CROSS_PARAGRAPH_LINK_INPUT =
  "HTTPS://Cross.Example.TEST:443/a/../guide?q=alpha&b=two";
const CROSS_PARAGRAPH_LINK_URL =
  "https://cross.example.test/guide?q=alpha&b=two";
const DEFAULT_TEXT_COLOR = "#5b21b6";
const SELECTED_TEXT_COLOR = "#123456";
const SELECTED_TEXT_COLOR_STYLE = "color:#123456";

async function openDemo(page: Page): Promise<{
  readonly editor: Locator;
  readonly status: Locator;
}> {
  await page.goto("/");

  const shell = page.getByRole("region", {
    name: `${EDITOR_LABEL} editor`,
  });
  const editor = page.getByRole("textbox", { name: EDITOR_LABEL });
  const status = shell.locator(".editor-status");

  await expect(shell).toHaveAttribute("aria-busy", "false");
  const startupCodes = await shell.locator("details")
    .filter({ has: page.getByText("Startup details", { exact: true }) })
    .locator("code").allTextContents();
  if (startupCodes.length !== 0) {
    // Only the public redacted codes, never document or retained history data.
    throw new Error(`demo startup failed: ${JSON.stringify(startupCodes)}`);
  }
  await expect(editor).toHaveAttribute("contenteditable", "true");
  await expect(status).toHaveText("All changes saved.");
  return { editor, status };
}

/**
 * Selects UTF-16 text offsets in the rendered editor, then emits the native
 * selectionchange event consumed by the browser adapter. This leaves all
 * mutation work to real toolbar clicks and browser keyboard input.
 */
async function selectEditorText(
  editor: Locator,
  anchorOffset: number,
  focusOffset: number,
): Promise<void> {
  await editor.evaluate(
    (host, offsets) => {
      const ownerDocument = host.ownerDocument;
      const selection = ownerDocument.getSelection();
      if (selection === null)
        throw new Error("browser selection is unavailable");

      const textNodes: Text[] = [];
      const walker = ownerDocument.createTreeWalker(host, NodeFilter.SHOW_TEXT);
      for (
        let node = walker.nextNode();
        node !== null;
        node = walker.nextNode()
      ) {
        textNodes.push(node as Text);
      }

      const locate = (absoluteOffset: number): readonly [Text, number] => {
        if (!Number.isSafeInteger(absoluteOffset) || absoluteOffset < 0) {
          throw new Error("selection offset is invalid");
        }
        let consumed = 0;
        for (const textNode of textNodes) {
          const length = textNode.data.length;
          if (absoluteOffset <= consumed + length) {
            return [textNode, absoluteOffset - consumed] as const;
          }
          consumed += length;
        }
        throw new Error("selection offset exceeds editor text");
      };

      const [anchorNode, anchor] = locate(offsets.anchorOffset);
      const [focusNode, focus] = locate(offsets.focusOffset);
      host.focus();
      selection.setBaseAndExtent(anchorNode, anchor, focusNode, focus);
      ownerDocument.dispatchEvent(new Event("selectionchange"));
    },
    { anchorOffset, focusOffset },
  );
}

/**
 * Selects UTF-16 offsets within one projected paragraph. Paragraph-relative
 * offsets stay unambiguous after structural edits introduce more than one
 * block, while still exercising the public DOM-selection boundary.
 */
async function selectParagraphText(
  editor: Locator,
  paragraphIndex: number,
  anchorOffset: number,
  focusOffset: number,
): Promise<void> {
  await selectParagraphRange(
    editor,
    paragraphIndex,
    anchorOffset,
    paragraphIndex,
    focusOffset,
  );
}

/** Selects a semantic range whose endpoints may belong to different blocks. */
async function selectParagraphRange(
  editor: Locator,
  anchorParagraphIndex: number,
  anchorOffset: number,
  focusParagraphIndex: number,
  focusOffset: number,
): Promise<void> {
  await editor.evaluate(
    (host, offsets) => {
      const ownerDocument = host.ownerDocument;
      const selection = ownerDocument.getSelection();
      if (selection === null)
        throw new Error("browser selection is unavailable");

      const paragraphs = Array.from(host.children).filter(
        (child) => child.localName === "p",
      );
      const locate = (
        paragraphIndex: number,
        paragraphOffset: number,
      ): readonly [Text, number] => {
        if (!Number.isSafeInteger(paragraphOffset) || paragraphOffset < 0) {
          throw new Error("selection offset is invalid");
        }
        const paragraph = paragraphs.at(paragraphIndex);
        if (paragraph === undefined)
          throw new Error("paragraph is unavailable");

        const textNodes: Text[] = [];
        const walker = ownerDocument.createTreeWalker(
          paragraph,
          NodeFilter.SHOW_TEXT,
        );
        for (
          let node = walker.nextNode();
          node !== null;
          node = walker.nextNode()
        ) {
          textNodes.push(node as Text);
        }

        let consumed = 0;
        for (const textNode of textNodes) {
          const length = textNode.data.length;
          if (paragraphOffset <= consumed + length) {
            return [textNode, paragraphOffset - consumed] as const;
          }
          consumed += length;
        }
        throw new Error("selection offset exceeds paragraph text");
      };

      const [anchorNode, anchor] = locate(
        offsets.anchorParagraphIndex,
        offsets.anchorOffset,
      );
      const [focusNode, focus] = locate(
        offsets.focusParagraphIndex,
        offsets.focusOffset,
      );
      (host as HTMLElement).focus();
      selection.setBaseAndExtent(anchorNode, anchor, focusNode, focus);
      ownerDocument.dispatchEvent(new Event("selectionchange"));
    },
    {
      anchorParagraphIndex,
      anchorOffset,
      focusParagraphIndex,
      focusOffset,
    },
  );
}

/** Dispatches one native-shaped plain-text paste and its browser followups. */
async function pastePlainText(editor: Locator, text: string): Promise<void> {
  const outcome = await editor.evaluate((host, plainText) => {
    const transfer = new DataTransfer();
    transfer.setData("text/plain", plainText);
    const paste = new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
      composed: true,
      clipboardData: transfer,
    });
    const eventTransfer = paste.clipboardData ?? transfer;
    if (eventTransfer !== transfer) {
      eventTransfer.setData("text/plain", plainText);
    }
    host.dispatchEvent(paste);

    // Browsers emit these after a cancelled paste. The editor consumes them as
    // duplicate native followups, so the test also covers that suppression.
    if (paste.defaultPrevented) {
      host.dispatchEvent(
        new InputEvent("beforeinput", {
          bubbles: true,
          cancelable: true,
          composed: true,
          inputType: "insertFromPaste",
        }),
      );
      host.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          composed: true,
          inputType: "insertFromPaste",
        }),
      );
    }

    const observed = paste.clipboardData ?? eventTransfer;
    return {
      defaultPrevented: paste.defaultPrevented,
      plainText: observed.getData("text/plain"),
    };
  }, text);

  expect(outcome).toEqual({ defaultPrevented: true, plainText: text });
}

interface EditorClipboardPayload {
  readonly defaultPrevented: boolean;
  readonly plainText: string;
  readonly html: string;
}

/** Captures the synchronous semantic copy payload written by the editor. */
async function copyEditorSelection(
  editor: Locator,
): Promise<EditorClipboardPayload> {
  return editor.evaluate((host) => {
    const transfer = new DataTransfer();
    const copy = new ClipboardEvent("copy", {
      bubbles: true,
      cancelable: true,
      composed: true,
      clipboardData: transfer,
    });
    host.dispatchEvent(copy);
    const observed = copy.clipboardData ?? transfer;
    return {
      defaultPrevented: copy.defaultPrevented,
      plainText: observed.getData("text/plain"),
      html: observed.getData("text/html"),
    };
  });
}

/** Dispatches one native-shaped HTML-only paste and its duplicate followups. */
async function pasteHtmlOnly(
  editor: Locator,
  html: string,
): Promise<EditorClipboardPayload> {
  return editor.evaluate((host, sourceHtml) => {
    const transfer = new DataTransfer();
    transfer.setData("text/html", sourceHtml);
    const paste = new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
      composed: true,
      clipboardData: transfer,
    });
    const eventTransfer = paste.clipboardData ?? transfer;
    if (eventTransfer !== transfer) {
      eventTransfer.setData("text/html", sourceHtml);
    }
    host.dispatchEvent(paste);

    if (paste.defaultPrevented) {
      host.dispatchEvent(
        new InputEvent("beforeinput", {
          bubbles: true,
          cancelable: true,
          composed: true,
          inputType: "insertFromPaste",
        }),
      );
      host.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          composed: true,
          inputType: "insertFromPaste",
        }),
      );
    }

    const observed = paste.clipboardData ?? eventTransfer;
    return {
      defaultPrevented: paste.defaultPrevented,
      plainText: observed.getData("text/plain"),
      html: observed.getData("text/html"),
    };
  }, html);
}

/**
 * Checks text and full inline-format coverage without depending on how many
 * equivalent adjacent runs the canonical projection chooses to expose.
 */
async function expectSafelyLinkedParagraphs(
  editor: Locator,
  expectedText: readonly string[],
  expectedLinkUrl = REFERENCE_LINK_URL,
): Promise<void> {
  await expect
    .poll(() =>
      editor.locator(":scope > p").evaluateAll(
        (paragraphs, referenceLinkUrl) =>
          paragraphs.map((paragraph) => {
            const links = Array.from(
              paragraph.querySelectorAll("a.breditor-link"),
            );
            const highlights = Array.from(
              paragraph.querySelectorAll("mark.breditor-reference-highlight"),
            );
            const textNodes: Text[] = [];
            const walker = paragraph.ownerDocument.createTreeWalker(
              paragraph,
              NodeFilter.SHOW_TEXT,
            );
            for (
              let node = walker.nextNode();
              node !== null;
              node = walker.nextNode()
            ) {
              if ((node.textContent ?? "").length > 0)
                textNodes.push(node as Text);
            }
            return {
              text: paragraph.textContent ?? "",
              fullyLinked:
                links.length > 0 &&
                textNodes.every((node) =>
                  links.some((link) => link.contains(node)),
                ),
              safeLinkAttributes: links.every(
                (link) =>
                  link.getAttribute("href") === referenceLinkUrl &&
                  link.getAttribute("rel") === "noopener noreferrer" &&
                  link.getAttribute("target") === "_blank",
              ),
              highlightPreserved:
                highlights.length > 0 &&
                textNodes.every((node) =>
                  highlights.some((highlight) => highlight.contains(node)),
                ),
            };
          }),
        expectedLinkUrl,
      ),
    )
    .toEqual(
      expectedText.map((text) => ({
        text,
        fullyLinked: true,
        safeLinkAttributes: true,
        highlightPreserved: true,
      })),
    );
}

/** Checks that Highlight still covers every character after Link is removed. */
async function expectHighlightedUnlinkedParagraphs(
  editor: Locator,
  expectedText: readonly string[],
): Promise<void> {
  await expect
    .poll(() =>
      editor.locator(":scope > p").evaluateAll((paragraphs) =>
        paragraphs.map((paragraph) => {
          const highlights = Array.from(
            paragraph.querySelectorAll("mark.breditor-reference-highlight"),
          );
          const textNodes: Text[] = [];
          const walker = paragraph.ownerDocument.createTreeWalker(
            paragraph,
            NodeFilter.SHOW_TEXT,
          );
          for (
            let node = walker.nextNode();
            node !== null;
            node = walker.nextNode()
          ) {
            if ((node.textContent ?? "").length > 0)
              textNodes.push(node as Text);
          }
          return {
            text: paragraph.textContent ?? "",
            linkCount: paragraph.querySelectorAll("a.breditor-link").length,
            highlightPreserved:
              highlights.length > 0 &&
              textNodes.every((node) =>
                highlights.some((highlight) => highlight.contains(node)),
              ),
          };
        }),
      ),
    )
    .toEqual(
      expectedText.map((text) => ({
        text,
        linkCount: 0,
        highlightPreserved: true,
      })),
    );
}

/** Checks exact Link segments while requiring Highlight to cover all text. */
async function expectHighlightedLinkLayout(
  editor: Locator,
  expected: readonly {
    readonly text: string;
    readonly links: readonly {
      readonly text: string;
      readonly href: string;
    }[];
  }[],
): Promise<void> {
  await expect
    .poll(() =>
      editor.locator(":scope > p").evaluateAll((paragraphs) =>
        paragraphs.map((paragraph) => {
          const highlights = Array.from(
            paragraph.querySelectorAll("mark.breditor-reference-highlight"),
          );
          const textNodes: Text[] = [];
          const walker = paragraph.ownerDocument.createTreeWalker(
            paragraph,
            NodeFilter.SHOW_TEXT,
          );
          for (
            let node = walker.nextNode();
            node !== null;
            node = walker.nextNode()
          ) {
            if ((node.textContent ?? "").length > 0)
              textNodes.push(node as Text);
          }
          return {
            text: paragraph.textContent ?? "",
            links: Array.from(
              paragraph.querySelectorAll("a.breditor-link"),
            ).map((link) => ({
              text: link.textContent ?? "",
              href: link.getAttribute("href") ?? "",
              rel: link.getAttribute("rel"),
              target: link.getAttribute("target"),
            })),
            highlightPreserved:
              highlights.length > 0 &&
              textNodes.every((node) =>
                highlights.some((highlight) => highlight.contains(node)),
              ),
          };
        }),
      ),
    )
    .toEqual(
      expected.map(({ text, links }) => ({
        text,
        links: links.map((link) => ({
          ...link,
          rel: "noopener noreferrer",
          target: "_blank",
        })),
        highlightPreserved: true,
      })),
    );
}

/**
 * Proves the canonical renderer emits one deterministic wrapper path for each
 * uniformly formatted paragraph. Attribute order and browser serialization
 * are intentionally ignored; element order, classes, safe Link attributes,
 * text, and the single-branch topology are exact.
 */
async function expectUniformShowcaseTree(
  editor: Locator,
  expectedText: readonly string[],
  expectedChain: readonly string[],
  expectedTextColorStyle: string | null = null,
  expectedTextSizeToken: string | null = null,
): Promise<void> {
  await expect
    .poll(() =>
      editor.locator(":scope > p").evaluateAll((paragraphs) =>
        paragraphs.map((paragraph) => {
          const chain: string[] = [];
          let singleBranch = true;
          let current: Element = paragraph;
          while (current.firstElementChild !== null) {
            if (
              current.children.length !== 1 ||
              current.childNodes.length !== 1
            ) {
              singleBranch = false;
            }
            current = current.firstElementChild;
            const classes = Array.from(current.classList).sort();
            chain.push(
              `${current.localName}${classes.map((name) => `.${name}`).join("")}`,
            );
          }
          if (
            current.childNodes.length !== 1 ||
            current.firstChild?.nodeType !== Node.TEXT_NODE
          ) {
            singleBranch = false;
          }
          const link = paragraph.querySelector(":scope > a.breditor-link");
          const textColor = paragraph.querySelector(
            "span.breditor-text-color",
          );
          const textSize = paragraph.querySelector("span.breditor-text-size");
          return {
            text: paragraph.textContent ?? "",
            chain,
            singleBranch,
            textColorStyle: textColor?.getAttribute("style") ?? null,
            textSizeToken:
              textSize?.getAttribute("data-breditor-integer-token") ?? null,
            link: {
              href: link?.getAttribute("href") ?? null,
              rel: link?.getAttribute("rel") ?? null,
              target: link?.getAttribute("target") ?? null,
            },
          };
        }),
      ),
    )
    .toEqual(
      expectedText.map((text) => ({
        text,
        chain: [...expectedChain],
        singleBranch: true,
        textColorStyle: expectedTextColorStyle,
        textSizeToken: expectedTextSizeToken,
        link: expectedChain.includes("a.breditor-link")
          ? {
              href: REFERENCE_LINK_URL,
              rel: "noopener noreferrer",
              target: "_blank",
            }
          : { href: null, rel: null, target: null },
      })),
    );
}

test("a conflicted tab exports its typed redo history without overwriting the winning save", async ({ page, context }) => {
  const winner = await openDemo(page);
  const losingPage = await context.newPage();
  try {
    const loser = await openDemo(losingPage);
    await selectEditorText(winner.editor, TARGET_START, SAMPLE_TEXT.length);
    await page.getByRole("button", { name: "Bold", exact: true }).click();
    await expect(winner.status).toHaveText("All changes saved.");
    await selectEditorText(loser.editor, TARGET_START, SAMPLE_TEXT.length);
    await losingPage.getByRole("button", { name: "Text color", exact: true }).click();
    await losingPage.locator('input[type="color"][name="example/rgb24"]').fill(SELECTED_TEXT_COLOR);
    await losingPage.getByRole("button", { name: "Apply color", exact: true }).click();
    await expect(loser.status).toHaveText("Autosave paused; changes are not saved.");
    await losingPage.getByText("Autosave details", { exact: true }).click();
    await expect(losingPage.getByText("session_checkpoint.conflict", { exact: true })).toBeVisible();
    await losingPage.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(loser.editor.locator("span.breditor-text-color")).toHaveCount(0);
    const downloadEvent = losingPage.waitForEvent("download");
    await losingPage.getByRole("button", { name: "Download session backup", exact: true }).click();
    const download = await downloadEvent;
    expect(download.suggestedFilename()).toBe("breditor-session-backup.json");
    const path = await download.path();
    if (path === null) throw new Error("backup download has no local file");
    const json = await readFile(path, "utf8");
    const backup = JSON.parse(json);
    expect(backup.format).toBe("breditor/session-checkpoint");
    expect(backup.formatVersion).toBe(3);
    expect(backup.cursor).toBeLessThan(backup.entries.length);
    expect(json).toContain('"example/rgb24"');
    expect(json).toContain(String(0x123456));
    await page.getByLabel("Open session backup").setInputFiles({
      name: "backup.json", mimeType: "application/json", buffer: Buffer.from(json),
    });
    const recovered = page.getByRole("region", { name: "Recovered Breditor session editor" });
    await expect(recovered.locator(".editor-status")).toHaveText("Autosave is off.");
    await expect(recovered.locator("span.breditor-text-color")).toHaveCount(0);
    await recovered.getByRole("button", { name: "Redo", exact: true }).click();
    await expect(recovered.locator("span.breditor-text-color")).toHaveAttribute("style", SELECTED_TEXT_COLOR_STYLE);
    await expect(winner.editor.locator("strong")).toHaveText(TARGET_TEXT);
    await expect(winner.editor.locator("span.breditor-text-color")).toHaveCount(0);
    await recovered.getByRole("button", { name: "Undo", exact: true }).click();
    const recoveredDownloadEvent = page.waitForEvent("download");
    await recovered.getByRole("button", { name: "Download session backup", exact: true }).click();
    const recoveredPath = await (await recoveredDownloadEvent).path();
    if (recoveredPath === null) throw new Error("recovered backup has no local file");
    const recoveredBackup = JSON.parse(await readFile(recoveredPath, "utf8"));
    expect(recoveredBackup.entries).toEqual(backup.entries);
    expect(recoveredBackup.cursor).toBe(backup.cursor);
    page.once("dialog", (dialog) => dialog.dismiss());
    await page.getByRole("button", { name: "Close recovered session" }).click();
    await expect(recovered).toBeVisible();
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "Close recovered session" }).click();
    await expect(recovered).toHaveCount(0);

    // A structurally valid JSON file with an impossible replay frontier fails
    // in Rust; neither the live winner nor its stored slot is replaced.
    await page.getByLabel("Open session backup").setInputFiles({
      name: "corrupt.json", mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ ...backup, cursor: backup.entries.length + 1 })),
    });
    await expect(recovered.getByRole("button", { name: "Retry editor" })).toBeVisible();
    await expect(recovered.getByRole("textbox")).toHaveCount(0);
    await expect(winner.editor.locator("strong")).toHaveText(TARGET_TEXT);
    await expect(loser.status).toHaveText("Autosave paused; changes are not saved.");
    await losingPage.getByRole("button", { name: "Redo", exact: true }).click();
    await expect(loser.editor.locator("span.breditor-text-color")).toHaveAttribute("style", SELECTED_TEXT_COLOR_STYLE);
    await losingPage.getByRole("button", { name: "Retry saving", exact: true }).click();
    await expect(loser.status).toHaveText("Autosave remains paused; the retry did not complete.");
    await page.reload();
    const restored = await openDemo(page);
    await expect(restored.editor.locator("strong")).toHaveText(TARGET_TEXT);
    await expect(restored.editor.locator("span.breditor-text-color")).toHaveCount(0);
  } finally { await losingPage.close(); }
});

test("a runtime fault exposes a Rust-owned backup with intact typed undo and redo history", async ({ page, context }) => {
  const { editor, status } = await openDemo(page);
  await selectEditorText(editor, 0, SAMPLE_TEXT.length);
  await page.getByRole("button", { name: "Link", exact: true }).click();
  await page.getByRole("textbox", { name: "Link URL", exact: true }).fill("https://recovery.example/committed");
  await expectAutosavedAction(status, async () => {
    await page.getByRole("button", { name: "Apply Link", exact: true }).click();
    await expect(editor.locator("a.breditor-link")).toHaveAttribute("href", "https://recovery.example/committed");
  });
  await expectAutosavedAction(status, async () => {
    await page.getByRole("button", { name: "Bold", exact: true }).click();
    await expect(editor.locator("strong")).toHaveText(SAMPLE_TEXT);
  });
  await expectAutosavedAction(status, async () => {
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(editor.locator("strong")).toHaveCount(0);
  });

  // Deliberately fail canonical-DOM admission during one synchronous toolbar
  // dispatch. This tests containment, not the unknown cause of the natural
  // WebKit failure. The rejected Undo must never be replayed automatically.
  await page.getByRole("button", { name: "Undo", exact: true }).evaluate((button) => {
    const host = button.closest(".editor-shell")?.querySelector("[data-breditor-editor-root]");
    if (host === null || host === undefined) throw new Error("editor host missing");
    host.append(host.ownerDocument.createTextNode("DOM-only uncommitted text"));
    (button as HTMLButtonElement).click();
  });
  await expect(status).toHaveText("Editor state: faulted (toolbarDispatchFailed).");
  await expect(editor).toHaveAttribute("contenteditable", "false");
  await expect(editor).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByRole("button", { name: "Retry editor", exact: true })).toHaveCount(0);
  const downloadEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download session backup", exact: true }).click();
  const path = await (await downloadEvent).path();
  if (path === null) throw new Error("fault backup download missing");
  const json = await readFile(path, "utf8");
  expect(json).not.toContain("DOM-only uncommitted text");
  const backup = JSON.parse(json);
  expect(backup.cursor).toBeLessThan(backup.entries.length);
  await page.getByLabel("Open session backup").setInputFiles({
    name: "fault-backup.json", mimeType: "application/json", buffer: Buffer.from(json),
  });
  const recovered = page.getByRole("region", { name: "Recovered Breditor session editor" });
  await expect(recovered.locator(".editor-status")).toHaveText("Autosave is off.");
  await expect(recovered.getByRole("textbox")).toHaveText(SAMPLE_TEXT);
  await expect(recovered.locator("a.breditor-link")).toHaveAttribute("href", "https://recovery.example/committed");
  const roundTripEvent = page.waitForEvent("download");
  await recovered.getByRole("button", { name: "Download session backup", exact: true }).click();
  const roundTripPath = await (await roundTripEvent).path();
  if (roundTripPath === null) throw new Error("recovered checkpoint download missing");
  expect(await readFile(roundTripPath, "utf8")).toBe(json);
  await recovered.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(recovered.locator("strong")).toHaveText(SAMPLE_TEXT);
  await recovered.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(recovered.locator("strong")).toHaveCount(0);
  await recovered.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(recovered.locator("a.breditor-link")).toHaveAttribute("href", REFERENCE_LINK_URL);
  await recovered.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(recovered.locator("a.breditor-link")).toHaveAttribute("href", "https://recovery.example/committed");
  await recovered.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(recovered.locator("strong")).toHaveText(SAMPLE_TEXT);
  await expect(status).toHaveText("Editor state: faulted (toolbarDispatchFailed).");
  await expect(editor).toHaveAttribute("contenteditable", "false");

  // Recovery is independent: its edits never overwrite the original saved slot.
  const freshPage = await context.newPage();
  try {
    const fresh = await openDemo(freshPage);
    await expect(fresh.editor.locator("a.breditor-link")).toHaveAttribute("href", "https://recovery.example/committed");
    await expect(fresh.editor.locator("strong")).toHaveCount(0);
  } finally { await freshPage.close(); }
});

test("backup file decoding rejects invalid UTF-8 without disturbing the live editor", async ({ page }) => {
  const { editor, status } = await openDemo(page);
  await page.getByLabel("Open session backup").setInputFiles({
    name: "invalid.json", mimeType: "application/json", buffer: Buffer.from([0xff]),
  });
  await expect(page.getByText("Could not read this backup.", { exact: false })).toBeVisible();
  await expect(page.getByRole("region", { name: "Recovered Breditor session editor" })).toHaveCount(0);
  await expect(editor).toHaveText(SAMPLE_TEXT);
  await expect(status).toHaveText("All changes saved.");
  await expect(page.getByLabel("Open session backup")).toBeEnabled();
});

test("the React demo edits, formats, replays, persists, and remains accessible", async ({
  page,
  browserName,
}) => {
  const { editor, status } = await openDemo(page);
  const toolbar = page.getByRole("toolbar", { name: "Editor controls" });
  const bold = page.getByRole("button", { name: "Bold" });
  const highlight = page.getByRole("button", { name: "Highlight" });
  const link = page.getByRole("button", { name: "Link" });
  const undo = page.getByRole("button", { name: "Undo" });
  const redo = page.getByRole("button", { name: "Redo" });
  const linkUrl = page.getByRole("textbox", { name: "Link URL" });
  const newWindow = page.getByRole("checkbox", { name: "Open in new window" });
  const applyLink = page.getByRole("button", { name: "Apply Link" });
  const removeLink = page.getByRole("button", { name: "Remove Link" });

  await expect(editor).toHaveText(SAMPLE_TEXT);
  await expect(editor.locator("mark.breditor-reference-highlight")).toHaveText(
    SAMPLE_TEXT,
  );
  await expect(editor.locator("a.breditor-link")).toHaveAttribute(
    "href",
    "https://example.test/reference",
  );
  await expect(editor.locator("a.breditor-link")).toHaveAttribute(
    "rel",
    "noopener noreferrer",
  );
  await expect(editor.locator("a.breditor-link")).toHaveAttribute(
    "target",
    "_blank",
  );

  // The runtime-owned form intentionally takes DOM focus. The typed intent still
  // acts on the Rust-owned semantic range selected immediately beforehand.
  await selectEditorText(editor, 0, SAMPLE_TEXT.length);
  await expect(highlight).toHaveAttribute("aria-pressed", "true");
  await link.click();
  await expect(linkUrl).toBeEnabled();
  await expect(linkUrl).toHaveValue(REFERENCE_LINK_URL);
  await expect(newWindow).toBeChecked();
  await expect(applyLink).toBeEnabled();
  await linkUrl.fill("HTTPS://Example.COM:443/a/../docs?q=one&b=two");
  await expect(applyLink).toBeEnabled();
  await newWindow.uncheck();
  await applyLink.click();
  await expect(editor.locator("a.breditor-link")).toHaveAttribute(
    "href",
    "https://example.com/docs?q=one&b=two",
  );
  await expect(editor.locator("a.breditor-link")).not.toHaveAttribute("target");
  await expect(page.getByText("Link applied.", { exact: true })).toBeVisible();
  await expect(linkUrl).toHaveValue(
    "HTTPS://Example.COM:443/a/../docs?q=one&b=two",
  );
  await expect(newWindow).not.toBeChecked();

  await undo.click();
  await expect(editor.locator("a.breditor-link")).toHaveAttribute(
    "href",
    "https://example.test/reference",
  );
  await expect(linkUrl).toHaveValue(REFERENCE_LINK_URL);
  await expect(newWindow).toBeChecked();
  await redo.click();
  await expect(editor.locator("a.breditor-link")).toHaveAttribute(
    "href",
    "https://example.com/docs?q=one&b=two",
  );
  await expect(linkUrl).toHaveValue(
    "HTTPS://Example.COM:443/a/../docs?q=one&b=two",
  );
  await expect(newWindow).not.toBeChecked();
  await expect(removeLink).toBeEnabled();
  await removeLink.click();
  await expect(editor.locator("a.breditor-link")).toHaveCount(0);
  await expect(linkUrl).toHaveValue("");
  await expect(newWindow).not.toBeChecked();
  await expect(applyLink).toBeDisabled();
  await undo.click();
  await expect(editor.locator("a.breditor-link")).toHaveAttribute(
    "href",
    "https://example.com/docs?q=one&b=two",
  );
  await expect(linkUrl).toHaveValue(
    "HTTPS://Example.COM:443/a/../docs?q=one&b=two",
  );
  await expect(newWindow).not.toBeChecked();

  await selectEditorText(editor, TARGET_START, SAMPLE_TEXT.length);
  await expect(bold).toHaveAttribute("aria-pressed", "false");
  await bold.click();
  await expect(editor.locator("strong")).toHaveText(TARGET_TEXT);
  await expect(bold).toHaveAttribute("aria-pressed", "true");

  await undo.click();
  await expect(editor.locator("strong")).toHaveCount(0);
  await expect(editor.locator("mark.breditor-reference-highlight")).toHaveText(
    SAMPLE_TEXT,
  );

  await redo.click();
  await expect(editor.locator("strong")).toHaveText(TARGET_TEXT);

  await selectEditorText(editor, SAMPLE_TEXT.length, SAMPLE_TEXT.length);
  await expectAutosavedAction(status, async () => {
    await page.keyboard.type(APPENDED_TEXT, { delay: 25 });
    await expect(editor).toHaveText(SAMPLE_TEXT + APPENDED_TEXT);
  });

  await page.reload();
  const restored = await openDemo(page);
  await expect(restored.editor).toHaveText(SAMPLE_TEXT + APPENDED_TEXT);
  await expect(restored.editor.locator("strong")).toHaveText(
    TARGET_TEXT + APPENDED_TEXT,
  );
  await expect(
    restored.editor.locator("mark.breditor-reference-highlight"),
  ).toHaveText([`${FIRST_WORD} `, TARGET_TEXT + APPENDED_TEXT]);
  const restoredLinks = restored.editor.locator("a.breditor-link");
  await expect(restoredLinks).toHaveCount(2);
  expect(
    await restoredLinks.evaluateAll((links) =>
      links.map((link) => link.getAttribute("href")),
    ),
  ).toEqual([
    "https://example.com/docs?q=one&b=two",
    "https://example.com/docs?q=one&b=two",
  ]);
  await expect(page.getByRole("button", { name: "Highlight" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  const audit = new AxeBuilder({ page });
  if (browserName === "firefox") {
    // Axe's frame aggregation can lose the related node while serializing this fixture.
    // A single-frame document can be scanned directly with the same rule set.
    expect(page.frames()).toHaveLength(1);
    audit.setLegacyMode();
  }
  const accessibility = await audit.analyze();
  expect(accessibility.violations).toEqual([]);

  await page.setViewportSize({ width: 320, height: 800 });
  await expect(toolbar).toBeVisible();
  const containment = await toolbar.evaluate((element) => {
    const toolbarBounds = element.getBoundingClientRect();
    const buttons = Array.from(element.querySelectorAll("button"));
    return {
      toolbarClientWidth: element.clientWidth,
      toolbarScrollWidth: element.scrollWidth,
      documentClientWidth: document.documentElement.clientWidth,
      documentScrollWidth: document.documentElement.scrollWidth,
      buttonRows: new Set(
        buttons.map((button) => Math.round(button.getBoundingClientRect().top)),
      ).size,
      buttonsInside: buttons.every((button) => {
        const bounds = button.getBoundingClientRect();
        return (
          bounds.left >= toolbarBounds.left - 1 &&
          bounds.right <= toolbarBounds.right + 1
        );
      }),
    };
  });
  expect(containment.toolbarScrollWidth).toBeLessThanOrEqual(
    containment.toolbarClientWidth,
  );
  expect(containment.documentScrollWidth).toBeLessThanOrEqual(
    containment.documentClientWidth,
  );
  expect(containment.buttonsInside).toBe(true);
  expect(containment.buttonRows).toBeGreaterThan(1);
  const backupPicker = await page.getByLabel("Open session backup").evaluate((input) => {
    const bounds = input.getBoundingClientRect();
    const label = input.closest("label")!.getBoundingClientRect();
    return { left: bounds.left, right: bounds.right, availableLeft: label.left, availableRight: label.right };
  });
  expect(backupPicker.left).toBeGreaterThanOrEqual(backupPicker.availableLeft);
  expect(backupPicker.right).toBeLessThanOrEqual(backupPicker.availableRight);
});

test("the React Showcase advertises and routes profile-declared shortcuts", async ({
  page,
}) => {
  const { editor } = await openDemo(page);
  const italic = page.getByRole("button", { name: "Italic" });
  const undo = page.getByRole("button", { name: "Undo" });
  const redo = page.getByRole("button", { name: "Redo" });
  const advertised = await italic.getAttribute("aria-keyshortcuts");
  const primary = advertised?.startsWith("Meta+") === true ? "Meta" : "Control";

  await expect(
    page.getByRole("complementary", { name: "Demo tips" }),
  ).toContainText(
    "Browser- or OS-reserved combinations may stay with browser chrome.",
  );
  await expect(italic).toHaveAttribute(
    "aria-keyshortcuts",
    `${primary}+I`,
  );
  await expect(undo).toHaveAttribute("aria-keyshortcuts", `${primary}+Z`);
  await expect(redo).toHaveAttribute(
    "aria-keyshortcuts",
    `${primary}+Y ${primary}+Shift+Z`,
  );

  await selectEditorText(editor, 0, SAMPLE_TEXT.length);
  await page.keyboard.press(`${primary}+i`);
  await expect(italic).toHaveAttribute("aria-pressed", "true");
  await expect(editor.locator("em")).toHaveText(SAMPLE_TEXT);

  await page.keyboard.press(`${primary}+z`);
  await expect(italic).toHaveAttribute("aria-pressed", "false");
  await expect(editor.locator("em")).toHaveCount(0);

  await page.keyboard.press(`${primary}+Shift+z`);
  await expect(italic).toHaveAttribute("aria-pressed", "true");
  await expect(editor.locator("em")).toHaveText(SAMPLE_TEXT);
});

test("the eleven-control Text Size Showcase composes and clears deterministic formats across paragraphs and persistence", async ({
  page,
}) => {
  const { editor, status } = await openDemo(page);
  const toolbar = page.getByRole("toolbar", { name: "Editor controls" });
  const topLevelControls = toolbar.locator(":scope > button");
  const bold = page.getByRole("button", { name: "Bold" });
  const italic = page.getByRole("button", { name: "Italic" });
  const strikethrough = page.getByRole("button", { name: "Strikethrough" });
  const code = page.getByRole("button", { name: "Code" });
  const textSize = page.getByRole("button", {
    name: "Text size",
    exact: true,
  });
  const sizeSelect = page.locator(
    'select[name="example/text-size-step"]',
  );
  const applySize = page.getByRole("button", { name: "Apply size" });
  const textColor = page.getByRole("button", {
    name: "Text color",
    exact: true,
  });
  const colorInput = page.locator(
    'input[type="color"][name="example/rgb24"]',
  );
  const applyColor = page.getByRole("button", { name: "Apply color" });
  const clearFormatting = page.getByRole("button", { name: "Clear formatting" });
  const undo = page.getByRole("button", { name: "Undo" });
  const redo = page.getByRole("button", { name: "Redo" });
  const completeChain = [
    "a.breditor-link",
    "strong",
    "em",
    "mark.breditor-reference-highlight",
    "s",
    "code",
    "span.breditor-text-size",
    "span.breditor-text-color",
  ] as const;
  const copiedHtml = [
    '<p><a class="breditor-link" href="https://example.test/reference" rel="noopener noreferrer" target="_blank"><strong><em><mark class="breditor-reference-highlight"><s><code><span class="breditor-text-size" data-breditor-integer-token="huge"><span class="breditor-text-color" style="color:#123456">Breditor</span></span></code></s></mark></em></strong></a></p>',
    '<p><a class="breditor-link" href="https://example.test/reference" rel="noopener noreferrer" target="_blank"><strong><em><mark class="breditor-reference-highlight"><s><code><span class="breditor-text-size" data-breditor-integer-token="huge"><span class="breditor-text-color" style="color:#123456"> showcase</span></span></code></s></mark></em></strong></a></p>',
  ].join("");

  await expect(topLevelControls).toHaveText([
    "Bold",
    "Italic",
    "Strikethrough",
    "Code",
    "Highlight",
    "Text size",
    "Text color",
    "Link",
    "Clear formatting",
    "Undo",
    "Redo",
  ]);
  await expect(topLevelControls).toHaveCount(11);
  for (const control of [bold, italic, strikethrough, code]) {
    await expect(control).toBeVisible();
    await expect(control).toHaveAttribute("aria-pressed", "false");
  }

  // Split the initially highlighted safe Link, then apply every Showcase
  // format through one real backward DOM selection spanning peer blocks.
  await selectEditorText(editor, FIRST_WORD.length, FIRST_WORD.length);
  await page.keyboard.press("Enter");
  await expectUniformShowcaseTree(
    editor,
    [FIRST_WORD, SECOND_PARAGRAPH],
    ["a.breditor-link", "mark.breditor-reference-highlight"],
  );
  await selectParagraphRange(
    editor,
    1,
    SECOND_PARAGRAPH.length,
    0,
    0,
  );

  await bold.click();
  await italic.click();
  await strikethrough.click();
  await code.click();
  await textSize.click();
  await expect(sizeSelect).toHaveValue("1");
  await sizeSelect.selectOption("2");
  await applySize.click();
  await textColor.click();
  await expect(colorInput).toHaveValue(DEFAULT_TEXT_COLOR);
  await colorInput.fill(SELECTED_TEXT_COLOR);
  await applyColor.click();
  await expectUniformShowcaseTree(
    editor,
    [FIRST_WORD, SECOND_PARAGRAPH],
    completeChain,
    SELECTED_TEXT_COLOR_STYLE,
    "huge",
  );
  for (const control of [bold, italic, strikethrough, code]) {
    await expect(control).toHaveAttribute("aria-pressed", "true");
  }
  await expect(textColor).toHaveAttribute(
    "data-breditor-activation",
    "active",
  );
  await expect(colorInput).toHaveValue(SELECTED_TEXT_COLOR);
  await textSize.click();
  await expect(textSize).toHaveAttribute(
    "data-breditor-activation",
    "active",
  );
  await expect(sizeSelect).toHaveValue("2");

  // Each undo removes exactly the latest semantic format and each redo restores
  // it in the same canonical position without disturbing Highlight or Link.
  await undo.click();
  await expectUniformShowcaseTree(
    editor,
    [FIRST_WORD, SECOND_PARAGRAPH],
    [
      "a.breditor-link",
      "strong",
      "em",
      "mark.breditor-reference-highlight",
      "s",
      "code",
      "span.breditor-text-size",
    ],
    null,
    "huge",
  );
  await expect(textColor).toHaveAttribute(
    "data-breditor-activation",
    "inactive",
  );
  await expect(colorInput).toHaveValue(DEFAULT_TEXT_COLOR);
  await undo.click();
  await expectUniformShowcaseTree(
    editor,
    [FIRST_WORD, SECOND_PARAGRAPH],
    [
      "a.breditor-link",
      "strong",
      "em",
      "mark.breditor-reference-highlight",
      "s",
      "code",
    ],
  );
  await expect(textSize).toHaveAttribute(
    "data-breditor-activation",
    "inactive",
  );
  await expect(sizeSelect).toHaveValue("1");
  await undo.click();
  await expectUniformShowcaseTree(
    editor,
    [FIRST_WORD, SECOND_PARAGRAPH],
    [
      "a.breditor-link",
      "strong",
      "em",
      "mark.breditor-reference-highlight",
      "s",
    ],
  );
  await expect(code).toHaveAttribute("aria-pressed", "false");
  await undo.click();
  await expectUniformShowcaseTree(
    editor,
    [FIRST_WORD, SECOND_PARAGRAPH],
    [
      "a.breditor-link",
      "strong",
      "em",
      "mark.breditor-reference-highlight",
    ],
  );
  await expect(strikethrough).toHaveAttribute("aria-pressed", "false");
  await undo.click();
  await expectUniformShowcaseTree(
    editor,
    [FIRST_WORD, SECOND_PARAGRAPH],
    ["a.breditor-link", "strong", "mark.breditor-reference-highlight"],
  );
  await expect(italic).toHaveAttribute("aria-pressed", "false");
  await undo.click();
  await expectUniformShowcaseTree(
    editor,
    [FIRST_WORD, SECOND_PARAGRAPH],
    ["a.breditor-link", "mark.breditor-reference-highlight"],
  );
  await expect(bold).toHaveAttribute("aria-pressed", "false");

  await redo.click();
  await expect(bold).toHaveAttribute("aria-pressed", "true");
  await redo.click();
  await expect(italic).toHaveAttribute("aria-pressed", "true");
  await redo.click();
  await expect(strikethrough).toHaveAttribute("aria-pressed", "true");
  await redo.click();
  await expectUniformShowcaseTree(
    editor,
    [FIRST_WORD, SECOND_PARAGRAPH],
    [
      "a.breditor-link",
      "strong",
      "em",
      "mark.breditor-reference-highlight",
      "s",
      "code",
    ],
  );
  await expect(code).toHaveAttribute("aria-pressed", "true");
  await redo.click();
  await expectUniformShowcaseTree(
    editor,
    [FIRST_WORD, SECOND_PARAGRAPH],
    [
      "a.breditor-link",
      "strong",
      "em",
      "mark.breditor-reference-highlight",
      "s",
      "code",
      "span.breditor-text-size",
    ],
    null,
    "huge",
  );
  await expect(textSize).toHaveAttribute(
    "data-breditor-activation",
    "active",
  );
  await expect(sizeSelect).toHaveValue("2");
  await redo.click();
  await expectUniformShowcaseTree(
    editor,
    [FIRST_WORD, SECOND_PARAGRAPH],
    completeChain,
    SELECTED_TEXT_COLOR_STYLE,
    "huge",
  );
  await expect(textColor).toHaveAttribute(
    "data-breditor-activation",
    "active",
  );
  await textColor.click();
  await expect(colorInput).toHaveValue(SELECTED_TEXT_COLOR);

  // Re-establish the native selection after form focus, then prove copy emits
  // the exact canonical, safe eight-wrapper HTML rather than serializing DOM.
  await selectParagraphRange(
    editor,
    1,
    SECOND_PARAGRAPH.length,
    0,
    0,
  );
  const copied = await copyEditorSelection(editor);
  expect(copied).toEqual({
    defaultPrevented: true,
    plainText: `${FIRST_WORD}\n${SECOND_PARAGRAPH}`,
    html: copiedHtml,
  });
  const pastedFirstParagraph = `${FIRST_WORD} copied`;
  const pastedHtml = copied.html.replace(
    `>${FIRST_WORD}</span>`,
    `>${pastedFirstParagraph}</span>`,
  );
  expect(pastedHtml).not.toBe(copied.html);

  // Clear includes the property-bearing size and color in one Rust transaction. Pasting
  // an HTML-only copy with altered text back over that cleared range deliberately
  // imports its text and paragraph break, never any source format or CSS. The
  // text change keeps Paste independently undoable instead of being a no-op.
  await clearFormatting.click();
  await expectUniformShowcaseTree(
    editor,
    [FIRST_WORD, SECOND_PARAGRAPH],
    [],
  );
  await expect(clearFormatting).toHaveAttribute("aria-disabled", "true");
  await selectParagraphRange(
    editor,
    1,
    SECOND_PARAGRAPH.length,
    0,
    0,
  );
  const pasted = await pasteHtmlOnly(editor, pastedHtml);
  expect(pasted).toEqual({
    defaultPrevented: true,
    plainText: "",
    html: pastedHtml,
  });
  await expectUniformShowcaseTree(
    editor,
    [pastedFirstParagraph, SECOND_PARAGRAPH],
    [],
  );

  // Undo the plain-text paste, then undo Clear itself. The complete semantic
  // tree, size token, and canonical RGB24 style return in two history steps.
  await undo.click();
  await expectUniformShowcaseTree(
    editor,
    [FIRST_WORD, SECOND_PARAGRAPH],
    [],
  );
  await undo.click();
  await expectUniformShowcaseTree(
    editor,
    [FIRST_WORD, SECOND_PARAGRAPH],
    completeChain,
    SELECTED_TEXT_COLOR_STYLE,
    "huge",
  );
  await expect(clearFormatting).toHaveAttribute("aria-disabled", "false");

  await expect(status).toHaveText("All changes saved.", { timeout: 10_000 });

  await page.reload();
  const restored = await openDemo(page);
  await expectUniformShowcaseTree(
    restored.editor,
    [FIRST_WORD, SECOND_PARAGRAPH],
    completeChain,
    SELECTED_TEXT_COLOR_STYLE,
    "huge",
  );
  await expect(page.getByRole("button", { name: "Italic" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByRole("button", { name: "Link" }).click();
  await expect(page.getByRole("textbox", { name: "Link URL" })).toHaveValue(
    REFERENCE_LINK_URL,
  );
  await expect(
    page.getByRole("checkbox", { name: "Open in new window" }),
  ).toBeChecked();
  await page.getByRole("button", { name: "Text size", exact: true }).click();
  await expect(
    page.locator('select[name="example/text-size-step"]'),
  ).toHaveValue("2");
});

test("Text size maps a native preset select through Rust-owned history and persistence", async ({
  page,
}) => {
  const { editor, status } = await openDemo(page);
  const textSize = page.getByRole("button", {
    name: "Text size",
    exact: true,
  });
  const sizeSelect = page.locator(
    'select[name="example/text-size-step"]',
  );
  const applySize = page.getByRole("button", { name: "Apply size" });
  const resetSize = page.getByRole("button", { name: "Reset size" });
  const undo = page.getByRole("button", { name: "Undo" });
  const redo = page.getByRole("button", { name: "Redo" });
  const sizedText = editor.locator("span.breditor-text-size");

  await expect(sizedText).toHaveCount(0);
  await selectEditorText(editor, TARGET_START, SAMPLE_TEXT.length);
  await expect(textSize).toHaveAttribute(
    "data-breditor-activation",
    "inactive",
  );

  await textSize.click();
  await expect(textSize).toHaveAttribute("aria-expanded", "true");
  await expect(sizeSelect).toBeVisible();
  await expect(sizeSelect).toHaveRole("combobox");
  await expect(sizeSelect).toHaveValue("1");
  expect(
    await sizeSelect.locator("option").evaluateAll((options) =>
      options.map((option) => ({
        value: (option as HTMLOptionElement).value,
        label: option.textContent,
      })),
    ),
  ).toEqual([
    { value: "0", label: "Small" },
    { value: "1", label: "Large" },
    { value: "2", label: "Huge" },
  ]);
  await expect(
    page.getByText("Text size is not active.", { exact: true }),
  ).toBeVisible();
  await expect(applySize).toBeEnabled();
  await expect(resetSize).toBeDisabled();

  // Applying the default is still an explicit semantic operation; Normal is
  // represented only by removing the format, never by a synthetic option.
  await applySize.click();
  await expect(sizedText).toHaveText(TARGET_TEXT);
  await expect(sizedText).toHaveAttribute(
    "data-breditor-integer-token",
    "large",
  );
  await expect(textSize).toHaveAttribute(
    "data-breditor-activation",
    "active",
  );
  await expect(sizeSelect).toHaveValue("1");
  await expect(
    page.getByText("Text size is active.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Text size applied.", { exact: true }),
  ).toBeVisible();
  await expect(resetSize).toBeEnabled();
  expect(
    await sizedText.evaluate((element) => {
      const parent = element.parentElement;
      if (parent === null) throw new Error("text-size parent is missing");
      return (
        Number.parseFloat(getComputedStyle(element).fontSize) /
        Number.parseFloat(getComputedStyle(parent).fontSize)
      );
    }),
  ).toBeCloseTo(1.25, 2);

  await sizeSelect.selectOption("2");
  await applySize.click();
  await expect(sizedText).toHaveAttribute(
    "data-breditor-integer-token",
    "huge",
  );
  await expect(sizeSelect).toHaveValue("2");
  expect(
    await sizedText.evaluate((element) => {
      const parent = element.parentElement;
      if (parent === null) throw new Error("text-size parent is missing");
      return (
        Number.parseFloat(getComputedStyle(element).fontSize) /
        Number.parseFloat(getComputedStyle(parent).fontSize)
      );
    }),
  ).toBeCloseTo(1.5, 2);

  // The exact integer value, rather than only the wrapper's presence, is part
  // of Rust-owned undo and redo state and rehydrates the still-open select.
  await undo.click();
  await expect(sizedText).toHaveAttribute(
    "data-breditor-integer-token",
    "large",
  );
  await expect(sizeSelect).toHaveValue("1");
  await redo.click();
  await expect(sizedText).toHaveAttribute(
    "data-breditor-integer-token",
    "huge",
  );
  await expect(sizeSelect).toHaveValue("2");

  await resetSize.click();
  await expect(sizedText).toHaveCount(0);
  await expect(textSize).toHaveAttribute(
    "data-breditor-activation",
    "inactive",
  );
  await expect(sizeSelect).toHaveValue("1");
  await expect(
    page.getByText("Text size removed.", { exact: true }),
  ).toBeVisible();

  // Persist Huge with Reset available as redo, proving the typed property and
  // both history branches survive the checkpoint boundary.
  await expectAutosavedAction(status, async () => {
    await undo.click();
    await expect(sizedText).toHaveAttribute(
      "data-breditor-integer-token",
      "huge",
    );
    await expect(sizeSelect).toHaveValue("2");
    await expect(redo).toHaveAttribute("aria-disabled", "false");
  });

  await page.reload();
  const restored = await openDemo(page);
  const restoredSize = restored.editor.locator("span.breditor-text-size");
  const restoredTextSize = page.getByRole("button", {
    name: "Text size",
    exact: true,
  });
  const restoredRedo = page.getByRole("button", { name: "Redo" });

  await expect(restoredSize).toHaveText(TARGET_TEXT);
  await expect(restoredSize).toHaveAttribute(
    "data-breditor-integer-token",
    "huge",
  );
  await expect(restoredTextSize).toHaveAttribute(
    "data-breditor-activation",
    "active",
  );
  await restoredTextSize.click();
  await expect(sizeSelect).toHaveValue("2");
  await expect(restoredRedo).toHaveAttribute("aria-disabled", "false");

  await restoredRedo.click();
  await expect(restoredSize).toHaveCount(0);
  await expect(restoredTextSize).toHaveAttribute(
    "data-breditor-activation",
    "inactive",
  );
  await expect(sizeSelect).toHaveValue("1");
});

test("Text color applies an exact RGB24 value through Rust-owned history and persistence", async ({
  page,
}) => {
  const { editor, status } = await openDemo(page);
  const textColor = page.getByRole("button", {
    name: "Text color",
    exact: true,
  });
  const colorInput = page.locator(
    'input[type="color"][name="example/rgb24"]',
  );
  const applyColor = page.getByRole("button", { name: "Apply color" });
  const removeColor = page.getByRole("button", { name: "Remove color" });
  const undo = page.getByRole("button", { name: "Undo" });
  const redo = page.getByRole("button", { name: "Redo" });
  const coloredText = editor.locator("span.breditor-text-color");

  await expect(coloredText).toHaveCount(0);
  await selectEditorText(editor, TARGET_START, SAMPLE_TEXT.length);
  await expect(textColor).toHaveAttribute(
    "data-breditor-activation",
    "inactive",
  );

  // The launcher exposes a native color input. Its lower-case value is decoded
  // to an RGB24 integer before the generated typed intent crosses into Rust.
  await textColor.click();
  await expect(textColor).toHaveAttribute("aria-expanded", "true");
  await expect(colorInput).toBeVisible();
  await expect(colorInput).toHaveAttribute("type", "color");
  await expect(colorInput).toHaveValue(DEFAULT_TEXT_COLOR);
  await expect(
    page.getByText("Text color is not active.", { exact: true }),
  ).toBeVisible();
  await expect(applyColor).toBeEnabled();
  await expect(removeColor).toBeDisabled();

  await colorInput.fill(SELECTED_TEXT_COLOR);
  await expect(colorInput).toHaveValue(SELECTED_TEXT_COLOR);
  await applyColor.click();

  await expect(coloredText).toHaveText(TARGET_TEXT);
  // Read the authored attribute directly: CSSOM serializes colors differently
  // across engines, while the renderer contract is this exact canonical text.
  await expect(coloredText).toHaveAttribute(
    "style",
    SELECTED_TEXT_COLOR_STYLE,
  );
  await expect(textColor).toHaveAttribute(
    "data-breditor-activation",
    "active",
  );
  await expect(colorInput).toHaveValue(SELECTED_TEXT_COLOR);
  await expect(
    page.getByText("Text color is active.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Text color applied.", { exact: true }),
  ).toBeVisible();
  await expect(removeColor).toBeEnabled();

  // History replays the semantic RGB24 integer, and the form hydrates from the
  // Rust-generated action state rather than retaining a JavaScript-only draft.
  await undo.click();
  await expect(coloredText).toHaveCount(0);
  await expect(textColor).toHaveAttribute(
    "data-breditor-activation",
    "inactive",
  );
  await expect(colorInput).toHaveValue(DEFAULT_TEXT_COLOR);

  await redo.click();
  await expect(coloredText).toHaveAttribute(
    "style",
    SELECTED_TEXT_COLOR_STYLE,
  );
  await expect(colorInput).toHaveValue(SELECTED_TEXT_COLOR);

  await removeColor.click();
  await expect(coloredText).toHaveCount(0);
  await expect(colorInput).toHaveValue(DEFAULT_TEXT_COLOR);
  await expect(
    page.getByText("Text color removed.", { exact: true }),
  ).toBeVisible();

  // Persist the restored color while keeping its removal as the redo branch.
  await expectAutosavedAction(status, async () => {
    await undo.click();
    await expect(coloredText).toHaveAttribute(
      "style",
      SELECTED_TEXT_COLOR_STYLE,
    );
    await expect(redo).toHaveAttribute("aria-disabled", "false");
  });

  await page.reload();
  const restored = await openDemo(page);
  const restoredColor = restored.editor.locator("span.breditor-text-color");
  const restoredTextColor = page.getByRole("button", {
    name: "Text color",
    exact: true,
  });
  const restoredRedo = page.getByRole("button", { name: "Redo" });

  await expect(restoredColor).toHaveText(TARGET_TEXT);
  await expect(restoredColor).toHaveAttribute(
    "style",
    SELECTED_TEXT_COLOR_STYLE,
  );
  await expect(restoredTextColor).toHaveAttribute(
    "data-breditor-activation",
    "active",
  );
  await restoredTextColor.click();
  await expect(colorInput).toHaveValue(SELECTED_TEXT_COLOR);
  await expect(restoredRedo).toHaveAttribute("aria-disabled", "false");

  await restoredRedo.click();
  await expect(restoredColor).toHaveCount(0);
  await expect(restoredTextColor).toHaveAttribute(
    "data-breditor-activation",
    "inactive",
  );
  await expect(colorInput).toHaveValue(DEFAULT_TEXT_COLOR);
});

test("safe Link survives structural editing and persisted undo/redo history", async ({
  page,
}) => {
  const { editor, status } = await openDemo(page);
  const undo = page.getByRole("button", { name: "Undo" });
  const redo = page.getByRole("button", { name: "Redo" });

  await expectSafelyLinkedParagraphs(editor, [SAMPLE_TEXT]);

  // Split the existing Link in the middle. Both resulting paragraphs retain
  // its typed properties rather than degrading to an untyped format id.
  await selectEditorText(editor, FIRST_WORD.length, FIRST_WORD.length);
  await page.keyboard.press("Enter");
  await expectSafelyLinkedParagraphs(editor, [FIRST_WORD, SECOND_PARAGRAPH]);

  // Insert multiple paragraphs inside the second linked run. Plain text is
  // deliberately used so inherited formatting comes from the destination.
  await selectParagraphText(editor, 1, 1, 1);
  await pastePlainText(editor, "first\nsecond");
  await expectSafelyLinkedParagraphs(editor, [
    FIRST_WORD,
    " first",
    `second${TARGET_TEXT}`,
  ]);

  // Joining at a block boundary must preserve both sides' safe Link values.
  await selectParagraphText(editor, 2, 0, 0);
  await page.keyboard.press("Backspace");
  await expectSafelyLinkedParagraphs(editor, [
    FIRST_WORD,
    ` firstsecond${TARGET_TEXT}`,
  ]);

  // Leave the cursor before the join so autosave has both an undo and a redo
  // branch to restore, rather than persisting only the current document.
  await expect(undo).toHaveAttribute("aria-disabled", "false");
  await expectAutosavedAction(status, async () => {
    await undo.click();
    await expectSafelyLinkedParagraphs(editor, [
      FIRST_WORD,
      " first",
      `second${TARGET_TEXT}`,
    ]);
    await expect(undo).toHaveAttribute("aria-disabled", "false");
    await expect(redo).toHaveAttribute("aria-disabled", "false");
  });

  await page.reload();
  const restored = await openDemo(page);
  const restoredUndo = page.getByRole("button", { name: "Undo" });
  const restoredRedo = page.getByRole("button", { name: "Redo" });
  await expectSafelyLinkedParagraphs(restored.editor, [
    FIRST_WORD,
    " first",
    `second${TARGET_TEXT}`,
  ]);
  await expect(restoredUndo).toHaveAttribute("aria-disabled", "false");
  await expect(restoredRedo).toHaveAttribute("aria-disabled", "false");

  await restoredRedo.click();
  await expectSafelyLinkedParagraphs(restored.editor, [
    FIRST_WORD,
    ` firstsecond${TARGET_TEXT}`,
  ]);
  await expect(restoredUndo).toHaveAttribute("aria-disabled", "false");
  await expect(restoredRedo).toHaveAttribute("aria-disabled", "true");
});

test("cross-paragraph Link changes preserve Highlight and a persisted redo branch", async ({
  page,
}) => {
  const { editor, status } = await openDemo(page);
  const undo = page.getByRole("button", { name: "Undo" });
  const redo = page.getByRole("button", { name: "Redo" });
  const link = page.getByRole("button", { name: "Link" });
  const linkUrl = page.getByRole("textbox", { name: "Link URL" });
  const newWindow = page.getByRole("checkbox", { name: "Open in new window" });
  const applyLink = page.getByRole("button", { name: "Apply Link" });
  const removeLink = page.getByRole("button", { name: "Remove Link" });
  const paragraphs = [FIRST_WORD, SECOND_PARAGRAPH] as const;
  const linkedLayout = [
    {
      text: paragraphs[0],
      links: [
        { text: "Br", href: REFERENCE_LINK_URL },
        { text: "editor", href: CROSS_PARAGRAPH_LINK_URL },
      ],
    },
    {
      text: paragraphs[1],
      links: [
        { text: " sho", href: CROSS_PARAGRAPH_LINK_URL },
        { text: "wcase", href: REFERENCE_LINK_URL },
      ],
    },
  ] as const;
  const removedLayout = [
    {
      text: paragraphs[0],
      links: [{ text: "Br", href: REFERENCE_LINK_URL }],
    },
    {
      text: paragraphs[1],
      links: [{ text: "wcase", href: REFERENCE_LINK_URL }],
    },
  ] as const;

  // Start from the property-preserving split proven above, then address a
  // backward partial range across both Rust-owned paragraphs. The outer
  // Link runs are deliberately left unselected as an end-to-end edge guard.
  await selectEditorText(editor, FIRST_WORD.length, FIRST_WORD.length);
  await page.keyboard.press("Enter");
  await expectSafelyLinkedParagraphs(editor, paragraphs);
  await selectParagraphRange(editor, 1, 4, 0, 2);

  // Form focus intentionally replaces the DOM selection. The typed intent
  // must still use the preserved cross-paragraph semantic selection.
  await link.click();
  await expect(linkUrl).toBeEnabled();
  await expect(linkUrl).toHaveValue(REFERENCE_LINK_URL);
  await expect(newWindow).toBeChecked();
  await linkUrl.fill(CROSS_PARAGRAPH_LINK_INPUT);
  await newWindow.check();
  await expect(applyLink).toBeEnabled();
  await applyLink.click();
  await expectHighlightedLinkLayout(editor, linkedLayout);
  await expect(linkUrl).toHaveValue(CROSS_PARAGRAPH_LINK_INPUT);
  await expect(newWindow).toBeChecked();

  await expect(removeLink).toBeEnabled();
  await removeLink.click();
  await expectHighlightedLinkLayout(editor, removedLayout);
  await expect(linkUrl).toHaveValue("");
  await expect(newWindow).not.toBeChecked();

  // Expanding the selection across linked edges and the unlinked middle must
  // expose the Rust-generated mixed presence state to the React controls.
  await selectParagraphRange(editor, 0, 0, 1, paragraphs[1].length);
  await expect(
    page.getByText("Link is mixed.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(linkUrl).toHaveValue("");
  await expect(newWindow).not.toBeChecked();
  await expect(removeLink).toBeEnabled();

  await undo.click();
  await expectHighlightedLinkLayout(editor, linkedLayout);
  await redo.click();
  await expectHighlightedLinkLayout(editor, removedLayout);

  // Persist the linked document with removal available as redo. Retain the
  // dirty-to-saved edge from before dispatch, independently of test RPC delay.
  await expectAutosavedAction(status, async () => {
    await undo.click();
    await expectHighlightedLinkLayout(editor, linkedLayout);
    await expect(undo).toHaveAttribute("aria-disabled", "false");
    await expect(redo).toHaveAttribute("aria-disabled", "false");
  });

  await page.reload();
  const restored = await openDemo(page);
  const restoredUndo = page.getByRole("button", { name: "Undo" });
  const restoredRedo = page.getByRole("button", { name: "Redo" });
  await expectHighlightedLinkLayout(restored.editor, linkedLayout);
  await expect(restoredUndo).toHaveAttribute("aria-disabled", "false");
  await expect(restoredRedo).toHaveAttribute("aria-disabled", "false");

  await restoredRedo.click();
  await expectHighlightedLinkLayout(restored.editor, removedLayout);
  await expect(restoredUndo).toHaveAttribute("aria-disabled", "false");
  await expect(restoredRedo).toHaveAttribute("aria-disabled", "true");
});

test("ordinary keyboard typing continues after a trailing space at a formatted boundary", async ({
  page,
}) => {
  const { editor } = await openDemo(page);
  const bold = page.getByRole("button", { name: "Bold" });
  const undo = page.getByRole("button", { name: "Undo" });
  const redo = page.getByRole("button", { name: "Redo" });

  await selectEditorText(editor, TARGET_START, SAMPLE_TEXT.length);
  await bold.click();
  await undo.click();
  await redo.click();

  await selectEditorText(editor, SAMPLE_TEXT.length, SAMPLE_TEXT.length);
  await page.keyboard.type(" xy", { delay: 25 });

  await expect(editor).toHaveText(SAMPLE_TEXT + " xy");
  await expect(editor.locator("strong")).toHaveText(`${TARGET_TEXT} xy`);
});
