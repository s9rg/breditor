import AxeBuilder from "@axe-core/playwright";
import {expect} from "@playwright/test";

// Run on the fixture document itself. Axe's blank-page result aggregation can
// fail intermittently in Firefox. The frame assertion protects scan coverage.
export function axeForSingleDocument(page){
 expect(page.frames()).toHaveLength(1);
 return new AxeBuilder({page}).setLegacyMode();
}
