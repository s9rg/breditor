import {test,expect} from "@playwright/test";
import {fileURLToPath} from "node:url";
import {rolldown} from "rolldown";
// Rich V6 mention kinds and prefixes over the actual Rust/Wasm owner (docs/RICH_LANGUAGE_V6.md slice 14): a host
// `#` feed of open kinds stores `#` + label in one Undo step, the chip carries `data-mention-prefix`, checkpoints
// restore exactly, HTML export/re-import keeps the prefix, and V5 refuses a prefix.
let interchange="";
test.beforeAll(async()=>{
 const bundle=await rolldown({input:fileURLToPath(new URL("../../packages/breditor-interchange/src/index.ts",import.meta.url)),platform:"browser",logLevel:"silent"});
 interchange=(await bundle.generate({format:"esm"})).output[0].code;await bundle.close();
});
test.beforeEach(async({page})=>{
 await page.route("**/interchange.js",route=>route.fulfill({status:200,contentType:"text/javascript; charset=utf-8",body:interchange}));
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const api=await import("/rich.js"),{createRichInterchange}=await import("/interchange.js");
  const bootstrap=(formatVersion,version)=>JSON.stringify({format:"breditor/profile-bootstrap",formatVersion,schema:{name:"example/mention-kinds",version},extensions:[]});
  const paragraph=(id,text)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:text?[{kind:"text",text,formats:[]}]:[]});
  const root=()=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[paragraph("p","Fix "),paragraph("q","Second")]});
  const open=profile=>{const binding=profile.descriptor();return profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:root()}));};
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,bootstrap(11,6)),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,2);
  const core=open(profile),host=document.createElement("main"),errors=[];document.body.append(host);
  const editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV6(core,presentation),onError:error=>errors.push(String(error))});
  const tickets=[{kind:"ticket",id:"t-7",label:"T-7"},{kind:"ticket",id:"t-8",label:"T-8"}],people=[{kind:"user",id:"u-1",label:"Ann"}];
  // No `core`: the mounted editor itself reports the V6 slice, so the feeds are prefixed.
  const mentions=api.mountRichMentions(editor,{feeds:[{trigger:"#",kinds:["ticket"],items:tickets},{trigger:"@",kinds:["user"],items:people}],onError:error=>errors.push(String(error))});
  const select=(block,start,end=start)=>({kind:"setSelection",selection:{kind:"text",anchor:{block,offset:String(start),affinity:"after"},focus:{block,offset:String(end),affinity:"after"}}});
  const runs=(block="p")=>JSON.parse(core.documentJson()).root.children.find(n=>n.properties["breditor/block-id"]===block).children;
  window.m={api,bootstrap,open,profile,core,editor,host,errors,select,runs,createRichInterchange,mentions};
 });
});
const ticket={type:"breditor/mention",properties:{"breditor/mention-id":"t-7","breditor/mention-kind":"ticket","breditor/mention-label":"T-7","breditor/mention-prefix":"#"}};
const plain=text=>({kind:"text",text,formats:[]});

test("V6 reports mention kinds and V5 refuses a prefix and an open kind",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.m,v5=t.api.compileStandardRichProfileV5(window.rich.wasm,t.bootstrap(10,5));
  try{const old=t.open(v5),before=old.checkpointJson(),sel={kind:"text",anchor:{block:"p",offset:"0",affinity:"after"},focus:{block:"p",offset:"0",affinity:"after"}};let refused=0;
   for(const mention of [{kind:"ticket",id:"t",label:"T",prefix:"#"},{kind:"user",id:"u",label:"U",prefix:"@"},{kind:"ticket",id:"t",label:"T"}])try{old.execute({kind:"insertMention",data:{selection:sel,mention}});}catch{refused++;}
   const out={v6:[t.core.supportsMentionKinds(),t.profile.descriptor().mentionKindVersion,t.profile.descriptor().mentionVersion],v5:[old.supportsMentionKinds(),v5.descriptor().mentionKindVersion??null],refused,unchanged:old.checkpointJson()===before};old.dispose();return out;}finally{v5.dispose();}});
 expect(result).toEqual({v6:[true,1,1],v5:[false,null],refused:3,unchanged:true});
});

