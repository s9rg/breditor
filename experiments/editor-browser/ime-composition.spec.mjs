// Synthetic IME composition sequences against the installed local and shared editors, in Chromium,
// Firefox and WebKit. Sequences are modelled on browser event orderings: compositionstart, then per
// candidate compositionupdate + beforeinput/input (insertCompositionText) with the DOM text changed in
// between, then the commit in one of three orderings (`order`): Chromium's (input, then
// compositionend), Firefox's (compositionend before the final non-composing input) and WebKit's
// (deleteCompositionText then insertFromComposition before compositionend). Synthetic events are
// not a physical input method; those stay untested.
import {expect,test} from "@playwright/test";

// Drive one composition inside a text block. `before`/`after` are the block text around the
// composition; `selected` is text the first candidate replaces (a composition over a selection).
// `cancel` ends with the original text and empty data (Escape); `tail` adds a stray
// insertFromComposition beforeinput/input pair after compositionend, as a regression guard.
async function compose(page,{surface,block,before,selected="",after="",steps,commit,cancel=false,tail=false,order="chromium",during}){
 return page.evaluate(async({surface,block,before,selected,after,steps,commit,cancel,tail})=>{
  const root=eval(surface),target=root.querySelector(`[data-rich-text="${block}"]`);
  if(target.textContent!==before+selected+after)throw Error(`Unexpected block text ${JSON.stringify(target.textContent)}`);
  const fire=(type,init)=>root.dispatchEvent(type.startsWith("composition")?new CompositionEvent(type,{bubbles:true,...init}):
   new InputEvent(type,{bubbles:true,composed:true,isComposing:type!=="input"||!init.final,...init}));
  const show=text=>{target.textContent=before+text+after;};
  fire("compositionstart",{data:selected});
  for(const step of steps){
   fire("compositionupdate",{data:step});
   fire("beforeinput",{inputType:"insertCompositionText",data:step,cancelable:false});
   show(step);
   fire("input",{inputType:"insertCompositionText",data:step});
  }
  return {started:true};
 },{surface,block,before,selected,after,steps,commit,cancel,tail}).then(async()=>{
  if(during)await during();
  return page.evaluate(({surface,block,before,selected,after,commit,cancel,tail,order})=>{
   const root=eval(surface),target=root.querySelector(`[data-rich-text="${block}"]`);
   const fire=(type,init)=>root.dispatchEvent(type.startsWith("composition")?new CompositionEvent(type,{bubbles:true,...init}):
    new InputEvent(type,{bubbles:true,composed:true,...init}));
   if(order==="webkit-empty-terminal"){
    if(cancel)root.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",isComposing:true,bubbles:true}));
    fire("compositionupdate",{data:" "});
    fire("beforeinput",{inputType:"insertCompositionText",data:" ",isComposing:true});
    target.textContent=before+" "+after;
    fire("input",{inputType:"insertCompositionText",data:" ",isComposing:true});
    fire("beforeinput",{inputType:"deleteCompositionText",isComposing:true});
    target.textContent=before+commit+after;
    fire("input",{inputType:"deleteCompositionText",isComposing:true});
    fire("compositionend",{data:""});
   }else if(cancel){
    target.textContent=before+selected+after;
    fire("compositionupdate",{data:""});
    fire("compositionend",{data:""});
   }else if(order==="firefox"){
    fire("compositionupdate",{data:commit});
    fire("beforeinput",{inputType:"insertCompositionText",data:commit,cancelable:false,isComposing:true});
    target.textContent=before+commit+after;
    fire("compositionend",{data:commit});
    fire("input",{inputType:"insertCompositionText",data:commit,isComposing:false});
   }else if(order==="webkit"){
    fire("beforeinput",{inputType:"deleteCompositionText",cancelable:false,isComposing:true});
    target.textContent=before+after;
    fire("input",{inputType:"deleteCompositionText",isComposing:true});
    fire("beforeinput",{inputType:"insertFromComposition",data:commit,cancelable:false,isComposing:true});
    target.textContent=before+commit+after;
    fire("input",{inputType:"insertFromComposition",data:commit,isComposing:true});
    fire("compositionend",{data:commit});
   }else{
    fire("compositionupdate",{data:commit});
    fire("beforeinput",{inputType:"insertCompositionText",data:commit,cancelable:false,isComposing:true});
    target.textContent=before+commit+after;
    fire("input",{inputType:"insertCompositionText",data:commit,isComposing:true});
    fire("compositionend",{data:commit});
    if(tail){
     fire("beforeinput",{inputType:"insertFromComposition",data:commit,cancelable:true});
     fire("input",{inputType:"insertFromComposition",data:commit});
    }
   }
  },{surface,block,before,selected,after,commit,cancel,tail,order});
 });
}

const blockText=(json,id)=>{
 const find=node=>{
  if(node?.properties?.["breditor/block-id"]===id)return node;
  for(const child of node?.children??[]){const found=find(child);if(found)return found;}
 };
 return (find(JSON.parse(json).root)?.children??[]).map(run=>run.text??"").join("");
};

