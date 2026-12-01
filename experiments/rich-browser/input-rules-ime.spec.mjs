import {test,expect} from "@playwright/test";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {cases,comparable,coverage,allTypography,emojiMenuCases,fixtures,NEUTRAL} from "./input-rule-matrix.mjs";
// The input-rule matrix over the actual local Rust/Wasm owner with REAL IME composition (Chromium CDP
// Input.imeSetComposition + Input.insertText): every rule (markdown-v1, autolink-v1, every typography-v1 rule and
// emoji-shortcode-v1) stays literal while composing, a composed trigger never converts later, and the typed rule is
// one Undo step back to the literal text. See docs/RICH_INPUT_RULES.md, "Rule matrix".
const data=readFileSync(fileURLToPath(new URL("../../packages/breditor-editor/dist/emoji_data.js",import.meta.url)),"utf8");
test.skip(({browserName})=>browserName!=="chromium","Real IME composition is driven through Chromium CDP");
test.beforeEach(async({page})=>{
 await page.route("**/emoji-data.js",route=>route.fulfill({status:200,contentType:"text/javascript; charset=utf-8",body:data}));
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async({fixtures,allTypography})=>{
  const api=await import("/rich.js"),{emojiDatasetEn}=await import("/emoji-data.js"),intent=await import("/dist/browser/input_rule_intent.js");
  const profile=api.compileStandardLayoutRichProfileV3(window.rich.wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:8,schema:{name:"example/input-rule-matrix",version:1},extensions:[]}));
  const binding=profile.descriptor(),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson()),catalog=api.createRichEmojiCatalog({dataset:emojiDatasetEn});
  const children=(0,eval)(fixtures),host=document.createElement("main"),errors=[],events={start:0,end:0,composing:0};document.body.append(host);
  let editor,core,shortcodes,menu;
  for(const type of ["compositionstart","compositionend"])document.addEventListener(type,()=>events[type==="compositionstart"?"start":"end"]++,true);
  document.addEventListener("beforeinput",event=>{if(event.isComposing)events.composing++;},true);
  const mount=(c,rules)=>{shortcodes?.dispose();shortcodes=undefined;menu?.dispose();menu=undefined;editor?.dispose();host.replaceChildren();
   core=profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:children(c.fixture)}}));
   const inputRules=!rules||c.rule==="emoji-shortcode-v1"||c.rule==="emoji-menu"?undefined:c.rule==="typography-v1"?allTypography:c.rule;
   editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,onError:error=>errors.push(String(error)),...(inputRules?{inputRules}:{})});
   if(rules&&c.rule==="emoji-shortcode-v1")shortcodes=api.mountRichEmojiShortcodes(editor,{catalog,onError:error=>errors.push(String(error))});
   if(rules&&c.rule==="emoji-menu")menu=api.mountRichEmojiSuggestions(editor,{catalog,onError:error=>errors.push(String(error))});
   editor.focus();const at={block:"body",offset:String(c.caret),affinity:"after"};editor.execute({kind:"setSelection",selection:{kind:"text",anchor:at,focus:{...at}}});
   events.start=events.end=events.composing=0;};
  window.mx={mount,errors,events,doc:()=>core.documentJson(),undoDepth:()=>core.view().undoDepth,menu:()=>menu?.state(),
   registries:{ruleIds:["markdown-v1","autolink-v1","typography-v1"],typographyGroups:intent.TYPOGRAPHY_RULE_GROUPS,emojiRuleId:api.richEmojiShortcodeRuleId}};
 },{fixtures,allTypography});
});
const settle=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(resolve,0)))));
const mount=(page,c,rules)=>page.evaluate(([c,rules])=>window.mx.mount(c,rules),[c,rules]);
/** The owner document, comparable across mounts for this case. */
const doc=(page,c)=>page.evaluate(()=>window.mx.doc()).then(json=>comparable(c,json));
/** Type `text`, except that a code-exit trigger is the Enter key. */
async function type(page,c,text){if(c.key&&text===c.trigger)await page.keyboard.press(c.key);else await page.keyboard.type(text);await settle(page);}
/** One real IME session: the composition grows scalar by scalar, then the IME commits it. */
async function compose(page,cdp,text){
 let shown="";for(const scalar of text){shown+=scalar;await cdp.send("Input.imeSetComposition",{text:shown,selectionStart:shown.length,selectionEnd:shown.length});}
 await cdp.send("Input.insertText",{text});await settle(page);
 const events=await page.evaluate(()=>({...window.mx.events}));
 expect(events.start).toBeGreaterThan(0);expect(events.end).toBe(events.start);expect(events.composing).toBeGreaterThan(0);
}

test("the matrix covers every browser input-rule registry entry",async({page})=>{
 const registries=await page.evaluate(()=>window.mx.registries);
 expect(coverage(registries)).toEqual([]);
 expect(Object.values(registries.typographyGroups).flat().length).toBe(24);
});

