import {openLocalEditor,RichLocalSessionStore} from "@breditor/editor";
import {BreditorRichEditor} from "@breditor/experimental-rich-content/wasm";

const host=document.querySelector("#editor");
const store=await RichLocalSessionStore.open("installed-editor-crash-recovery");
const events=[];
const recovery={
 maxRestarts:1,
 onCrash(diagnostic){events.push({kind:"crash",diagnostic,inert:host.inert,busy:host.getAttribute("aria-busy")});},
 onRestarted(diagnostic){events.push({kind:"restarted",diagnostic});},
 onFailed(diagnostic){events.push({kind:"failed",diagnostic});},
};
function open(checkpointJson){
 const initial=checkpointJson===null
  ?{kind:"empty",documentId:"crash-recovery",blockId:"body"}
  :{kind:"checkpoint",checkpointJson};
 return openLocalEditor({host,initial,crashRecovery:recovery});
}
let editor=await open(await store.load()),oldSurface;

// Test-only Wasm module equivalent to (module (func (export "trap") unreachable)).
const {trap}=new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.of(
 0,97,115,109,1,0,0,0,
 1,4,1,96,0,0,
 3,2,1,0,
 7,8,1,4,116,114,97,112,0,0,
 10,5,1,3,0,0,11,
))).exports;

function armTrap(){
 oldSurface=editor.surface;
 const prototype=BreditorRichEditor.prototype;
 const original=Object.getOwnPropertyDescriptor(prototype,"execute");
 Object.defineProperty(prototype,"execute",{...original,value(...args){
  if(JSON.parse(args[1]).kind!=="insertPlainText")return original.value.apply(this,args);
  Object.defineProperty(prototype,"execute",original);
  return trap();
 }});
}

window.crashSdk={
 events,
 armTrap,
 get editor(){return editor;},
 restoredSurface(){return oldSurface!==editor.surface&&!oldSurface.isConnected;},
 save(){return store.save(editor.checkpointJson());},
 load(){return store.load();},
 async reopenTruncated(){
  const saved=await store.load();
  const partial=saved.slice(0,-1);
  await store.save(partial);
  editor.dispose();
  const marker=document.createElement("p");marker.textContent="Keep the recovery controls";host.append(marker);
  let refused=false;
  try{editor=await open(await store.load());}catch{refused=true;}
  const kept=host.firstChild===marker&&host.childNodes.length===1;
  const untouched=await store.load()===partial;
  await store.save(saved);
  editor=await open(await store.load());
  return {refused,kept,untouched,exact:editor.checkpointJson()===saved,events:events.length};
 },
};
document.querySelector("#ready").textContent="Ready";
