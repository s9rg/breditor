import {test,expect} from "@playwright/test";
import {chromiumCdpTag} from "../../scripts/browser-spec-scope.mjs";
import {mountAtoms,at,blocks,errors,node,press,settle} from "./atom-caret-support.mjs";
// Gap cursor (docs/RICH_GAP_CURSOR.md, slice 5): a selection between an atom and a neighbouring atom or the edge of
// its flow. Real keyboard and pointer input on a V4 Rust/Wasm owner with typing-v1 history.
const gaps={editor:{gapCursor:true}};
const gap=before=>({kind:"gap",parent:{kind:"document"},before});
const undo=page=>page.evaluate(()=>window.atoms.editor.execute({kind:"undo"}));
const redo=page=>page.evaluate(()=>window.atoms.editor.execute({kind:"redo"}));
const doc=page=>page.evaluate(()=>window.atoms.editor.view().documentJson);
const bar=page=>page.locator(".breditor-rich-gap-cursor");
async function mountAt(page,list,selection,options=gaps){
 await mountAtoms(page,list,selection,options);
 await page.evaluate(()=>window.atoms.editor.focus());await settle(page);
}

test("arrow keys walk through a run of atoms, stopping at each gap, and leave it at the text on either side",async({page})=>{
 await mountAt(page,["p:a:Before","rule:x","break:y","p:b:After"],node("x"));
 expect(await press(page,["ArrowDown","ArrowDown","ArrowDown"])).toEqual(["gap:y","node:y","b:0"]);
 expect(await press(page,["ArrowUp","ArrowUp","ArrowUp"])).toEqual(["node:y","gap:y","node:x"]);
 await expect(bar(page)).toBeHidden();
 expect(await errors(page)).toEqual([]);
});

test("a sole atom has a gap on each side; the bar shows only while a gap is selected",async({page})=>{
 await mountAt(page,["rule:x"],node("x"));
 expect(await press(page,["ArrowUp"])).toEqual(["gap:x"]);
 await expect(bar(page)).toBeVisible();
 expect(await press(page,["ArrowRight","ArrowRight"])).toEqual(["node:x","gap:end"]);
 expect(await press(page,["ArrowLeft"])).toEqual(["node:x"]);
 await expect(bar(page)).toBeHidden();
});

test("right to left: ArrowLeft moves forward through the gaps",async({page})=>{
 await mountAt(page,["rule:x","break:y"],node("x"),{...gaps,rtl:true});
 expect(await press(page,["ArrowLeft","ArrowLeft","ArrowRight"])).toEqual(["gap:y","node:y","gap:y"]);
});

test("typing at a gap creates a paragraph; with the typing after it, one Undo removes both and Redo restores them",async({page})=>{
 await mountAt(page,["rule:x","break:y"],gap("y"));
 const original=await doc(page);
 await page.keyboard.type("Hi there");await settle(page);
 expect(await blocks(page)).toEqual(["horizontal-rule","p:Hi there","page-break"]);
 expect((await at(page)).endsWith(":8")).toBe(true);
 await undo(page);await settle(page);
 expect(await doc(page)).toBe(original);
 await redo(page);await settle(page);
 expect(await blocks(page)).toEqual(["horizontal-rule","p:Hi there","page-break"]);
 expect(await errors(page)).toEqual([]);
});

test("Enter and Shift+Enter at a gap insert an empty paragraph with the caret in it",async({page})=>{
 for(const key of ["Enter","Shift+Enter"]){
  await mountAt(page,["rule:x"],gap(null));
  await page.keyboard.press(key);await settle(page);
  expect(await blocks(page)).toEqual(["horizontal-rule","p:"]);
  expect(await at(page)).toMatch(/^(?!gap:|node:).*:0$/);
 }
});

