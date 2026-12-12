import {test,expect} from "@playwright/test";
// Every load and reload starts the Wasm runtime in a fresh page. On a loaded runner a cold
// Firefox page stayed "Starting" past the default 5 s; give startup an explicit budget.
const startupMs=30_000;
import {reloadInstalledEditor} from "./reload-installed-editor.mjs";
import {retainRichStartupFailures} from "./rich-startup-diagnostics.mjs";

retainRichStartupFailures(test);
const ready=async(page,mode,natural,extra="")=>{await page.goto(`/general-range.html?mode=${mode}&history=${natural?"typing":"explicit"}${extra}`);await expect(page.locator("#ready")).toHaveText("Ready",{timeout:startupMs});};
const document=page=>page.evaluate(()=>window.generalRange.a.view().documentJson);
const history=(page,redo=false,units=1)=>page.evaluate(({redo,units})=>{
 for(let index=0;index<units;index++)window.generalRange.history(redo);
},{redo,units});
const clean=async page=>{expect(await page.evaluate(()=>({errors:window.generalRange.errors,close:window.generalRange.closeErrors}))).toEqual({errors:[],close:[]});};
async function nativeRange(page,backward=false,caption=false){return page.evaluate(({backward,caption})=>{
 const t=window.generalRange,s=caption?t.range("caption",1,"q1",2):t.range("p-1-2",1,"p-2-0",3);if(backward)[s.anchor,s.focus]=[s.focus,s.anchor];
 const endpoint=p=>{const block=t.a.surface.querySelector(`[data-rich-text="${p.block}"]`),walker=document.createTreeWalker(block,NodeFilter.SHOW_TEXT);let n=walker.nextNode(),left=Number(p.offset);while(n&&left>n.textContent.length){left-=n.textContent.length;n=walker.nextNode();}if(!n)throw Error("Missing range endpoint");return[n,left];};
 t.a.focus();const a=endpoint(s.anchor),f=endpoint(s.focus);getSelection().setBaseAndExtent(a[0],a[1],f[0],f[1]);return s;
 },{backward,caption});}
