import {test,expect} from "@playwright/test";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";

const fixtures=new URL("../../crates/breditor-collaboration/tests/fixtures/shared-v3-first-sdk/",import.meta.url);
const captured=readFileSync(new URL("journal.json",fixtures));
const configuration=JSON.parse(readFileSync(new URL("profile.json",fixtures),"utf8"));
const {room,checkpoint}=JSON.parse(captured);
const checkpointArtifactSha256="523503c789139c403b819ba58ff7311cc7e39ed1dc92530468b7988a0aba167b";

async function openHistoricalPair(page,{resume=false,inputRules,slot="upgraded",journal=checkpoint,journalRoom=room,peer="303",history="explicit"}={}) {
 await expect(page.locator("#ready")).toHaveText("Ready");
 return page.evaluate(async({configuration,checkpoint,room,resume,inputRules,slot,peer,history})=>{
  const {openSharedEditor,range}=window.sharedV2;
  const errors=[];
  const host=id=>{
   const element=document.createElement("main");
   element.id=id;
   document.body.append(element);
   return element;
  };
  const options={configuration,room,richLanguage:3,history,onError:error=>errors.push(error.code??String(error))};
  const a=await openSharedEditor({...options,writer:"101",database:`historical-${slot}-a`,host:host("historical-a"),
   initial:resume?{kind:"resume"}:{kind:history==="typing-v1"?"typingCheckpoint":"checkpoint",checkpointJson:checkpoint},
   ...(inputRules?{inputRules}:{})});
  const b=await openSharedEditor({...options,writer:peer,database:`historical-${slot}-b`,host:host("historical-b"),
   initial:resume?{kind:"resume"}:{kind:"frame",frame:a.core.updateFrame()}});
  window.historicalRules={a,b,range,errors,
   async synchronize(){
    const before=a.core.updateFrame(),other=b.core.updateFrame();
    await a.core.receiveFrame(other);
    await b.core.receiveFrame(before);
    if(a.view().documentJson!==b.view().documentJson)throw Error("Historical peer documents differ");
   },
   async close(){
    await a.flush();await b.flush();
    const saved={a:a.checkpointJson(),b:b.checkpointJson()};
    await a.close();await b.close();
    return saved;
   },
  };
  return {a:a.checkpointJson(),b:b.checkpointJson(),recovered:[a.recovered,b.recovered]};
 },{configuration,checkpoint:journal,room:journalRoom,resume,inputRules,slot,peer,history});
}

const synchronize=page=>page.evaluate(()=>window.historicalRules.synchronize());
async function select(page,writer,block,offset) {
 await page.evaluate(({writer,block,offset})=>{
  const fixture=window.historicalRules,editor=fixture[writer];
  editor.select(fixture.range(block,offset));editor.focus();
 },{writer,block,offset});
}
async function matchSummary(page,parent,text) {
 for(const writer of ["a","b"]){
  await expect(page.locator(`#historical-${writer} ${parent} [data-rich-text="summary"]`)).toHaveText(text);
 }
}

