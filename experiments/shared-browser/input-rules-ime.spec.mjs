import {test,expect} from "@playwright/test";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {cases,comparable,coverage,allTypography,emojiMenuCases,fixtures,NEUTRAL} from "../rich-browser/input-rule-matrix.mjs";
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
  let t,shortcodes,menu;
  const mount=(c,rules)=>{shortcodes?.dispose();shortcodes=undefined;menu?.dispose();menu=undefined;t?.dispose();
   const inputRules=!rules||c.rule==="emoji-shortcode-v1"||c.rule==="emoji-menu"?undefined:c.rule==="typography-v1"?allTypography:c.rule;
   t=fixture.structuralFixture(window.sharedTools,{children:children(c.fixture),...(inputRules?{inputRules}:{})});
   if(rules&&c.rule==="emoji-shortcode-v1")shortcodes=window.sharedTools.mountSharedEmojiShortcodes(t.da,{catalog,onError:error=>t.errors.push(String(error))});
   if(rules&&c.rule==="emoji-menu")menu=window.sharedTools.mountSharedEmojiSuggestions(t.da,{catalog,onError:error=>t.errors.push(String(error))});
   events.start=events.end=events.composing=0;window.mx.t=t;};
  window.mx={mount,events,t:undefined,menu:()=>menu?.state(),
   registries:{ruleIds:["markdown-v1","autolink-v1","typography-v1"],typographyGroups:rendering.TYPOGRAPHY_RULE_GROUPS,emojiRuleId:rich.richEmojiShortcodeRuleId}};
 },{fixtures,allTypography});
});
const settle=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(resolve,0)))));
const mount=(page,c,rules)=>page.evaluate(([c,rules])=>window.mx.mount(c,rules),[c,rules]);
const select=(page,side,offset,block="body")=>page.evaluate(([side,offset,block])=>{const t=window.mx.t;(side==="a"?t.da:t.db).select(t.caret(block,offset));},[side,offset,block]);
/** Both writers after exchanging frames: A's document (equal to B's, comparable for this case) and each writer's own Undo depth. */
const sync=(page,c)=>page.evaluate(async()=>{const t=window.mx.t;await t.synchronize();return {doc:t.a.documentJson(),undoA:t.a.view().undoDepth,undoB:t.b.view().undoDepth,errors:t.errors};}).then(state=>({...state,doc:comparable(c,state.doc)}));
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
  const literal=(await sync(page,c)).doc;await type(page,c,NEUTRAL);const literalNeutral=(await sync(page,c)).doc;

  // 1. Peer B sends the marker as ordinary text: it arrives literal at A, which has nothing to undo, and A's
  //    next plain key at the end of it does not convert it retroactively.
  await mount(page,c,true);
  //    A `split` row's peer types the prefix and splits the block, as its Enter would without a rule.
  await page.evaluate(([c])=>{const t=window.mx.t,commands=c.split
   ?[{kind:"insert_text",data:{block:"body",offset:c.caret,text:c.prefix}},{kind:"split_text_block",data:{block:"body",offset:c.caret+c.prefix.length,right:"peer-right",right_heading:null}}]
   :[{kind:"insert_text",data:{block:"body",offset:c.caret,text:c.prefix+c.trigger}}];
   t.b.dispatch({commands});},[c]);
  expect(await sync(page,c)).toEqual({doc:literal,undoA:0,undoB:1,errors:[]});
  //    After a split the end of the peer's input is the start of the new block.
  await (c.split?select(page,"a",0,"peer-right"):select(page,"a",end));await type(page,c,NEUTRAL);
  expect(await sync(page,c)).toMatchObject({doc:literalNeutral,errors:[]});

  if(!c.key){
   // 2. Peer B composes the whole marker with an IME: literal for both writers.
   await mount(page,c,true);await select(page,"b",c.caret);await compose(page,cdp,c.prefix+c.trigger);
   expect(await sync(page,c)).toMatchObject({doc:literal,undoA:0,errors:[]});
   // 3. Writer A composes only the trigger after typing the prefix: still literal, never retroactive.
   await mount(page,c,true);await select(page,"a",c.caret);await type(page,c,c.prefix);await compose(page,cdp,c.trigger);
   expect(await sync(page,c)).toMatchObject({doc:literal,undoB:0,errors:[]});
   await type(page,c,NEUTRAL);expect(await sync(page,c)).toMatchObject({doc:literalNeutral,errors:[]});
  }

  // 4. Writer A types the marker: A converts, B receives ordinary edits it cannot undo, and one Undo by A
  //    restores the literal for both writers; Redo reapplies the conversion.
  await mount(page,c,true);await select(page,"a",c.caret);await type(page,c,c.prefix);await type(page,c,c.trigger);
  await expect.poll(async()=>(await sync(page,c)).doc).not.toBe(literal);
  const converted=await sync(page,c);expect(converted).toMatchObject({undoB:0,errors:[]});
  await page.keyboard.press("ControlOrMeta+z");await settle(page);
  expect(await sync(page,c)).toMatchObject({doc:literal,undoB:0,errors:[]});
  await page.keyboard.press("ControlOrMeta+Shift+z");await settle(page);
  expect((await sync(page,c)).doc).toBe(converted.doc);
 });
}

