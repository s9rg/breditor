import {test,expect} from "@playwright/test";
// Gap cursor in the shared (collaborative) DOM editor (docs/RICH_GAP_CURSOR.md, slice 5): two real Rust/Wasm writers
// in one V4 room, mounted with `gapCursor: true`. Real keyboard input on writer A; writer B is driven directly.
async function mount(page,blocks){
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async({blocks})=>{
  const {structureFixtureV4,paragraph,pageBreak}=await import("/v4-fixture-structure.mjs"),shared=window.sharedTools;
  const sorted=value=>Object.fromEntries(Object.entries(value).sort(([x],[y])=>x<y?-1:x>y?1:0));
  const element=(type,block,children=[],extra={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:sorted({"breditor/block-id":block,...extra}),children});
  const make=spec=>{const [kind,id,value]=spec.split(":");switch(kind){
   case "p":return paragraph(id,value);
   case "rule":return element("horizontal-rule",id);
   case "break":return pageBreak(id);
   default:throw Error(`Unknown block ${spec}`);
  }};
  window.atoms=structureFixtureV4(shared,{children:blocks.map(make),editor:{gapCursor:true}});
 },{blocks});
}
const at=(page,writer="a")=>page.evaluate(writer=>{const s=window.atoms[writer].view().selection;
 if(s?.kind==="node")return `node:${s.block}`;if(s?.kind==="gap")return `gap:${s.before??"end"}`;if(s?.kind!=="text")return String(s?.kind);
 return s.anchor.block===s.focus.block&&s.anchor.offset===s.focus.offset?`${s.focus.block}:${s.focus.offset}`:"range";},writer);
const settle=page=>page.evaluate(()=>new Promise(resolve=>setTimeout(()=>requestAnimationFrame(()=>setTimeout(resolve,20)),0)));
async function press(page,keys){const out=[];for(const key of keys){await page.keyboard.press(key);await settle(page);out.push(await at(page));}return out;}
const gap=before=>({kind:"gap",parent:{kind:"document"},before});
const focusAt=(page,selection)=>page.evaluate(selection=>{window.atoms.da.focus();window.atoms.da.select(selection);},selection);
const roots=(page,writer="a")=>page.evaluate(writer=>JSON.parse(window.atoms[writer].documentJson()).root.children.map(n=>{const kind=n.type.slice(9);return kind==="paragraph"?`p:${n.children.map(c=>c.text??"").join("")}`:kind;}),writer);
const outcome=page=>page.evaluate(async()=>{const t=window.atoms;await t.synchronize();return {errors:t.errors,same:t.a.documentJson()===t.b.documentJson()};});

test("arrows stop at the gap between two atoms; typing there is one paragraph that the other writer receives",async({page})=>{
 await mount(page,["p:a:Before","rule:x","break:y","p:b:After"]);
 await focusAt(page,{kind:"node",block:"x"});await settle(page);
 expect(await press(page,["ArrowDown","ArrowDown","ArrowUp"])).toEqual(["gap:y","node:y","gap:y"]);
 const before=await page.evaluate(()=>window.atoms.a.documentJson());
 await page.keyboard.type("Hi");await settle(page);
 expect(await roots(page)).toEqual(["p:Before","horizontal-rule","p:Hi","page-break","p:After"]);
 expect(await outcome(page)).toEqual({errors:[],same:true});
 expect(await roots(page,"b")).toEqual(["p:Before","horizontal-rule","p:Hi","page-break","p:After"]);
 // This harness keeps per-input history (no typing-v1 grouping): the paragraph with "H" is one step, "i" the next.
 // gap_contracts.rs covers typing-v1, where one Undo removes both.
 await page.evaluate(()=>window.atoms.a.undo());await settle(page);
 expect(await roots(page)).toEqual(["p:Before","horizontal-rule","p:H","page-break","p:After"]);
 await page.evaluate(()=>window.atoms.a.undo());await settle(page);
 expect(await page.evaluate(()=>window.atoms.a.documentJson())).toBe(before);
});

