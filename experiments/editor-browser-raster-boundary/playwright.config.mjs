import {defineConfig} from "@playwright/test";
import installedEditor from "../editor-browser/playwright.config.mjs";

const timing=process.env.BREDITOR_RASTER_FILE_TIMING==="1";
export default defineConfig({
 ...installedEditor,
 testDir:".",
 metadata:{...installedEditor.metadata,rasterFileTiming:timing},
 outputDir:timing?"../../target/installed-raster-file-timing-playwright":"../../target/installed-raster-file-boundary-playwright",
});
