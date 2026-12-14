import {expect,test} from "@playwright/test";
import {createRelay} from "./relay-fixture.mjs";

const room="/room";
const board=page=>page.locator("#a .breditor-whiteboard");
const controls=page=>board(page).getByRole("group",{name:"Release plan"});
const objects=page=>board(page).locator("[data-breditor-object]");
const documentJson=page=>page.evaluate(()=>window.relayAppFixture.peers.writer.core.documentJson());
const saveOffline=page=>page.evaluate(()=>window.relayAppFixture.peers.writer.session.flush());
const sync=page=>page.evaluate(()=>window.relayAppFixture.peers.writer.sync.flush());

async function boot(page){
 await page.goto("/");
 await expect(page.locator("#status")).toHaveText("Ready");
}

async function configure(page,relay,configuration,provision){
 await page.addScriptTag({type:"module",url:"/relay-app-fixture.mjs"});
 await page.waitForFunction(()=>window.relayAppFixture);
 await page.evaluate(options=>window.relayAppFixture.configure(options),{
  url:relay.url,tokens:relay.tokens,standardV6Configuration:configuration,provision,writerTransport:"atomic-v2",
 });
}

async function snapshot(relay,principal="reader"){
 const response=await relay.apiRequest(principal,room);
 const data=await response.json();
 expect(response.status,JSON.stringify(data)).toBe(200);
 expect(data.writerTransportVersion).toBe(2);
 return data;
}

function note(document){
 const whiteboard=document.root.children.find(node=>node.type==="breditor/whiteboard");
 return whiteboard.children.find(node=>node.properties["breditor/object-id"]==="plan");
}

