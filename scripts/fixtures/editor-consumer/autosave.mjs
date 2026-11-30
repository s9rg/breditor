import {openLocalEditor,RichLocalSessionStore} from "@breditor/editor";
import {mountLocalAutosave} from "@breditor/editor/autosave";

const database="installed-editor-autosave";
const store=await RichLocalSessionStore.open(database);
const checkpointJson=await store.load();
const initial=checkpointJson===null
 ?{kind:"empty",documentId:"autosave",blockId:"body"}
 :{kind:"checkpoint",checkpointJson};
const editor=await openLocalEditor({host:document.querySelector("#editor"),initial});
let nextWrite,abortCount=0;
const autosave=mountLocalAutosave(editor,{async save(checkpoint){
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
  let started,release;
  const writing=new Promise(resolve=>{started=resolve;});
  const released=new Promise(resolve=>{release=resolve;});
  nextWrite={started,released};
  this.writing=writing;
  this.releaseWrite=release;
 },
};
document.querySelector("#ready").textContent="Ready";