test.describe("local editor",()=>{
 test.beforeEach(async({page})=>{
  await page.goto("/");
  await expect(page.locator("#ready")).toHaveText("Ready");
  await page.evaluate(async()=>{
   const {sdk}=window,content=JSON.parse(sdk.editor.view().documentJson);
   sdk.dispose();
   content.root.children.push({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"ime"},
    children:[{kind:"text",text:"Hello world",formats:[]}]});
   const errors=[],editor=await sdk.openLocalEditor({host:document.querySelector("#editor"),history:"explicit",
    initial:{kind:"document",documentJson:JSON.stringify(content)},onError:error=>errors.push(String(error))});
   window.ime={editor,errors};
   editor.focus();
   editor.execute({kind:"setSelection",selection:sdk.range("ime",11)});
  });
 });
 const view=page=>page.evaluate(()=>({json:window.ime.editor.view().documentJson,undo:window.ime.editor.view().undoDepth,errors:window.ime.errors}));
 const surface="window.ime.editor.surface";

 for(const {name,steps,commit} of [
  {name:"Japanese kana to kanji conversion",steps:["に","にほ","にほん"],commit:"日本"},
  {name:"Chinese pinyin candidate selection",steps:["n","ni","nih","niha","nihao"],commit:"你好"},
  {name:"Korean Hangul syllable assembly",steps:["ㅎ","하","한"],commit:"한"},
 ]){
  test(`${name} commits once as one Undo step`,async({page})=>{
   const start=await view(page);
   await compose(page,{surface,block:"ime",before:"Hello world",steps,commit});
   await expect.poll(async()=>blockText((await view(page)).json,"ime")).toBe("Hello world"+commit);
   const done=await view(page);
   expect(done.undo).toBe(start.undo+1);
   expect(done.errors).toEqual([]);
   await page.evaluate(()=>window.ime.editor.execute({kind:"undo"}));
   expect((await view(page)).json).toBe(start.json);
  });
 }

 for(const order of ["firefox","webkit"]){
  test(`a ${order}-ordered commit (Japanese) commits once as one Undo step`,async({page})=>{
   const start=await view(page);
   await compose(page,{surface,block:"ime",before:"Hello world",steps:["に","にほ","にほん"],commit:"日本",order});
   await expect.poll(async()=>blockText((await view(page)).json,"ime")).toBe("Hello world日本");
   const done=await view(page);
   expect(done.undo).toBe(start.undo+1);
   expect(done.errors).toEqual([]);
   await page.evaluate(()=>window.ime.editor.execute({kind:"undo"}));
   expect((await view(page)).json).toBe(start.json);
  });
 }

 test("a cancelled composition leaves the document and history unchanged",async({page})=>{
  const start=await view(page);
  await compose(page,{surface,block:"ime",before:"Hello world",steps:["に","にほ"],commit:"",cancel:true});
  await page.waitForTimeout(100);
  const done=await view(page);
  expect(done.json).toBe(start.json);
  expect(done.undo).toBe(start.undo);
  expect(done.errors).toEqual([]);
 });

 // Safari delivers the final Escape keydown after the empty terminal event.
 // The earlier Escape during composition is the evidence of cancellation.
 for(const {name,cancel,commit,expected} of [
  {name:"Escape restores selected text after a WebKit empty terminal",cancel:true,commit:"",expected:"Hello world"},
  {name:"a WebKit empty deletion without Escape still commits",cancel:false,commit:"",expected:"Hello "},
  {name:"a WebKit empty terminal keeps a nonempty DOM replacement after Escape",cancel:true,commit:"か",expected:"Hello か"},
 ]){
  test(name,async({page})=>{
   const selection={kind:"text",anchor:{block:"ime",offset:"11",affinity:"after"},focus:{block:"ime",offset:"6",affinity:"after"}};
   await page.evaluate(selection=>window.ime.editor.execute({kind:"setSelection",selection}),selection);
   const before=await view(page);
   await compose(page,{surface,block:"ime",before:"Hello ",selected:"world",steps:["k","か"],commit,cancel,order:"webkit-empty-terminal"});
   await expect(page.locator('[data-rich-text="ime"]')).toHaveText(expected);
   await expect.poll(async()=>blockText((await view(page)).json,"ime")).toBe(expected);
   const done=await view(page);
   expect(done.errors).toEqual([]);
   if(expected==="Hello world"){
    expect(done.json).toBe(before.json);
    expect(done.undo).toBe(before.undo);
    expect(await page.evaluate(()=>window.ime.editor.view().selection)).toEqual(selection);
   }else{
    expect(done.undo).toBe(before.undo+1);
   }
  });
 }

 test("a composition over a selection replaces it in one step",async({page})=>{
  await page.evaluate(()=>window.ime.editor.execute({kind:"setSelection",selection:{kind:"text",
   anchor:{block:"ime",offset:"6",affinity:"after"},focus:{block:"ime",offset:"11",affinity:"after"}}}));
  const start=await view(page);
  await compose(page,{surface,block:"ime",before:"Hello ",selected:"world",steps:["せ","せか","せかい"],commit:"世界"});
  await expect.poll(async()=>blockText((await view(page)).json,"ime")).toBe("Hello 世界");
  expect((await view(page)).undo).toBe(start.undo+1);
 });

 // Regression guard: a stray insertFromComposition after compositionend must not add text again.
 test("a stray insertFromComposition after compositionend does not insert twice",async({page})=>{
  await compose(page,{surface,block:"ime",before:"Hello world",steps:["に","にほん"],commit:"日本",tail:true});
  await expect.poll(async()=>blockText((await view(page)).json,"ime")).toBe("Hello world日本");
  await page.waitForTimeout(100);
  expect(blockText((await view(page)).json,"ime")).toBe("Hello world日本");
  expect((await view(page)).errors).toEqual([]);
 });

 test("consecutive compositions stay separate Undo steps",async({page})=>{
  const start=await view(page);
  await compose(page,{surface,block:"ime",before:"Hello world",steps:["ㅎ","하","한"],commit:"한"});
  await expect.poll(async()=>blockText((await view(page)).json,"ime")).toBe("Hello world한");
  await compose(page,{surface,block:"ime",before:"Hello world한",steps:["ㄱ","그","글"],commit:"글"});
  await expect.poll(async()=>blockText((await view(page)).json,"ime")).toBe("Hello world한글");
  expect((await view(page)).undo).toBe(start.undo+2);
 });
});

