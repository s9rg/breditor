import {test,expect} from "@playwright/test";
import {fileURLToPath} from "node:url";
import {rolldown} from "rolldown";
// Opt-in HTML source view (docs/HTML_SOURCE_VIEW.md) over an ordinary (original selection family) Rust/Wasm shared
// writer and a joined peer, with the real bounded interchange adapter bundled for this test. Opening the source never
// selects the document; Apply is one native whole-document replacement, one writer-local Undo step whose Undo
// restores the previous text and caret; the peer converges, also across a concurrent peer edit; a read-only writer
// can view the source but never apply it.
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
  const schema={name:"example/shared-source-view-original",version:1};
  const profile=shared.compileStandardRichSharedProfileV4(window.sharedTools.wasm,{format:"breditor/shared-rich-profile",formatVersion:4,schema,extensions:[]});
  const descriptor=JSON.parse(profile.descriptor_json());
  const element=(type,id,children)=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id},children});
  const heading=element("heading","title",[{kind:"text",text:"Original title",formats:[]}]);heading.properties["breditor/level"]=2;
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[heading,element("paragraph","body",[{kind:"text",text:"Original body",formats:[]}])]};
  const seed=JSON.stringify({format:"breditor/document",formatVersion:2,schema:descriptor.schema,schemaFingerprint:descriptor.schemaFingerprint,root});
  const a=new shared.SharedRichEditor(profile.create(seed,"101")),b=new shared.SharedRichEditor(profile.join_frame("room","202",a.updateFrame()));
  const errors=[],host=document.querySelector("#a");let dom;
  dom=shared.mountSharedEditor(host,{core:a,coreOwnership:"borrow",clipboardInterchange:createRichInterchange(a),
   toolbar:[shared.createSharedSourceViewControl(()=>dom.documentSource())],onError:error=>errors.push(String(error))});
  const texts=core=>JSON.parse(core.view().documentJson).root.children.map(node=>node.children.map(child=>child.text??"").join(""));
  window.sourceTest={a,b,dom,errors,texts,
   state:()=>({documentJson:a.view().documentJson,undo:a.view().undoDepth,revision:a.view().revision,selection:a.view().selection}),
   sync:async()=>{await b.receiveFrame(a.updateFrame());await a.receiveFrame(b.updateFrame());return a.view().documentJson===b.view().documentJson;}};
 });
});
const control=page=>page.locator('#a [data-shared-control="breditor-source-view"]');
const surface=page=>page.locator("#a .breditor-shared-surface");

test("ordinary writer: one Undo step that restores text and caret, and the peer converges",async({page})=>{
 await surface(page).getByText("Original body").click();await page.keyboard.press("End");await page.keyboard.type("!");
 await expect(surface(page)).toContainText("Original body!");
 const before=await page.evaluate(()=>window.sourceTest.state());
 expect(before.selection).toMatchObject({kind:"text",anchor:{block:"body",offset:"14"}});
 const panel=control(page),text=panel.locator("textarea[data-source-text]");
 await panel.locator("summary").click();
 await expect(text).toBeVisible();await expect(text).toHaveValue(/<h2[^>]*>Original title<\/h2>.*<p[^>]*>Original body!<\/p>/s);
 // Opening is a pure export: no document selection and no selection publication.
 const opened=await page.evaluate(()=>window.sourceTest.state());expect(opened.revision).toBe(before.revision);expect(opened.selection).toEqual(before.selection);
 await text.fill("<h2>Edited <em>title</em></h2><p>Edited body</p><script>window.pwned=1</script>");
 await panel.locator('[data-source-action="review"]').click();
 await panel.locator('[data-source-action="apply"]').click();
 await expect(panel).not.toHaveAttribute("open","");
 const applied=await page.evaluate(async()=>{const t=window.sourceTest,state=t.state();return {texts:t.texts(t.a),undo:state.undo,selection:state.selection,equal:await t.sync(),peer:t.texts(t.b),pwned:window.pwned??null,errors:t.errors};});
 expect(applied.texts.slice(0,2)).toEqual(["Edited title","Edited body"]);expect(applied.texts.slice(2).every(value=>value==="")).toBe(true);
 expect(applied.undo).toBe(before.undo+1);expect(applied.equal).toBe(true);expect(applied.peer).toEqual(applied.texts);expect(applied.pwned).toBeNull();expect(applied.errors).toEqual([]);
 expect(applied.selection.kind).toBe("text");expect(applied.selection.anchor).toEqual(applied.selection.focus);
 // Real keyboard Undo: the exact previous content and caret come back on both writers.
 await surface(page).focus();await page.keyboard.press(process.platform==="darwin"?"Meta+z":"Control+z");
 await expect(surface(page)).toContainText("Original body!");
 const undone=await page.evaluate(async()=>{const t=window.sourceTest,state=t.state();return {documentJson:state.documentJson,selection:state.selection,undo:state.undo,equal:await t.sync()};});
 expect(undone).toEqual({documentJson:before.documentJson,selection:before.selection,undo:before.undo,equal:true});
});

