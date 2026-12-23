import { defineConfig, devices } from "@playwright/test";

// Smoke test of the RC device check kit in phone emulation (docs/RC_DEVICE_CHECKLIST.md). It checks the
// page, the editor start and the result path with synthetic input. It does not replace real devices.
// Build the page first: npm run rc:device-check:build.
const portText = process.env["BREDITOR_RC_DEVICE_CHECK_PORT"] ?? "4193";
const port = Number(portText);
if (!/^\d{4,5}$/u.test(portText) || port < 1024 || port > 65535) throw new Error("Invalid RC device check test port");
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./tests/rc-device-check",
  outputDir: "./target/playwright-rc-device-check-results",
  globalTimeout: 6 * 60_000,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  fullyParallel: false, forbidOnly: true, retries: 0, workers: 1,
  reporter: [["line"]],
  use: { baseURL, actionTimeout: 8_000, screenshot: "only-on-failure", trace: "retain-on-failure" },
  projects: [
    { name: "iphone-webkit", use: { ...devices["iPhone 15"] } },
    { name: "pixel-chromium", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: `node scripts/rc-device-check.mjs --host 127.0.0.1 --port ${port + 1} --local-port ${port} --results target/rc-device-check/emulation-results`,
    url: baseURL, reuseExistingServer: false, timeout: 30_000,
  },
});
