import {expect,test} from "@playwright/test";

test("a live V6 shared editor prints content and page fields without its editing controls",async({page,browserName},testInfo)=>{
 await page.goto("/");
 await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const shared=await import("/shared.js"),rich=await import("/rich.js");
  const profile=shared.compileStandardRichSharedProfileV6(window.sharedTools.wasm,{
   format:"breditor/shared-rich-profile",formatVersion:6,schema:{name:"example/shared-print",version:1},extensions:[],
  });
  const {schema,schemaFingerprint}=JSON.parse(profile.descriptor_json());
  const element=(type,id,children=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id},children});
  const text=value=>({kind:"text",text:value,formats:[]});
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[
   element("paragraph","before",[text("SharedPrintFirstPage")]),element("page-break","break"),
   element("paragraph","after",[text("SharedPrintSecondPage")]),
  ]};
  const core=new shared.SharedRichEditor(profile.create(JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root}),"101"));
  const insertNote=(source,id,kind,content)=>core.insertNote(source,0,1,kind,id,`note-${id}`,[
   element("paragraph",`text-${id}`,[text(content)]),
  ]);
  insertNote("before","direct",1,"DirectPrintFootnoteText");
  insertNote("after","end",2,"NativePrintEndnoteText");
  insertNote("text-end","nested",1,"NestedPrintFootnoteText");
  const inlinePresentation=rich.createStandardRichInlinePresentationV1(profile.inline_catalog_json(),undefined,core.linkPolicyVersion());
  profile.free();
  const host=document.getElementById("a"),controls=document.getElementById("b");
  const editor=shared.mountSharedEditor(host,{core,inlinePresentation,toolbar:shared.createRichSharedToolbarV6(core,inlinePresentation)});
  const point={block:"before",offset:"3",affinity:"after"};
  editor.select({kind:"text",anchor:point,focus:point},true);
  const checkpoint=core.checkpointJson(),native=()=>({text:document.getSelection().focusNode?.textContent,offset:document.getSelection().focusOffset});
  const selection=native();
  const paged=rich.mountRichPagedView(editor.surface,{controlsContainer:controls,runningHeader:"SharedPrintHeader",pageNumbers:true,zoom:125});
  document.getElementById("status").hidden=true;
  document.getElementById("scratch").hidden=true;
  const body=document.createElement("p");body.textContent="HostTextOutsideEditor";document.body.append(body);
  const printNotes=()=>{
   const texts=["DirectPrintFootnoteText","NestedPrintFootnoteText","NativePrintEndnoteText"];
   const paragraphs=[...editor.surface.querySelectorAll("p")];
   return {visible:texts.map(text=>paragraphs.filter(p=>p.textContent===text&&p.getClientRects().length>0).length),
    asideBreaks:[...editor.surface.querySelectorAll("aside[data-breditor-print-footnotes]")].map(node=>getComputedStyle(node).breakAfter),
    replaced:editor.surface.querySelectorAll("[data-breditor-print-footnotes-replaced]").length,
    originalIds:["direct","nested","end"].map(id=>editor.surface.querySelectorAll(`#breditor-note-${id}`).length),
    allIds:[...editor.surface.querySelectorAll("[id]")].map(node=>node.id)};
  };
  const printed=[];
  window.addEventListener("beforeprint",event=>{if(event.isTrusted)printed.push(printNotes());});
  window.printFixture={core,editor,paged,body,checkpoint,native,selection,printNotes,printed};
 });
 const read=()=>page.evaluate(()=>{
  const {core,editor,paged,body,checkpoint,native,selection}=window.printFixture;
  const marker=editor.surface.querySelector("[data-rich-page-break]"),surface=getComputedStyle(editor.surface);
  return {toolbar:getComputedStyle(editor.toolbar).display,status:getComputedStyle(editor.status).display,
   pageControls:getComputedStyle(paged.controls).display,note:getComputedStyle(body).display,
   padding:parseFloat(surface.paddingTop),zoom:Number(surface.zoom),markerHeight:marker.getBoundingClientRect().height,
   caretHidden:["transparent","rgba(0, 0, 0, 0)"].includes(surface.caretColor),
   markerLabel:getComputedStyle(marker,"::after").content,breakAfter:getComputedStyle(marker).breakAfter,
   unchanged:core.checkpointJson()===checkpoint,sameNative:JSON.stringify(native())===JSON.stringify(selection)};
 });
 const readNotes=()=>page.evaluate(()=>window.printFixture.printNotes());
 const events=(...names)=>page.evaluate(names=>names.forEach(name=>window.dispatchEvent(new Event(name))),names);
 const screen=await read();
 const notes=await readNotes();
 expect(notes).toMatchObject({visible:[1,1,1],asideBreaks:[],replaced:0,originalIds:[1,1,1]});
 // The default compact toolbar layout is a block that holds a flex row; print hides it like the flat toolbar.
 expect(screen).toMatchObject({toolbar:"block",status:"block",pageControls:"block",note:"block",zoom:1.25,caretHidden:false,breakAfter:"page",unchanged:true,sameNative:true});
 expect(screen.markerHeight).toBeGreaterThan(10);
 await expect(page.getByRole("group",{name:"Page view"})).toBeVisible();

 await page.emulateMedia({media:"print"});
 expect(await read()).toEqual({toolbar:"none",status:"none",pageControls:"none",note:"block",padding:0,
  zoom:1,markerHeight:0,markerLabel:"none",caretHidden:true,breakAfter:"page",unchanged:true,sameNative:true});
 // Drive the same hooks in browsers whose print-to-PDF interface Playwright does not expose.
 for(let trial=0;trial<2;trial++){
  await events("beforeprint","beforeprint");
  expect(await readNotes()).toEqual({...notes,asideBreaks:["auto"],replaced:1});
  await events("afterprint","afterprint");
  expect(await readNotes()).toEqual(notes);
 }
 if(browserName==="chromium"){
  await page.evaluate(()=>document.fonts.ready);
  const path=testInfo.outputPath("shared-v6-print.pdf");
  const pdf=await page.pdf({path,preferCSSPageSize:true,printBackground:true,tagged:true});
  expect(pdf.subarray(0,5).toString()).toBe("%PDF-");
  expect(await page.evaluate(()=>window.printFixture.printed)).toEqual([{...notes,asideBreaks:["auto"],replaced:1}]);
  expect(await readNotes()).toEqual(notes);
  await testInfo.attach("Chromium shared print output",{path,contentType:"application/pdf"});
 }

 await page.emulateMedia({media:"screen"});
 expect(await read()).toEqual(screen);
 const disposed=await page.evaluate(()=>{
  const {core,editor,paged,checkpoint}=window.printFixture;
  paged.dispose();
  return {zoom:editor.surface.style.zoom,controls:paged.controls.isConnected,same:core.checkpointJson()===checkpoint};
 });
 expect(disposed).toEqual({zoom:"",controls:false,same:true});
});
