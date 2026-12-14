import {test,expect} from "@playwright/test";
import {createHash} from "node:crypto";
async function ready(page,path="/shared-structural.html"){await page.goto(path);await expect(page.locator("#ready")).toHaveText("Ready");}
const action=name=>`#a [data-shared-action="${name}"]`;
for(const provider of ["ckbox","ckfinder","uploadcare"]){
 test(`installed ${provider} picker reviews a URL and inserts verified bytes once across shared peers`,async({page})=>{
  const url=provider==="uploadcare"?"https://images.example.test/00000000-0000-4000-8000-000000000001/-/crop/3x2/0,0/":"https://images.example.test/selected.png";
  await ready(page,`/shared-structural.html?image-url=1&picker=${provider}`);
  const bytes=Buffer.from(await page.evaluate(async()=>{
   const canvas=document.createElement("canvas");canvas.width=3;canvas.height=2;
   canvas.getContext("2d").fillRect(0,0,3,2);
   const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
   return Array.from(new Uint8Array(await blob.arrayBuffer()));
  }));
  const requests=[];
  await page.route("https://images.example.test/**",route=>{
   requests.push(route.request().url());
   return route.fulfill({headers:{"access-control-allow-origin":"*"},contentType:"image/png",body:bytes});
  });
  const before=await page.evaluate(()=>{
   const {a,range}=window.sharedV2;a.select(range("intro",1));a.focus();
   return {document:a.view().documentJson,depth:a.view().undoDepth};
  });
  const panel=page.locator('#a [data-shared-control="image-url"]');
  await panel.locator("summary").click();
  await panel.getByRole("button",{name:"Choose image"}).press("Enter");
  await expect(panel.getByRole("textbox",{name:"Image address"})).toHaveValue(url);
  expect(requests).toEqual([]);
  expect(await page.evaluate(()=>window.sharedV2.a.view().documentJson)).toBe(before.document);
  await panel.getByRole("textbox",{name:"Alternative text"}).fill("Selected chart");
  await page.locator(action("image-url")).click();
  await expect(page.locator('#a [data-shared-image-url-status]')).toHaveText("Image inserted.");
  const after=await page.evaluate(async()=>{
   const {a,b,sync,errors}=window.sharedV2;await sync();b.refreshAssets();
   return {document:a.view().documentJson,depth:a.view().undoDepth,errors};
  });
  expect(requests).toEqual([url]);
  expect(after.depth).toBe(before.depth+1);
  expect(after.document).toContain(`sha256:${createHash("sha256").update(bytes).digest("hex")}`);
  expect(after.document).not.toContain(url);
  expect(after.errors).toEqual([]);
  await expect(page.locator("#b").getByRole("img",{name:"Selected chart",exact:true})).toBeVisible();
  await page.evaluate(()=>window.sharedV2.a.core.undo());
  expect(await page.evaluate(()=>window.sharedV2.a.view().documentJson)).toBe(before.document);
  await page.evaluate(()=>window.sharedV2.a.core.redo());
  expect(await page.evaluate(()=>window.sharedV2.a.view().documentJson)).toBe(after.document);
 });
}
test("installed shared V2 is explicitly model 12 with semantic blocks and unchanged rejecting V1 factories",async({page})=>{
 await ready(page);await expect(page.locator('#a blockquote[data-rich-block="quote"]')).toHaveCount(1);await expect(page.locator('#a pre[data-language="Rust"] code')).toHaveText("let x = 1;\n\t🙂");await expect(page.locator('#a hr[data-rich-block="rule"]')).toHaveCount(1);
 const result=await page.evaluate(async()=>{const t=window.sharedV2,p=await t.createSharedProfile();try{const rejected=[];for(const run of [()=>p.create(t.a.view().documentJson,"303"),()=>p.restore("room",t.a.checkpointJson()),()=>p.join_frame("room","303",t.a.core.updateFrame())]){try{run().free();}catch{rejected.push(true);}}return {binding:[t.binding.richLanguageVersion,t.binding.modelVersion,t.binding.journalVersion],owner:t.a.core.richLanguageVersion(),old:JSON.parse(p.descriptor_json()).modelVersion,rejected:rejected.length,same:t.a.view().documentJson===t.b.view().documentJson,errors:t.errors};}finally{p.free();}});
 expect(result).toEqual({binding:[2,12,13],owner:2,old:11,rejected:3,same:true,errors:[]});
 await page.evaluate(()=>{const t=window.sharedV2;t.a.select(t.range("task-a-head",0));});for(const kind of ["bullet","numbered","unlist"])await expect(page.locator(action(kind))).toBeDisabled();
 await page.evaluate(()=>{const t=window.sharedV2;t.a.select(t.range("code",0));t.a.focus();});await expect(page.locator(action("bold"))).toBeDisabled();
});
test("shared checkbox activation and task split retain offline suffix text and exact selective history",async({page})=>{
 await ready(page);await page.evaluate(()=>{const t=window.sharedV2;t.a.select(t.range("task-a-head",6));t.a.focus();});
 const check=page.locator('#a [data-task-check="task-a"]');await check.click();await expect(check).not.toBeChecked();await expect(check).toBeFocused();await page.keyboard.press("Space");await expect(check).toBeChecked();
 const before=await page.evaluate(()=>{const t=window.sharedV2;t.a.focus();return t.a.view().undoDepth;});await page.keyboard.press("Enter");await expect(page.locator('#a [data-rich-block="tasks"] > [data-rich-task]')).toHaveCount(3);
 const result=await page.evaluate(async()=>{const t=window.sharedV2,s=t.a.view().selection,right=s.focus.block;t.b.core.dispatch({commands:[{kind:"insert_text",data:{block:"task-a-head",offset:8,text:"Peer "}}]});await t.sync();const n=t.a.surface.querySelector(`[data-rich-text="${right}"]`).closest("[data-rich-task]"),after=t.a.view().documentJson,depth=t.a.view().undoDepth,split={text:n.querySelector("[data-rich-text]").textContent,checked:n.querySelector("input").checked,tail:!!n.querySelector('[data-rich-block="task-quote"]'),nested:!!n.querySelector('[data-rich-block="nested-tasks"]')};t.a.core.undo();const kept=t.a.surface.querySelector('[data-rich-text="task-a-head"]').textContent;t.a.core.redo();return {split,kept,depth,exact:t.a.view().documentJson===after,errors:t.errors};});
 expect(result).toEqual({split:{text:"🙂Peer  draft",checked:false,tail:true,nested:true},kept:"Write 🙂Peer  draft",depth:before+1,exact:true,errors:[]});
});
test("shared Tab promotion and empty task exit preserve foreign completion and recovered future history",async({page})=>{
 await ready(page);const before=await page.evaluate(()=>{const t=window.sharedV2;t.a.select(t.range("task-b-head",2));t.a.focus();return t.a.view().documentJson;});await page.keyboard.press("Tab");await expect(page.locator('#a [data-rich-block="nested-tasks"] > [data-rich-task]')).toHaveCount(2);
 await page.evaluate(async()=>{const t=window.sharedV2;t.b.core.dispatch({commands:[{kind:"set_task_checked",data:{block:"task-b",checked:true}}]});await t.sync();});await page.keyboard.press("Shift+Tab");await expect(page.locator('#a [data-rich-block="tasks"] > [data-rich-task]')).toHaveCount(2);await expect(page.locator('#a [data-task-check="task-b"]')).toBeChecked();
 const saved=await page.evaluate(async()=>{const t=window.sharedV2;t.a.core.undo();await t.sync();return t.close();});await page.reload();await expect(page.locator("#ready")).toHaveText("Ready");expect(await page.evaluate(()=>({checkpoint:window.sharedV2.a.checkpointJson(),document:window.sharedV2.a.view().documentJson}))).toEqual(saved);
 await page.evaluate(()=>window.sharedV2.a.core.redo());await expect(page.locator('#a [data-rich-block="tasks"] > [data-rich-task]')).toHaveCount(2);
 await page.evaluate(()=>{const t=window.sharedV2;t.a.core.replace(t.range("task-b-head",0,6),"");t.a.focus();});await page.keyboard.press("Enter");await expect(page.locator('#a > .breditor-shared-surface > [data-rich-text="task-b-head"]')).toHaveCount(1);await page.evaluate(()=>window.sharedV2.a.core.undo());await expect(page.locator('#a [data-task-check="task-b"]')).toBeChecked();expect(await page.evaluate(()=>window.sharedV2.errors)).toEqual([]);expect(before).not.toBe(saved.document);
});
test("shared code conversion declares loss preserves foreign text and keeps Enter inside code",async({page})=>{
 await ready(page);await page.evaluate(()=>{const t=window.sharedV2;t.a.select(t.range("intro",3));t.a.focus();});
 await page.locator('#a [data-shared-control="code-block"] summary').click();await page.locator('#a [data-shared-field="code-block-language"]').fill("JavaScript");await page.locator('#a [data-shared-field="code-block-policy"]').selectOption("remove_formats");await page.locator(action("code-block")).click();await expect(page.locator('#a pre[data-rich-block="intro"]')).toHaveAttribute("data-language","JavaScript");
 const result=await page.evaluate(async()=>{const t=window.sharedV2;t.b.core.dispatch({commands:[{kind:"insert_text",data:{block:"intro",offset:0,text:"Peer "}}]});await t.sync();const after=t.a.view().documentJson;t.a.core.undo();const heading=t.a.surface.querySelector('h2[data-rich-text="intro"]')?.textContent;t.a.core.redo();return {heading,exact:t.a.view().documentJson===after,errors:t.errors};});expect(result).toEqual({heading:"Peer SDK heading",exact:true,errors:[]});
 await page.evaluate(()=>{const t=window.sharedV2;t.a.select(t.range("intro",3));t.a.focus();});const count=await page.locator("#a [data-rich-text]").count();await page.keyboard.press("Enter");await expect(page.locator('#a pre[data-rich-block="intro"]')).toHaveText("Pee\nr SDK heading");await expect(page.locator("#a [data-rich-text]")).toHaveCount(count);
 const saved=await page.evaluate(async()=>{const t=window.sharedV2;t.a.core.replace(t.range("intro",0,3),"🙂");await t.sync();return t.close();});await page.reload();await expect(page.locator("#ready")).toHaveText("Ready");expect(await page.evaluate(()=>({checkpoint:window.sharedV2.a.checkpointJson(),document:window.sharedV2.a.view().documentJson}))).toEqual(saved);expect(await page.evaluate(()=>window.sharedV2.errors)).toEqual([]);
});
test("shared quote task and rule controls retain one-step history and original flow identities",async({page})=>{
 await ready(page);await page.evaluate(()=>{const t=window.sharedV2;t.a.select(t.range("tail",1));t.a.focus();});await page.locator(action("blockquote")).click();await expect(page.locator('#a blockquote [data-rich-text="tail"]')).toHaveCount(1);await page.locator(action("unquote")).click();await expect(page.locator('#a > .breditor-shared-surface > [data-rich-text="tail"]')).toHaveCount(1);
 await page.locator(action("tasks")).click();await expect(page.locator('#a [data-rich-task] [data-rich-text="tail"]')).toHaveCount(1);await page.locator(action("task-checked")).click();await page.locator(action("untask")).click();await expect(page.locator('#a > .breditor-shared-surface > [data-rich-text="tail"]')).toHaveCount(1);
 await page.locator(action("horizontal-rule")).click();await expect(page.locator("#a hr")).toHaveCount(2);await page.evaluate(()=>{const t=window.sharedV2;t.a.select({kind:"node",block:"rule"});t.a.focus();});await page.keyboard.press("Backspace");await expect(page.locator('#a hr[data-rich-block="rule"]')).toHaveCount(0);await page.evaluate(()=>window.sharedV2.a.core.undo());await expect(page.locator('#a hr[data-rich-block="rule"]')).toHaveCount(1);await page.evaluate(()=>window.sharedV2.sync());expect(await page.evaluate(()=>window.sharedV2.errors)).toEqual([]);
});
test("a peer split in a concurrently unwrapped quote survives IndexedDB reopen", async ({page}) => {
 await ready(page);
 const quote = pane => page.locator(`#${pane} blockquote[data-rich-block="quote"]`);
 const readPeers = () => page.evaluate(() => {
  const {a, b} = window.sharedV2;
  return [a, b].map(editor => ({
   checkpoint: editor.checkpointJson(),
   document: editor.view().documentJson,
  }));
 });

 // The two writers start at the same frontier. Keep their commands separate until both commit.
 await page.evaluate(() => {
  const {b, range} = window.sharedV2;
  b.select(range("quote-head", 7));
  b.focus();
 });
 await page.keyboard.press("Enter");
 const split = await page.evaluate(() => window.sharedV2.b.view().selection.focus.block);
 expect(split).not.toBe("quote-head");
 const splitBlock = `[data-rich-text="${split}"]`;
 await expect(quote("b").locator(splitBlock)).toHaveText("🙂");
 await expect(quote("a").locator(splitBlock)).toHaveCount(0);
 await page.evaluate(() => {
  const {a, range} = window.sharedV2;
  a.select(range("quote-head", 1));
  a.focus();
 });
 await page.locator(action("unquote")).click();
 await expect(quote("a")).toHaveCount(0);
 await expect(quote("b").locator(splitBlock)).toHaveText("🙂");

 const expectLifted = async () => {
  for (const pane of ["a", "b"]) {
   await expect(quote(pane)).toHaveCount(0);
   await expect(page.locator(`#${pane} .breditor-shared-surface > ${splitBlock}`)).toHaveText("🙂");
  }
 };
 await page.evaluate(() => window.sharedV2.sync());
 await expectLifted();
 const saved = await readPeers();
 await page.evaluate(() => window.sharedV2.close());
 await page.reload();
 await expect(page.locator("#ready")).toHaveText("Ready");
 expect(await readPeers()).toEqual(saved);

 await page.evaluate(async () => {
  const {a, sync} = window.sharedV2;
  a.core.undo();
  await sync();
 });
 for (const pane of ["a", "b"]) await expect(quote(pane).locator(splitBlock)).toHaveText("🙂");
 await page.evaluate(async () => {
  const {a, sync} = window.sharedV2;
  a.core.redo();
  await sync();
 });
 await expectLifted();
 expect((await readPeers()).map(peer => peer.document)).toEqual(saved.map(peer => peer.document));
 expect(await page.evaluate(() => window.sharedV2.errors)).toEqual([]);
});

