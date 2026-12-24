// Process isolation, not retries: the macOS empty-page control stalls at context 64.
import {execFileSync} from "node:child_process";
import {resolve,dirname} from "node:path";
import {fileURLToPath} from "node:url";
import config from "../experiments/collaboration/browser/playwright.config.mjs";
import {collaborationBrowserRuns} from "./collaboration-browser-runs.mjs";
const root=resolve(dirname(fileURLToPath(import.meta.url)),".."),runs=collaborationBrowserRuns(config.testMatch);
console.log("WebKit uses fresh per-file processes; all configured specs run once, without retries or relaxed assertions");
// Each engine is its own Playwright process, so each gets the config's 8-minute global timeout: alone
// Chromium and Firefox take about 1.5 and 3.5 minutes, but on a loaded host the combined run hit the
// timeout with 40 Firefox cases left. The shared candidate plan (shared-browser-runs.mjs) is unchanged.
for(const run of runs)for(const project of run.projects)execFileSync(resolve(root,"node_modules/.bin/playwright"),["test","--config","experiments/collaboration/browser/playwright.config.mjs",`--project=${project}`,...run.specs],{cwd:root,env:process.env,stdio:"inherit"});
