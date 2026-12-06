import {test,expect} from "@playwright/test";
// Async mention providers over the actual Rust/Wasm V4 owner: a slow `@` provider shows the loading
// state, typing more aborts the superseded request through its AbortSignal, only the newest request's
// result renders (a late stale result is ignored), a busy list cannot be chosen, and Escape closes.
test.beforeEach(async({page})=>{
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const api=await import("/rich.js");
  const bootstrap=JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:9,schema:{name:"example/mention-async",version:4},extensions:[]});
  const paragraph=(id,text)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:text?[{kind:"text",text,formats:[]}]:[]});
  const profile=api.compileStandardRichProfileV4(window.rich.wasm,bootstrap),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson());
  const binding=profile.descriptor();
  const core=profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[paragraph("p","Fix ")]}}));
  const host=document.createElement("main"),errors=[];document.body.append(host);
  const editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV4(core,presentation),onError:error=>errors.push(String(error))});
  const people=[{kind:"user",id:"u-1",label:"Ann Lee"},{kind:"user",id:"u-2",label:"Anna Berg"},{kind:"page",id:"p-1",label:"Roadmap"}];
  // A provider the test resolves by hand: nothing renders until the test says so, in any order.
  const requests=[];
  const source=(query,request)=>new Promise((resolve,reject)=>{requests.push({query,token:request.token,signal:request.signal,resolve,reject});});
  const mentions=api.mountRichMentions(editor,{core,feeds:[{trigger:"@",kinds:["user","page"],items:source}],onError:error=>errors.push(String(error))});
  const answer=query=>{const request=requests.findLast(r=>r.query===query);request.resolve(people.filter(p=>p.label.toLowerCase().startsWith(query.toLowerCase())));};
  const runs=()=>JSON.parse(core.documentJson()).root.children[0].children;
  window.m={core,editor,errors,mentions,requests,answer,runs,
   state:()=>{const list=document.querySelector("[data-breditor-mention] [role=listbox]");return {busy:list?.getAttribute("aria-busy")??null,options:[...(list?.querySelectorAll("[role=option]")??[])].map(o=>o.textContent),active:editor.surface.getAttribute("aria-activedescendant")};},
   requestLog:()=>requests.map(r=>({query:r.query,token:r.token,aborted:r.signal.aborted}))};
  editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block:"p",offset:"4",affinity:"after"},focus:{block:"p",offset:"4",affinity:"after"}}});editor.focus();
 });
});
const menu=page=>page.locator("[data-breditor-mention][data-mention-trigger='@']");

