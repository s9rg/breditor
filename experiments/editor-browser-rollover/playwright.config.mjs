import {fileURLToPath} from "node:url";
import installed from "../editor-browser/playwright.config.mjs";

const chromium=installed.projects.find(project=>project.name==="chromium");
const {use}=chromium;
const chrome={name:"chrome",use:{...use,channel:"chrome"}};
const allEngines=process.env.BREDITOR_EDITOR_ROLLOVER_ALL_ENGINES==="1";
const memorySoak=process.env.BREDITOR_EDITOR_ROLLOVER_MEMORY==="1";
const memoryBrowser=process.env.BREDITOR_EDITOR_ROLLOVER_CHROMIUM==="1"
 ? {...chromium,use:{...use,channel:"chromium"}} : chrome;
const timeout=360_000;
const memoryTimeout=1_500_000;
const firefoxRecoveryTimeout=1_200_000;
const firefox={...installed.projects.find(project=>project.name==="firefox"),
 timeout:firefoxRecoveryTimeout+30_000,metadata:{recoveryTimeoutMs:firefoxRecoveryTimeout}};
const webkit=installed.projects.find(project=>project.name==="webkit");
const projects=memorySoak?[memoryBrowser]:allEngines?[chrome,firefox,webkit]:[chrome];
const report=memorySoak?"editor-browser-generation-memory-report.json":"editor-browser-rollover-report.json";
export default {
 ...installed,
 ...(memorySoak?{testMatch:"shared-generation-memory.spec.mjs"}:{testIgnore:"shared-generation-memory.spec.mjs"}),
 outputDir:memorySoak?"../../target/editor-browser-generation-memory-results":"../../target/editor-browser-rollover-results",
 timeout:memorySoak?memoryTimeout:timeout,
 globalTimeout:projects.reduce((budget,project)=>budget+(project.timeout??(memorySoak?memoryTimeout:timeout))+60_000,0),
 reporter:[["line"],["json",{outputFile:fileURLToPath(new URL("../../target/"+report,import.meta.url))}]],
 projects,
};
