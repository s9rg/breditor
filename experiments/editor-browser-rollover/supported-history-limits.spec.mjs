import {expect,test} from "@playwright/test";

// Owner-approved V1 supported limits (docs/SUPPORTED_HISTORY_LIMITS.md): automatic rollover at
// the default 12 MiB / 750-entry policy, Undo/Redo across one predecessor generation, exact cold
// reopen after automatic seals, and a visible refusal at the native archive bound that keeps the
// last durable cut.
test("installed automatic rollover honours the supported history limits up to the archive bound",async({page,browser},testInfo)=>{
 const progress=[];
 page.on("console",message=>{
  const line=message.text();
  if(line.startsWith("breditor-limits ")){progress.push(line.slice(16));console.log(line);}
 });
 const result=page.locator("#result");
 try{
  await page.goto("/supported-history-limits.html");
  await expect(result).toContainText('"passed"',{timeout:testInfo.timeout-30_000});
 }finally{
  await testInfo.attach("supported-history-limits-progress",{contentType:"application/json",body:JSON.stringify(progress)});
 }
 const report=JSON.parse(await result.textContent());
 await testInfo.attach("supported-history-limits",{
  contentType:"application/json",body:JSON.stringify({...report,browserVersion:browser.version()},null,2),
 });
 expect(report,report.reason).toMatchObject({passed:true,predecessorUndoRedo:true,reopenedLastDurable:true});
 expect(report.seals.length).toBeGreaterThanOrEqual(3);
 // Each writer's archive grows monotonically through its automatic seals, within the 64 MiB bound.
 for(const writer of ["author","receiver"]){
  const bytes=report.seals.filter(seal=>seal.writer===writer).map(({checkpointBytes})=>checkpointBytes);
  expect(bytes.every((value,index)=>index===0||value>bytes[index-1])).toBe(true);
  expect(bytes.every(value=>value<=64*1024*1024)).toBe(true);
 }
 expect(report.refusal.round).toBeGreaterThan(report.seals.at(-1).round);
 // Local typing and Undo latency is recorded per 25-round window up to the archive bound.
 expect(report.latency.length).toBeGreaterThanOrEqual(Math.floor(report.refusal.round/25));
 // A refusal mid-round can leave the last window without an Undo or receive sample.
 for(const window of report.latency.slice(0,-1))for(const kind of ["typing","undo","receive"])expect(window[kind].samples).toBeGreaterThan(0);
 expect(report.latency.at(-1).typing.samples).toBeGreaterThan(0);
 expect(report.refusal.error).toMatch(/budget|limit/);
});
