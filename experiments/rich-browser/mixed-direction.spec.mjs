import {test,expect} from "@playwright/test";
import {fileURLToPath} from "node:url";
import {rolldown} from "rolldown";
// Mixed-direction editing over the actual Rust/Wasm V4 owner (V1 catalog case mixed-direction-text-editing,
// docs/UI_LOCALIZATION.md "Mixed-direction text"): a right-to-left Arabic paragraph holding a Latin link, numerals and
// Arabic punctuation. Arrow keys and Shift+arrows use the browser's native visual caret movement; every resulting
// caret and range is published to Rust as the same logical range the DOM selection covers, so typing, Delete, Copy
// and formatting act on that logical range. Undo and the HTML round trip keep direction, code points and boundaries.
let interchange="";
test.beforeAll(async()=>{
 const bundle=await rolldown({input:fileURLToPath(new URL("../../packages/breditor-interchange/src/index.ts",import.meta.url)),platform:"browser",logLevel:"silent"});
 interchange=(await bundle.generate({format:"esm"})).output[0].code;await bundle.close();
});
const before="مرحبا ",link="Breditor",after=" عدد 123، نعم.",text=before+link+after;
const href="https://example.com/a";
test.beforeEach(async({page})=>{
 await page.route("**/interchange.js",route=>route.fulfill({status:200,contentType:"text/javascript; charset=utf-8",body:interchange}));
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async({before,link,after,href})=>{
  const api=await import("/rich.js"),{createRichInterchange}=await import("/interchange.js");
  const bootstrap=JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:9,schema:{name:"example/mixed-direction",version:4},extensions:[]});
  const run=(value,formats=[])=>({kind:"text",text:value,formats});
  const linked=[{type:"breditor-inline/link",properties:{"breditor-inline/href":href,"breditor-inline/new-window":false}}];
  const paragraph=(id,children,extra={})=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id,...extra},children});
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},
   children:[paragraph("r",[run(before),run(link,linked),run(after)],{"breditor/block-direction":2}),paragraph("tail",[run("Tail")])]};
  const profile=api.compileStandardRichProfileV4(window.rich.wasm,bootstrap),binding=profile.descriptor();
  const open=json=>profile.createEditor(json);
  const core=open(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:canonical(root)}));
  const presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson());
  const host=document.createElement("main"),errors=[];host.style.cssText="width:520px;margin:40px;font:20px/1.6 sans-serif";document.body.prepend(host);
  const editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV4(core,presentation),onError:error=>errors.push(String(error))});
  const block=()=>host.querySelector('[data-rich-text="r"]');
  // The logical UTF-16 offset of a DOM point inside block r (text before it in document order).
  const logical=(node,offset)=>{const range=document.createRange();range.setStart(block(),0);range.setEnd(node,offset);return range.toString().length;};
  const dom=()=>{const s=getSelection();if(!s.rangeCount||!block().contains(s.anchorNode)||!block().contains(s.focusNode))return null;return [logical(s.anchorNode,s.anchorOffset),logical(s.focusNode,s.focusOffset)];};
  const model=()=>{const s=core.view().selection;return s?.kind==="text"&&s.anchor.block==="r"&&s.focus.block==="r"?[Number(s.anchor.offset),Number(s.focus.offset)]:null;};
  const runs=()=>JSON.parse(core.documentJson()).root.children[0].children.map(r=>[r.text,r.formats.map(f=>f.type.split("/").pop()).sort().join("+")]);
  const caret=offset=>editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block:"r",offset:String(offset),affinity:"after"},focus:{block:"r",offset:String(offset),affinity:"after"}}});
  window.bidi={api,core,editor,host,errors,dom,model,runs,caret,open,profile,createRichInterchange};
 },{before,link,after,href});
});
// The editor publishes a native caret move to Rust asynchronously (selectionchange); wait until both agree.
async function settled(page){
 await expect.poll(()=>page.evaluate(()=>{const d=window.bidi.dom(),m=window.bidi.model();return d!==null&&m!==null&&d[0]===m[0]&&d[1]===m[1];})).toBe(true);
 return page.evaluate(()=>window.bidi.model());
}
async function focusAt(page,offset){
 await page.evaluate(offset=>{window.bidi.caret(offset);window.bidi.editor.focus();},offset);
 return settled(page);
}

test("the paragraph renders right to left with the Latin link isolated in its own run",async({page})=>{
 const facts=await page.evaluate(()=>{const b=window.bidi.host.querySelector('[data-rich-text="r"]'),a=b.querySelector("a.breditor-link");
  return {direction:getComputedStyle(b).direction,text:b.textContent,link:a?.textContent,href:a?.getAttribute("href"),runs:window.bidi.runs()};});
 expect(facts).toEqual({direction:"rtl",text,link,href,runs:[[before,""],[link,"link"],[after,""]]});
});

