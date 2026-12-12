import {test,expect} from "@playwright/test";
// Each test starts a fresh browser context that loads the Wasm runtime cold. On a contended
// runner a cold Firefox navigation took 3-8.5 s with no page error, beyond the default 5 s.
const coldStartupMs=30_000;
async function ready(page,path="/shared-session.html"){await page.goto(path);await expect(page.locator("#ready")).toHaveText("Ready",{timeout:coldStartupMs});}

test("installed durable SDK restores exact mixed-content and selective peer history after close and page reload",async({page})=>{
 await ready(page);await page.evaluate(()=>{const t=window.durableSdk;t.a.select(t.range("deep-head",0));t.a.focus();});await page.keyboard.type("Local ");
 await page.evaluate(()=>{const t=window.durableSdk;t.b.select(t.range("caption",0));t.b.focus();});await page.keyboard.type("Peer ");
 const saved=await page.evaluate(async()=>{
  const {a,b,sync,range}=window.durableSdk;
  await sync();
  a.select(range("p",0,1));
  const after=a.view().documentJson;
  a.core.undo();
  if(!a.view().documentJson.includes("Peer "))throw Error("Undo lost peer caption");
  a.core.redo();
  if(a.view().documentJson!==after)throw Error("Selective Redo differs");
  await Promise.all([a.flush(),b.flush()]);
  const result={checkpoint:a.checkpointJson(),document:after,capacity:a.core.documentHistoryCapacity()};
  await Promise.all([a.close(),b.close()]);
  return result;
 });
 expect(saved.capacity.checkpointBytes.used).toBe(Buffer.byteLength(saved.checkpoint));
 expect(saved.capacity.activeEntries.used).toBeGreaterThan(0);
 expect(saved.capacity.generationFiles).toBeNull();
 await page.reload();await expect(page.locator("#ready")).toHaveText("Ready");
 expect(await page.evaluate(()=>{
  const {a}=window.durableSdk;
  return {recovered:a.recovered,checkpoint:a.checkpointJson(),document:a.view().documentJson,capacity:a.core.documentHistoryCapacity()};
 })).toEqual({recovered:true,...saved});
 await expect(page.locator("#a ul ul")).toHaveText("Local Nested idea");await expect(page.locator("#a table")).toHaveCount(1);
 const future=await page.evaluate(async()=>{const t=window.durableSdk;t.a.core.undo();const kept=t.a.view().documentJson.includes("Peer ");t.a.core.redo();await t.sync();await t.a.flush();return {kept,exact:t.a.view().documentJson,errors:t.errors};});expect(future).toEqual({kept:true,exact:saved.document,errors:[]});
});

test("installed durable SDK excludes duplicate writers and rolls back a cancelled render without freeing its saved history",async({page})=>{
 const rounds=Number(process.env.BREDITOR_CANCEL_ROUNDS??"1");if(!Number.isSafeInteger(rounds)||rounds<1||rounds>100)throw Error("BREDITOR_CANCEL_ROUNDS must be between 1 and 100");
 await ready(page);const result=await page.evaluate(async rounds=>{
  const t=window.durableSdk,host=document.createElement("main"),original=document.createElement("button");host.append(original);document.body.append(host);let duplicate;
  try{await t.openSharedEditor({...t.options,database:"different-store",host});}catch(error){duplicate=error.code;}
  const checkpoint=t.a.checkpointJson();await t.a.close();let cancelled;
  for(let round=0;round<rounds;round++){
   const abort=new AbortController();let abortCalls=0;
   try{await t.openSharedEditor({...t.options,host,signal:abort.signal,resolveAsset:()=>{abortCalls++;abort.abort();return undefined;}});cancelled="unexpected success";}catch(error){cancelled=error.name==="AbortError"?error.name:JSON.stringify({name:error.name,message:error.message,stack:String(error.stack).slice(0,4096),cause:error.cause,round,abortCalls,aborted:abort.signal.aborted,throwIfAborted:typeof abort.signal.throwIfAborted});}
   if(cancelled!=="AbortError")break;
   if(host.firstChild!==original)throw Error("Cancelled mount lost the original host children");
  }
  const kept=host.firstChild===original,reopened=await t.openSharedEditor({...t.options,host}),exact=reopened.checkpointJson()===checkpoint;await reopened.close();host.remove();return {duplicate,cancelled,kept,exact};
 },rounds);expect(result).toEqual({duplicate:"writer_in_use",cancelled:"AbortError",kept:true,exact:true});
});

