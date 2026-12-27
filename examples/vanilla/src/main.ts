import {createLocalProfile,mountLocalEditor,isLocalEditorMountAbort,type LocalEditor,type LocalEditorMount,type LocalInitial} from "@breditor/editor";
import {editorUi} from "./editor_ui.js";
import "./theme.css";

// A dependency-free host around `mountLocalEditor`: one mount handle per opening. The handle
// owns cancellation, the late-owner check and serialized reopening on the same host, so this
// page only carries an exact checkpoint across close/open to keep content and Undo/Redo.
const element=<T extends HTMLElement>(selector:string):T=>{
 const found=document.querySelector<T>(selector);
 if(found===null)throw new Error(`Missing ${selector}`);
 return found;
};
const host=element<HTMLElement>("#editor"),status=element<HTMLOutputElement>("#status");
const readOnly=element<HTMLInputElement>("#read-only"),openButton=element<HTMLButtonElement>("#open"),closeButton=element<HTMLButtonElement>("#close"),restartButton=element<HTMLButtonElement>("#restart");
const changes=element<HTMLOutputElement>("#changes");

const demo={ready:0,changes:0,errors:[] as string[],editor:null as LocalEditor|null,open,close};
declare global {interface Window {vanillaDemo:typeof demo}}
window.vanillaDemo=demo;

let mount:LocalEditorMount|null=null,checkpoint:string|null=null;

/** Seed document built for the exact compiled schema, so Rust admits it unchanged. */
async function seedDocument():Promise<string>{
 const profile=await createLocalProfile();
 try{
  const {schema,schemaFingerprint}=profile.descriptor();
  return JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"vanilla-example"},children:[
   {kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"intro"},children:[{kind:"text",text:"Hello from the vanilla example.",formats:[]}]},
  ]}});
 }finally{profile.dispose();}
}
function report(error:unknown):void{demo.errors.push(String(error));console.error(error);}
function setStatus(value:string):void{
 status.value=value;
 openButton.disabled=value==="Ready"||value==="Starting";closeButton.disabled=value==="Closed"||value==="Failed";
}

/** The seed loads the Wasm profile, so it belongs to the opening path: a failure shows "Failed". */
let seed:Promise<string>|null=null;
function loadSeed():Promise<string>{
 if(seed===null){const loading=seedDocument();seed=loading;loading.catch(()=>{if(seed===loading)seed=null;});}// Retry after a failure.
 return seed;
}
/** The opening that is still preparing its initial document (before a mount exists). */
let preparing:object|null=null;

function open():void{
 if(mount!==null||preparing!==null)return;
 const token={},saved=checkpoint;preparing=token;setStatus("Starting");
 const initial:Promise<LocalInitial>=saved!==null?Promise.resolve({kind:"checkpoint",checkpointJson:saved}):loadSeed().then(documentJson=>({kind:"document",documentJson}));
 initial.then(value=>{
  if(preparing!==token)return;// close() while the seed was loading.
  preparing=null;mountWith(value);
 },(error:unknown)=>{
  if(preparing!==token)return;
  preparing=null;setStatus("Failed");report(error);
 });
}

function mountWith(initial:LocalInitial):void{
 // Mounting right after a close() is safe: the new mount waits for the cancelled opening.
 const current=mountLocalEditor(host,{...editorUi,initial,label:"Document",readOnly:readOnly.checked,
  onChange:()=>{demo.changes+=1;changes.value=String(demo.changes);},
  onError:report});
 mount=current;
 // Every chain derived from ready handles rejection and filters cancellation.
 current.ready.then(editor=>{
  if(mount!==current)return;// Closed in the same turn the owner became ready.
  demo.editor=editor;checkpoint=null;demo.ready+=1;setStatus("Ready");
 },(error:unknown)=>{
  if(isLocalEditorMountAbort(error))return;// close() before readiness is not a failure.
  if(mount===current)mount=null;
  setStatus("Failed");report(error);
 });
}

function close():void{
 preparing=null;
 const current=mount;mount=null;demo.editor=null;
 const editor=current?.editor;
 if(editor)checkpoint=editor.checkpointJson();// destroy() saves nothing by itself.
 current?.destroy();// Synchronous and idempotent: aborts a pending opening or disposes the owner.
 setStatus("Closed");
}

// Live while starting too: a pending mount applies the newest value once it is ready.
readOnly.addEventListener("change",()=>{
 try{mount?.update({readOnly:readOnly.checked});}catch(error){report(error);}
});
openButton.addEventListener("click",open);
closeButton.addEventListener("click",close);
// Close and reopen in one task: the pending or live owner is cancelled first, then the
// new mount waits until the old opening has released the host.
restartButton.addEventListener("click",()=>{close();open();});
// Leaving the page is a teardown boundary too; persist checkpointJson() here if needed.
addEventListener("pagehide",close);
open();
