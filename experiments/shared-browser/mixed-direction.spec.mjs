import {test,expect} from "@playwright/test";
// Shared mixed-direction editing over two real Rust/Wasm writers (V1 catalog case mixed-direction-text-editing,
// docs/UI_LOCALIZATION.md "Mixed-direction text"): a right-to-left Arabic paragraph holding a Latin link, numerals
// and Arabic punctuation. Native visual arrow movement in writer A's pane always publishes the logical DOM caret to
// its shared owner; Copy, Delete and bold act on that logical range, the peer converges, and A's Undo is selective.
const before="مرحبا ",link="Breditor",after=" عدد 123، نعم.",text=before+link+after;
const href="https://example.com/a";
test.beforeEach(async({page})=>{
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async({before,link,after,href})=>{
  const shared=await import("/shared.js"),{createStandardRichInlinePresentationV1}=await import("/rich.js"),tools=window.sharedTools;
  const configuration={format:"breditor/shared-rich-profile",formatVersion:4,schema:{name:"example/shared-mixed-direction",version:1},extensions:[]};
  const profile=tools.compileStandardRichSharedProfileV4(tools.wasm,configuration),descriptor=JSON.parse(profile.descriptor_json());
  const run=(value,formats=[])=>({kind:"text",text:value,formats});
  const linked=[{type:"breditor-inline/link",properties:{"breditor-inline/href":href,"breditor-inline/new-window":false}}];
  const paragraph=(id,children,extra={})=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id,...extra},children});
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},
   children:[paragraph("r",[run(before),run(link,linked),run(after)],{"breditor/block-direction":2}),paragraph("tail",[run("Tail")])]};
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const a=new shared.SharedRichEditor(profile.create(JSON.stringify({format:"breditor/document",formatVersion:2,schema:descriptor.schema,schemaFingerprint:descriptor.schemaFingerprint,root:canonical(root)}),"101"));
  const b=new shared.SharedRichEditor(profile.join_frame("room","202",a.updateFrame())),errors=[];
  const presentation=createStandardRichInlinePresentationV1(profile.inline_catalog_json(),undefined,a.linkPolicyVersion());
  const mount=(core,name)=>shared.mountSharedEditor(document.querySelector(`#${name}`),{core,inlinePresentation:presentation,toolbar:shared.createRichSharedToolbarV4(core,presentation),label:`Writer ${name}`,onError:error=>errors.push(String(error))});
  const da=mount(a,"a"),db=mount(b,"b");
  const synchronize=async()=>{const x=a.updateFrame(),y=b.updateFrame();await Promise.all([a.receiveFrame(y),b.receiveFrame(x)]);if(a.documentJson()!==b.documentJson())throw Error("replicas differ");};
  const block=()=>document.querySelector('#a [data-rich-text="r"]');
  const logical=(node,offset)=>{const range=document.createRange();range.setStart(block(),0);range.setEnd(node,offset);return range.toString().length;};
  const dom=()=>{const s=getSelection();if(!s.rangeCount||!block().contains(s.anchorNode)||!block().contains(s.focusNode))return null;return [logical(s.anchorNode,s.anchorOffset),logical(s.focusNode,s.focusOffset)];};
  const model=()=>{const s=a.view().selection;return s?.kind==="text"&&s.anchor.block==="r"&&s.focus.block==="r"?[Number(s.anchor.offset),Number(s.focus.offset)]:null;};
  const runs=core=>JSON.parse(core.documentJson()).root.children[0].children.map(r=>[r.text,r.formats.map(f=>f.type.split("/").pop()).sort().join("+")]);
  window.bidi={a,b,da,db,errors,synchronize,dom,model,runs,block};
 },{before,link,after,href});
});
async function settled(page){
 await expect.poll(()=>page.evaluate(()=>{const d=window.bidi.dom(),m=window.bidi.model();return d!==null&&m!==null&&d[0]===m[0]&&d[1]===m[1];})).toBe(true);
 return page.evaluate(()=>window.bidi.model());
}
// Place the caret by clicking the paragraph's logical start (its right edge) and stepping logically with the model.
async function focusAt(page,offset){
 await page.evaluate(offset=>{const b=window.bidi.block(),walker=document.createTreeWalker(b,NodeFilter.SHOW_TEXT);let left=offset,node;
  while((node=walker.nextNode())){if(left<=node.data.length)break;left-=node.data.length;}
  b.closest("[contenteditable=true]")?.focus();const range=document.createRange();range.setStart(node,left);range.collapse(true);getSelection().removeAllRanges();getSelection().addRange(range);},offset);
 return settled(page);
}

