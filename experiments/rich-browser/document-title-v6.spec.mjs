import {test,expect} from "@playwright/test";
import {fileURLToPath} from "node:url";
import {rolldown} from "rolldown";
// Rich V6 document title over the actual Rust/Wasm owner (docs/RICH_LANGUAGE_V6.md slice 13): the title renders as
// a marked level-1 heading with a placeholder, typing stays plain, Enter moves to the body without splitting,
// Backspace at the body start never merges, a multi-line paste keeps the first line, checkpoints restore exactly,
// HTML export/re-import keeps the title, and V5 refuses it.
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
  const bootstrap=(formatVersion,version)=>JSON.stringify({format:"breditor/profile-bootstrap",formatVersion,schema:{name:"example/document-title",version},extensions:[]});
  const paragraph=(id,text)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:text?[{kind:"text",text,formats:[]}]:[]});
  const root=()=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[paragraph("p","Body"),paragraph("q","Second")]});
  const open=profile=>{const binding=profile.descriptor();return profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:root()}));};
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,bootstrap(11,6)),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,2);
  const core=open(profile),host=document.createElement("main"),errors=[];document.body.append(host);
  const editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV6(core,presentation),onError:error=>errors.push(String(error))});
  const select=(block,start,end=start)=>({kind:"setSelection",selection:{kind:"text",anchor:{block,offset:String(start),affinity:"after"},focus:{block,offset:String(end),affinity:"after"}}});
  const children=()=>JSON.parse(core.documentJson()).root.children.map(n=>[n.type.slice(9),n.children.map(r=>r.text).join("")]);
  const titleId=()=>JSON.parse(core.documentJson()).root.children[0].properties["breditor/block-id"];
  window.t={api,bootstrap,open,profile,core,editor,host,errors,select,children,titleId,createRichInterchange};
 });
});

test("V6 reports the title and V5 refuses it",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.t,v5=t.api.compileStandardRichProfileV5(window.rich.wasm,t.bootstrap(10,5));
  try{const old=t.open(v5),before=old.checkpointJson();let refused=false;
   try{old.execute({kind:"setDocumentTitle",data:{text:"Plan",block:"t"}});}catch{refused=true;}
   const out={v6:[t.core.supportsDocumentTitle(),t.profile.descriptor().documentTitleVersion,t.core.documentTitle()],v5:[old.supportsDocumentTitle(),v5.descriptor().documentTitleVersion??null,old.documentTitle()],refused,unchanged:old.checkpointJson()===before};old.dispose();return out;}finally{v5.dispose();}});
 expect(result).toEqual({v6:[true,1,null],v5:[false,null,null],refused:true,unchanged:true});
});

test("an empty title shows its placeholder; typing, Enter, Backspace and paste follow the title rules",async({page})=>{
 await page.evaluate(()=>{const t=window.t;t.editor.execute({kind:"setDocumentTitle",data:{text:""}});});
 const title=page.locator("h1[data-document-title]");
 await expect(title).toHaveAttribute("data-document-title-placeholder","Title");
 await expect(title).toHaveAttribute("data-document-title-empty","");
 const undo=await page.evaluate(()=>window.t.core.view().undoDepth);
 expect(undo).toBe(1);
 await page.evaluate(()=>{const t=window.t;t.editor.execute(t.select(t.titleId(),0));t.editor.focus();});
 await page.keyboard.type("Plan");
 await expect(title).toHaveText("Plan");
 await expect(title).not.toHaveAttribute("data-document-title-empty","");
 // Enter never splits the title: the caret moves to the body start.
 await page.keyboard.press("ArrowLeft");await page.keyboard.press("ArrowLeft");
 await page.keyboard.press("Enter");
 await page.keyboard.type("X");
 expect(await page.evaluate(()=>window.t.children())).toEqual([["document-title","Plan"],["paragraph","XBody"],["paragraph","Second"]]);
 // Backspace at the body start moves to the title end instead of joining.
 await page.keyboard.press("ArrowLeft");
 await page.keyboard.press("Backspace");
 await page.keyboard.type("!");
 expect(await page.evaluate(()=>window.t.children())).toEqual([["document-title","Plan!"],["paragraph","XBody"],["paragraph","Second"]]);
 // A multi-line paste keeps the first line in the title.
 const pasted=await page.evaluate(()=>{const t=window.t;t.editor.pasteText(" A\nsecond line");return t.children();});
 expect(pasted).toEqual([["document-title","Plan! A"],["paragraph","second line"],["paragraph","XBody"],["paragraph","Second"]]);
 const restored=await page.evaluate(()=>{const t=window.t,copy=t.profile.restoreEditor(t.core.checkpointJson());const exact=[copy.documentJson()===t.core.documentJson(),copy.documentTitle()];copy.dispose();return exact;});
 expect(restored).toEqual([true,"Plan! A"]);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("HTML export marks the title and re-imports it into V6; V5 keeps a heading",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.t;
  t.editor.execute({kind:"setDocumentTitle",data:{text:"Plan <A>"}});
  // The whole document keeps its title (a copied range turns it into a heading).
  const adapter=t.createRichInterchange(t.core),exported=adapter.exportHtml(t.core.copyWholeDocument().structuredJson),back=adapter.importHtml(exported.value);
  const first=transfer=>{const n=JSON.parse(transfer.structuredJson).document.root.children[0];return [n.type,n.children.map(r=>r.text).join("")];};
  const v5=t.api.compileStandardRichProfileV5(window.rich.wasm,t.bootstrap(10,5)),old=t.open(v5),downgraded=t.createRichInterchange(old).importHtml(exported.value);old.dispose();v5.dispose();
  return {exported:exported.ok?exported.value:exported.error,back:back.ok?first(back.value):back.error,downgraded:downgraded.ok?first(downgraded.value):downgraded.error,errors:t.errors};});
 expect(result.exported).toContain("<h1 data-breditor-document-title>Plan &lt;A&gt;</h1>");
 expect(result.back).toEqual(["breditor/document-title","Plan <A>"]);
 expect(result.downgraded).toEqual(["breditor/heading","Plan <A>"]);
 expect(result.errors).toEqual([]);
});
