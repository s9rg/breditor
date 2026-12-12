import {test,expect} from "@playwright/test";
// Rich V6 footnotes and endnotes over the actual Rust/Wasm owner (docs/RICH_LANGUAGE_V6.md slice 18): the Footnote
// and Endnote controls insert a note anchored on the grapheme before the caret (one Undo step) with a derived marker
// number and an editable body in the notes area below the content; Convert and Remove act on the note at the caret;
// the first Backspace after a reference selects its anchor; deleting the anchor keeps the note unreferenced and says
// so, and Undo restores the reference; V5 refuses notes natively.
test.beforeEach(async({page})=>{
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const api=await import("/rich.js");
  const bootstrap=(formatVersion,version)=>JSON.stringify({format:"breditor/profile-bootstrap",formatVersion,schema:{name:"example/notes",version},extensions:[]});
  const text=value=>value?[{kind:"text",text:value,formats:[]}]:[];
  const node=(type,id,children,extra={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id,...extra},children});
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[
   node("paragraph","lead",text("Claim one")),node("paragraph","body",text("Claim two")),node("paragraph","tail",text("Tail"))]};
  const open=profile=>{const binding=profile.descriptor();return profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root}));};
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,bootstrap(11,6)),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,2);
  const core=open(profile);
  const host=document.createElement("main"),errors=[];document.body.prepend(host);
  const editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV6(core,presentation),onError:error=>errors.push(String(error))});
  const caret=(block,offset)=>({kind:"setSelection",selection:{kind:"text",anchor:{block,offset:String(offset),affinity:"before"},focus:{block,offset:String(offset),affinity:"before"}}});
  const doc=()=>JSON.parse(core.documentJson()).root;
  window.t={api,bootstrap,profile,core,editor,host,errors,caret,doc};
 });
});
const insert=async(page,kind,text)=>{
 await page.locator(`[data-rich-control="insert-${kind}"] summary`).click();
 await page.locator(`[data-rich-field="insert-${kind}-text"]`).fill(text);
 await page.locator(`[data-rich-action="insert-${kind}"]`).click();
};

test("V6 reports notes and V5 refuses them",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.t,v5=t.api.compileStandardRichProfileV5(window.rich.wasm,t.bootstrap(10,5));
  try{const binding=v5.descriptor(),old=v5.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"r"},children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"p"},children:[{kind:"text",text:"x",formats:[]}]}]}}));
   let refused=false;try{old.execute({kind:"insertNote",data:{block:"p",start:0,end:1,kind:1,id:"a",body:[{kind:"paragraph",block:"b",text:"x",formatsJson:"[]"}]}});}catch{refused=true;}
   const out={v6:[t.core.supportsNotes(),t.profile.descriptor().noteVersion],v5:[old.supportsNotes(),binding.noteVersion??null],refused};
   old.dispose();return out;}finally{v5.dispose();}});
 expect(result).toEqual({v6:[true,1],v5:[false,null],refused:true});
});

test("Footnote and Endnote insert numbered notes with editable bodies; Convert and Remove act on the note at the caret",async({page})=>{
 const depth=await page.evaluate(()=>{const t=window.t;t.editor.execute(t.caret("body",9));return t.core.view().undoDepth;});
 await insert(page,"footnote","Source B");
 await page.evaluate(()=>{const t=window.t;t.editor.execute(t.caret("lead",9));});
 await insert(page,"footnote","Source A");
 await page.evaluate(()=>{const t=window.t;t.editor.execute(t.caret("tail",4));});
 await insert(page,"endnote","Later");
 expect(await page.evaluate(()=>window.t.core.view().undoDepth)).toBe(depth+3);
 // Footnotes number in reference order: the later-inserted "lead" note is 1.
 const markers=page.locator("sup.breditor-note-ref>a");
 await expect(markers).toHaveCount(3);
 expect(await markers.evaluateAll(links=>links.map(a=>[a.dataset.noteNumber,a.getAttribute("aria-label")]))).toEqual([["1","Footnote 1"],["2","Footnote 2"],["1","Endnote 1"]]);
 const area=page.locator("section[data-rich-notes]");
 await expect(area.locator('ol[data-rich-notes-group="footnotes"]>li')).toHaveText(["Source A↩","Source B↩"].map(s=>new RegExp(s.replace("↩",".*"),"u")));
 await expect(area.locator('ol[data-rich-notes-group="endnotes"]>li')).toHaveCount(1);
 // The body is ordinary editable text: type into the first footnote.
 const bodyBlock=await page.evaluate(()=>window.t.doc().children.at(-1).children.find(n=>n.properties["breditor/note-id"]&&n.children[0].children[0].text==="Source A").children[0].properties["breditor/block-id"]);
 await page.evaluate(block=>{const t=window.t;t.editor.execute(t.caret(block,8));t.editor.focus();},bodyBlock);
 await page.keyboard.type(", p. 4");
 await expect(area.locator('ol[data-rich-notes-group="footnotes"]>li').first()).toContainText("Source A, p. 4");
 // Convert the endnote at the caret into a footnote: it becomes footnote 3.
 await page.evaluate(()=>{const t=window.t;t.editor.execute(t.caret("tail",4));});
 await page.locator('[data-rich-control="convert-note"] button, button[data-rich-control="convert-note"]').first().click();
 await expect(area.locator('ol[data-rich-notes-group="endnotes"]')).toHaveCount(0);
 await expect(markers.nth(2)).toHaveAttribute("data-note-number","3");
 await page.locator('[data-rich-control="remove-note"] button, button[data-rich-control="remove-note"]').first().click();
 await expect(markers).toHaveCount(2);
 await page.evaluate(()=>window.t.editor.execute({kind:"undo"}));
 await expect(markers).toHaveCount(3);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("Backspace first selects the anchor; deleting it keeps the note unreferenced and Undo restores the reference",async({page})=>{
 await page.evaluate(()=>{const t=window.t;t.editor.execute(t.caret("lead",9));});
 await insert(page,"footnote","Kept body");
 await page.evaluate(()=>{const t=window.t;t.editor.execute(t.caret("lead",9));t.editor.focus();});
 await page.keyboard.press("Backspace");
 await expect(page.locator(".breditor-rich-status")).toHaveText("Note 1 selected. Press again to delete its reference.");
 expect(await page.evaluate(()=>window.t.doc().children[0].children.map(r=>r.text).join(""))).toBe("Claim one");
 await page.keyboard.press("Backspace");
 await expect(page.locator(".breditor-rich-status")).toHaveText("Note 1 is no longer referenced; it is kept under Unreferenced notes.");
 await expect(page.locator("sup.breditor-note-ref")).toHaveCount(0);
 await expect(page.locator('ol[data-rich-notes-group="unreferenced"]>li')).toContainText("Kept body");
 await page.evaluate(()=>window.t.editor.execute({kind:"undo"}));
 await expect(page.locator("sup.breditor-note-ref")).toHaveCount(1);
 await expect(page.locator('ol[data-rich-notes-group="footnotes"]>li')).toContainText("Kept body");
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});
