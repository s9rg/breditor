import {expect,test} from "@playwright/test";

// Owner-approved shared Undo/Redo window (docs/SUPPORTED_HISTORY_LIMITS.md): exact and timed Undo/Redo of an edit in
// the predecessor generation, also after a cold reopen, and the recorded outcome of one more Undo once the edit is two
// seals back (best effort: an exact Undo or a refusal that changes nothing).
test("installed shared Undo/Redo window at one predecessor seal and one past",async({page,browser},testInfo)=>{
 const progress=[];
 page.on("console",message=>{
  const line=message.text();
  if(line.startsWith("breditor-undo-window ")){progress.push(line.slice(21));console.log(line);}
 });
 const result=page.locator("#result");
 await page.goto("/undo-window-limits.html");
 await expect(result).toHaveText(/^\{"passed":(?:true|false)[,}]/,{timeout:testInfo.timeout-30_000});
 const report=JSON.parse(await result.textContent());
 const record={format:"breditor/installed-shared-undo-window",formatVersion:1,engine:testInfo.project.name,
  browser:browser.version(),progress,...report};
 await testInfo.attach("undo-window-limits",{contentType:"application/json",body:JSON.stringify(record,null,2)});
 console.log(JSON.stringify(record));
 expect(report,report.reason).toMatchObject({passed:true,exactReopens:2});
 expect(report.twoBack.sealedGenerations).toBeGreaterThan(report.predecessor.sealedGenerations);
 for(const attempt of [report.beyondWindow.firstAttempt,report.beyondWindow.afterColdReopen]){
  expect(["exact-undo","no-op","refused"]).toContain(attempt.outcome);
 }
});
