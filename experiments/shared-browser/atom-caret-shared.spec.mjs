import {test,expect} from "@playwright/test";
// Arrow keys around every atom kind in the shared (collaborative) DOM editor over two real Rust/Wasm
// writers in one V4 room: the same routing as the local editor (docs/RICH_FLOW_NAVIGATION.md,
// "Arrow keys and atoms"). Real keyboard input; every step asserts writer A's native selection.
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

for(const [kind,type,announcement] of [["rule","horizontal-rule","Horizontal rule selected"],["break","page-break","Page break selected"],["image","image","Image selected: Chart"]]){
 test(`${type}: arrows select the atom from text and leave it, with a status announcement`,async({page})=>{
  await mount(page,["p:a:Before",`${kind}:x`,"p:b:After"]);
  await focusAt(page,caret("a",6));
  expect(await press(page,["ArrowRight"])).toEqual(["node:x"]);
  await expect(page.locator("#a [role=status]").first()).toHaveText(announcement);
  expect(await press(page,["ArrowRight","ArrowLeft","ArrowLeft","ArrowDown","ArrowDown","ArrowUp","ArrowUp"])).toEqual(["b:0","node:x","a:6","node:x","b:0","node:x","a:6"]);
  // At the document edge a selected first atom stays selected; Shift+Enter then adds text before it.
  await mount(page,[`${kind}:x`,"p:b:After"]);
  await focusAt(page,{kind:"node",block:"x"});
  expect(await press(page,["ArrowUp","ArrowLeft"])).toEqual(["node:x","node:x"]);
  expect(await outcome(page)).toEqual({errors:[],same:true,undo:0});
 });
}

test("table: adjacent text enters the edge cells; edge cells leave to text or select the table",async({page})=>{
 await mount(page,["p:a:Before","table:x","p:b:After"]);
 await focusAt(page,caret("a",6));
 expect(await press(page,["ArrowRight"])).toEqual(["x-r1-c1-p:0"]);
 await focusAt(page,caret("b",0));
 expect(await press(page,["ArrowLeft"])).toEqual(["x-r2-c2-p:4"]);
 expect(await press(page,["ArrowRight"])).toEqual(["b:0"]);
 await focusAt(page,{kind:"node",block:"x"});
 expect(await press(page,["ArrowDown"])).toEqual(["b:0"]);
 await mount(page,["table:x"]);
 await focusAt(page,caret("x-r1-c1-p",0));
 expect(await press(page,["ArrowLeft"])).toEqual(["node:x"]);
 await expect(page.locator("#a [role=status]").first()).toHaveText("Table selected");
 expect(await outcome(page)).toEqual({errors:[],same:true,undo:0});
});

test("right-to-left text mirrors Left/Right next to an atom",async({page})=>{
 await mount(page,["r:a:שלום","rule:x","r:b:עולם"],{rtl:true});
 await focusAt(page,caret("a",4));
 expect(await press(page,["ArrowLeft","ArrowLeft","ArrowRight","ArrowRight"])).toEqual(["node:x","b:0","node:x","a:4"]);
 await focusAt(page,caret("b",0));
 expect(await press(page,["ArrowLeft"])).toEqual(["b:1"]);
 expect(await outcome(page)).toEqual({errors:[],same:true,undo:0});
});

test("Up/Down visit every wrapped line, including from a soft-wrap point, before the atom",async({page})=>{
 await mount(page,[`p:a:${LONG}`,"break:x",`p:b:${LONG}`],{width:220});
 const lines=await page.evaluate(()=>{const element=document.querySelector('#a [data-rich-text="a"]'),range=document.createRange();range.selectNodeContents(element);return new Set([...range.getClientRects()].filter(r=>r.width>0).map(r=>Math.round(r.top))).size;});
 expect(lines).toBeGreaterThanOrEqual(3);
 await focusAt(page,caret("a",0));
 const down=await press(page,Array(lines-1).fill("ArrowDown"));
 expect(down.every(value=>value.startsWith("a:"))).toBe(true);
 let next=(await press(page,["ArrowDown"]))[0];if(next.startsWith("a:"))next=(await press(page,["ArrowDown"]))[0];
 expect(next).toBe("node:x");
 await focusAt(page,caret("b",0));
 const lineStart=process.platform==="darwin"?"Meta+ArrowLeft":"Home";
 expect((await press(page,["ArrowDown",lineStart]))[1]).toMatch(/^b:[1-9]/);
 expect(await press(page,["ArrowUp"])).toEqual(["b:0"]);
 expect(await outcome(page)).toEqual({errors:[],same:true,undo:0});
});
