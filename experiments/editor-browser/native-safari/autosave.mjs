import {button,editableSurface,expect,hashText,historyKeys,openEditor,record,update,waitFor,wasmEvidence} from "./run.mjs";
const fixture="/autosave.html";
const locked="Another tab is writing";

function state(editor){
 const {documentJson,undoDepth,redoDepth}=editor.view();
 return {documentJson,undoDepth,redoDepth};
}

function draftText(editor){
 return editor.surface.querySelector('[data-rich-text="body"]').textContent;
}

async function checkpoint(sdk){
 expect((await sdk.autosave.flush()).status==="committed","Autosave did not commit the draft");
 const current=sdk.editor.checkpointJson();
 expect(await sdk.load()===current,"The persisted draft differs from the exact checkpoint");
 return hashText(current);
}

async function writer(){
 const installed=await openEditor(fixture);
 const sdk=installed.autosaveSdk;
 expect(draftText(sdk.editor)==="","Expected an unused standard Safari storage origin");
 const wasm=await wasmEvidence(installed);
 update("Ready. Use a standard Safari window for this two-tab check.");
 button("Focus the draft and type x",async()=>{
  sdk.editor.execute({kind:"insertPlainText",text:"Safari autosave draft"});
  const before=state(sdk.editor);
  const observed=new Promise(resolve=>{
   sdk.editor.surface.addEventListener("beforeinput",resolve,{capture:true,once:true});
  });
  sdk.editor.focus();
  update("Type x at the end of the seeded draft.");
  const input=await observed;
  expect(input.isTrusted&&input.data==="x","Expected trusted native typing of x");
  await waitFor(()=>draftText(sdk.editor)==="Safari autosave draftx","The typed character was not retained");
  const after=state(sdk.editor);
  expect(after.undoDepth===before.undoDepth+1&&after.redoDepth===0,"Expected one additional edit");
  const checkpointSha256=await checkpoint(sdk);
  window.nativeSafariWriter={...wasm,checkpointSha256,before,after};
  button("Open a competing tab",()=>{
   expect(window.open("/native-safari/?mode=reader","_blank"),"Safari did not open the competing tab");
   update("Close this writer tab once the competing tab reports that the writer is active.");
  });
 });
}

async function reader(){
 const opener=window.opener;
 expect(opener&&!opener.closed&&opener.nativeSafariWriter,"Open the competing tab from the active writer");
 const draft=opener.nativeSafariWriter;
 let installed=await openEditor(fixture,locked);
 expect(!editableSurface(installed),"The competing tab unexpectedly has an editable surface");
 update("Another tab is writing. Close the writer tab, then reopen the saved draft here.");
 button("Reopen the draft after closing the writer",async()=>{
  expect(opener.closed,"Close the original writer tab before reopening");
  installed=await openEditor(fixture);
  let sdk=installed.autosaveSdk;
  expect(await checkpoint(sdk)===draft.checkpointSha256,"Reopen changed the saved checkpoint");
  expect(JSON.stringify(state(sdk.editor))===JSON.stringify(draft.after),"Reopen changed the document or history");
  const wasm=await wasmEvidence(installed);
  expect(JSON.stringify(wasm)===JSON.stringify({wasmPath:draft.wasmPath,wasmSha256:draft.wasmSha256}),
   "The writer and reopened reader used different Wasm");
  button("Focus the draft for Undo and Redo",async()=>{
   sdk.editor.focus();
   await historyKeys(sdk.editor,[["undo",{...draft.before,redoDepth:1}],["redo",draft.after]],()=>state(sdk.editor));
   const redoneCheckpointSha256=await checkpoint(sdk);
   installed=await openEditor(fixture);
   sdk=installed.autosaveSdk;
   expect(await checkpoint(sdk)===redoneCheckpointSha256,"The final reload changed the exact checkpoint");
   expect(JSON.stringify(state(sdk.editor))===JSON.stringify(draft.after),"The final reload changed the draft or history");
   const reloaded=JSON.stringify(await wasmEvidence(installed));
   expect(reloaded===JSON.stringify(wasm),`Final reload used different Wasm: ${reloaded}`);
   await record({...wasm,checkpointSha256:draft.checkpointSha256,redoneCheckpointSha256,
    excludedConcurrentWriter:true,writerTabClosed:true,trustedTyping:true,
    history:["undo","redo"],exactReopen:true,exactSecondReload:true,exactUndoRedo:true});
  });
 });
}

export async function autosave(mode){
 expect(mode==="writer"||mode==="reader","Unknown autosave qualification mode");
 await (mode==="writer"?writer():reader());
}
