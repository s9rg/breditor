import {defineConfig} from "@playwright/test";
import installedEditor from "../editor-browser/playwright.config.mjs";

export default defineConfig({
 ...installedEditor,
 testDir:".",
 outputDir:"../../target/installed-raster-file-boundary-playwright",
});
