import {expect,test} from "@playwright/test";

test("saving a history edit keeps the Undo control in the same place",async({page})=>{
 await page.goto("/demo");
 await expect(page.locator("#ready")).toHaveText("Ready — real Rust/Wasm editor");
 const status=page.locator("#saved");
 await expect(status).toHaveText("Saved locally");
 await page.evaluate(()=>{
  const {editor,autosave,sessions}=window.demo;
  const write=sessions.save.bind(sessions);
  let release;
  const held=new Promise(resolve=>{release=resolve;});
  sessions.save=async checkpoint=>{
   await held;
   return write(checkpoint);
  };
  window.finishLayoutTestSave=async()=>{
   release();
   return (await autosave.flush()).status;
  };
  const point={block:"demo-intro",offset:"0",affinity:"after"};
  editor.execute({kind:"setSelection",selection:{kind:"text",anchor:point,focus:point}});
  editor.execute({kind:"insertPlainText",text:"Keep the toolbar still. "});
 });
 const positions=()=>page.evaluate(()=>{
  const header=document.querySelector("header");
  const undo=document.querySelector('[data-rich-action="undo"]');
  const result=[];
  // Cover the points where the demo header controls wrap.
  for(let width=300;width<=1100;width++){
   header.style.maxWidth=width+"px";
   const {x,y}=undo.getBoundingClientRect();
   result.push({width,x,y});
  }
  header.style.removeProperty("max-width");
  return result;
 });
 await expect(status).toHaveText("Saving locally…");
 const before=await positions();
 expect(await page.evaluate(()=>window.finishLayoutTestSave())).toBe("committed");
 await expect(status).toHaveText("Saved locally");
 const after=await positions();
 expect(after.filter(({x,y},index)=>x!==before[index].x||y!==before[index].y)).toEqual([]);
});

test("a failed demo save is visible and retry preserves the new checkpoint across reload",async({page})=>{
 await page.goto("/demo");
 const status=page.locator("#saved");
 await expect(status).toHaveText("Saved locally");
 const before=await page.evaluate(async()=>{
  const {editor,autosave,sessions}=window.demo;
  const checkpoint=await sessions.load(),write=sessions.save.bind(sessions);
  let reject=true;
  sessions.save=async value=>{
   if(reject)throw Error("Simulated IndexedDB failure");
   return write(value);
  };
  const point={block:"demo-intro",offset:"0",affinity:"after"};
  editor.execute({kind:"setSelection",selection:{kind:"text",anchor:point,focus:point}},false);
  editor.execute({kind:"insertPlainText",text:"Retry proof. "},false);
  const result=await autosave.flush();
  reject=false;
  return {result:result.status,old:await sessions.load()===checkpoint,exact:editor.checkpointJson()};
 });
 expect(before).toMatchObject({result:"failed",old:true});
 await expect(status).toHaveText("Save paused");
 const retry=page.getByRole("button",{name:"Retry save"});
 await retry.click();
 await expect(status).toHaveText("Saved locally");
 await expect(retry).toBeHidden();
 expect(await page.evaluate(()=>window.demo.sessions.load())).toBe(before.exact);
 await page.reload();
 await expect(status).toHaveText("Saved locally");
 expect(await page.evaluate(()=>window.demo.editor.checkpointJson())).toBe(before.exact);
});