test("installed durable SDK cancels an opening at any point without a stray error, lost host or held writer",async({page})=>{
 // Abort points sweep the whole opening: runtime start, durable storage, restore, mount and the
 // moment after mount. Every attempt must end as an AbortError or a complete editor.
 const rounds=Number(process.env.BREDITOR_CANCEL_SWEEP_ROUNDS??"2");if(!Number.isSafeInteger(rounds)||rounds<1||rounds>50)throw Error("BREDITOR_CANCEL_SWEEP_ROUNDS must be between 1 and 50");
 await ready(page,"/shared-session.html?mount=manual");
 const result=await page.evaluate(async rounds=>{
  const {options,openSharedEditor,errors}=window.durableSdk,stray=[];
  const onError=event=>stray.push(`error ${event.message}`),onRejection=event=>stray.push(`unhandledrejection ${event.reason?.name}: ${event.reason?.message}`);
  addEventListener("error",onError);addEventListener("unhandledrejection",onRejection);
  const freshHost=()=>{const host=document.createElement("main"),original=document.createElement("button");host.append(original);document.body.append(host);return {host,original};};
  const initial=freshHost(),first=await openSharedEditor({...options,host:initial.host});const checkpoint=first.checkpointJson();await first.close();initial.host.remove();
  const delays=["sync","microtask",0,1,2,3,5,8,12,20,30,50,80,120,200],outcomes={},unexpected=[];
  for(let round=0;round<rounds;round++)for(const delay of delays){
   const abort=new AbortController(),{host,original}=freshHost();
   if(delay==="sync")abort.abort();else if(delay==="microtask")queueMicrotask(()=>abort.abort());else setTimeout(()=>abort.abort(),delay);
   let outcome;
   try{
    const editor=await openSharedEditor({...options,host,signal:abort.signal});
    outcome="opened";
    if(editor.checkpointJson()!==checkpoint)unexpected.push({delay,round,problem:"opened a different checkpoint"});
    await editor.close();
   }catch(error){
    outcome=error?.name==="AbortError"?"aborted":"failed";
    if(outcome==="failed")unexpected.push({delay,round,name:error?.name,code:error?.code,message:String(error?.message),stack:String(error?.stack).slice(0,2048),cause:String(error?.cause)});
   }
   await new Promise(resolve=>setTimeout(resolve,0));
   // An abandoned opening leaves the host exactly as it found it.
   if(outcome==="aborted"&&(host.firstChild!==original||host.childNodes.length!==1||host.hasAttribute("data-breditor-shared")))unexpected.push({delay,round,outcome,problem:"host not restored"});
   host.remove();
   outcomes[`${delay}`]=(outcomes[`${delay}`]??"")+outcome[0];
  }
  // Any opening that lost the race released its writer and left the journal exact.
  await new Promise(resolve=>setTimeout(resolve,250));
  const last=freshHost(),reopened=await openSharedEditor({...options,host:last.host}),exact=reopened.checkpointJson()===checkpoint;await reopened.close();last.host.remove();
  removeEventListener("error",onError);removeEventListener("unhandledrejection",onRejection);
  return {outcomes,unexpected,stray,errors,exact,aborted:Object.values(outcomes).join("").split("").filter(c=>c==="a").length};
 },rounds);
 console.log(`CANCEL-SWEEP ${JSON.stringify(result.outcomes)}`);
 expect({unexpected:result.unexpected,stray:result.stray,errors:result.errors,exact:result.exact}).toEqual({unexpected:[],stray:[],errors:[],exact:true});
 // The sweep must actually cancel openings at their beginning, not only complete them.
 expect(result.outcomes.sync).toMatch(/^a+$/);
 expect(result.aborted).toBeGreaterThan(rounds*2);
});

