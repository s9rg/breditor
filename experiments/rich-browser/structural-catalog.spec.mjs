import {expect,test} from "@playwright/test";
import {fileURLToPath} from "node:url";
import {rolldown} from "rolldown";

let interchange;
test.beforeAll(async()=>{
 const bundle=await rolldown({input:fileURLToPath(new URL("../../packages/breditor-interchange/src/index.ts",import.meta.url)),platform:"browser",logLevel:"silent"});
 try{
  interchange=(await bundle.generate({format:"esm"})).output[0].code;
 }finally{
  await bundle.close();
 }
});
test.beforeEach(async({page})=>{
 await page.route("**/structural-interchange.js",route=>route.fulfill({body:interchange,contentType:"text/javascript"}));
 await page.goto("/");
 await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const [api,{createRichInterchange}]=await Promise.all([import("/rich.js"),import("/structural-interchange.js")]);
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:11,schema:{name:"example/structural-catalog",version:6},extensions:[]}));
  const {schema,schemaFingerprint}=profile.descriptor();
  const {strong,italic}=api.standardInlineKindsV1;
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"
   ?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const paragraph=(block,text,format)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":block},
   children:[{kind:"text",text,formats:format?[{type:format,properties:{}}]:[]}]});
  const document={format:"breditor/document",formatVersion:2,schema,schemaFingerprint,
   root:canonical({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"structure"},children:[
    paragraph("first","First",strong),
    paragraph("second","Second",italic),
    paragraph("outside","Outside"),
   ]})};
  const owner=profile.createEditor(JSON.stringify(document));
  const host=window.document.createElement("main");
  const errors=[];
  window.document.body.append(host);
  const presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,2);
  const editor=api.mountRichEditor(host,{core:owner,inlinePresentation:presentation,toolbar:api.createRichToolbarV6(owner,presentation),onError:error=>errors.push(String(error))});
  const check=result=>{if(!result.ok)throw Error(result.error);return result.value;};
  const exportHtml=source=>check(createRichInterchange(source).exportHtml(source.copyWholeDocument().structuredJson));
  window.structure={owner,profile,editor,host,errors,check,exportHtml,createRichInterchange};
 });
});

const block=(page,id)=>page.locator('[data-rich-text="'+id+'"]');
const caret=(page,id,offset)=>page.evaluate(([block,offset])=>{
 const {editor}=window.structure,point={block,offset:String(offset),affinity:"after"};
 editor.focus();editor.execute({kind:"setSelection",selection:{kind:"text",anchor:point,focus:point}});
},[id,offset]);
const saved=page=>page.evaluate(()=>window.structure.owner.documentJson());
const selection=page=>page.evaluate(()=>window.structure.owner.view().selection);
const history=(page,kind)=>page.evaluate(kind=>window.structure.editor.execute({kind}),kind);
async function expectNoEditorErrors(page){
 expect(await page.evaluate(()=>window.structure.errors)).toEqual([]);
}

test("a multi-paragraph quote retains edited content and formats through semantic export and Undo",async({page})=>{
 await page.evaluate(()=>window.structure.editor.execute({kind:"wrapBlockquote",data:{first:"first",last:"second",wrapper:"quote"}}));
 await expect(page.locator('blockquote[data-rich-block="quote"] > p')).toHaveCount(2);
 await caret(page,"second",6);await page.keyboard.type("!");
 await caret(page,"outside",7);await page.keyboard.type("?");
 const before=await saved(page),exported=await page.evaluate(()=>{
  const markup=window.structure.exportHtml(window.structure.owner);
  const body=new DOMParser().parseFromString(markup,"text/html").body,quote=body.querySelector("blockquote");
  return {paragraphs:[...quote.children].map(child=>child.textContent),strong:quote.querySelector("strong")?.textContent,emphasis:quote.querySelector("em")?.textContent};
 });
 expect(exported.paragraphs).toEqual(["First","Second!"]);
 expect(exported.strong).toBe("First");
 expect(exported.emphasis).toMatch(/^Second/);
 await caret(page,"second",1);
 await page.locator('[data-rich-action="unquote"]').click();
 await expect(page.locator('blockquote[data-rich-block="quote"]')).toHaveCount(0);
 await expect(block(page,"first").locator("strong")).toHaveText("First");
 await expect(block(page,"second")).toHaveText("Second!");
 await expect(block(page,"second").locator("em")).toHaveText(exported.emphasis);
 await expect(block(page,"outside")).toHaveText("Outside?");
 const unwrapped=await saved(page);
 expect(await page.evaluate(()=>{
  const {owner,exportHtml}=window.structure;
  const body=new DOMParser().parseFromString(exportHtml(owner),"text/html").body;
  return [...body.children].map(node=>[node.tagName,node.textContent]);
 })).toEqual([["P","First"],["P","Second!"],["P","Outside?"]]);
 await history(page,"undo");
 expect(await saved(page)).toBe(before);
 await history(page,"redo");
 expect(await saved(page)).toBe(unwrapped);
 await expectNoEditorErrors(page);
});

