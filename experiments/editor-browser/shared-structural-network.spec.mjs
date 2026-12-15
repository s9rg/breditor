import {chromium,firefox,webkit,test,expect} from "@playwright/test";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {cpus,release,totalmem} from "node:os";
import {createRelay} from "../shared-browser/relay-fixture.mjs";
import {fourPeerRelayAccounts as fourPeerAccounts,fourPeerRelayCases,fourPeerRelayMeasurement,relayRasterWorkload} from "./relay-raster-workload.mjs";
let relay,bootstrap,other;
const expiredRasterTest="restores an offline image after relay retention with one exact re-upload";
const {single:fourPeerTest,mixed:mixedFourPeerTest}=fourPeerRelayCases;
const socketSource=readFileSync(new URL("../shared-browser/socket-fixture.mjs",import.meta.url),"utf8");
async function route(page){await page.route("**/relay-bootstrap.json",r=>r.fulfill({status:200,contentType:"application/json",body:JSON.stringify(bootstrap)}));}
async function ready(page){await expect(page.locator("#ready")).toHaveText("Ready");await expect.poll(()=>page.evaluate(()=>Object.values(window.sharedV2Network.peers).every(p=>p.sync.state().status==="ready"))).toBe(true);}
async function same(page){await expect.poll(()=>page.evaluate(()=>{const {a,b}=window.sharedV2Network.peers;return a.session.view().documentJson===b.session.view().documentJson;})).toBe(true);}
async function typeHistoryUnits(page,text,delay=0){
 await page.evaluate(()=>{
  const peer=window.sharedV2Network.peers.a,core=peer.session.core,original=core.typeUser,clocks=[];
  peer.typingObservation={clocks,original};
  core.typeUser=(...args)=>{clocks.push(args[1]);return original.apply(core,args);};
 });
 await page.keyboard.type(text,{delay});
 const clocks=await page.evaluate(()=>{
  const peer=window.sharedV2Network.peers.a,{clocks,original}=peer.typingObservation;
  peer.session.core.typeUser=original;
  delete peer.typingObservation;
  return clocks;
 });
 await test.info().attach(`network-typing-clock-${text}`,{body:JSON.stringify(clocks),contentType:"application/json"});
 expect(clocks).toHaveLength(2);
 // Browser dispatch can take longer than the native grouping window under load.
 const gap=BigInt(clocks[1])-BigInt(clocks[0]);
 expect(gap).toBeGreaterThanOrEqual(0n);
 return gap<=750n?1:2;
}
const coldPeerStartupMs=30_000,closeBudgetMs=25_000;
test.beforeEach(async({page},testInfo)=>{
 await page.goto("/shared-structural.html");await expect(page.locator("#ready")).toHaveText("Ready");
 const input=await page.evaluate(()=>({configuration:JSON.stringify(window.sharedV2.configuration),input:window.sharedV2.documentJson,origin:location.origin,richLanguage:2,standardInline:true}));
 const principals=[fourPeerTest,mixedFourPeerTest].includes(testInfo.title)?fourPeerAccounts:["alice","bob"];
 relay=await createRelay({...input,assetRetention:testInfo.title===expiredRasterTest,additionalPrincipals:principals.slice(2)});
 await page.addScriptTag({type:"module",content:socketSource});await page.waitForFunction(()=>window.relaySocketFixture);
 await page.evaluate(async({url,tokens,principals})=>{const admin=await window.relaySocketFixture.connect(url,"owner",tokens.owner);try{for(const principal of principals){const r=await admin.request({kind:"grant",principal,role:"editor"});if(r.kind!=="granted")throw Error(`Provisioning failed for ${principal}`);}}finally{await admin.close();}},{url:relay.url,tokens:relay.tokens,principals});
 bootstrap={url:relay.url,tokens:Object.fromEntries(principals.map(principal=>[principal,relay.tokens[principal]]))};
 await route(page);
});
test.afterEach(async({page},testInfo)=>{
 // Preserve replayable fixture journals before teardown if a network/history
 // assertion fails; a trace alone does not retain the native replay input.
 if(testInfo.status!==testInfo.expectedStatus&&!page.isClosed()){
  const state=await page.evaluate(()=>{
   const crash=window.sharedCrashRecovery;
   if(crash)return {events:crash.events,errors:crash.errors,recovery:crash.session.recovery(),relay:crash.session.relay()?.state()};
   const t=window.sharedV2Network;if(!t)return null;
   return {errors:t.errors,peers:Object.fromEntries(Object.entries(t.peers).map(([key,p])=>[key,{checkpoint:p.session.checkpointJson(),view:p.session.view(),frame:p.session.core.updateFrame(),sync:p.sync.state()}]))};
  }).catch(error=>({diagnosticError:String(error)}));
  if(state)await testInfo.attach("native-network-fixture-state",{body:JSON.stringify(state),contentType:"application/json"});
 }
 await other?.close();other=undefined;await relay?.dispose();relay=undefined;
});

async function openCrashEditor(page,path="/shared-crash-recovery.html"){
 await page.goto(path);
 await expect(page.locator("#ready")).toHaveText("Ready");
 await expect.poll(()=>page.evaluate(()=>window.sharedCrashRecovery.session.relay().state().status)).toBe("ready");
}

async function saveCrashEditorEdit(page){
 await page.evaluate(()=>{
  const {session,range}=window.sharedCrashRecovery;
  session.select(range("caption",1));
  session.focus();
 });
 await page.keyboard.type("A");
 await expect(page.locator('[data-rich-text="caption"]')).toHaveText("xAy🙂");
 return page.evaluate(async()=>{
  const t=window.sharedCrashRecovery,{session}=t;
  session.closeTypingGroup();
  await session.flush();
  const checkpoint=session.checkpointJson();
  t.beforeCrash={session,core:session.core,relay:session.relay(),surface:session.surface,checkpoint};
  return {checkpoint,relay:session.relay().state(),save:session.state()};
 });
}

