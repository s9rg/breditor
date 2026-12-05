import {createLocalProfile,emptyDocumentJson,mountWritingTools,openLocalEditor} from "@breditor/editor";

const host=document.querySelector("main"),aside=document.querySelector("aside");
const errors=[];
const report=error=>errors.push(String(error));
let editor,panel,target,expectedCounts,action;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

function panelMatches(wanted){
 const {metadata,error}=panel.state();
 if(error)throw Error(error);
 if(!metadata||metadata.revision!==editor.writing().writingState().revision)return false;
 for(const [field,value] of Object.entries(wanted)){
  if(metadata.counts[field]!==value||aside.querySelector(`[data-writing-count="${field}"]`)?.textContent!==value)return false;
 }
 return aside.querySelector("[data-breditor-writing]")?.getAttribute("aria-busy")==="false";
}

function observeInput(undo,wantedText,wantedCounts){
 const surface=editor.surface;
 const event=undo?"keydown":"beforeinput";
 let started,rendered,refreshed;
 return new Promise((resolve,reject)=>{
  function finish(error){
   clearTimeout(timer);
   observer.disconnect();
   surface.removeEventListener(event,begin,true);
   if(error)reject(error);
   else resolve({editorMs:rendered-started,...(panel?{panelMs:refreshed-started}:{}),started});
  }
  function begin(value){
   if(!value.isTrusted||(undo
    ?value.key.toLowerCase()!=="z"||!(value.metaKey||value.ctrlKey)||value.shiftKey
    :value.inputType!=="insertText"||value.data!=="x"))return;
   started??=performance.now();
  }
  const observer=new MutationObserver(()=>{
   if(started===undefined)return;
   const now=performance.now();
   try{
    if(surface.querySelector(`[data-rich-text="${target.block}"]`)?.textContent===wantedText)rendered??=now;
    if(panel&&panelMatches(wantedCounts))refreshed??=now;
    if(rendered!==undefined&&(!panel||refreshed!==undefined))finish();
   }catch(error){finish(error);}
  });
  const timer=setTimeout(()=>finish(Error(`No accepted ${undo?"Undo":"typing"} and panel update`)),5000);
  surface.addEventListener(event,begin,true);
  observer.observe(surface,{subtree:true,childList:true,characterData:true});
  if(panel)observer.observe(aside,{subtree:true,childList:true,characterData:true,attributes:true});
 });
}
function select(){
 const point=offset=>({block:target.block,offset:String(offset),affinity:"after"});
 editor.focus();
 editor.execute({kind:"setSelection",selection:{kind:"text",anchor:point(target.space),focus:point(target.space+1)}});
}
function nativeState(){
 const {documentJson,selection,undoDepth,redoDepth}=editor.view();
 return {documentJson,selection,undoDepth,redoDepth};
}

window.writingTiming={
 errors,
 async emptyDocument(){
  const profile=await createLocalProfile();
  try{return emptyDocumentJson(profile.descriptor(),"writing-panel-performance","body");}
  finally{profile.dispose();}
 },
 async open({documentJson,probe,counts,mounted}){
  target=probe;
  expectedCounts=counts;
  editor=await openLocalEditor({host,history:"typing-v1",initial:{kind:"document",documentJson},onError:report});
  if(mounted)panel=mountWritingTools(aside,editor.writing(),{onError:report});
  if(mounted?!panelMatches(expectedCounts):aside.childElementCount!==0)throw Error("Initial panel condition failed");
  return nativeState();
 },
 async arm(undo){
  if(!undo){
   select();
   await pause(250);
   if(panel){
    const deadline=performance.now()+5000;
    while(!panelMatches(expectedCounts)){
     if(performance.now()>deadline)throw Error("Panel did not settle after selecting the edit range");
     await pause(20);
    }
   }
  }
  const changed=target.text.slice(0,target.space)+"x"+target.text.slice(target.space+1);
  const counts=undo?expectedCounts:{...expectedCounts,words:String(Number(expectedCounts.words)-1)};
  action=observeInput(undo,undo?target.text:changed,counts);
  action.catch(()=>{}); // Preserve the rejection for result even if sending the key itself fails.
 },
 async result(){
  const {started,...timing}=await action;
  const state=nativeState();
  await pause(Math.max(0,320-(performance.now()-started)));
  return {timing,state};
 },
 close(){
  try{panel?.dispose();}
  finally{editor?.dispose();}
 },
};
