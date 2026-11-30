import {test,expect} from "@playwright/test";
import {fileURLToPath} from "node:url";
import {rolldown} from "rolldown";
// Explicit candidate rich V4 (bootstrap V9) over the actual Rust/Wasm owner: text-run language.
let interchange="";
test.beforeAll(async()=>{
 const bundle=await rolldown({input:fileURLToPath(new URL("../../packages/breditor-interchange/src/index.ts",import.meta.url)),platform:"browser",logLevel:"silent"});
 interchange=(await bundle.generate({format:"esm"})).output[0].code;await bundle.close();
});
test.beforeEach(async({page})=>{
 await page.route("**/interchange.js",route=>route.fulfill({status:200,contentType:"text/javascript; charset=utf-8",body:interchange}));
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const api=await import("/rich.js"),{createRichInterchange}=await import("/interchange.js");
  const bootstrap=(formatVersion,version)=>JSON.stringify({format:"breditor/profile-bootstrap",formatVersion,schema:{name:"example/text-language",version},extensions:[]});
  const paragraph=(id,text)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:[{kind:"text",text,formats:[]}]});
  const root=()=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[paragraph("p","Hello world"),paragraph("q","Second")]});
  const open=profile=>{const binding=profile.descriptor();return profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:root()}));};
  const profile=api.compileStandardRichProfileV4(window.rich.wasm,bootstrap(9,4)),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson());
  const core=open(profile),host=document.createElement("main"),errors=[];document.body.append(host);
  const style=document.createElement("style");style.textContent="[data-breditor-rich] :lang(fr){color:rgb(1, 2, 3)}[data-breditor-rich] :lang(de){color:rgb(4, 5, 6)}";document.head.append(style);
  const editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV4(core,presentation),onError:error=>errors.push(String(error))});
  const select=(block,start,end=start)=>({kind:"setSelection",selection:{kind:"text",anchor:{block,offset:String(start),affinity:"after"},focus:{block,offset:String(end),affinity:"after"}}});
  const runs=(block="p")=>JSON.parse(core.documentJson()).root.children.find(n=>n.properties["breditor/block-id"]===block).children;
  const clipboardEvent=(type,source=new DataTransfer())=>{
   const event=new ClipboardEvent(type,{bubbles:true,cancelable:true,clipboardData:source});
   if(event.clipboardData!==source)for(const flavor of source.types)event.clipboardData.setData(flavor,source.getData(flavor));
   editor.surface.dispatchEvent(event);return event;
  };
  window.lang={api,bootstrap,open,profile,core,editor,host,errors,select,runs,clipboardEvent,createRichInterchange};
 });
});
const tagged=(text,tag)=>({kind:"text",text,formats:[{type:"breditor/text-language",properties:{"breditor/language-tag":tag}}]});
const plain=text=>({kind:"text",text,formats:[]});

test("V4 reports text language while V3 stays exact and refuses it",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.lang,v4=t.profile.descriptor(),v3p=t.api.compileStandardLayoutRichProfileV3(window.rich.wasm,t.bootstrap(8,4));
  try{const v3=v3p.descriptor(),old=t.open(v3p);old.execute(t.select("p",0,5));const before=old.checkpointJson();let refused=false;
   try{old.execute({kind:"setTextLanguage",data:{language:"en"}});}catch{refused=true;}
   const out={v4:v4.textLanguageVersion,v3:v3.textLanguageVersion??null,catalog:[t.profile.inlineCatalogJson().includes('"breditor/text-language"'),v3p.inlineCatalogJson().includes('"breditor/text-language"')],refused,unchanged:old.checkpointJson()===before,supports:[old.supportsTextLanguage(),t.core.supportsTextLanguage()]};old.dispose();return out;}finally{v3p.dispose();}});
 expect(result).toEqual({v4:1,v3:null,catalog:[true,false],refused:true,unchanged:true,supports:[false,true]});
});

