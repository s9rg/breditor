import {test,expect} from "@playwright/test";
import {axeForSingleDocument} from "../rich-browser/axe-single-document.mjs";

const board=(page,writer)=>page.locator(`#${writer} .breditor-whiteboard`);
const frame=(page,writer)=>board(page,writer).getByRole("group",{name:"Release board"});
const total=(page,writer)=>board(page,writer).locator("svg [data-breditor-object]");

test("two shared V6 writers author and reconnect a board with selective Undo and exact reopen",async({page})=>{
 await page.goto("/");
 await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const shared=await import("/shared.js");
  const {createStandardRichInlinePresentationV1}=await import("/rich.js");
  const profile=shared.compileStandardRichSharedProfileV6(window.sharedTools.wasm,{
   format:"breditor/shared-rich-profile",formatVersion:6,schema:{name:"example/shared-v6-boards",version:1},extensions:[],
  });
  const {schema,schemaFingerprint,whiteboardVersion}=JSON.parse(profile.descriptor_json());
  if(whiteboardVersion!==1)throw Error("Expected native shared whiteboards");
  const paragraph={kind:"element",type:"breditor/paragraph",entityId:null,
   properties:{"breditor/block-id":"lead"},children:[{kind:"text",text:"Lead",formats:[]}]};
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[paragraph]};
  const a=new shared.SharedRichEditor(profile.create(JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root}),"101"));
  const b=new shared.SharedRichEditor(profile.join_frame("room","202",a.updateFrame()));
  const inlinePresentation=createStandardRichInlinePresentationV1(profile.inline_catalog_json(),undefined,a.linkPolicyVersion()),errors=[];
  for(const [name,core] of [["a",a],["b",b]]){
   shared.mountSharedEditor(document.getElementById(name),{core,inlinePresentation,toolbar:shared.createRichSharedToolbarV6(core,inlinePresentation),onError:error=>errors.push(String(error))});
  }
  const point={block:"lead",offset:"4",affinity:"after"};
  a.select({kind:"text",anchor:point,focus:point});
  const sync=async()=>{
   const left=a.updateFrame(),right=b.updateFrame();
   await Promise.all([a.receiveFrame(right),b.receiveFrame(left)]);
   if(a.documentJson()!==b.documentJson())throw Error("Whiteboard replicas disagree");
  };
  const stored=core=>JSON.parse(core.documentJson()).root.children.find(n=>n.type==="breditor/whiteboard");
  window.t={a,b,sync,stored,errors,reopen(){
   const bytes=a.checkpointJson(),copy=new shared.SharedRichEditor(profile.restore("room",bytes));
   try{return copy.checkpointJson()===bytes&&copy.documentJson()===a.documentJson();}finally{copy.dispose();}
  }};
 });
 await page.locator('#a [data-shared-control="whiteboard"] summary').click();
 await page.locator('#a [data-shared-field="whiteboard-title"]').fill("Release board");
 await page.locator('#a [data-shared-action="whiteboard"]').click();
 await page.evaluate(()=>window.t.sync());
 await expect(frame(page,"b")).toBeVisible();

 // Both writers add and label a different object before exchanging frames.
 for(const [writer,tool,label] of [["a","Sticky note","Build"],["b","Shape","Deploy"]]){
  await board(page,writer).getByRole("button",{name:tool,exact:true}).click();
  await frame(page,writer).press("Enter");
  await frame(page,writer).press("Enter");
  const field=board(page,writer).locator("textarea");
  await field.fill(label);
  await field.press("Control+Enter");
  await expect(frame(page,writer)).toBeFocused();
 }
 await page.evaluate(()=>window.t.sync());
 await expect(total(page,"a")).toHaveCount(2);
 await expect(total(page,"b")).toHaveCount(2);
 const ids=await page.evaluate(()=>{
  const {a,stored}=window.t;
  return Object.fromEntries(stored(a).children.map(n=>[n.children[0].text,n.properties["breditor/object-id"]]));
 });
 const left=board(page,"a");
 await left.locator(".breditor-whiteboard-connect summary").press("Enter");
 await left.getByRole("combobox",{name:"From",exact:true}).selectOption(ids.Build);
 await left.getByRole("combobox",{name:"To",exact:true}).selectOption(ids.Deploy);
 await left.getByRole("button",{name:"Add arrow"}).press("Enter");
 await page.evaluate(()=>window.t.sync());
 await expect(total(page,"b")).toHaveCount(3);
 const connected=await page.evaluate(()=>window.t.a.documentJson());
 await frame(page,"a").press("Control+z");
 await page.evaluate(()=>window.t.sync());
 await expect(total(page,"b")).toHaveCount(2);
 await frame(page,"a").press("Control+Shift+z");
 await page.evaluate(()=>window.t.sync());
 expect(await page.evaluate(()=>window.t.b.documentJson())).toBe(connected);
 expect(await page.evaluate(()=>window.t.reopen())).toBe(true);
 expect((await axeForSingleDocument(page).include("#a .breditor-whiteboard").analyze()).violations).toEqual([]);

 // A read-only peer still receives and renders the next committed edit.
 await page.evaluate(()=>window.t.b.setReadOnly(true));
 await expect(frame(page,"b")).toHaveCount(0);
 await frame(page,"a").press("Control+z");
 await page.evaluate(()=>window.t.sync());
 await expect(total(page,"b")).toHaveCount(2);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

