import {test,expect} from "@playwright/test";
import {fileURLToPath} from "node:url";
import {rolldown} from "rolldown";
/**
 * Whole-set interchange with real native V4 Wasm roots (docs/MULTIPLE_ROOTS.md#whole-set-interchange): a mounted
 * three-root set exports as one HTML fragment in set order with labels and attributes; importing it opens a new set
 * whose roots have the same ids, order, labels, attributes and content, each opened from its admitted transfer with
 * fresh history. The same set round-trips through one Markdown document, and exports as one DOCX package whose
 * roots appear in set order inside their hidden root bookmarks.
 */
const bundle=async()=>{const graph=await rolldown({input:fileURLToPath(new URL("./root-set-interchange-entry.ts",import.meta.url)),platform:"browser",logLevel:"silent"});try{return (await graph.generate({format:"esm"})).output[0].code;}finally{await graph.close();}};
test("a mounted root set round-trips through one HTML fragment and one Markdown document and exports as one DOCX",async({page})=>{
 const js=await bundle();
 await page.route("**/root-set-interchange.js",route=>route.fulfill({body:js,contentType:"text/javascript"}));
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 const result=await page.evaluate(async()=>{
  const api=await import("/rich.js"),io=await import("/root-set-interchange.js");
  const profile=api.compileStandardRichProfileV4(window.rich.wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:9,schema:{name:"example/root-set-io",version:1},extensions:[]}));
  const {schema,schemaFingerprint}=profile.descriptor();
  const doc=(name,children)=>JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":name},children}});
  const p=(id,text)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:text?[{kind:"text",text,formats:[]}]:[]});
  const h=(id,text)=>({kind:"element",type:"breditor/heading",entityId:null,properties:{"breditor/block-id":id,"breditor/level":2},children:[{kind:"text",text,formats:[]}]});
  const text=node=>node.kind==="text"?node.text:(node.children??[]).map(text).join("");
  const outline=json=>JSON.parse(json).root.children.map(node=>`${node.type.slice(9)}:${text(node)}`);
  const host=document.createElement("div");document.body.append(host);
  const set=api.createRichRootSet(window.rich.wasm);
  const editor=api.mountRichMultiRootEditor(host,{set,roots:[
   {id:"header",label:"Header",attributes:{order:"1"},core:profile.createDocumentEditor(doc("header",[h("h1","Quarterly report")]))},
   {id:"content",label:"Main content",attributes:{order:"2",region:"main"},core:profile.createDocumentEditor(doc("content",[p("c1","First paragraph"),p("c2","Second paragraph")]))},
   {id:"notes",label:"Notes",core:profile.createDocumentEditor(doc("notes",[p("n1","")]))},
  ]});
  // A structure change before export: the exported order is the set order.
  editor.moveRoot("notes",1);
  const state=editor.state(),checkpoints=JSON.parse(editor.checkpointJson()).roots,checkpointOf=id=>checkpoints.find(root=>root.id===id).checkpoint;
  // Each root's clipboard JSON comes from a copy of its owner, so the mounted roots' selections stay untouched.
  const roots=state.roots.map(root=>{
   const copy=profile.restoreDocumentEditor(checkpointOf(root.id));
   try{copy.selectDocument();return {id:root.id,label:root.label,attributes:root.attributes,clipboardJson:copy.copyDocument().structuredJson};}finally{copy.dispose();}
  });

  const exported=io.exportRootSetHtml(profile.createDocumentEditor(doc("io",[p("x","")])),roots);
  if(!exported.ok)throw Error(`export: ${exported.error}`);
  // Import: each root opens as a new document built from its admitted transfer, so it starts with fresh history.
  const importer=profile.createDocumentEditor(doc("io",[p("x","")]));
  const imported=io.importRootSetHtml(importer,exported.value);importer.dispose();
  if(!imported.ok)throw Error(`import: ${imported.error}`);
  const opened=imported.value.roots.map(root=>({id:root.id,...(root.label!==null?{label:root.label}:{}),attributes:root.attributes,
   core:profile.createDocumentEditor(doc(root.id,JSON.parse(root.transfer.structuredJson).document.root.children))}));
  const host2=document.createElement("div");document.body.append(host2);
  const set2=api.createRichRootSet(window.rich.wasm),editor2=api.mountRichMultiRootEditor(host2,{set:set2,roots:opened});
  const state2=editor2.state();
  // Whole-set Markdown: the same roots, metadata and content come back.
  const markdown=io.exportRootSetMarkdown(profile.createDocumentEditor(doc("io",[p("x","")])),roots);
  if(!markdown.ok)throw Error(`markdown export: ${markdown.error}`);
  const mdImporter=profile.createDocumentEditor(doc("io",[p("x","")]));
  const mdImported=io.importRootSetMarkdown(mdImporter,markdown.value);mdImporter.dispose();
  if(!mdImported.ok)throw Error(`markdown import: ${mdImported.error}`);
  const blockOutline=children=>children.map(node=>`${node.type.slice(9)}:${text(node)}`);
  // Whole-set DOCX: one package from the mounted roots' documents, in set order.
  const docx=io.exportRootSetDocx(state.roots.map(root=>({id:root.id,documentJson:editor.getData(root.id)})),{rootBreak:"page"});
  if(!docx.ok)throw Error(`docx export: ${docx.error}`);
  const packageText=new TextDecoder().decode(docx.value);
  const result={
   markdown:mdImported.value.roots.map(root=>({id:root.id,label:root.label,attributes:root.attributes,outline:blockOutline(JSON.parse(root.transfer.structuredJson).document.root.children)})),
   markdownLosses:mdImported.losses,
   docxRoots:[...packageText.matchAll(/w:name="(_BreditorRoot\d+)"/g)].map(match=>match[1]),
   docxText:["Quarterly report","First paragraph","Second paragraph"].map(value=>packageText.indexOf(value)),
   docxLosses:docx.losses,
   sections:[...exported.value.matchAll(/<section data-breditor-root="([^"]+)"/g)].map(match=>match[1]),
   before:state.roots.map(root=>({id:root.id,label:root.label,attributes:root.attributes,outline:outline(editor.getData(root.id))})),
   after:state2.roots.map(root=>({id:root.id,label:root.label,attributes:root.attributes,outline:outline(editor2.getData(root.id))})),
   undoDepth:state2.undoDepth,losses:imported.losses,
   surfaces:[...host2.querySelectorAll("[data-breditor-root]")].map(element=>element.dataset.breditorRoot),
  };
  editor.dispose();editor2.dispose();profile.dispose();
  return result;
 });
 expect(result.sections).toEqual(["header","notes","content"]);
 expect(result.after).toEqual(result.before);
 expect(result.before).toEqual([
  {id:"header",label:"Header",attributes:{order:"1"},outline:["heading:Quarterly report"]},
  {id:"notes",label:"Notes",attributes:{},outline:["paragraph:"]},
  {id:"content",label:"Main content",attributes:{order:"2",region:"main"},outline:["paragraph:First paragraph","paragraph:Second paragraph"]},
 ]);
 expect(result.surfaces).toEqual(["header","notes","content"]);
 expect(result.undoDepth).toBe(0);
 expect(result.losses).toEqual([]);
 expect(result.markdown).toEqual(result.before);
 expect(result.markdownLosses).toEqual([]);
 expect(result.docxRoots).toEqual(["_BreditorRoot1","_BreditorRoot2","_BreditorRoot3"]);
 expect(result.docxText.every((at,index,all)=>at>0&&(index===0||at>all[index-1]))).toBe(true);
 expect(result.docxLosses).toEqual([]);
});
