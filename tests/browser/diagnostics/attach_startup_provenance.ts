import type { Page, TestInfo } from "@playwright/test";
import {
  captureStartupProvenance, observedStartupScript, startupMapPath, startupProvenancePath,
} from "./startup_provenance";

const manifestPath = new URL(
  `../../../target/startup-diagnostics/${startupProvenancePath}`, import.meta.url,
);

export function observeStartupScripts(page: Page, origin: string): ReadonlySet<string> {
  const observed = new Set<string>();
  page.on("response", (response) => {
    if (response.request().resourceType() !== "script" || !response.ok()) return;
    const path = observedStartupScript(origin, response.url());
    if (path !== undefined) observed.add(path);
  });
  return observed;
}

export async function attachStartupProvenance(
  baseURL: string, observed: ReadonlySet<string>, info: TestInfo,
) {
  const { files, ...receipt } = await captureStartupProvenance(baseURL, manifestPath, observed);
  for (const file of files) {
    const isMap = file.path === startupMapPath;
    await info.attach(isMap ? startupMapPath : `startup-${file.path.slice("assets/".length)}`, {
      body: file.bytes, contentType: isMap ? "application/json" : "text/javascript",
    });
  }
  await info.attach(startupProvenancePath, {
    body: JSON.stringify(receipt, null, 2), contentType: "application/json",
  });
  return { ...receipt, mapBytes: files.find(file => file.path === startupMapPath)!.bytes };
}

export async function attachStartupRejections(page: Page, info: TestInfo, development: boolean) {
  // A failed or closed page must leave time to retain the build artifacts.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 2_000); });
  try {
    const diagnostic = await Promise.race([deadline, page.evaluate(() => {
      const fixture = window as unknown as { breditorStartupDiagnostics?: () => unknown };
      return fixture.breditorStartupDiagnostics?.() ?? null;
    })]);
    if (diagnostic === null) return;
    await info.attach("startup-rejections.json", {
      body: JSON.stringify(diagnostic, null, 2), contentType: "application/json",
    });
    if (development) {
      const mapping = await page.request.get(`/${startupMapPath}`, { timeout: 2_000 });
      if (mapping.ok()) await info.attach(startupMapPath, {
        body: await mapping.body(), contentType: "application/json",
      });
    }
  } finally {
    clearTimeout(timer);
  }
}
