const frame=document.querySelector("iframe");
const status=document.querySelector("#status");
const controls=document.querySelector("#controls");
const mode=new URLSearchParams(location.search).get("mode")??"clipboard";
const pageErrors=[];
let busy=false;
let steps=0;

export function expect(condition,message){
 if(!condition)throw Error(message);
}

// Each instruction gets a new step number so an automated driver can tell repeated text apart.
export function update(text){status.textContent=text;status.dataset.step=String(++steps);}

export function fail(error){
 busy=true;
 update(`Failed. ${error.message}`);
}

export function button(label,action){
 controls.replaceChildren();
 const control=document.createElement("button");
 control.type="button";
 control.textContent=label;
 control.addEventListener("click",async event=>{
  if(!event.isTrusted||busy)return;
  busy=true;
  try{await action();busy=false;}
  catch(error){fail(error);}
 });
 controls.append(control);
}

export async function waitFor(read,message){
 const deadline=performance.now()+10000;
 while(performance.now()<deadline){
  const value=read();
  if(value)return value;
  await new Promise(resolve=>setTimeout(resolve,30));
 }
 throw Error(message);
}

export async function openEditor(path,ready="Ready"){
 const loaded=new Promise(resolve=>frame.addEventListener("load",resolve,{once:true}));
 frame.src=path;
 await loaded;
 for(const kind of ["error","unhandledrejection"]){
  frame.contentWindow.addEventListener(kind,()=>pageErrors.push(kind));
 }
 await waitFor(()=>frame.contentDocument.querySelector("#ready")?.textContent===ready,`Expected fixture status "${ready}"`);
 return frame.contentWindow;
}

export function editableSurface(window){
 return window.document.querySelector('[contenteditable="true"]');
}

export async function hash(bytes){
 return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),byte=>byte.toString(16).padStart(2,"0")).join("");
}

export function hashText(text){return hash(new TextEncoder().encode(text));}

export async function wasmEvidence(editorWindow){
 const entry=editorWindow.performance.getEntriesByType("resource").find(({name})=>
  new URL(name).origin===location.origin&&/\/breditor_wasm_bg[^/]*\.wasm$/u.test(new URL(name).pathname));
 expect(entry,"The fixture did not load the installed local Wasm");
 const wasmPath=new URL(entry.name).pathname;
 const response=await fetch(wasmPath);
 expect(response.ok,"Could not verify the loaded Wasm");
 return {wasmPath,wasmSha256:await hash(await response.arrayBuffer())};
}

export async function record(proof){
 expect(pageErrors.length===0,"The installed fixture reported errors");
 const response=await fetch("/native-safari/result",{method:"POST",headers:{"Content-Type":"application/json"},
  body:JSON.stringify({browser:navigator.userAgent,pageErrors,...proof})});
 expect(response.ok,await response.text()||"The local fixture refused the report");
 update("Passed. Evidence saved by the local server.");
}

export function nextClipboardEvent(element,type,read=event=>event.type){
 return new Promise((resolve,reject)=>{
  element.addEventListener(type,event=>{
   if(event.isTrusted)resolve(read(event));
   else reject(Error(`Expected trusted ${type}`));
  },{once:true});
 });
}

export async function historyKeys(editor,commands,readState){
 for(const [kind,expected] of commands){
  const event=await new Promise(resolve=>{
   function receive(event){
    if(!event.isTrusted||!event.metaKey||event.key.toLowerCase()!=="z")return;
    editor.surface.removeEventListener("keydown",receive,true);
    resolve(event);
   }
   editor.surface.addEventListener("keydown",receive,true);
   update(kind==="undo"?"Press Command-Z.":"Press Command-Shift-Z.");
  });
  expect(event.shiftKey===(kind==="redo"),`Expected ${kind}`);
  await waitFor(()=>JSON.stringify(readState())===JSON.stringify(expected),`Unexpected document or history after ${kind}`);
 }
}

if(mode==="clipboard")void import("./clipboard.mjs").then(({clipboard})=>clipboard()).catch(fail);
else void import("./autosave.mjs").then(({autosave})=>autosave(mode)).catch(fail);
