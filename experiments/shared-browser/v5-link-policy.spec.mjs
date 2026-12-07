import {test,expect} from "@playwright/test";
// Shared rich V5 (model 15, journal 16) over two real Rust/Wasm writers: the stock Link control inserts a
// mailto: link (safeLinkV2) that renders as a same-window <a href> in both panes, converges on the peer and
// survives a page reload through the exact journal. A shared V4 room's Link control refuses the same target.
const MAILTO="mailto:jane@example.com?subject=Hello%20there";

/** Two writers of one standard shared room of language 4 or 5, optionally restoring writer A from a journal. */
async function install(page,language,journal=null){
 await page.evaluate(async({language,journal})=>{
  const shared=await import("/shared.js"),{createStandardRichInlinePresentationV1}=await import("/rich.js"),tools=window.sharedTools;
  const configuration={format:"breditor/shared-rich-profile",formatVersion:language,schema:{name:`example/shared-v${language}-links`,version:1},extensions:[]};
  const profile=language===5?shared.compileStandardRichSharedProfileV5(tools.wasm,configuration):shared.compileStandardRichSharedProfileV4(tools.wasm,configuration);
  const descriptor=JSON.parse(profile.descriptor_json());
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[
   {kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"p"},children:[{kind:"text",text:"Email Jane",formats:[]}]}]};
  const input={format:"breditor/document",formatVersion:2,schema:descriptor.schema,schemaFingerprint:descriptor.schemaFingerprint,root};
  const a=new shared.SharedRichEditor(journal?profile.restore("room",journal):profile.create(JSON.stringify(input),"101"));
  const b=new shared.SharedRichEditor(profile.join_frame("room","202",a.updateFrame())),errors=[];
  const presentation=createStandardRichInlinePresentationV1(profile.inline_catalog_json(),undefined,a.linkPolicyVersion());
  const mount=(core,name)=>{const toolbar=language===5?shared.createRichSharedToolbarV5(core,presentation):shared.createRichSharedToolbarV4(core,presentation);
   return shared.mountSharedEditor(document.querySelector(`#${name}`),{core,inlinePresentation:presentation,toolbar,label:`Writer ${name}`,onError:error=>errors.push(String(error))});};
  const da=mount(a,"a"),db=mount(b,"b");
  const synchronize=async()=>{const x=a.updateFrame(),y=b.updateFrame();await Promise.all([a.receiveFrame(y),b.receiveFrame(x)]);if(a.documentJson()!==b.documentJson())throw Error("replicas differ");};
  const links=core=>JSON.parse(core.documentJson()).root.children[0].children.flatMap(run=>run.formats.filter(f=>f.type==="breditor-inline/link").map(f=>f.properties["breditor-inline/href"]));
  const select=()=>da.select({kind:"text",anchor:{block:"p",offset:"6",affinity:"after"},focus:{block:"p",offset:"10",affinity:"after"}});
  window.v5={a,b,da,db,profile,descriptor,errors,synchronize,links,select};
 },{language,journal});
}
async function linkViaControl(page,href){
 await page.evaluate(()=>window.v5.select());
 await page.locator('#a [data-shared-control="link"] summary').click();
 await page.locator('#a [data-shared-field="link-href"]').fill(href);
 await page.locator('#a [data-shared-field="link-href"]').press("Enter");
}
test.beforeEach(async({page})=>{await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");});

test("the shared V5 Link control inserts a mailto link that converges, renders and survives reload",async({page})=>{
 await install(page,5);
 expect(await page.evaluate(()=>{const t=window.v5;return {model:t.descriptor.modelVersion,journal:t.descriptor.journalVersion,language:t.a.richLanguageVersion(),policy:t.a.linkPolicyVersion(),descriptor:t.descriptor.linkPolicyVersion};}))
  .toEqual({model:15,journal:16,language:5,policy:2,descriptor:2});
 await linkViaControl(page,"MAILTO:jane@example.com?subject=Hello%20there");
 const anchor=page.locator('#a [data-rich-text="p"] a');
 await expect(anchor).toHaveText("Jane");await expect(anchor).toHaveAttribute("href",MAILTO);
 expect(await anchor.evaluate(a=>[a.hasAttribute("target"),a.hasAttribute("rel")])).toEqual([false,false]);
 const synced=await page.evaluate(async()=>{const t=window.v5;await t.synchronize();return {a:t.links(t.a),b:t.links(t.b),depth:t.a.view().undoDepth,errors:t.errors};});
 expect(synced).toEqual({a:[MAILTO],b:[MAILTO],depth:1,errors:[]});
 await expect(page.locator('#b [data-rich-text="p"] a')).toHaveAttribute("href",MAILTO);
 // tel: through the same control replaces the target on both peers.
 await linkViaControl(page,"tel:+1-555-555-0100");
 await expect(anchor).toHaveAttribute("href","tel:+1-555-555-0100");
 await page.evaluate(async()=>{await window.v5.synchronize();});
 await expect(page.locator('#b [data-rich-text="p"] a')).toHaveAttribute("href","tel:+1-555-555-0100");
 await linkViaControl(page,MAILTO);
 const saved=await page.evaluate(async()=>{const t=window.v5;await t.synchronize();const journal=t.a.checkpointJson();sessionStorage.setItem("v5-journal",journal);return {journal,document:t.a.documentJson()};});
 await page.reload();await expect(page.locator("#status")).toHaveText("Ready");
 const journal=await page.evaluate(()=>sessionStorage.getItem("v5-journal"));
 expect(journal).toBe(saved.journal);
 await install(page,5,journal);
 await expect(page.locator('#a [data-rich-text="p"] a')).toHaveAttribute("href",MAILTO);
 await expect(page.locator('#b [data-rich-text="p"] a')).toHaveAttribute("href",MAILTO);
 expect(await page.evaluate(()=>({document:window.v5.a.documentJson(),journal:window.v5.a.checkpointJson()}))).toEqual(saved);
 // A shared V4 profile refuses the V5 journal.
 expect(await page.evaluate(async journal=>{const shared=await import("/shared.js");const v4=shared.compileStandardRichSharedProfileV4(window.sharedTools.wasm,{format:"breditor/shared-rich-profile",formatVersion:4,schema:{name:"example/shared-v5-links",version:1},extensions:[]});
  try{v4.restore("room",journal).free();return false;}catch{return true;}finally{v4.free();}},journal)).toBe(true);
});

test("a shared V4 Link control refuses the same mailto target and both peers stay unchanged",async({page})=>{
 await install(page,4);
 expect(await page.evaluate(()=>({language:window.v5.a.richLanguageVersion(),policy:window.v5.a.linkPolicyVersion(),descriptor:window.v5.descriptor.linkPolicyVersion??null}))).toEqual({language:4,policy:1,descriptor:null});
 const before=await page.evaluate(()=>window.v5.a.documentJson());
 await linkViaControl(page,MAILTO);
 await expect(page.locator('#a [data-rich-text="p"] a')).toHaveCount(0);
 const after=await page.evaluate(async()=>{const t=window.v5;await t.synchronize();return {a:t.a.documentJson(),b:t.b.documentJson(),depth:t.a.view().undoDepth};});
 expect(after).toEqual({a:before,b:before,depth:0});
 // The refusal is reported with the safeLinkV1 guidance; the native owner refuses the target too.
 expect(await page.evaluate(()=>window.v5.errors.join(" "))).toContain("http:// or https://");
 expect(await page.evaluate(href=>{const t=window.v5;try{t.a.dispatch({commands:[{kind:"set_format",data:{block:"p",offset:6,length:4,format:{type:"breditor-inline/link",properties:{"breditor-inline/href":href,"breditor-inline/new-window":false}},enabled:true}}]});return false;}catch{return true;}},MAILTO)).toBe(true);
 expect(await page.evaluate(()=>window.v5.a.documentJson())).toBe(before);
});
