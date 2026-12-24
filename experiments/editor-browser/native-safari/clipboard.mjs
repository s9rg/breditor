import {button,expect,hashText,historyKeys,nextClipboardEvent,openEditor,record,update,waitFor,wasmEvidence} from "./run.mjs";

function view(sdk){
 const {documentJson,undoDepth,redoDepth}=sdk.editor.view();
 return {documentJson,undoDepth,redoDepth};
}

export async function clipboard(){
 let installed=await openEditor("/?native-safari");
 let sdk=installed.sdk;
 const text=()=>sdk.editor.surface.querySelector('[data-rich-text="p"]').textContent;
 expect(text()==="a🙂b","Expected a fresh seeded document");
 const original=view(sdk);
 const wasm=await wasmEvidence(installed);
 const pressed=[];
 function arm(label,type,from,to,instruction,expected,next){
  button(label,async()=>{
   const event=nextClipboardEvent(sdk.editor.surface,type);
   sdk.editor.focus();
   sdk.editor.execute({kind:"setSelection",selection:sdk.range("p",from,to)});
   update(instruction);
   pressed.push({type:await event,trusted:true});
   await waitFor(()=>text()===expected,`Unexpected text after ${type}`);
   next();
  });
 }
 function copy(){
  update("Copy, paste and cut use the system clipboard.");
  arm("Select emoji for Copy","copy",1,3,"Press Command-C.","a🙂b",paste);
 }
 function paste(){
  arm("Move to end for Paste","paste",4,4,"Press Command-V.","a🙂b🙂",()=>{
   pasted=view(sdk);
   expect(pasted.undoDepth===1&&pasted.redoDepth===0,"Expected one paste edit");
   cut();
  });
 }
 function cut(){
  arm("Select first letter for Cut","cut",0,1,"Press Command-X.","🙂b🙂",()=>{
   removed=view(sdk);
   expect(removed.undoDepth===2&&removed.redoDepth===0,"Expected two recoverable edits");
   button("Verify the cut clipboard",async()=>{
    const field=document.createElement("input");
    field.setAttribute("aria-label","Cut clipboard verification");
    document.querySelector("#controls").replaceChildren(field);
    const verification=nextClipboardEvent(field,"paste",event=>event.clipboardData.getData("text/plain"));
    field.focus();
    update("Press Command-V in the verification field.");
    expect(await verification==="a","Expected the native cut clipboard to contain a");
    reopen();
   });
  });
 }
 function reopen(){
  button("Save and reload the editor",async()=>{
   await sdk.save();
   const checkpoint=sdk.editor.checkpointJson();
   installed=await openEditor("/?native-safari");
   sdk=installed.sdk;
   expect(sdk.editor.checkpointJson()===checkpoint,"Reload changed the saved checkpoint");
   expect(JSON.stringify(view(sdk))===JSON.stringify(removed),"Reload changed the document or history");
   const reloaded=JSON.stringify(await wasmEvidence(installed));
   expect(reloaded===JSON.stringify(wasm),`Reload used different local Wasm: ${reloaded}`);
   const checkpointSha256=await hashText(checkpoint);
   button("Focus editor for Undo and Redo",async()=>{
    sdk.editor.focus();
    await historyKeys(sdk.editor,[
     ["undo",{...pasted,redoDepth:1}],
     ["undo",{...original,redoDepth:2}],
     ["redo",{...pasted,redoDepth:1}],
     ["redo",removed],
    ],()=>view(sdk));
    await record({...wasm,checkpointSha256,clipboardEvents:pressed,cutClipboardVerified:true,
     history:["undo","undo","redo","redo"],exactReload:true,exactUndoRedo:true});
   });
  });
 }
 let pasted,removed;
 copy();
}