test("setting a word's language renders lang, matches :lang() and has one exact Undo group",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.lang,before=t.core.documentJson(),depth=t.core.view().undoDepth;
  t.editor.execute(t.select("p",6,11));t.editor.execute({kind:"setTextLanguage",data:{language:"fr-ca"}});
  const span=t.host.querySelector('span[lang]'),p=t.host.querySelector('[data-rich-text="p"]');
  const set={lang:span?.getAttribute("lang"),spanDir:span?.getAttribute("dir"),isolate:span&&getComputedStyle(span).unicodeBidi,property:span?.lang,text:span?.textContent,cls:span?.className,matches:span?.matches(":lang(fr)"),color:span&&getComputedStyle(span).color,plainColor:getComputedStyle(p).color===getComputedStyle(span).color,count:t.host.querySelectorAll("[lang]").length,delta:t.core.view().undoDepth-depth,runs:t.runs(),dir:p.getAttribute("dir")};
  const after=t.core.documentJson();
  t.editor.execute({kind:"undo"});const undo=t.core.documentJson()===before&&t.host.querySelectorAll("[lang]").length===0;
  t.editor.execute({kind:"redo"});const redo=t.core.documentJson()===after&&t.host.querySelector('span[lang="fr-CA"]')?.textContent==="world";
  const restored=t.profile.restoreEditor(t.core.checkpointJson()),restoredSame=restored.documentJson()===after;restored.dispose();
  // A new value replaces the old one; clearing removes it in one more group.
  t.editor.execute(t.select("p",0,11));t.editor.execute({kind:"setTextLanguage",data:{language:"de"}});const replaced=t.runs();
  t.editor.execute({kind:"setTextLanguage",data:{language:null}});const cleared=t.runs();
  return {set,undo,redo,restoredSame,replaced,cleared,errors:t.errors};
 });
 expect(result.set).toEqual({lang:"fr-CA",spanDir:"ltr",isolate:"isolate",property:"fr-CA",text:"world",cls:"breditor-text-language",matches:true,color:"rgb(1, 2, 3)",plainColor:false,count:1,delta:1,runs:[plain("Hello "),tagged("world","fr-CA")],dir:null});
 expect(result).toMatchObject({undo:true,redo:true,restoredSame:true,errors:[]});
 expect(result.replaced).toEqual([tagged("Hello world","de")]);expect(result.cleared).toEqual([plain("Hello world")]);
});

test("the V4 Language toolbar control validates, canonicalizes and clears",async({page})=>{
 await page.evaluate(()=>{const t=window.lang;t.editor.execute(t.select("p",0,5));});
 const control=page.locator('[data-rich-control="text-language"]');
 await control.locator("summary").click();
 await page.locator('[data-rich-field="text-language-value"]').fill("en_US");
 await page.locator('[data-rich-action="text-language"]').click();
 await expect.poll(()=>page.evaluate(()=>window.lang.errors.length)).toBe(1);
 expect(await page.evaluate(()=>window.lang.core.view().undoDepth)).toBe(0);
 // A refused draft keeps the panel open for correction.
 await page.locator('[data-rich-field="text-language-value"]').fill("DE-at");
 await page.locator('[data-rich-action="text-language"]').click();
 await expect(page.locator('span[lang="de-AT"]')).toHaveText("Hello");
 await expect(page.locator('span[lang="de-AT"]')).toHaveCSS("color","rgb(4, 5, 6)");
 await control.locator("summary").click();
 await expect(page.locator('[data-rich-field="text-language-value"]')).toHaveValue("de-AT");
 await page.keyboard.press("Escape");
 await page.locator('[data-rich-action="reset-text-language"]').click();
 await expect(page.locator("[data-breditor-rich] [lang]")).toHaveCount(0);
 const result=await page.evaluate(()=>({runs:window.lang.runs(),undo:window.lang.core.view().undoDepth}));
 expect(result).toEqual({runs:[plain("Hello world")],undo:2});
});

test("native copy and paste inside V4 keep the exact language",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.lang;
  t.editor.execute(t.select("p",6,11));t.editor.execute({kind:"setTextLanguage",data:{language:"sr-latn-rs"}});
  t.editor.execute(t.select("p",4,11));const transfer=t.clipboardEvent("copy").clipboardData;
  t.editor.execute(t.select("q",6));const depth=t.core.view().undoDepth;t.clipboardEvent("paste",transfer);
  return {q:t.runs("q"),delta:t.core.view().undoDepth-depth,dom:[...t.host.querySelectorAll('[data-rich-text="q"] [lang]')].map(e=>[e.getAttribute("lang"),e.textContent]),errors:t.errors};
 });
 expect(result).toEqual({q:[plain("Secondo "),tagged("world","sr-Latn-RS")],delta:1,dom:[["sr-Latn-RS","world"]],errors:[]});
});

