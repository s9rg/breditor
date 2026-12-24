import {test,expect} from "@playwright/test";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {rolldown} from "rolldown";
/**
 * The captured (real) Chromium, Firefox, WebKit, Cocoa HTML Writer, Word and Excel for Mac and Google Sheets (web)
 * clipboard payloads of packages/breditor-interchange/tests/fixtures/captured/ through real native V4 Wasm admission: import,
 * one guarded paste, checkpoint restore, semantic HTML export and re-import of the restored document.
 */
const captured=file=>JSON.parse(readFileSync(new URL(`../../packages/breditor-interchange/tests/fixtures/captured/${file}.json`,import.meta.url),"utf8")).html;
const captures={...Object.fromEntries(["chromium","firefox","webkit","cocoa","word-desktop","excel-desktop"].map(name=>[name,captured(`${name}-macos`)])),"google-sheets-web":captured("google-sheets-web")};
test("admits, pastes, restores and re-exports every captured producer payload natively",async({page})=>{
 const graph=await rolldown({input:fileURLToPath(new URL("../../packages/breditor-interchange/src/index.ts",import.meta.url)),platform:"browser",logLevel:"silent"});
 const js=(await graph.generate({format:"esm"})).output[0].code;await graph.close();
 await page.route("**/captured-interchange.js",route=>route.fulfill({body:js,contentType:"text/javascript"}));
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 const results=await page.evaluate(async captures=>{
  const api=await import("/rich.js"),{createRichInterchange}=await import("/captured-interchange.js");
  const profile=api.compileStandardRichProfileV4(window.rich.wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:9,schema:{name:"example/captured-producers",version:1},extensions:[]}));
  const {schema,schemaFingerprint}=profile.descriptor();
  const seed=JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},
   children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"base"},children:[]}]}});
  const text=node=>node.kind==="text"?node.text:(node.children??[]).map(text).join("");
  const outline=root=>root.children.map(node=>`${node.type.slice(9)}:${text(node)}`);
  const formats=node=>node.kind==="text"?node.formats.map(f=>f.type):(node.children??[]).flatMap(formats);
  const out={};
  try{
   for(const [name,html] of Object.entries(captures)){
    const owner=profile.createDocumentEditor(seed);let reopened;
    try{
     const adapter=createRichInterchange(owner),admitted=adapter.importHtml(html);
     if(!admitted.ok)throw Error(`${name}: ${admitted.error}`);
     const imported=outline(JSON.parse(admitted.value.structuredJson).document.root);
     const history=owner.view().revision;
     owner.selectDocument();owner.pasteDocumentClipboard(admitted.value.structuredJson,`captured-${name}`,owner.view().revision);
     const checkpoint=owner.checkpointJson();
     reopened=profile.restoreDocumentEditor(checkpoint);
     const restored=outline(JSON.parse(reopened.documentJson()).root),exact=reopened.checkpointJson()===checkpoint;
     reopened.selectDocument();
     const exported=createRichInterchange(reopened).exportHtml(reopened.copyDocument().structuredJson);
     if(!exported.ok)throw Error(`${name} export: ${exported.error}`);
     const again=createRichInterchange(reopened).importHtml(exported.value);
     if(!again.ok)throw Error(`${name} reimport: ${again.error}`);
     out[name]={imported,restored,formats:[...new Set(formats(JSON.parse(reopened.documentJson()).root))].sort(),reimported:outline(JSON.parse(again.value.structuredJson).document.root),exact,
      changed:owner.view().revision!==history,losses:admitted.losses.map(l=>l.code)};
    }finally{reopened?.dispose();owner.dispose();}
   }
  }finally{profile.dispose();}
  return out;
 },captures);
 for(const [name,result] of Object.entries(results)){
  expect(result.exact,name).toBe(true);expect(result.changed,name).toBe(true);
  // The guarded document paste keeps a terminal caret paragraph after flow content.
  expect(result.restored.slice(0,result.imported.length),name).toEqual(result.imported);
  expect(result.reimported.slice(0,result.imported.length),name).toEqual(result.imported);
  expect(result.imported.length,name).toBeGreaterThan(name==="excel-desktop"||name==="google-sheets-web"?0:5);
 }
 expect(results.chromium.imported).toContain("heading:Field notes\nRiver survey, week 3");
 expect(results.firefox.imported).toContain("blockquote:Rivers are the arteries of the landscape.— Survey handbook");
 expect(results.webkit.imported).toContain("ordered-list:Calibrate the meter twice per site.Zero against still waterCheck the old new impellerRecord depth, flow and “visible turbidity”.");
 expect(results.cocoa.imported).toContain("paragraph:River survey, week 3");
 expect(results["word-desktop"].imported).toContain("ordered-list:Alpha itemFirst romanSecond romanBeta item");
 expect(results["excel-desktop"].imported[0]).toMatch(/^table:Regional summary/);
 // Sheets' merged header, same-cell break, displayed numbers and run marks survive native admission and restore.
 expect(results["google-sheets-web"].imported[0]).toBe("table:Breditor fixture reportItemCountPriceApples12$1.50Pears$2.25Two-line\ncell text3$0.75Total1512.5%Example sitemixed boldred text");
 expect(results["google-sheets-web"].formats).toEqual(expect.arrayContaining(["breditor-inline/background-color","breditor-inline/italic","breditor-inline/link","breditor-inline/strike","breditor-inline/text-color","breditor-inline/underline","breditor/strong"]));
});