async function typeRange(page,natural,delay=0){
 if(!natural){await page.keyboard.type("Q");return 1;}
 const observation=await page.evaluateHandle(()=>{
  const {shared,nativeCore}=window.generalRange,clocks=[];
  const method=shared?"replaceGeneralRangeTypingText":"execute",original=nativeCore[method];
  nativeCore[method]=(...args)=>{
   if(shared)clocks.push(args[3]);
   else if(args[0].kind==="replaceGeneralRangeTypingText")clocks.push(args[0].data.clockMs);
   return original.apply(nativeCore,args);
  };
  return ()=>{nativeCore[method]=original;return clocks;};
 });
 try{
  await page.keyboard.type("QY",{delay});
  const clocks=await observation.evaluate(finish=>finish());
  await test.info().attach("cross-cell-native-typing-clocks",{body:JSON.stringify(clocks),contentType:"application/json"});
  expect(clocks).toHaveLength(2);
  const gap=BigInt(clocks[1])-BigInt(clocks[0]);
  expect(gap).toBeGreaterThanOrEqual(0n);
  // Native grouping follows the elapsed time accepted by Rust, including a slow browser dispatch.
  const units=gap<=750n?1:2;
  if(delay>750)expect(units).toBe(2);
  return units;
 }finally{await observation.dispose();}
}
for(const mode of ["local","shared"])for(const natural of [false,true]){
 for(const backward of [false,true])test(`${mode} ${natural?"natural":"explicit"} ${backward?"backward":"forward"} cross-cell typing deletion and plain paste recover exactly`,async({page})=>{
  await ready(page,mode,natural);const before=await document(page),target=await nativeRange(page,backward);
  const units=await typeRange(page,natural,backward?800:0),after=await document(page);
  expect(await page.evaluate(()=>window.generalRange.a.view().undoDepth)).toBe(units);
  await expect(page.locator('#a [data-rich-text="p-1-2"]')).toHaveText(natural?"aQY":"aQ");
  await expect(page.locator('#a [data-rich-table="t"]')).toHaveCount(1);
  await history(page,false,units);expect(await document(page)).toBe(before);
  expect(await page.evaluate(()=>window.generalRange.a.view().selection)).toEqual(target);
  await history(page,true,units);expect(await document(page)).toBe(after);
  const saved=await page.evaluate(()=>window.generalRange.save());await page.reload();await expect(page.locator("#ready")).toHaveText("Ready",{timeout:startupMs});
  expect(await page.evaluate(()=>window.generalRange.a.checkpointJson())).toBe(saved);
  await history(page,false,units);expect(await document(page)).toBe(before);
  await history(page,true,units);expect(await document(page)).toBe(after);
  await history(page,false,units);
  await nativeRange(page,backward);await page.keyboard.press("Backspace");expect(await document(page)).not.toBe(before);await history(page);expect(await document(page)).toBe(before);
  await nativeRange(page,backward);await page.keyboard.press("Shift+Enter");expect(await document(page)).not.toBe(before);await history(page);expect(await document(page)).toBe(before);
  await nativeRange(page,backward);await page.evaluate(()=>{const transfer=new DataTransfer();transfer.setData("text/plain","Pasted🙂");const event=new ClipboardEvent("paste",{bubbles:true,cancelable:true});
   // Firefox ignores constructor-supplied DataTransfer for synthetic ClipboardEvent.
   // This deliberately injected fixture qualifies routing, never native OS clipboard delivery.
   Object.defineProperty(event,"clipboardData",{value:transfer});if(event.clipboardData.getData("text/plain")!=="Pasted🙂")throw Error("Synthetic paste fixture lost its payload");window.generalRange.a.surface.dispatchEvent(event);
  });await expect(page.locator('#a [data-rich-text="p-1-2"]')).toHaveText("aPasted🙂");await history(page);expect(await document(page)).toBe(before);
  await page.evaluate(()=>window.generalRange.a.setReadOnly(true));await nativeRange(page,backward);await page.keyboard.type("blocked");expect(await document(page)).toBe(before);await page.evaluate(()=>window.generalRange.a.setReadOnly(false));
  const durableAfterEdits=await page.evaluate(()=>window.generalRange.save());
  await clean(page);
  if(mode==="shared"){
   expect(await page.evaluate(()=>window.generalRange.rejectOriginal())).toBe(true);
   await reloadInstalledEditor(page,mode);
   expect(await page.evaluate(()=>window.generalRange.a.checkpointJson())).toBe(durableAfterEdits);
   expect(await document(page)).toBe(before);
   await clean(page);
  }
 });
 test(`${mode} ${natural?"natural":"explicit"} partially selected caption and table survive native input`,async({page})=>{
  await ready(page,mode,natural);const before=await document(page);await nativeRange(page,false,true);await page.keyboard.type("Q");const after=await document(page);expect(after).not.toBe(before);await expect(page.locator('#a [data-rich-image="img"]')).toHaveCount(1);await expect(page.locator('#a [data-rich-text="caption"]')).toContainText("xQ");await expect(page.locator('#a [data-rich-table="t"]')).toHaveCount(1);const saved=await page.evaluate(()=>window.generalRange.save());await page.reload();await expect(page.locator("#ready")).toHaveText("Ready",{timeout:startupMs});expect(await page.evaluate(()=>window.generalRange.a.checkpointJson())).toBe(saved);await history(page);expect(await document(page)).toBe(before);await history(page,true);expect(await document(page)).toBe(after);await clean(page);
 });
 test(`${mode} ${natural?"natural":"explicit"} React general mode retains one owner on rerender and exact reload history`,async({page})=>{
  await ready(page,mode,natural,"&react=1");const before=await document(page);await nativeRange(page);
  const units=await typeRange(page,natural),after=await document(page);
  expect(await page.evaluate(()=>window.generalRange.a.view().undoDepth)).toBe(units);
  await expect(page.locator('#a [data-rich-text="p-1-2"]')).toHaveText(natural?"aQY":"aQ");
  const saved=await page.evaluate(()=>{const t=window.generalRange;t.original=t.a;return t.save();});
  await page.locator("#rerender").click();await expect(page.locator("#count")).toHaveText("1");
  expect(await page.evaluate(()=>window.generalRange.a===window.generalRange.original&&window.generalRange.ready===1)).toBe(true);
  expect(await page.evaluate(()=>window.generalRange.a.checkpointJson())).toBe(saved);
  await page.reload();await expect(page.locator("#ready")).toHaveText("Ready",{timeout:startupMs});
  expect(await page.evaluate(()=>window.generalRange.a.checkpointJson())).toBe(saved);
  await history(page,false,units);expect(await document(page)).toBe(before);
  await history(page,true,units);expect(await document(page)).toBe(after);await clean(page);
 });
}

