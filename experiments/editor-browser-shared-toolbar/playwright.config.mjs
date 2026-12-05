import {defineConfig} from "@playwright/test";
import installedEditor from "../editor-browser/playwright.config.mjs";

export default defineConfig({
 ...installedEditor,
 testDir:"../editor-browser",
 testMatch:"layout-shared-rtl-toolbar.spec.mjs",
 outputDir:"../../target/installed-shared-toolbar-playwright",
});
