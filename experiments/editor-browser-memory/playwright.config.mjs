import installed from "../editor-browser/playwright.config.mjs";

const {use} = installed.projects.find(project => project.name === "chromium");
const chrome = {...use, channel: "chrome"};
const pairedMemory = process.env.BREDITOR_EDITOR_PAIRED_MEMORY === "1";
// BREDITOR_EDITOR_JOURNAL_BOUNDARY_ENGINE=chromium|firefox|webkit runs only the original single-journal limit specs in
// that pinned Playwright engine.
const journalEngine = process.env.BREDITOR_EDITOR_JOURNAL_BOUNDARY_ENGINE;
const journalProject = journalEngine === undefined ? undefined : installed.projects.find(project => project.name === journalEngine);
if (journalEngine !== undefined && !journalProject) throw new Error(`Unknown BREDITOR_EDITOR_JOURNAL_BOUNDARY_ENGINE: ${journalEngine}`);

export default {
  ...installed,
  outputDir: "../../target/editor-browser-memory-results",
  timeout: journalProject ? 1_200_000 : 300_000,
  globalTimeout: journalProject ? 2_700_000 : 360_000,
  projects: journalProject
    ? [{...journalProject, testMatch: "shared-journal-boundary.spec.mjs", metadata: {rangeEditing: "original"}}]
    : [
      {name: "chrome", use: chrome, metadata: {rangeEditing: "original"},
        ...(pairedMemory ? {} : {testIgnore: "paired-memory.spec.mjs"})},
      {name: "chrome-general-ranges", use: chrome, testMatch: "shared-memory.spec.mjs", metadata: {rangeEditing: "general-v1"}},
    ],
};
