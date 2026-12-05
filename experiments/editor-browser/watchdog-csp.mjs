import {expect} from "@playwright/test";
import {strictContentSecurityPolicy} from "../../tests/csp/policy.mjs";

export async function openStrictWatchdog(page,path){
 await page.addInitScript(()=>{
  window.cspViolations=[];
  addEventListener("securitypolicyviolation",event=>window.cspViolations.push(event.effectiveDirective));
 });
 const response=await page.goto(path);
 const nonce=await page.locator('meta[property="csp-nonce"]').evaluate(node=>node.nonce);
 expect(response.headers()["content-security-policy"]).toBe(strictContentSecurityPolicy(nonce));
 await expect(page.locator("#ready")).toHaveText("Ready");
}
