import {createLocalProfile,emptyDocumentJson,openLocalEditor,RichLocalSessionStore} from "@breditor/editor";
import {mountLocalAutosave} from "@breditor/editor/autosave";

const host=document.querySelector("main");
const database="installed-envelope-reopen";
const errors=[];
let editor,store,autosave;

async function fingerprint(value){
 const bytes=new TextEncoder().encode(value);
 const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
 return {bytes:bytes.length,sha256:Array.from(digest,byte=>byte.toString(16).padStart(2,"0")).join("")};
}

async function describe(){
 const {documentJson,undoDepth,redoDepth}=editor.view();
 return {document:await fingerprint(documentJson),undoDepth,redoDepth};
}

const open=initial=>openLocalEditor({host,initial,onError:error=>errors.push(String(error))});
function selectFirstCharacter(block){
 const point=offset=>({block,offset,affinity:"after"});
 editor.focus();
 editor.execute({kind:"setSelection",selection:{kind:"text",anchor:point("0"),focus:point("1")}});
}

window.localReopen={
 errors,
 async emptyDocument(){
  const profile=await createLocalProfile();
  try{return emptyDocumentJson(profile.descriptor(),"autosave-cold-envelope","body");}
  finally{profile.dispose();}
 },
 async seed(documentJson){
  store=await RichLocalSessionStore.open(database);
  if(await store.load()!==null)throw Error("Expected an empty disposable profile");
  editor=await open({kind:"document",documentJson});
 },
 selectFirstCharacter,
 describe,
 document:()=>editor.view().documentJson,
 undo:()=>editor.execute({kind:"undo"},false),
 async persist(){
  autosave=mountLocalAutosave(editor,store);
  const {status}=await autosave.flush();
  if(status!=="committed")throw Error("Local autosave did not commit");
  const checkpoint=await store.load();
  if(checkpoint!==editor.checkpointJson())throw Error("Stored checkpoint differs from the native export");
  return {...await fingerprint(checkpoint),formatVersion:JSON.parse(checkpoint).formatVersion};
 },
 async reopen(){
  const started=performance.now();
  store=await RichLocalSessionStore.open(database);
  const checkpointJson=await store.load();
  const loaded=performance.now();
  if(checkpointJson===null)throw Error("Committed IndexedDB checkpoint is absent");
  editor=await open({kind:"checkpoint",checkpointJson});
  return {indexedDbOpenAndLoadMs:loaded-started,openAndMountMs:performance.now()-loaded};
 },
 async prove(){
  const stored=await store.load();
  if(stored!==editor.checkpointJson())throw Error("Restored owner changed the exact checkpoint bytes");
  const current=await describe();
  const checkpoint=await fingerprint(stored);
  const dom=Array.from(editor.surface.querySelectorAll("[data-rich-text]"),node=>node.textContent);
  const {root}=JSON.parse(editor.view().documentJson);
  if(dom.length!==root.children.length||dom.some((text,index)=>text!==root.children[index].children[0].text)){
   throw Error("Restored editor DOM differs from the native document");
  }
  editor.execute({kind:"redo"},false);
  const redo=await describe();
  editor.execute({kind:"undo"},false);
  const back=await describe();
  editor.execute({kind:"undo"},false);
  const undo=await describe();
  return {checkpoint,current,paragraphs:dom.length,redo,back,undo};
 },
 close(){
  try{autosave?.dispose();editor?.dispose();}
  finally{store?.close();}
 },
};
