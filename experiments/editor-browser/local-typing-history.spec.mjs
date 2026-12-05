import {createHash} from "node:crypto";
import {test,expect} from "@playwright/test";
const modes=[{name:"sdk",path:"/?history=typing",language:1},{name:"v2",path:"/structural.html?history=typing",language:2}];
const paragraph=page=>page.locator('#editor [data-rich-text="p"]');
async function ready(page,path){await page.goto(path);await expect(page.locator("#ready")).toHaveText("Ready");}
async function caret(page,name,block="p",offset=1){await page.evaluate(({name,block,offset})=>{const t=window[name];t.editor.execute({kind:"setSelection",selection:t.range(block,offset)});t.editor.focus();},{name,block,offset});}

if(process.env.BREDITOR_TEST_MAX_LOCAL_HISTORY==="1"){
 test("installed local history respects the live and checkpoint entry limits",async({page,browser},info)=>{
  test.setTimeout(240_000);
  const wasm=page.waitForResponse(response=>response.ok()&&new URL(response.url()).pathname.endsWith(".wasm"));
  await ready(page,"/");
  const result=await page.evaluate(async()=>{
   const {sdk}=window,capacity=10_000,entryLimit=1_000,block="history-capacity";
   const text=ordinal=>String(ordinal).padStart(5,"0");
   const draft=JSON.parse(sdk.editor.view().documentJson);
   draft.root.children=[{kind:"element",type:"breditor/paragraph",entityId:null,
    properties:{"breditor/block-id":block},children:[{kind:"text",text:text(0),formats:[]}]}];
   const seed=JSON.stringify(draft);
   const profile=await sdk.createLocalProfile();
   const host=document.createElement("main"),growth=[];
   let source,reopened,mounted;

   function verifyView(owner,ordinal,undoDepth,redoDepth){
    const view=owner.view();
    if(view.historyCapacity!==capacity||view.undoDepth!==undoDepth||view.redoDepth!==redoDepth
     ||JSON.parse(view.documentJson).root.children[0].children[0].text!==text(ordinal)){
     throw Error(`Unexpected state for edit ${ordinal} at history depths ${undoDepth}/${redoDepth}`);
    }
    return view;
   }
   function append(ordinal){
    source.execute({kind:"setSelection",selection:sdk.range(block,0,5)});
    source.execute({kind:"insertPlainText",text:text(ordinal)});
    if([1,entryLimit,entryLimit+1,capacity-1,capacity,capacity+1].includes(ordinal)){
     const {undoDepth,redoDepth}=verifyView(source,ordinal,Math.min(ordinal,capacity),0);
     growth.push({edits:ordinal,undoDepth,redoDepth});
    }
   }
   function replay(owner,oldest,newest){
    for(let ordinal=newest-1;ordinal>=oldest;ordinal--){
     owner.execute({kind:"undo"});
     verifyView(owner,ordinal,ordinal-oldest,newest-ordinal);
    }
    for(let ordinal=oldest+1;ordinal<=newest;ordinal++){
     owner.execute({kind:"redo"});
     verifyView(owner,ordinal,ordinal-oldest,newest-ordinal);
    }
    return {oldestRetainedEdit:oldest,groupsUndone:newest-oldest,groupsRedone:newest-oldest};
   }
   function refusedCheckpoint(){
    const before=JSON.stringify(source.view());
    let code;
    try{source.checkpointJson();}
    catch(error){code=error.code;}
    if(code!=="breditor_rich.checkpoint_read"||JSON.stringify(source.view())!==before){
     throw Error(`Expected an exact, typed checkpoint refusal, received ${code}`);
    }
    return code;
   }

   try{
    let refusedCapacity;
    try{profile.createEditor(seed,String(capacity+1)).dispose();}
    catch(error){refusedCapacity=error.code;}
    if(refusedCapacity!=="breditor_rich.capacity_rejected")throw Error("Expected the excessive live capacity to be refused");
    source=profile.createEditor(seed,String(capacity));
    verifyView(source,0,0,0);
    for(let ordinal=1;ordinal<=entryLimit;ordinal++)append(ordinal);

    // The checkpoint can keep 1,000 entries divided between both stacks.
    source.execute({kind:"undo"});
    const saved=verifyView(source,entryLimit-1,entryLimit-1,1),checkpoint=source.checkpointJson();
    document.body.append(host);
    mounted=await sdk.openLocalEditor({host,initial:{kind:"checkpoint",checkpointJson:checkpoint}});
    if(mounted.checkpointJson()!==checkpoint||mounted.view().documentJson!==saved.documentJson
     ||JSON.stringify(mounted.view().selection)!==JSON.stringify(saved.selection)){
     throw Error("Mounted reopen must preserve the exact checkpoint, document and selection");
    }
    verifyView(mounted,entryLimit-1,entryLimit-1,1);
    const paragraph=mounted.surface.querySelector('[data-rich-text="history-capacity"]');
    if(paragraph?.textContent!==text(entryLimit-1))throw Error("Mounted editor must render the reopened text");
    mounted.execute({kind:"redo"},false);
    verifyView(mounted,entryLimit,entryLimit,0);
    mounted.execute({kind:"undo"},false);
    verifyView(mounted,entryLimit-1,entryLimit-1,1);
    mounted.dispose();mounted=undefined;

    reopened=profile.restoreEditor(checkpoint);
    if(reopened.checkpointJson()!==checkpoint)throw Error("Restored profile owner must retain exact bytes");
    reopened.execute({kind:"redo"});
    verifyView(reopened,entryLimit,entryLimit,0);
    const checkpointReplay=replay(reopened,0,entryLimit);
    if(source.checkpointJson()!==checkpoint)throw Error("Replaying a reopened owner changed the source history");
    reopened.dispose();reopened=undefined;

    source.execute({kind:"redo"});
    append(entryLimit+1);
    source.execute({kind:"undo"});
    verifyView(source,entryLimit,entryLimit,1);
    const checkpointRefusal=refusedCheckpoint();
    source.execute({kind:"redo"});
    for(let ordinal=entryLimit+2;ordinal<=capacity+1;ordinal++)append(ordinal);
    const liveMaximumExportRefusal=refusedCheckpoint();
    // One older edit was evicted, while all 10,000 live groups remain usable.
    const liveReplay=replay(source,1,capacity+1);
    const checkpointBytes=new TextEncoder().encode(checkpoint);
    const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",checkpointBytes));
    const checkpointSha256=Array.from(digest,byte=>byte.toString(16).padStart(2,"0")).join("");
    return {capacity,refusedCapacity:capacity+1,capacityRefusal:refusedCapacity,growth,
     checkpointEntryLimit:entryLimit,checkpointBytes:checkpointBytes.length,checkpointSha256,
     checkpointVersion:JSON.parse(checkpoint).formatVersion,saved:{undoDepth:saved.undoDepth,redoDepth:saved.redoDepth},
     exactMountedReopen:true,independentSourceHistory:true,checkpointReplay,liveReplay,
     firstRefusedCheckpoint:{undoDepth:entryLimit,redoDepth:1,code:checkpointRefusal},
     liveMaximumExportRefusal,errors:sdk.errors};
   }finally{
    mounted?.dispose();reopened?.dispose();source?.dispose();profile.dispose();host.remove();
   }
  });
  expect(result.errors).toEqual([]);
  const wasmSha256=createHash("sha256").update(await (await wasm).body()).digest("hex");
  await info.attach("installed-local-max-history",{
   body:JSON.stringify({project:info.project.name,browser:browser.version(),wasmSha256,...result}),
   contentType:"application/json",
  });
 });
}

