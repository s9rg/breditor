import {test,expect} from "@playwright/test";
// Rich V6 HTML comments over the actual Rust/Wasm owner (docs/RICH_LANGUAGE_V6.md slice 16): the HTML comment
// control inserts one non-editable block comment inside the selection's own flow in one Undo step, Edit HTML
// comment replaces its data, node-selected Delete removes it, data outside the comment law is refused natively,
// an inline comment renders as an inert span that typing never extends, and V5 refuses the command.
test.beforeEach(async({page})=>{
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const api=await import("/rich.js");
  const bootstrap=(formatVersion,version)=>JSON.stringify({format:"breditor/profile-bootstrap",formatVersion,schema:{name:"example/comments",version},extensions:[]});
  const text=(value,formats=[])=>value?[{kind:"text",text:value,formats}]:[];
  const node=(type,id,children,extra={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id,...extra},children});
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const anchor={type:"breditor/html-comment-anchor",properties:{"breditor/comment-id":"a1","breditor/comment-placement":1,"breditor/comment-text":" note "}};
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[
   node("paragraph","lead",[...text("Lea"),...text("d",[anchor])]),
   node("blockquote","q",[node("paragraph","qp",text("Quote"))]),
   node("paragraph","tail",text("Tail"))]};
  const open=profile=>{const binding=profile.descriptor();return profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:canonical(root)}));};
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,bootstrap(11,6)),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,2);
  const core=open(profile),host=document.createElement("main"),errors=[];document.body.prepend(host);
  const editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV6(core,presentation),onError:error=>errors.push(String(error))});
  const select=(block,offset=0)=>({kind:"setSelection",selection:{kind:"text",anchor:{block,offset:String(offset),affinity:"after"},focus:{block,offset:String(offset),affinity:"after"}}});
  const doc=()=>JSON.parse(core.documentJson()).root;
  window.t={api,bootstrap,open,profile,core,editor,host,errors,select,doc};
 });
});

test("V6 reports HTML comments and V5 refuses them",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.t,v5=t.api.compileStandardRichProfileV5(window.rich.wasm,t.bootstrap(10,5));
  try{const binding=v5.descriptor(),old=v5.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"p"},children:[]}]}}));
   let refused=false;try{old.execute({kind:"insertHtmlComment",data:{position:{parent:{kind:"document"},before:null},block:"c",text:"x"}});}catch{refused=true;}
   const out={v6:[t.core.supportsHtmlComments(),t.profile.descriptor().htmlCommentVersion],v5:[old.supportsHtmlComments(),binding.htmlCommentVersion??null],refused};old.dispose();return out;}finally{v5.dispose();}});
 expect(result).toEqual({v6:[true,1],v5:[false,null],refused:true});
});

test("the HTML comment control inserts a non-editable block in the selection's flow; Edit replaces its data",async({page})=>{
 const depth=await page.evaluate(()=>{const t=window.t;t.editor.execute(t.select("qp",2));return t.core.view().undoDepth;});
 await page.locator('[data-rich-control="html-comment"] summary').click();
 await page.locator('[data-rich-field="html-comment-text"]').fill(" note ");
 await page.locator('[data-rich-action="html-comment"]').click();
 const marker=page.locator(".breditor-html-comment");
 await expect(marker).toHaveText("<!-- note -->");
 await expect(marker).toHaveAttribute("contenteditable","false");
 await expect(marker).toHaveAttribute("aria-label","HTML comment");
 const inserted=await page.evaluate(()=>({quote:window.t.doc().children[1].children.map(n=>n.type),depth:window.t.core.view().undoDepth,stored:window.t.doc().children[1].children[1]}));
 expect(inserted.quote).toEqual(["breditor/paragraph","breditor/html-comment"]);
 expect(inserted.depth).toBe(depth+1);
 expect(inserted.stored).toMatchObject({properties:{"breditor/comment-text":" note "},children:[]});
 // Edit: the field shows the current data; one more Undo step.
 await page.evaluate(block=>window.t.editor.execute({kind:"setSelection",selection:{kind:"node",block}}),inserted.stored.properties["breditor/block-id"]);
 await page.locator('[data-rich-control="edit-html-comment"] summary').click();
 const field=page.locator('[data-rich-field="edit-html-comment-text"]');
 await expect(field).toHaveValue(" note ");
 await field.fill("changed");
 await page.locator('[data-rich-action="edit-html-comment"]').click();
 await expect(marker).toHaveText("<!--changed-->");
 expect(await page.evaluate(()=>window.t.core.view().undoDepth)).toBe(depth+2);
 await page.evaluate(()=>window.t.editor.execute({kind:"undo"}));
 await expect(marker).toHaveText("<!-- note -->");
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("node-selected Delete removes a comment in one Undo step and data outside the law is refused",async({page})=>{
 await page.evaluate(()=>window.t.editor.execute({kind:"insertHtmlComment",data:{position:{parent:{kind:"document"},before:"tail"},block:"c",text:"x"}}));
 await expect(page.locator(".breditor-html-comment")).toHaveText("<!--x-->");
 const refused=await page.evaluate(()=>{const t=window.t,before=t.core.documentJson(),out=[];
  for(const command of [{kind:"insertHtmlComment",data:{position:{parent:{kind:"document"},before:null},block:"c2",text:"a-->b"}},{kind:"setHtmlCommentText",data:{block:"c",text:"--!>"}},{kind:"setHtmlCommentText",data:{block:"tail",text:"x"}}]){
   try{t.core.execute(command);out.push(false);}catch{out.push(true);}
  }
  return {out,same:t.core.documentJson()===before};});
 expect(refused).toEqual({out:[true,true,true],same:true});
 const depth=await page.evaluate(()=>window.t.core.view().undoDepth);
 await page.evaluate(()=>{const t=window.t;t.editor.execute({kind:"setSelection",selection:{kind:"node",block:"c"}});t.editor.focus();});
 await page.keyboard.press("Delete");
 await expect(page.locator(".breditor-html-comment")).toHaveCount(0);
 expect(await page.evaluate(()=>window.t.core.view().undoDepth)).toBe(depth+1);
 await page.evaluate(()=>window.t.editor.execute({kind:"undo"}));
 await expect(page.locator(".breditor-html-comment")).toHaveText("<!--x-->");
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("an inline comment renders as an inert span on its anchor and typing after it is not commented",async({page})=>{
 const anchor=page.locator('[data-rich-text="lead"] .breditor-html-comment-anchor');
 await expect(anchor).toHaveText("d");
 await page.evaluate(()=>{const t=window.t;t.editor.execute(t.select("lead",4));t.editor.execute({kind:"insertPlainText",text:"s"});});
 await expect(page.locator('[data-rich-text="lead"]')).toHaveText("Leads");
 await expect(anchor).toHaveText("d");
 const runs=await page.evaluate(()=>window.t.doc().children[0].children.map(run=>[run.text,run.formats.length]));
 expect(runs).toEqual([["Lea",0],["d",1],["s",0]]);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});