test("shared watchdog restores a journaled offline edit and sends it once to an independent peer",async({page,browser})=>{
 await openCrashEditor(page);
 other=await browser.newContext();
 const peer=await other.newPage();
 await route(peer);
 await peer.goto(new URL("/shared-structural-network.html?peer=bob",page.url()).href);
 await ready(peer);

 await relay.offline();
 await expect.poll(()=>page.evaluate(()=>window.sharedCrashRecovery.session.relay().state().status)).not.toBe("ready");
 await expect(peer.locator('[data-rich-text="caption"]')).toHaveText("xy🙂");
 await page.bringToFront();
 const saved=await saveCrashEditorEdit(page);
 expect(saved.save.status).toBe("saved");
 expect(saved.relay.pending).toBe(true);
 expect(BigInt(saved.relay.localThrough)).toBeGreaterThan(BigInt(saved.relay.serverThrough??"0"));

 const host=page.locator("#editor");
 await expect.poll(()=>host.evaluate(element=>element.contains(document.activeElement))).toBe(true);
 await page.evaluate(()=>window.sharedCrashRecovery.armInputTrap());
 await page.keyboard.type("!");
 await expect.poll(()=>page.evaluate(()=>window.sharedCrashRecovery.events.map(event=>event.event))).toEqual(["crash","closing","restarted"]);
 const recovered=await page.evaluate(()=>{
  const {session,beforeCrash,events}=window.sharedCrashRecovery;
  return {
   sameSession:session===beforeCrash.session,newCore:session.core!==beforeCrash.core,
   newRelay:session.relay()!==beforeCrash.relay,oldRelayStatus:beforeCrash.relay.state().status,
   oldSurfaceRemoved:!beforeCrash.surface.isConnected,
   recovered:session.recovered,exactCheckpoint:session.checkpointJson()===beforeCrash.checkpoint,recovery:session.recovery(),
   localThrough:session.relay().state().localThrough,events,
  };
 });
 expect(recovered).toMatchObject({
  sameSession:true,newCore:true,newRelay:true,oldRelayStatus:"closed",oldSurfaceRemoved:true,
  recovered:true,exactCheckpoint:true,localThrough:saved.relay.localThrough,
  recovery:{phase:"running",restarts:1,unconfirmedEdits:0},
  events:[
   {event:"crash",oldRelayDetached:true,frozen:true,diagnostic:{reason:"wasm-trap",errorName:"RuntimeError",source:"input",unconfirmedEdits:0}},
   {event:"closing"},
   {event:"restarted",diagnostic:{editsLost:0,restarts:1}},
  ],
 });
 await expect(host).not.toHaveAttribute("aria-busy","true");
 await expect.poll(()=>host.evaluate(element=>element.contains(document.activeElement))).toBe(true);
 await expect(page.locator('[data-rich-text="caption"]')).toHaveText("xAy🙂");
 await expect(peer.locator('[data-rich-text="caption"]')).toHaveText("xy🙂");

 expect(await relay.online()).toBe(relay.url);
 await ready(peer);
 await expect.poll(()=>page.evaluate(()=>window.sharedCrashRecovery.session.relay().state())).toMatchObject({
  status:"ready",pending:false,localThrough:saved.relay.localThrough,
  locallyDurableThrough:saved.relay.localThrough,serverThrough:saved.relay.localThrough,
 });
 await expect(peer.locator('[data-rich-text="caption"]')).toHaveText("xAy🙂");

 // Reconciliation after a reconnect must leave one server receipt and one typed edit.
 const receipt=await page.evaluate(async()=>{
  const relay=window.sharedCrashRecovery.session.relay();
  const previous=relay.state();
  relay.disconnect();
  await relay.connect();
  await relay.flush();
  const current=relay.state();
  return {
   valid:previous.serverReceiptSequence!==null&&previous.serverPrefixDigest!==null,
   sameReceipt:current.serverReceiptSequence===previous.serverReceiptSequence&&current.serverPrefixDigest===previous.serverPrefixDigest,
  };
 });
 expect(receipt).toEqual({valid:true,sameReceipt:true});
 await expect(peer.locator('[data-rich-text="caption"]')).toHaveText("xAy🙂");

 await peer.evaluate(async()=>{
  const {session,sync}=window.sharedV2Network.peers.b;
  session.execute({commands:[{kind:"insert_text",data:{block:"p",offset:0,text:"Peer "}}]});
  await sync.flush();
 });
 await expect(page.locator('[data-rich-text="p"]')).toHaveText("Peer a🙂b");
 for(const [command,caption] of [["undo","xy🙂"],["redo","xAy🙂"]]){
  await page.evaluate(async command=>{
   const {session}=window.sharedCrashRecovery;
   session.core[command]();
   await session.relay().flush();
  },command);
  await expect(peer.locator('[data-rich-text="caption"]')).toHaveText(caption);
  await expect(peer.locator('[data-rich-text="p"]')).toHaveText("Peer a🙂b");
 }
});

