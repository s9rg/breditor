import {test,expect} from "@playwright/test";
// Simulated OS input on a selected atom in the shared (collaborative) DOM editor over two real Rust/Wasm writers
// (owner decision 2026-12-12; real devices are a release-candidate check in docs/V1_RELEASE_PLAN.md). An IME commit,
// dictation and an emoji/soft-keyboard insertText replace the atom for both writers; a cancelled composition does not.
const LONG="alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike november oscar papa quebec romeo";
async function mount(page,blocks,options={}){
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async({blocks,options})=>{
  const {structureFixtureV4,paragraph,pageBreak,table}=await import("/v4-fixture-structure.mjs"),shared=window.sharedTools;
  const sorted=value=>Object.fromEntries(Object.entries(value).sort(([x],[y])=>x<y?-1:x>y?1:0));
  const element=(type,block,children=[],extra={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:sorted({"breditor/block-id":block,...extra}),children});
  const make=spec=>{const [kind,id,value]=spec.split(":");switch(kind){
   case "p":return paragraph(id,value);
   case "r":return element("paragraph",id,[{kind:"text",text:value,formats:[]}],{"breditor/block-direction":2});
   case "rule":return element("horizontal-rule",id);
   case "break":return pageBreak(id);
   case "image":return element("image",id,[paragraph(`${id}-cap`,"Caption")],{"breditor/image-id":`${id}-img`,"breditor/asset-id":`${id}-asset`,"breditor/asset-generation":"gen","breditor/decorative":false,"breditor/alt-text":"Chart"});
   case "table":return table(id);
   default:throw Error(`Unknown block ${spec}`);
  }};
  if(options.rtl)document.querySelector("#a").dir="rtl";
  if(options.width)document.querySelector("#a").style.width=`${options.width}px`;
  window.atoms=structureFixtureV4(shared,{children:blocks.map(make),editor:options.editor??{}});
 },{blocks,options});
}
const at=page=>page.evaluate(()=>{const s=window.atoms.a.view().selection;
 if(s?.kind==="node")return `node:${s.block}`;if(s?.kind!=="text")return String(s?.kind);
 return s.anchor.block===s.focus.block&&s.anchor.offset===s.focus.offset?`${s.focus.block}:${s.focus.offset}`:"range";});
const settle=page=>page.evaluate(()=>new Promise(resolve=>setTimeout(()=>requestAnimationFrame(()=>setTimeout(resolve,20)),0)));
async function press(page,keys){const out=[];for(const key of keys){await page.keyboard.press(key);await settle(page);out.push(await at(page));}return out;}
const caret=(block,offset=0)=>({kind:"text",anchor:{block,offset:String(offset),affinity:"after"},focus:{block,offset:String(offset),affinity:"after"}});
const focusAt=(page,selection)=>page.evaluate(selection=>{window.atoms.da.focus();window.atoms.da.select(selection);},selection);
const outcome=page=>page.evaluate(async()=>{const t=window.atoms;await t.synchronize();return {errors:t.errors,same:t.a.documentJson()===t.b.documentJson(),undo:t.a.view().undoDepth};});

const blocks=page=>page.evaluate(()=>JSON.parse(window.atoms.b.documentJson()).root.children.map(node=>node.type==="breditor/paragraph"?node.children.map(child=>child.text??"").join(""):node.type.slice(9)));
const compose=(page,committed)=>page.evaluate(committed=>{
 const s=window.atoms.da.surface;
 s.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true,data:""}));
 s.dispatchEvent(new InputEvent("beforeinput",{bubbles:true,cancelable:false,isComposing:true,inputType:"insertCompositionText",data:committed}));
 s.dispatchEvent(new CompositionEvent("compositionend",{bubbles:true,data:committed}));
 s.dispatchEvent(new InputEvent("beforeinput",{bubbles:true,cancelable:true,inputType:"insertFromComposition",data:committed}));
},committed);