test("compact typing restore and autosave keep exact history through cancelled openings and concurrent edits",async({page})=>{
 await ready(page,"/");
 const exact={verifiedBranches:10,exact:true,undone:true,redone:true,orderedAutosave:true};
 expect(await page.evaluate(()=>window.sdk.verifyCompactTypingRestore())).toEqual([
  {documentScope:false,...exact},{documentScope:true,...exact},
 ]);
});

test("long plain tokens update their kerning through trusted typing and exact history",async({page})=>{
 await ready(page,"/");
 const threshold=64*1024,original="a".repeat(threshold-1),longToken="ax"+original.slice(1);
 await page.evaluate(async bytes=>{
  const {sdk}=window;
  const model=JSON.parse(sdk.editor.view().documentJson);
  const paragraph=(id,text,formats=[])=>({kind:"element",type:"breditor/paragraph",entityId:null,
   properties:{"breditor/block-id":id},children:[{kind:"text",text,formats}]});
  model.root.children=[paragraph("long", "a".repeat(bytes-1)),
   paragraph("spaced","a ".repeat(bytes/2)),paragraph("unicode","é".repeat(bytes)),
   paragraph("formatted","a".repeat(bytes),[{type:"breditor/strong",properties:{}}])];
  sdk.dispose();
  const host=document.querySelector("#editor");
  const editor=await sdk.openLocalEditor({host,history:"explicit",initial:{kind:"document",documentJson:JSON.stringify(model)}});
  window.longTokenEditor=editor;
  editor.execute({kind:"setSelection",selection:sdk.range("long",1)});
  editor.focus();
 },threshold);
 const target=page.locator('[data-rich-text="long"]');
 const styled=page.locator("#editor p[data-rich-long-token]");
 const state=()=>page.evaluate(()=>{
  const {documentJson,undoDepth,redoDepth}=window.longTokenEditor.view();
  return {text:JSON.parse(documentJson).root.children[0].children[0].text,undoDepth,redoDepth};
 });
 const command=kind=>page.evaluate(kind=>window.longTokenEditor.execute({kind}),kind);
 await expect(styled).toHaveCount(0);
 await page.keyboard.press("x");
 await expect(styled).toHaveCount(1);
 await expect(target).toHaveCSS("font-kerning","none");
 expect(await state()).toEqual({text:longToken,undoDepth:1,redoDepth:0});
 await page.keyboard.press("Space");
 await expect(styled).toHaveCount(0);
 expect(await target.textContent()).toBe("ax "+original.slice(1));
 await command("undo");
 await expect(styled).toHaveCount(1);
 expect(await target.textContent()).toBe(longToken);
 await command("undo");
 await expect(styled).toHaveCount(0);
 expect(await state()).toEqual({text:original,undoDepth:0,redoDepth:2});
 await command("redo");
 await expect(styled).toHaveCount(1);
 expect(await target.textContent()).toBe(longToken);
});

