import { expect, test } from "@playwright/test";

// The original single shared journal (docs/SUPPORTED_LIMITS.md, History: 1,000 entries / 16 MiB per journal). It is
// not a supported long-lived configuration (docs/SUPPORTED_HISTORY_LIMITS.md); these runs record where it refuses.
// Heap samples need the Chrome DevTools Protocol and are taken only in Chromium.
const historyLimit = "breditor_shared.history_limit";

test("measure the shared journal limit in the installed editor", async ({ page, browser, browserName }, testInfo) => {
  await page.goto("/shared-session.html");
  await expect(page.locator("#ready")).toHaveText("Ready", { timeout: 60_000 });
  const originalDocument = await page.evaluate(() => window.durableSdk.a.view().documentJson);
  const client = browserName === "chromium" ? await page.context().newCDPSession(page) : null;
  const started = Date.now();
  const samples = [];
  let firstFailure = null;

  for (let round = 1; round <= 120; round++) {
    const measure = round >= 100 || [1, 25, 50, 75].includes(round);
    const result = await page.evaluate(async ({ round, measure }) => {
      const { a, b, range, sync } = window.durableSdk;
      const baseline = a.view().documentJson;
      const encode = new TextEncoder();
      const digest = async value => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", value)),
        byte => byte.toString(16).padStart(2, "0")).join("");
      let step = "select";
      let completedEdit, beforeSync;
      try {
        a.select(range("deep-head", 0));
        step = "edit";
        a.core.type("x");
        step = "sync after edit";
        await sync();
        if (!b.view().documentJson.includes("xNested idea")) throw new Error("Peer edit did not arrive");
        completedEdit = a.view().documentJson;
        step = "undo";
        a.core.undo();
        beforeSync = [a.checkpointJson(), b.checkpointJson()];
        step = "sync after undo";
        await sync();
        if (a.view().documentJson !== baseline) throw new Error("Undo did not restore the document");
        if (!measure) return null;
        step = "flush";
        await Promise.all([a.flush(), b.flush()]);
        step = "measure";
        const checkpoints = [a, b].map(owner => encode.encode(owner.checkpointJson()));
        return { round, checkpointBytes: checkpoints.map(bytes => bytes.length),
          checkpointDigests: await Promise.all(checkpoints.map(digest)) };
      } catch (error) {
        let flushed = [];
        for (const owner of [a, b]) {
          try { await owner.flush(); flushed.push("saved"); } catch (failure) { flushed.push(String(failure?.code ?? failure).slice(0, 120)); }
        }
        return { round, step, failure: String(error?.message ?? error).slice(0, 250), code: error?.code ?? null,
          states: [a, b].map(owner => owner.state().status), flushed,
          unchangedByRefusal: beforeSync ? [a, b].map((owner, index) => owner.checkpointJson() === beforeSync[index]) : null,
          // Each owner's saved cut after the refusal, to compare with what reopens.
          savedDigests: await Promise.all([a, b].map(owner => digest(encode.encode(owner.checkpointJson())))),
          completedEditDigest: completedEdit === undefined ? null : await digest(encode.encode(completedEdit)) };
      }
    }, { round, measure });
    if (result?.failure !== undefined) {
      firstFailure = result;
      break;
    }
    if (result) {
      if (client) {
        await client.send("HeapProfiler.collectGarbage");
        const { backingStorageSize } = await client.send("Runtime.getHeapUsage");
        samples.push({ ...result, backingStorageSize });
      } else samples.push(result);
    }
  }

  let reopen = null;
  if (firstFailure) {
    await page.reload();
    await expect(page.locator("#ready")).toHaveText("Ready", { timeout: 60_000 });
    reopen = await page.evaluate(async ({ originalDocument, previous, completedEdit, saved }) => {
      const { a, b } = window.durableSdk;
      const owners = [a, b];
      const encode = new TextEncoder();
      const digest = async value => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", value)),
        byte => byte.toString(16).padStart(2, "0")).join("");
      const checkpoints = owners.map(owner => encode.encode(owner.checkpointJson()));
      const documents = owners.map(owner => owner.view().documentJson);
      return {
        recovered: owners.map(owner => owner.recovered),
        checkpointBytes: checkpoints.map(bytes => bytes.length),
        checkpointsMatchLastCompleteRound: await Promise.all(checkpoints.map(async (bytes, index) =>
          await digest(bytes) === previous[index])),
        checkpointsMatchSavedAfterRefusal: await Promise.all(checkpoints.map(async (bytes, index) =>
          await digest(bytes) === saved[index])),
        documentsMatchOriginal: documents.map(document => document === originalDocument),
        documentsMatchCompletedEdit: await Promise.all(documents.map(async document =>
          await digest(encode.encode(document)) === completedEdit)),
        peersConverged: documents[0] === documents[1],
      };
    }, { originalDocument, previous: samples.at(-1)?.checkpointDigests ?? [], completedEdit: firstFailure.completedEditDigest,
      saved: firstFailure.savedDigests });
  }

  const report = {
    format: "breditor/installed-shared-journal-boundary",
    formatVersion: 2,
    engine: testInfo.project.name,
    browserVersion: browser.version(),
    platform: process.platform,
    arch: process.arch,
    samples: samples.map(({ checkpointDigests, ...sample }) => sample),
    firstFailure: firstFailure && { round: firstFailure.round, step: firstFailure.step, failure: firstFailure.failure, code: firstFailure.code,
      states: firstFailure.states, flushed: firstFailure.flushed, unchangedByRefusal: firstFailure.unchangedByRefusal },
    perJournalLimitBytes: 16 * 1024 * 1024,
    reopen,
    elapsedMs: Date.now() - started,
  };
  await testInfo.attach("shared-journal-boundary", {
    contentType: "application/json",
    body: JSON.stringify(report, null, 2),
  });
  console.log(JSON.stringify(report));
  expect(samples.length).toBeGreaterThan(0);
  expect(firstFailure).not.toBeNull();
  expect(firstFailure.failure).toBe("feasibility budget exceeded: rich journal bytes");
  expect(firstFailure.code).toBe(historyLimit);
  expect(firstFailure.flushed).toEqual(["saved", "saved"]);
  expect(firstFailure.unchangedByRefusal).toEqual([true, true]);
  // The refusing peer keeps its pre-refusal state; each owner reopens exactly at its saved cut. The peers need not
  // converge: the refusing journal cannot admit the other writer's newer history.
  expect(reopen.recovered).toEqual([true, true]);
  expect(reopen.checkpointsMatchSavedAfterRefusal).toEqual([true, true]);
});