test("an archived shared layout journal keeps keyboard input rules and selective history through reopen and rollback",async({page})=>{
 expect(createHash("sha256").update(captured).digest("hex")).toBe(checkpointArtifactSha256);
 await page.goto("/shared-structural.html");
 expect(await openHistoricalPair(page,{inputRules:"markdown-v1"})).toMatchObject({a:checkpoint,recovered:[false,false]});

 // The archived checkpoint has an unfinished Redo branch and a layout contributed by another writer.
 const archivedHistory=await page.evaluate(async()=>{
  const {a,b,synchronize}=window.historicalRules;
  const depths=()=>[a.view().undoDepth,a.view().redoDepth];
  const layout=block=>JSON.parse(b.view().documentJson).root.children.find(node=>node.properties["breditor/block-id"]===block).properties;
  const before=depths();
  a.core.redo();
  await synchronize();
  const restored={depths:depths(),summary:layout("summary")};
  a.core.undo();
  await synchronize();
  return {before,restored,after:depths(),peer:layout("peer")};
 });
 expect(archivedHistory).toEqual({
  before:[1,1],restored:{depths:[2,0],summary:{
   "breditor/block-id":"summary","breditor/block-align":3,"breditor/block-direction":2,
   "breditor/block-indent":3,"breditor/line-height-percent":150,
  }},
  after:[1,1],peer:{"breditor/block-id":"peer","breditor/block-align":2,"breditor/line-height-percent":200},
 });

 await select(page,"a","summary",0);
 await page.keyboard.type("- ");
 await synchronize(page);
 await matchSummary(page,"ul","north!");

 // Writer B has no rules enabled. Its marker arrives as ordinary text and does not trigger A's rule.
 await select(page,"b","peer",0);
 await page.keyboard.type("# ");
 await synchronize(page);
 const peerTexts=()=>page.locator('#historical-a p[data-rich-text="peer"], #historical-b p[data-rich-text="peer"]');
 await expect(peerTexts()).toHaveText(["# visible","# visible"]);

 await select(page,"a","summary",0);
 await page.keyboard.press("ControlOrMeta+z");
 await synchronize(page);
 await expect(page.locator('#historical-a ul, #historical-b ul')).toHaveCount(0);
 await expect(page.locator('#historical-a p[data-rich-text="summary"], #historical-b p[data-rich-text="summary"]'))
  .toHaveText(["- north!","- north!"]);
 await expect(peerTexts()).toHaveText(["# visible","# visible"]);
 expect(await page.evaluate(()=>window.historicalRules.errors)).toEqual([]);
 const saved=await page.evaluate(()=>window.historicalRules.close());

 await page.reload();
 expect(await openHistoricalPair(page,{resume:true})).toEqual({...saved,recovered:[true,true]});
 await select(page,"a","summary",2);
 await page.keyboard.press("ControlOrMeta+Shift+z");
 await synchronize(page);
 await matchSummary(page,"ul","north!");
 await expect(peerTexts()).toHaveText(["# visible","# visible"]);
 const recoveredLayout=await page.evaluate(()=>{
  const {b,errors}=window.historicalRules;
  const {root}=JSON.parse(b.view().documentJson);
  const peer=root.children.find(block=>block.properties["breditor/block-id"]==="peer");
  return {peer:peer.properties,errors};
 });
 expect(recoveredLayout).toEqual({peer:archivedHistory.peer,errors:[]});
 await page.evaluate(()=>window.historicalRules.close());

 // A rollback opens the archived cut in a different offline database with the literal input policy.
 await page.reload();
 expect(await openHistoricalPair(page,{slot:"rollback"})).toMatchObject({a:checkpoint,recovered:[false,false]});
 await select(page,"a","summary",0);
 await page.keyboard.type("- ");
 await synchronize(page);
 await expect(page.locator('#historical-a ul, #historical-b ul')).toHaveCount(0);
 await expect(page.locator('#historical-a p[data-rich-text="summary"], #historical-b p[data-rich-text="summary"]'))
  .toHaveText(["- north!","- north!"]);
 await expect(peerTexts()).toHaveText(["visible","visible"]);
 expect(await page.evaluate(()=>window.historicalRules.errors)).toEqual([]);
 await page.evaluate(()=>window.historicalRules.close());
});

// Journals written by the original hosted f715175 SDK, the pinned combined shared input-rule and layout reader.
const pinnedUrl=new URL("../../crates/breditor-collaboration/tests/fixtures/shared-input-rules-f715175/journal.json",import.meta.url);
const pinnedBytes=readFileSync(pinnedUrl);
const pinned=JSON.parse(pinnedBytes);
const pinnedSha256="a2abc0824f5fc931f569367a01e3df36e40138f85398ac5e914dcf84089a0ca8";
const pinnedRules=["markdown-v1","autolink-v1"];
const links=(page,href)=>page.locator(`#historical-a a[href="${href}"], #historical-b a[href="${href}"]`);
const texts=(page,block)=>page.locator(`#historical-a [data-rich-text="${block}"], #historical-b [data-rich-text="${block}"]`);

test("a pinned f715175 explicit input-rule journal upgrades with keyboard rules, selective history, reopen and rollback",async({page})=>{
 expect(createHash("sha256").update(pinnedBytes).digest("hex")).toBe(pinnedSha256);
 expect(pinned.producer.commit).toBe("f715175d97f20d5fa1048f8303c7199215038d81");
 const journal=pinned.explicit.checkpoint,opening={journal,peer:"505",slot:"pinned-explicit"};
 await page.goto("/shared-structural.html");
 expect(await openHistoricalPair(page,{...opening,inputRules:pinnedRules})).toMatchObject({a:journal,recovered:[false,false]});
 await expect(page.locator("#historical-a ul, #historical-b ul")).toHaveCount(2);
 await expect(texts(page,"summary")).toHaveText(["north! https://example.com ","north! https://example.com "]);
 await expect(links(page,"https://example.com/")).toHaveCount(0);

 // The pinned producer's undone autolink conversion is the Redo branch.
 await select(page,"a","summary",27);
 await page.keyboard.press("ControlOrMeta+Shift+z");
 await synchronize(page);
 await expect(links(page,"https://example.com/")).toHaveCount(2);
 await page.keyboard.press("ControlOrMeta+z");
 await synchronize(page);
 await expect(links(page,"https://example.com/")).toHaveCount(0);

 // The current runtime applies a new rule from trusted typing; writer B types a literal marker.
 await select(page,"a","peer",0);
 await page.keyboard.type("> ");
 await synchronize(page);
 await expect(page.locator("#historical-a blockquote, #historical-b blockquote")).toHaveCount(2);
 await expect(texts(page,"peer")).toHaveText(["# visible","# visible"]);
 await select(page,"b","summary",0);
 await page.keyboard.type("1. ");
 await synchronize(page);
 await expect(texts(page,"summary")).toHaveText(["1. north! https://example.com ","1. north! https://example.com "]);

 // Selective Undo reverts only A's conversion and keeps B's literal text.
 await select(page,"a","peer",0);
 await page.keyboard.press("ControlOrMeta+z");
 await synchronize(page);
 await expect(page.locator("#historical-a blockquote, #historical-b blockquote")).toHaveCount(0);
 await expect(texts(page,"peer")).toHaveText(["> # visible","> # visible"]);
 await expect(texts(page,"summary")).toHaveText(["1. north! https://example.com ","1. north! https://example.com "]);
 expect(await page.evaluate(()=>window.historicalRules.errors)).toEqual([]);
 const saved=await page.evaluate(()=>window.historicalRules.close());

 // Cold reopen resumes both writers byte-for-byte and keeps A's Redo branch.
 await page.reload();
 expect(await openHistoricalPair(page,{...opening,resume:true})).toEqual({...saved,recovered:[true,true]});
 await select(page,"a","peer",2);
 await page.keyboard.press("ControlOrMeta+Shift+z");
 await synchronize(page);
 await expect(page.locator("#historical-a blockquote, #historical-b blockquote")).toHaveCount(2);
 await expect(texts(page,"summary")).toHaveText(["1. north! https://example.com ","1. north! https://example.com "]);
 expect(await page.evaluate(()=>window.historicalRules.errors)).toEqual([]);
 await page.evaluate(()=>window.historicalRules.close());

 // Rollback reopens the pinned cut in a new offline database with the literal input policy.
 await page.reload();
 expect(await openHistoricalPair(page,{...opening,slot:"pinned-explicit-rollback"})).toMatchObject({a:journal,recovered:[false,false]});
 await select(page,"a","peer",0);
 await page.keyboard.type("> ");
 await synchronize(page);
 await expect(page.locator("#historical-a blockquote, #historical-b blockquote")).toHaveCount(0);
 await expect(texts(page,"peer")).toHaveText(["> # visible","> # visible"]);
 expect(await page.evaluate(()=>window.historicalRules.errors)).toEqual([]);
 await page.evaluate(()=>window.historicalRules.close());
});