test("shared V2 rich clipboard rekeys nested tasks and retains selective history after peer admission",async({page})=>{
 await ready(page);const result=await page.evaluate(async()=>{const t=window.sharedV2,e=t.a,send=(kind,source=new DataTransfer())=>{const event=new ClipboardEvent(kind,{clipboardData:source,bubbles:true,cancelable:true});if(event.clipboardData!==source)for(const flavor of source.types)event.clipboardData.setData(flavor,source.getData(flavor));e.surface.dispatchEvent(event);return event.clipboardData;};e.select({kind:"node",block:"tasks"});e.focus();const transfer=send("copy");e.select(t.range("tail",3));e.focus();const before=e.view().documentJson,depth=e.view().undoDepth;send("paste",transfer);const after=e.view().documentJson,ids=[...e.surface.querySelectorAll("[data-rich-block]")].map(n=>n.dataset.richBlock);await t.sync();e.core.undo();const undo=e.view().documentJson===before;e.core.redo();return {groups:e.view().undoDepth-depth,unique:new Set(ids).size===ids.length,undo,redo:e.view().documentJson===after,taskLists:e.surface.querySelectorAll("[data-task-list]").length,errors:t.errors};});expect(result).toEqual({groups:1,unique:true,undo:true,redo:true,taskLists:4,errors:[]});
});
test("shared task image paste persists real bytes and exact native history across durable reload",async({page})=>{
 await ready(page);await page.evaluate(async()=>{const t=window.sharedV2;t.a.select(t.range("task-a-head",2));t.a.focus();const canvas=document.createElement("canvas");canvas.width=1;canvas.height=1;canvas.getContext("2d").fillRect(0,0,1,1);const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png")),event=new ClipboardEvent("paste",{clipboardData:new DataTransfer(),bubbles:true,cancelable:true});event.clipboardData.items.add(new File([blob],"pixel.png",{type:"image/png"}));t.a.surface.dispatchEvent(event);});const image=page.locator('#a [data-rich-task="task-a"] figure img');await expect(image).toHaveCount(1);await expect.poll(()=>image.evaluate(i=>i.naturalWidth)).toBe(1);
 const saved=await page.evaluate(async()=>{const t=window.sharedV2;await t.sync();t.b.refreshAssets();return t.close();});await page.reload();await expect(page.locator("#ready")).toHaveText("Ready");expect(await page.evaluate(()=>({checkpoint:window.sharedV2.a.checkpointJson(),document:window.sharedV2.a.view().documentJson}))).toEqual(saved);for(const pane of ["a","b"])await expect.poll(()=>page.locator(`#${pane} [data-rich-task="task-a"] figure img`).evaluate(i=>i.naturalWidth)).toBe(1);await page.evaluate(()=>window.sharedV2.a.core.undo());await expect(page.locator('#a [data-rich-task="task-a"] figure')).toHaveCount(0);await page.evaluate(()=>window.sharedV2.a.core.redo());await expect.poll(()=>image.evaluate(i=>i.naturalWidth)).toBe(1);expect(await page.evaluate(()=>window.sharedV2.errors)).toEqual([]);
});

test("shared Image from URL keeps peer edits and reopens the exact image Redo branch",async({page})=>{
 await ready(page,"/shared-structural.html?image-url=1");
 const url="https://images.example.test/shared-chart.png",alt="Shared green chart";
 const png=Buffer.from(await page.evaluate(async()=>{
  const canvas=document.createElement("canvas");
  canvas.width=3;canvas.height=2;
  const context=canvas.getContext("2d");context.fillStyle="seagreen";context.fillRect(0,0,3,2);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
  return Array.from(new Uint8Array(await blob.arrayBuffer()));
 }));
 const hash=createHash("sha256").update(png).digest("hex");
 const held=Promise.withResolvers();
 const requests=[];
 await page.route(url,async route=>{
  requests.push(route.request().url());
  await held.promise;
  await route.fulfill({headers:{"access-control-allow-origin":"*"},contentType:"image/png",body:png});
 });
 const status=page.locator('#a [data-shared-image-url-status][role="status"]');
 const checkpoints=()=>page.evaluate(()=>[window.sharedV2.a,window.sharedV2.b].map(editor=>editor.checkpointJson()));
 const image=pane=>page.locator(`#${pane}`).getByRole("img",{name:alt,exact:true});
 const undoDepth=await page.evaluate(()=>{
  const {a,range}=window.sharedV2;
  a.select(range("intro",1));a.focus();
  return a.view().undoDepth;
 });
 let peerDocument;
 try{
  await page.locator('#a [data-shared-control="image-url"] summary').click();
  await page.locator('#a [data-shared-field="image-url-url"]').fill(url);
  await page.locator('#a [data-shared-field="image-url-alt"]').fill(alt);
  await page.locator(action("image-url")).click();
  await expect(status).toHaveText("Loading image…");
  await expect.poll(()=>requests.length).toBe(1);
  peerDocument=await page.evaluate(async()=>{
   const {a,b,sync}=window.sharedV2;
   b.core.dispatch({commands:[{kind:"insert_text",data:{block:"tail",offset:0,text:"Peer edit "}}]});
   await sync();
   return a.view().documentJson;
  });
  await expect(status).toHaveText("Loading image…");
  await expect(image("a")).toHaveCount(0);
 }finally{held.resolve();}
 await expect(status).toHaveText("Image inserted.");
 const inserted=await page.evaluate(async()=>{
  const {a,b,sync}=window.sharedV2;
  await sync();b.refreshAssets();
  return {document:a.view().documentJson,undoDepth:a.view().undoDepth};
 });
 expect(inserted.undoDepth).toBe(undoDepth+1);
 expect(inserted.document).toContain(`sha256:${hash}`);
 expect(inserted.document).not.toContain(url);
 await expect(image("a")).toBeVisible();
 await expect(image("b")).toBeVisible();

 await page.evaluate(async()=>{const {a,sync}=window.sharedV2;a.core.undo();await sync();});
 expect(await page.evaluate(()=>window.sharedV2.a.view().documentJson)).toBe(peerDocument);
 const saved=await checkpoints();
 await page.evaluate(()=>window.sharedV2.close());
 await page.reload();
 await expect(page.locator("#ready")).toHaveText("Ready");
 expect(await checkpoints()).toEqual(saved);
 await page.evaluate(async()=>{const {a,b,sync}=window.sharedV2;a.core.redo();await sync();b.refreshAssets();});
 expect(await page.evaluate(()=>window.sharedV2.a.view().documentJson)).toBe(inserted.document);
 for(const pane of ["a","b"]){
  await expect.poll(()=>image(pane).evaluate(element=>[element.naturalWidth,element.naturalHeight])).toEqual([3,2]);
  const bytes=await image(pane).evaluate(async element=>Array.from(new Uint8Array(await (await fetch(element.currentSrc)).arrayBuffer())));
  expect(createHash("sha256").update(Buffer.from(bytes)).digest("hex")).toBe(hash);
 }
 expect(requests).toEqual([url]);
 expect(await page.evaluate(()=>window.sharedV2.errors)).toEqual([]);
});

test("shared V2 durable storage never reopens as V1 and failed selection preserves its saved journal",async({page})=>{
 await ready(page);const result=await page.evaluate(async()=>{const t=window.sharedV2;t.a.core.dispatch({commands:[{kind:"set_task_checked",data:{block:"task-b",checked:true}}]});await t.a.flush();const checkpoint=t.a.checkpointJson();await t.a.close();let rejected=false;try{await t.openSharedEditor({...t.options,richLanguage:1,configuration:undefined,host:document.querySelector("#a")});}catch{rejected=true;}const reopened=await t.openSharedEditor({...t.options,host:document.querySelector("#a")});const exact=reopened.checkpointJson()===checkpoint;await reopened.close();return {rejected,exact,errors:t.errors};});expect(result).toEqual({rejected:true,exact:true,errors:[]});
});
test("shared task widgets never route native navigation into a retained grid selection",async({page})=>{
 await ready(page);const before=await page.evaluate(()=>{const e=window.sharedV2.a,cell=e.view().tables[0].cells[0].base;e.select({kind:"grid",anchor:cell,focus:cell});e.surface.querySelector('[data-task-check="task-a"]').focus();return {document:e.view().documentJson,selection:e.view().selection,depth:e.view().undoDepth};});
 for(const key of ["ArrowRight","Backspace","Delete","Tab"]){await page.keyboard.press(key);expect(await page.evaluate(()=>{const e=window.sharedV2.a;return {document:e.view().documentJson,selection:e.view().selection,depth:e.view().undoDepth};})).toEqual(before);}
 await page.locator('#a [data-task-check="task-a"]').click();await expect(page.locator('#a [data-task-check="task-a"]')).not.toBeChecked();await page.keyboard.press("Meta+z");await expect(page.locator('#a [data-task-check="task-a"]')).toBeChecked();expect(await page.evaluate(()=>window.sharedV2.a.view().documentJson)).toBe(before.document);expect(await page.evaluate(()=>window.sharedV2.errors)).toEqual([]);
});
test("installed shared React V2 keeps one durable task history across rerender replacement and reload",async({page})=>{
 await ready(page,"/shared-structural-react.html");await page.evaluate(()=>{const t=window.sharedV2React,e=t.ref.current.getEditor();t.original=e;e.select(t.range("task-b-head",1));e.focus();});await page.keyboard.press("Tab");const checkpoint=await page.evaluate(async()=>{const e=window.sharedV2React.ref.current.getEditor();await e.flush();return e.checkpointJson();});
 await page.locator("#rerender").click();await expect(page.locator("#count")).toHaveText("1");expect(await page.evaluate(()=>({same:window.sharedV2React.original===window.sharedV2React.ref.current.getEditor(),checkpoint:window.sharedV2React.ref.current.checkpointJson()}))).toEqual({same:true,checkpoint});await page.locator("#reopen").click();await expect.poll(()=>page.evaluate(()=>window.sharedV2React.ready)).toBe(2);expect(await page.evaluate(()=>window.sharedV2React.ref.current.checkpointJson())).toBe(checkpoint);
 await page.reload();await expect(page.locator("#ready")).toHaveText("Ready");expect(await page.evaluate(()=>window.sharedV2React.ref.current.checkpointJson())).toBe(checkpoint);await page.evaluate(()=>window.sharedV2React.ref.current.getEditor().core.undo());await expect(page.locator('[data-rich-block="tasks"] > [data-rich-task]')).toHaveCount(2);expect(await page.evaluate(()=>({errors:window.sharedV2React.errors,closeErrors:window.sharedV2React.closeErrors}))).toEqual({errors:[],closeErrors:[]});
});