test("two writers inserting at the same gap concurrently both keep their paragraph and converge",async({page})=>{
 await mount(page,["rule:x","break:y"]);
 await focusAt(page,gap("y"));await settle(page);
 await page.evaluate(()=>{window.atoms.db.focus();window.atoms.db.select({kind:"gap",parent:{kind:"document"},before:"y"});});await settle(page);
 expect(await at(page,"b")).toBe("gap:y");
 // Neither writer has seen the other's edit when it types.
 await page.evaluate(()=>window.atoms.da.focus());await page.keyboard.type("A");
 await page.evaluate(()=>window.atoms.db.focus());await page.keyboard.type("B");await settle(page);
 expect(await outcome(page)).toEqual({errors:[],same:true});
 const after=await roots(page);
 expect(after.filter(v=>v==="p:A"||v==="p:B").sort()).toEqual(["p:A","p:B"]);
 expect(after[0]).toBe("horizontal-rule");expect(after.at(-1)).toBe("page-break");
 // Each writer's caret stays in its own paragraph.
 expect(await at(page,"a")).toMatch(/:1$/);expect(await at(page,"b")).toMatch(/:1$/);
});

test("a gap is shown to the other writer as its nearest atom, never as a gap",async({page})=>{
 await mount(page,["rule:x","break:y"]);
 await focusAt(page,gap("y"));await settle(page);
 await page.evaluate(()=>window.atoms.synchronize());await settle(page);
 const checkpoint=await page.evaluate(()=>window.atoms.a.checkpointJson());
 expect(checkpoint.includes("\"gap\"")).toBe(false);
 expect(await outcome(page)).toEqual({errors:[],same:true});
});

test("read-only: arrows still reach the gap but typing changes nothing",async({page})=>{
 await mount(page,["rule:x","break:y"]);
 await focusAt(page,{kind:"node",block:"x"});
 await page.evaluate(()=>window.atoms.a.setReadOnly(true));await settle(page);
 const before=await page.evaluate(()=>window.atoms.a.documentJson());
 expect(await press(page,["ArrowDown"])).toEqual(["gap:y"]);
 await page.keyboard.type("x");await page.keyboard.press("Enter");await settle(page);
 expect(await page.evaluate(()=>window.atoms.a.documentJson())).toBe(before);
});

test("writer A drags a range onto a gap: it moves into a new paragraph there in one Undo step and writer B converges",async({page})=>{
 await mount(page,["p:a:Before","rule:x","break:y"]);
 const point=offset=>({block:"a",offset:String(offset),affinity:"after"});
 const from=await page.evaluate(([anchor,focus])=>{window.atoms.da.focus();window.atoms.da.select({kind:"text",anchor,focus});const box=window.getSelection().getRangeAt(0).getBoundingClientRect();return {x:box.left+box.width/2,y:box.top+box.height/2};},[point(1),point(5)]);
 const to=await page.evaluate(()=>{const scope=document.querySelector("#a"),x=scope.querySelector('[data-rich-block="x"]').getBoundingClientRect(),y=scope.querySelector('[data-rich-block="y"]').getBoundingClientRect();return {x:x.left+x.width/2,y:(x.bottom+y.top)/2};});
 const before=await page.evaluate(()=>window.atoms.a.documentJson());
 await page.mouse.move(from.x,from.y);await page.mouse.down();await page.waitForTimeout(300);
 await page.mouse.move(from.x+8,from.y,{steps:3});await page.mouse.move(to.x,to.y,{steps:8});await page.mouse.up();await settle(page);
 expect(await roots(page)).toEqual(["p:Be","horizontal-rule","p:efor","page-break"]);
 expect(await outcome(page)).toEqual({errors:[],same:true});
 await page.evaluate(()=>window.atoms.a.undo());await settle(page);
 expect(await page.evaluate(()=>window.atoms.a.documentJson())).toBe(before);
});
