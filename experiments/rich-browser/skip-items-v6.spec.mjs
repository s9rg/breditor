import {test,expect} from "@playwright/test";
import {fileURLToPath} from "node:url";
import {rolldown} from "rolldown";
// Rich V6 skip-level list items over the actual Rust/Wasm owner (docs/RICH_LANGUAGE_V6.md slice 3): Tab on a list's
// first item wraps it into a skip item that renders with no marker, Backspace at the start of that item outdents it
// back (each one Undo step), HTML export/re-import keeps the gap, and V5 refuses a skip item.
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
  const bootstrap=(formatVersion,version)=>JSON.stringify({format:"breditor/profile-bootstrap",formatVersion,schema:{name:"example/skip-items",version},extensions:[]});
  const paragraph=(id,text)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:[{kind:"text",text,formats:[]}]});
  const item=id=>({kind:"element",type:"breditor/list-item",entityId:null,properties:{"breditor/block-id":id},children:[paragraph(`${id}-p`,id)]});
  const root=()=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[paragraph("intro","Intro"),{kind:"element",type:"breditor/ordered-list",entityId:null,properties:{"breditor/block-id":"num","breditor/start":1},children:[item("a"),item("b")]}]});
  const open=profile=>{const binding=profile.descriptor();return profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:root()}));};
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,bootstrap(11,6)),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,2);
  const core=open(profile),host=document.createElement("main"),errors=[];document.body.append(host);
  const editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV6(core,presentation),onError:error=>errors.push(String(error))});
  const select=(block,offset)=>({kind:"setSelection",selection:{kind:"text",anchor:{block,offset:String(offset),affinity:"after"},focus:{block,offset:String(offset),affinity:"after"}}});
  const shape=node=>node.type==="breditor/list-item"?(node.children.length===1&&/list$/u.test(node.children[0].type)?{skip:shape(node.children[0])}:node.children.map(c=>c.type==="breditor/paragraph"?c.children.map(r=>r.text).join(""):shape(c))):node.children.map(shape);
  // The intro paragraph keeps the list off the document start: WebKit fires no beforeinput for Backspace there.
  const lists=()=>JSON.parse(core.documentJson()).root.children.slice(1).map(shape);
  window.t={api,bootstrap,open,profile,core,editor,host,errors,select,lists,createRichInterchange};
 });
});

test("V6 reports skip items and V5 refuses one",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.t,v5=t.api.compileStandardRichProfileV5(window.rich.wasm,t.bootstrap(10,5));
  try{const old=t.open(v5),before=old.checkpointJson();let refused=false;
   try{old.execute({kind:"indentListItems",data:{container:"num",first:"a",last:"a",nested:{block:"deep",start:1},skipItem:"s"}});}catch{refused=true;}
   const out={v6:[t.core.supportsSkipItems(),t.profile.descriptor().skipItemVersion],v5:[old.supportsSkipItems(),v5.descriptor().skipItemVersion??null],refused,unchanged:old.checkpointJson()===before};old.dispose();return out;}finally{v5.dispose();}});
 expect(result).toEqual({v6:[true,1],v5:[false,null],refused:true,unchanged:true});
});

test("Tab on the first item makes a marker-free skip item; Backspace outdents it back",async({page})=>{
 await page.evaluate(()=>{const t=window.t;t.editor.execute(t.select("a-p",0));t.editor.focus();});
 const undo=await page.evaluate(()=>window.t.core.view().undoDepth);
 await page.keyboard.press("Tab");
 expect(await page.evaluate(()=>window.t.lists())).toEqual([[{skip:[["a"]]},["b"]]]);
 const skip=page.locator("li[data-rich-skip-item]");
 await expect(skip).toHaveCount(1);
 expect(await skip.evaluate(li=>getComputedStyle(li).listStyleType)).toBe("none");
 expect(await page.evaluate(()=>window.t.core.view().undoDepth)).toBe(undo+1);
 const restored=await page.evaluate(()=>{const t=window.t,copy=t.profile.restoreEditor(t.core.checkpointJson());const exact=copy.documentJson()===t.core.documentJson();copy.dispose();return exact;});
 expect(restored).toBe(true);
 // As in details-v4: put the caret at the item start through the editor, then press a real Backspace.
 await page.evaluate(()=>window.t.editor.execute(window.t.select("a-p",0)));await page.keyboard.press("Backspace");
 expect(await page.evaluate(()=>window.t.lists())).toEqual([[["a"],["b"]]]);
 await expect(skip).toHaveCount(0);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("HTML export keeps the gap and re-imports it into V6; V5 adds an empty head",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.t;
  t.editor.execute({kind:"indentListItems",data:{container:"num",first:"a",last:"a",nested:{block:"deep",start:1},skipItem:"s"}});
  const adapter=t.createRichInterchange(t.core),exported=adapter.exportHtml(t.core.copyWholeDocument().structuredJson),back=adapter.importHtml(exported.value);
  const first=transfer=>{const item=JSON.parse(transfer.structuredJson).document.root.children[1].children[0];return item.children.map(c=>c.type);};
  const v5=t.api.compileStandardRichProfileV5(window.rich.wasm,t.bootstrap(10,5)),old=t.open(v5),downgraded=t.createRichInterchange(old).importHtml(exported.value);old.dispose();v5.dispose();
  return {exported:exported.ok?exported.value:exported.error,back:back.ok?first(back.value):back.error,downgraded:downgraded.ok?first(downgraded.value):downgraded.error,errors:t.errors};});
 expect(result.exported).toContain('<li style="list-style-type:none"><ol start="1">');
 expect(result.back).toEqual(["breditor/ordered-list"]);
 expect(result.downgraded).toEqual(["breditor/paragraph","breditor/ordered-list"]);
 expect(result.errors).toEqual([]);
});
