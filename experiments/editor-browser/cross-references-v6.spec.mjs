import {expect,test} from "@playwright/test";

const field=page=>page.locator('[data-rich-control="cross-reference"]');
const chip=(page,block)=>page.locator(`[data-rich-text="${block}"] [data-rich-xref]`);

async function insert(page,block,offset,display){
 await page.evaluate(({block,offset})=>{const t=window.xrefs;t.editor.execute({kind:"setSelection",selection:t.range(block,offset)});},{block,offset});
 await field(page).locator("summary").click();
 await page.locator('[data-rich-field="cross-reference-heading"]').selectOption("target");
 await page.locator('[data-rich-field="cross-reference-display"]').selectOption(display);
 await page.locator('[data-rich-action="cross-reference"]').click();
}

test.beforeEach(async({page})=>{
 await page.goto("/cross-references-v6.html");
 await expect(page.locator("#ready")).toHaveText("Ready",{timeout:20_000});
});

test("local stock toolbar inserts heading references that follow moved, renamed and removed targets", async({page})=>{
 await insert(page,"number",4,"ordinal");
 await insert(page,"label",5,"text");
 await expect(chip(page,"number")).toHaveText("2");
 await expect(chip(page,"label")).toHaveText("Setup");
 const beforeUpdate=await page.evaluate(()=>{
  const {editor,range}=window.xrefs;
  editor.execute({kind:"moveBlock",data:{block:"target",parent:null,before:"start"}});
  editor.execute({kind:"setSelection",selection:range("target",5)});
  editor.execute({kind:"insertPlainText",text:" 🙂 guide"});
  const {documentJson,undoDepth}=editor.view();
  return {documentJson,undoDepth,issues:editor.crossReferenceIssues()};
 });
 expect(beforeUpdate.issues.map(issue=>[issue.kind,issue.heading,issue.cached])).toEqual([["stale","target","2"],["stale","target","Setup"]]);
 await expect(chip(page,"number")).toHaveAttribute("data-rich-xref-state","stale");
 await expect(chip(page,"number").locator("[data-rich-xref-live]")).toHaveText("1");
 await expect(chip(page,"label").locator("[data-rich-xref-live]")).toHaveText("Setup 🙂 guide");
 await page.evaluate(()=>{const {editor,range}=window.xrefs;editor.execute({kind:"setSelection",selection:range("label",5)});editor.focus();});
 await page.keyboard.press("Shift+ArrowRight");
 expect(await page.evaluate(()=>window.xrefs.editor.view().selection?.focus?.offset)).toBe("10");
 const update=page.getByRole("button",{name:"Update cross-references",exact:true});
 await update.click();
 const refreshed=await page.evaluate(()=>{const {editor}=window.xrefs;return {documentJson:editor.view().documentJson,undoDepth:editor.view().undoDepth,issues:editor.crossReferenceIssues()};});
 expect(refreshed.undoDepth).toBe(beforeUpdate.undoDepth+1);
 expect(refreshed.issues).toEqual([]);
 await expect(chip(page,"number")).toHaveText("1");
 await expect(chip(page,"label")).toHaveText("Setup 🙂 guide");
 expect(await page.evaluate(({old,current})=>{
  const {editor}=window.xrefs;
  editor.execute({kind:"undo"});const undo=editor.view().documentJson===old;
  editor.execute({kind:"redo"});return [undo,editor.view().documentJson===current];
 },{old:beforeUpdate.documentJson,current:refreshed.documentJson})).toEqual([true,true]);
 await page.evaluate(()=>{
  const {editor}=window.xrefs;
  editor.execute({kind:"setSelection",selection:{kind:"node",block:"target"}});editor.focus();
 });
 await page.keyboard.press("Delete");
 await expect(chip(page,"number").locator("[data-rich-xref-live]")).toHaveText("Reference missing");
 await expect(chip(page,"label").locator("[data-rich-xref-live]")).toHaveText("Reference missing");
 await expect(update).toBeDisabled();
 const reopened=await page.evaluate(async()=>{
  const {editor,open}=window.xrefs;
  const checkpointJson=editor.checkpointJson();
  const host=document.createElement("div");document.body.append(host);
  const copy=await open(host,{kind:"checkpoint",checkpointJson});
  const exact=copy.checkpointJson()===checkpointJson;
  copy.setReadOnly(true);
  const result={exact,issues:copy.crossReferenceIssues(),readOnly:copy.view().readOnly};
  copy.dispose();host.remove();return result;
 });
 expect(reopened).toMatchObject({exact:true,readOnly:true,issues:[{kind:"missing",cached:"1"},{kind:"missing",cached:"Setup 🙂 guide"}]});
});

