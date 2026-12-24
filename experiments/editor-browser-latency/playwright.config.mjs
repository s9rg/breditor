import {defineConfig,devices} from "@playwright/test";
import {editorBrowserPort} from "../editor-browser/port.mjs";
import {candidateInputEngines,workloads} from "./workloads.mjs";

const origin=`http://127.0.0.1:${editorBrowserPort()}`;
const workload=process.env.BREDITOR_INPUT_LATENCY_WORKLOAD??"paragraphs";
if(!Object.hasOwn(workloads,workload))throw new Error(`Unknown input latency workload: ${workload}`);
const candidate=process.env.BREDITOR_INPUT_LATENCY_CANDIDATE==="1";
const outputNames={
 paragraphs:"installed-input-latency",
 tables:"installed-table-input-latency",
 "table-boundary":"installed-table-boundary-input-latency",
 "document-envelope":"installed-document-envelope-input-latency",
 "writing-panel":"installed-writing-panel-input-latency",
 "text-leaf-boundary":"installed-text-leaf-boundary-input-latency",
 "node-boundary":"installed-node-boundary-input-latency",
 "table-shape-boundary":"installed-table-shape-boundary-input-latency",
 "encoded-document-boundary":"installed-encoded-document-boundary-input-latency",
 "node-depth-boundary":"installed-node-depth-boundary-input-latency",
 "property-boundary":"installed-property-boundary-input-latency",
 "checkpoint-boundary":"installed-checkpoint-boundary-input-latency",
 "command-group-boundary":"installed-command-group-boundary-latency",
 "table-merge-boundary":"installed-table-merge-boundary-input-latency",
 "image-count-boundary":"installed-image-count-boundary-input-latency",
 "media-limits":"installed-media-request-limits",
 "undo-capacity":"installed-undo-capacity-latency",
};
const desktop={
 chrome:{...devices["Desktop Chrome"],channel:"chrome"},
 chromium:devices["Desktop Chrome"],
 firefox:devices["Desktop Firefox"],
 webkit:devices["Desktop Safari"],
};
export default defineConfig({testDir:".",workers:1,retries:0,timeout:workloads[workload].timeoutMs??180_000,
 metadata:{workload,candidate},
 outputDir:`../../target/${outputNames[workload]}-playwright`,
 use:{baseURL:origin,trace:"retain-on-failure"},
 projects:(candidate?candidateInputEngines:workloads[workload].engines).map(name=>({name,use:desktop[name]})),
 webServer:{command:"node experiments/editor-browser/serve.mjs",cwd:"../..",url:`${origin}/`,reuseExistingServer:false,timeout:10_000},
});
