export function retainRichStartupFailures(test) {
 test.beforeEach(async ({page}) => {
  await page.addInitScript(() => {
   const failures = [];
   window.richStartupFailures = failures;
   // Retain the SDK's numeric diagnosis without intercepting the startup error.
   const record = error => {
    const cause = error?.cause;
    if (cause?.format === "breditor/rich-integer-domain-failure" && failures.length < 8) failures.push(cause);
   };
   addEventListener("error", event => record(event.error));
   addEventListener("unhandledrejection", event => record(event.reason));
  });
 });
 test.afterEach(async ({page}, testInfo) => {
  if (testInfo.status === testInfo.expectedStatus || page.isClosed()) return;
  const failures = await page.evaluate(() => window.richStartupFailures ?? []).catch(() => []);
  if (failures.length) await testInfo.attach("rich-startup-numeric-domain", {body: JSON.stringify(failures), contentType: "application/json"});
 });
}
