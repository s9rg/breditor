import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { captureStartupProvenance, observedStartupScript, startupManifest, startupMapPath } from "./startup_provenance";

const origin = "http://127.0.0.1:4178";
const entry = "assets/index-abc.js";
const control = "assets/control-def.js";
const built = new Map([
  [entry, "entry();"],
  [control, "control();"],
  [startupMapPath, '{"version":1,"modules":{}}'],
]);

describe("startup diagnostic build evidence", () => {
  let directory: string;
  let manifest: URL;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "startup-provenance-"));
    manifest = pathToFileURL(join(directory, "manifest.json"));
    await writeFile(manifest, JSON.stringify(startupManifest(entry, built)));
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await rm(directory, { recursive: true, force: true });
  });

  it("pins the exact deployed map and scripts with a separate list of scripts the page observed", async () => {
    const load = vi.fn(async (url: URL, _request: RequestInit) => new Response(built.get(url.pathname.slice(1))));
    vi.stubGlobal("fetch", load);
    const capture = await captureStartupProvenance(origin, manifest, new Set([entry]));
    expect(capture.entryObserved).toBe(true);
    expect(capture.observedScripts).toEqual([entry]);
    expect(capture.files.map(({ path, bytes }) => [path, bytes.toString()])).toEqual([...built].sort());
    expect(load).toHaveBeenCalledTimes(3);
    for (const call of load.mock.calls) {
      expect(call[0].origin).toBe(origin);
      expect(call[1]).toMatchObject({ redirect: "error", credentials: "omit" });
    }

    const early = await captureStartupProvenance(origin, manifest, new Set());
    expect(early.entryObserved).toBe(false);
    expect(early.observedScripts).toEqual([]);
  });

  it.each([
    [entry, "entry(?)", 200, "digest mismatch"],
    [startupMapPath, '{"version":1,"modules":[]}', 200, "digest mismatch"],
    [control, null, 404, "Missing startup diagnostic asset"],
    [control, "control(); more bytes", 200, "size mismatch"],
  ] as const)("rejects altered or missing bytes for %s", async (path, value, status, error) => {
    vi.stubGlobal("fetch", async (url: URL) => url.pathname === `/${path}`
      ? new Response(value, { status })
      : new Response(built.get(url.pathname.slice(1))));
    await expect(captureStartupProvenance(origin, manifest, new Set([entry]))).rejects.toThrow(error);
  });

  it("rejects unexpected observed scripts and unsafe manifests before any fetch", async () => {
    const load = vi.fn();
    vi.stubGlobal("fetch", load);
    await expect(captureStartupProvenance(origin, manifest, new Set(["assets/unknown.js"])))
      .rejects.toThrow("outside the startup diagnostic build");
    await expect(captureStartupProvenance("http://unrelated.example", manifest, new Set()))
      .rejects.toThrow("loopback preview");
    const receipt = startupManifest(entry, built);
    await writeFile(manifest, JSON.stringify({ ...receipt, assets: [...receipt.assets, {
      ...receipt.assets[0], path: "/etc/passwd",
    }] }));
    await expect(captureStartupProvenance(origin, manifest, new Set())).rejects.toThrow("Invalid startup diagnostic build manifest");
    expect(load).not.toHaveBeenCalled();
  });

  it("stores only same-preview asset paths from page responses", () => {
    expect(observedStartupScript(origin, `${origin}/${entry}`)).toBe(entry);
    expect(observedStartupScript(origin, `${origin}/${entry}?cache=1`)).toBeUndefined();
    expect(observedStartupScript(origin, "http://unrelated.example/assets/index-abc.js")).toBeUndefined();
    expect(observedStartupScript(origin, `${origin}/document.json`)).toBeUndefined();
  });
});
