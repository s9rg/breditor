import {test,expect} from "@playwright/test";
import {fileURLToPath} from "node:url";
import {rolldown} from "rolldown";
// Formatted scopes, chat, inline completion and language review over the actual Rust/Wasm owner, with the
// deterministic local reference providers and in-page fake providers. No network. The interchange adapter is bundled
// for this test only: a formatted scope is validated by the native owner before it is exported.
let interchange="";
test.beforeAll(async()=>{
 const bundle=await rolldown({input:fileURLToPath(new URL("../../packages/breditor-interchange/src/index.ts",import.meta.url)),platform:"browser",logLevel:"silent"});
 interchange=(await bundle.generate({format:"esm"})).output[0].code;await bundle.close();
});
async function mount(page){
 await page.route("**/interchange.js",route=>route.fulfill({status:200,contentType:"text/javascript; charset=utf-8",body:interchange}));
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const api=await import("/rich.js"),{createRichInterchange}=await import("/interchange.js");
  const profile=api.compileStandardLayoutRichProfileV3(window.rich.wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:8,schema:{name:"example/ai-language",version:3},extensions:[]}));
  const binding=profile.descriptor(),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson());
  const run=(text,formats=[])=>({kind:"text",text,formats});
  const paragraph=(id,children)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children});
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[
   paragraph("a",[run("plain "),run("bold",[{type:"breditor/strong",properties:{}}]),run(" words here")]),paragraph("b",[run("The quick brown fo")]),paragraph("c",[run("Breditor  wrold")])]};
  const core=profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root}));
  core.enableTypingHistory();
  const host=document.createElement("main"),side=document.createElement("aside"),chat=document.createElement("aside"),lang=document.createElement("aside"),errors=[];
  side.style.cssText=chat.style.cssText=lang.style.cssText="max-width:420px";document.body.append(host,side,chat,lang);
  const editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,rangeEditing:"general-v1",onError:error=>errors.push(String(error))});
  const port=api.richAiToolsHost(editor),adapter=createRichInterchange(core),requests=[];
  const reference=api.createRichReferenceAiProvider({words:["fox","forest"]});
  const registry=api.createRichAiProviderRegistry([reference]);
  const tools=api.mountRichAiTools(side,port,{provider:request=>{requests.push({...request,signal:undefined});return registry.rewrite(request);},interchange:adapter,timeoutMs:0});
  const conversation=api.createRichAiConversation({provider:request=>{requests.push({...request,signal:undefined});return registry.chat(request);},sources:[{id:"main",label:"Main",host:port}]});
  const panel=api.mountRichAiChat(chat,conversation,{shortcuts:[{id:"tidy",label:"Tidy",prompt:"Please tidy this"}]});
  const completion=api.mountRichInlineCompletion(port,{provider:request=>{requests.push({...request,signal:undefined});return registry.complete(request);}});
  const dictionary=api.createRichLanguageDictionary();
  const check=api.mountRichLanguageCheck(lang,port,{provider:api.createRichReferenceLanguageProvider({dictionaries:{en:["plain","bold","words","here","the","quick","brown","fox","world"]}}),dictionary,decorations:false});
  const select=(block,start,end=start,focus=true)=>editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block,offset:String(start),affinity:"after"},focus:{block,offset:String(end),affinity:"after"}}},focus);
  const texts=()=>Object.fromEntries(JSON.parse(core.documentJson()).root.children.map(n=>[n.properties["breditor/block-id"],n.children.map(c=>c.text??"").join("")]));
  window.ai={api,core,editor,tools,conversation,panel,completion,check,dictionary,requests,select,texts,errors,undoDepth:()=>core.view().undoDepth};
 });
}

test("a formatted scope is validated natively and sent with its formats; the answer applies as one Undo step",async({page})=>{
 await mount(page);
 await page.evaluate(()=>window.ai.select("a",0,21));
 const review=await page.evaluate(()=>window.ai.tools.requestRewrite({scope:"selection",instruction:"Tidy",action:"fix-grammar",inputFormat:"markdown"}));
 const request=await page.evaluate(()=>window.ai.requests.at(-1));
 expect(request).toMatchObject({kind:"rewrite",text:"plain bold words here",formatted:{format:"markdown",content:"plain **bold** words here"}});
 expect(JSON.stringify(request)).not.toContain("quick");
 expect(review).toMatchObject({format:"markdown",original:"plain bold words here",proposed:"Plain bold words here."});
 const undo=await page.evaluate(()=>window.ai.undoDepth());
 await page.evaluate(()=>window.ai.tools.accept());
 const blocks=()=>page.evaluate(()=>Object.values(window.ai.texts()).filter(Boolean));
 expect(await blocks()).toEqual(["Plain bold words here.","The quick brown fo","Breditor  wrold"]);
 expect(await page.evaluate(()=>window.ai.undoDepth())).toBe(undo+1);
 const bold=await page.evaluate(()=>JSON.parse(window.ai.core.documentJson()).root.children.flatMap(b=>b.children).find(c=>c.formats?.length)?.text);
 expect(bold).toBe("bold");
 await page.evaluate(()=>window.ai.editor.focus());await page.keyboard.press("ControlOrMeta+z");
 expect(await blocks()).toEqual(["plain bold words here","The quick brown fo","Breditor  wrold"]);
 expect(await page.evaluate(()=>window.ai.errors)).toEqual([]);
});

