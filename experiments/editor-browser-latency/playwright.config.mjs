import {defineConfig,devices} from "@playwright/test";
import {editorBrowserPort} from "../editor-browser/port.mjs";
import {workloads} from "./workloads.mjs";

const origin=`http://127.0.0.1:${editorBrowserPort()}`;
const workload=process.env.BREDITOR_INPUT_LATENCY_WORKLOAD??"paragraphs";
if(!Object.hasOwn(workloads,workload))throw new Error(`Unknown input latency workload: ${workload}`);
const desktop={
 chrome:{...devices["Desktop Chrome"],channel:"chrome"},
 firefox:devices["Desktop Firefox"],
 webkit:devices["Desktop Safari"],
};
export default defineConfig({testDir:".",workers:1,retries:0,timeout:180_000,
 metadata:{workload},
 outputDir:workload==="tables"?"../../target/installed-table-input-latency-playwright":"../../target/installed-input-latency-playwright",
 use:{baseURL:origin,trace:"retain-on-failure"},
 projects:workloads[workload].engines.map(name=>({name,use:workload==="tables"?desktop[name]:{browserName:"chromium",channel:"chrome"}})),
 webServer:{command:"node experiments/editor-browser/serve.mjs",cwd:"../..",url:`${origin}/`,reuseExistingServer:false,timeout:10_000},
});
