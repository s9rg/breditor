import {expect,test} from "@playwright/test";

// Comment and local version catalog limits of a shared session (docs/SUPPORTED_HISTORY_LIMITS.md, Client (shared
// sessions)): 8,192 review events, a 16 MiB review checkpoint, 32 named versions, 4 MiB per packet and a 32 MiB
// paired record. Each must work at the limit, refuse one past it with its named error, change nothing on refusal
// and reopen exactly. BREDITOR_EDITOR_ROLLOVER_REVIEW_LIMITS_ONLY runs a comma-separated subset (events, bytes, versions,
// record or packet).
test("installed comment and version catalog limits",async({page,browser},testInfo)=>{
 const progress=[];
 page.on("console",message=>{
  const line=message.text();
  if(line.startsWith("breditor-review-catalog ")){progress.push(line.slice(24));console.log(line);}
 });
 const only=process.env.BREDITOR_EDITOR_ROLLOVER_REVIEW_LIMITS_ONLY;
 const result=page.locator("#result");
 await page.goto(`/review-catalog-limits.html${only?`?only=${encodeURIComponent(only)}`:""}`);
 await expect(result).toHaveText(/^\{"passed":(?:true|false)[,}]/,{timeout:testInfo.timeout-30_000});
 const report=JSON.parse(await result.textContent());
 const record={format:"breditor/installed-review-catalog-limits",formatVersion:1,engine:testInfo.project.name,
  browser:browser.version(),progress:progress.filter(line=>!/^(?:Comments|Record): \d/.test(line)),...report};
 await testInfo.attach("review-catalog-limits",{contentType:"application/json",body:JSON.stringify(record,null,2)});
 console.log(JSON.stringify(record));
 expect(report,report.reason).toMatchObject({passed:true});
 for(const scenario of Object.values(report.scenarios)){
  expect(scenario).toMatchObject({liveUnchanged:true,reopenedExactly:true,unchangedAfterSecondRefusal:true,flushAfterRefusal:"saved"});
 }
});
