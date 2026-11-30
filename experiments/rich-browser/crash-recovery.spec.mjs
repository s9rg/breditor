import {test,expect} from "@playwright/test";
import {fileURLToPath} from "node:url";
import {rolldown} from "rolldown";
// Browser fault injection for the opt-in crash-restart watchdog (docs/CRASH_RECOVERY.md) on the real
// Rust/Wasm local owner. The SDK opening (`openLocalEditor` from packages/breditor-editor/src) is bundled
// against the same generated module the page initialized (/wasm.js), so the fault reaches the native owner
// the editor actually uses. No product hook exists: the test wraps the generated `BreditorRichEditor`
// class once, from the page, and then lets every later call run unchanged.
//  - poison: the next native `execute` runs with the owner's Rust pointer cut, so the generated Rust shim
//    itself refuses the call ("null pointer passed to rust"), as for an owner whose borrow an aborted call
//    left behind. The editor classifies it as `poisoned-owner`.
//  - trap: the next native `execute` calls a test-only inline Wasm export whose body is `unreachable`, so the
//    engine itself raises the `WebAssembly.RuntimeError` an aborting Rust panic surfaces as in the shipped
//    profile, at the same glue boundary.
let editorBundle="";
test.beforeAll(async()=>{
 const bundle=await rolldown({input:fileURLToPath(new URL("../../packages/breditor-editor/src/index.ts",import.meta.url)),platform:"browser",logLevel:"silent",external:["@breditor/experimental-rich-content/wasm"]});
 const {output}=await bundle.generate({format:"esm",codeSplitting:false,paths:{"@breditor/experimental-rich-content/wasm":"/wasm.js"}});await bundle.close();
 expect(output.length).toBe(1);editorBundle=output[0].code;
 expect(editorBundle).toContain("/wasm.js");
});

test.beforeEach(async({page})=>{
 await page.route("**/crash-editor.js",route=>route.fulfill({status:200,contentType:"text/javascript; charset=utf-8",body:editorBundle}));
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
});

/** Open a recoverable local editor in a fresh host; `maxRestarts` is the watchdog budget. */
async function open(page,maxRestarts){
 await page.evaluate(async maxRestarts=>{
  const {openLocalEditor}=await import("/crash-editor.js");
  const host=document.createElement("main");host.id="crash-host";host.style.cssText="max-width:640px";document.body.append(host);
  window.crash={events:[],hostErrors:[]};
  const record=kind=>diagnostic=>window.crash.events.push({kind,diagnostic:JSON.parse(JSON.stringify(diagnostic))});
  window.editor=await openLocalEditor({host,history:"typing-v1",initial:{kind:"empty"},onError:error=>window.crash.hostErrors.push(error?.name??typeof error),
   crashRecovery:{maxRestarts,onCrash:record("crash"),onRestarted:record("restarted"),onFailed:record("failed")}});
  // Test-only fault injection on the generated class the owner uses; it removes itself on first use.
  window.armFault=kind=>{
   // Test-only Wasm module equivalent to (module (func (export "trap") unreachable)).
   const {trap}=new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.of(
    0,97,115,109,1,0,0,0, 1,4,1,96,0,0, 3,2,1,0, 7,8,1,4,116,114,97,112,0,0, 10,5,1,3,0,0,11))).exports;
   const prototype=window.rich.wasm.BreditorRichEditor.prototype,execute=prototype.execute;
   prototype.execute=function(...args){
    prototype.execute=execute;
    if(kind==="trap")trap();
    this.__wbg_ptr=0;return execute.apply(this,args);
   };
  };
 },maxRestarts);
 return page.locator("#crash-host [contenteditable=true]").first();
}
const surfaceText=page=>page.evaluate(()=>window.editor.surface.innerText.replace(/\n+$/,""));
const recovery=page=>page.evaluate(()=>window.editor.recovery());
const events=page=>page.evaluate(()=>window.crash.events);
/** Press Undo until the surface reads `expected`; a slow runner may split one typing group in two. */
async function undoTo(page,expected,maxPresses=4){
 let text=await surfaceText(page);
 for(let press=0;press<maxPresses&&text!==expected;press++){
  const before=text;await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(()=>surfaceText(page)).not.toBe(before);text=await surfaceText(page);
 }
 expect(text).toBe(expected);
}