test("a pinned f715175 typing-history input-rule journal upgrades with grouped keyboard rules, reopen and rollback",async({page})=>{
 // Types the URL twice; in Firefox on hosted runners this took 38-50 s when it passed, and a slower runner exceeded 60 s.
 test.setTimeout(120_000);
 expect(createHash("sha256").update(pinnedBytes).digest("hex")).toBe(pinnedSha256);
 const journal=pinned.typing.checkpoint;
 const opening={journal,journalRoom:pinned.typing.room,peer:"505",history:"typing-v1",slot:"pinned-typing"};
 await page.goto("/shared-structural.html");
 expect(await openHistoricalPair(page,{...opening,inputRules:pinnedRules})).toMatchObject({a:journal,recovered:[false,false]});
 await expect(page.locator("#historical-a h1, #historical-b h1")).toHaveText(["Plan","Plan"]);
 await expect(texts(page,"notes")).toHaveText(["see https://example.com ","see https://example.com "]);
 await expect(links(page,"https://example.com/")).toHaveCount(2);

 // The pinned producer's undone typing group is the Redo branch.
 await select(page,"a","notes",24);
 await page.keyboard.press("ControlOrMeta+Shift+z");
 await synchronize(page);
 await expect(texts(page,"notes")).toHaveText(["see https://example.com ok","see https://example.com ok"]);
 await page.keyboard.press("ControlOrMeta+z");
 await synchronize(page);
 await expect(texts(page,"notes")).toHaveText(["see https://example.com ","see https://example.com "]);

 // A new autolink from trusted typing in the current runtime; Undo keeps the literal URL.
 await select(page,"a","notes",24);
 await page.keyboard.type("and https://example.org ");
 await synchronize(page);
 await expect(links(page,"https://example.org/")).toHaveCount(2);
 await page.keyboard.press("ControlOrMeta+z");
 await synchronize(page);
 await expect(links(page,"https://example.org/")).toHaveCount(0);
 await expect(texts(page,"notes")).toHaveText(["see https://example.com and https://example.org ","see https://example.com and https://example.org "]);
 await expect(links(page,"https://example.com/")).toHaveCount(2);
 expect(await page.evaluate(()=>window.historicalRules.errors)).toEqual([]);
 const saved=await page.evaluate(()=>window.historicalRules.close());

 await page.reload();
 expect(await openHistoricalPair(page,{...opening,resume:true})).toEqual({...saved,recovered:[true,true]});
 await select(page,"a","notes",48);
 await page.keyboard.press("ControlOrMeta+Shift+z");
 await synchronize(page);
 await expect(links(page,"https://example.org/")).toHaveCount(2);
 await page.evaluate(()=>window.historicalRules.close());

 await page.reload();
 expect(await openHistoricalPair(page,{...opening,slot:"pinned-typing-rollback"})).toMatchObject({a:journal,recovered:[false,false]});
 await select(page,"a","notes",24);
 await page.keyboard.type("and https://example.org ");
 await synchronize(page);
 await expect(links(page,"https://example.org/")).toHaveCount(0);
 await expect(links(page,"https://example.com/")).toHaveCount(2);
 expect(await page.evaluate(()=>window.historicalRules.errors)).toEqual([]);
 await page.evaluate(()=>window.historicalRules.close());
});