test("a slow provider shows the loading state and only the newest request renders",async({page})=>{
 await page.keyboard.type("@");
 await expect(menu(page)).toBeVisible();
 // Loading: busy list, polite status, no active descendant, nothing to choose yet.
 await expect(menu(page).locator("[role=listbox]")).toHaveAttribute("aria-busy","true");
 await expect(menu(page).locator("[role=status]")).toHaveText("Loading suggestions…");
 expect(await page.evaluate(()=>window.m.state())).toEqual({busy:"true",options:[],active:null});
 await page.evaluate(()=>window.m.answer(""));
 await expect(menu(page).locator("[role=option]")).toHaveText(["Ann Lee","Anna Berg","Roadmap"]);
 await expect(menu(page).locator("[role=listbox]")).toHaveAttribute("aria-busy","false");
 expect((await page.evaluate(()=>window.m.state())).active).not.toBeNull();
 // Typing more supersedes the outstanding request: the older signal aborts and tokens increase.
 await page.keyboard.type("a");
 await expect.poll(()=>page.evaluate(()=>window.m.requests.length)).toBe(2);
 await page.keyboard.type("n");
 await expect.poll(()=>page.evaluate(()=>window.m.requests.length)).toBe(3);
 const log=await page.evaluate(()=>window.m.requestLog());
 expect(log.map(r=>r.query)).toEqual(["","a","an"]);
 // Each superseded request is aborted, even one that already answered; the newest stays live.
 expect(log.map(r=>r.aborted)).toEqual([true,true,false]);
 expect(log[0].token<log[1].token&&log[1].token<log[2].token).toBe(true);
 // While "an" loads, the previous options stay listed but busy, with no active option to choose.
 expect(await page.evaluate(()=>window.m.state())).toEqual({busy:"true",options:["Ann Lee","Anna Berg","Roadmap"],active:null});
 expect(await page.evaluate(()=>window.m.runs())).toEqual([{kind:"text",text:"Fix @an",formats:[]}]);
 // A late answer to the superseded "a" request is ignored; only "an" renders.
 await page.evaluate(()=>window.m.answer("a"));
 await page.waitForTimeout(50);
 expect((await page.evaluate(()=>window.m.state())).busy).toBe("true");
 await page.evaluate(()=>window.m.answer("an"));
 await expect(menu(page).locator("[role=option]")).toHaveText(["Ann Lee","Anna Berg"]);
 await expect(menu(page).locator("[role=listbox]")).toHaveAttribute("aria-busy","false");
 await expect(menu(page).locator("[role=status]")).toHaveText("2 suggestions available");
 // Choosing the newest result inserts one mention in one Undo step.
 const before=await page.evaluate(()=>window.m.core.view().undoDepth);
 await page.keyboard.press("ArrowDown");await page.keyboard.press("Enter");
 await expect(menu(page)).toBeHidden();
 const after=await page.evaluate(()=>({runs:window.m.runs(),undo:window.m.core.view().undoDepth,errors:window.m.errors}));
 expect(after.runs[1]).toEqual({kind:"text",text:"@Anna Berg",formats:[{type:"breditor/mention",properties:{"breditor/mention-id":"u-2","breditor/mention-kind":"user","breditor/mention-label":"Anna Berg"}}]});
 expect(after.undo).toBe(before+1);expect(after.errors).toEqual([]);
});

test("Escape closes a loading menu, aborts its request and keeps the typed text",async({page})=>{
 await page.keyboard.type("@ro");
 await expect(menu(page)).toBeVisible();
 await expect(menu(page).locator("[role=listbox]")).toHaveAttribute("aria-busy","true");
 await page.keyboard.press("Escape");
 await expect(menu(page)).toBeHidden();
 const closed=await page.evaluate(()=>({state:window.m.mentions.state(),log:window.m.requestLog(),runs:window.m.runs(),expanded:window.m.editor.surface.getAttribute("aria-expanded")}));
 expect(closed.state).toMatchObject({open:false,lastCancel:"dismissed"});
 expect(closed.log.every(r=>r.aborted)).toBe(true);
 expect(closed.runs).toEqual([{kind:"text",text:"Fix @ro",formats:[]}]);
 expect(closed.expanded).not.toBe("true");
 // A result arriving after Escape renders nothing.
 await page.evaluate(()=>window.m.answer("ro"));await page.waitForTimeout(50);
 await expect(menu(page)).toBeHidden();
 expect(await page.evaluate(()=>window.m.errors)).toEqual([]);
});

test("a current rejection clears the list and reports it; a superseded rejection is ignored",async({page})=>{
 await page.keyboard.type("@a");
 await expect.poll(()=>page.evaluate(()=>window.m.requests.length)).toBe(2);
 await page.keyboard.type("n");
 await expect.poll(()=>page.evaluate(()=>window.m.requests.length)).toBe(3);
 // The superseded "a" request fails late: no error is reported and the menu keeps loading.
 await page.evaluate(()=>window.m.requests[1].reject(Error("stale failure")));await page.waitForTimeout(50);
 expect(await page.evaluate(()=>window.m.errors)).toEqual([]);
 await expect(menu(page).locator("[role=listbox]")).toHaveAttribute("aria-busy","true");
 // The current "an" request fails: the list clears and the failure reaches onError.
 await page.evaluate(()=>window.m.requests[2].reject(Error("directory offline")));
 await expect.poll(()=>page.evaluate(()=>window.m.errors.length)).toBe(1);
 expect(await page.evaluate(()=>window.m.errors[0])).toContain("directory offline");
 await expect(menu(page).locator("[role=option]")).toHaveCount(0);
 await expect(menu(page).locator("[role=listbox]")).toHaveAttribute("aria-busy","false");
});