test("stock V6 keeps its original checkpoint contract and rejects the opt-in checkpoint",async({page})=>{
 const result=await page.evaluate(async()=>{
  const {editor,open,openLocalEditor,initial,descriptor,stockDescriptor}=window.xrefs;
  const a=document.createElement("div"),b=document.createElement("div");document.body.append(a,b);
  const stock=await openLocalEditor({host:a,richLanguage:6,initial:initial(stockDescriptor)});
  const stockCheckpoint=stock.checkpointJson(),referenceCheckpoint=editor.checkpointJson();
  const rejects=async attempt=>{try{(await attempt()).dispose();return false;}catch{return true;}};
  const defaultRefuses=await rejects(()=>openLocalEditor({host:b,richLanguage:6,initial:{kind:"checkpoint",checkpointJson:referenceCheckpoint}}));
  const optInRefuses=await rejects(()=>open(b,{kind:"checkpoint",checkpointJson:stockCheckpoint}));
  stock.dispose();
  const restored=await openLocalEditor({host:a,richLanguage:6,initial:{kind:"checkpoint",checkpointJson:stockCheckpoint}});
  const out={defaultRefuses,optInRefuses,exact:stockCheckpoint===restored.checkpointJson(),
   stockFingerprint:stockDescriptor.schemaFingerprint,different:stockDescriptor.schemaFingerprint!==descriptor.schemaFingerprint,
   oldCapability:restored.supportsCrossReferences(),newCapability:editor.supportsCrossReferences(),descriptor:descriptor.crossReferenceVersion};
  restored.dispose();a.remove();b.remove();return out;
 });
 expect(result).toEqual({defaultRefuses:true,optInRefuses:true,exact:true,different:true,oldCapability:false,newCapability:true,descriptor:1,
  stockFingerprint:"sha256:85abecf89b92a6863e7018543bb2467fae9a5a30bd9e3d5fdc7397b86406e53f"});
});

test("a selected field can change its target and read-only owners refuse refresh",async({page})=>{
 await insert(page,"number",4,"ordinal");
 await page.evaluate(()=>{const {editor,range}=window.xrefs;editor.execute({kind:"setSelection",selection:range("number",4,5)});});
 await field(page).locator("summary").click();
 const heading=page.locator('[data-rich-field="cross-reference-heading"]');
 await expect(heading).toHaveValue("target");
 await heading.selectOption("start");
 await page.locator('[data-rich-field="cross-reference-display"]').selectOption("text");
 await page.locator('[data-rich-action="cross-reference"]').click();
 await expect(chip(page,"number")).toHaveAttribute("data-rich-xref","start");
 await expect(chip(page,"number")).toHaveText("Introduction");
 const result=await page.evaluate(()=>{
  const {editor,range}=window.xrefs;
  editor.execute({kind:"setSelection",selection:range("start",12)});
  editor.execute({kind:"insertPlainText",text:" notes"});
  editor.setReadOnly(true);
  const exact=editor.checkpointJson();
  let error;
  try{editor.execute({kind:"updateCrossReferences"});}catch(value){error=value.code;}
  return {error,exact:editor.checkpointJson()===exact,issues:editor.crossReferenceIssues()};
 });
 expect(result).toMatchObject({error:"breditor_rich.read_only",exact:true,issues:[{kind:"stale",heading:"start",cached:"Introduction"}]});
 await expect(chip(page,"number").locator("[data-rich-xref-live]")).toHaveText("Introduction notes");
});
