import {test,expect} from "@playwright/test";
import {reloadInstalledEditor} from "./reload-installed-editor.mjs";
import {retainRichStartupFailures} from "./rich-startup-diagnostics.mjs";

retainRichStartupFailures(test);
const ready=async(page,mode,extra="")=>{await page.goto(`/layout-visual.html?mode=${mode}${extra}`);await expect(page.locator("#ready")).toHaveText("Ready");};
const doc=page=>page.evaluate(()=>window.layoutVisual.a.view().documentJson);
const select=(page,block="rtl")=>page.evaluate(block=>{const t=window.layoutVisual;t.select(block==="grid"?t.grid():t.range(block,0));},block);
const prefix=mode=>mode==="shared"?"shared":"rich";
const panel=(page,mode,id)=>page.locator(`#a [data-${prefix(mode)}-control="${id}"]`);
async function choose(page,mode,id,value){const form=panel(page,mode,id);await form.locator("summary").click();await form.locator("select").selectOption(value);await form.getByRole("button").click();}
async function number(page,mode,id,value){const form=panel(page,mode,id);await form.locator("summary").click();await form.locator("select").selectOption("set");await form.locator("input").fill(String(value));await form.getByRole("button").click();}
const history=(page,redo=false)=>page.evaluate(redo=>window.layoutVisual.history(redo),redo);
const clean=async page=>expect(await page.evaluate(()=>window.layoutVisual.errors)).toEqual([]);
async function reload(page,mode){const checkpoint=await page.evaluate(()=>window.layoutVisual.save());await reloadInstalledEditor(page,mode);expect(await page.evaluate(()=>window.layoutVisual.a.checkpointJson())).toBe(checkpoint);}

function baselineDistance(block){
 return block.evaluate(element=>{
  const lineTops=new Set();
  const walker=document.createTreeWalker(element,NodeFilter.SHOW_TEXT);
  const range=document.createRange();
  for(let node=walker.nextNode();node;node=walker.nextNode()){
   for(let offset=0;offset<node.length;offset++){
    if(!/\S/u.test(node.data[offset]))continue;
    range.setStart(node,offset);
    range.setEnd(node,offset+1);
    const rect=range.getBoundingClientRect();
    if(rect.width>0)lineTops.add(rect.top);
   }
  }
  const tops=[...lineTops].sort((a,b)=>a-b);
  if(tops.length!==2)throw Error(`Expected two text lines, found ${tops.length}`);
  return tops[1]-tops[0];
 });
}

