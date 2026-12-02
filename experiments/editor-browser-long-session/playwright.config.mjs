import {defineConfig} from "@playwright/test";
import {editorBrowserPort} from "../editor-browser/port.mjs";

// One long run in installed Chrome; the spec sets its own timeout from the configured duration.
const origin=`http://127.0.0.1:${editorBrowserPort()}`;
export default defineConfig({testDir:".",workers:1,retries:0,
 outputDir:"../../target/installed-long-session-playwright",
 use:{baseURL:origin,browserName:"chromium",channel:"chrome",trace:"off"},
 webServer:{command:"node experiments/editor-browser/serve.mjs",cwd:"../..",url:`${origin}/`,reuseExistingServer:false,timeout:10_000},
});
