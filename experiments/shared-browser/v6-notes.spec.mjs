import {test,expect} from "@playwright/test";
// Shared rich V6 footnotes and endnotes over two real Rust/Wasm writers (docs/RICH_LANGUAGE_V6.md slice 18): the
// shared Footnote control publishes one insert_note anchored on the grapheme before the caret, both panes show the
// marker and the notes area, a peer's convert_note renumbers the note as an endnote in both panes, remove_note removes
// reference and body, and Undo is per writer.
async function install(page){
 await page.evaluate(async()=>{
  const shared=await import("/shared.js"),{createStandardRichInlinePresentationV1}=await import("/rich.js"),tools=window.sharedTools;
  const configuration={format:"breditor/shared-rich-profile",formatVersion:6,schema:{name:"example/shared-v6-notes",version:1},extensions:[]};
  const profile=shared.compileStandardRichSharedProfileV6(tools.wasm,configuration),descriptor=JSON.parse(profile.descriptor_json());
  const text=value=>value?[{kind:"text",text:value,formats:[]}]:[];
  const node=(type,id,children)=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id},children});
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[node("paragraph","lead",text("Claim one")),node("paragraph","tail",text("Tail"))]};
  const a=new shared.SharedRichEditor(profile.create(JSON.stringify({format:"breditor/document",formatVersion:2,schema:descriptor.schema,schemaFingerprint:descriptor.schemaFingerprint,root}),"101"));
  const b=new shared.SharedRichEditor(profile.join_frame("room","202",a.updateFrame())),errors=[];
  const presentation=createStandardRichInlinePresentationV1(profile.inline_catalog_json(),undefined,a.linkPolicyVersion());
  const mount=(core,name)=>shared.mountSharedEditor(document.querySelector(`#${name}`),{core,inlinePresentation:presentation,toolbar:shared.createRichSharedToolbarV6(core,presentation),label:`Writer ${name}`,onError:error=>errors.push(String(error))});
  const da=mount(a,"a"),db=mount(b,"b");
  const synchronize=async()=>{const x=a.updateFrame(),y=b.updateFrame();await Promise.all([a.receiveFrame(y),b.receiveFrame(x)]);if(a.documentJson()!==b.documentJson())throw Error("replicas differ");};
  const notes=core=>{const root=JSON.parse(core.documentJson()).root,container=root.children.find(n=>n.type==="breditor/notes");return container?container.children.map(n=>[n.properties["breditor/note-id"],n.properties["breditor/note-kind"]]):[];};
  window.v6={a,b,da,db,errors,synchronize,notes,descriptor};
 });
}
test.beforeEach(async({page})=>{await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");await install(page);});

test("the shared Footnote control publishes one note both panes show; a peer converts it; Undo is per writer",async({page})=>{
 expect(await page.evaluate(()=>[window.v6.a.supportsNotes(),window.v6.b.supportsNotes(),window.v6.descriptor.noteVersion])).toEqual([true,true,1]);
 await page.evaluate(()=>{const point={block:"lead",offset:"5",affinity:"before"};window.v6.a.select({kind:"text",anchor:point,focus:point});});
 await page.locator('#a [data-shared-control="insert-footnote"] summary').click();
 await page.locator('#a [data-shared-field="insert-footnote-text"]').fill("A source");
 await page.locator('#a [data-shared-action="insert-footnote"]').click();
 await page.evaluate(()=>window.v6.synchronize());
 for(const pane of ["#a","#b"]){
  await expect(page.locator(`${pane} sup.breditor-note-ref a`)).toHaveAttribute("data-note-number","1");
  await expect(page.locator(`${pane} section.breditor-notes [data-rich-notes-group="footnotes"] li`)).toContainText("A source");
 }
 const [[id,kind]]=await page.evaluate(()=>window.v6.notes(window.v6.b));
 expect(kind).toBe(1);
 // Writer B converts it to an endnote; both panes list it under endnotes.
 await page.evaluate(async id=>{const t=window.v6;t.b.convertNote(id,2);await t.synchronize();},id);
 for(const pane of ["#a","#b"]){
  await expect(page.locator(`${pane} [data-rich-notes-group="endnotes"] li`)).toContainText("A source");
  await expect(page.locator(`${pane} [data-rich-notes-group="footnotes"]`)).toHaveCount(0);
 }
 // Writer B's Undo reverts only its conversion; writer A's Undo then removes the note.
 await page.evaluate(async()=>{const t=window.v6;t.b.undo();await t.synchronize();});
 expect(await page.evaluate(()=>window.v6.notes(window.v6.a))).toEqual([[id,1]]);
 await page.evaluate(async()=>{const t=window.v6;t.a.undo();await t.synchronize();});
 for(const pane of ["#a","#b"]){await expect(page.locator(`${pane} sup.breditor-note-ref`)).toHaveCount(0);await expect(page.locator(`${pane} section.breditor-notes`)).toHaveCount(0);}
 expect(await page.evaluate(()=>window.v6.errors)).toEqual([]);
});

test("remove_note removes the reference and the body in one writer step",async({page})=>{
 await page.evaluate(async()=>{const t=window.v6;t.a.insertNote("tail",0,1,2,"e1","e1-note",[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"e1-p"},children:[{kind:"text",text:"End",formats:[]}]}]);await t.synchronize();});
 await expect(page.locator("#b [data-rich-notes-group=\"endnotes\"] li")).toContainText("End");
 const depth=await page.evaluate(()=>window.v6.b.view().undoDepth);
 await page.evaluate(async()=>{const t=window.v6;t.b.removeNote("e1");await t.synchronize();});
 for(const pane of ["#a","#b"])await expect(page.locator(`${pane} sup.breditor-note-ref`)).toHaveCount(0);
 expect(await page.evaluate(()=>[window.v6.notes(window.v6.a),window.v6.b.view().undoDepth])).toEqual([[],depth+1]);
 expect(await page.evaluate(()=>window.v6.errors)).toEqual([]);
});