// 1,000 entries: one owner of a one-paragraph document types once, then alternates Undo and Redo (the native
// `real_legacy_journal_refuses_entry_1001_without_losing_saved_redo` sequence) until the journal refuses.
test("measure the shared journal entry limit in the installed editor", async ({ page, browser }, testInfo) => {
  await page.goto("/shared-session.html?mount=manual");
  await expect(page.locator("#ready")).toHaveText("Ready", { timeout: 60_000 });
  const started = Date.now();
  const run = await page.evaluate(async () => {
    const { options, openSharedEditor } = window.durableSdk;
    const document = JSON.parse(options.initial.documentJson);
    document.root.children = [{ kind: "element", type: "breditor/paragraph", entityId: null,
      properties: { "breditor/block-id": "p" }, children: [{ kind: "text", text: "seed", formats: [] }] }];
    const owner = { ...options, database: `${options.database}-entries`, initial: { kind: "document", documentJson: JSON.stringify(document) } };
    const open = () => openSharedEditor({ ...owner, host: window.document.querySelector("#a") });
    const text = (id = "p") => ({ kind: "text", anchor: { block: id, offset: "0", affinity: "after" }, focus: { block: id, offset: "0", affinity: "after" } });
    let editor = await open();
    const steps = [], bytes = () => new TextEncoder().encode(editor.checkpointJson()).byteLength;
    const sample = (entries) => steps.push({ entries, checkpointBytes: bytes() });
    editor.select(text());
    editor.core.type("X");
    if (!editor.core.undo()) throw new Error("The first Undo must apply");
    let entries = 2, refusal = null;
    for (let cycle = 0; cycle < 600 && !refusal; cycle++) {
      for (const action of ["redo", "undo"]) {
        const before = { checkpoint: editor.checkpointJson(), document: editor.view().documentJson };
        let applied;
        try { applied = editor.core[action](); } catch (error) {
          refusal = { entries, action, failure: String(error?.message ?? error).slice(0, 200), code: error?.code ?? null,
            checkpointUnchanged: editor.checkpointJson() === before.checkpoint, documentUnchanged: editor.view().documentJson === before.document,
            checkpointBytes: new TextEncoder().encode(before.checkpoint).byteLength };
          break;
        }
        if (!applied) throw new Error(`${action} must apply at ${entries} entries`);
        entries++;
        if (entries % 100 === 0) { await editor.flush(); sample(entries); }
      }
    }
    let flushed = "saved";
    try { await editor.flush(); } catch (error) { flushed = String(error?.code ?? error); }
    const saved = editor.checkpointJson(), status = editor.state().status;
    await editor.close();
    const reopenStarted = performance.now();
    editor = await open();
    const reopenMs = Math.round((performance.now() - reopenStarted) * 100) / 100;
    const reopened = { recovered: editor.recovered ?? null, exact: editor.checkpointJson() === saved };
    let again = null;
    try { editor.core.redo(); again = "admitted"; } catch (error) { again = { failure: String(error?.message ?? error).slice(0, 200), code: error?.code ?? null }; }
    reopened.refusalAfterReopen = again;
    reopened.unchangedAfterSecondRefusal = editor.checkpointJson() === saved;
    await editor.close();
    return { steps, refusal, flushAfterRefusal: flushed, statusAfterRefusal: status, reopenMs, reopen: reopened };
  });
  const report = { format: "breditor/installed-shared-journal-entries", formatVersion: 1, engine: testInfo.project.name,
    browserVersion: browser.version(), platform: process.platform, arch: process.arch, ...run, elapsedMs: Date.now() - started };
  await testInfo.attach("shared-journal-entries", { contentType: "application/json", body: JSON.stringify(report, null, 2) });
  console.log(JSON.stringify(report));
  expect(run.refusal).not.toBeNull();
  expect(run.refusal).toMatchObject({ checkpointUnchanged: true, documentUnchanged: true, code: historyLimit });
  expect(run.flushAfterRefusal).toBe("saved");
  expect(run.reopen).toMatchObject({ exact: true, unchangedAfterSecondRefusal: true });
  expect(run.reopen.refusalAfterReopen).toMatchObject({ code: historyLimit });
});