test("a poisoned owner on the typing path restarts from the kept checkpoint and keeps editing",async({page})=>{
 const surface=await open(page,3);
 await surface.click();await page.keyboard.type("Saved words");
 await expect.poll(()=>surfaceText(page)).toBe("Saved words");
 const kept=await page.evaluate(()=>window.editor.checkpointJson());
 await page.keyboard.type(" lost");
 await expect.poll(()=>surfaceText(page)).toBe("Saved words lost");
 expect(await recovery(page)).toMatchObject({phase:"running",restarts:0,checkpoint:"exact"});
 const lost=(await recovery(page)).editsSinceCheckpoint;expect(lost).toBeGreaterThan(0);
 await page.evaluate(()=>{window.crash.surface=window.editor.surface;window.armFault("poison");});
 await page.keyboard.type("x");
 await expect.poll(()=>events(page).then(list=>list.map(event=>event.kind))).toEqual(["crash","restarted"]);
 const [crash,restarted]=await events(page);
 expect(crash.diagnostic).toEqual({format:"breditor/crash-diagnostic",formatVersion:1,reason:"poisoned-owner",errorName:"Error",source:"input",restartsInWindow:0,editsLost:lost,checkpoint:"exact"});
 expect(restarted.diagnostic).toEqual({...crash.diagnostic,restarts:1});
 // Diagnostics are content-free.
 expect(JSON.stringify(await events(page))).not.toMatch(/Saved|lost|words/);
 expect(await page.evaluate(()=>window.crash.hostErrors)).toContain("Error");
 // Same host, fresh surface, input thawed, document exactly the kept checkpoint.
 const host=page.locator("#crash-host");
 await expect(host).not.toHaveAttribute("data-breditor-recovery");await expect(host).not.toHaveAttribute("inert");await expect(host).not.toHaveAttribute("aria-busy");
 expect(await page.evaluate(()=>window.editor.surface!==window.crash.surface&&window.crash.surface.isConnected===false&&document.querySelector("#crash-host").contains(window.editor.surface))).toBe(true);
 expect(await recovery(page)).toEqual({phase:"running",restarts:1,editsSinceCheckpoint:0,checkpoint:"exact"});
 expect(await surfaceText(page)).toBe("Saved words");
 expect(await page.evaluate(()=>window.editor.keptCheckpointJson())).toBe(kept);
 expect(await page.evaluate(()=>window.editor.checkpointJson())).toBe(kept);
 // Focus was in the host, so the new surface has it and typing continues on the fresh owner.
 expect(await page.evaluate(()=>document.querySelector("#crash-host").contains(document.activeElement))).toBe(true);
 // The caret is the checkpoint's (the end of the kept text), in the model and in the DOM.
 expect(await page.evaluate(()=>{const view=window.editor.view().selection,native=getSelection();return {model:[view.kind,view.anchor.offset,view.focus.offset],native:[native.anchorNode?.textContent,native.anchorOffset,native.isCollapsed]};})).toEqual({model:["text","11","11"],native:["Saved words",11,true]});
 await page.keyboard.type(" again");
 await expect.poll(()=>surfaceText(page)).toBe("Saved words again");
 expect((await recovery(page)).editsSinceCheckpoint).toBeGreaterThan(0);
 expect(await page.evaluate(()=>window.editor.checkpointJson())).not.toBe(kept);
 // Undo history came back with the checkpoint: Undo removes the new typing, then the restored typing.
 await undoTo(page,"Saved words");
 await undoTo(page,"");
 expect((await events(page)).length).toBe(2);
});

test("a Wasm trap on an API call is rethrown, then the owner restarts from the kept checkpoint",async({page})=>{
 const surface=await open(page,3);
 await surface.click();await page.keyboard.type("Checkpointed");
 await expect.poll(()=>surfaceText(page)).toBe("Checkpointed");
 const kept=await page.evaluate(()=>window.editor.checkpointJson());
 await page.keyboard.type(" tail");
 await expect.poll(()=>surfaceText(page)).toBe("Checkpointed tail");
 const thrown=await page.evaluate(()=>{
  window.armFault("trap");
  try{window.editor.execute({kind:"insertTypingText",data:{text:"!",clockMs:"1"}});return "returned";}
  catch(error){return {name:error.name,trap:error instanceof WebAssembly.RuntimeError,frozen:document.querySelector("#crash-host").getAttribute("data-breditor-recovery")};}
 });
 expect(thrown).toEqual({name:"RuntimeError",trap:true,frozen:"restarting"});
 await expect.poll(()=>events(page).then(list=>list.map(event=>event.kind))).toEqual(["crash","restarted"]);
 expect((await events(page))[0].diagnostic).toMatchObject({reason:"wasm-trap",errorName:"RuntimeError",source:"api",checkpoint:"exact"});
 expect(await page.evaluate(()=>window.crash.hostErrors)).toEqual([]);
 expect(await surfaceText(page)).toBe("Checkpointed");
 expect(await page.evaluate(()=>window.editor.checkpointJson())).toBe(kept);
 // The editor object is the same and accepts commands and keyboard input on the fresh owner.
 expect(["typing","content"]).toContain(await page.evaluate(()=>window.editor.execute({kind:"insertTypingText",data:{text:"!",clockMs:"2"}})));
 await expect.poll(()=>surfaceText(page)).toBe("Checkpointed!");
 await page.locator("#crash-host [contenteditable=true]").first().click();await page.keyboard.press("End");await page.keyboard.type(" more");
 await expect.poll(()=>surfaceText(page)).toBe("Checkpointed! more");
});

test("with no restart budget the crash ends frozen and read-only with the kept checkpoint readable",async({page})=>{
 const surface=await open(page,0);
 await surface.click();await page.keyboard.type("Durable");
 await expect.poll(()=>surfaceText(page)).toBe("Durable");
 const kept=await page.evaluate(()=>window.editor.checkpointJson());
 await page.evaluate(()=>window.armFault("trap"));
 await page.keyboard.type("x");
 await expect.poll(()=>events(page).then(list=>list.map(event=>event.kind))).toEqual(["crash","failed"]);
 expect((await events(page))[1].diagnostic).toMatchObject({reason:"wasm-trap",source:"input",failure:"budget"});
 const host=page.locator("#crash-host");
 await expect(host).toHaveAttribute("data-breditor-recovery","failed");await expect(host).toHaveAttribute("inert","");
 expect(await page.evaluate(()=>{try{window.editor.view();return "read";}catch(error){return `${error.name}:${error.code}`;}})).toBe("CrashRecoveryError:failed");
 expect(await recovery(page)).toMatchObject({phase:"failed",restarts:0});
 expect(await page.evaluate(()=>window.editor.keptCheckpointJson())).toBe(kept);
 await page.evaluate(()=>window.editor.dispose());
 await expect(host).not.toHaveAttribute("data-breditor-recovery");await expect(host).not.toHaveAttribute("inert");await expect(host).not.toHaveAttribute("aria-busy");
});