test("local native views stay detached and follow publication in both selection families",async({page})=>{
 await ready(page,"/");
 const results=await page.evaluate(async()=>{
  const {sdk}=window,profile=await sdk.createLocalProfile(),documentJson=sdk.editor.view().documentJson;
  try{
   return [false,true].map(documentScope=>{
    const owner=documentScope?profile.createDocumentEditor(documentJson):profile.createEditor(documentJson);
    const errorCode=operation=>{try{operation();}catch(error){return error.code;}return null;};
    let published;
    try{
     owner.execute({kind:"setSelection",selection:sdk.range("p",1)});
     const initial=owner.view(),snapshot=JSON.stringify(initial);
     initial.documentJson="discarded first read";
     initial.selection.anchor.offset="888";
     initial.tables.push({id:"discarded first table"});
     const cached=owner.view(),other=owner.view();
     const fresh=cached!==other&&cached.selection!==other.selection&&cached.selection.anchor!==other.selection.anchor&&cached.tables!==other.tables;
     other.documentJson="discarded";
     other.selection.anchor.offset="999";
     other.tables.push({id:"discarded cached table"});
     const detached=JSON.stringify(cached)===snapshot&&JSON.stringify(owner.view())===snapshot;
     owner.enableTypingHistory();
     const grouping=owner.view().historyGrouping;
     const stale=errorCode(()=>owner.closeTypingGroup(initial.revision));
     owner.execute({kind:"insertTypingText",data:{text:"X",clockMs:"1"}});
     const edited=owner.view();
     owner.closeTypingGroup(edited.revision);
     const closedGroup=owner.view().revision!==edited.revision;
     owner.setReadOnly(true);
     const readOnly=owner.view().readOnly;
     const protectedBefore=JSON.stringify(owner.view());
     const protectedEdit=errorCode(()=>owner.execute({kind:"insertTypingText",data:{text:"No",clockMs:"2"}}));
     const protectedExact=JSON.stringify(owner.view())===protectedBefore;
     owner.setReadOnly(false);
     owner.execute({kind:"undo"});
     const restored=owner.view().documentJson===documentJson;
     if(documentScope)owner.selectDocument();
     published={format:initial.format,fresh,detached,grouping,stale,closedGroup,readOnly,protectedEdit,protectedExact,restored,
      edited:edited.documentJson!==documentJson,selection:owner.view().selection?.kind};
    }finally{owner.dispose();}
    return {...published,disposed:errorCode(()=>owner.view())};
   });
  }finally{profile.dispose();}
 });
 const exact={fresh:true,detached:true,grouping:"typing-v1",stale:"breditor_rich.stale_observation",closedGroup:true,
  readOnly:true,protectedEdit:"breditor_rich.read_only",protectedExact:true,restored:true,edited:true,disposed:"breditor_rich.disposed"};
 expect(results).toEqual([
  {...exact,format:"breditor/rich-view",selection:"text"},
  {...exact,format:"breditor/rich-document-view",selection:"document"},
 ]);
});