test("a shared SDK writer lease crosses browser tabs and releases after tab close",async({page,context})=>{
 const successor=await context.newPage(),manual="/shared-session.html?mount=manual";
 const surface=tab=>tab.locator("#a").getByRole("textbox",{name:"Shared rich text editor",exact:true});
 const snapshot=tab=>tab.evaluate(()=>{
  const {a,errors}=window.durableSdk;
  const {documentJson,selection,undoDepth,redoDepth}=a.view();
  return {checkpoint:a.checkpointJson(),documentJson,selection,undoDepth,redoDepth,errors};
 });
 async function reopen(tab){
  await expect.poll(()=>tab.evaluate(async()=>{
   const t=window.durableSdk;
   try{
    t.a=await t.openSharedEditor({...t.options,host:document.querySelector("#a")});
    return "opened";
   }catch(error){
    if(error.code!=="writer_in_use")throw error;
    return error.code;
   }
  })).toBe("opened");
  expect(await tab.evaluate(()=>window.durableSdk.a.recovered)).toBe(true);
 }

 await ready(page);
 const redoDocument=await page.evaluate(async()=>{
  const {a,b,sync,range}=window.durableSdk;
  a.core.dispatch({commands:[{kind:"insert_text",data:{block:"deep-head",offset:0,text:"Local "}}]});
  b.core.dispatch({commands:[{kind:"insert_text",data:{block:"caption",offset:0,text:"Peer "}}]});
  await sync();
  a.core.dispatch({commands:[{kind:"insert_text",data:{block:"p",offset:0,text:"Draft "}}]});
  const redoDocument=a.view().documentJson;
  a.core.undo();
  a.select(range("p",0,1));
  await a.flush();
  return redoDocument;
 });
 const saved=await snapshot(page);
 expect(saved).toMatchObject({undoDepth:1,redoDepth:1,errors:[]});
 expect(saved.documentJson).toContain("Local Nested idea");
 expect(saved.documentJson).toContain("Peer ");
 expect(saved.documentJson).not.toContain("Draft ");
 expect(redoDocument).not.toBe(saved.documentJson);

 await ready(successor,manual);
 expect(await successor.evaluate(async()=>{
  const {options,openSharedEditor,errors}=window.durableSdk,host=document.querySelector("#a");
  const marker=document.createElement("p");
  host.append(marker);
  const attempts=[];
  for(const database of [options.database,`another-${options.database}`]){
   try{
    const editor=await openSharedEditor({...options,database,host});
    await editor.discardAndClose();
    attempts.push("opened");
   }catch(error){
    if(error.code!=="writer_in_use")throw error;
    attempts.push(error.code);
   }
  }
  return {attempts,hostIntact:host.firstChild===marker,errors};
 })).toEqual({attempts:["writer_in_use","writer_in_use"],hostIntact:true,errors:[]});
 await expect(surface(successor)).toHaveCount(0);
 expect(await snapshot(page)).toEqual(saved);

 // Release the actual browser tab without invoking the owner's graceful close.
 await page.close();
 await reopen(successor);
 await expect(surface(successor)).toBeVisible();
 expect(await snapshot(successor)).toEqual(saved);

 await successor.bringToFront();
 await successor.evaluate(()=>window.durableSdk.a.focus());
 await successor.keyboard.press("Control+z");
 const undone=await snapshot(successor);
 expect(undone).toMatchObject({undoDepth:0,redoDepth:2,errors:[]});
 expect(undone.documentJson).toContain("Nested idea");
 expect(undone.documentJson).not.toContain("Local Nested idea");
 expect(undone.documentJson).toContain("Peer ");
 await successor.keyboard.press("Control+Shift+z");
 expect((await snapshot(successor)).documentJson).toBe(saved.documentJson);
 await successor.keyboard.press("Control+Shift+z");
 const redone=await snapshot(successor);
 expect(redone).toMatchObject({documentJson:redoDocument,undoDepth:2,redoDepth:0,errors:[]});
 await successor.evaluate(()=>window.durableSdk.a.flush());

 await successor.reload();
 await expect(successor.locator("#ready")).toHaveText("Ready");
 await reopen(successor);
 // The reload can leave browser focus on the remounted surface, which places a caret at the document start. That
 // UI selection, and the extra publication that saving it adds, are incidental; the recovered document,
 // history and journal must still be exact.
 const withoutSelection=state=>{const checkpoint=JSON.parse(state.checkpoint);if(checkpoint.ui)checkpoint.ui.selection=null;delete checkpoint.publication;return {...state,selection:null,checkpoint:JSON.stringify(checkpoint)};};
 expect(withoutSelection(await snapshot(successor))).toEqual(withoutSelection(redone));
 await successor.evaluate(()=>window.durableSdk.a.close());
});