test("Backspace and Delete at a gap select the neighbouring atom and delete nothing",async({page})=>{
 await mountAt(page,["rule:x","break:y"],gap("y"));
 const original=await doc(page);
 expect(await press(page,["Backspace"])).toEqual(["node:x"]);
 await page.evaluate(selection=>window.atoms.editor.execute({kind:"setSelection",selection},true),gap("y"));await settle(page);
 expect(await press(page,["Delete"])).toEqual(["node:y"]);
 expect(await doc(page)).toBe(original);
});

test("a click in the band between two atoms selects that gap",async({page})=>{
 await mountAt(page,["rule:x","break:y"],null);
 const x=await page.locator("[data-rich-block='x']").first().boundingBox(),y=await page.locator("[data-rich-block='y']").first().boundingBox();
 await page.mouse.click(x.x+x.width/2,(x.y+x.height+y.y)/2);await settle(page);
 expect(await at(page)).toBe("gap:y");
 await expect(bar(page)).toBeVisible();
});

test("plain text pasted at a gap becomes one paragraph per line, in one Undo step",async({page})=>{
 await mountAt(page,["rule:x","break:y"],gap("y"));
 const original=await doc(page);
 await page.evaluate(()=>{const data=new DataTransfer();data.setData("text/plain","one\ntwo");const event=new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData:data});if(event.clipboardData!==data)event.clipboardData.setData("text/plain","one\ntwo");window.atoms.editor.surface.dispatchEvent(event);});
 await settle(page);
 expect(await blocks(page)).toEqual(["horizontal-rule","p:one","p:two","page-break"]);
 expect((await at(page)).endsWith(":3")).toBe(true);
 await undo(page);await settle(page);
 expect(await doc(page)).toBe(original);
 expect(await errors(page)).toEqual([]);
});

test("a composition at a gap inserts only its committed text; a cancelled one leaves the gap and the document unchanged",async({page})=>{
 const compose=(page,committed)=>page.evaluate(committed=>{
  const s=window.atoms.editor.surface;
  s.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true,data:""}));
  for(const data of ["k","ka"]){
   s.dispatchEvent(new CompositionEvent("compositionupdate",{bubbles:true,data}));
   s.dispatchEvent(new InputEvent("beforeinput",{bubbles:true,cancelable:false,isComposing:true,inputType:"insertCompositionText",data}));
  }
  s.dispatchEvent(new CompositionEvent("compositionend",{bubbles:true,data:committed}));
 },committed);
 await mountAt(page,["rule:x","break:y"],gap("y"));
 const original=await doc(page);
 await compose(page,"");await settle(page);
 expect(await doc(page)).toBe(original);
 expect(await at(page)).toBe("gap:y");
 await compose(page,"か");await settle(page);
 expect(await blocks(page)).toEqual(["horizontal-rule","p:か","page-break"]);
 await undo(page);await settle(page);
 expect(await doc(page)).toBe(original);
 expect(await errors(page)).toEqual([]);
});

test("Chromium IME through the DevTools protocol composes at a gap in the provisional input",{tag:chromiumCdpTag},async({page})=>{
 await mountAt(page,["rule:x","break:y"],gap("y"));
 await expect(page.locator("[data-breditor-gap-input]")).toHaveCount(1);
 const cdp=await page.context().newCDPSession(page);
 await cdp.send("Input.imeSetComposition",{text:"に",selectionStart:1,selectionEnd:1});
 await cdp.send("Input.imeSetComposition",{text:"日本",selectionStart:2,selectionEnd:2});
 await cdp.send("Input.insertText",{text:"日本"});await settle(page);
 expect(await blocks(page)).toEqual(["horizontal-rule","p:日本","page-break"]);
 await expect(page.locator("[data-breditor-gap-input]")).toHaveCount(0);
 expect(await errors(page)).toEqual([]);
});