test("production V6 room creation and leased whiteboard edits recover through atomic transport",async({page,browser})=>{
 await boot(page);
 const {configuration,input,origin}=await page.evaluate(()=>{
  const configuration=JSON.stringify({format:"breditor/shared-rich-profile",formatVersion:6,
   schema:{name:"example/whiteboard-room",version:1},extensions:[]});
  const profile=window.sharedTools.wasm.SharedRichProfile.from_standard_configuration_json_v6(configuration);
  const {schema,schemaFingerprint}=JSON.parse(profile.descriptor_json());
  profile.free();
  const element=(type,properties,children)=>({kind:"element",type:`breditor/${type}`,entityId:null,
   properties:Object.fromEntries(Object.entries(properties).map(([key,value])=>[`breditor/${key}`,value])),children});
  const text=text=>({kind:"text",text,formats:[]});
  const root=element("document",{"document-id":"room"},[element("paragraph",{"block-id":"lead"},[text("Introduction")])]);
  return {configuration,input:JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root}),origin:location.origin};
 });
 const relay=await createRelay({configuration,input,origin,richLanguage:6,standardInline:true,writerTransport:"atomic-v2"});
 let otherContext;
 try{
  await configure(page,relay,configuration,true);
  otherContext=await browser.newContext();
  const bob=await otherContext.newPage();
  await boot(bob);
  await configure(bob,relay,configuration,false);
  const open=(page,principal,presence)=>page.evaluate(async ({principal,presence})=>{
   await window.relayAppFixture.open("writer",{principal,mount:"#a",writerTransport:"atomic-v2",presence});
  },{principal,presence});
  await open(page,"alice",true);
  await open(bob,"bob",false);
  await page.evaluate(()=>window.relayAppFixture.peers.writer.core.dispatch({commands:[
   {kind:"insert_whiteboard",data:{block:"plan-board",parent:null,before:null,title:"Release plan",height:400}},
   {kind:"add_whiteboard_objects",data:{block:"plan-board",objects:[{id:"plan",kind:"sticky",
    fields:{"block-id":"sticky-plan",z:"1",geometry:[24,32,160,120,0]},text:"Ship V1"}]}},
  ]}));
  await sync(page);
  await expect(objects(page)).toHaveCount(1);
  await expect(objects(bob)).toHaveCount(1);
  const initial=await snapshot(relay);
  expect(note(initial.document).properties["breditor/geometry"]?.[0]).toBe(24);
  const denied=await relay.apiRequest("ungranted",room);
  expect(denied.status).toBe(403);
  await denied.body.cancel();
  const readerDenied=await bob.evaluate(async()=>{
   const {endpoint,tokens}=window.relayAppFixture;
   const reader=await window.relaySocketFixture.connect(endpoint,"reader",tokens.reader,["writerTransportV2"]);
   try{
    if(reader.authenticated.kind!=="authenticated")throw Error("Reader authentication failed");
    return await reader.request({kind:"register"});
   }finally{await reader.close();}
  });
  expect(readerDenied).toMatchObject({kind:"error",code:"permission_denied"});

  // A real object selection with focus and a zoom change stay out of the writer journal and room.
  const aliceBeforeView=await page.evaluate(()=>window.relayAppFixture.peers.writer.core.checkpointJson());
  const initialLog=await relay.logSha256();
  const canvas=board(page).locator("svg").first(),viewBox=await canvas.getAttribute("viewBox");
  await controls(page).press("ArrowRight");
  await controls(page).press("Equal");
  await expect(canvas).not.toHaveAttribute("viewBox",viewBox);
  await expect(objects(page).first()).toHaveAttribute("data-selected","");
  await expect(objects(bob).first()).not.toHaveAttribute("data-selected","");
  expect(await page.evaluate(()=>window.relayAppFixture.peers.writer.core.checkpointJson())).toBe(aliceBeforeView);
  expect(await relay.logSha256()).toBe(initialLog);

  for(const peer of [page,bob])await peer.evaluate(()=>window.relayAppFixture.peers.writer.sync.disconnect());
  await controls(page).press("ArrowRight");
  await controls(bob).press("ArrowRight");
  await controls(bob).press("Enter");
  const text=board(bob).locator("textarea");
  await text.fill("Ship V1 together");
  await text.press("Control+Enter");
  await Promise.all([saveOffline(page),saveOffline(bob)]);
  expect(await snapshot(relay)).toEqual(initial);
  expect(await relay.logSha256()).toBe(initialLog);
  for(const peer of [bob,page]){
   await peer.evaluate(()=>window.relayAppFixture.peers.writer.sync.connect());
   await sync(peer);
  }
  await expect.poll(async()=>(await documentJson(page))===(await documentJson(bob))).toBe(true);
  const merged=await snapshot(relay);
  expect(merged.revision).not.toBe(initial.revision);
  expect(merged.document).toEqual(JSON.parse(await documentJson(page)));
  expect(note(merged.document)).toMatchObject({properties:{"breditor/geometry":[32,32,160,120,0]},
   children:[{text:"Ship V1 together"}]});

  // Close the writers before restarting to compare exact saved journals on cold startup.
  const checkpoints=[];
  for(const peer of [page,bob])checkpoints.push(await peer.evaluate(async()=>{
   const app=window.relayAppFixture,current=app.peers.writer,checkpoint=current.core.checkpointJson();
   await app.close("writer");
   return checkpoint;
  }));
  const mergedLog=await relay.logSha256();
  await relay.offline();
  expect(await relay.online()).toBe(relay.url);
  expect(await snapshot(relay)).toEqual(merged);
  expect(await relay.logSha256()).toBe(mergedLog);
  for(const [index,peer]of [page,bob].entries()){
   await boot(peer);
   await configure(peer,relay,configuration,false);
   const reopened=await peer.evaluate(async()=>{
    const writer=await window.relayAppFixture.open("writer",{create:false,mount:"#a",connectNow:false});
    return {recovered:writer.session.recovered,checkpoint:writer.core.checkpointJson()};
   });
   expect(reopened).toEqual({recovered:true,checkpoint:checkpoints[index]});
   await expect(controls(peer)).toBeVisible();
   await expect(objects(peer).first()).not.toHaveAttribute("data-selected","");
  }
  for(const peer of [page,bob])await peer.evaluate(()=>window.relayAppFixture.peers.writer.sync.connect());
  await bob.evaluate(()=>window.relayAppFixture.peers.writer.core.setReadOnly(true));
  await expect(controls(bob)).toHaveCount(0);
  await controls(page).press("Control+z");
  await sync(page);
  await expect.poll(async()=>note(JSON.parse(await documentJson(bob))).properties["breditor/geometry"]?.[0]).toBe(24);
  expect(note((await snapshot(relay)).document)).toMatchObject({children:[{text:"Ship V1 together"}]});
  await controls(page).press("Control+Shift+z");
  await sync(page);
  await expect.poll(async()=>JSON.parse(await documentJson(bob))).toEqual(merged.document);
  expect((await snapshot(relay)).document).toEqual(merged.document);
  await expect(objects(bob)).toHaveCount(1);
  for(const peer of [page,bob])expect(await peer.evaluate(()=>window.relayAppFixture.errors)).toEqual([]);
 }finally{
  try{await otherContext?.close();}finally{await relay.dispose();}
 }
});
