import assert from "node:assert/strict";
import {createHash} from "node:crypto";

const hash=value=>createHash("sha256").update(value).digest("hex");
const protectedCode="breditor_rich.search_protected";

export async function checkSearchCanonicalBrowser(page){
 await page.evaluate(async()=>{window.canonicalSearch=await searchExample.openCanonicalSearch();});
 try{
  const root=page.locator("#canonical-search-fixture");
  const action=name=>root.locator(`[data-search-action=${name}]`);
  const snapshot=()=>page.evaluate(()=>{
   const {editor,errors,panel}=window.canonicalSearch;
   const {documentJson,selection,undoDepth,redoDepth}=editor.view();
   return {documentJson,selection,undoDepth,redoDepth,checkpoint:editor.checkpointJson(),errors,panel:panel.state()};
  });
  const matches=await page.evaluate(()=>{
   const {matches}=window.canonicalSearch;
   const folding={pattern:"STRASSE",caseSensitive:false};
   return {exact:matches(),canonical:matches({unicode:"canonical"}),
    exactFolding:matches(folding),canonicalFolding:matches({...folding,unicode:"canonical"})};
  });
  const marked={block:"canonical-marks",start:"3",end:"8"};
  const plain={block:"canonical-plain",start:"2",end:"6"};
  const anchor={block:"canonical-anchor",start:"9",end:"13"};
  assert.deepEqual(matches,{
   exact:[plain,anchor],canonical:[marked,plain,anchor],exactFolding:[],
   canonicalFolding:[{block:"canonical-folding",start:"0",end:"6"}],
  });
  const beginning=await snapshot();
  assert.equal(beginning.panel.query.unicode,"canonical");
  assert.equal(beginning.panel.count,"3");
  assert.equal(beginning.undoDepth,0);
  assert.deepEqual(beginning.errors,[]);
  assert.match(await root.locator("[data-rich-footnote]").textContent(),/^café in the note body/u);

  const selections=[];
  for(const [index,range] of [marked,plain,anchor].entries()){
   await action("next").click();
   await page.waitForFunction(active=>{
    const {busy,active:current}=window.canonicalSearch.panel.state();
    return !busy&&current===active;
   },String(index));
   const {selection}=await snapshot();
   assert.equal(selection.kind,"text");
   assert.deepEqual([selection.anchor.block,selection.anchor.offset,selection.focus.block,selection.focus.offset],
    [range.block,range.start,range.block,range.end]);
   selections.push(selection);
   if(index===0)await page.waitForFunction(()=>[...document.querySelectorAll('[data-rich-search-overlay] [data-search-index="0"][data-search-active=true]')]
    .some(mark=>mark.getBoundingClientRect().width>0&&mark.getBoundingClientRect().height>0));
  }
  const before=await snapshot();
  assert.equal(before.documentJson,beginning.documentJson);
  assert.equal(before.undoDepth,0);
  await action("replaceOne").click();
  await page.waitForFunction(()=>!window.canonicalSearch.panel.state().busy&&window.canonicalSearch.errors.some(error=>error.source==="panel"));
  const refused=await snapshot();
  const panelErrors=refused.errors.filter(error=>error.source==="panel");
  assert.deepEqual(panelErrors.map(error=>error.code),[protectedCode]);
  assert.ok(refused.errors.every(error=>error.code===protectedCode));
  for(const key of ["checkpoint","documentJson","selection","undoDepth","redoDepth"]){
   assert.deepEqual(refused[key],before[key],`Protected replacement changed ${key}`);
  }

  await action("replaceAll").click();
  await page.waitForFunction(()=>{
   const {editor,panel}=window.canonicalSearch;
   return !panel.state().busy&&panel.state().count==="1"&&editor.view().undoDepth===1;
  });
  const replaced=await snapshot(),original=JSON.parse(before.documentJson),expected=structuredClone(original);
  const [markedBlock,plainBlock]=expected.root.children;
  markedBlock.children.splice(1,3,{...markedBlock.children[1],text:"Found"});
  plainBlock.children[0].text="Z Found";
  assert.equal(replaced.documentJson,JSON.stringify(expected),"Only the two editable hits should change, with original first-run formatting");
  assert.equal(await root.locator('[data-rich-text="canonical-marks"] strong').textContent(),"Found");
  assert.match(await root.locator("[data-rich-footnote]").textContent(),/^café in the note body/u);
  assert.deepEqual([replaced.undoDepth,replaced.redoDepth],[1,0]);
  assert.deepEqual(replaced.errors,refused.errors);
  assert.equal(replaced.panel.error,null);

  await page.evaluate(()=>{
   const {editor}=window.canonicalSearch;
   editor.focus();
  });
  await page.keyboard.press(process.platform==="darwin"?"Meta+z":"Control+z");
  await page.waitForFunction(()=>window.canonicalSearch.panel.state().count==="3");
  const undone=await snapshot();
  assert.equal(undone.documentJson,before.documentJson);
  assert.deepEqual(undone.selection,before.selection);
  assert.deepEqual([undone.undoDepth,undone.redoDepth],[0,1]);
  assert.deepEqual(undone.errors,refused.errors);
  return {matches,selections,geometry:"nonzero active highlight on styled decomposed text",protectedReplaceOne:protectedCode,
   protectedRefusalPreservedExactCheckpoint:true,replacedEditableHits:2,remainingProtectedHits:1,
   undoDepthAfterReplaceAll:replaced.undoDepth,undoDepthAfterUndo:undone.undoDepth,redoDepthAfterUndo:undone.redoDepth,
   sourceDocumentSha256:hash(before.documentJson),replacedDocumentSha256:hash(replaced.documentJson),restoredDocumentSha256:hash(undone.documentJson)};
 }finally{
  await page.evaluate(()=>{
   try{window.canonicalSearch.close();}
   finally{delete window.canonicalSearch;}
  });
 }
}
