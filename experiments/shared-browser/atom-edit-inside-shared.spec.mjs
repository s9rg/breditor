import {test,expect} from "@playwright/test";
// F2 into an image caption or table cell and Esc back, in the shared (collaborative) DOM editor over two real
// Rust/Wasm writers in one V4 room: the same planner as the local editor (docs/RICH_FLOW_NAVIGATION.md, "Editing
// inside an atom"). Real keyboard input; every step asserts writer A's native selection, and the replicas converge.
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
  window.atoms=structureFixtureV4(shared,{children:blocks.map(make)});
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

const status=page=>page.locator("#a [role=status]").first();

test("shared: F2 enters a selected image's caption, typing edits it for both writers, Esc selects the image again",async({page})=>{
 await mount(page,["p:a:Before","image:x","p:b:After"]);
 await focusAt(page,{kind:"node",block:"x"});
 expect(await press(page,["F2"])).toEqual(["x-cap:7"]);
 await expect(status(page)).toHaveText("Editing the image caption");
 await page.keyboard.type("!");
 expect(await press(page,["Escape"])).toEqual(["node:x"]);
 await expect(status(page)).toHaveText("Image selected: Chart");
 const result=await outcome(page);
 expect(result.errors).toEqual([]);expect(result.same).toBe(true);
 expect(await page.evaluate(()=>window.atoms.outline(window.atoms.b))).toContain("Caption!");
});
test("shared: F2 enters a selected table's first cell, and Esc from any cell selects the table again",async({page})=>{
 await mount(page,["p:a:Before","table:t","p:b:After"]);
 await focusAt(page,{kind:"node",block:"t"});
 expect(await press(page,["F2"])).toEqual(["t-r1-c1-p:0"]);
 await expect(status(page)).toHaveText("Editing the table cell");
 await focusAt(page,caret("t-r2-c2-p",1));
 expect(await press(page,["Escape"])).toEqual(["node:t"]);
 await expect(status(page)).toHaveText("Table selected");
 // F2 on a rule and Esc in plain text change nothing.
 await mount(page,["p:a:Before","rule:x","p:b:After"]);
 await focusAt(page,{kind:"node",block:"x"});
 expect(await press(page,["F2"])).toEqual(["node:x"]);
 await focusAt(page,caret("a",2));
 expect(await press(page,["Escape"])).toEqual(["a:2"]);
 const result=await outcome(page);
 expect(result.errors).toEqual([]);expect(result.same).toBe(true);
});

for(const input of ["placeholder","Enter","typing"]){
 test(`shared: ${input} recovers text after another writer hides the last table`,async({page})=>{
  await mount(page,["table:t"]);
  const state=await page.evaluate(async()=>{const t=window.atoms;
   t.b.dispatch({commands:["r1","r2"].map(row=>({kind:"delete_block",data:{block:`t-${row}`}}))});
   await t.synchronize();t.da.focus();
   return {document:t.a.documentJson(),undo:t.a.view().undoDepth};});
  const placeholder=page.locator('#a [data-select-node="t"]');
  await expect(placeholder).toBeVisible();
  if(input==="placeholder")await placeholder.click();
  else if(input==="Enter")await page.keyboard.press("Enter");
  else await page.keyboard.type("X");
  const paragraph=page.locator("#a [data-rich-text]");
  await expect(paragraph).toHaveCount(1);
  await expect(paragraph).toHaveText(input==="typing"?"X":"");
  await expect.poll(async()=> (await at(page)).endsWith(input==="typing"?":1":":0")).toBe(true);
  expect(await outcome(page)).toEqual({errors:[],same:true,undo:state.undo+1});
  await page.evaluate(async()=>{const t=window.atoms;t.a.undo();await t.synchronize();});
  const restored=await page.evaluate(()=>({document:window.atoms.b.documentJson(),undo:window.atoms.a.view().undoDepth}));
  expect(restored).toEqual(state);
 });
}
