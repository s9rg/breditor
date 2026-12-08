import {test,expect} from "@playwright/test";
import {fileURLToPath} from "node:url";
import {rolldown} from "rolldown";
// Rich V6 explicit per-run text direction over the actual Rust/Wasm owner (docs/RICH_LANGUAGE_V6.md slice 7):
// the Run direction control sets one value over the selection in one Undo step, the explicit `dir` renders inside
// the language span so it wins over the derived one, a caret only changes pending typing formats, checkpoints
// restore exactly, HTML round trips, and V5 refuses the command.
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
  const bootstrap=(formatVersion,version)=>JSON.stringify({format:"breditor/profile-bootstrap",formatVersion,schema:{name:"example/text-direction",version},extensions:[]});
  const lang=tag=>({type:"breditor/text-language",properties:{"breditor/language-tag":tag}});
  const paragraph=(id,runs)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:runs});
  const root=()=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[paragraph("p",[{kind:"text",text:"Call ",formats:[]},{kind:"text",text:"مرحبا",formats:[lang("ar")]},{kind:"text",text:" now",formats:[]}])]});
  const open=profile=>{const binding=profile.descriptor();return profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:root()}));};
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,bootstrap(11,6)),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,2);
  const core=open(profile),host=document.createElement("main"),errors=[];document.body.append(host);
  const editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV6(core,presentation),onError:error=>errors.push(String(error))});
  const select=(start,end=start)=>({kind:"setSelection",selection:{kind:"text",anchor:{block:"p",offset:String(start),affinity:"after"},focus:{block:"p",offset:String(end),affinity:"after"}}});
  const runs=()=>JSON.parse(core.documentJson()).root.children[0].children.map(r=>[r.text,r.formats.map(f=>f.type==="breditor/text-direction"?`dir:${f.properties["breditor/direction"]}`:f.type==="breditor/text-language"?`lang:${f.properties["breditor/language-tag"]}`:f.type).sort().join(" ")]);
  window.t={api,bootstrap,open,profile,core,editor,host,errors,select,runs,createRichInterchange};
 });
});

test("V6 reports run direction and V5 refuses it",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.t,v5=t.api.compileStandardRichProfileV5(window.rich.wasm,t.bootstrap(10,5));
  try{const old=t.open(v5),before=old.checkpointJson();let refused=false;
   try{old.execute({kind:"setSelection",selection:{kind:"text",anchor:{block:"p",offset:"0",affinity:"after"},focus:{block:"p",offset:"4",affinity:"after"}}});old.execute({kind:"setTextDirection",data:{direction:"rtl"}});}catch{refused=true;}
   const out={v6:[t.core.supportsTextDirection(),t.profile.descriptor().textDirectionVersion],v5:[old.supportsTextDirection(),v5.descriptor().textDirectionVersion??null],refused,unchanged:JSON.parse(old.checkpointJson()).document===JSON.parse(before).document};old.dispose();return out;}finally{v5.dispose();}});
 expect(result).toEqual({v6:[true,1],v5:[false,null],refused:true,unchanged:true});
});

test("the Run direction control sets one value in one Undo step and the explicit dir wins inside a language span",async({page})=>{
 const depth=await page.evaluate(()=>{const t=window.t;t.editor.execute(t.select(5,10));return t.core.view().undoDepth;});
 // Choose Left to right for the Arabic run through the toolbar control.
 const control=page.locator('[data-rich-control="text-direction"]');
 await control.locator("summary").click();
 await page.locator('[data-rich-field="text-direction-value"]').selectOption("ltr");
 await page.locator('[data-rich-action="text-direction"]').click();
 await expect.poll(()=>page.evaluate(()=>window.t.runs())).toEqual([["Call ",""],["مرحبا","dir:1 lang:ar"],[" now",""]]);
 expect(await page.evaluate(()=>window.t.core.view().undoDepth)).toBe(depth+1);
 const language=page.locator('[data-rich-text="p"] span.breditor-text-language');
 await expect(language).toHaveAttribute("dir","rtl");
 await expect(language.locator("span.breditor-text-direction")).toHaveAttribute("dir","ltr");
 // The text actually lays out left to right inside the explicit span.
 expect(await language.locator("span.breditor-text-direction").evaluate(span=>getComputedStyle(span).direction)).toBe("ltr");
 // Checkpoint restore is exact; Undo removes only the direction.
 const exact=await page.evaluate(()=>{const t=window.t,copy=t.profile.restoreEditor(t.core.checkpointJson());const same=copy.documentJson()===t.core.documentJson();copy.dispose();return same;});
 expect(exact).toBe(true);
 await page.evaluate(()=>window.t.editor.execute({kind:"undo"}));
 expect(await page.evaluate(()=>window.t.runs())).toEqual([["Call ",""],["مرحبا","lang:ar"],[" now",""]]);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("a caret only changes pending formats; typed text carries the direction; HTML round trips",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.t;t.editor.execute(t.select(14));const depth=t.core.view().undoDepth;
  t.editor.execute({kind:"setTextDirection",data:{direction:"rtl"}});const pendingOnly=t.core.view().undoDepth===depth;
  t.editor.execute({kind:"insertPlainText",text:"!"});
  const adapter=t.createRichInterchange(t.core);t.editor.execute(t.select(0,15));
  const exported=adapter.exportHtml(t.core.clipboard().structuredJson),back=exported.ok?adapter.importHtml(exported.value):null;
  const backRuns=back?.ok?JSON.parse(back.value.structuredJson).document.root.children[0].children.map(r=>[r.text,r.formats.map(f=>f.type).sort().join(" ")]):null;
  return {pendingOnly,runs:t.runs(),html:exported.ok?exported.value:exported.error,backRuns,errors:t.errors};});
 expect(result.pendingOnly).toBe(true);
 expect(result.runs).toEqual([["Call ",""],["مرحبا","lang:ar"],[" now",""],["!","dir:2"]]);
 expect(result.html).toContain('<span dir="rtl">!</span>');
 expect(result.backRuns).toEqual([["Call ",""],["مرحبا","breditor/text-language"],[" now",""],["!","breditor/text-direction"]]);
 expect(result.errors).toEqual([]);
});
