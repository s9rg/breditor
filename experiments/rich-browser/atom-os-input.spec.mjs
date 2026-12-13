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
