import {structuralSeed,range} from "./structural-seed.mjs";
import {createWasmTrap} from "./native-input-trap.mjs";

// Keep the shared entry and Wasm glue out of the local page's eager chunk graph.
const [{
 createStructuralSharedProfileV2, openSharedDocumentEditor, openSharedDocumentSearchEditor, openSharedSearchEditor,
}, {SharedEditorOwner}] = await Promise.all([
 import("@breditor/editor/collaboration"),
 import("@breditor/collaboration/wasm"),
]);
const profiles={document:openSharedDocumentEditor,search:openSharedSearchEditor,"document-search":openSharedDocumentSearchEditor};
const name=new URL(location.href).searchParams.get("profile");
if(!Object.hasOwn(profiles,name))throw Error("Select an installed shared recovery profile");
const open=profiles[name],documentScope=name!=="search",search=name!=="document";
const room="room",database=`shared-crash-profile-${name}`;
const common={room,richLanguage:2,history:"typing-v1",rangeEditing:documentScope?"general-v1":"original",
 ...(documentScope?{selectionEditing:"document-v1"}:{})};
const host=document.querySelector("#editor"),peerHost=document.querySelector("#peer");
const events=[],errors=[];
const callbacks={onError:error=>errors.push({name:error.name,code:error.code}),onClosing:()=>events.push({event:"closing"})};
const profile=await createStructuralSharedProfileV2();
const documentJson=structuralSeed(JSON.parse(profile.descriptor_json()));
profile.free();

let editor,attached,releaseTrappedOwner,freeTraps=0;
const editorOptions={...common,...callbacks,host,database,writer:"101",
 crashRecovery:{maxRestarts:1,
  onCrash:diagnostic=>{
   attached=undefined;
   events.push({event:"crash",diagnostic,frozen:host.inert&&host.getAttribute("aria-busy")==="true"});
  },
  onRestarted:diagnostic=>{attached=editor.core;events.push({event:"restarted",diagnostic});},
  onFailed:diagnostic=>events.push({event:"failed",diagnostic}),
 },
};
editor=await open({...editorOptions,initial:{kind:"document",documentJson}});
attached=editor.core;
const peer=await open({...common,host:peerHost,database:`${database}-peer`,writer:"202",
 initial:{kind:"frame",frame:editor.core.updateFrame()}});

function armTraps(){
 const trap=createWasmTrap(),prototype=SharedEditorOwner.prototype;
 const method=documentScope?"replace_general_range_typing_text":"insert_typing_text";
 const input=Object.getOwnPropertyDescriptor(prototype,method),free=Object.getOwnPropertyDescriptor(prototype,"free");
 Object.defineProperty(prototype,method,{...input,value(...args){
  if(JSON.parse(args[1]).text!=="!")return input.value.apply(this,args);
  Object.defineProperty(prototype,method,input);
  Object.defineProperty(this,"free",{...free,value(...args){
   freeTraps++;
   // Let recovery retire this writer without a successful native free. The
   // fixture releases the simulated damaged owner only after recovery is proved.
   releaseTrappedOwner=()=>free.value.apply(this,args);
   return trap();
  }});
  return trap();
 }});
}

async function sync(){
 if(!attached||attached!==editor.core)throw Error("The managed transport must attach to the restarted writer");
 const local=attached.updateFrame(),remote=peer.core.updateFrame();
 await Promise.all([attached.receiveFrame(remote),peer.core.receiveFrame(local)]);
 await Promise.all([editor.flush(),peer.flush()]);
 if(attached.documentJson()!==peer.core.documentJson())throw Error("Recovered writers did not converge");
}

window.sharedCrashProfiles={name,documentScope,search,events,errors,peer,armTraps,sync,range,
 get editor(){return editor;},get freeTraps(){return freeTraps;},
 get attachedToEditor(){return attached===editor.core;},
 async reopen(){await editor.close();editor=await open({...editorOptions,initial:{kind:"resume"}});attached=editor.core;},
 async close(){
  try{await Promise.all([editor.close(),peer.close()]);}finally{releaseTrappedOwner?.();releaseTrappedOwner=undefined;}
 },
};
document.querySelector("#ready").textContent="Ready";
