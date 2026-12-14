import {createSharedProfile,createStructuralSharedProfileV2,structuralSharedProfileConfigurationV2,openSharedEditor,insertSharedImageFiles,mountMenuBar,mountShortcutHelp,SharedPresence,SharedPresenceOverlay,SharedPresenceRoster} from "@breditor/editor/collaboration";
import {RichAssetStore,createCKBoxImagePicker,createCKFinderImagePicker,createUploadcareImagePicker} from "@breditor/editor";
import {uiAr} from "@breditor/editor/locales/ar";
import {structuralSeed,range} from "./structural-seed.mjs";
const errors=[],profile=await createStructuralSharedProfileV2(),binding=JSON.parse(profile.descriptor_json()),documentJson=structuralSeed(binding);profile.free();
const assets=await RichAssetStore.open("installed-shared-v2-assets");
const query=new URLSearchParams(location.search);
const natural=query.get("history")==="typing",history=natural?{history:"typing-v1"}:{};
const localizedRoster=query.get("presence")==="ar";
const localizedShell=query.get("shell")==="ar";
const provider=query.get("picker"),pickerHost="https://images.example.test",uploadcareId="00000000-0000-4000-8000-000000000001";
let picker;
if(provider==="ckbox"){
 picker=createCKBoxImagePicker({mount(configuration){
  configuration.assets.onChoose([{data:{url:pickerHost+"/selected.png"}}]);
  return {unmount(){}};
 }});
}else if(provider==="ckfinder"){
 picker=createCKFinderImagePicker({baseUrl:pickerHost,mount(configuration){
  const handlers=new Map();
  configuration.onInit({on:(event,handler)=>handlers.set(event,handler),off:event=>handlers.delete(event)});
  handlers.get("file:choose:resizedImage")({data:{resizedUrl:"/selected.png"}});
  return ()=>{};
 }});
}else if(provider==="uploadcare"){
 const context=new EventTarget();
 picker=createUploadcareImagePicker({context,open(){
  const cdnUrl=pickerHost+"/"+uploadcareId+"/-/crop/3x2/0,0/";
  context.dispatchEvent(new CustomEvent("done-click",{detail:{status:"success",allEntries:[{status:"success",uuid:uploadcareId,isImage:true,cdnUrl}]}}));
  context.dispatchEvent(new CustomEvent("modal-close",{detail:{hasActiveModals:false}}));
 }});
}
const imageUrl=query.has("image-url")?{imageUrl:{store:assets,policy:{
 mode:"fetch",limits:{maxFileBytes:4096},allowUrl:url=>new URL(url).hostname==="images.example.test",
 async load({url,signal,redirect}){
  const response=await fetch(url,{signal,redirect,credentials:"omit"});
  if(!response.ok)throw Error("The fixture image could not be loaded");
  return {url:response.url,blob:await response.blob()};
 },
},...(picker?{picker}:{})}}:{};
const options={...history,richLanguage:2,database:`installed-shared-v2${natural?"-typing":""}`,room:"room",writer:"101",initial:{kind:"document",documentJson},resolveAsset:b=>assets.resolve(b.asset),onError:error=>errors.push(String(error))};
let a,b;
a=await openSharedEditor({...options,...imageUrl,host:document.querySelector("#a"),...(localizedRoster||localizedShell?{ui:uiAr}:{}),onFiles:(files,position,revision)=>insertSharedImageFiles(a.core,assets,files,position,revision)});
b=await openSharedEditor({...options,database:`${options.database}-peer`,writer:"202",initial:{kind:"frame",frame:a.core.updateFrame()},host:document.querySelector("#b"),onFiles:(files,position,revision)=>insertSharedImageFiles(b.core,assets,files,position,revision)});
window.sharedV2={a,b,binding,configuration:structuralSharedProfileConfigurationV2,documentJson,options,assets,errors,range,createSharedProfile,createStructuralSharedProfileV2,openSharedEditor,insertSharedImageFiles,
 sync:async()=>{const x=a.core.updateFrame(),y=b.core.updateFrame();await a.core.receiveFrame(y);await b.core.receiveFrame(x);if(a.core.documentJson()!==b.core.documentJson())throw Error("Shared V2 replicas differ");},
 close:async()=>{await a.flush();await b.flush();const value={checkpoint:a.checkpointJson(),document:a.view().documentJson};await a.close();await b.close();return value;}
};
if(localizedShell){
 const help=mountShortcutHelp(a.contextUi());
 mountMenuBar(a.contextUi(),{help});
}
if(localizedRoster){
 const host=document.createElement("aside");
 document.querySelector("#a").append(host);
 const presence=new SharedPresence(a.core,{autoExpire:false});
 const roster=new SharedPresenceRoster({editor:a,presence,host,announceIntervalMs:500});
 const overlay=new SharedPresenceOverlay({editor:a,presence});
 const writer="202",session="fixture-peer";
 let sequence=0;
 const publish=selection=>{
  b.core.select(selection);
  return presence.receive(writer,session,String(++sequence),b.core.presenceFrame());
 };
 window.sharedV2.presence={
  join(selection=range("intro",0)){
   presence.announce({writer,session,label:"Ada"});
   return publish(selection);
  },
  select(selection=range("intro",0,2)){return publish(selection);},
  leave:()=>presence.remove(writer,session),
 };
 addEventListener("pagehide",()=>{overlay.dispose();roster.dispose();presence.dispose();},{once:true});
}
document.querySelector("#ready").textContent="Ready";