test("shared watchdog terminal discard releases the writer and preserves its journal for reload",async({page})=>{
 await openCrashEditor(page,"/shared-crash-recovery.html?exhaust-budget");
 await saveCrashEditorEdit(page);
 const saved=await page.evaluate(async()=>{
  const {session,armInputTrap}=window.sharedCrashRecovery;
  const relay=session.relay();
  await relay.flush();
  const {localThrough,serverThrough,serverPrefixDigest}=relay.state();
  // The relay's acknowledgment can append a journal entry after the edit's local save.
  relay.disconnect();
  await relay.waitForDisconnected();
  await session.flush();
  const checkpoint=session.checkpointJson();
  armInputTrap();
  return {checkpoint,localThrough,serverThrough,serverPrefixDigest};
 });
 expect(saved.serverThrough).toBe(saved.localThrough);
 expect(saved.serverPrefixDigest).toMatch(/^sha256:[a-f0-9]{64}$/u);
 await page.keyboard.type("!");
 await expect.poll(()=>page.evaluate(()=>window.sharedCrashRecovery.events.map(event=>event.event))).toEqual(["crash","closing","failed"]);
 await expect(page.locator("#editor")).toHaveAttribute("data-breditor-recovery","failed");
 expect(await page.evaluate(()=>{
  const {session,beforeCrash,events}=window.sharedCrashRecovery;
  return {recovery:session.recovery(),relay:beforeCrash.relay.state().status,failed:events.at(-1).diagnostic};
 })).toMatchObject({recovery:{phase:"failed",restarts:0},relay:"closed",failed:{failure:"budget",editsLost:0}});
 await page.evaluate(()=>window.sharedCrashRecovery.session.discardAndClose());
 await expect(page.locator("#editor")).toBeEmpty();
 await page.goto("/shared-crash-recovery.html?start-offline");
 await expect(page.locator("#ready")).toHaveText("Ready");
 const reopened=await page.evaluate(()=>{
  const {session}=window.sharedCrashRecovery;
  return {recovered:session.recovered,checkpoint:session.checkpointJson(),relay:session.relay().state().status};
 });
 expect(reopened.recovered).toBe(true);
 expect(reopened.relay).toBe("offline");
 const digest=checkpoint=>createHash("sha256").update(checkpoint).digest("hex");
 expect(digest(reopened.checkpoint)).toBe(digest(saved.checkpoint));
 await expect(page.locator('[data-rich-text="caption"]')).toHaveText("xAy🙂");
 await page.evaluate(()=>window.sharedCrashRecovery.session.relay().connect());
 await expect.poll(()=>page.evaluate(()=>window.sharedCrashRecovery.session.relay().state())).toMatchObject({
  status:"ready",pending:false,localThrough:saved.localThrough,
  serverThrough:saved.serverThrough,serverPrefixDigest:saved.serverPrefixDigest,
 });
});

test("V2 network shares offline task nesting code and media through real relay restart and exact client recovery",async({page,browser,browserName},testInfo)=>{
 await page.goto("/shared-structural-network.html");await ready(page);
 await page.evaluate(()=>{const {a,b}=window.sharedV2Network.peers;a.sync.disconnect();a.assets.setOnline(false);a.session.execute({commands:[{kind:"indent_task_items",data:{container:"tasks",first:"task-b",last:"task-b",new_nested:null}},{kind:"set_code_language",data:{block:"code",language:"TypeScript"}}]});b.session.execute({commands:[{kind:"set_task_checked",data:{block:"task-b",checked:true}},{kind:"insert_text",data:{block:"caption",offset:0,text:"Online peer "}},{kind:"resize_column",data:{block:"table-block",column:"c",width:330}}]});});
 await page.evaluate(async()=>{const t=window.sharedV2Network,canvas=document.createElement("canvas");canvas.width=1;canvas.height=1;canvas.getContext("2d").fillRect(0,0,1,1);const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));await t.files("a",[new File([blob],"offline.png",{type:"image/png"})]);await t.peers.a.session.flush();});
 await expect(page.locator('#b [data-rich-block="tasks"] > [data-rich-task]')).toHaveCount(2);
 const reconnectStarted=performance.now();
 await page.evaluate(async()=>{const t=window.sharedV2Network;t.peers.a.assets.setOnline(true);await t.peers.a.sync.connect();await Promise.all(Object.values(t.peers).map(p=>p.sync.flush()));await t.uploaded("a");});await ready(page);await same(page);await expect.poll(()=>page.locator('#b [data-rich-task="task-a"] figure img').evaluate(i=>i.naturalWidth)).toBe(1);
 const offlineReplayMs=performance.now()-reconnectStarted;
 const saved=await page.evaluate(async()=>{const t=window.sharedV2Network;await Promise.all(Object.values(t.peers).map(async p=>{await p.sync.flush();await p.session.flush();}));return {document:t.peers.a.session.view().documentJson,history:[t.peers.a.session.view().undoDepth,t.peers.b.session.view().undoDepth]};});expect(saved.history).toEqual([2,1]);
 await relay.offline();await expect.poll(()=>page.evaluate(()=>Object.values(window.sharedV2Network.peers).every(p=>["offline","connecting"].includes(p.sync.state().status)))).toBe(true);
 const restartStarted=performance.now();
 expect(await relay.online()).toBe(relay.url);await ready(page);await same(page);
 const relayRestartMs=performance.now()-restartStarted;
 await page.evaluate(()=>window.sharedV2Network.close());await page.reload();await ready(page);await same(page);expect(await page.evaluate(()=>{const t=window.sharedV2Network;return {document:t.peers.a.session.view().documentJson,history:[t.peers.a.session.view().undoDepth,t.peers.b.session.view().undoDepth],recovered:[t.peers.a.session.recovered,t.peers.b.session.recovered]};})).toEqual({...saved,recovered:[true,true]});
 await page.evaluate(async()=>{const p=window.sharedV2Network.peers.a;p.session.core.undo();await p.sync.flush();});await same(page);await expect(page.locator('#b [data-rich-task="task-a"] figure')).toHaveCount(0);await expect(page.locator('#b [data-rich-text="caption"]')).toHaveText("Online peer xy🙂");await expect(page.locator('#b [data-task-check="task-b"]')).toBeChecked();
 await page.evaluate(async()=>{const p=window.sharedV2Network.peers.a;p.session.core.redo();await p.sync.flush();});await same(page);expect(await page.evaluate(()=>window.sharedV2Network.peers.a.session.view().documentJson)).toBe(saved.document);
 expect(await page.evaluate(()=>window.sharedV2Network.errors.filter(e=>!["connection_lost","connection_timeout"].includes(e)))).toEqual([]);
 const sample={
  format:"breditor/installed-relay-reconnect-latency",formatVersion:1,browser:browserName,browserVersion:browser.version(),
  platform:process.platform,arch:process.arch,round:testInfo.repeatEachIndex+1,peers:2,offlineReplayMs,relayRestartMs,
 };
 console.log(JSON.stringify(sample));
});