// Writer B is palette 202 % 8 = 2 and writer A is 101 % 8 = 5 in the presence overlay.
const outline=(page,overlay,object)=>page.locator(`#${overlay} [data-peer-kind="whiteboard-object"]${object?`[data-peer-object="${object}"]`:""}`);
const held=(page,writer)=>board(page,writer).locator("svg [data-selected]").getAttribute("data-breditor-object");

test("two shared V6 writers see each other's held board objects as colored outlines, never a lock",async({page})=>{
 // Markers are clipped to the viewport, so keep both editors on screen.
 await page.setViewportSize({width:1280,height:2400});
 await page.goto("/");
 await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const shared=await import("/shared.js");
  const {createStandardRichInlinePresentationV1}=await import("/rich.js");
  const profile=shared.compileStandardRichSharedProfileV6(window.sharedTools.wasm,{
   format:"breditor/shared-rich-profile",formatVersion:6,schema:{name:"example/shared-v6-board-presence",version:1},extensions:[],
  });
  const {schema,schemaFingerprint}=JSON.parse(profile.descriptor_json());
  const paragraph={kind:"element",type:"breditor/paragraph",entityId:null,
   properties:{"breditor/block-id":"lead"},children:[{kind:"text",text:"Lead",formats:[]}]};
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[paragraph]};
  const a=new shared.SharedRichEditor(profile.create(JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root}),"101"));
  const b=new shared.SharedRichEditor(profile.join_frame("room","202",a.updateFrame()));
  if(!a.supportsWhiteboardPresence()||!b.supportsWhiteboardPresence())throw Error("Expected whiteboard presence");
  const inlinePresentation=createStandardRichInlinePresentationV1(profile.inline_catalog_json(),undefined,a.linkPolicyVersion()),errors=[];
  const editors={};
  for(const [name,core] of [["a",a],["b",b]]){
   editors[name]=shared.mountSharedEditor(document.getElementById(name),{core,inlinePresentation,toolbar:shared.createRichSharedToolbarV6(core,inlinePresentation),onError:error=>errors.push(String(error))});
  }
  // Each writer's registry holds the other writer; the host relays frames and sidecars by hand.
  const registries={a:new shared.SharedPresence(a,{autoExpire:false,onError:error=>errors.push(String(error))}),b:new shared.SharedPresence(b,{autoExpire:false,onError:error=>errors.push(String(error))})};
  registries.a.announce({writer:"202",session:"b",label:"Writer B"});registries.b.announce({writer:"101",session:"a",label:"Writer A"});
  const overlays={},host=document.createElement("aside");document.body.append(host);
  for(const name of ["a","b"]){overlays[name]=new shared.SharedPresenceOverlay({editor:editors[name],presence:registries[name]});overlays[name].element.id=`overlay-${name}`;}
  const roster=new shared.SharedPresenceRoster({editor:editors.a,presence:registries.a,host});
  const point={block:"lead",offset:"4",affinity:"after"};
  a.select({kind:"text",anchor:point,focus:point});
  let sequence=0;
  const pump=()=>{sequence++;
   registries.a.receive("202","b",String(sequence),b.presenceFrame(),b.whiteboardPresenceFrame());
   registries.b.receive("101","a",String(sequence),a.presenceFrame(),a.whiteboardPresenceFrame());
  };
  const sync=async()=>{
   const left=a.updateFrame(),right=b.updateFrame();
   await Promise.all([a.receiveFrame(right),b.receiveFrame(left)]);
   if(a.documentJson()!==b.documentJson())throw Error("Whiteboard replicas disagree");
  };
  const stored=core=>JSON.parse(core.documentJson()).root.children.find(n=>n.type==="breditor/whiteboard");
  window.t={a,b,sync,pump,stored,errors,registries,roster:()=>roster.entries(),
   geometry:id=>JSON.stringify(stored(a).children.find(n=>n.properties["breditor/object-id"]===id).properties["breditor/geometry"])};
 });
 await page.locator('#a [data-shared-control="whiteboard"] summary').click();
 await page.locator('#a [data-shared-field="whiteboard-title"]').fill("Release board");
 await page.locator('#a [data-shared-action="whiteboard"]').click();
 await page.evaluate(()=>window.t.sync());
 await expect(frame(page,"b")).toBeVisible();
 for(const [writer,tool] of [["a","Sticky note"],["b","Shape"]]){
  await board(page,writer).getByRole("button",{name:tool,exact:true}).click();
  await frame(page,writer).press("Enter");
  await frame(page,writer).press("Escape");
 }
 await page.evaluate(()=>window.t.sync());
 await expect(total(page,"a")).toHaveCount(2);

 // B holds one object: A sees B's colored outline on exactly that object, and the roster names the board.
 await frame(page,"b").press("ArrowDown");
 const target=await held(page,"b");
 await page.evaluate(()=>window.t.pump());
 await expect(outline(page,"overlay-a")).toHaveCount(1);
 await expect(outline(page,"overlay-a",target)).toHaveCSS("border-top-color","rgb(21, 115, 75)");
 await expect(outline(page,"overlay-a",target).locator("[data-peer-label]")).toHaveText("Writer B");
 await expect(outline(page,"overlay-b")).toHaveCount(0);
 expect(await page.evaluate(()=>window.t.roster())).toEqual([{writer:"202",label:"Writer B",activity:"selecting",section:"Release board"}]);

 // Not a lock: A selects and moves the very object B holds; both converge and B keeps holding it.
 await frame(page,"a").press("ArrowDown");
 expect(await held(page,"a")).toBe(target);
 const before=await page.evaluate(id=>window.t.geometry(id),target);
 await frame(page,"a").press("ArrowRight");
 await page.evaluate(async()=>{await window.t.sync();window.t.pump();});
 expect(await page.evaluate(id=>window.t.geometry(id),target)).not.toBe(before);
 await expect(outline(page,"overlay-a",target)).toHaveCount(1);
 await expect(outline(page,"overlay-b",target)).toHaveCSS("border-top-color","rgb(44, 117, 132)");

 // Deselecting clears the peer's outline.
 await frame(page,"b").press("Escape");
 await page.evaluate(()=>window.t.pump());
 await expect(outline(page,"overlay-a")).toHaveCount(0);
 await expect(outline(page,"overlay-b",target)).toHaveCount(1);

 // Deleting the held object clears it on the next content change, without a new presence packet.
 await frame(page,"a").press("Delete");
 await page.evaluate(()=>window.t.sync());
 await expect(total(page,"b")).toHaveCount(1);
 await expect(outline(page,"overlay-b")).toHaveCount(0);

 // A read-only peer still shows who holds what, like text presence; leaving clears it.
 await frame(page,"b").press("ArrowDown");
 const remaining=await held(page,"b");
 await page.evaluate(()=>{window.t.a.setReadOnly(true);window.t.pump();});
 await expect(frame(page,"a")).toHaveCount(0);
 await expect(outline(page,"overlay-a",remaining)).toHaveCount(1);
 await page.evaluate(()=>window.t.registries.a.remove("202","b"));
 await expect(outline(page,"overlay-a")).toHaveCount(0);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});
