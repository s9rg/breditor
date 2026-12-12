import {test,expect} from "@playwright/test";
// Shared rich V6 HTML comments over two real Rust/Wasm writers (docs/RICH_LANGUAGE_V6.md slice 16): the shared
// HTML comment control publishes one insert_html_comment into the selection's own flow, both panes show the
// non-editable marker, a peer's set_html_comment_text converges, node-selected Delete removes it, an inline comment
// renders as an inert span, and Undo is per writer.
async function install(page){
 await page.evaluate(async()=>{
  const shared=await import("/shared.js"),{createStandardRichInlinePresentationV1}=await import("/rich.js"),tools=window.sharedTools;
  const configuration={format:"breditor/shared-rich-profile",formatVersion:6,schema:{name:"example/shared-v6-comments",version:1},extensions:[]};
  const profile=shared.compileStandardRichSharedProfileV6(tools.wasm,configuration),descriptor=JSON.parse(profile.descriptor_json());
  const text=(value,formats=[])=>value?[{kind:"text",text:value,formats}]:[];
  const node=(type,id,children)=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id},children});
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const anchor={type:"breditor/html-comment-anchor",properties:{"breditor/comment-id":"a1","breditor/comment-placement":2,"breditor/comment-text":"lead"}};
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[node("paragraph","lead",[...text("L",[anchor]),...text("ead")]),node("blockquote","q",[node("paragraph","qp",text("Quote"))])]};
  const a=new shared.SharedRichEditor(profile.create(JSON.stringify({format:"breditor/document",formatVersion:2,schema:descriptor.schema,schemaFingerprint:descriptor.schemaFingerprint,root:canonical(root)}),"101"));
  const b=new shared.SharedRichEditor(profile.join_frame("room","202",a.updateFrame())),errors=[];
  const presentation=createStandardRichInlinePresentationV1(profile.inline_catalog_json(),undefined,a.linkPolicyVersion());
  const mount=(core,name)=>shared.mountSharedEditor(document.querySelector(`#${name}`),{core,inlinePresentation:presentation,toolbar:shared.createRichSharedToolbarV6(core,presentation),label:`Writer ${name}`,onError:error=>errors.push(String(error))});
  const da=mount(a,"a"),db=mount(b,"b");
  const synchronize=async()=>{const x=a.updateFrame(),y=b.updateFrame();await Promise.all([a.receiveFrame(y),b.receiveFrame(x)]);if(a.documentJson()!==b.documentJson())throw Error("replicas differ");};
  const quote=core=>JSON.parse(core.documentJson()).root.children[1].children;
  window.v6={a,b,da,db,errors,synchronize,quote,descriptor};
 });
}
test.beforeEach(async({page})=>{await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");await install(page);});

test("the shared HTML comment control publishes one block both panes show; a peer edit converges; Undo is per writer",async({page})=>{
 expect(await page.evaluate(()=>[window.v6.a.supportsHtmlComments(),window.v6.b.supportsHtmlComments(),window.v6.descriptor.htmlCommentVersion])).toEqual([true,true,1]);
 for(const pane of ["#a","#b"])await expect(page.locator(`${pane} [data-rich-text="lead"] .breditor-html-comment-anchor`)).toHaveText("L");
 await page.evaluate(()=>{const point={block:"qp",offset:"2",affinity:"after"};window.v6.a.select({kind:"text",anchor:point,focus:point});});
 await page.locator('#a [data-shared-control="html-comment"] summary').click();
 await page.locator('#a [data-shared-field="html-comment-text"]').fill(" note ");
 await page.locator('#a [data-shared-action="html-comment"]').click();
 await page.evaluate(()=>window.v6.synchronize());
 for(const pane of ["#a","#b"]){
  const marker=page.locator(`${pane} .breditor-html-comment`);
  await expect(marker).toHaveText("<!-- note -->");await expect(marker).toHaveAttribute("contenteditable","false");
 }
 const block=await page.evaluate(()=>{const q=window.v6.quote(window.v6.b);return q[1].type==="breditor/html-comment"?q[1].properties["breditor/block-id"]:null;});
 expect(block).not.toBeNull();
 // Writer B replaces the data; both panes converge.
 await page.evaluate(async block=>{const t=window.v6;t.b.dispatch({commands:[{kind:"set_html_comment_text",data:{block,text:"changed"}}]});await t.synchronize();},block);
 for(const pane of ["#a","#b"])await expect(page.locator(`${pane} .breditor-html-comment`)).toHaveText("<!--changed-->");
 // Writer A's Undo removes its insert; B's later data change goes with the block.
 await page.evaluate(async()=>{const t=window.v6;t.a.undo();await t.synchronize();});
 for(const pane of ["#a","#b"])await expect(page.locator(`${pane} .breditor-html-comment`)).toHaveCount(0);
 expect(await page.evaluate(()=>window.v6.quote(window.v6.a).map(n=>n.type))).toEqual(["breditor/paragraph"]);
 expect(await page.evaluate(()=>window.v6.errors)).toEqual([]);
});

test("node-selected Delete removes a shared comment in one writer step",async({page})=>{
 await page.evaluate(async()=>{const t=window.v6;t.a.dispatch({commands:[{kind:"insert_html_comment",data:{block:"c",parent:null,before:"q",text:"x"}}]});await t.synchronize();});
 await expect(page.locator("#b .breditor-html-comment")).toHaveText("<!--x-->");
 const depth=await page.evaluate(()=>window.v6.b.view().undoDepth);
 await page.evaluate(()=>{const t=window.v6;t.db.select({kind:"node",block:"c"});t.db.focus();});
 await page.keyboard.press("Delete");
 await page.evaluate(()=>window.v6.synchronize());
 for(const pane of ["#a","#b"])await expect(page.locator(`${pane} .breditor-html-comment`)).toHaveCount(0);
 expect(await page.evaluate(()=>window.v6.b.view().undoDepth)).toBe(depth+1);
 expect(await page.evaluate(()=>window.v6.errors)).toEqual([]);
});
