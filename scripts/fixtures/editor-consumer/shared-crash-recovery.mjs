import {openSharedEditor,registerSharedRelayWriter} from "@breditor/editor/collaboration";
import {SharedEditorOwner} from "@breditor/collaboration/wasm";
import {range} from "./structural-seed.mjs";
import {createWasmTrap} from "./native-input-trap.mjs";

const {url:endpoint,tokens}=await fetch("/relay-bootstrap.json").then(response=>response.json());
const room="room",principal="alice",getToken=()=>tokens.alice;
const host=document.querySelector("#editor"),identityKey="shared-crash-recovery-identity";
const journal={host,room,richLanguage:2,history:"typing-v1",database:"shared-crash-recovery-journal"};
let identity=JSON.parse(sessionStorage.getItem(identityKey)??"null"),initial={kind:"resume"};
if(!identity){
 const registration=await registerSharedRelayWriter({
  endpoint,principal,room,getToken,saveIdentity:value=>sessionStorage.setItem(identityKey,JSON.stringify(value)),
 });
 identity=registration.identity;
 initial={kind:"frame",frame:registration.frame};
}

const events=[],errors=[];
const {searchParams}=new URL(location.href);
const session=await openSharedEditor({
 ...journal,writer:identity.writer,initial,
 onError:error=>errors.push({source:"editor",name:error.name,code:error.code}),
 onClosing:()=>events.push({event:"closing"}),
 crashRecovery:{
  maxRestarts:searchParams.has("exhaust-budget")?0:1,
  relay:()=>({
   identity,getToken,autoConnect:!searchParams.has("start-offline"),reconnectMinimumMs:50,reconnectMaximumMs:200,
   onError:error=>errors.push({source:"relay",code:error.code}),
  }),
  onCrash:diagnostic=>events.push({
   event:"crash",diagnostic,oldRelayDetached:session.relay()===null,
   frozen:host.inert&&host.getAttribute("aria-busy")==="true",
  }),
  onRestarted:diagnostic=>events.push({event:"restarted",diagnostic}),
  onFailed:diagnostic=>events.push({event:"failed",diagnostic}),
 },
});

function armInputTrap(){
 const trap=createWasmTrap();
 const prototype=SharedEditorOwner.prototype,method="insert_typing_text";
 const original=Object.getOwnPropertyDescriptor(prototype,method);
 Object.defineProperty(prototype,method,{...original,value(...args){
  if(JSON.parse(args[1]).text!=="!")return original.value.apply(this,args);
  Object.defineProperty(prototype,method,original);
  return trap();
 }});
}

window.sharedCrashRecovery={session,events,errors,range,armInputTrap};
document.querySelector("#ready").textContent="Ready";