test("chat shares only the approved excerpt, streams outside the document and applies a reviewed proposal once",async({page})=>{
 await mount(page);
 await page.evaluate(()=>window.ai.select("c",0,15));
 const chat=page.locator("[data-breditor-chat]");
 await chat.getByRole("button",{name:"Share selection from Main"}).click();
 await expect(chat.locator("[data-chat-context-item]")).toContainText("Breditor  wrold");
 await chat.getByRole("button",{name:"Hide"}).click();await expect(chat.locator("[data-chat-body]")).toBeHidden();
 await chat.getByRole("button",{name:"Show"}).click();
 await chat.getByRole("button",{name:"Tidy"}).click();
 const proposal=chat.locator("[data-chat-proposal=open]");await expect(proposal).toBeVisible();
 const request=await page.evaluate(()=>window.ai.requests.find(r=>r.kind==="chat"));
 expect(request.context.map(c=>c.text)).toEqual(["Breditor  wrold"]);expect(JSON.stringify(request)).not.toContain("quick");
 expect((await page.evaluate(()=>window.ai.texts())).c).toBe("Breditor  wrold");
 const undo=await page.evaluate(()=>window.ai.undoDepth());
 await proposal.getByRole("button",{name:"Apply"}).click();
 expect((await page.evaluate(()=>window.ai.texts())).c).toBe("Breditor wrold.");
 expect(await page.evaluate(()=>window.ai.undoDepth())).toBe(undo+1);
 await expect(chat.locator("[data-chat-proposal=applied]")).toBeVisible();
 expect(await page.evaluate(()=>window.ai.errors)).toEqual([]);
});

test("inline completion previews outside the editing DOM, is dismissed by a caret move and accepts with Tab",async({page})=>{
 await mount(page);
 const surface=page.locator(".breditor-rich-surface");
 await page.evaluate(()=>window.ai.select("b",18));
 expect(await page.evaluate(()=>window.ai.completion.request())).toBe("x");
 await expect(page.locator("[data-completion-preview]")).toHaveText("x");
 await expect(surface).not.toContainText("fox");
 expect(await page.evaluate(()=>window.ai.requests.at(-1))).toMatchObject({kind:"completion",block:"b",offset:18,prefix:"The quick brown fo"});
 await page.evaluate(()=>window.ai.select("b",4));await expect.poll(()=>page.evaluate(()=>window.ai.completion.state().phase)).toBe("dismissed");
 await page.evaluate(()=>window.ai.select("b",18));
 expect(await page.evaluate(()=>window.ai.completion.request())).toBe("x");
 const undo=await page.evaluate(()=>window.ai.undoDepth());
 await page.keyboard.press("Tab");
 expect((await page.evaluate(()=>window.ai.texts())).b).toBe("The quick brown fox");
 expect(await page.evaluate(()=>window.ai.undoDepth())).toBe(undo+1);
 await page.keyboard.press("ControlOrMeta+z");
 expect((await page.evaluate(()=>window.ai.texts())).b).toBe("The quick brown fo");
});

test("language review adds a word to the custom dictionary and autocorrects only when enabled",async({page})=>{
 await mount(page);
 const issues=await page.evaluate(async()=>(await window.ai.check.check({scope:"document"})).map(i=>[i.text,i.kind]));
 expect(issues).toEqual([["fo","spelling"],["Breditor","spelling"],["  ","style"],["wrold","spelling"]]);
 const lang=page.locator("[data-breditor-language]");
 await lang.locator('[data-language-issue]').nth(1).click();
 await lang.getByRole("button",{name:"Add “Breditor” to dictionary"}).click();
 expect(await page.evaluate(()=>window.ai.dictionary.words())).toEqual(["Breditor"]);
 expect(await page.evaluate(()=>window.ai.check.issues().map(i=>i.text))).toEqual(["fo","  ","wrold"]);
 const undo=await page.evaluate(()=>window.ai.undoDepth());
 await page.evaluate(async()=>{window.ai.check.setAutocorrect(true);await window.ai.check.check({scope:"document"});});
 expect((await page.evaluate(()=>window.ai.texts())).c).toBe("Breditor wrold");
 expect(await page.evaluate(()=>window.ai.undoDepth())).toBe(undo+1);
 await page.evaluate(()=>window.ai.editor.focus());await page.keyboard.press("ControlOrMeta+z");
 expect((await page.evaluate(()=>window.ai.texts())).c).toBe("Breditor  wrold");
 expect(await page.evaluate(()=>window.ai.errors)).toEqual([]);
});