for(const mode of ["local","shared"]){
 test(`${mode} changes the start edge of a mixed-script indent and keeps the text range`,async({page})=>{
  await ready(page,mode);
  const block=page.locator('#a [data-rich-text="rtl"]');
  const margins=()=>block.evaluate(element=>{
   const style=getComputedStyle(element),em=parseFloat(style.fontSize);
   return [parseFloat(style.marginLeft)/em,parseFloat(style.marginRight)/em];
  });
  await page.evaluate(()=>{
   const editor=window.layoutVisual;
   editor.select(editor.range("rtl",1,"rtl",5));
  });
  await page.locator(`#a [data-${prefix(mode)}-action="bold"]`).click();
  await choose(page,mode,"block-direction","rtl");
  await number(page,mode,"block-indent",2);
  await expect(block).toHaveCSS("direction","rtl");
  expect(await margins()).toEqual([0,4]);
  const before=await page.evaluate(()=>{
   const editor=window.layoutVisual;
   return {content:editor.node("rtl").children,selection:editor.a.view().selection};
  });
  expect(before.selection).toMatchObject({kind:"text",anchor:{block:"rtl",offset:"1"},focus:{block:"rtl",offset:"5"}});
  await expect(block.locator("strong")).toHaveCount(1);

  await choose(page,mode,"block-direction","ltr");
  await expect(block).toHaveCSS("direction","ltr");
  expect(await margins()).toEqual([4,0]);
  expect(await page.evaluate(()=>{
   const editor=window.layoutVisual;
   return {content:editor.node("rtl").children,selection:editor.a.view().selection};
  })).toEqual(before);
  await number(page,mode,"block-indent",1);
  expect(await margins()).toEqual([2,0]);
  await reload(page,mode);
  await expect(block).toHaveCSS("direction","ltr");
  expect(await margins()).toEqual([2,0]);
  await expect(block).toHaveText("אבג ABC");
  await clean(page);
 });

 test(`${mode} line-height changes measured spacing and resets to inheritance after exact reopen`,async({page})=>{
  await ready(page,mode);
  const fixTypography=()=>page.addStyleTag({
   content:":is(#a,#b) :is(.breditor-rich-surface,.breditor-shared-surface){font:20px/1.4 Arial,sans-serif}",
  });
  await fixTypography();
  const block=id=>page.locator(`#a [data-rich-text="${id}"]`);
  for(const id of ["rtl","latin"]){
   await page.evaluate(id=>{
    const editor=window.layoutVisual;
    const selection=editor.range(id,0,id,7);
    const text="Alpha\nBravo";
    if(editor.shared){
     editor.core.dispatch({commands:[{kind:"replace_text_range",data:{
      anchor:selection.anchor,focus:selection.focus,runs:[{text,formats:[]}],
     }}]});
    }else editor.a.execute({kind:"replaceTextRange",data:{selection,text}});
   },id);
   await expect(block(id)).toHaveText("Alpha\nBravo");
  }

  const inherited=await baselineDistance(block("rtl"));
  expect(await baselineDistance(block("latin"))).toBeCloseTo(inherited);
  await select(page,"rtl");
  await number(page,mode,"block-line-height",150);
  await select(page,"latin");
  await number(page,mode,"block-line-height",225);
  expect(await baselineDistance(block("rtl"))).toBeCloseTo(30);
  expect(await baselineDistance(block("latin"))).toBeCloseTo(45);

  if(mode==="shared"){
   await page.evaluate(()=>window.layoutVisual.sync());
   const peer=page.locator('#b [data-rich-text="latin"]');
   await expect(peer).toHaveCSS("line-height","45px");
  }

  await reload(page,mode);
  await fixTypography();
  expect(await page.evaluate(()=>["rtl","latin"].map(id=>window.layoutVisual.node(id).properties["breditor/line-height-percent"]))).toEqual([150,225]);
  expect(await baselineDistance(block("latin"))).toBeCloseTo(45);
  await select(page,"latin");
  await choose(page,mode,"block-line-height","inherit");
  expect(await page.evaluate(()=>window.layoutVisual.node("latin").properties["breditor/line-height-percent"])).toBeUndefined();
  expect(await baselineDistance(block("latin"))).toBeCloseTo(inherited);
  expect(await baselineDistance(block("rtl"))).toBeCloseTo(30);
  await clean(page);
 });

 test(`${mode} V3 stock controls preserve independent layout intent, RTL presentation and exact history`,async({page})=>{
  await ready(page,mode);await select(page);const before=await doc(page);
  await choose(page,mode,"block-direction","rtl");await choose(page,mode,"block-alignment","start");await number(page,mode,"block-indent",2);await number(page,mode,"block-line-height",150);
  const block=page.locator('#a [data-rich-text="rtl"]');await expect(block).toHaveAttribute("dir","rtl");expect(await block.evaluate(element=>({alignment:element.style.textAlign,indent:element.style.marginInlineStart,height:element.style.lineHeight,direction:getComputedStyle(element).direction,left:getComputedStyle(element).marginLeft,rightInEm:parseFloat(getComputedStyle(element).marginRight)/parseFloat(getComputedStyle(element).fontSize)}))).toMatchObject({alignment:"start",indent:"4em",height:"1.5",direction:"rtl",left:"0px",rightInEm:4});
  expect(await page.evaluate(()=>window.layoutVisual.node("rtl").properties)).toMatchObject({"breditor/block-align":1,"breditor/block-direction":2,"breditor/block-indent":2,"breditor/line-height-percent":150});
  await choose(page,mode,"block-alignment","left");await expect(block).toHaveCSS("text-align","left");expect(await page.evaluate(()=>window.layoutVisual.core.blockLayoutState().direction)).toEqual({kind:"uniform",value:"rtl"});
  const after=await doc(page);await reload(page,mode);await history(page);await expect(block).toHaveCSS("text-align","start");await history(page,true);expect(await doc(page)).toBe(after);
  await page.locator(`#a [data-${prefix(mode)}-action="reset-block-layout"]`).click();expect(await doc(page)).toBe(before);expect(await block.evaluate(element=>({align:element.style.textAlign,dir:element.hasAttribute("dir"),indent:element.style.marginInlineStart,height:element.style.lineHeight}))).toEqual({align:"",dir:false,indent:"",height:""});await clean(page);
 });
 test(`${mode} V3 mixed controls cover merged base cells, code and image captions without changing other fields`,async({page})=>{
  await ready(page,mode);await page.evaluate(()=>{const t=window.layoutVisual;t.select(t.range("p-0-0",0));t.change({alignment:"left",direction:"rtl"});t.select(t.range("p-0-1",0));t.change({alignment:"right",direction:"rtl"});t.select(t.grid());});
  await expect(panel(page,mode,"block-alignment")).toHaveAttribute("data-state","mixed");await expect(panel(page,mode,"block-direction")).toHaveAttribute("data-state","mixed");
  await choose(page,mode,"block-alignment","center");for(const id of ["p-0-0","p-0-1","p-1-0","p-1-1"])await expect(page.locator(`#a [data-rich-text="${id}"]`)).toHaveCSS("text-align","center");
  expect(await page.evaluate(()=>["p-0-0","p-0-1","p-1-0","p-1-1"].map(id=>window.layoutVisual.node(id).properties["breditor/block-direction"]??null))).toEqual([2,2,null,null]);expect(await page.evaluate(()=>window.layoutVisual.node("p-2-2").properties["breditor/block-align"]??null)).toBe(null);
  await page.evaluate(()=>{const t=window.layoutVisual;t.select({kind:"node",block:"image"});});await number(page,mode,"block-line-height",200);expect(await page.locator('#a figcaption [data-rich-text="caption"]').evaluate(element=>parseFloat(getComputedStyle(element).lineHeight)/parseFloat(getComputedStyle(element).fontSize))).toBe(2);
  await select(page,"code");await choose(page,mode,"block-alignment","end");await expect(page.locator('#a pre[data-rich-text="code"]')).toHaveCSS("text-align","end");await clean(page);
 });
 test(`${mode} mixed paragraph alignment restores exact Undo and Redo after reopen`,async({page})=>{
  await ready(page,mode);
  await page.evaluate(()=>{
   const editor=window.layoutVisual;
   const initial=[["rtl","left"],["latin","right"]];
   if(editor.shared){
    editor.core.dispatch({commands:initial.map(([block,alignment])=>({
     kind:"set_block_layout",data:{block,patch_json:JSON.stringify({alignment})},
    }))});
   }else {
    for(const [block,alignment] of initial){
     editor.select(editor.range(block,0));
     editor.change({alignment});
    }
   }
   editor.select(editor.range("rtl",1,"latin",4));
  });
  await expect(panel(page,mode,"block-alignment")).toHaveAttribute("data-state","mixed");
  const expectAlignment=async alignment=>{
   for(const id of ["rtl","latin"])await expect(page.locator(`#a [data-rich-text="${id}"]`)).toHaveCSS("text-align",alignment);
  };
  const mixed=await doc(page);
  await choose(page,mode,"block-alignment","center");
  await expectAlignment("center");
  const centered=await doc(page);
  await choose(page,mode,"block-alignment","justify");
  await expectAlignment("justify");
  const justified=await doc(page);
  await reload(page,mode);
  await expectAlignment("justify");
  await history(page);
  expect(await doc(page)).toBe(centered);
  await expectAlignment("center");
  await history(page);
  expect(await doc(page)).toBe(mixed);
  await history(page,true);
  await history(page,true);
  expect(await doc(page)).toBe(justified);
  await clean(page);
 });
 test(`${mode} V3 empty toolbar keeps alignment shortcuts while composition, widgets and read-only retain ownership`,async({page})=>{
  await ready(page,mode,"&toolbar=none&history=typing");await select(page,"empty");const before=await doc(page);
  for(const [key,value] of [["L",5],["E",2],["R",6],["J",4]]){await page.keyboard.press(`Control+Shift+${key}`);expect(await page.evaluate(()=>window.layoutVisual.node("empty").properties["breditor/block-align"])).toBe(value);}
  for(let i=0;i<4;i++)await history(page);expect(await doc(page)).toBe(before);
  await page.locator('#a [data-task-check="task"]').focus();await page.keyboard.press("Control+Shift+E");expect(await doc(page)).toBe(before);
  await select(page,"empty");await page.evaluate(()=>window.layoutVisual.a.surface.dispatchEvent(new KeyboardEvent("keydown",{key:"e",ctrlKey:true,shiftKey:true,isComposing:true,bubbles:true,cancelable:true})));expect(await doc(page)).toBe(before);
  await page.evaluate(()=>window.layoutVisual.a.setReadOnly(true));await page.keyboard.press("Control+Shift+E");expect(await doc(page)).toBe(before);await clean(page);
 });
 test(`${mode} V3 Automatic direction follows text and invalid numeric requests never clear native values`,async({page})=>{
  await ready(page,mode);await select(page);await choose(page,mode,"block-direction","auto");await expect(page.locator('#a [data-rich-text="rtl"]')).toHaveCSS("direction","rtl");await select(page,"latin");await choose(page,mode,"block-direction","auto");await expect(page.locator('#a [data-rich-text="latin"]')).toHaveCSS("direction","ltr");
  expect(await page.evaluate(()=>{const t=window.layoutVisual;t.change({indent:2,lineHeightPercent:150});const before=t.a.checkpointJson(),rejected=[];for(const patch of [{indent:NaN},{lineHeightPercent:Infinity},{indent:{toJSON:()=>null}}]){try{t.change(patch);rejected.push(false);}catch{rejected.push(true);}}return {rejected,exact:before===t.a.checkpointJson()};})).toEqual({rejected:[true,true,true],exact:true});await clean(page);
 });
 test(`${mode} V3 invalid numeric draft can reset to Inherit without clearing sibling properties`,async({page})=>{
  await ready(page,mode);await select(page);await number(page,mode,"block-indent",3);await choose(page,mode,"block-direction","rtl");const form=panel(page,mode,"block-indent");await form.locator("summary").click();await form.locator("input").fill("13");await form.locator("select").selectOption("inherit");await expect(form.locator("input")).toBeDisabled();await form.getByRole("button").click();expect(await page.evaluate(()=>window.layoutVisual.core.blockLayoutState())).toMatchObject({indent:{kind:"uniform",value:null},direction:{kind:"uniform",value:"rtl"}});await clean(page);
 });
 for(const natural of [false,true])test(`${mode} V3 ${natural?"natural":"explicit"} rich clipboard rekeys layout with exact undo redo and recovery`,async({page})=>{
  await ready(page,mode,natural?"&history=typing":"");expect(await page.evaluate(()=>{const t=window.layoutVisual;t.select({kind:"node",block:"image"});t.change({alignment:"center",direction:"rtl",indent:1,lineHeightPercent:150});const send=(type,transfer=new DataTransfer())=>{const event=new ClipboardEvent(type,{clipboardData:transfer,bubbles:true,cancelable:true});if(event.clipboardData!==transfer)for(const flavor of transfer.types)event.clipboardData.setData(flavor,transfer.getData(flavor));t.a.surface.dispatchEvent(event);return event.clipboardData;};const transfer=send("copy");t.select(t.range("empty",0));t.before=t.a.view().documentJson;send("paste",transfer);t.after=t.a.view().documentJson;const captions=[...t.a.surface.querySelectorAll("figcaption [data-rich-text]")];return {count:captions.length,style:captions.at(-1).style.cssText,unique:new Set([...t.a.surface.querySelectorAll("[data-rich-block]")].map(n=>n.dataset.richBlock)).size===t.a.surface.querySelectorAll("[data-rich-block]").length};})).toMatchObject({count:2,unique:true,style:expect.stringContaining("text-align: center")});
  const before=await page.evaluate(()=>window.layoutVisual.before),after=await doc(page);await reload(page,mode);await history(page);expect(await doc(page)).toBe(before);await history(page,true);expect(await doc(page)).toBe(after);await clean(page);
 });
}
test("shared V3 visible layout keeps independent offline fields and peer text through selective undo and reload",async({page})=>{
 await ready(page,"shared","&history=typing");await select(page,"grid");await choose(page,"shared","block-alignment","center");await page.evaluate(async()=>{const t=window.layoutVisual;t.b.select(t.grid());t.b.core.changeSelectionLayout({direction:"rtl",lineHeightPercent:200});t.b.core.dispatch({commands:[{kind:"insert_text",data:{block:"p-0-0",offset:1,text:"PEER"}}]});await t.sync();});
 await expect(page.locator('#a [data-rich-text="p-0-0"]')).toHaveText("aPEER🙂b");await expect(page.locator('#a [data-rich-text="p-0-0"]')).toHaveAttribute("dir","rtl");const after=await doc(page);await reload(page,"shared");await history(page);expect(await page.evaluate(()=>window.layoutVisual.core.blockLayoutState())).toMatchObject({alignment:{kind:"uniform",value:null},direction:{kind:"uniform",value:"rtl"},lineHeightPercent:{kind:"uniform",value:200}});await expect(page.locator('#a [data-rich-text="p-0-0"]')).toHaveText("aPEER🙂b");await history(page,true);expect(await doc(page)).toBe(after);await clean(page);
});
test("shared V3 peer publication makes an open layout draft stale before it can author intent",async({page})=>{
 await ready(page,"shared");await select(page);const form=panel(page,"shared","block-indent");await form.locator("summary").click();await form.locator("select").selectOption("set");await form.locator("input").fill("2");await page.evaluate(async()=>{const t=window.layoutVisual;t.b.core.dispatch({commands:[{kind:"insert_text",data:{block:"rtl",offset:0,text:"Peer"}}]});await t.sync();});const before=await doc(page);await form.getByRole("button").click();expect(await doc(page)).toBe(before);expect(await page.evaluate(()=>window.layoutVisual.errors)).toEqual([expect.stringContaining("stale")]);await form.locator("input").press("Escape");await choose(page,"shared","block-indent","inherit");expect(await doc(page)).toBe(before);
});
for(const mode of ["local","shared"])test(`installed ${mode} React V3 owns layout through strict rerender and exact reload history`,async({page})=>{
 const shared=mode==="shared";await page.goto(`/layout-react.html?mode=${mode}`);await expect(page.locator("#ready")).toHaveText("Ready");const before=await page.evaluate(()=>{const t=window.layoutReact,e=t.ref.current.getEditor();t.original=e;if(t.shared)e.select(t.grid());else e.execute({kind:"setSelection",selection:t.grid()});e.focus();return e.view().documentJson;});
 const form=page.locator(`[data-${prefix(mode)}-control="block-direction"]`);await form.locator("summary").click();await form.locator("select").selectOption("rtl");await form.getByRole("button").click();const checkpoint=await page.evaluate(()=>window.layoutReact.save()),after=await page.evaluate(()=>window.layoutReact.ref.current.getEditor().view().documentJson);await page.locator("#rerender").click();await expect(page.locator("#count")).toHaveText("1");expect(await page.evaluate(()=>window.layoutReact.original===window.layoutReact.ref.current.getEditor())).toBe(true);
 if(shared){await page.locator("#reopen").click();await expect.poll(()=>page.evaluate(()=>window.layoutReact.ready)).toBe(2);expect(await page.evaluate(()=>window.layoutReact.ref.current.checkpointJson())).toBe(checkpoint);}
 await reloadInstalledEditor(page,mode);
 expect(await page.evaluate(()=>window.layoutReact.ref.current.checkpointJson())).toBe(checkpoint);await page.evaluate(()=>{const t=window.layoutReact,e=t.ref.current.getEditor();if(t.shared)e.core.undo();else e.execute({kind:"undo"});});expect(await page.evaluate(()=>window.layoutReact.ref.current.getEditor().view().documentJson)).toBe(before);await page.evaluate(()=>{const t=window.layoutReact,e=t.ref.current.getEditor();if(t.shared)e.core.redo();else e.execute({kind:"redo"});});expect(await page.evaluate(()=>window.layoutReact.ref.current.getEditor().view().documentJson)).toBe(after);expect(await page.evaluate(()=>[window.layoutReact.errors,window.layoutReact.closeErrors])).toEqual([[],[]]);
});
