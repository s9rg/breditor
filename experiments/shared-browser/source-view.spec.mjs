import {test,expect} from "@playwright/test";
import {fileURLToPath} from "node:url";
import {rolldown} from "rolldown";
// Opt-in HTML source view (docs/HTML_SOURCE_VIEW.md) over a real Rust/Wasm shared document writer and a joined
// peer, with the real bounded interchange adapter bundled for this test. The toolbar "HTML source" control exports
// the document, Apply runs one guarded whole-document paste that is one writer-local Undo step, the peer converges
// on it and on its Undo, and a read-only writer can view the source but never apply it.
let interchange="";
test.beforeAll(async()=>{
 const bundle=await rolldown({input:fileURLToPath(new URL("../../packages/breditor-interchange/src/index.ts",import.meta.url)),platform:"browser",logLevel:"silent"});
 interchange=(await bundle.generate({format:"esm"})).output[0].code;await bundle.close();
});
test.beforeEach(async({page})=>{
 await page.route("**/interchange.js",route=>route.fulfill({status:200,contentType:"text/javascript; charset=utf-8",body:interchange}));
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const shared=await import("/shared.js"),{createRichInterchange}=await import("/interchange.js");
  const schema={name:"example/shared-source-view-browser",version:1};
  const profile=shared.compileStandardRichSharedProfileV4(window.sharedTools.wasm,{format:"breditor/shared-rich-profile",formatVersion:4,schema,extensions:[]});
  const descriptor=JSON.parse(profile.descriptor_json());
  const element=(type,id,children)=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id},children});
  const heading=element("heading","title",[{kind:"text",text:"Original title",formats:[]}]);heading.properties["breditor/level"]=2;
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[heading,element("paragraph","body",[{kind:"text",text:"Original body",formats:[]}])]};
  const seed=JSON.stringify({format:"breditor/document",formatVersion:2,schema:descriptor.schema,schemaFingerprint:descriptor.schemaFingerprint,root});
  const a=shared.createSharedDocumentEditor(profile.create(seed,"101")),b=new shared.SharedRichEditor(profile.join_frame("room","202",a.updateFrame()));
  const errors=[],host=document.querySelector("#a");let dom;
  dom=shared.mountSharedDocumentEditor(host,{core:a,coreOwnership:"borrow",selectionEditing:"document-v1",clipboardInterchange:createRichInterchange(a),
   toolbar:[shared.createSharedSourceViewControl(()=>dom.documentSource())],onError:error=>errors.push(String(error))});
  const texts=core=>JSON.parse(core.view().documentJson).root.children.map(node=>node.children.map(child=>child.text??"").join(""));
  window.sourceTest={a,b,dom,errors,texts,
   state:()=>({documentJson:a.view().documentJson,undo:a.view().undoDepth}),
   sync:async()=>{await b.receiveFrame(a.updateFrame());await a.receiveFrame(b.updateFrame());return a.view().documentJson===b.view().documentJson;}};
 });
});
const control=page=>page.locator('#a [data-shared-control="breditor-source-view"]');

test("the toolbar source view applies one writer-local Undo step that the peer converges on",async({page})=>{
 const panel=control(page),text=panel.locator("textarea[data-source-text]");
 await panel.locator("summary").click();
 await expect(text).toBeVisible();await expect(text).toBeFocused();
 await expect(text).toHaveValue(/<h2[^>]*>Original title<\/h2>.*<p[^>]*>Original body<\/p>/s);
 const before=await page.evaluate(()=>window.sourceTest.state());
 await text.fill("<h2>Edited <em>title</em></h2><p>Edited body</p><script>window.pwned=1</script>");
 await panel.locator('[data-source-action="review"]').click();
 await expect(panel.locator('[data-source-action="apply"]')).toBeEnabled();
 await panel.locator('[data-source-action="apply"]').click();
 // Apply closes the panel and publishes exactly one change.
 await expect(panel).not.toHaveAttribute("open","");
 const applied=await page.evaluate(async()=>{const t=window.sourceTest,state=t.state();return {texts:t.texts(t.a),undo:state.undo,equal:await t.sync(),peer:t.texts(t.b),pwned:window.pwned??null};});
 // The whole-document paste keeps the authored final paragraph after the pasted body.
 expect(applied.texts.slice(0,2)).toEqual(["Edited title","Edited body"]);expect(applied.texts.slice(2).every(text=>text==="")).toBe(true);
 expect(applied.undo).toBe(before.undo+1);expect(applied.equal).toBe(true);expect(applied.peer).toEqual(applied.texts);expect(applied.pwned).toBeNull();
 // One writer-local Undo restores the exact document on both writers.
 const undone=await page.evaluate(async()=>{const t=window.sourceTest;t.a.undo();const equal=await t.sync();return {documentJson:t.a.view().documentJson,equal,errors:t.errors};});
 expect(undone).toEqual({documentJson:before.documentJson,equal:true,errors:[]});
});

test("a read-only writer can view the source but cannot review or apply it",async({page})=>{
 await page.evaluate(()=>window.sourceTest.a.setReadOnly(true));
 const before=await page.evaluate(()=>window.sourceTest.state());
 const panel=control(page),text=panel.locator("textarea[data-source-text]");
 await panel.locator("summary").click();
 await expect(text).toBeVisible();await expect(text).toHaveJSProperty("readOnly",true);await expect(text).toHaveValue(/Original body/);
 await expect(panel.locator('[data-source-action="review"]')).toBeHidden();await expect(panel.locator('[data-source-action="apply"]')).toBeHidden();
 // The host API refuses too, and nothing is published to the peer.
 const refused=await page.evaluate(async()=>{const t=window.sourceTest,source=t.dom.documentSource(),read=source.readDocumentSource();let message="";try{source.previewDocumentSource("<p>x</p>",read);}catch(error){message=String(error.message??error);}return {readOnly:read.readOnly,message,equal:await t.sync(),peer:t.texts(t.b)};});
 expect(refused).toEqual({readOnly:true,message:"This document is read-only; its source can be viewed but not applied",equal:true,peer:["Original title","Original body"]});
 expect(await page.evaluate(()=>window.sourceTest.state())).toEqual(before);
});