test("ordinary writer: a concurrent peer edit converges across Apply, Undo and Redo",async({page})=>{
 const panel=control(page),text=panel.locator("textarea[data-source-text]");
 await panel.locator("summary").click();await text.fill("<p>Mine</p>");
 await panel.locator('[data-source-action="review"]').click();
 // The peer edits offline; its root is not observed by the replacement and survives it.
 await page.evaluate(()=>window.sourceTest.b.dispatch({commands:[{kind:"insert_blocks",data:{parent:null,before:null,nodes:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"peer"},children:[{kind:"text",text:"Peer root",formats:[]}]}]}}]}));
 await panel.locator('[data-source-action="apply"]').click();
 const result=await page.evaluate(async()=>{const t=window.sourceTest,out=[];
  out.push({equal:await t.sync(),texts:t.texts(t.a)});t.a.undo();out.push({equal:await t.sync(),texts:t.texts(t.a)});t.a.redo();out.push({equal:await t.sync(),texts:t.texts(t.a)});return {out,errors:t.errors};});
 expect(result.errors).toEqual([]);
 for(const step of result.out){expect(step.equal).toBe(true);expect(step.texts).toContain("Peer root");}
 expect(result.out[0].texts).toContain("Mine");expect(result.out[0].texts).not.toContain("Original body");
 expect(result.out[1].texts).toEqual(expect.arrayContaining(["Original title","Original body","Peer root"]));expect(result.out[1].texts).not.toContain("Mine");
 expect(result.out[2].texts).toEqual(result.out[0].texts);
});

test("ordinary writer: read-only can view the source but cannot review or apply it",async({page})=>{
 await page.evaluate(()=>window.sourceTest.a.setReadOnly(true));
 const before=await page.evaluate(()=>window.sourceTest.state());
 const panel=control(page),text=panel.locator("textarea[data-source-text]");
 await panel.locator("summary").click();
 await expect(text).toBeVisible();await expect(text).toHaveJSProperty("readOnly",true);await expect(text).toHaveValue(/Original body/);
 await expect(panel.locator('[data-source-action="review"]')).toBeHidden();await expect(panel.locator('[data-source-action="apply"]')).toBeHidden();
 const refused=await page.evaluate(async()=>{const t=window.sourceTest,source=t.dom.documentSource(),read=source.readDocumentSource();let message="";try{source.previewDocumentSource("<p>x</p>",read);}catch(error){message=String(error.message??error);}return {readOnly:read.readOnly,message,equal:await t.sync(),peer:t.texts(t.b)};});
 expect(refused).toEqual({readOnly:true,message:"This document is read-only; its source can be viewed but not applied",equal:true,peer:["Original title","Original body"]});
 // Receiving the peer's frame may advance the revision; content, history and selection are untouched.
 const {revision:_after,...after}=await page.evaluate(()=>window.sourceTest.state()),{revision:_before,...expected}=before;
 expect(after).toEqual(expected);
});
