import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

export const startupMapPath = "startup-diagnostic-map.json";
export const startupProvenancePath = "startup-diagnostic-provenance.json";
const maxAssetBytes = 2 * 1024 * 1024;
const maxAssets = 16;
const manifestFormat = "breditor/startup-diagnostic-provenance";
const scriptPath = /^assets\/[a-zA-Z0-9_-]+\.js$/u;

export type StartupAsset = Readonly<{ path: string; bytes: number; sha256: string }>;
type StartupManifest = Readonly<{
  format: typeof manifestFormat;
  version: 1;
  entry: string;
  assets: readonly StartupAsset[];
}>;

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function validManifest(value: StartupManifest): boolean {
  if (value?.format !== manifestFormat || value.version !== 1 ||
      typeof value.entry !== "string" || !scriptPath.test(value.entry) ||
      !Array.isArray(value.assets) || value.assets.length < 2 || value.assets.length > maxAssets) return false;
  const paths = new Set<string>();
  let size = 0;
  for (const asset of value.assets) {
    if (!asset || typeof asset.path !== "string" || paths.has(asset.path) ||
        (asset.path !== startupMapPath && !scriptPath.test(asset.path)) ||
        !Number.isSafeInteger(asset.bytes) || asset.bytes < 1 ||
        typeof asset.sha256 !== "string" || !/^[a-f0-9]{64}$/u.test(asset.sha256)) return false;
    size += asset.bytes;
    paths.add(asset.path);
  }
  return size <= maxAssetBytes && paths.has(value.entry) && paths.has(startupMapPath);
}

export function startupManifest(entry: string, emitted: ReadonlyMap<string, string>): StartupManifest {
  const assets = [...emitted.keys()].sort().map((path) => {
    const bytes = Buffer.from(emitted.get(path)!);
    return { path, bytes: bytes.length, sha256: sha256(bytes) };
  });
  const result = { format: manifestFormat, version: 1, entry, assets } as const;
  if (!validManifest(result)) throw new Error("Invalid emitted startup diagnostic provenance");
  return result;
}

async function downloadAsset(origin: string, asset: StartupAsset, signal: AbortSignal): Promise<Buffer> {
  const response = await fetch(new URL(asset.path, origin), { redirect: "error", credentials: "omit", signal });
  if (!response.ok || response.body === null) {
    await response.body?.cancel();
    throw new Error(`Missing startup diagnostic asset: ${asset.path}`);
  }
  const reader = response.body.getReader();
  const result = Buffer.alloc(asset.bytes);
  let written = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (written + value.length > result.length) {
        throw new Error(`Startup diagnostic size mismatch: ${asset.path}`);
      }
      result.set(value, written);
      written += value.length;
    }
  } finally {
    await reader.cancel();
  }
  if (written !== result.length) throw new Error(`Startup diagnostic size mismatch: ${asset.path}`);
  if (sha256(result) !== asset.sha256) throw new Error(`Startup diagnostic digest mismatch: ${asset.path}`);
  return result;
}

/** Record only successful script paths from the configured preview. No URLs, headers or bodies are retained. */
export function observedStartupScript(origin: string, url: string): string | undefined {
  const resource = new URL(url);
  if (resource.origin !== origin || resource.search || resource.hash ||
      resource.username || resource.password) return undefined;
  const path = resource.pathname.slice(1);
  return scriptPath.test(path) ? path : undefined;
}

export async function captureStartupProvenance(baseURL: string, manifestPath: URL, observed: ReadonlySet<string>) {
  const address = new URL(baseURL);
  if (address.protocol !== "http:" || address.hostname !== "127.0.0.1" || address.origin !== baseURL) {
    throw new Error("Startup diagnostic capture requires its loopback preview");
  }
  const manifestFile = await readFile(manifestPath, "utf8");
  const manifest = JSON.parse(manifestFile) as StartupManifest;
  if (!validManifest(manifest)) throw new Error("Invalid startup diagnostic build manifest");
  const observedScripts = [...observed].sort();
  if (observedScripts.some(path => !manifest.assets.some(asset => asset.path === path))) {
    throw new Error("The failed page observed a script outside the startup diagnostic build");
  }
  const signal = AbortSignal.timeout(4_000);
  const files = await Promise.all(manifest.assets.map(async (asset) => ({
    path: asset.path, bytes: await downloadAsset(address.origin, asset, signal),
  })));
  return { manifest, observedScripts, entryObserved: observed.has(manifest.entry), files };
}
