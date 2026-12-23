// Guided release-candidate device check around the real local document editor from @breditor/editor
// (rich language 6, document-v1 selection, typing-v1 history, standard toolbar, gap cursor on).
// Served by scripts/rc-device-check.mjs. See docs/RC_DEVICE_CHECKLIST.md.
import {openLocalDocumentEditor,createLocalProfileV6} from "@breditor/editor";
import {mountRichBlockDrag} from "@breditor/experimental-rich-content";
import {
 resultFormat,resultFormatVersion,seedBlocks,profiles,profileSteps,instructionsFor,guessProfile,runCheck,stepById,
} from "./steps.mjs";

const $=selector=>{const found=document.querySelector(selector);if(!found)throw Error(`Missing ${selector}`);return found;};
const storageKey="breditor-rc-device-check-v1";
const eventLimit=600;
const chartUrl=new URL("sample-chart.svg",document.baseURI).href;
// By default the page keeps the standard controls the steps use, in their standard order. The setup screen can
// switch to the full V6 standard toolbar, which uses the compact phone layout (compactToolbar) on narrow screens.
const compactToolbar=new Set(["undo","redo","heading","paragraph","bullet","numbered","bold","italic","underline","link"]);
const pageErrors=[];
addEventListener("error",event=>pageErrors.push(String(event.message??event)));
addEventListener("unhandledrejection",event=>pageErrors.push(String(event.reason?.message??event.reason)));

let build={available:false};
let run=null;// {profile, device, tester, startedAt, index, steps:{[id]:entry}}
let editor=null,drag=null,mountedFor=null,seedJson=null;
let current=null;// {id, startedAt, before, events, helpers, errors, caretInView}

// ---------------------------------------------------------------------------------------------
// Environment and build.

function environment(){
 const vv=globalThis.visualViewport;
 return {
  userAgent:navigator.userAgent,
  userAgentData:navigator.userAgentData?{platform:navigator.userAgentData.platform,mobile:navigator.userAgentData.mobile,
   brands:navigator.userAgentData.brands?.map(({brand,version})=>`${brand} ${version}`)}:null,
  platform:navigator.platform,language:navigator.language,languages:[...(navigator.languages??[])],
  maxTouchPoints:navigator.maxTouchPoints,devicePixelRatio,isSecureContext,
  screen:{width:screen.width,height:screen.height},
  viewport:{innerWidth,innerHeight,visualWidth:vv?.width??null,visualHeight:vv?.height??null,scale:vv?.scale??null},
  coarsePointer:matchMedia("(pointer: coarse)").matches,
 };
}

async function loadBuild(){
 try{
  const response=await fetch("build-info.json",{cache:"no-store"});
  if(response.ok)build={available:true,...await response.json()};
 }catch{/* Served without scripts/rc-device-check.mjs (for example vite preview). */}
 const line=$("#build");
 line.textContent=build.available
  ?`Build ${build.builtCommit?.slice(0,12)??"unknown"}${build.builtDirty?" (uncommitted changes)":""}, bundle ${build.bundleSha256?.slice(0,12)}`
  :"No build information: start this page with npm run rc:device-check.";
 const warnings=[];
 if(!isSecureContext)warnings.push("This page is not a secure context, so the editor cannot start. Open the https:// address (or http://127.0.0.1 on the check computer).");
 if(build.available&&build.builtDirty)warnings.push("This build has uncommitted changes. An RC record needs a clean build of the RC commit.");
 if(build.available&&build.headCommit&&build.builtCommit&&build.headCommit!==build.builtCommit)warnings.push("The build is older than the checked-out commit. Rebuild with npm run rc:device-check -- --build.");
 if(warnings.length){const box=$("#context-warning");box.textContent=warnings.join(" ");box.hidden=false;}
}

// ---------------------------------------------------------------------------------------------
// Editor.

