import {test,expect} from "@playwright/test";
import {chromiumCdpTag} from "../../scripts/browser-spec-scope.mjs";
import {mountAtoms,errors} from "./atom-caret-support.mjs";
// Simulated OS input on a selected atom (owner decision 2026-12-12: simulated input in Chromium, Firefox and WebKit
// on macOS qualifies; real dictation, mobile keyboards and Windows IME are a release-candidate check in
// docs/V1_RELEASE_PLAN.md). The committed text replaces the atom with one paragraph, as a first key does, in one
// Undo step; a cancelled composition leaves the atom; a trailing Safari insertFromComposition is not inserted twice.
const blocks=page=>page.evaluate(()=>JSON.parse(window.atoms.editor.view().documentJson).root.children.map(node=>node.type==="breditor/paragraph"?node.children.map(child=>child.text??"").join(""):node.type.slice(9)));
const mount=async(page,atom)=>{
 await mountAtoms(page,["p:a:Before",`${atom}:x`,"p:b:After"],{kind:"node",block:"x"});
 await page.evaluate(()=>window.atoms.editor.focus());
 return page.evaluate(()=>({doc:window.atoms.editor.view().documentJson,depth:window.atoms.editor.view().undoDepth}));
};
const settle=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
const compose=(page,committed,{trailing=false}={})=>page.evaluate(({committed,trailing})=>{
 const s=window.atoms.editor.surface;
 s.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true,data:""}));
 for(const data of [committed.slice(0,1),committed]){
  s.dispatchEvent(new CompositionEvent("compositionupdate",{bubbles:true,data}));
  s.dispatchEvent(new InputEvent("beforeinput",{bubbles:true,cancelable:false,isComposing:true,inputType:"insertCompositionText",data}));
 }
 s.dispatchEvent(new CompositionEvent("compositionend",{bubbles:true,data:committed}));
 // Safari follows compositionend with a non-composing insertFromComposition for the same text.
 if(trailing)s.dispatchEvent(new InputEvent("beforeinput",{bubbles:true,cancelable:true,inputType:"insertFromComposition",data:committed}));
},{committed,trailing});
const undoTo=async(page,before)=>{
 await page.evaluate(()=>window.atoms.editor.execute({kind:"undo"}));
 expect(await page.evaluate(()=>window.atoms.editor.view().documentJson)).toBe(before.doc);
 expect(await page.evaluate(()=>window.atoms.editor.view().undoDepth)).toBe(before.depth);
};
for(const atom of ["rule","image"]){
 test(`${atom}: an IME composition commit replaces the selected atom in one Undo step`,async({page})=>{
  const before=await mount(page,atom);
  await compose(page,"日本",{trailing:true});await settle(page);
  expect(await blocks(page)).toEqual(["Before","日本","After"]);
  await undoTo(page,before);expect(await errors(page)).toEqual([]);
 });
 test(`${atom}: a cancelled composition leaves the selected atom`,async({page})=>{
  const before=await mount(page,atom);
  await compose(page,"");await settle(page);
  expect(await page.evaluate(()=>window.atoms.editor.view().documentJson)).toBe(before.doc);
  expect(await page.evaluate(()=>window.atoms.editor.view().selection)).toEqual({kind:"node",block:"x"});
  expect(await errors(page)).toEqual([]);
 });
 test(`${atom}: dictation (insertReplacementText) and the emoji panel or a soft keyboard (insertText) replace it`,async({page})=>{
  const before=await mount(page,atom);
  await page.evaluate(()=>window.atoms.editor.surface.dispatchEvent(new InputEvent("beforeinput",{bubbles:true,cancelable:true,inputType:"insertReplacementText",data:"dictated words"})));
  expect(await blocks(page)).toEqual(["Before","dictated words","After"]);
  await undoTo(page,before);
  // The native range around the atom is restored with the next frame; real input never arrives sooner.
  await page.evaluate(()=>window.atoms.editor.execute({kind:"setSelection",selection:{kind:"node",block:"x"}},true));await settle(page);
  // Firefox delivers insertText as a whole composition, committed on the next frame.
  await page.keyboard.insertText("🙂");await settle(page);
  expect(await blocks(page)).toEqual(["Before","🙂","After"]);
  await undoTo(page,before);expect(await errors(page)).toEqual([]);
 });
}
// The iOS keyboard misses a letter whose keydown is cancelled, so there the letter arrives through beforeinput.
for(const [name,selection] of [["selected rule",{kind:"node",block:"x"}],["selected image",{kind:"node",block:"x"}],["gap",{kind:"gap",parent:{kind:"document"},before:"b"}]]){
 test(`iOS: the first letter typed at a ${name} reaches the keyboard and is inserted once`,async({page})=>{
  const atom=name==="selected image"?"image":"rule",type=async()=>{
   await mountAtoms(page,["p:a:Before",`${atom}:x`,...name==="gap"?["break:b"]:["p:b:After"]],selection,name==="gap"?{editor:{gapCursor:true}}:{});
   await page.evaluate(()=>{window.cancelled=[];window.atoms.editor.focus();window.addEventListener("keydown",event=>window.cancelled.push(event.defaultPrevented));});await settle(page);
   await page.keyboard.type("Hello");await settle(page);
   return page.evaluate(()=>window.cancelled);
  };
  const expected=name==="gap"?["Before","horizontal-rule","Hello","page-break"]:["Before","Hello","After"];
  expect((await type())[0]).toBe(true);expect(await blocks(page)).toEqual(expected);
  await page.addInitScript(()=>Object.defineProperty(Navigator.prototype,"platform",{get:()=>"iPhone"}));
  expect(await type()).toEqual([false,false,false,false,false]);expect(await blocks(page)).toEqual(expected);
  expect(await errors(page)).toEqual([]);
 });
}
test("iOS: a selected image's native range starts in an empty line that moves nothing and goes with the selection",async({page})=>{
 await page.addInitScript(()=>Object.defineProperty(Navigator.prototype,"platform",{get:()=>"iPhone"}));
 await mountAtoms(page,["p:a:Before","image:x","p:b:After"]);
 // Measured from the page, not the window: selecting an atom below the fold scrolls it into view.
 const top=()=>page.evaluate(()=>document.querySelector("figure").getBoundingClientRect().top+scrollY),before=await top();
 await page.evaluate(()=>{window.atoms.editor.focus();window.atoms.editor.execute({kind:"setSelection",selection:{kind:"node",block:"x"}},true);});await settle(page);
 const state=()=>page.evaluate(()=>{const range=getSelection().getRangeAt(0),inputs=document.querySelectorAll("[data-breditor-gap-input]");return {inputs:inputs.length,starts:!!inputs[0]?.contains(range.startContainer),image:range.intersectsNode(document.querySelector("figure img,figure")),collapsed:range.collapsed};});
 expect(await state()).toEqual({inputs:1,starts:true,image:true,collapsed:false});expect(await top()).toBe(before);
 await compose(page,"日本");await settle(page);expect(await blocks(page)).toEqual(["Before","日本","After"]);
 expect(await page.evaluate(()=>document.querySelectorAll("[data-breditor-gap-input]").length)).toBe(0);
 expect(await errors(page)).toEqual([]);
});
test("Chromium IME through the DevTools protocol replaces a selected rule",{tag:chromiumCdpTag},async({page})=>{
 const before=await mount(page,"rule");
 const cdp=await page.context().newCDPSession(page);
 await cdp.send("Input.imeSetComposition",{text:"に",selectionStart:1,selectionEnd:1});
 await cdp.send("Input.imeSetComposition",{text:"にほ",selectionStart:2,selectionEnd:2});
 await cdp.send("Input.insertText",{text:"日本"});await cdp.detach();await settle(page);
 expect(await blocks(page)).toEqual(["Before","日本","After"]);
 await page.keyboard.type("語");expect(await blocks(page)).toEqual(["Before","日本語","After"]);
 expect(await errors(page)).toEqual([]);
 for(let i=0;i<3&&await page.evaluate(()=>window.atoms.editor.view().undoDepth)>before.depth;i++)await page.evaluate(()=>window.atoms.editor.execute({kind:"undo"}));
 expect(await page.evaluate(()=>window.atoms.editor.view().documentJson)).toBe(before.doc);
});
