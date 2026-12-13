import {expect,test} from "@playwright/test";

test("the stock V6 presentation opens a document with a merge field and a labelled template slot",async({page})=>{
 await page.goto("/");
 await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const api=await import("/rich.js");
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,JSON.stringify({
   format:"breditor/profile-bootstrap",formatVersion:11,schema:{name:"example/template-presentation",version:6},extensions:[],
  }));
  const {schema,schemaFingerprint}=profile.descriptor();
  const node=(type,properties,children)=>({kind:"element",type:`breditor/${type}`,entityId:null,properties,children});
  const plain=text=>({kind:"text",text,formats:[]});
  const paragraph=node("paragraph",{"breditor/block-id":"lead"},[plain("Hello ")]);
  const body=node("paragraph",{"breditor/block-id":"draft"},[plain("Write here")]);
  const root=node("document",{"breditor/document-id":"template"},[paragraph,body]);
  const core=profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root}));
  const inlinePresentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,2);
  const host=document.createElement("main");
  document.body.append(host);
  const editor=api.mountRichEditor(host,{core,inlinePresentation,toolbar:[]});
  const point={block:"lead",offset:"6",affinity:"after"};
  editor.execute({kind:"insertMergeField",data:{selection:{kind:"text",anchor:point,focus:point},name:"customer",label:"<Customer>",default:null}},false);
  editor.execute({kind:"wrapTemplateSlot",data:{first:"draft",last:"draft",wrapper:"body",name:"body",label:"Draft body",required:true}},false);
 });
 const slot=page.getByRole("group",{name:"Draft body"});
 await expect(slot).toHaveAttribute("data-rich-template-slot","body");
 const field=page.locator('[data-rich-merge-field="customer"]');
 await expect(field).toHaveText("<Customer>");
 await expect(field).toHaveAttribute("contenteditable","false");
 await expect(page.locator('[data-rich-block="lead"]')).toHaveText("Hello <Customer>");
 await expect(slot).toHaveText("Write here");
});
