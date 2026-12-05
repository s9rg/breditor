import {expect,test} from "@playwright/test";
import {openStrictWatchdog} from "./watchdog-csp.mjs";

for(const {name,documentScope,search} of [
 {name:"document",documentScope:true,search:false},
 {name:"search",documentScope:false,search:true},
 {name:"document-search",documentScope:true,search:true},
]){
 test(`${name} watchdog reopens its exact journal after typing and native free trap`,async({page})=>{
  await openStrictWatchdog(page,`/shared-crash-profiles.html?profile=${name}`);
  const editor=page.locator("#editor"),peer=page.locator("#peer");
  const localCaption=editor.locator('[data-rich-text="caption"]');
  const peerCaption=peer.locator('[data-rich-text="caption"]');
  await page.evaluate(()=>{
   const {editor,range}=window.sharedCrashProfiles;
   editor.select(range("caption",1));editor.focus();
  });
  await page.keyboard.type("A");
  await expect(localCaption).toHaveText("xAy🙂");
  await expect(peerCaption).toHaveText("xy🙂");

  const saved=await page.evaluate(async()=>{
   const fixture=window.sharedCrashProfiles,{editor,range,search,documentScope}=fixture;
   editor.closeTypingGroup();
   if(search){
    const results=editor.core.findText({pattern:"xAy",mode:"literal",caseSensitive:true,wholeWords:false});
    try{editor.core.replaceSearchAll(results,{text:"Saved",mode:"literal"});}finally{results.dispose();}
   }else{
    editor.execute({commands:[{kind:"insert_text",data:{block:"caption",offset:2,text:"B"}}]});
   }
   editor.core.undo();
   let wholeDocument=null;
   if(documentScope){editor.selectDocument();wholeDocument=editor.view().selection.kind;}
   editor.select(range("caption",2));editor.focus();
   await editor.flush();
   fixture.saved={editor,core:editor.core,surface:editor.surface,checkpoint:editor.checkpointJson()};
   return {redoDepth:editor.view().redoDepth,status:editor.state().status,wholeDocument};
  });
  expect(saved).toEqual({redoDepth:1,status:"saved",wholeDocument:documentScope?"document":null});
  await expect(localCaption).toHaveText("xAy🙂");
  await expect.poll(()=>page.evaluate(()=>window.sharedCrashProfiles.editor.surface.contains(document.activeElement))).toBe(true);

  await page.evaluate(()=>window.sharedCrashProfiles.armTraps());
  await page.keyboard.type("!");
  await expect.poll(()=>page.evaluate(()=>window.sharedCrashProfiles.events.map(event=>event.event))).toEqual(["crash","closing","restarted"]);
  const recovered=await page.evaluate(()=>{
   const fixture=window.sharedCrashProfiles,{editor,saved,events}=fixture;
   return {sameFacade:editor===saved.editor,newCore:editor.core!==saved.core,oldSurfaceRemoved:!saved.surface.isConnected,
    focused:editor.surface.contains(document.activeElement),exact:editor.checkpointJson()===saved.checkpoint,reattached:fixture.attachedToEditor,
    freeTraps:fixture.freeTraps,history:editor.historyPolicy(),range:editor.rangePolicy(),search:editor.searchHistoryPolicy(),
    recovered:editor.recovered,recovery:editor.recovery(),redoDepth:editor.view().redoDepth,events};
  });
  expect(recovered).toMatchObject({sameFacade:true,newCore:true,oldSurfaceRemoved:true,focused:true,exact:true,reattached:true,
   freeTraps:1,history:"typing-v1",range:documentScope?"general-v1":"original",search:search?"search-v1":null,
   recovered:true,recovery:{phase:"running",restarts:1,unconfirmedEdits:0},redoDepth:1,
   events:[{event:"crash",frozen:true,diagnostic:{reason:"wasm-trap",source:"input",unconfirmedEdits:0}},
    {event:"closing"},{event:"restarted",diagnostic:{restarts:1,editsLost:0}}]});
  await expect(editor).not.toHaveAttribute("aria-busy","true");
  await expect(localCaption).toHaveText("xAy🙂");
  await expect(peerCaption).toHaveText("xy🙂");

  await page.evaluate(async()=>{
   const {editor,peer,sync}=window.sharedCrashProfiles;
   peer.execute({commands:[{kind:"insert_text",data:{block:"p",offset:0,text:"Peer "}}]});
   await sync();
   editor.core.redo();await sync();
  });
  await expect(peerCaption).toHaveText(search?"Saved🙂":"xABy🙂");
  await expect(editor.locator('[data-rich-text="p"]')).toHaveText("Peer a🙂b");
  expect(await page.evaluate(async()=>{
   const fixture=window.sharedCrashProfiles;
   fixture.editor.core.undo();await fixture.sync();
   const checkpoint=fixture.editor.checkpointJson();
   await fixture.reopen();
   return {exact:fixture.editor.checkpointJson()===checkpoint,recovered:fixture.editor.recovered,
    errors:fixture.errors.map(({name})=>name),redoDepth:fixture.editor.view().redoDepth};
  })).toEqual({exact:true,recovered:true,errors:["RuntimeError"],redoDepth:1});
  await expect(peerCaption).toHaveText("xAy🙂");
  await expect(localCaption).toHaveText("xAy🙂");
  await expect(editor.locator('[data-rich-text="p"]')).toHaveText("Peer a🙂b");
  await page.evaluate(()=>window.sharedCrashProfiles.close());
  expect(await page.evaluate(()=>window.cspViolations)).toEqual([]);
 });
}