for(const c of cases){
 test(`${c.label} ${JSON.stringify(c.prefix+c.trigger)}: literal while composing, never retroactive, one Undo to the literal`,async({page})=>{
  const cdp=await page.context().newCDPSession(page);
  // Literal reference: the same keys with no rule mounted.
  await mount(page,c,false);await type(page,c,c.prefix);await type(page,c,c.trigger);
  const literal=await doc(page,c);await type(page,c,NEUTRAL);const literalNeutral=await doc(page,c);
  if(!c.key){
   // 1. The whole marker, trigger included, comes from one composition: it stays literal.
   await mount(page,c,true);await compose(page,cdp,c.prefix+c.trigger);
   expect(await doc(page,c)).toBe(literal);
   // A later plain key is not a trigger and never converts the committed text retroactively.
   await type(page,c,NEUTRAL);expect(await doc(page,c)).toBe(literalNeutral);
   // 2. A typed prefix with a composed trigger: the trigger came from composition, so it stays literal.
   await mount(page,c,true);await type(page,c,c.prefix);await compose(page,cdp,c.trigger);
   expect(await doc(page,c)).toBe(literal);
   await type(page,c,NEUTRAL);expect(await doc(page,c)).toBe(literalNeutral);
  }
  // 3. Typed outside composition the rule converts, and exactly one Undo restores the literal text.
  await mount(page,c,true);await type(page,c,c.prefix);
  const depth=await page.evaluate(()=>window.mx.undoDepth());
  await type(page,c,c.trigger);
  await expect.poll(()=>doc(page,c)).not.toBe(literal);
  const converted=await doc(page,c);
  expect(await page.evaluate(()=>window.mx.undoDepth())).toBeGreaterThan(depth);
  await page.keyboard.press("ControlOrMeta+z");await settle(page);
  expect(await doc(page,c)).toBe(literal);
  await page.keyboard.press("ControlOrMeta+Shift+z");await settle(page);
  expect(await doc(page,c)).toBe(converted);
  expect(await page.evaluate(()=>window.mx.errors)).toEqual([]);
 });
}

const bodyText=page=>page.evaluate(()=>JSON.parse(window.mx.doc()).root.children.find(b=>b.properties["breditor/block-id"]==="body").children.map(run=>run.text??"").join(""));
// The `:` emoji menu: a composed query never opens it; a typed one does, the accept key inserts the first option, and
// one Undo restores the typed query (docs/EMOJI.md).
for(const c of emojiMenuCases){
 test(`${c.label}: a composed query never opens the menu; ${c.accept} accepts; one Undo to ${JSON.stringify(c.literal)}`,async({page})=>{
  const cdp=await page.context().newCDPSession(page);
  await mount(page,c,true);await compose(page,cdp,c.prefix);
  expect(await page.evaluate(()=>window.mx.menu().visible)).toBe(false);
  expect(await bodyText(page)).toBe(c.literal);
  await mount(page,c,true);await type(page,c,c.prefix);
  await expect.poll(()=>page.evaluate(()=>window.mx.menu().visible)).toBe(true);
  const depth=await page.evaluate(()=>window.mx.undoDepth());
  await page.keyboard.press(c.accept);await settle(page);
  expect(await bodyText(page)).toBe(c.converted);
  expect(await page.evaluate(()=>[window.mx.menu().visible,window.mx.undoDepth()])).toEqual([false,depth+1]);
  await page.keyboard.press("ControlOrMeta+z");await settle(page);
  expect(await bodyText(page)).toBe(c.literal);
  await page.keyboard.press("ControlOrMeta+Shift+z");await settle(page);
  expect(await bodyText(page)).toBe(c.converted);
  expect(await page.evaluate(()=>window.mx.errors)).toEqual([]);
 });
}

// Backspace right after a conversion is ordinary editing, not ProseMirror's undoInputRule: it never re-inserts the
// markers. Undo is the one way back to the literal text.
for(const [c,expected] of [
 [{label:"inline-strong",rule:"markdown-v1",prefix:"a **b*",trigger:"*",fixture:"body",caret:0},"a "],
 [{label:"typography-copyright",rule:"typography-v1",prefix:"(c",trigger:")",fixture:"body",caret:0},""],
 [{label:"emoji-shortcode",rule:"emoji-shortcode-v1",prefix:"Hi :smile",trigger:":",fixture:"body",caret:0},"Hi "],
]){
 test(`Backspace after ${c.label} deletes the converted text instead of restoring ${JSON.stringify(c.prefix+c.trigger)}`,async({page})=>{
  await mount(page,c,true);await type(page,c,c.prefix);await type(page,c,c.trigger);
  await page.keyboard.press("Backspace");await settle(page);
  const text=await page.evaluate(()=>JSON.parse(window.mx.doc()).root.children.map(b=>b.children.map(run=>run.text??"").join("")).join("|"));
  expect(text).toBe(expected);
 });
}
test("Backspace after a heading shortcut keeps the heading level change and never restores '# '",async({page})=>{
 const c={label:"heading-1",rule:"markdown-v1",prefix:"#",trigger:" ",fixture:"body",caret:0};
 await mount(page,c,true);await type(page,c,"#");await type(page,c," ");await type(page,c,"T");
 await page.keyboard.press("Backspace");await page.keyboard.press("Backspace");await settle(page);
 const root=await page.evaluate(()=>JSON.parse(window.mx.doc()).root.children.map(b=>[b.type,b.children.map(run=>run.text??"").join("")]));
 expect(root.every(([,text])=>!text.includes("#"))).toBe(true);
});
