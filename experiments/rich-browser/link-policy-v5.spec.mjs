import {test,expect} from "@playwright/test";
// Rich V5 (bootstrap V10) over the actual Rust/Wasm owner: exactly V4 with the safeLinkV2 link URL
// policy. The real Link toolbar control inserts a mailto: link, it renders as a same-window <a href>,
// and it survives a reload through the fingerprint-bound RichDocumentSessionStore. A V4 editor's
// Link control refuses the same target and leaves the document unchanged.
const MAILTO="mailto:jane@example.com?subject=Hello%20there";

async function ready(page){await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");}
/** Mount one standard editor of rich language 4 or 5; reinstalled after every reload. */
async function install(page,language,checkpointJson=null){
 await page.evaluate(async({language,checkpointJson})=>{
  const api=await import("/rich.js");
  const bootstrap=JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:language===5?10:9,schema:{name:"breditor-editor/standard",version:language},extensions:[]});
  const profile=language===5?api.compileStandardRichProfileV5(window.rich.wasm,bootstrap):api.compileStandardRichProfileV4(window.rich.wasm,bootstrap);
  const binding=profile.descriptor();
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[
   {kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"p"},children:[{kind:"text",text:"Email Jane",formats:[]}]}]};
  const core=checkpointJson?profile.restoreDocumentEditor(checkpointJson):profile.createDocumentEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root}));
  const presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,core.linkPolicyVersion());
  const host=document.createElement("main"),errors=[];document.body.append(host);
  const toolbar=language===5?api.createRichToolbarV5(core,presentation):api.createRichToolbarV4(core,presentation);
  const editor=api.mountDocumentRichEditor(host,{core,selectionEditing:"document-v1",inlinePresentation:presentation,toolbar,onError:error=>errors.push(String(error))});
  const select=(start,end)=>editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block:"p",offset:String(start),affinity:"after"},focus:{block:"p",offset:String(end),affinity:"after"}}},true);
  const links=()=>JSON.parse(core.documentJson()).root.children[0].children.flatMap(run=>run.formats.filter(f=>f.type==="breditor-inline/link").map(f=>f.properties["breditor-inline/href"]));
  window.v5={api,profile,binding,core,editor,errors,select,links,language};
 },{language,checkpointJson});
}
const field=id=>`[data-rich-field="${id}"]`;
async function linkViaControl(page,href){
 await page.evaluate(()=>window.v5.select(6,10));
 await page.keyboard.press("Control+k");
 await expect(page.locator(field("link-href"))).toBeFocused();
 await page.locator(field("link-href")).fill(href);
 await page.locator(field("link-href")).press("Enter");
}

test("a V5 Link control inserts a mailto link that renders and survives reload",async({page})=>{
 const name=`link-policy-v5:${test.info().project.name}:${Date.now()}`;
 await ready(page);await install(page,5);
 expect(await page.evaluate(()=>({language:window.v5.core.richLanguageVersion(),policy:window.v5.core.linkPolicyVersion(),descriptor:window.v5.binding.linkPolicyVersion}))).toEqual({language:5,policy:2,descriptor:2});
 await linkViaControl(page,"MAILTO:jane@example.com?subject=Hello%20there");
 const anchor=page.locator('[data-rich-text="p"] a');
 await expect(anchor).toHaveText("Jane");
 await expect(anchor).toHaveAttribute("href",MAILTO);
 // A contact link never opens a new window.
 expect(await anchor.evaluate(a=>[a.hasAttribute("target"),a.hasAttribute("rel")])).toEqual([false,false]);
 expect(await page.evaluate(()=>({links:window.v5.links(),errors:window.v5.errors}))).toEqual({links:[MAILTO],errors:[]});
 // tel: through the same control, replacing the target.
 await linkViaControl(page,"tel:+1-555-555-0100");
 await expect(anchor).toHaveAttribute("href","tel:+1-555-555-0100");
 await linkViaControl(page,MAILTO);
 const saved=await page.evaluate(async name=>{
  const t=window.v5,store=await t.api.RichDocumentSessionStore.open(name,{richLanguage:5,schemaFingerprint:t.binding.schemaFingerprint});
  const checkpointJson=t.core.checkpointJson();await store.save(checkpointJson);await store.flush();store.close();
  return {checkpointJson,documentJson:t.core.documentJson(),fingerprint:t.binding.schemaFingerprint};
 },name);
 await page.reload();await expect(page.locator("#status")).toHaveText("Ready");
 const restored=await page.evaluate(async({name,fingerprint})=>{
  const api=await import("/rich.js"),store=await api.RichDocumentSessionStore.open(name,{richLanguage:5,schemaFingerprint:fingerprint});
  try{const checkpointJson=await store.load();
   // A V4 store never reads the V5 record.
   const v4=await api.RichDocumentSessionStore.open(name,{richLanguage:4,schemaFingerprint:fingerprint});let v4Refused=false;try{await v4.load();}catch{v4Refused=true;}finally{v4.close();}
   return {checkpointJson,v4Refused};}finally{store.close();}
 },{name,fingerprint:saved.fingerprint});
 expect(restored).toEqual({checkpointJson:saved.checkpointJson,v4Refused:true});
 await install(page,5,restored.checkpointJson);
 await expect(page.locator('[data-rich-text="p"] a')).toHaveAttribute("href",MAILTO);
 expect(await page.evaluate(()=>window.v5.core.documentJson())).toBe(saved.documentJson);
 // A V4 profile refuses the V5 checkpoint outright.
 expect(await page.evaluate(checkpoint=>{const t=window.v5,v4=t.api.compileStandardRichProfileV4(window.rich.wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:9,schema:{name:"breditor-editor/standard",version:4},extensions:[]}));try{v4.restoreDocumentEditor(checkpoint).dispose();return false;}catch{return true;}finally{v4.dispose();}},restored.checkpointJson)).toBe(true);
});

test("a V4 Link control refuses the same mailto target and leaves the document unchanged",async({page})=>{
 await ready(page);await install(page,4);
 expect(await page.evaluate(()=>({language:window.v5.core.richLanguageVersion(),policy:window.v5.core.linkPolicyVersion(),descriptor:window.v5.binding.linkPolicyVersion??null}))).toEqual({language:4,policy:1,descriptor:null});
 const before=await page.evaluate(()=>window.v5.core.documentJson());
 await linkViaControl(page,MAILTO);
 await expect(page.locator('[data-rich-text="p"] a')).toHaveCount(0);
 expect(await page.evaluate(()=>window.v5.core.documentJson())).toBe(before);
 // The native owner refuses it too, even without the control.
 expect(await page.evaluate(href=>{const t=window.v5;try{t.core.execute({kind:"setImageLink",data:{image:"none",href}});return false;}catch{return true;}},MAILTO)).toBe(true);
 // http(s) still works through the same control.
 await linkViaControl(page,"https://example.com/");
 await expect(page.locator('[data-rich-text="p"] a')).toHaveAttribute("href","https://example.com/");
});