for(const atom of ["rule","image"]){
 test(`shared ${atom}: IME commit, dictation and insertText replace the selected atom for both writers`,async({page})=>{
  await mount(page,["p:a:Before",`${atom}:x`,"p:b:After"]);
  const original=await page.evaluate(()=>window.atoms.a.documentJson());
  await focusAt(page,{kind:"node",block:"x"});
  await compose(page,"");await settle(page);
  expect(await at(page)).toBe("node:x");expect(await page.evaluate(()=>window.atoms.a.documentJson())).toBe(original);
  await compose(page,"日本");await settle(page);
  expect((await outcome(page)).same).toBe(true);expect(await blocks(page)).toEqual(["Before","日本","After"]);
  await page.evaluate(()=>window.atoms.a.undo());await settle(page);
  expect(await page.evaluate(()=>window.atoms.a.documentJson())).toBe(original);
  await focusAt(page,{kind:"node",block:"x"});
  await page.evaluate(()=>window.atoms.da.surface.dispatchEvent(new InputEvent("beforeinput",{bubbles:true,cancelable:true,inputType:"insertReplacementText",data:"dictated"})));await settle(page);
  expect((await outcome(page)).same).toBe(true);expect(await blocks(page)).toEqual(["Before","dictated","After"]);
  await page.evaluate(()=>window.atoms.a.undo());await settle(page);
  await focusAt(page,{kind:"node",block:"x"});
  await page.keyboard.insertText("🙂");await settle(page);
  const result=await outcome(page);
  expect(result.same).toBe(true);expect(await blocks(page)).toEqual(["Before","🙂","After"]);expect(result.errors).toEqual([]);
 });
}

test("shared: the type-around buttons insert a paragraph beside the selected atom for both writers",async({page})=>{
 await mount(page,["p:a:Before","rule:x","p:b:After"],{editor:{typeAround:true}});
 await focusAt(page,{kind:"node",block:"x"});await settle(page);
 const visible=page.locator("#a [data-breditor-type-around] button:not([hidden])");
 await expect(visible).toHaveCount(2);
 await page.keyboard.press("Tab");await expect(page.locator("#a").getByRole("button",{name:"Insert paragraph before"})).toBeFocused();
 await page.keyboard.press("Tab");await page.keyboard.press("Enter");await settle(page);
 await page.keyboard.type("new");await settle(page);
 const result=await outcome(page);
 expect(result.same).toBe(true);expect(await blocks(page)).toEqual(["Before","horizontal-rule","new","After"]);expect(result.errors).toEqual([]);
 await page.locator("#b [data-rich-block='x']").first().hover();await settle(page);
 await expect(page.locator("#b [data-breditor-type-around] button:not([hidden])")).toHaveCount(2);
});
test("shared iOS: the first letter typed at a selected rule reaches the keyboard and is inserted once",async({page})=>{
 await page.addInitScript(()=>Object.defineProperty(Navigator.prototype,"platform",{get:()=>"iPhone"}));
 await mount(page,["p:a:Before","rule:x","p:b:After"]);await focusAt(page,{kind:"node",block:"x"});await settle(page);
 await page.evaluate(()=>{window.cancelled=[];window.addEventListener("keydown",event=>window.cancelled.push(event.defaultPrevented));});
 await page.keyboard.type("Hello");await settle(page);
 const result=await outcome(page);expect(result.same).toBe(true);expect(result.errors).toEqual([]);
 expect(await blocks(page)).toEqual(["Before","Hello","After"]);
 expect(await page.evaluate(()=>window.cancelled)).toEqual([false,false,false,false,false]);
});

test.describe("touch",()=>{
 test.use({hasTouch:true});
 test("shared image: a touch that becomes a scroll keeps the caret; a finished tap selects the image",async({page})=>{
  await mount(page,["p:a:Before","image:x","p:b:After"]);
  await focusAt(page,caret("a",2));
  const image=page.locator('#a figure[data-rich-block="x"]');
  await image.evaluate(element=>{for(const type of ["pointerdown","pointercancel"])element.dispatchEvent(new PointerEvent(type,{pointerType:"touch",pointerId:1,isPrimary:true,bubbles:true,cancelable:type==="pointerdown"}));});
  await settle(page);expect(await at(page)).toBe("a:2");
  await image.tap({position:{x:4,y:4}});await settle(page);expect(await at(page)).toBe("node:x");
  await page.keyboard.insertText("New");await settle(page);
  expect((await outcome(page)).same).toBe(true);expect(await blocks(page)).toEqual(["Before","New","After"]);
 });
});