test.describe("shared editor",()=>{
 test.beforeEach(async({page})=>{
  await page.goto("/shared.html");
  await expect(page.locator("#ready")).toHaveText("Ready");
  await page.evaluate(()=>{
   const {da,range}=window.sharedSdk;
   da.select(range("first-head",10));
   da.focus();
  });
 });
 const replicas=page=>page.evaluate(()=>({a:window.sharedSdk.a.documentJson(),b:window.sharedSdk.b.documentJson(),errors:window.sharedSdk.errors}));
 const surface="window.sharedSdk.da.surface";

 test("a committed composition reaches the peer once",async({page})=>{
  await compose(page,{surface,block:"first-head",before:"First idea",steps:["に","にほん"],commit:"日本"});
  await expect.poll(async()=>blockText((await replicas(page)).a,"first-head")).toBe("First idea日本");
  await page.evaluate(()=>window.sharedSdk.sync());
  const done=await replicas(page);
  expect(blockText(done.b,"first-head")).toBe("First idea日本");
  expect(done.errors).toEqual([]);
 });

 test("a peer edit that arrives during a composition survives on both replicas",async({page})=>{
  await compose(page,{surface,block:"first-head",before:"First idea",steps:["に","にほ"],commit:"日本",
   during:()=>page.evaluate(async()=>{
    // The peer's frame arrives mid-composition. The editor holds remote frames until the
    // composition ends, so it is not awaited here; it must apply after compositionend.
    const {a,b}=window.sharedSdk;
    b.dispatch({commands:[{kind:"insert_text",data:{block:"intro",offset:11,text:"!"}}]});
    window.__peerSettled=false;
    window.__peerFrame=a.receiveFrame(b.updateFrame()).then(()=>{window.__peerSettled=true;});
    await new Promise(resolve=>setTimeout(resolve,50));
    window.__heldWhileComposing={settled:window.__peerSettled,intro:a.documentJson()};
   })});
  // While composing, the peer frame was neither settled nor applied to the composing replica.
  const held=await page.evaluate(()=>window.__heldWhileComposing);
  expect(held.settled).toBe(false);
  expect(blockText(held.intro,"intro")).toBe("SDK heading");
  await page.evaluate(()=>window.__peerFrame);
  await expect.poll(async()=>blockText((await replicas(page)).a,"first-head")).toBe("First idea日本");
  await page.evaluate(()=>window.sharedSdk.sync());
  const done=await replicas(page);
  for(const replica of [done.a,done.b]){
   expect(blockText(replica,"first-head")).toBe("First idea日本");
   expect(blockText(replica,"intro")).toBe("SDK heading!");
  }
  expect(done.errors).toEqual([]);
 });

 test("a WebKit Escape cancellation restores selected text without publishing a deletion",async({page})=>{
  await page.evaluate(()=>{
   const {da,range}=window.sharedSdk;
   da.select(range("first-head",10,6));
  });
  const start=await replicas(page);
  await compose(page,{surface,block:"first-head",before:"First ",selected:"idea",steps:["k","か"],
   commit:"",cancel:true,order:"webkit-empty-terminal"});
  await expect(page.locator('[data-rich-text="first-head"]').first()).toHaveText("First idea");
  await page.evaluate(()=>window.sharedSdk.sync());
  expect(await replicas(page)).toEqual(start);
 });

 test("a cancelled composition publishes nothing",async({page})=>{
  const start=await replicas(page);
  await compose(page,{surface,block:"first-head",before:"First idea",steps:["ㅎ","하"],commit:"",cancel:true});
  await page.waitForTimeout(100);
  await page.evaluate(()=>window.sharedSdk.sync());
  const done=await replicas(page);
  expect(done.a).toBe(start.a);
  expect(done.b).toBe(start.b);
  expect(done.errors).toEqual([]);
 });
});