/** Writer A's view of one block's text (both writers are synchronized first). */
const text=(page,block)=>page.evaluate(async block=>{const t=window.mx.t;await t.synchronize();return t.textOf(t.a,block);},block);
const menu=page=>page.evaluate(()=>window.mx.menu());
// The `:` emoji menu over two writers (docs/EMOJI.md): a peer's typed query never opens A's menu, A's accept is one
// writer-local Undo step, and a peer edit while A's menu is open (the remote race) closes it only when the edit
// invalidates A's trigger.
for(const c of emojiMenuCases){
 test(`${c.label}: a peer's query never opens A's menu; A's ${c.accept} accept is one writer-local Undo`,async({page})=>{
  await mount(page,c,true);await select(page,"a",c.caret);
  await page.evaluate(([c])=>{window.mx.t.b.dispatch({commands:[{kind:"insert_text",data:{block:"body",offset:c.caret,text:c.prefix}}]});},[c]);
  expect(await text(page,"body")).toBe(c.literal);
  await select(page,"a",c.caret+c.prefix.length);await type(page,c,NEUTRAL);
  expect(await menu(page)).toMatchObject({visible:false});
  expect(await text(page,"body")).toBe(c.literal+NEUTRAL);

  await mount(page,c,true);await select(page,"a",c.caret);await type(page,c,c.prefix);
  await expect.poll(async()=>(await menu(page)).visible).toBe(true);
  await page.keyboard.press(c.accept);await settle(page);
  expect(await text(page,"body")).toBe(c.converted);
  expect(await sync(page,c)).toMatchObject({undoB:0,errors:[]});
  await page.keyboard.press("ControlOrMeta+z");await settle(page);
  expect(await text(page,"body")).toBe(c.literal);
  expect(await page.evaluate(()=>window.mx.t.textOf(window.mx.t.b,"body"))).toBe(c.literal);
 });
 test(`${c.label} remote race: a peer edit elsewhere keeps A's menu; one before A's trigger closes it`,async({page})=>{
  // A peer edit in another block: A's trigger is intact, the menu stays open and the accept lands at the trigger.
  await mount(page,c,true);await select(page,"a",c.caret);await type(page,c,c.prefix);
  await expect.poll(async()=>(await menu(page)).visible).toBe(true);
  // B has A's query before it edits, so its edit is ordered against the trigger; the exchange leaves the menu open.
  await sync(page,c);expect(await menu(page)).toMatchObject({visible:true,query:"smi"});
  await page.evaluate(()=>{window.mx.t.b.dispatch({commands:[{kind:"insert_text",data:{block:"peer",offset:0,text:"P"}}]});});
  expect(await text(page,"peer")).toBe("Ppeer");
  expect(await menu(page)).toMatchObject({visible:true,query:"smi"});
  await page.keyboard.press(c.accept);await settle(page);
  expect(await text(page,"body")).toBe(c.converted);
  expect(await text(page,"peer")).toBe("Ppeer");
  // A peer edit before A's trigger in the same block invalidates it: the menu closes and the key converts nothing.
  await mount(page,c,true);await select(page,"a",c.caret);await type(page,c,c.prefix);
  await expect.poll(async()=>(await menu(page)).visible).toBe(true);
  // B has A's query before it edits, so its edit is ordered against the trigger; the exchange leaves the menu open.
  await sync(page,c);expect(await menu(page)).toMatchObject({visible:true,query:"smi"});
  await page.evaluate(()=>{window.mx.t.b.dispatch({commands:[{kind:"insert_text",data:{block:"body",offset:0,text:"X"}}]});});
  expect(await text(page,"body")).toBe("X"+c.literal);
  await expect.poll(async()=>(await menu(page)).visible).toBe(false);
  expect((await menu(page)).lastCancel).toBe("trigger-invalidated");
  await page.keyboard.press(c.accept);await settle(page);
  expect(await text(page,"body")).toMatch(new RegExp("^X"+c.literal));
  expect(await text(page,"body")).not.toContain(c.converted.slice(-2));
  expect((await sync(page,c)).errors).toEqual([]);
 });
}