test("V2 network independent contexts exchange task completion code text assets and causal presence",async({page,browser})=>{
 await page.goto("/shared-structural-network.html?peer=alice");await ready(page);other=await browser.newContext();const peer=await other.newPage();await route(peer);await peer.goto(new URL("/shared-structural-network.html?peer=bob",page.url()).href);await ready(peer);
 await peer.evaluate(()=>{const p=window.sharedV2Network.peers.b;p.session.select(window.sharedV2Network.range("task-b-head",2));});
 await expect.poll(()=>page.evaluate(()=>window.sharedV2Network.peers.a.presence.view().some(p=>p.resolution?.kind==="resolved"&&p.resolution.selection?.kind==="text"&&p.resolution.selection.focus.block==="task-b-head"))).toBe(true);
 await page.evaluate(async()=>{const t=window.sharedV2Network,p=t.peers.a;p.session.execute({commands:[{kind:"set_task_checked",data:{block:"task-b",checked:true}},{kind:"insert_text",data:{block:"code",offset:0,text:"Peer code\n"}}]});await p.sync.flush();const canvas=document.createElement("canvas");canvas.width=1;canvas.height=1;canvas.getContext("2d").fillRect(0,0,1,1);const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));await t.files("a",[new File([blob],"cross-context.png",{type:"image/png"})]);await p.sync.flush();await t.uploaded("a");});
 await expect(peer.locator('#b [data-task-check="task-b"]')).toBeChecked();await expect(peer.locator('#b [data-rich-text="code"]')).toHaveText("Peer code\nlet x = 1;\n\t🙂");await expect.poll(()=>peer.locator('#b [data-rich-task="task-a"] figure img').evaluate(i=>i.naturalWidth)).toBe(1);
 expect(await peer.evaluate(()=>window.sharedV2Network.peers.b.cache.list().then(rows=>rows.map(r=>({status:r.status,attempts:r.attempts}))))).toEqual([{status:"uploaded",attempts:0}]);
 await page.evaluate(()=>window.sharedV2Network.close());await peer.evaluate(()=>window.sharedV2Network.close());await page.reload();await peer.reload();await ready(page);await ready(peer);await expect(peer.locator('#b [data-task-check="task-b"]')).toBeChecked();expect(await page.evaluate(()=>window.sharedV2Network.peers.a.session.recovered)).toBe(true);expect(await peer.evaluate(()=>window.sharedV2Network.peers.b.session.recovered)).toBe(true);
});

test(fourPeerTest, ({page,browser,browserName,request},testInfo) =>
 qualifyFourPeerRecovery(page,[browser,browser,browser,browser],browserName,request,testInfo)
);

test(mixedFourPeerTest, async ({page,browser,browserName,request},testInfo) => {
 const additional=[];
 try {
  for(const engine of [chromium,firefox,webkit]){
   if(engine.name()!==browserName)additional.push(await engine.launch());
  }
  // The project engine owns the offline journal. The connected peers include both other engines.
  await qualifyFourPeerRecovery(page,[browser,...additional,browser],browserName,request,testInfo);
 } finally {
  await Promise.all(additional.map(clientBrowser=>clientBrowser.close()));
 }
});