for(const mode of ["local","shared"])for(const backward of [false,true]){
 test(`${mode} ${backward?"backward":"forward"} general heading and paragraph convert covered prose as one unit`,async({page})=>{
  await ready(page,mode,false,"&block-kinds=1");
  const read=()=>page.evaluate(()=>window.generalRange.a.view());
  const selection=await page.evaluate(backward=>{
   const owner=window.generalRange;
   const selected=backward?owner.range("code",10,"z-intro",0):owner.range("z-intro",0,"code",10);
   owner.select(selected);
   return selected;
  },backward);
  const before=await read();
  expect(before.selection).toEqual(selection);
  const expected=JSON.parse(before.documentJson);
  // This fixture selects from the first prose through the code block. Its image caption,
  // hidden table, and structural atoms must retain their original data and ancestry.
  const convert=(node,parent)=>{
   if(node.kind!=="element")return;
   if(node.type==="breditor/paragraph"&&parent?.type!=="breditor/image"){
    node.type="breditor/heading";
    node.properties["breditor/level"]=2;
   }
   node.children.forEach(child=>convert(child,node));
  };
  convert(expected.root);
  const heading=page.getByRole("button",{name:/^(Heading 2|H2)$/u});
  await expect(heading).toBeEnabled();
  await heading.click();
  const asHeadings=await read();
  expect(JSON.parse(asHeadings.documentJson)).toEqual(expected);
  expect(asHeadings.selection).toEqual(selection);
  expect([asHeadings.undoDepth,asHeadings.redoDepth]).toEqual([1,0]);
  const paragraph=page.getByRole("button",{name:"Paragraph",exact:true});
  await paragraph.click();
  const asParagraphs=await read();
  expect(asParagraphs).toMatchObject({documentJson:before.documentJson,selection,undoDepth:2,redoDepth:0});

  await history(page);
  const beforeSave=await read();
  expect(JSON.parse(beforeSave.documentJson)).toEqual(expected);
  expect(beforeSave).toMatchObject({selection,undoDepth:1,redoDepth:1});
  const saved=await page.evaluate(()=>window.generalRange.save());
  await reloadInstalledEditor(page,mode);
  expect(await page.evaluate(()=>window.generalRange.a.checkpointJson())).toBe(saved);
  await history(page);
  expect(await read()).toMatchObject({documentJson:before.documentJson,selection,undoDepth:0,redoDepth:2});
  await history(page,true,2);
  expect(await read()).toMatchObject({documentJson:asParagraphs.documentJson,selection,undoDepth:2,redoDepth:0});
  await clean(page);
 });
}

