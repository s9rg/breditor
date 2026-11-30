import {test,expect} from "@playwright/test";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {cases,coverage,allTypography,fixtures,NEUTRAL} from "../rich-browser/input-rule-matrix.mjs";
// The input-rule matrix over two real shared Rust/Wasm writers with REAL IME composition (Chromium CDP
// Input.imeSetComposition + Input.insertText). Only writer A's own plain typing runs A's rules: a peer's literal
// marker never converts at A (not on arrival, not on A's next key), a peer's IME composition stays literal for both,
// and A's conversion is one writer-local Undo step back to the literal for both. docs/RICH_INPUT_RULES.md, "Rule matrix".
const data=readFileSync(fileURLToPath(new URL("../../packages/breditor-editor/dist/emoji_data.js",import.meta.url)),"utf8");
test.skip(({browserName})=>browserName!=="chromium","Real IME composition is driven through Chromium CDP");
test.beforeEach(async({page})=>{
 await page.route("**/emoji-data.js",route=>route.fulfill({status:200,contentType:"text/javascript; charset=utf-8",body:data}));
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async({fixtures,allTypography})=>{
  const fixture=await import("/structural-fixture.mjs"),rich=await import("/rich.js"),rendering=await import("/rendering.js"),{emojiDatasetEn}=await import("/emoji-data.js");
  const children=(0,eval)(fixtures),catalog=rich.createRichEmojiCatalog({dataset:emojiDatasetEn}),events={start:0,end:0,composing:0};
  for(const type of ["compositionstart","compositionend"])document.addEventListener(type,()=>events[type==="compositionstart"?"start":"end"]++,true);
  document.addEventListener("beforeinput",event=>{if(event.isComposing)events.composing++;},true);
  let t,shortcodes;
  const mount=(c,rules)=>{shortcodes?.dispose();shortcodes=undefined;t?.dispose();
   const inputRules=!rules||c.rule==="emoji-shortcode-v1"?undefined:c.rule==="typography-v1"?allTypography:c.rule;
   t=fixture.structuralFixture(window.sharedTools,{children:children(c.fixture),...(inputRules?{inputRules}:{})});
   if(rules&&c.rule==="emoji-shortcode-v1")shortcodes=window.sharedTools.mountSharedEmojiShortcodes(t.da,{catalog,onError:error=>t.errors.push(String(error))});
   events.start=events.end=events.composing=0;window.mx.t=t;};
  window.mx={mount,events,t:undefined,
   registries:{ruleIds:["markdown-v1","autolink-v1","typography-v1"],typographyGroups:rendering.TYPOGRAPHY_RULE_GROUPS,emojiRuleId:rich.richEmojiShortcodeRuleId}};
 },{fixtures,allTypography});
});
const settle=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(resolve,0)))));
const mount=(page,c,rules)=>page.evaluate(([c,rules])=>window.mx.mount(c,rules),[c,rules]);
const select=(page,side,offset)=>page.evaluate(([side,offset])=>{const t=window.mx.t;(side==="a"?t.da:t.db).select(t.caret("body",offset));},[side,offset]);
/** Both writers after exchanging frames: A's document (equal to B's) and each writer's own Undo depth. */
const sync=page=>page.evaluate(async()=>{const t=window.mx.t;await t.synchronize();return {doc:t.a.documentJson(),undoA:t.a.view().undoDepth,undoB:t.b.view().undoDepth,errors:t.errors};});
const units=text=>text.length;
async function type(page,c,text){if(c.key&&text===c.trigger)await page.keyboard.press(c.key);else await page.keyboard.type(text);await settle(page);}
async function compose(page,cdp,text){
 let shown="";for(const scalar of text){shown+=scalar;await cdp.send("Input.imeSetComposition",{text:shown,selectionStart:shown.length,selectionEnd:shown.length});}
 await cdp.send("Input.insertText",{text});await settle(page);
 const events=await page.evaluate(()=>({...window.mx.events}));
 expect(events.start).toBeGreaterThan(0);expect(events.end).toBe(events.start);expect(events.composing).toBeGreaterThan(0);
}

test("the shared matrix covers every browser input-rule registry entry",async({page})=>{
 expect(coverage(await page.evaluate(()=>window.mx.registries))).toEqual([]);
});

for(const c of cases){
 test(`${c.label} ${JSON.stringify(c.prefix+c.trigger)}: a peer never triggers A's rule; A's rule is one Undo to the literal`,async({page})=>{
  const cdp=await page.context().newCDPSession(page),end=c.caret+units(c.prefix+c.trigger);
  // Literal reference: writer A types the same keys with no rule mounted.
  await mount(page,c,false);await select(page,"a",c.caret);await type(page,c,c.prefix);await type(page,c,c.trigger);
  const literal=(await sync(page)).doc;await type(page,c,NEUTRAL);const literalNeutral=(await sync(page)).doc;

  // 1. Peer B sends the marker as ordinary text: it arrives literal at A, which has nothing to undo, and A's
  //    next plain key at the end of it does not convert it retroactively.
  await mount(page,c,true);
  await page.evaluate(([c])=>{const t=window.mx.t;t.b.dispatch({commands:[{kind:"insert_text",data:{block:"body",offset:c.caret,text:c.prefix+c.trigger}}]});},[c]);
  expect(await sync(page)).toEqual({doc:literal,undoA:0,undoB:1,errors:[]});
  await select(page,"a",end);await type(page,c,NEUTRAL);
  expect(await sync(page)).toMatchObject({doc:literalNeutral,errors:[]});

  if(!c.key){
   // 2. Peer B composes the whole marker with an IME: literal for both writers.
   await mount(page,c,true);await select(page,"b",c.caret);await compose(page,cdp,c.prefix+c.trigger);
   expect(await sync(page)).toMatchObject({doc:literal,undoA:0,errors:[]});
   // 3. Writer A composes only the trigger after typing the prefix: still literal, never retroactive.
   await mount(page,c,true);await select(page,"a",c.caret);await type(page,c,c.prefix);await compose(page,cdp,c.trigger);
   expect(await sync(page)).toMatchObject({doc:literal,undoB:0,errors:[]});
   await type(page,c,NEUTRAL);expect(await sync(page)).toMatchObject({doc:literalNeutral,errors:[]});
  }

  // 4. Writer A types the marker: A converts, B receives ordinary edits it cannot undo, and one Undo by A
  //    restores the literal for both writers; Redo reapplies the conversion.
  await mount(page,c,true);await select(page,"a",c.caret);await type(page,c,c.prefix);await type(page,c,c.trigger);
  await expect.poll(async()=>(await sync(page)).doc).not.toBe(literal);
  const converted=await sync(page);expect(converted).toMatchObject({undoB:0,errors:[]});
  await page.keyboard.press("ControlOrMeta+z");await settle(page);
  expect(await sync(page)).toMatchObject({doc:literal,undoB:0,errors:[]});
  await page.keyboard.press("ControlOrMeta+Shift+z");await settle(page);
  expect((await sync(page)).doc).toBe(converted.doc);
 });
}