test("installed durable close seals publications and retains a failed save until exact recovery succeeds",async({page})=>{
 await ready(page);const result=await page.evaluate(async()=>{
  const t=window.durableSdk,put=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(){throw new DOMException("Expected quota failure","QuotaExceededError");};
  let failed=false,mutating,duplicate;let checkpoint;
  try{
   t.a.select(t.range("p",0));t.a.core.type("Unsaved ");checkpoint=t.a.checkpointJson();try{await t.a.close();}catch{failed=true;}
   try{t.a.core.type("Must reject");}catch(error){mutating=error.code;}
   const host=document.createElement("main");try{await t.openSharedEditor({...t.options,host,database:"other-store"});}catch(error){duplicate=error.code;}
  }finally{IDBObjectStore.prototype.put=put;}
  const retained=t.a.checkpointJson()===checkpoint;await t.a.close();const reopened=await t.openSharedEditor({...t.options,host:document.querySelector("#a")});const exact=reopened.checkpointJson()===checkpoint,recovered=reopened.recovered;await reopened.close();return {failed,mutating,duplicate,retained,exact,recovered,surfaces:document.querySelectorAll("#a [role=textbox]").length};
 });expect(result).toEqual({failed:true,mutating:"retired",duplicate:"writer_in_use",retained:true,exact:true,recovered:true,surfaces:0});
});

test("closing a held shared writer rejects queued remote admission and recovery can receive it later",async({page})=>{
 await ready(page);const result=await page.evaluate(async()=>{
  const t=window.durableSdk,release=t.a.core.holdRemotes();t.b.core.dispatch({commands:[{kind:"insert_text",data:{block:"caption",offset:0,text:"Deferred peer "}}]});
  const frame=t.b.core.updateFrame(),pending=t.a.core.receiveFrame(frame).then(()=>"unexpected admission",error=>error.code),checkpoint=t.a.checkpointJson();await t.a.close();release();const reason=await pending;
  const reopened=await t.openSharedEditor({...t.options,host:document.querySelector("#a")}),exact=reopened.checkpointJson()===checkpoint;await reopened.core.receiveFrame(frame);const kept=reopened.view().documentJson.includes("Deferred peer ");await reopened.close();return {reason,exact,kept};
 });expect(result).toEqual({reason:"retired",exact:true,kept:true});
});

test("a real IndexedDB upgrade retains the unsaved retired journal for explicit recovery in a new store",async({page})=>{
 await ready(page);const result=await page.evaluate(async()=>{
  const t=window.durableSdk,put=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(){throw new DOMException("Expected quota failure","QuotaExceededError");};
  t.a.select(t.range("p",0));t.a.core.type("Before upgrade ");try{await t.a.flush();}catch{}
  const checkpoint=t.a.checkpointJson();IDBObjectStore.prototype.put=put;
  const upgraded=await new Promise((resolve,reject)=>{const request=indexedDB.open(t.options.database,2);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});upgraded.close();
  let retired,duplicate;try{t.a.core.type("Must reject");}catch(error){retired=error.code;}
  const host=document.createElement("main");try{await t.openSharedEditor({...t.options,database:"other-db",host});}catch(error){duplicate=error.code;}
  const exact=t.a.checkpointJson()===checkpoint,status=t.a.state().status;await t.a.discardAndClose();
  const restored=await t.openSharedEditor({...t.options,host:document.querySelector("#a"),database:"explicit-upgrade-recovery",initial:{kind:"checkpoint",checkpointJson:checkpoint}}),recovered=restored.checkpointJson()===checkpoint;await restored.close();return {retired,duplicate,exact,status,recovered};
 });expect(result).toEqual({retired:"retired",duplicate:"writer_in_use",exact:true,status:"failed",recovered:true});
});