async function seedDocument(){
 if(seedJson)return seedJson;
 const profile=await createLocalProfileV6();
 try{
  const {schema,schemaFingerprint}=profile.descriptor();
  const text=value=>value?[{kind:"text",text:value,formats:[]}]:[];
  const element=(type,id,children,extra={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id,...extra},children});
  const paragraph=(id,value)=>element("paragraph",id,text(value));
  const block=item=>{
   if(item.kind==="paragraph")return paragraph(item.id,item.text);
   if(item.kind==="rule")return element("horizontal-rule",item.id,[]);
   if(item.kind==="image")return element("image",item.id,[paragraph(`${item.id}-caption`,item.caption)],{
    "breditor/image-id":`${item.id}-image`,"breditor/asset-id":`${item.id}-asset`,"breditor/asset-generation":"seed",
    "breditor/decorative":false,"breditor/alt-text":"Sample bar chart"});
   throw Error(`Unknown seed block ${item.kind}`);
  };
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"
   ?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const root=element("document","rc-device-check",seedBlocks.map(block));
  delete root.properties["breditor/block-id"];
  root.properties["breditor/document-id"]="rc-device-check";
  seedJson=JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root:canonical(root)});
  return seedJson;
 }finally{profile.dispose();}
}

function disposeEditor(){
 drag?.dispose();drag=null;
 editor?.dispose();editor=null;mountedFor=null;
}

async function mountEditor(stepId){
 disposeEditor();
 const host=$("#editor");
 setEditorStatus("Starting the editor");
 const documentJson=await seedDocument();
 editor=await openLocalDocumentEditor({
  host,initial:{kind:"document",documentJson},richLanguage:6,selectionEditing:"document-v1",history:"typing-v1",
  label:"Check document",resolveAsset:()=>chartUrl,
  toolbar:(_core,standard)=>run?.toolbar==="full"?standard:standard.filter(control=>compactToolbar.has(control.id)),
  ...(run?.toolbar==="full"?{compactToolbar:true}:{}),
  // The editor cancels most beforeinput events and renders the change itself, so measure after each change.
  onChange:()=>{refreshAutoCheck();scheduleCaretMeasure();},
  onError:error=>{current?.errors.push(String(error?.message??error));setEditorStatus(`Editor error: ${error?.message??error}`);},
 });
 // The block drag handle is opt-in; the local document owner's context host is the mounted DOM editor.
 drag=mountRichBlockDrag(editor.contextUi(),{policy:"sibling-v1"});
 mountedFor=stepId;
 setEditorStatus("Editor ready");
}

function setEditorStatus(text){$("#editor-status").textContent=text;}

function snapshot(){
 if(!editor)return null;
 const view=editor.view();
 return {revision:view.revision,selection:view.selection,undoDepth:view.undoDepth,redoDepth:view.redoDepth,
  document:JSON.parse(view.documentJson),caretInView:current?.caretInView??null,viewport:environment().viewport};
}

// ---------------------------------------------------------------------------------------------
// Input event log for triage: event types, input types, composition state and short data.

const logged=["beforeinput","input","compositionstart","compositionupdate","compositionend","keydown","paste","copy","cut",
 "pointerdown","contextmenu","dragstart","drop"];
function logEvent(event){
 if(!current||current.events.length>=eventLimit)return;
 const entry={t:Math.round(performance.now()-current.clock),type:event.type};
 if("inputType" in event)entry.inputType=event.inputType;
 if(typeof event.data==="string")entry.data=event.data.slice(0,40);
 if("isComposing" in event)entry.isComposing=event.isComposing;
 if(event.type==="keydown"){entry.key=event.key.length>12?event.key.slice(0,12):event.key;entry.keyCode=event.keyCode;}
 if("pointerType" in event)entry.pointerType=event.pointerType;
 if(event.type==="beforeinput")entry.cancelable=event.cancelable;
 entry.trusted=event.isTrusted;
 current.events.push(entry);
 if(event.type==="input")scheduleCaretMeasure();
}
function scheduleCaretMeasure(){requestAnimationFrame(()=>setTimeout(measureCaret,250));}
for(const type of logged)$("#editor").addEventListener(type,logEvent,{capture:true});
globalThis.visualViewport?.addEventListener("resize",()=>{
 if(current&&current.events.length<eventLimit)current.events.push({t:Math.round(performance.now()-current.clock),type:"viewport-resize",height:Math.round(visualViewport.height),offsetTop:Math.round(visualViewport.offsetTop)});
});

