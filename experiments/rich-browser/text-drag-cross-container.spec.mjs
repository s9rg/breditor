import {test,expect} from "@playwright/test";
// A multi-block text drag that crosses containers is a MOVE in the local editor when its owner reports
// `generalTextDropVersion() === "2"`: one guarded native `dropGeneralText` command and one Undo step. Both boundary
// blocks are trimmed in place and the moved content lands at the drop point. Real mouse drag, real Rust/Wasm owner.
test.beforeEach(async({page})=>{
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const api=await import("/rich.js");
  const text=value=>value?[{kind:"text",text:value,formats:[]}]:[];
  const node=(type,id,children=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id},children});
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[
   node("paragraph","x",text("Drop the moved words here")),
   node("blockquote","Q",[node("paragraph","q1",text("Quoted first line")),node("paragraph","q2",text("Quoted tail words"))]),
   node("paragraph","y",text("After the quote ends"))]};
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const profile=api.compileStandardRichProfileV4(window.rich.wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:9,schema:{name:"example/drag",version:4},extensions:[]}));
  const presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson()),binding=profile.descriptor();
  const host=document.createElement("main");host.style.cssText="max-width:640px;margin:40px";document.body.append(host);window.errors=[];
  const core=profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:canonical(root)}));
  // A selection across containers is a general range: Copy, Delete and drag need general range editing.
  const editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV4(core,presentation),rangeEditing:"general-v1",onError:error=>window.errors.push(String(error))});
  const doc=()=>JSON.parse(core.view().documentJson).root;
  const find=(node,block)=>node.properties?.["breditor/block-id"]===block?node:(node.children??[]).map(child=>find(child,block)).find(Boolean);
  const textOf=block=>find(doc(),block)?.children.filter(child=>child.kind==="text").map(child=>child.text).join("")??null;
  const all=()=>{const walk=node=>node.kind==="text"?node.text:(node.children??[]).map(walk).join("");return walk(doc());};
  const top=()=>doc().children.map(node=>`${node.type.replace("breditor/","")}:${(node.children??[]).map(child=>child.kind==="text"?child.text:`[${(child.children??[]).filter(c=>c.kind==="text").map(c=>c.text).join("")}]`).join("")}`);
  const rect=(block,start,end)=>{const element=host.querySelector(`[data-rich-text="${block}"]`),node=document.createTreeWalker(element,NodeFilter.SHOW_TEXT).nextNode(),range=document.createRange();range.setStart(node,start);range.setEnd(node,end);const box=range.getBoundingClientRect();return {x:box.left+box.width/2,y:box.top+box.height/2};};
  window.drag={core,editor,textOf,all,top,rect,depth:()=>core.view().undoDepth,version:()=>core.generalTextDropVersion?.()??null,
   select(){const point=(block,offset)=>({block,offset:String(offset),affinity:"after"});host.querySelector('[data-rich-text="q2"]').scrollIntoView({block:"center"});editor.execute({kind:"setSelection",selection:{kind:"text",anchor:point("q2",7),focus:point("y",5)}},true);editor.focus();return rect("q2",7,11);}};
 });
});

test("a local cross-container drag moves the text as one native command and one Undo step",async({page})=>{
 expect(await page.evaluate(()=>window.drag.version())).toBe("2");
 const before=await page.evaluate(()=>({doc:window.drag.core.view().documentJson,depth:window.drag.depth(),letters:[...window.drag.all()].sort().join("")}));
 const from=await page.evaluate(()=>window.drag.select());
 const to=await page.evaluate(()=>{const p=window.drag.rect("x",20,21);return {x:p.x-3,y:p.y};});
 await page.mouse.move(from.x,from.y);await page.mouse.down();await page.waitForTimeout(300);
 await page.mouse.move(from.x+8,from.y,{steps:3});await page.mouse.move(to.x,to.y,{steps:8});
 const cursor=page.locator(".breditor-text-drop-cursor");
 await expect(cursor).toHaveAttribute("data-state","valid");await expect(cursor).not.toHaveAttribute("data-drop-rejected",/.*/);
 await page.mouse.up();
 await expect.poll(()=>page.evaluate(()=>window.drag.textOf("q2"))).toBe("Quoted ");
 const after=await page.evaluate(()=>({top:window.drag.top(),y:window.drag.textOf("y"),depth:window.drag.depth(),letters:[...window.drag.all()].sort().join(""),errors:window.errors}));
 expect(after).toEqual({top:["paragraph:Drop the moved words","blockquote:[tail words]","paragraph:After here","blockquote:[Quoted first line][Quoted ]","paragraph: the quote ends"],
  y:" the quote ends",depth:before.depth+1,letters:before.letters,errors:[]});
 await page.evaluate(()=>window.drag.editor.execute({kind:"undo"}));
 expect(await page.evaluate(()=>window.drag.core.view().documentJson)).toBe(before.doc);
});
