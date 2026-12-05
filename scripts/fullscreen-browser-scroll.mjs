import assert from "node:assert/strict";

/** Exercise the installed controller with real browser scroll offsets and selections. */
export async function checkFullscreenBrowserScroll(page) {
  await page.evaluate(() => {
    const session = document.querySelector("#session");
    const pane = document.createElement("div");
    pane.id = "fullscreen-scroll-fixture";
    pane.style.cssText = "height: 520px; width: 840px; overflow: auto";
    const lead = document.createElement("div");
    lead.style.height = "160px";
    session.before(pane);
    pane.append(lead, session);
    document.body.style.paddingBlock = "710px 900px";
    // Clicking fixed controls cannot scroll the page or the pane to reveal the button.
    document.querySelector("#controls").style.cssText = "position: fixed; top: 0; left: 0; z-index: 1";
    document.querySelector("#native-exit").style.cssText = "position: fixed; top: 0; right: 0; z-index: 1";
  });

  const offsets = () => page.evaluate(() => ({
    windowTop: window.scrollY,
    paneTop: document.querySelector("#fullscreen-scroll-fixture").scrollTop,
  }));
  const move = position => page.evaluate(({ windowTop, paneTop }) => {
    document.querySelector("#fullscreen-scroll-fixture").scrollTop = paneTop;
    window.scrollTo(0, windowTop);
  }, position);
  const selectionState = () => page.evaluate(() => {
    const { checkpoint, selection, focused } = fullscreenExample.snapshot();
    const dom = document.getSelection();
    return {
      checkpoint, selection, focused, dom: {
        text: dom.toString(), anchorOffset: dom.anchorOffset, focusOffset: dom.focusOffset,
      },
    };
  });

  const results = [];
  const toggle = page.locator("[data-fullscreen-action=toggle]");
  for (const { kind, exit, position } of [
    { kind: "local", exit: "control", position: { windowTop: 640, paneTop: 87 } },
    { kind: "shared", exit: "native", position: { windowTop: 670, paneTop: 129 } },
  ]) {
    await page.evaluate(async kind => {
      await fullscreenExample.open({ kind, scope: "original", natural: false, language: 3 });
      const { editor } = fullscreenExample;
      const point = offset => ({ block: "z-intro", offset, affinity: "after" });
      const selection = { kind: "text", anchor: point("4"), focus: point("1") };
      if (kind === "local") editor.execute({ kind: "setSelection", selection });
      else editor.core.select(selection);
      editor.focus();
    }, kind);
    await move(position);
    assert.deepEqual(await offsets(), position);
    const before = await selectionState();
    assert.equal(before.focused, true);
    assert.deepEqual(before.dom, { text: "🙂b", anchorOffset: 4, focusOffset: 1 });

    await toggle.click();
    await page.waitForFunction(() => fullscreenExample.controller.state().phase === "active");
    assert.deepEqual(await selectionState(), before);
    const displaced = { windowTop: 0, paneTop: 0 };
    await move(displaced);
    assert.deepEqual(await offsets(), displaced, "Both real scroll positions must change while fullscreen");

    await (exit === "control" ? toggle : page.locator("#native-exit")).click();
    await page.waitForFunction(({ windowTop, paneTop }) =>
      !document.fullscreenElement && fullscreenExample.controller.state().phase === "idle" &&
      window.scrollY === windowTop && document.querySelector("#fullscreen-scroll-fixture").scrollTop === paneTop,
    position);
    assert.deepEqual(await offsets(), position, "Exit restores the page and ancestor offsets");
    assert.deepEqual(await selectionState(), before, "Exit preserves the exact checkpoint, backward selection, and editor focus");
    results.push({ kind, exit, before: position, displaced, restored: await offsets(), selection: before.dom });
    await page.evaluate(() => fullscreenExample.close());
  }
  return results;
}