/** Whether the caret's line box lies inside the visual viewport (above an on-screen keyboard), after an edit. */
function measureCaret(){
 if(!current)return;
 const selection=getSelection();
 if(!selection?.rangeCount||!$("#editor").contains(selection.focusNode))return;
 const range=selection.getRangeAt(0).cloneRange();range.collapse(false);
 let rect=[...range.getClientRects()].find(item=>item.height>0)??range.getBoundingClientRect();
 if(!rect.height){const element=selection.focusNode.nodeType===1?selection.focusNode:selection.focusNode.parentElement;rect=element?.getBoundingClientRect()??rect;}
 if(!rect.height)return;
 const vv=globalThis.visualViewport,top=vv?vv.offsetTop:0,height=vv?vv.height:innerHeight;
 current.caretInView=rect.top>=top-1&&rect.bottom<=top+height+1;
 current.events.push({t:Math.round(performance.now()-current.clock),type:"caret",inView:current.caretInView,
  caretBottom:Math.round(rect.bottom),visibleBottom:Math.round(top+height)});
 refreshAutoCheck();
}

// ---------------------------------------------------------------------------------------------
// Steps.

const stepsOf=()=>profileSteps(run.profile);
function save(){try{localStorage.setItem(storageKey,JSON.stringify(run));}catch{/* Private mode: keep going without resume. */}}

async function showStep(){
 const list=stepsOf();
 if(run.index>=list.length){showFinish();return;}
 const step=list[run.index];
 $("#setup").hidden=true;$("#finish").hidden=true;$("#step").hidden=false;
 $("#progress").textContent=`Step ${run.index+1} of ${list.length} · ${profiles[run.profile].title} · ${run.device.label}`;
 $("#step-title").textContent=step.title;
 $("#step-instructions").textContent=instructionsFor(step,run.profile);
 $("#step-expected").textContent=step.expected;
 $("#paste-source").hidden=step.id!=="paste";
 $("#note").value=run.steps[step.id]?.note??"";
 const helpers=$("#helpers");helpers.replaceChildren();
 if(step.helper==="select-image")helpers.append(helperButton("Select the image for me",{kind:"node",block:"img"}));
 if(step.helper==="place-gap")helpers.append(helperButton("Place the gap cursor for me",{kind:"gap",parent:{kind:"document"},before:"rule"}));
 const keep=step.continues&&mountedFor===step.continues&&editor;
 if(step.continues&&!keep)setEditorStatus(`Run "${stepById(step.continues).title}" first; this step continues from it.`);
 try{if(!keep)await mountEditor(step.id);else mountedFor=step.id;}
 catch(error){setEditorStatus(`The editor did not start: ${error?.message??error}`);pageErrors.push(String(error?.message??error));}
 current={id:step.id,startedAt:new Date().toISOString(),clock:performance.now(),before:snapshot(),events:[],helpers:[],errors:[],caretInView:null,continued:Boolean(keep)};
 refreshAutoCheck();
 scrollTo({top:0});
}

function helperButton(label,selection){
 const button=document.createElement("button");
 button.type="button";button.textContent=label;
 button.addEventListener("click",()=>{
  if(!editor||!current)return;
  current.helpers.push(selection.kind);
  try{editor.execute({kind:"setSelection",selection},true);editor.focus();}
  catch(error){setEditorStatus(`Could not set the selection: ${error?.message??error}`);}
 });
 return button;
}

function refreshAutoCheck(){
 if(!current||!editor)return;
 const result=runCheck(current.id,snapshot());
 $("#auto-check").textContent=result?`Editor check: ${result.ok?"looks right":"not yet"}. ${result.detail}`:"";
}

function record(outcome){
 const step=stepsOf()[run.index];
 const note=$("#note").value.trim();
 if((outcome==="note"||outcome==="skip")&&!note){$("#note").focus();$("#note").placeholder="Write a note first";return;}
 if(outcome==="fail"&&!note&&!confirm("Record a failure without a note? A short description helps triage."))return;
 const after=outcome==="skip"?undefined:snapshot();
 const check=after?runCheck(step.id,after):null;
 run.steps[step.id]={id:step.id,outcome,note,startedAt:current?.startedAt,finishedAt:new Date().toISOString(),
  continued:current?.continued??false,helpers:current?.helpers??[],errors:current?.errors??[],
  before:current?.before??undefined,after,check,events:current?.events??[]};
 run.index+=1;save();
 void showStep();
}