for(const language of [1,2,3,4,5,6]){
 test(`shared V${language} aborting the general range upgrade keeps the original journal; rollback restores it exactly`,async({page})=>{
  // An original-range store reopened with rangeEditing general-v1 is upgraded once, transactionally.
  await page.goto("/shared-session.html");await expect(page.locator("#ready")).toHaveText("Ready",{timeout:startupMs});
  const result=await page.evaluate(async richLanguage=>{
   const t=window.durableSdk,host=document.querySelector("#a"),peerHost=document.querySelector("#b");
   const database=`aborted-range-upgrade-${richLanguage}`;
   const options={host,database,room:"upgrade-room",writer:"101",richLanguage,history:"explicit",
    initial:{kind:"empty",blockId:"p"},onError:error=>t.errors.push(String(error))};
   const resume={...options,initial:{kind:"resume"}},general={...resume,rangeEditing:"general-v1"};
   const read=()=>new Promise((resolve,reject)=>{
    const request=indexedDB.open(database,1);
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
     const db=request.result,tx=db.transaction("journals","readonly");
     const stored=tx.objectStore("journals").get([options.room,options.writer]);
     tx.oncomplete=()=>{db.close();resolve(stored.result);};
     tx.onabort=()=>{db.close();reject(tx.error);};
    };
   });
   await Promise.all([t.a.close(),t.b.close()]);
   const source=await t.openSharedEditor(options);
   const peer=await t.openSharedEditor({...options,host:peerHost,database:`${database}-peer`,writer:"202",
    initial:{kind:"frame",frame:source.core.updateFrame()}});
   source.select(t.range("p",0));source.core.type("Legacy edit ");
   peer.select(t.range("p",0));peer.core.type("Peer edit ");
   await source.core.receiveFrame(peer.core.updateFrame());
   const edited=source.view().documentJson;
   source.core.undo();
   const legacy=source.checkpointJson(),undone=source.view().documentJson;
   await Promise.all([source.close(),peer.close()]);
   const storedLegacy=await read();

   // The first general write commits its request, then its transaction aborts.
   const sentinel=document.createElement("button"),put=IDBObjectStore.prototype.put;
   host.replaceChildren(sentinel);
   let aborted=0,failure;
   IDBObjectStore.prototype.put=function(value,key){
    const request=put.call(this,value,key),tx=this.transaction;
    if(tx.db.name===database&&this.name==="journals"&&value?.format==="breditor/shared-general-checkpoint-record"){
     request.addEventListener("success",()=>{tx.abort();aborted++;},{once:true});
    }
    return request;
   };
   try{const unexpected=await t.openSharedEditor({...general,onError:()=>{}});await unexpected.close();}
   catch(error){failure=error.code;}
   finally{IDBObjectStore.prototype.put=put;}
   const keptHost=host.firstChild===sentinel,keptRecord=JSON.stringify(await read())===JSON.stringify(storedLegacy);

   const original=await t.openSharedEditor(resume);
   const reopenedOriginal=original.checkpointJson()===legacy&&original.view().redoDepth===1&&original.rangePolicy?.()!=="general-v1";
   await original.close();
   const upgraded=await t.openSharedEditor(general);
   const policy=upgraded.rangePolicy?.();
   const retainedRedo=upgraded.view().redoDepth===1&&upgraded.view().documentJson===undone;
   upgraded.core.redo();const exactRedo=upgraded.view().documentJson===edited;
   upgraded.core.undo();const exactUndo=upgraded.view().documentJson===undone;
   const upgradedCheckpoint=upgraded.checkpointJson();
   await upgraded.close();
   let refused;
   try{const unexpected=await t.openSharedEditor(resume);await unexpected.close();}catch(error){refused=error.code;}
   const storedGeneral=await read(),reopened=await t.openSharedEditor(general);
   const exactUpgrade=reopened.checkpointJson()===upgradedCheckpoint&&storedGeneral.format==="breditor/shared-general-checkpoint-record";
   await reopened.close();
   // Rollback: the saved original checkpoint restores into a fresh database without the opt-in.
   const rollback=await t.openSharedEditor({...options,database:`${database}-original-restore`,initial:{kind:"checkpoint",checkpointJson:legacy}});
   const exactRollback=rollback.checkpointJson()===legacy&&rollback.view().redoDepth===1;
   rollback.core.redo();const rollbackRedo=rollback.view().documentJson===edited;
   await rollback.close();
   return {aborted,failure,keptHost,keptRecord,reopenedOriginal,policy,retainedRedo,exactRedo,exactUndo,refused,exactUpgrade,
    exactRollback,rollbackRedo,
    // An original record carries no general format marker.
    storedOriginal:storedLegacy?.format??null,
    peer:undone.includes("Peer edit ")&&!undone.includes("Legacy edit "),errors:t.errors};
  },language);
  expect(result).toEqual({aborted:1,failure:"session_write",keptHost:true,keptRecord:true,reopenedOriginal:true,policy:"general-v1",
   retainedRedo:true,exactRedo:true,exactUndo:true,refused:"session_range",exactUpgrade:true,
   exactRollback:true,rollbackRedo:true,storedOriginal:null,peer:true,errors:[]});
 });
}