test("arrow keys move visually; every caret Rust receives is the logical DOM caret and typing lands there",async({page})=>{
 const visited=new Set([await focusAt(page,0)].map(([,focus])=>focus));
 let last=0;
 // ArrowLeft in a right-to-left paragraph walks from the logical start toward the logical end (visually leftward),
 // crossing the embedded left-to-right link and the numerals in the browser's own visual order.
 for(let step=0;step<text.length+8;step++){
  await page.keyboard.press("ArrowLeft");
  const [anchor,focus]=await settled(page);
  expect(anchor).toBe(focus);expect(focus).toBeGreaterThanOrEqual(0);expect(focus).toBeLessThanOrEqual(text.length);
  visited.add(focus);last=focus;
  if(focus===text.length)break;
 }
 // The walk reaches the logical end of the paragraph. Nearly every logical caret position is visited on the way: a
 // browser may treat a position at a direction boundary as the same visual place as its neighbour (Firefox skips
 // the far edge of the link and of the numerals), and no step produced an offset outside the text.
 expect(last).toBe(text.length);
 expect(visited.size).toBeGreaterThanOrEqual(text.length-2);
 // An edit targets the caret Rust holds: type at the current caret and compare against the logical string.
 const at=last;
 await page.keyboard.type("X");
 await expect.poll(()=>page.evaluate(()=>window.bidi.runs().map(([value])=>value).join(""))).toBe(text.slice(0,at)+"X"+text.slice(at));
 expect(await page.evaluate(()=>window.bidi.errors)).toEqual([]);
});

test("Shift+arrows extend across the direction boundary; Copy and Delete use the logical range",async({page})=>{
 // Start inside the Arabic run, just before the link, and extend toward the link. Chromium and WebKit extend in
 // visual order (ArrowLeft goes logically forward in right-to-left text); Firefox extends selections logically by
 // default, so the key that grows the range toward the link is found first.
 const origin=before.length-2;let range=[origin,origin];
 for(const key of ["Shift+ArrowLeft","Shift+ArrowRight"]){
  range=await focusAt(page,origin);
  for(let step=0;step<12&&Math.max(...range)<=before.length;step++){await page.keyboard.press(key);range=await settled(page);if(Math.max(...range)===origin&&Math.min(...range)<origin)break;}
  if(Math.max(...range)>before.length)break;
 }
 const [start,end]=[Math.min(...range),Math.max(...range)];
 expect(start).toBeLessThan(before.length);expect(end).toBeGreaterThan(before.length);
 const copied=await page.evaluate(()=>window.bidi.core.clipboard()?.plainText??null);
 // The copied text is the logical substring: Arabic first, then the Latin link, in storage order.
 expect(copied).toBe(text.slice(start,end));
 await page.keyboard.press("Delete");
 await expect.poll(()=>page.evaluate(()=>window.bidi.runs().map(([value])=>value).join(""))).toBe(text.slice(0,start)+text.slice(end));
 // The unselected part of the link keeps its link; the rest of the paragraph is untouched.
 const runs=await page.evaluate(()=>window.bidi.runs());
 const remainingLink=runs.filter(([,formats])=>formats==="link").map(([value])=>value).join("");
 expect(remainingLink).toBe(link.slice(Math.min(link.length,end-before.length)));
 if(end<=before.length+link.length)expect(runs.at(-1)).toEqual([after,""]);
 await page.keyboard.press(process.platform==="darwin"?"Meta+z":"Control+z");
 await expect.poll(()=>page.evaluate(()=>window.bidi.runs())).toEqual([[before,""],[link,"link"],[after,""]]);
 expect(await page.evaluate(()=>window.bidi.errors)).toEqual([]);
});

test("bold across the direction boundary formats exactly the logical range; Undo and HTML round trip keep it",async({page,browserName})=>{
 const modifier=browserName==="webkit"||process.platform==="darwin"?"Meta":"Control";
 // A range from inside the Arabic run to the logical end: Arabic, the Latin link, numerals and punctuation. (Native
 // Shift+End is platform-specific: on macOS it extends to the end of the document, so the range is set directly.)
 await page.evaluate(length=>{const t=window.bidi;t.editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block:"r",offset:"3",affinity:"after"},focus:{block:"r",offset:String(length),affinity:"after"}}});t.editor.focus();},text.length);
 expect(await settled(page)).toEqual([3,text.length]);
 await page.keyboard.press(`${modifier}+b`);
 const bold=[[before.slice(0,3),""],[before.slice(3),"strong"],[link,"link+strong"],[after,"strong"]];
 await expect.poll(()=>page.evaluate(()=>window.bidi.runs())).toEqual(bold);
 await expect(page.locator('[data-rich-text="r"] a.breditor-link')).toHaveText(link);
 // HTML export keeps the block direction, the code points and the run boundaries; re-import restores them.
 const round=await page.evaluate(()=>{const t=window.bidi,adapter=t.createRichInterchange(t.core);
  t.editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block:"r",offset:"0",affinity:"after"},focus:{block:"tail",offset:"4",affinity:"after"}}});
  const exported=adapter.exportHtml(t.core.clipboard().structuredJson);if(!exported.ok)return {error:exported.error};
  const back=adapter.importHtml(exported.value);if(!back.ok)return {error:back.error};
  const first=JSON.parse(back.value.structuredJson).document.root.children[0];
  return {html:exported.value,direction:first.properties["breditor/block-direction"]??null,runs:first.children.map(r=>[r.text,r.formats.map(f=>f.type.split("/").pop()).sort().join("+")])};});
 expect(round.error).toBeUndefined();
 expect(round.html).toMatch(/<p[^>]*direction:rtl/);
 expect(round.html).toContain(after.trim());expect(round.html).toContain(`href="${href}"`);
 expect(round).toMatchObject({direction:2,runs:bold});
 await page.evaluate(()=>window.bidi.editor.focus());
 await page.keyboard.press(`${modifier}+z`);
 await expect.poll(()=>page.evaluate(()=>window.bidi.runs())).toEqual([[before,""],[link,"link"],[after,""]]);
 expect(await page.evaluate(()=>window.bidi.errors)).toEqual([]);
});