test("installed shared React owns one durable writer across renders key changes unmount and real reload",async({page})=>{
 const requests=[];page.on("request",request=>requests.push(request.url()));await ready(page,"/shared-react.html");await page.evaluate(()=>{const t=window.sharedReactSdk;t.original=t.ref.current.getEditor();t.ref.current.focus();});await page.keyboard.type("Durable ");
 const checkpoint=await page.evaluate(()=>window.sharedReactSdk.ref.current.checkpointJson());await page.locator("#rerender").click();await expect(page.locator("#render-count")).toHaveText("1");expect(await page.evaluate(()=>({same:window.sharedReactSdk.original===window.sharedReactSdk.ref.current.getEditor(),checkpoint:window.sharedReactSdk.ref.current.checkpointJson()}))).toEqual({same:true,checkpoint});
 await page.evaluate(()=>window.sharedReactSdk.ref.current.focus());await page.keyboard.type("React");expect(await page.evaluate(()=>window.sharedReactSdk.lastCallback)).toBe(1);await page.locator("#switch").click();await expect.poll(()=>page.evaluate(()=>window.sharedReactSdk.ready)).toBe(2);await expect(page.locator('[data-rich-text="react-p"]')).toHaveText("Durable React");expect(await page.evaluate(()=>window.sharedReactSdk.ref.current.getEditor().recovered)).toBe(true);
 const exact=await page.evaluate(async()=>{const editor=window.sharedReactSdk.ref.current.getEditor();await editor.flush();return editor.checkpointJson();});await page.reload();await expect(page.locator("#ready")).toHaveText("Ready");expect(await page.evaluate(()=>window.sharedReactSdk.ref.current.checkpointJson())).toBe(exact);
 await page.evaluate(()=>{window.sharedReactSdk.last=window.sharedReactSdk.ref.current.getEditor();});await page.locator("#toggle").click();await expect(page.locator('[role="textbox"]')).toHaveCount(0);await expect.poll(()=>page.evaluate(()=>window.sharedReactSdk.last.state().status)).toBe("closed");await page.locator("#toggle").click();await expect.poll(()=>page.evaluate(()=>window.sharedReactSdk.ready)).toBe(2);await expect(page.locator('[data-rich-text="react-p"]')).toHaveText("Durable React");expect(await page.evaluate(()=>({errors:window.sharedReactSdk.errors,closeErrors:window.sharedReactSdk.closeErrors}))).toEqual({errors:[],closeErrors:[]});expect(requests.some(url=>/breditor_wasm_bg.*\.wasm/.test(url))).toBe(false);
});

test("installed shared React hands off quota-failed retirement and retries without losing its old journal",async({page})=>{
 await ready(page,"/shared-react.html");await page.evaluate(()=>{const t=window.sharedReactSdk;t.put=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(){throw new DOMException("Expected quota failure","QuotaExceededError");};t.ref.current.focus();});await page.keyboard.type("Keep me");
 const checkpoint=await page.evaluate(()=>window.sharedReactSdk.ref.current.checkpointJson());await page.locator("#switch").click();await expect(page.getByRole("alert")).toBeVisible();expect(await page.evaluate(()=>({checkpoint:window.sharedReactSdk.ref.current.checkpointJson(),recoveries:window.sharedReactSdk.recoveries.length>0,ready:window.sharedReactSdk.ready}))).toEqual({checkpoint,recoveries:true,ready:1});
 await page.evaluate(()=>{IDBObjectStore.prototype.put=window.sharedReactSdk.put;});await page.getByRole("button",{name:"Retry",exact:true}).click();await expect.poll(()=>page.evaluate(()=>window.sharedReactSdk.ready)).toBe(2);await expect(page.locator('[data-rich-text="react-p"]')).toHaveText("Keep me");expect(await page.evaluate(()=>window.sharedReactSdk.ref.current.checkpointJson())).toBe(checkpoint);
});

test("unmount during shared React Wasm initialization never leases or announces a late writer",async({page})=>{
 let release;const gate=new Promise(resolve=>{release=resolve;}),requests=[];await page.route(/breditor_shared_bg.*\.wasm$/,async route=>{requests.push(route.request().url());await gate;await route.continue();});
 try{
  await page.goto("/shared-react.html");await expect.poll(()=>requests.length).toBe(1);await page.locator("#toggle").click();release();await expect(page.locator('[role="textbox"]')).toHaveCount(0);expect(await page.evaluate(()=>window.sharedReactSdk.ready)).toBe(0);
  await page.locator("#toggle").click();await expect(page.locator("#ready")).toHaveText("Ready");expect(await page.evaluate(()=>({ready:window.sharedReactSdk.ready,closeErrors:window.sharedReactSdk.closeErrors,errors:window.sharedReactSdk.errors}))).toEqual({ready:1,closeErrors:[],errors:[]});expect(requests).toHaveLength(1);
 }finally{release();}
});
