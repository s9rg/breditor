import {fileURLToPath} from "node:url";
import installed from "../editor-browser/playwright.config.mjs";

const {use}=installed.projects.find(project=>project.name==="chromium");
const chrome={name:"chrome",use:{...use,channel:"chrome"}};
const allEngines=process.env.BREDITOR_EDITOR_ROLLOVER_ALL_ENGINES==="1";
const timeout=360_000;
const firefoxRecoveryTimeout=1_200_000;
const firefox={...installed.projects.find(project=>project.name==="firefox"),
 timeout:firefoxRecoveryTimeout+30_000,metadata:{recoveryTimeoutMs:firefoxRecoveryTimeout}};
const webkit=installed.projects.find(project=>project.name==="webkit");
const projects=allEngines?[chrome,firefox,webkit]:[chrome];
export default {
 ...installed,
 outputDir:"../../target/editor-browser-rollover-results",
 timeout,
 globalTimeout:projects.reduce((budget,project)=>budget+(project.timeout??timeout)+60_000,0),
 reporter:[["line"],["json",{outputFile:fileURLToPath(new URL("../../target/editor-browser-rollover-report.json",import.meta.url))}]],
 projects,
};