for(const target of ["text","gap"])test(`rich clipboard paste at ${target} gives the peer a fresh note and one undo step`,async({page})=>{
 const before=await page.evaluate(async target=>{
  const t=window.v6;
  t.a.insertNote("lead",0,1,1,"source","source-note",[{kind:"element",type:"breditor/paragraph",entityId:null,
   properties:{"breditor/block-id":"source-body"},children:[{kind:"text",text:"Formatted body",formats:[{type:"breditor/strong",properties:{}}]}]}]);
  await t.synchronize();
  const point=(block,offset)=>({block,offset,affinity:"after"});
  const select=(editor,block,anchor,focus)=>{editor.focus();editor.select({kind:"text",anchor:point(block,anchor),focus:point(block,focus)});};
  const send=(editor,kind,data)=>{const event=new ClipboardEvent(kind,{clipboardData:data,bubbles:true,cancelable:true});
   if(event.clipboardData!==data)for(const flavor of data.types)event.clipboardData.setData(flavor,data.getData(flavor));
   editor.surface.dispatchEvent(event);return event.clipboardData;};
  select(t.da,"lead","0","1");
  const copied=send(t.da,"copy",new DataTransfer());
  if(target==="gap"){
   const rule=id=>({kind:"element",type:"breditor/horizontal-rule",entityId:null,properties:{"breditor/block-id":id},children:[]});
   t.b.dispatch({commands:[{kind:"insert_blocks",data:{parent:null,before:"tail",nodes:[rule("gap-before"),rule("gap-after")]}}]});
   await t.synchronize();
   t.db.focus();
   t.db.select({kind:"gap",parent:{kind:"document"},before:"gap-after"});
  }else select(t.db,"tail","0","0");
  const depth=t.b.view().undoDepth;
  send(t.db,"paste",copied);
  await t.synchronize();
  return depth;
 },target);
 for(const pane of ["#a","#b"]){
  await expect(page.locator(`${pane} sup.breditor-note-ref`)).toHaveCount(2);
  await expect(page.locator(`${pane} [data-rich-notes-group="footnotes"] strong`)).toHaveText(["Formatted body","Formatted body"]);
 }
 expect(await page.evaluate(()=>{const t=window.v6;return [new Set(t.notes(t.a).map(([id])=>id)).size,t.b.view().undoDepth];})).toEqual([2,before+1]);
 await page.evaluate(async()=>{const t=window.v6;t.b.undo();await t.synchronize();});
 for(const pane of ["#a","#b"])await expect(page.locator(`${pane} sup.breditor-note-ref`)).toHaveCount(1);
 expect(await page.evaluate(()=>window.v6.errors)).toEqual([]);
});