function result(){
 const list=stepsOf();
 return {format:resultFormat,formatVersion:resultFormatVersion,profile:run.profile,
  device:{label:run.device.label,...run.device.environment,finalViewport:environment().viewport},
  tester:run.tester,toolbar:run.toolbar,build,startedAt:run.startedAt,finishedAt:new Date().toISOString(),pageErrors:[...pageErrors],
  steps:list.map(step=>run.steps[step.id]).filter(Boolean)};
}

function showFinish(){
 disposeEditor();current=null;
 $("#setup").hidden=true;$("#step").hidden=true;$("#finish").hidden=false;
 const body=$("#summary tbody");body.replaceChildren();
 for(const step of stepsOf()){
  const entry=run.steps[step.id],row=document.createElement("tr");
  const cells=[step.title,entry?.outcome??"missing",entry?.check?(entry.check.ok?"ok":"differs"):"–"];
  for(const [index,value] of cells.entries()){const cell=document.createElement("td");cell.textContent=value;if(index===1)cell.className=value;row.append(cell);}
  body.append(row);
 }
 run.finished=result();save();
 $("#result-json").value=JSON.stringify(run.finished,null,1);
}

function fileName(){
 const stamp=run.finished.finishedAt.replace(/[:.]/gu,"-");
 return `rc-device-check-${run.profile}-${stamp}.json`;
}

// ---------------------------------------------------------------------------------------------
// Setup and controls.

function setup(){
 const select=$("#profile");
 for(const [id,{title}] of Object.entries(profiles)){const option=document.createElement("option");option.value=id;option.textContent=title;select.append(option);}
 select.value=guessProfile(navigator.userAgent,navigator.maxTouchPoints);
 const minutes=()=>{$("#profile-minutes").textContent=`${profileSteps(select.value).length} steps, about ${profiles[select.value].minutes} minutes.`;};
 select.addEventListener("change",minutes);minutes();
 let saved=null;
 try{saved=JSON.parse(localStorage.getItem(storageKey)??"null");}catch{saved=null;}
 if(saved?.profile&&saved.steps&&!saved.finished){$("#resume").hidden=false;$("#resume").addEventListener("click",()=>{run=saved;void showStep();});}
 $("#start").addEventListener("click",()=>{
  const label=$("#device-label").value.trim();
  if(!label){$("#device-label").focus();$("#device-label").placeholder="Required: model, OS version and browser";return;}
  run={profile:select.value,device:{label,environment:environment()},tester:$("#tester").value.trim(),
   toolbar:$("#full-toolbar").checked?"full":"compact",startedAt:new Date().toISOString(),index:0,steps:{}};
  save();void showStep();
 });
 for(const button of document.querySelectorAll("[data-outcome]"))button.addEventListener("click",()=>record(button.dataset.outcome));
 $("#restart-step").addEventListener("click",()=>{mountedFor=null;void showStep();});
 $("#previous-step").addEventListener("click",()=>{if(run.index>0){run.index-=1;save();void showStep();}});
 $("#send").addEventListener("click",async()=>{
  const status=$("#send-status");status.textContent="Sending";
  try{
   const response=await fetch("result",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(run.finished)});
   status.textContent=response.ok?`Saved on the check computer as ${(await response.json()).file}`:`Refused: ${await response.text()}`;
  }catch(error){status.textContent=`Could not reach the check computer: ${error.message}. Download or copy the JSON instead.`;}
 });
 $("#download").addEventListener("click",()=>{
  const link=document.createElement("a");
  link.href=URL.createObjectURL(new Blob([JSON.stringify(run.finished,null,1)],{type:"application/json"}));
  link.download=fileName();document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(link.href),60000);
 });
 $("#copy").addEventListener("click",async()=>{
  const status=$("#copy-status"),area=$("#result-json");
  try{await navigator.clipboard.writeText(area.value);status.textContent="Copied";}
  catch{area.focus();area.select();status.textContent=document.execCommand("copy")?"Copied":"Select the text below and copy it";}
 });
 $("#start-over").addEventListener("click",()=>{if(confirm("Discard this result and start over?")){localStorage.removeItem(storageKey);location.reload();}});
 $("#setup").hidden=false;
}

// Exposed for the Playwright emulation smoke test (tests/rc-device-check/) only.
globalThis.rcDeviceCheck={get editor(){return editor;},get run(){return run;},snapshot,result:()=>run?.finished??null};
await loadBuild();
setup();
