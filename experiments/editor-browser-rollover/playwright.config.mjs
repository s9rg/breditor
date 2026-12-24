import {fileURLToPath} from "node:url";
import installed from "../editor-browser/playwright.config.mjs";

const chromium=installed.projects.find(project=>project.name==="chromium");
const {use}=chromium;
const chrome={name:"chrome",use:{...use,channel:"chrome"}};
const allEngines=process.env.BREDITOR_EDITOR_ROLLOVER_ALL_ENGINES==="1";
const memorySoak=process.env.BREDITOR_EDITOR_ROLLOVER_MEMORY==="1";
// The supported-limits drill runs to the native archive bound; opt in separately.
const limits=process.env.BREDITOR_EDITOR_ROLLOVER_LIMITS==="1";
// The shared Undo window drill (one predecessor seal and one past) is opt-in too and runs in the selected engine.
const undoWindow=process.env.BREDITOR_EDITOR_ROLLOVER_UNDO_WINDOW==="1";
// The comment and version catalog limits drill is opt-in too and runs in the selected engine.
const reviewLimits=process.env.BREDITOR_EDITOR_ROLLOVER_REVIEW_LIMITS==="1";
// The full-frame drill is much slower outside Chromium; BREDITOR_EDITOR_ROLLOVER_LIMITS_TIMEOUT_MS extends it.
const limitsTimeout=Number(process.env.BREDITOR_EDITOR_ROLLOVER_LIMITS_TIMEOUT_MS??2_400_000);
if(!Number.isSafeInteger(limitsTimeout)||limitsTimeout<=0)throw new Error("BREDITOR_EDITOR_ROLLOVER_LIMITS_TIMEOUT_MS must be a positive integer");
const memoryBrowser=process.env.BREDITOR_EDITOR_ROLLOVER_CHROMIUM==="1"
 ? {...chromium,use:{...use,channel:"chromium"}} : chrome;
const timeout=360_000;
const memoryTimeout=1_500_000;
const firefoxRecoveryTimeout=1_200_000;
const firefox={...installed.projects.find(project=>project.name==="firefox"),
 timeout:firefoxRecoveryTimeout+30_000,metadata:{recoveryTimeoutMs:firefoxRecoveryTimeout}};
const webkit=installed.projects.find(project=>project.name==="webkit");
// The limits drill defaults to desktop Chrome; BREDITOR_EDITOR_ROLLOVER_LIMITS_ENGINE selects a pinned Playwright engine.
const limitsEngine=process.env.BREDITOR_EDITOR_ROLLOVER_LIMITS_ENGINE;
const limitsProject=limitsEngine===undefined?chrome:installed.projects.find(project=>project.name===limitsEngine);
if(!limitsProject)throw new Error(`Unknown BREDITOR_EDITOR_ROLLOVER_LIMITS_ENGINE: ${limitsEngine}`);
const projects=memorySoak?[chrome]:limits||undoWindow||reviewLimits?[limitsProject]:allEngines?[chrome,firefox,webkit]:[chrome];
if(memorySoak)projects[0]=memoryBrowser;
const report=memorySoak?"editor-browser-generation-memory-report.json":limits?"editor-browser-history-limits-report.json"
 :undoWindow?"editor-browser-undo-window-report.json":reviewLimits?"editor-browser-review-limits-report.json":"editor-browser-rollover-report.json";
const timeoutFor=memorySoak?memoryTimeout:limits||reviewLimits?limitsTimeout:undoWindow?firefoxRecoveryTimeout:timeout;
export default {
 ...installed,
 ...(memorySoak?{testMatch:"shared-generation-memory.spec.mjs"}
  :limits?{testMatch:"supported-history-limits.spec.mjs"}
  :undoWindow?{testMatch:"undo-window-limits.spec.mjs"}
  :reviewLimits?{testMatch:"review-catalog-limits.spec.mjs"}
  :{testIgnore:["shared-generation-memory.spec.mjs","supported-history-limits.spec.mjs","undo-window-limits.spec.mjs","review-catalog-limits.spec.mjs"]}),
 outputDir:memorySoak?"../../target/editor-browser-generation-memory-results":limits?"../../target/editor-browser-history-limits-results"
  :undoWindow?"../../target/editor-browser-undo-window-results":reviewLimits?"../../target/editor-browser-review-limits-results":"../../target/editor-browser-rollover-results",
 timeout:timeoutFor,
 globalTimeout:projects.reduce((budget,project)=>budget+(project.timeout??timeoutFor)+60_000,0),
 reporter:[["line"],["json",{outputFile:fileURLToPath(new URL("../../target/"+report,import.meta.url))}]],
 projects,
};
