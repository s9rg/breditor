import {test,expect} from "@playwright/test";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {rolldown} from "rolldown";
// Task items pasted from GitHub, Notion and Google Docs (docs/RICH_INTERCHANGE.md, "Task items from GitHub,
// Notion and Google Docs") through the actual Rust/Wasm V4 owner: the reconstructed producer fixtures are admitted,
// pasted, checkpointed and reopened, and their Markdown and HTML exports re-import to the same task tree.
const fixtures=["github","notion-export","notion-page","google-docs","google-docs-glyphs"];
const source=name=>readFileSync(new URL(`../../packages/breditor-interchange/tests/fixtures/task-lists/${name}.html`,import.meta.url),"utf8");
test("admits producer task lists natively and round trips them through Markdown and HTML",async({page})=>{
 const bundle=await rolldown({input:fileURLToPath(new URL("../../packages/breditor-interchange/src/index.ts",import.meta.url)),platform:"browser",logLevel:"silent"});
 const js=(await bundle.generate({format:"esm"})).output[0].code;await bundle.close();
 await page.route("**/task-list-interchange.js",r=>r.fulfill({body:js,contentType:"text/javascript"}));
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 const result=await page.evaluate(async sources=>{
  const api=await import("/rich.js"),{createRichInterchange}=await import("/task-list-interchange.js");
  const profile=api.compileStandardRichProfileV4(window.rich.wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:9,schema:{name:"example/task-list-paste",version:1},extensions:[]}));
  const {schema,schemaFingerprint}=profile.descriptor();
  // Task structure and text only: `[x] text` per item, nested items indented.
  const tasks=(node,depth=0)=>node.kind!=="element"?[]:node.type==="breditor/task-item"
   ?[`${"  ".repeat(depth)}[${node.properties["breditor/checked"]?"x":" "}] ${node.children[0].children.map(run=>run.text??"").join("")}`,...node.children.slice(1).flatMap(child=>tasks(child,depth+1))]
   :["breditor/paragraph","breditor/heading"].includes(node.type)?[]:node.children.flatMap(child=>tasks(child,depth));
  const out={};
  for(const [name,html] of Object.entries(sources)){
   const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"base"},children:[]}]};
   const owner=profile.createDocumentEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root}));
   try{
    const adapter=createRichInterchange(owner),admitted=adapter.importHtml(html);
    if(!admitted.ok){out[name]={error:admitted.error};continue;}
    const transfer=tasks(JSON.parse(admitted.value.structuredJson).document.root);
    owner.selectDocument();owner.pasteDocumentClipboard(admitted.value.structuredJson,`paste-${name}`,owner.view().revision);
    const checkpoint=owner.checkpointJson(),reopened=profile.restoreDocumentEditor(checkpoint);
    let restored;try{restored=tasks(JSON.parse(reopened.documentJson()).root);}finally{reopened.dispose();}
    const markdown=adapter.exportMarkdown(admitted.value.structuredJson),exported=adapter.exportHtml(admitted.value.structuredJson);
    const viaMarkdown=markdown.ok?adapter.importMarkdown(markdown.value):markdown,viaHtml=exported.ok?adapter.importHtml(exported.value):exported;
    out[name]={transfer,restored,
     markdown:viaMarkdown.ok?tasks(JSON.parse(viaMarkdown.value.structuredJson).document.root):viaMarkdown.error,
     html:viaHtml.ok?tasks(JSON.parse(viaHtml.value.structuredJson).document.root):viaHtml.error,
     losses:Object.fromEntries(admitted.losses.map(loss=>[loss.code,loss.count]))};
   }finally{owner.dispose();}
  }
  profile.dispose();return out;
 },Object.fromEntries(fixtures.map(name=>[name,source(name)])));
 const expected={
  github:["[x] Merge #42","[ ] Update CHANGELOG.md for v2.1","  [x] Breaking changes","  [ ] Ask @octo-example to review","[ ] Old step replaced","[x] Tag the release"],
  "notion-export":["[x] Draft the press release","[ ] Book the venue by @December 4, 2026","  [ ] Confirm catering with @Ada Example","  [x] Sign the contract","[ ] Send the follow-up @Tomorrow 9:00 AM"],
  "notion-page":["[x] Write the launch post","[ ] Review with @Grace Example due @December 9, 2026","  [x] Share the draft"],
  "google-docs":["[x] Reserve the room","[ ] Send the agenda","  [x] Draft it","  [ ] Get sign-off"],
  "google-docs-glyphs":["[x] Pack the charger","[ ] Print tickets","  [x] Seat 12A","[ ] Old plan kept struck"],
 };
 for(const name of fixtures){
  const value=result[name];expect(value.error,name).toBeUndefined();
  // The native document paste adds nothing to the task tree; reopening the checkpoint keeps it exactly.
  expect({transfer:value.transfer,restored:value.restored,markdown:value.markdown,html:value.html},name).toEqual({transfer:expected[name],restored:expected[name],markdown:expected[name],html:expected[name]});
 }
 // A V4 owner admits bookmarks: Notion's UUID block ids on the heading and paragraph are not bookmark names.
 // `<time>` date mentions report `unsupported-element`, as they do outside task items.
 expect(result["notion-export"].losses).toEqual({"unsupported-element":2,"unsupported-attribute":2});
 // Mention tokens and the nested text block convert as ordinary markup, with its usual notices.
 expect(result["notion-page"].losses).toEqual({"unsupported-attribute":9,"unsupported-style":13});
 expect(result.github.losses).toEqual({});
});
