import {test,expect} from "@playwright/test";
// Shared rich V6 document title over two real Rust/Wasm writers: `set_document_title` replicates and renders as a
// marked level-1 heading in both panes, typing in it merges character by character, Enter in the title moves to the
// body without splitting it, concurrent titles converge on one leading title, and per-writer Undo is selective.
async function install(page){
 await page.evaluate(async()=>{
  const shared=await import("/shared.js"),{createStandardRichInlinePresentationV1}=await import("/rich.js"),tools=window.sharedTools;
  const configuration={format:"breditor/shared-rich-profile",formatVersion:6,schema:{name:"example/shared-v6-title",version:1},extensions:[]};
  const profile=shared.compileStandardRichSharedProfileV6(tools.wasm,configuration),descriptor=JSON.parse(profile.descriptor_json());
  const paragraph=(id,text)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:text?[{kind:"text",text,formats:[]}]:[]});
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[paragraph("p","Body"),paragraph("q","Second")]};
  const input={format:"breditor/document",formatVersion:2,schema:descriptor.schema,schemaFingerprint:descriptor.schemaFingerprint,root};
  const a=new shared.SharedRichEditor(profile.create(JSON.stringify(input),"101"));
  const b=new shared.SharedRichEditor(profile.join_frame("room","202",a.updateFrame())),errors=[];
  const presentation=createStandardRichInlinePresentationV1(profile.inline_catalog_json(),undefined,a.linkPolicyVersion());
  const mount=(core,name)=>shared.mountSharedEditor(document.querySelector(`#${name}`),{core,inlinePresentation:presentation,toolbar:shared.createRichSharedToolbarV6(core,presentation),label:`Writer ${name}`,onError:error=>errors.push(String(error))});
  const da=mount(a,"a"),db=mount(b,"b");
  const synchronize=async()=>{const x=a.updateFrame(),y=b.updateFrame();await Promise.all([a.receiveFrame(y),b.receiveFrame(x)]);if(a.documentJson()!==b.documentJson())throw Error("replicas differ");};
  const children=core=>JSON.parse(core.documentJson()).root.children.map(n=>[n.type.slice(9),n.children.map(r=>r.text).join("")]);
  const caret=(block,offset)=>({kind:"text",anchor:{block,offset:String(offset),affinity:"after"},focus:{block,offset:String(offset),affinity:"after"}});
  window.v6={a,b,da,db,errors,synchronize,children,caret};
 });
}
test.beforeEach(async({page})=>{await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");});

test("a title replicates, renders in both panes and merges typing from two writers",async({page})=>{
 await install(page);
 const result=await page.evaluate(async()=>{const t=window.v6;
  const capability=[t.a.supportsDocumentTitle(),t.b.supportsDocumentTitle()];
  t.a.dispatch({commands:[{kind:"set_document_title",data:{block:"t",text:"Plan"}}]});
  await t.synchronize();
  const panes=[...document.querySelectorAll("h1[data-document-title]")].map(h=>[h.closest("#a,#b").id,h.textContent]);
  t.a.dispatch({commands:[{kind:"insert_text",data:{block:"t",offset:0,text:"A "}}]});
  t.b.dispatch({commands:[{kind:"insert_text",data:{block:"t",offset:4,text:" B"}}]});
  await t.synchronize();
  const merged=[t.a.documentTitle(),t.b.documentTitle()];
  // Selective Undo: writer B's typing goes, writer A's title and typing stay.
  t.b.undo();await t.synchronize();
  return {capability,panes,merged,afterUndo:t.a.documentTitle(),errors:t.errors};
 });
 expect(result).toEqual({capability:[true,true],panes:[["a","Plan"],["b","Plan"]],merged:["A Plan B","A Plan B"],afterUndo:"A Plan",errors:[]});
});

test("Enter in the title moves to the body; concurrent titles converge on one",async({page})=>{
 await install(page);
 await page.evaluate(async()=>{const t=window.v6;t.a.dispatch({commands:[{kind:"set_document_title",data:{block:"t",text:"Plan"}}]});await t.synchronize();t.da.select(t.caret("t",2));t.da.focus();});
 await page.keyboard.press("Enter");
 await page.keyboard.type("X");
 const typed=await page.evaluate(async()=>{const t=window.v6;await t.synchronize();return t.children(t.b);});
 expect(typed).toEqual([["document-title","Plan"],["paragraph","XBody"],["paragraph","Second"]]);
 const merged=await page.evaluate(async()=>{const t=window.v6;
  t.a.dispatch({commands:[{kind:"set_document_title",data:{text:null}}]});
  await t.synchronize();
  t.a.dispatch({commands:[{kind:"set_document_title",data:{block:"ta",text:"From A"}}]});
  t.b.dispatch({commands:[{kind:"set_document_title",data:{block:"tb",text:"From B"}}]});
  await t.synchronize();
  return {kinds:t.children(t.a).map(([kind])=>kind),titles:document.querySelectorAll("#a h1[data-document-title]").length,errors:t.errors};
 });
 expect(merged).toEqual({kinds:["document-title","heading","paragraph","paragraph"],titles:1,errors:[]});
});
