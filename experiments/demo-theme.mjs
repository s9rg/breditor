import {readFileSync} from "node:fs";

/** Head markup shared by the developer demo pages: put it after a page's own `<style>`. */
export const demoTheme=`<meta name="color-scheme" content="light dark"><style>${readFileSync(new URL("./demo-theme.css",import.meta.url),"utf8")}</style>`;