async function qualifyFourPeerRecovery(page,peerBrowsers,browserName,request,testInfo) {
 // The cold-start budget below must fit inside the test, not consume its later phases.
 testInfo.setTimeout(testInfo.timeout+coldPeerStartupMs);
 const contexts=[];
 const {bytes:image,metadata:imageMetadata}=relayRasterWorkload();
 expect(imageMetadata.encodedBytes).toBeGreaterThan(9*1024*1024);
 expect(imageMetadata.encodedBytes).toBeLessThanOrEqual(10*1024*1024);
 try {
  const pages=[page];
  for(const clientBrowser of peerBrowsers.slice(1)){
   const context=await clientBrowser.newContext();
   contexts.push(context);
   const client=await context.newPage();
   await route(client);
   pages.push(client);
  }
  const clientUrls=fourPeerAccounts.map(principal=>new URL(`/shared-structural-network.html?peer=${principal}`,page.url()).href);
  const readDocument=client=>client.evaluate(()=>Object.values(window.sharedV2Network.peers)[0].session.view().documentJson);
  const allDocuments=clients=>Promise.all(clients.map(readDocument));
  const assertConverged=async(clients,expected)=>{
   await expect.poll(()=>allDocuments(clients)).toEqual(clients.map(()=>expected));
  };
  const raster=client=>client.locator('[data-rich-task="task-a"] figure img');
  const assertRaster=async clients=>{
   await Promise.all(clients.map(async client=>{
    await expect(raster(client)).toHaveCount(1);
    await expect.poll(()=>raster(client).evaluate(image=>[image.naturalWidth,image.naturalHeight]))
     .toEqual([imageMetadata.width,imageMetadata.height]);
    const observed=await raster(client).evaluate(async image=>{
     const response=await fetch(image.currentSrc);
     if(!response.ok)throw Error(`Rendered raster could not be read (${response.status})`);
     const bytes=await response.arrayBuffer();
     const digest=await crypto.subtle.digest("SHA-256",bytes);
     return {encodedBytes:bytes.byteLength,sha256:Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("")};
    });
    expect(observed).toEqual({encodedBytes:imageMetadata.encodedBytes,sha256:imageMetadata.sha256});
   }));
  };

  const started=performance.now();
  // Two of these browsers were launched for this test and load the Wasm runtime cold. On a
  // contended runner a cold Firefox took up to 17 s to finish navigation, beyond the default
  // 5 s expectation, while it reached Ready in 1.3-2.3 s on an idle one. Give the first load
  // an explicit startup budget and record each peer's time to Ready.
  const loads=[];
  await Promise.all(pages.map(async(client,index)=>{
   const loadStarted=performance.now();
   await client.goto(clientUrls[index]);
   await expect(client.locator("#ready")).toHaveText("Ready",{timeout:coldPeerStartupMs});
   loads[index]={peer:fourPeerAccounts[index],engine:peerBrowsers[index].browserType().name(),readyMs:Math.round(performance.now()-loadStarted)};
   await ready(client);
  }));
  const seed=await readDocument(page);
  await assertConverged(pages,seed);
  const initialConvergenceMs=performance.now()-started;
  const writers=await Promise.all(pages.map(client=>client.evaluate(()=>Object.values(window.sharedV2Network.peers)[0].identity.writer)));
  expect(new Set(writers).size).toBe(fourPeerAccounts.length);

  const [alice,bob,charlie,diana]=pages;
  await diana.route("**/four-peer-raster.png",route=>route.fulfill({contentType:"image/png",body:image}));
  const offline=await diana.evaluate(async()=>{
   const fixture=window.sharedV2Network,peer=fixture.peers.diana;
   peer.sync.disconnect();
   peer.assets.setOnline(false);
   peer.session.execute({commands:[{kind:"insert_text",data:{block:"caption",offset:0,text:"Offline "}}]});
   const response=await fetch("/four-peer-raster.png");
   if(!response.ok)throw Error(`Could not load raster fixture (${response.status})`);
   const blob=await response.blob(),started=performance.now();
   await fixture.files("diana",[new File([blob],"four-peers.png",{type:"image/png"})]);
   const inserted=performance.now();
   await peer.session.flush();
   const flushed=performance.now();
   const checkpoint=peer.session.checkpointJson(),history=peer.session.view().undoDepth;
   // The original total includes the checkpoint and Undo depth reads after the flush.
   const finished=performance.now();
   return {checkpoint,history,rasterCommitMs:finished-started,rasterCommitPhasesMs:{
    admissionAndInsert:inserted-started,journalFlush:flushed-inserted,checkpointAndHistoryRead:finished-flushed,
   }};
  });
  expect(offline.history).toBe(2);
  await assertRaster([diana]);

  const connected=[alice,bob,charlie];
  const edits=[{block:"p",text:"Alice "},{block:"quote-head",text:"Bob "},{block:"task-b-head",text:"Charlie "}];
  const assertEdits=clients=>Promise.all(clients.map(async client=>{
   for(const edit of edits)await expect(client.locator(`[data-rich-text="${edit.block}"]`)).toContainText(edit.text);
  }));
  await Promise.all(connected.map((client,index)=>client.evaluate(async data=>{
   const peer=Object.values(window.sharedV2Network.peers)[0];
   peer.session.execute({commands:[{kind:"insert_text",data:{...data,offset:0}}]});
   await peer.sync.flush();
  },edits[index])));
  await assertEdits(connected);
  await Promise.all(connected.map(async client=>{
   await expect(client.locator('[data-rich-text="caption"]')).toHaveText("xy🙂");
   await expect(raster(client)).toHaveCount(0);
  }));
  const connectedDocument=await readDocument(alice);
  await assertConverged(connected,connectedDocument);

  await diana.evaluate(()=>window.sharedV2Network.peers.diana.session.close());
  const offlineUrl=new URL(clientUrls[3]);
  offlineUrl.searchParams.set("offline","");
  const reopenStarted=performance.now();
  await diana.goto(offlineUrl.href);
  await expect(diana.locator("#ready")).toHaveText("Ready");
  const reopened=await diana.evaluate(()=>{
   const peer=window.sharedV2Network.peers.diana;
   return {checkpoint:peer.session.checkpointJson(),writer:peer.identity.writer,
    recovered:peer.session.recovered,status:peer.sync.state().status};
  });
  expect(reopened).toEqual({checkpoint:offline.checkpoint,writer:writers[3],recovered:true,status:"offline"});
  const offlineReopenMs=performance.now()-reopenStarted;
  await assertRaster([diana]);

  const reconnectStarted=performance.now();
  await diana.evaluate(async()=>{
   const fixture=window.sharedV2Network,peer=fixture.peers.diana;
   peer.assets.setOnline(true);
   await peer.sync.connect();
   await peer.sync.flush();
   await fixture.uploaded("diana");
  });
  await ready(diana);
  const reconnected=performance.now();
  const merged=await readDocument(diana);
  await assertConverged(pages,merged);
  const converged=performance.now();
  await assertRaster(pages);
  const rasterVerified=performance.now();
  for(const client of pages)await expect(client.locator('[data-rich-text="caption"]')).toHaveText("Offline xy🙂");
  const replayFinished=performance.now(),offlineReplayMs=replayFinished-reconnectStarted;
  await assertEdits(pages);

  await relay.offline();
  await Promise.all(pages.map(client=>expect.poll(()=>client.evaluate(()=>Object.values(window.sharedV2Network.peers)[0].sync.state().status)).not.toBe("ready")));
  const restartStarted=performance.now();
  expect(await relay.online()).toBe(relay.url);
  await Promise.all(pages.map(ready));
  await assertConverged(pages,merged);
  const relayRestartMs=performance.now()-restartStarted;

  // Ask the restarted native relay for the encoded bytes independently of the browser caches.
  const assetKey=`sha256:${imageMetadata.sha256}`,address=new URL(relay.url);
  const assetUrl=`http://${address.host}/assets/${encodeURIComponent(assetKey)}`;
  const response=await request.get(assetUrl,{headers:{
   Origin:new URL(page.url()).origin,Authorization:`Bearer ${relay.tokens.alice}`,"X-Breditor-Principal":"alice",
  }});
  try {
   expect(response.status()).toBe(200);
   const payload=await response.body();
   expect(payload.byteLength).toBe(imageMetadata.encodedBytes);
   expect(createHash("sha256").update(payload).digest("hex")).toBe(imageMetadata.sha256);
  } finally {
   await response.dispose();
  }

  await diana.evaluate(async()=>{
   const {session,sync}=window.sharedV2Network.peers.diana;
   session.core.undo();
   session.core.undo();
   await sync.flush();
  });
  await assertConverged(pages,connectedDocument);
  await Promise.all(pages.map(client=>expect(raster(client)).toHaveCount(0)));
  await diana.evaluate(async()=>{
   const {session,sync}=window.sharedV2Network.peers.diana;
   session.core.redo();
   session.core.redo();
   await sync.flush();
  });
  await assertConverged(pages,merged);
  await assertRaster(pages);
  const errors=await Promise.all(pages.map(client=>client.evaluate(()=>window.sharedV2Network.errors.filter(error=>!["connection_lost","connection_timeout"].includes(error)))));
  expect(errors.flat()).toEqual([]);
  // Close peer by peer with stage marks, so a stalled close names its page and step.
  const closing=Promise.all(pages.map(client=>client.evaluate(async()=>{
   const stages=window.closeStages=[],started=performance.now(),mark=stage=>stages.push(`${stage} ${Math.round(performance.now()-started)}ms`);
   for(const [key,peer] of Object.entries(window.sharedV2Network.peers)){
    mark(`${key} sync.flush`);await peer.sync.flush();mark(`${key} session.flush`);await peer.session.flush();mark(`${key} session.close`);await peer.session.close();mark(`${key} closed`);
   }
  })));
  let closeTimer;
  const closeOutcome=await Promise.race([closing,new Promise(resolve=>{closeTimer=setTimeout(resolve,closeBudgetMs,"stalled");})]).finally(()=>clearTimeout(closeTimer));
  if(closeOutcome==="stalled"){
   closing.catch(()=>{});
   const stalled=await Promise.all(pages.map((client,index)=>client.evaluate(()=>({stages:window.closeStages,errors:window.sharedV2Network.errors,sync:Object.values(window.sharedV2Network.peers).map(peer=>peer.sync.state().status)})).then(state=>({peer:fourPeerAccounts[index],...state}),error=>({peer:fourPeerAccounts[index],error:String(error)}))));
   throw Error(`Four-peer close stalled: ${JSON.stringify(stalled)}`);
  }

  const sample={
   format:fourPeerRelayMeasurement.format,formatVersion:fourPeerRelayMeasurement.formatVersion,browser:browserName,browserVersion:peerBrowsers[0].version(),
   platform:process.platform,arch:process.arch,round:testInfo.repeatEachIndex+1,peers:pages.length,
   host:{cpu:cpus()[0]?.model??"unknown",logicalCpus:cpus().length,memoryBytes:totalmem(),osRelease:release()},
   raster:imageMetadata,checkpointBytes:Buffer.byteLength(offline.checkpoint),
   offlineRasterCommitMs:offline.rasterCommitMs,initialConvergenceMs,peerReadyMs:loads,offlineReopenMs,offlineReplayMs,relayRestartMs,
   offlineRasterCommitPhasesMs:offline.rasterCommitPhasesMs,offlineReplayPhasesMs:{
    reconnectAndUpload:reconnected-reconnectStarted,documentConvergence:converged-reconnected,
    renderedRaster:rasterVerified-converged,captionChecks:replayFinished-rasterVerified,
   },
   exactOfflineReopen:true,exactRenderedRaster:true,exactRelayRasterAfterRestart:true,selectiveUndoRedo:true,
  };
  if(testInfo.title===mixedFourPeerTest)sample.peerEngines=peerBrowsers.map((clientBrowser,index)=>({
   principal:fourPeerAccounts[index],engine:clientBrowser.browserType().name(),browserVersion:clientBrowser.version(),
  }));
  const measurement=JSON.stringify(sample);
  console.log(measurement);
  await testInfo.attach(fourPeerRelayMeasurement.attachment,{body:measurement,contentType:"application/json"});
 } finally {
  await Promise.all(contexts.map(context=>context.close()));
 }
}