for(const mode of modes){
 test(`local V${mode.language} trusted typing and deletion bursts retain exact grouped future history after reload`,async({page})=>{
  await ready(page,mode.path);await caret(page,mode.name);const original=await page.evaluate(name=>window[name].editor.view().documentJson,mode.name);
  await page.keyboard.type("ABC");await expect(paragraph(page)).toHaveText("aABC🙂b");
  expect(await page.evaluate(name=>{const v=window[name].editor.view();return [v.historyGrouping,v.undoDepth,v.historyStepCount];},mode.name)).toEqual(["typing-v1",1,3]);
  await page.keyboard.press("Backspace");await page.keyboard.press("Backspace");await expect(paragraph(page)).toHaveText("aA🙂b");
  expect(await page.evaluate(name=>{const v=window[name].editor.view();return [v.undoDepth,v.historyStepCount];},mode.name)).toEqual([2,5]);
  await page.keyboard.press("Control+z");await expect(paragraph(page)).toHaveText("aABC🙂b");
  await page.evaluate(name=>window[name].editor.execute({kind:"redo"}),mode.name);await expect(paragraph(page)).toHaveText("aA🙂b");
  const saved=await page.evaluate(name=>{const t=window[name];t.save();return {checkpoint:t.editor.checkpointJson(),document:t.editor.view().documentJson};},mode.name);
  expect(JSON.parse(saved.checkpoint).format).toBe("breditor/rich-typing-session");await page.reload();await expect(page.locator("#ready")).toHaveText("Ready");
  expect(await page.evaluate(name=>({checkpoint:window[name].editor.checkpointJson(),document:window[name].editor.view().documentJson}),mode.name)).toEqual(saved);
  const result=await page.evaluate(name=>{const e=window[name].editor;e.execute({kind:"undo"});e.execute({kind:"undo"});const before=e.view().documentJson;e.execute({kind:"redo"});e.execute({kind:"redo"});return {before,after:e.view().documentJson,errors:window[name].errors};},mode.name);
  expect(result).toEqual({before:original,after:saved.document,errors:[]});
 });

 test(`local V${mode.language} navigation same-caret pointer blur and formatting create native boundaries`,async({page})=>{
  await ready(page,mode.path);await caret(page,mode.name);await page.keyboard.type("AB");await page.keyboard.press("ArrowLeft");await page.keyboard.press("ArrowRight");await page.keyboard.type("C");
  await expect(paragraph(page)).toHaveText("aABC🙂b");expect(await page.evaluate(name=>window[name].editor.view().undoDepth,mode.name)).toBe(2);
  const fence=await page.evaluate(name=>{const e=window[name].editor,old=e.view().revision;e.surface.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true}));let stale=false;try{e.execute({kind:"insertPlainText",text:"Old"},false,old);}catch{stale=true;}return stale;},mode.name);expect(fence).toBe(true);
  await page.keyboard.type("D");expect(await page.evaluate(name=>window[name].editor.view().undoDepth,mode.name)).toBe(3);
  await page.locator("#save").click();await page.evaluate(name=>window[name].editor.focus(),mode.name);await page.keyboard.type("E");expect(await page.evaluate(name=>window[name].editor.view().undoDepth,mode.name)).toBe(4);
  await page.keyboard.press("Control+b");await page.keyboard.type("F");await expect(paragraph(page)).toHaveText("aABCDEF🙂b");expect(await page.evaluate(name=>window[name].editor.view().undoDepth,mode.name)).toBe(5);
  await page.keyboard.press("Control+z");await expect(paragraph(page)).toHaveText("aABCDE🙂b");expect(await page.evaluate(name=>window[name].errors,mode.name)).toEqual([]);
 });

 test(`local V${mode.language} paste replacement and composition remain isolated from surrounding typing`,async({page})=>{
  await ready(page,mode.path);await caret(page,mode.name);const original=await page.evaluate(name=>window[name].editor.view().documentJson,mode.name);await page.keyboard.type("AB");
  await page.evaluate(name=>{const e=window[name].editor,event=new ClipboardEvent("paste",{clipboardData:new DataTransfer(),bubbles:true,cancelable:true});event.clipboardData.setData("text/plain","Paste");e.surface.dispatchEvent(event);},mode.name);await page.keyboard.type("C");
  await page.evaluate(name=>{const e=window[name].editor;e.surface.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true}));e.surface.querySelector('[data-rich-text="p"]').textContent="aABPasteCに🙂b";e.surface.dispatchEvent(new CompositionEvent("compositionend",{bubbles:true}));},mode.name);
  await expect.poll(()=>page.evaluate(name=>window[name].editor.view().undoDepth,mode.name)).toBe(4);await page.keyboard.type("D");await expect(paragraph(page)).toHaveText("aABPasteCにD🙂b");
  expect(await page.evaluate(name=>window[name].editor.view().undoDepth,mode.name)).toBe(5);
  expect(await page.evaluate(name=>{const e=window[name].editor;for(let i=0;i<5;i++)e.execute({kind:"undo"});return e.view().documentJson;},mode.name)).toBe(original);
  await page.evaluate(name=>window[name].editor.surface.dispatchEvent(new InputEvent("beforeinput",{inputType:"insertReplacementText",data:"R",bubbles:true,cancelable:true})),mode.name);await page.keyboard.type("S");
  expect(await page.evaluate(name=>window[name].editor.view().undoDepth,mode.name)).toBe(2);await page.evaluate(name=>{window[name].editor.execute({kind:"undo"});window[name].editor.execute({kind:"undo"});},mode.name);
  expect(await page.evaluate(name=>({document:window[name].editor.view().documentJson,errors:window[name].errors}),mode.name)).toEqual({document:original,errors:[]});
 });

 test(`local V${mode.language} exact clock hints explicit recovery and readonly retain native authority`,async({page})=>{
  await ready(page,mode.path);
  const result=await page.evaluate(async({name,language})=>{
   const t=window[name],profile=language===1?await t.createLocalProfile():await t.createStructuralLocalProfileV2(),headless=profile.createEditor(t.editor.view().documentJson);
   try{
    const original=headless.checkpointJson();let originalRejectsTyping=false;try{profile.restoreTypingEditor(original);}catch{originalRejectsTyping=true;}
    headless.enableTypingHistory();headless.execute({kind:"setSelection",selection:t.range("p",1)});
    for(const [text,clockMs]of [["A","9007199254740993"],["B","9007199254741743"],["C","9007199254742494"]])headless.execute({kind:"insertTypingText",data:{text,clockMs}});
    const depth=headless.view().undoDepth,checkpoint=headless.checkpointJson();let groupedRejected=false;try{profile.restoreEditor(checkpoint);}catch{groupedRejected=true;}
    const host=document.createElement("main"),button=document.createElement("button");host.append(button);document.body.append(host);let conflict=false;try{await t.openLocalEditor({host,history:"explicit",initial:{kind:"typingCheckpoint",checkpointJson:checkpoint}});}catch{conflict=host.firstChild===button;}
    const editor=await t.openLocalEditor({host,richLanguage:language,initial:{kind:"typingCheckpoint",checkpointJson:checkpoint},readOnly:true});let denied=false;try{editor.execute({kind:"insertTypingText",data:{text:"No",clockMs:"1"}});}catch(error){denied=error.code==="breditor_rich.read_only";}
    editor.setReadOnly(false);editor.execute({kind:"insertTypingText",data:{text:"New",clockMs:"1"}});const recovered=editor.view().undoDepth===3&&editor.view().historyGrouping==="typing-v1";editor.dispose();host.remove();
    return {depth,originalRejectsTyping,groupedRejected,conflict,denied,recovered,errors:t.errors};
   }finally{headless.dispose();profile.dispose();}
  },mode);
  expect(result).toEqual({depth:2,originalRejectsTyping:true,groupedRejected:true,conflict:true,denied:true,recovered:true,errors:[]});
 });

 test(`local V${mode.language} real pauses forward deletion and caption input preserve grouped boundaries`,async({page})=>{
  await ready(page,mode.path);await caret(page,mode.name);await page.keyboard.type("AB");
  // This delay exercises the actual native monotonic-gap contract, not a retry.
  await page.waitForTimeout(800);await page.keyboard.type("C");expect(await page.evaluate(name=>window[name].editor.view().undoDepth,mode.name)).toBe(2);
  await caret(page,mode.name,"p",0);await page.keyboard.press("Delete");await page.keyboard.press("Delete");await expect(paragraph(page)).toHaveText("BC🙂b");expect(await page.evaluate(name=>window[name].editor.view().undoDepth,mode.name)).toBe(3);
  await page.keyboard.press("Control+z");await expect(paragraph(page)).toHaveText("aABC🙂b");await caret(page,mode.name,"caption",1);await page.keyboard.type("QR");
  await expect(page.locator('#editor [data-rich-text="caption"]')).toHaveText("xQRy🙂");expect(await page.evaluate(name=>window[name].editor.view().undoDepth,mode.name)).toBe(3);
  await page.keyboard.press("Control+z");await expect(page.locator('#editor [data-rich-text="caption"]')).toHaveText("xy🙂");await page.evaluate(name=>window[name].editor.execute({kind:"redo"}),mode.name);
  if(mode.language===2){
   const before=await page.evaluate(()=>({document:window.v2.editor.view().documentJson,depth:window.v2.editor.view().undoDepth}));await caret(page,mode.name,"code",0);await page.keyboard.type("let");await page.keyboard.press("Enter");await page.keyboard.type("new");
   expect(await page.evaluate(()=>window.v2.editor.view().undoDepth)).toBe(before.depth+3);await page.evaluate(()=>{for(let i=0;i<3;i++)window.v2.editor.execute({kind:"undo"});});expect(await page.evaluate(()=>window.v2.editor.view().documentJson)).toBe(before.document);
  }
  expect(await page.evaluate(name=>window[name].errors,mode.name)).toEqual([]);
 });
}