test("interchange maps lang for the V4 owner only and native admission requires canonical tags",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.lang,html='<p lang="EN-gb">One <span xml:lang="fr">deux</span> <span lang="x-none">three</span></p>';
  const langs=r=>{if(!r.ok)return r.error;const out=[];(function walk(n){if(n.kind==="text")out.push([n.text,n.formats.find(f=>f.type==="breditor/text-language")?.properties["breditor/language-tag"]??null]);for(const c of n.children??[])walk(c);})(JSON.parse(r.value.structuredJson).document.root);return out;};
  const v4=t.createRichInterchange(t.core).importHtml(html),exported=t.createRichInterchange(t.core).exportHtml(v4.value.structuredJson);
  const markdown=t.createRichInterchange(t.core).exportMarkdown(v4.value.structuredJson);
  const raw=JSON.stringify({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"breditor-clipboard"},children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"x"},children:[tagged("x","fr-ca")]}]});
  let nonCanonical=false;try{t.core.admitClipboardRoot("flow",raw);}catch{nonCanonical=true;}
  const v3p=t.api.compileStandardLayoutRichProfileV3(window.rich.wasm,t.bootstrap(8,4)),old=t.open(v3p);v3p.dispose();
  try{const v3=t.createRichInterchange(old).importHtml(html);
   return {v4:langs(v4),v4losses:v4.losses.map(l=>[l.code,l.count]),html:exported.ok&&exported.value,markdown:markdown.ok&&[markdown.value,markdown.losses.map(l=>l.code)],nonCanonical,v3:langs(v3),v3losses:v3.losses};}finally{old.dispose();}
  function tagged(text,tag){return {kind:"text",text,formats:[{type:"breditor/text-language",properties:{"breditor/language-tag":tag}}]};}
 });
 expect(result.v4).toEqual([["One ","en-GB"],["deux","fr"],[" ","en-GB"],["three",null]]);
 expect(result.v4losses).toEqual([["unsupported-attribute",1]]);
 expect(result.html).toBe('<p style="white-space:pre-wrap"><span lang="en-GB" dir="ltr">One </span><span lang="fr" dir="ltr">deux</span><span lang="en-GB" dir="ltr"> </span>three</p>');
 expect(result.markdown[0]).toContain('<span lang="fr" dir="ltr">deux</span>');expect(result.markdown[1]).toContain("markdown-feature");
 expect(result.nonCanonical).toBe(true);
 expect(result.v3).toEqual([["One deux three",null]]);expect(result.v3losses).toEqual([]);
});