async function offlineRasterArchiveDigest(page){
 return page.evaluate(async()=>{
  const backup=await window.sharedV2Network.peers.a.cache.exportBackup();
  const digest=await crypto.subtle.digest("SHA-256",await backup.arrayBuffer());
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
 });
}

test(expiredRasterTest,async({page,request})=>{
 await page.goto("/shared-structural-network.html");
 await ready(page);
 const saved=await page.evaluate(async()=>{
  const t=window.sharedV2Network,p=t.peers.a;
  const canvas=document.createElement("canvas");
  canvas.width=2;
  canvas.height=1;
  canvas.getContext("2d").fillRect(0,0,2,1);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
  const file=new File([blob],"offline-raster.png",{type:"image/png"});
  const {asset}=await p.cache.ingest(file);
  await t.uploaded("a");
  p.sync.disconnect();
  await t.files("a",[file]);
  await p.session.flush();
  return {asset,metadata:JSON.stringify(await p.cache.get(asset)),through:p.sync.state().localThrough};
 });
 expect(JSON.parse(saved.metadata)).toMatchObject({status:"uploaded",attempts:1});
 const archive=await offlineRasterArchiveDigest(page);
 await expect(page.locator('#b [data-rich-task="task-a"] figure')).toHaveCount(0);
 const address=new URL(relay.url);
 const assetUrl=`http://${address.host}/assets/${encodeURIComponent(saved.asset)}`;
 const headers={Origin:new URL(page.url()).origin,Authorization:`Bearer ${relay.tokens.alice}`,"X-Breditor-Principal":"alice"};
 expect((await request.get(assetUrl,{headers})).status()).toBe(200);
 await relay.restartWithoutExpiredRaster(saved.asset);
 expect((await request.get(assetUrl,{headers})).status()).toBe(404);
 const uploads=[];
 page.on("request",sent=>{if(sent.method()==="PUT"&&sent.url()===assetUrl)uploads.push(sent.url());});
 await page.reload();
 await ready(page);
 await expect.poll(()=>page.locator('#b [data-rich-task="task-a"] figure img').evaluate(i=>i.naturalWidth)).toBe(2);
 expect(uploads).toHaveLength(1);
 expect(await page.evaluate(async asset=>{
  const {peers,errors}=window.sharedV2Network,{a}=peers;
  return {recovered:a.session.recovered,through:a.sync.state().serverThrough,metadata:JSON.stringify(await a.cache.get(asset)),errors};
 },saved.asset)).toEqual({recovered:true,through:saved.through,metadata:saved.metadata,errors:[]});
 expect(await offlineRasterArchiveDigest(page)).toBe(archive);
 expect((await request.get(assetUrl,{headers})).status()).toBe(200);
});

