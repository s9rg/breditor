import {test,expect} from "@playwright/test";

const field=(page,id)=>page.locator(`#a [data-shared-field="${id}"]`);
const action=(page,id)=>page.locator(`#a [data-shared-action="${id}"]`);
const open=(page,id)=>page.locator(`#a [data-shared-control="${id}"] summary`).click();

test("template authoring publishes whole fields and labelled slots to a peer",async({page})=>{
 await page.goto("/");
 await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const shared=await import("/shared.js");
  const {createStandardRichInlinePresentationV1}=await import("/rich.js");
  const configuration={format:"breditor/shared-rich-profile",formatVersion:6,schema:{name:"example/shared-v6-templates",version:1},extensions:[]};
  const profile=shared.compileStandardRichSharedProfileV6(window.sharedTools.wasm,configuration);
  const {schema,schemaFingerprint}=JSON.parse(profile.descriptor_json());
  const root={children:[
   {children:[{formats:[],kind:"text",text:"Lead "}],entityId:null,kind:"element",properties:{"breditor/block-id":"lead"},type:"breditor/paragraph"},
   {children:[{formats:[],kind:"text",text:"Tail"}],entityId:null,kind:"element",properties:{"breditor/block-id":"tail"},type:"breditor/paragraph"},
  ],entityId:null,kind:"element",properties:{"breditor/document-id":"room"},type:"breditor/document"};
  const a=new shared.SharedRichEditor(profile.create(JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root}),"101"));
  const b=new shared.SharedRichEditor(profile.join_frame("room","202",a.updateFrame()));
  const presentation=createStandardRichInlinePresentationV1(profile.inline_catalog_json(),undefined,a.linkPolicyVersion());
  const errors=[];
  const mount=(id,core)=>shared.mountSharedEditor(document.getElementById(id),{core,inlinePresentation:presentation,toolbar:shared.createRichSharedToolbarV6(core,presentation),onError:error=>errors.push(String(error))});
  const author=mount("a",a);
  mount("b",b);
  const synchronize=async()=>{
   const left=a.updateFrame(),right=b.updateFrame();
   await Promise.all([b.receiveFrame(left),a.receiveFrame(right)]);
   if(a.documentJson()!==b.documentJson())throw new Error("Replicas disagree");
  };
  const select=(start,end=start)=>{
   const point=offset=>({block:"lead",offset:String(offset),affinity:"after"});
   a.select({kind:"text",anchor:point(start),focus:point(end)});
  };
  window.template={a,b,author,synchronize,select,errors};
  select(5);
 });

 await open(page,"merge-field");
 await field(page,"merge-field-name").fill("recipient");
 await field(page,"merge-field-label").fill("Recipient");
 await action(page,"merge-field").click();
 await page.evaluate(()=>window.template.synchronize());
 const peerChip=page.locator('#b [data-rich-merge-field="recipient"]');
 await expect(peerChip).toHaveText("Recipient");
 await expect(peerChip).toHaveAttribute("contenteditable","false");

 await page.evaluate(()=>{window.template.select(14);window.template.author.focus();});
 await page.keyboard.press("Shift+ArrowLeft");
 await open(page,"merge-field");
 await expect(field(page,"merge-field-name")).toHaveValue("recipient");
 await field(page,"merge-field-label").fill("Attendee");
 await action(page,"merge-field").click();
 await page.evaluate(()=>window.template.synchronize());
 await expect(peerChip).toHaveText("Attendee");

 await page.evaluate(()=>window.template.select(0));
 await open(page,"template-slot");
 await field(page,"template-slot-name").fill("intro");
 await field(page,"template-slot-label").fill("Introduction");
 await action(page,"template-slot").click();
 await page.evaluate(()=>window.template.synchronize());
 const peerSlot=page.locator("#b").getByRole("group",{name:"Introduction"});
 await expect(peerSlot.locator('[data-rich-merge-field="recipient"]')).toHaveText("Attendee");
 await action(page,"remove-template-slot").click();
 await page.evaluate(()=>window.template.synchronize());
 await expect(peerSlot).toHaveCount(0);
 await expect(peerChip).toHaveText("Attendee");
 await page.evaluate(async()=>{window.template.a.undo();await window.template.synchronize();});
 await expect(peerSlot).toBeVisible();
 expect(await page.evaluate(()=>window.template.errors)).toEqual([]);
});
