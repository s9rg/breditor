import {StrictMode,createElement,useState,createRef} from "react";
import {flushSync} from "react-dom";
import {createRoot} from "react-dom/client";
import {BreditorDocumentEditor,BreditorEditor} from "@breditor/editor/react";
import {createLocalProfile} from "@breditor/editor";
import {seed,range} from "./seed.mjs";
import {armLocalInputTrap} from "./local-input-trap.mjs";
const profile=await createLocalProfile(),documentJson=seed(profile.descriptor());profile.dispose();const errors=[],ref=createRef();
const query=new URL(location.href).searchParams;
const natural=query.get("history")==="typing",saved=natural?sessionStorage.getItem("installed-react-typing"):null;
const recoveryMode=query.get("recovery"),documentMode=recoveryMode==="document";
const Editor=documentMode?BreditorDocumentEditor:BreditorEditor;
const sdk={ref,errors,range,armTrap:armLocalInputTrap,recoveryEvents:[],freezeOnCrash:false,ready:0,changes:0,
 save:()=>sessionStorage.setItem("installed-react-typing",ref.current.checkpointJson())};
window.reactSdk=sdk;
function App(){const [count,setCount]=useState(0),[session,setSession]=useState(0),[visible,setVisible]=useState(true),[readOnly,setReadOnly]=useState(false);return createElement(StrictMode,null,
 createElement("button",{id:"rerender",onClick:()=>setCount(v=>v+1)},"Rerender"),createElement("button",{id:"switch",onClick:()=>setSession(v=>v+1)},"New session"),createElement("button",{id:"toggle",onClick:()=>setVisible(v=>!v)},"Toggle"),createElement("output",{id:"render-count"},count),
 createElement("button",{id:"read-only-toggle",onClick:()=>setReadOnly(v=>!v)},readOnly?"Enable editing":"Read only"),
 visible?createElement(Editor,{ref,readOnly,sessionKey:String(session),
  initialOptions:{
   ...(natural?{history:"typing-v1"}:{}),
   ...(documentMode?{selectionEditing:"document-v1"}:{}),
   ...(recoveryMode?{crashRecovery:{
    maxRestarts:1,
    onCrash(diagnostic){
     sdk.recoveryEvents.push({kind:"crash",diagnostic});
     if(sdk.freezeOnCrash)flushSync(()=>setReadOnly(true));
    },
    onRestarted(diagnostic){sdk.recoveryEvents.push({kind:"restarted",diagnostic,readOnly:ref.current.getEditor().view().readOnly});},
    onFailed(diagnostic){sdk.recoveryEvents.push({kind:"failed",diagnostic});},
   }}:{}),
   initial:recoveryMode?{kind:"empty",documentId:"react-crash-recovery",blockId:"body"}
    :session===0&&saved?{kind:"typingCheckpoint",checkpointJson:saved}:{kind:"document",documentJson},
   label:"Installed React editor",
  },
  onReady:()=>{sdk.ready++;document.querySelector("#ready").textContent="Ready";},
  onChange:()=>{sdk.changes++;sdk.lastCallback=count;},onError:error=>errors.push(String(error)),
 }):null);
}
const root=createRoot(document.querySelector("#app"));root.render(createElement(App));window.reactSdk.unmount=()=>root.unmount();
