import { expect, it } from "vitest";
import { createDemoProfile } from "./demoProfile";

// The production build folds `import.meta.breditorTextLanguage` to `false`
// (build-showcase-browser-profile.ts), which drops text-language rendering. A
// demo recipe using that policy would then render no `lang`/`dir`, so add one
// only together with removing that fold.
it("keeps text-language rendering out of the demo render manifest", () => {
  const kinds = createDemoProfile(undefined as never).rendering.recipes.map(recipe => recipe.attributes?.kind);
  expect(kinds).toContain("safeLinkV1");
  expect(kinds).not.toContain("safeLanguageTagV1");
});