test("V2 network image ingestion retains its intent while a real peer publication waits in the bounded queue",async({page})=>{
 await page.goto("/shared-structural-network.html");await ready(page);
 await page.evaluate(async()=>{const t=window.sharedV2Network,p=t.peers.a,original=p.cache.ingest.bind(p.cache);t.releaseIngest=undefined;t.ingested=false;p.cache.ingest=async file=>{const value=await original(file);t.ingested=true;await new Promise(resolve=>{t.releaseIngest=resolve;});return value;};const canvas=document.createElement("canvas");canvas.width=1;canvas.height=1;canvas.getContext("2d").fillRect(0,0,1,1);const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));t.inserting=t.files("a",[new File([blob],"held-ingestion.png",{type:"image/png"})]);});
 await expect.poll(()=>page.evaluate(()=>window.sharedV2Network.ingested)).toBe(true);
 await page.evaluate(async()=>{const p=window.sharedV2Network.peers.b;p.session.execute({commands:[{kind:"insert_text",data:{block:"caption",offset:0,text:"During ingestion "}}]});await p.sync.flush();});
 await expect.poll(()=>page.evaluate(()=>window.sharedV2Network.peers.a.session.core.pendingRemote().frames)).toBe(1);
 await expect(page.locator('#a [data-rich-text="caption"]')).toHaveText("xy🙂");
 await page.evaluate(async()=>{const t=window.sharedV2Network;t.releaseIngest();await t.inserting;await t.peers.a.sync.flush();await t.uploaded("a");});await same(page);await expect(page.locator('#a [data-rich-text="caption"]')).toHaveText("During ingestion xy🙂");await expect.poll(()=>page.locator('#b [data-rich-task="task-a"] figure img').evaluate(i=>i.naturalWidth)).toBe(1);
 await page.evaluate(async()=>{const p=window.sharedV2Network.peers.a;p.session.core.undo();await p.sync.flush();});await same(page);await expect(page.locator('#b [data-rich-task="task-a"] figure')).toHaveCount(0);await expect(page.locator('#a [data-rich-text="caption"]')).toHaveText("During ingestion xy🙂");expect(await page.evaluate(()=>window.sharedV2Network.errors)).toEqual([]);
});