test("typing # opens the ticket feed; choosing stores #T-7 with its prefix in one Undo step",async({page})=>{
 await page.evaluate(()=>{const t=window.m;t.editor.execute(t.select("p",4));t.editor.focus();});
 await page.keyboard.type("#t-7");
 const menu=page.locator("[data-breditor-mention]").filter({visible:true});
 await expect(menu.locator("[role=option]")).toHaveText(["T-7"]);
 const undo=await page.evaluate(()=>window.m.core.view().undoDepth);
 await page.keyboard.press("Enter");
 const chip=page.locator('[data-rich-text="p"] .breditor-mention');
 await expect(chip).toHaveText("#T-7");
 await expect(chip).toHaveAttribute("data-mention-kind","ticket");
 await expect(chip).toHaveAttribute("data-mention-prefix","#");
 const inserted=await page.evaluate(()=>({runs:window.m.runs(),undo:window.m.core.view().undoDepth,errors:window.m.errors}));
 expect(inserted).toEqual({runs:[plain("Fix "),{kind:"text",text:"#T-7",formats:[ticket]},plain(" ")],undo:undo+1,errors:[]});
 const after=await page.evaluate(()=>{const t=window.m,restored=t.profile.restoreEditor(t.core.checkpointJson());
  const exact=[restored.documentJson()===t.core.documentJson(),restored.checkpointJson()===t.core.checkpointJson()];restored.dispose();
  t.editor.execute({kind:"undo"});const undone=t.runs();t.editor.execute({kind:"redo"});return {exact,undone,redone:t.runs()};});
 expect(after.undone).toEqual([plain("Fix #t-7")]);
 expect(after.redone).toEqual(inserted.runs);
 expect(after.exact).toEqual([true,true]);
});

test("HTML export names the prefix and re-imports it into V6; V5 keeps the text",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.m,sel={kind:"text",anchor:{block:"p",offset:"4",affinity:"after"},focus:{block:"p",offset:"4",affinity:"after"}};
  t.editor.execute({kind:"insertMention",data:{selection:sel,mention:{kind:"ticket",id:"t-7",label:"T-7",prefix:"#"}}});
  const adapter=t.createRichInterchange(t.core),copy=(t.core.execute(t.select("p",0,8)),t.core.clipboard()),exported=adapter.exportHtml(copy.structuredJson),back=adapter.importHtml(exported.value);
  const mentionOf=transfer=>{let found=null;const walk=n=>{if(n.kind==="text"){found??=n.formats.find(f=>f.type==="breditor/mention")??null;}else n.children.forEach(walk);};walk(JSON.parse(transfer.structuredJson).document.root);return found;};
  const v5=t.api.compileStandardRichProfileV5(window.rich.wasm,t.bootstrap(10,5)),old=t.open(v5),downgraded=t.createRichInterchange(old).importHtml(exported.value);old.dispose();v5.dispose();
  return {live:t.host.querySelector('[data-rich-text="p"] .breditor-mention')?.getAttribute("data-mention-prefix"),exported:exported.ok,html:exported.value,back:back.ok?mentionOf(back.value):back.error,downgraded:downgraded.ok?[mentionOf(downgraded.value),downgraded.value.structuredJson.includes("#T-7")]:downgraded.error,errors:t.errors};});
 expect(result.live).toBe("#");
 expect(result.exported).toBe(true);
 expect(result.html).toContain('<span class="breditor-mention" data-mention-kind="ticket" data-mention-id="t-7" data-mention-prefix="#">#T-7</span>');
 expect(result.back).toEqual(ticket);
 expect(result.downgraded).toEqual([null,true]);
 expect(result.errors).toEqual([]);
});