test("language runs in an RTL paragraph render their dir and keep the Rust selection on the native bidi caret",async({page})=>{
 // Right-to-left sample: the host page direction makes paragraph q right to left; runs are tagged ar / en / ar.
 const typed=" مرحبا world سلام";
 await page.evaluate(()=>{const t=window.lang;t.host.dir="rtl";t.editor.execute(t.select("q",6));t.editor.focus();});
 await page.keyboard.type(typed);
 const total=6+typed.length;
 await expect.poll(()=>page.evaluate(()=>window.lang.runs("q").map(r=>r.text).join(""))).toBe(`Second${typed}`);
 const spans=await page.evaluate(()=>{const t=window.lang;
  for(const [start,end,language] of [[7,12,"ar"],[13,18,"en"],[19,23,"ar"]]){t.editor.execute(t.select("q",start,end));t.editor.execute({kind:"setTextLanguage",data:{language}});}
  const q=t.host.querySelector('[data-rich-text="q"]');
  return {spans:[...q.querySelectorAll("[lang]")].map(e=>[e.getAttribute("lang"),e.getAttribute("dir"),e.textContent,getComputedStyle(e).direction,getComputedStyle(e).unicodeBidi]),block:getComputedStyle(q).direction,blockDir:q.getAttribute("dir"),errors:t.errors};
 });
 expect(spans).toEqual({spans:[["ar","rtl","مرحبا","rtl","isolate"],["en","ltr","world","ltr","isolate"],["ar","rtl","سلام","rtl","isolate"]],block:"rtl",blockDir:null,errors:[]});
 // DOM offsets of the native selection within the block, compared with the Rust selection after each key.
 const read=()=>page.evaluate(()=>{const block=document.querySelector('[data-rich-text="q"]'),selection=getSelection();
  const offset=(node,at)=>{const range=document.createRange();range.selectNodeContents(block);range.setEnd(node,at);return range.toString().length;};
  const rust=window.lang.core.view().selection,inside=node=>block.contains(node)?"q":"elsewhere";
  return {dom:[inside(selection.anchorNode),offset(selection.anchorNode,selection.anchorOffset),inside(selection.focusNode),offset(selection.focusNode,selection.focusOffset)],rust:[rust.anchor.block,Number(rust.anchor.offset),rust.focus.block,Number(rust.focus.offset)]};});
 await page.evaluate(total=>{const t=window.lang;t.editor.execute(t.select("q",total));t.editor.focus();},total);
 let state;
 await expect.poll(async()=>{state=await read();return state;}).toEqual({rust:["q",total,"q",total],dom:["q",total,"q",total]});
 const seen=new Set();
 // In the right-to-left paragraph ArrowRight walks toward the logical start and ArrowLeft back to the end;
 // the step counts stay inside paragraph q.
 for(const key of ["ArrowRight","ArrowLeft"])for(let step=0;step<total;step++){
  await page.keyboard.press(key);
  await expect.poll(async()=>{state=await read();return JSON.stringify(state.rust)===JSON.stringify(state.dom);}).toBe(true);
  seen.add(state.rust[3]);
 }
 // Native movement is visual; logical offsets still match and visit the inside of every tagged run.
 for(const inside of [9,15,21])expect(seen.has(inside),`${inside} in ${[...seen].sort((a,b)=>a-b)}`).toBe(true);
 // Extending from inside the English isolate: every Shift+arrow step keeps the Rust range on the native range.
 await page.evaluate(()=>{const t=window.lang;t.editor.execute(t.select("q",15));t.editor.focus();});
 for(const key of ["Shift+ArrowRight","Shift+ArrowRight","Shift+ArrowLeft","Shift+ArrowLeft","Shift+ArrowLeft"]){
  await page.keyboard.press(key);
  await expect.poll(async()=>{state=await read();return JSON.stringify(state.rust)===JSON.stringify(state.dom);}).toBe(true);
 }
 expect(state.rust.slice(0,3)).toEqual(["q",15,"q"]);expect(state.rust[3]).not.toBe(15);
 // A Rust selection over the English run paints the exact native range, and typing replaces it inside the run.
 await page.evaluate(()=>{const t=window.lang;t.editor.execute(t.select("q",13,18));t.editor.focus();});
 expect(await page.evaluate(()=>getSelection().toString())).toBe("world");
 await page.keyboard.type("earth");
 await expect.poll(()=>page.evaluate(()=>window.lang.runs("q"))).toEqual([plain("Second "),tagged("مرحبا","ar"),plain(" "),tagged("earth","en"),plain(" "),tagged("سلام","ar")]);
 await expect(page.locator('[data-rich-text="q"] [lang="en"]')).toHaveAttribute("dir","ltr");
});

test("an English run that starts with Hebrew keeps left-to-right order",async({page})=>{
 // `He wrote <span lang=en>שלום is hello (1)</span>.`: dir="auto" would resolve this run right to left from its
 // first strong character and move "is hello (1)" before the Hebrew word; English is unambiguously ltr.
 await page.evaluate(()=>{const t=window.lang;t.editor.execute(t.select("p",0,11));t.editor.focus();});
 await page.keyboard.type("He wrote שלום is hello (1).");
 await expect.poll(()=>page.evaluate(()=>window.lang.runs("p").map(r=>r.text).join(""))).toBe("He wrote שלום is hello (1).");
 const layout=await page.evaluate(()=>{const t=window.lang;
  t.editor.execute(t.select("p",9,26));t.editor.execute({kind:"setTextLanguage",data:{language:"en"}});
  const span=t.host.querySelector('[data-rich-text="p"] [lang="en"]'),text=span.firstChild;
  const box=(start,end)=>{const range=document.createRange();range.setStart(text,start);range.setEnd(text,end);return range.getBoundingClientRect().left;};
  // Offsets inside the run: Hebrew 0-4, "is" 5-7, "(" 14, "1" 15, ")" 16.
  return {dir:span.getAttribute("dir"),direction:getComputedStyle(span).direction,hebrewBeforeIs:box(0,4)<box(5,7),parens:box(14,15)<box(15,16)&&box(15,16)<box(16,17),errors:t.errors};
 });
 expect(layout).toMatchObject({dir:"ltr",direction:"ltr",hebrewBeforeIs:true,parens:true,errors:[]});
});