test("V2 network read-only receives edits assets presence and reconnect without authoring or losing history",async({page})=>{
 await page.goto("/shared-structural-network.html");await ready(page);
 await page.evaluate(async()=>{const t=window.sharedV2Network,{a}=t.peers;a.session.select(t.range("p",1));a.session.core.type("Q");a.session.core.undo();await a.sync.flush();a.session.setReadOnly(true);});await same(page);
 const history=await page.evaluate(()=>{const v=window.sharedV2Network.peers.a.session.view();return [v.undoDepth,v.redoDepth];});
 await page.evaluate(async()=>{const t=window.sharedV2Network,{a,b}=t.peers;a.sync.disconnect();b.session.execute({commands:[{kind:"set_task_checked",data:{block:"task-b",checked:true}},{kind:"insert_text",data:{block:"caption",offset:0,text:"Remote "}}]});b.session.select(t.range("task-b-head",2));await b.sync.flush();const canvas=document.createElement("canvas");canvas.width=1;canvas.height=1;canvas.getContext("2d").fillRect(0,0,1,1);const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));await t.files("b",[new File([blob],"readonly-peer.png",{type:"image/png"})]);await b.sync.flush();await t.uploaded("b");await a.sync.connect();await a.sync.flush();});await ready(page);await same(page);
 await expect(page.locator('#a [data-rich-text="caption"]')).toHaveText("Remote xy🙂");await expect(page.locator('#a [data-task-check="task-b"]')).toBeChecked();await expect(page.locator('#a [data-task-check="task-b"]')).toBeDisabled();await expect.poll(()=>page.locator('#a [data-rich-task="task-a"] figure img').evaluate(i=>i.naturalWidth)).toBe(1);
 // Publish fresh causal presence after reconnect; it is not a document mutation.
 await page.evaluate(()=>{const t=window.sharedV2Network;t.peers.b.session.select(t.range("task-b-head",3));});await expect.poll(()=>page.evaluate(()=>window.sharedV2Network.peers.a.presence.view().some(p=>p.resolution?.kind==="resolved"&&p.resolution.selection?.focus?.block==="task-b-head"))).toBe(true);
 expect(await page.evaluate(()=>{const t=window.sharedV2Network,p=t.peers.a,v=p.session.view(),before=p.session.checkpointJson();let code;try{p.session.core.type("No");}catch(error){code=error.code;}return {locked:v.readOnly,history:[v.undoDepth,v.redoDepth],code,unchanged:p.session.checkpointJson()===before,errors:t.errors};})).toEqual({locked:true,history,code:"read_only",unchanged:true,errors:[]});
 await page.evaluate(async()=>{const p=window.sharedV2Network.peers.a;p.session.setReadOnly(false);p.session.core.redo();p.session.core.undo();await p.sync.flush();});await same(page);await expect(page.locator('#a [data-rich-text="caption"]')).toHaveText("Remote xy🙂");await expect(page.locator('#a [data-task-check="task-b"]')).toBeChecked();
});

for(const {description,delay} of [{description:"typing burst",delay:0},{description:"typing with a pause",delay:800}]){
 test(`V2 offline ${description} remains selective through reconnect relay restart assets and exact reload`,async({page})=>{
 await page.goto("/shared-structural-network.html?history=typing");await ready(page);await page.evaluate(()=>{const t=window.sharedV2Network,p=t.peers.a;p.sync.disconnect();p.session.select(t.range("caption",1));p.session.focus();});
 const offlineUnits=await typeHistoryUnits(page,"AB",delay);
 if(delay)expect(offlineUnits).toBe(2);
 expect(await page.evaluate(()=>window.sharedV2Network.peers.a.session.view().undoDepth)).toBe(offlineUnits);
 await page.evaluate(async()=>{const t=window.sharedV2Network,p=t.peers.b;p.session.execute({commands:[{kind:"set_task_checked",data:{block:"task-b",checked:true}},{kind:"insert_text",data:{block:"p",offset:0,text:"Foreign "}}]});await p.sync.flush();const canvas=document.createElement("canvas");canvas.width=1;canvas.height=1;canvas.getContext("2d").fillRect(0,0,1,1);const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));await t.files("b",[new File([blob],"grouped-peer.png",{type:"image/png"})]);await p.sync.flush();await t.uploaded("b");await t.peers.a.sync.connect();await t.peers.a.sync.flush();});await ready(page);await same(page);await expect.poll(()=>page.locator('#a [data-rich-task="task-a"] figure img').evaluate(i=>i.naturalWidth)).toBe(1);
 const checkpoint=await page.evaluate(async()=>{const p=window.sharedV2Network.peers.a;p.session.closeTypingGroup();await p.session.flush();return p.session.checkpointJson();});await relay.offline();expect(await relay.online()).toBe(relay.url);await ready(page);await same(page);await page.evaluate(()=>window.sharedV2Network.close());await page.reload();await ready(page);await same(page);expect(await page.evaluate(()=>window.sharedV2Network.peers.a.session.checkpointJson())).toBe(checkpoint);
 // Online acknowledgement echoes must not split a same-context typing burst.
 await page.evaluate(()=>{const t=window.sharedV2Network,p=t.peers.a;p.session.select(t.range("caption",3));p.session.focus();});
 const onlineUnits=await typeHistoryUnits(page,"CD");await page.evaluate(()=>window.sharedV2Network.peers.a.sync.flush());await same(page);
 expect(await page.evaluate(()=>window.sharedV2Network.peers.a.session.view().undoDepth)).toBe(offlineUnits+onlineUnits);
 await page.evaluate(async units=>{const p=window.sharedV2Network.peers.a;for(let i=0;i<units;i++)p.session.core.undo();await p.sync.flush();},onlineUnits);await same(page);await expect(page.locator('#a [data-rich-text="caption"]')).toHaveText("xABy🙂");
 await page.evaluate(async units=>{const p=window.sharedV2Network.peers.a;for(let i=0;i<units;i++)p.session.core.undo();await p.sync.flush();},offlineUnits);await same(page);await expect(page.locator('#a [data-rich-text="caption"]')).toHaveText("xy🙂");await expect(page.locator('#a [data-rich-text="p"]')).toHaveText("Foreign a🙂b");await expect(page.locator('#a [data-task-check="task-b"]')).toBeChecked();await expect(page.locator('#a [data-rich-task="task-a"] figure img')).toHaveCount(1);
 await page.evaluate(async units=>{const p=window.sharedV2Network.peers.a;for(let i=0;i<units;i++)p.session.core.redo();await p.sync.flush();},offlineUnits+onlineUnits);await same(page);await expect(page.locator('#a [data-rich-text="caption"]')).toHaveText("xABCDy🙂");expect(await page.evaluate(()=>window.sharedV2Network.errors.filter(e=>!["connection_lost","connection_timeout"].includes(e)))).toEqual([]);
 });
}
