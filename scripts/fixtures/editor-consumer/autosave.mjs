import {openLocalEditor,RichLocalSessionStore} from "@breditor/editor";
import {mountLocalAutosave} from "@breditor/editor/autosave";

const database="installed-editor-autosave";
const host=document.querySelector("#editor");
const ready=document.querySelector("#ready");
let release;
const released=new Promise(resolve=>{release=resolve;});
const writer=navigator.locks.request(database,{ifAvailable:true,mode:"exclusive"},async lock=>{
 if(!lock){
  ready.textContent="Another tab is writing";
  return;
 }
 const store=await RichLocalSessionStore.open(database);
 let editor,autosave;
 try {
  const checkpointJson=await store.load();
  const initial=checkpointJson===null
   ?{kind:"empty",documentId:"autosave",blockId:"body"}
   :{kind:"checkpoint",checkpointJson};
  editor=await openLocalEditor({host,initial});
  let nextWrite,abortCount=0;
  autosave=mountLocalAutosave(editor,{async save(checkpoint){
   const held=nextWrite;
   nextWrite=undefined;
   if(!held){await store.save(checkpoint);return;}
   held.started(checkpoint);
   await held.released;
   const put=IDBObjectStore.prototype.put;
   try{
    IDBObjectStore.prototype.put=function(...args){
     const request=put.apply(this,args);
     if(this.name==="checkpoint"&&this.transaction.db.name===database){
      request.addEventListener("success",()=>{
       abortCount++;
       this.transaction.abort();
      },{once:true});
     }
     return request;
    };
    await store.save(checkpoint);
   }finally{IDBObjectStore.prototype.put=put;}
  }},{delayMs:80,maxLatencyMs:300});
  if((await autosave.flush()).status!=="committed")throw Error("Could not save the initial checkpoint");

  window.autosaveSdk={
   editor,autosave,load:()=>store.load(),
   abortCount:()=>abortCount,
   holdWrite(){
    let started,releaseWrite;
    const writing=new Promise(resolve=>{started=resolve;});
    const released=new Promise(resolve=>{releaseWrite=resolve;});
    nextWrite={started,released};
    this.writing=writing;
    this.releaseWrite=releaseWrite;
   },
   async transferWriter(){
    // The fixture's only authoring controls live inside this host.
    host.inert=true;
    const {status}=await autosave.flush();
    if(status==="committed"){
     release();
     await writer;
    }else{
     host.inert=false;
    }
    return status;
   },
  };
  ready.textContent="Ready";
  await released;
 }finally{
  try{
   autosave?.dispose();
   editor?.dispose();
  }finally{
   store.close();
  }
 }
 ready.textContent="Writer released";
});
writer.catch(error=>{
 ready.textContent="Autosave startup or handoff failed";
 throw error;
});