test("code language and literal indented text survive keyboard exit, restore and HTML round-trip",async({page})=>{
 await page.evaluate(()=>window.structure.editor.execute({kind:"setCodeBlock",data:{block:"outside",language:"javascript",formatPolicy:"rejectFormatted"}}));
 await caret(page,"outside",7);
 await page.keyboard.press("Enter");
 await page.keyboard.type("  <value>&");
 const literal="Outside\n  <value>&";
 await expect(block(page,"outside")).toHaveText(literal);
 await page.keyboard.press("ControlOrMeta+Enter");
 await page.keyboard.type("After code");
 const next=await selection(page);
 expect(next.focus.block).not.toBe("outside");
 const expected=await saved(page);
 const evidence=await page.evaluate(next=>{
  const {owner,profile,exportHtml,check,createRichInterchange}=window.structure;
  const checkpoint=owner.checkpointJson(),restored=profile.restoreEditor(checkpoint);
  try{
   const markup=exportHtml(restored),element=new DOMParser().parseFromString(markup,"text/html").querySelector("pre code");
   const transferred=check(createRichInterchange(restored).importHtml(markup));
   const nodes=JSON.parse(transferred.structuredJson).document.root.children;
   const code=nodes.find(node=>node.type==="breditor/code-block");
   const current=JSON.parse(restored.documentJson()).root.children;
   const after=current[current.findIndex(node=>node.properties["breditor/block-id"]==="outside")+1];
   return {exact:restored.checkpointJson()===checkpoint,document:restored.documentJson(),htmlText:element.textContent,
    htmlLanguage:element.className,importText:code.children.map(run=>run.text).join(""),importLanguage:code.properties["breditor/language"],
    exit:after.type==="breditor/paragraph"&&after.properties["breditor/block-id"]===next?after.children.map(run=>run.text).join(""):null};
  }finally{restored.dispose();}
 },next.focus.block);
 expect(evidence).toEqual({exact:true,document:expected,htmlText:literal,htmlLanguage:"language-javascript",importText:literal,importLanguage:"javascript",exit:"After code"});
 await expectNoEditorErrors(page);
});

test("a rule exports as a separator and keyboard removal preserves both neighboring paragraphs",async({page})=>{
 const original=await saved(page);
 await page.evaluate(()=>window.structure.editor.execute({kind:"insertHorizontalRule",data:{position:{parent:{kind:"document"},before:"outside"},block:"separator"}}));
 const withRule=await saved(page);
 await expect(page.locator('hr[data-rich-block="separator"]')).toHaveCount(1);
 expect(await page.evaluate(()=>{
  const {owner,exportHtml}=window.structure,children=new DOMParser().parseFromString(exportHtml(owner),"text/html").body.children;
  return [...children].map(node=>[node.tagName,node.textContent]);
 })).toEqual([["P","First"],["P","Second"],["HR",""],["P","Outside"]]);
 await caret(page,"second",6);
 await page.keyboard.press("ArrowRight");
 expect(await selection(page)).toEqual({kind:"node",block:"separator"});
 await page.keyboard.press("ArrowRight");
 expect((await selection(page)).focus).toMatchObject({block:"outside",offset:"0"});
 await page.keyboard.press("ArrowLeft");
 expect(await selection(page)).toEqual({kind:"node",block:"separator"});
 await page.keyboard.press("Delete");
 expect(await saved(page)).toBe(original);
 expect((await selection(page)).kind).toBe("text");
 await history(page,"undo");
 expect(await saved(page)).toBe(withRule);
 await history(page,"redo");
 expect(await saved(page)).toBe(original);
 await expectNoEditorErrors(page);
});
