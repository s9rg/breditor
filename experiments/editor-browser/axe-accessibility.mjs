import AxeBuilder from "@axe-core/playwright";
import {expect} from "@playwright/test";

const wcag=["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa"];

export async function expectAxeAccessible(page,selectors,{reviewable=[]}={}){
 const axe=new AxeBuilder({page}).withTags(wcag);
 for(const selector of selectors){
  // A missing include can be skipped when another selector in the scan matches.
  expect(await page.locator(selector).count(),selector).toBeGreaterThan(0);
  axe.include(selector);
 }
 const {violations,incomplete,passes}=await axe.analyze();
 const report=rules=>rules.map(({id,impact,nodes})=>({
  id,impact,targets:nodes.map(node=>node.target.join(" ")),
 }));
 const scope=selectors.join(", ");
 expect(passes.length,`axe rules passed for ${scope}`).toBeGreaterThan(0);
 expect(report(violations),`axe violations in ${scope}`).toEqual([]);
 expect(report(incomplete.filter(({id})=>!reviewable.includes(id))),`incomplete axe checks in ${scope}`).toEqual([]);
}
