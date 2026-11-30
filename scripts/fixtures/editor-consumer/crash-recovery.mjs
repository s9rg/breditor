import {openLocalEditor,RichLocalSessionStore} from "@breditor/editor";
import {armLocalInputTrap} from "./local-input-trap.mjs";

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

function armTrap(){
 oldSurface=editor.surface;
 armLocalInputTrap();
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
