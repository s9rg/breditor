import {defineConfig} from "@playwright/test";
import {editorBrowserPort} from "../editor-browser/port.mjs";

// Ordinary diagnostics use system Chrome. The reference run uses the full Playwright Chromium download.
const origin=`http://127.0.0.1:${editorBrowserPort()}`;
const channel=process.env.BREDITOR_LONG_SESSION_PINNED_CHROMIUM==="1"?"chromium":"chrome";
export default defineConfig({testDir:".",workers:1,retries:0,
 outputDir:"../../target/installed-long-session-playwright",
 use:{baseURL:origin,browserName:"chromium",channel,trace:"off"},
 webServer:{command:"node experiments/editor-browser/serve.mjs",cwd:"../..",url:`${origin}/`,reuseExistingServer:false,timeout:10_000},
});