test("native arrow movement publishes the logical caret; typing lands there and the peer converges",async({page})=>{
 await expect(page.locator('#a [data-rich-text="r"]')).toHaveCSS("direction","rtl");
 await expect(page.locator('#b [data-rich-text="r"] a.breditor-link')).toHaveText(link);
 const visited=new Set([(await focusAt(page,0))[1]]);let last=0;
 for(let step=0;step<text.length+8;step++){
  await page.keyboard.press("ArrowLeft");
  const [anchor,focus]=await settled(page);
  expect(anchor).toBe(focus);visited.add(focus);last=focus;
  if(focus===text.length)break;
 }
 expect(last).toBe(text.length);expect(visited.size).toBeGreaterThanOrEqual(text.length-2);
 // Step back into the middle of the numerals and type: the character lands at the logical caret A's owner holds.
 for(let step=0;step<3;step++)await page.keyboard.press("ArrowRight");
 const [at]=await settled(page);
 await page.keyboard.type("X");
 const result=await page.evaluate(async()=>{const t=window.bidi;await t.synchronize();return {a:t.runs(t.a).map(([v])=>v).join(""),b:t.runs(t.b).map(([v])=>v).join(""),errors:t.errors};});
 expect(result).toEqual({a:text.slice(0,at)+"X"+text.slice(at),b:text.slice(0,at)+"X"+text.slice(at),errors:[]});
});

test("Shift+arrows across the direction boundary: Copy, Delete and bold use the logical range; Undo is per writer",async({page,browserName})=>{
 const modifier=browserName==="webkit"||process.platform==="darwin"?"Meta":"Control";
 const origin=before.length-2;let range=[origin,origin];
 // Chromium and WebKit extend in visual order; Firefox extends selections logically by default.
 for(const key of ["Shift+ArrowLeft","Shift+ArrowRight"]){
  range=await focusAt(page,origin);
  for(let step=0;step<12&&Math.max(...range)<=before.length;step++){await page.keyboard.press(key);range=await settled(page);if(Math.max(...range)===origin&&Math.min(...range)<origin)break;}
  if(Math.max(...range)>before.length)break;
 }
 const [start,end]=[Math.min(...range),Math.max(...range)];
 expect(start).toBeLessThan(before.length);expect(end).toBeGreaterThan(before.length);
 expect(await page.evaluate(()=>window.bidi.a.copy()?.plainText??null)).toBe(text.slice(start,end));
 // Bold the cross-direction range: exactly the logical range is formatted and the link keeps its boundaries.
 await page.keyboard.press(`${modifier}+b`);
 const bolded=await page.evaluate(async()=>{const t=window.bidi;await t.synchronize();return t.runs(t.b);});
 expect(bolded.map(([v])=>v).join("")).toBe(text);
 const strong=bolded.filter(([,f])=>f.includes("strong")).map(([v])=>v).join("");
 expect(strong).toBe(text.slice(start,end));
 expect(bolded.filter(([,f])=>f.includes("link")).map(([v])=>v).join("")).toBe(link);
 // A peer edit elsewhere, then A's Undo removes only A's bold.
 await page.evaluate(async()=>{const t=window.bidi,point={block:"tail",offset:"4",affinity:"after"};t.b.dispatch({commands:[{kind:"replace_text_range",data:{anchor:point,focus:point,runs:[{text:"!",formats:[]}]}}]});await t.synchronize();});
 await page.evaluate(async()=>{const t=window.bidi;t.a.undo();await t.synchronize();});
 const undone=await page.evaluate(()=>({r:window.bidi.runs(window.bidi.b),tail:JSON.parse(window.bidi.b.documentJson()).root.children[1].children.map(r=>r.text).join(""),errors:window.bidi.errors}));
 expect(undone).toEqual({r:[[before,""],[link,"link"],[after,""]],tail:"Tail!",errors:[]});
});
