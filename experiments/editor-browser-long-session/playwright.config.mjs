import {defineConfig} from "@playwright/test";
import {editorBrowserPort} from "../editor-browser/port.mjs";

// Ordinary diagnostics use system Chrome. The reference run uses the full Playwright Chromium download.
const origin=`http://127.0.0.1:${editorBrowserPort()}`;
// BREDITOR_LONG_SESSION_ENGINE selects chrome (default), chromium, firefox or webkit (Playwright-managed, fresh profile).
const engine=process.env.BREDITOR_LONG_SESSION_ENGINE??"chrome";
if(!["chrome","chromium","firefox","webkit"].includes(engine))throw Error(`Unknown long-session engine: ${engine}`);
const channel=engine==="chromium"||process.env.BREDITOR_LONG_SESSION_PINNED_CHROMIUM==="1"?"chromium":"chrome";
const browser=engine==="firefox"||engine==="webkit"?{browserName:engine}:{browserName:"chromium",channel};
export default defineConfig({testDir:".",workers:1,retries:0,
 outputDir:"../../target/installed-long-session-playwright",
 use:{baseURL:origin,...browser,trace:"off"},
 webServer:{command:"node experiments/editor-browser/serve.mjs",cwd:"../..",url:`${origin}/`,reuseExistingServer:false,timeout:10_000},
});