test("read-only: arrows still stop at gaps but typing, Enter and paste change nothing",async({page})=>{
 await mountAt(page,["rule:x","break:y"],node("x"));
 await page.evaluate(()=>{window.atoms.editor.setReadOnly(true);window.atoms.editor.focus();});await settle(page);
 const original=await doc(page);
 expect(await press(page,["ArrowDown"])).toEqual(["gap:y"]);
 await page.keyboard.type("x");await page.keyboard.press("Enter");await settle(page);
 expect(await doc(page)).toBe(original);
 expect(await at(page)).toBe("gap:y");
});

test("without the option there are no gaps: arrows go from atom to atom as before",async({page})=>{
 await mountAt(page,["p:a:Before","rule:x","break:y","p:b:After"],node("x"),{});
 expect(await press(page,["ArrowDown"])).toEqual(["node:y"]);
 await expect(bar(page)).toHaveCount(0);
});

/** Select `block` [start, end) and return the selection's centre in the viewport. */
const selectText=(page,block,start,end)=>page.evaluate(([block,start,end])=>{
 const point=offset=>({block,offset:String(offset),affinity:"after"});
 window.atoms.editor.focus();window.atoms.editor.execute({kind:"setSelection",selection:{kind:"text",anchor:point(start),focus:point(end)}},true);
 const box=window.getSelection().getRangeAt(0).getBoundingClientRect();return {x:box.left+box.width/2,y:box.top+box.height/2};
},[block,start,end]);
/** The centre of the band between two rendered blocks. */
const between=(page,first,second)=>page.evaluate(([first,second])=>{
 const a=document.querySelector(`[data-rich-block="${first}"]`).getBoundingClientRect(),b=document.querySelector(`[data-rich-block="${second}"]`).getBoundingClientRect();
 return {x:a.left+a.width/2,y:(a.bottom+b.top)/2};
},[first,second]);
async function dragTo(page,from,to){
 await page.mouse.move(from.x,from.y);await page.mouse.down();
 // Chromium on macOS starts a text-selection drag only after the press is held (its text drag delay).
 await page.waitForTimeout(300);
 await page.mouse.move(from.x+8,from.y,{steps:3});
 await page.mouse.move(to.x,to.y,{steps:8});
}

test("dragging selected text onto a gap moves it into a new paragraph there, keeping its formats, in one Undo step",async({page})=>{
 await page.setViewportSize({width:1280,height:640});
 await mountAt(page,["p:a:Before","rule:x","break:y"],null);
 // "Bef" bold with the real shortcut, so the dragged range carries mixed formats.
 await selectText(page,"a",0,3);await page.keyboard.press("ControlOrMeta+b");await settle(page);
 // The toolbar can push the drop band below the viewport on Linux. Scroll the adjacent blocks
 // into view before measuring either end of the trusted drag.
 await page.locator('[data-rich-block="x"]').evaluate(rule=>rule.scrollIntoView({block:"center"}));
 const original=await doc(page),from=await selectText(page,"a",1,5),to=await between(page,"x","y");
 const {width,height}=page.viewportSize();
 for(const {x,y} of [from,to]){
  expect(x).toBeGreaterThan(0);expect(x).toBeLessThan(width);
  expect(y).toBeGreaterThan(0);expect(y).toBeLessThan(height);
 }
 await dragTo(page,from,to);
 await expect(bar(page)).toBeVisible();
 await page.mouse.up();await settle(page);
 // "Bef" is strong; "efor" leaves "Be" behind and keeps "ef" strong at the gap.
 expect(await blocks(page)).toEqual(["p:Be","horizontal-rule","p:efor","page-break"]);
 const moved=await page.evaluate(()=>JSON.parse(window.atoms.editor.view().documentJson).root.children[2]);
 expect(moved.type).toBe("breditor/paragraph");
 expect(moved.children.map(run=>[run.text,run.formats.length>0])).toEqual([["ef",true],["or",false]]);
 await undo(page);await settle(page);
 expect(await doc(page)).toBe(original);
 expect(await errors(page)).toEqual([]);
});