for(const natural of [false,true])test(`${natural?"natural":"explicit"} V2 image file paste retains history and immediate typing through exact reload`,async({page},testInfo)=>{
 await ready(page,natural?"/structural.html?history=typing":"/structural.html");await caret(page,"v2","task-a-head",0);const original=await page.evaluate(()=>window.v2.editor.view().documentJson);await page.keyboard.type("AB");
 await page.evaluate(async()=>{const t=window.v2,canvas=document.createElement("canvas");canvas.width=1;canvas.height=1;canvas.getContext("2d").fillRect(0,0,1,1);const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png")),event=new ClipboardEvent("paste",{clipboardData:new DataTransfer(),bubbles:true,cancelable:true});event.clipboardData.items.add(new File([blob],"natural.png",{type:"image/png"}));t.editor.surface.dispatchEvent(event);});
 await expect.poll(()=>page.locator('#editor img[alt="natural.png"]').evaluate(img=>img.naturalWidth)).toBe(1);expect(await page.evaluate(()=>window.v2.editor.view().undoDepth)).toBe(natural?2:3);
 const beforeTyping=await page.evaluate(()=>{const e=window.v2.editor,s=getSelection(),block=node=>(node?.nodeType===Node.ELEMENT_NODE?node:node?.parentElement)?.closest?.("[data-rich-text]")?.dataset.richText;return {native:e.view().selection,active:document.activeElement?.tagName,ownsFocus:e.surface.contains(document.activeElement),browser:{anchor:block(s?.anchorNode),focus:block(s?.focusNode),anchorOffset:s?.anchorOffset,focusOffset:s?.focusOffset}};});
 await page.keyboard.type("C");
 if(await page.locator('#editor [data-rich-text="task-a-head"]').textContent()!=="ABCWrite 🙂 draft")await testInfo.attach("image-insertion-caret",{body:JSON.stringify({beforeTyping,after:await page.evaluate(()=>({view:window.v2.editor.view(),errors:window.v2.errors}))}),contentType:"application/json"});
 await expect(page.locator('#editor [data-rich-text="task-a-head"]')).toHaveText("ABCWrite 🙂 draft");expect(await page.evaluate(()=>window.v2.editor.view().undoDepth)).toBe(natural?3:4);
 const saved=await page.evaluate(()=>{window.v2.save();return window.v2.editor.checkpointJson();});await page.reload();await expect(page.locator("#ready")).toHaveText("Ready");expect(await page.evaluate(()=>window.v2.editor.checkpointJson())).toBe(saved);await expect.poll(()=>page.locator('#editor img[alt="natural.png"]').evaluate(img=>img.naturalWidth)).toBe(1);
 await page.evaluate(count=>{for(let i=0;i<count;i++)window.v2.editor.execute({kind:"undo"});},natural?3:4);expect(await page.evaluate(()=>({document:window.v2.editor.view().documentJson,errors:window.v2.errors}))).toEqual({document:original,errors:[]});
});

test("asynchronous local image insertion does not steal outside host focus",async({page},testInfo)=>{
 await ready(page,"/?history=typing");await caret(page,"sdk");await page.keyboard.type("AB");
 await page.evaluate(async()=>{const t=window.sdk;document.querySelector("#save").focus();const canvas=document.createElement("canvas");canvas.width=1;canvas.height=1;canvas.getContext("2d").fillRect(0,0,1,1);const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));await t.editor.insertImageFiles(t.assets,[new File([blob],"outside.png",{type:"image/png"})],{parent:{kind:"document"},before:null});});
 await expect(page.locator("#save")).toBeFocused();expect(await page.evaluate(()=>window.sdk.editor.view().undoDepth)).toBe(2);
 const beforeRestore=await page.evaluate(()=>({selection:window.sdk.editor.view().selection,active:document.activeElement?.id}));
 await page.evaluate(()=>window.sdk.editor.focus());await page.keyboard.type("C");
 if(await paragraph(page).textContent()!=="aABC🙂b")await testInfo.attach("outside-focus-selection",{body:JSON.stringify({beforeRestore,after:await page.evaluate(()=>({selection:window.sdk.editor.view().selection,errors:window.sdk.errors}))}),contentType:"application/json"});
 await expect(paragraph(page)).toHaveText("aABC🙂b");expect(await page.evaluate(()=>window.sdk.errors)).toEqual([]);
});

test("local React natural history retains one owner across renders and exact declared recovery",async({page})=>{
 await ready(page,"/react.html?history=typing");await page.evaluate(()=>{const t=window.reactSdk,e=t.ref.current.getEditor();t.original=e;e.execute({kind:"setSelection",selection:t.range("p",1)});e.focus();});await page.keyboard.type("ABC");
 const before=await page.evaluate(()=>{const t=window.reactSdk;t.ref.current.closeTypingGroup();return t.ref.current.checkpointJson();});await page.locator("#rerender").click();await expect(page.locator("#render-count")).toHaveText("1");
 expect(await page.evaluate(()=>({same:window.reactSdk.original===window.reactSdk.ref.current.getEditor(),checkpoint:window.reactSdk.ref.current.checkpointJson(),ready:window.reactSdk.ready}))).toEqual({same:true,checkpoint:before,ready:1});
 await page.evaluate(()=>window.reactSdk.save());await page.reload();await expect(page.locator("#ready")).toHaveText("Ready");expect(await page.evaluate(()=>window.reactSdk.ref.current.checkpointJson())).toBe(before);
 await page.evaluate(()=>window.reactSdk.ref.current.execute({kind:"undo"}));await expect(page.locator('[data-rich-text="p"]')).toHaveText("a🙂b");await page.evaluate(()=>window.reactSdk.ref.current.execute({kind:"redo"}));await expect(page.locator('[data-rich-text="p"]')).toHaveText("aABC🙂b");expect(await page.evaluate(()=>window.reactSdk.errors)).toEqual([]);
});
