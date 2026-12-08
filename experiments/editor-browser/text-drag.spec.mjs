import {test,expect} from "@playwright/test";
// Multi-block inline drag-and-drop in the installed editor, driven by real mouse drags against the
// real Rust/Wasm owners: a local move is one Undo step, a shared move converges on the peer and keeps
// a concurrent peer edit through Undo, and a drag between two editors on one page (local or shared) pastes
// into the target and then removes the source range: a move made of one Undo step in each editor.
const ready=async(page,mode)=>{await page.goto(`/text-drag.html?mode=${mode}`);await expect(page.locator("#ready")).toHaveText("Ready");};
const texts=(page,name="a")=>page.evaluate(name=>window.textDrag.texts(name),name);
const depth=(page,name="a")=>page.evaluate(name=>window.textDrag.undoDepth(name),name);
const clean=async page=>expect(await page.evaluate(()=>window.textDrag.errors)).toEqual([]);
/** Select from `from` to `to` (`[block, offset]`) natively in editor `name`; return the centre of the first block's selected text. */
const select=(page,name,from,to)=>page.evaluate(([name,from,to])=>{
 const host=document.querySelector(`#${name}`),locate=([block,offset])=>{const element=host.querySelector(`[data-rich-text="${block}"]`),walker=document.createTreeWalker(element,NodeFilter.SHOW_TEXT);let node=walker.nextNode(),left=offset;while(node&&left>node.textContent.length){left-=node.textContent.length;node=walker.nextNode();}if(!node)throw Error("Missing endpoint");return [node,left];};
 host.querySelector(`[data-rich-text="${from[0]}"]`).scrollIntoView({block:"center"});
 const [a,x]=locate(from),[f,y]=locate(to);host.querySelector("[contenteditable=true]")?.focus();getSelection().setBaseAndExtent(a,x,f,y);
 const range=document.createRange();range.setStart(a,x);range.setEnd(a,a.textContent.length);const box=range.getBoundingClientRect();return {x:box.left+box.width/2,y:box.top+box.height/2};
},[name,from,to]);
/** Viewport position just inside the end of a block's text in editor `name`. */
const endOf=(page,name,block)=>page.evaluate(([name,block])=>{
 const element=document.querySelector(`#${name} [data-rich-text="${block}"]`),walker=document.createTreeWalker(element,NodeFilter.SHOW_TEXT);let last=null;for(let node=walker.nextNode();node;node=walker.nextNode())last=node;
 const range=document.createRange();range.setStart(last,last.length-1);range.setEnd(last,last.length);const box=range.getBoundingClientRect();return {x:box.right-1,y:box.top+box.height/2};
},[name,block]);
async function drag(page,from,to){
 // A drop point outside the viewport is never delivered, so check both ends before dragging.
 const {width,height}=page.viewportSize();
 for(const point of [from,to])expect(point.x>0&&point.x<width&&point.y>0&&point.y<height,`${JSON.stringify(point)} is inside the ${width}x${height} viewport`).toBe(true);
 await page.mouse.move(from.x,from.y);await page.mouse.down();
 // Chromium on macOS starts a text-selection drag only after the press is held (its text drag delay).
 await page.waitForTimeout(300);
 await page.mouse.move(from.x+4,from.y,{steps:3});
 await page.mouse.move(to.x,to.y,{steps:8});
 await page.mouse.up();
}
/** "o|ne" / "tw|o" moved to the end of "five": the open ends merge into the target's halves. */
const moved=values=>{
 expect(values).toHaveLength(5);expect(values.slice(0,3)).toEqual(["oo","three","four"]);
 // The pointer sits just inside the last character, so the caret resolves before or after it.
 expect(values[3]).toContain("ne");expect(values[4].startsWith("tw")).toBe(true);
 expect((values[3]+values[4]).replace("ne","").replace("tw","")).toBe("five");
};

test("a local multi-block drag moves the text as one Undo step",async({page})=>{
 await ready(page,"local");const before=await page.evaluate(()=>window.textDrag.documentJson()),undo=await depth(page);
 const from=await select(page,"a",["p1",1],["p2",2]),to=await endOf(page,"a","p5");
 await drag(page,from,to);
 await expect.poll(()=>texts(page)).not.toEqual(["one","two","three","four","five"]);
 moved(await texts(page));expect(await depth(page)).toBe(undo+1);
 await page.evaluate(()=>window.textDrag.undo());
 expect(await page.evaluate(()=>window.textDrag.documentJson())).toBe(before);
 await clean(page);
});

test("a shared multi-block drag converges and Undo keeps a concurrent peer edit",async({page})=>{
 await ready(page,"shared");const undo=await depth(page);
 // An unsynchronized peer edit made before the drop.
 await page.evaluate(()=>window.textDrag.type("b","p3",0,"Z"));
 const from=await select(page,"a",["p1",1],["p2",2]),to=await endOf(page,"a","p5");
 await drag(page,from,to);
 await expect.poll(()=>texts(page)).not.toEqual(["one","two","three","four","five"]);
 moved(await texts(page));expect(await depth(page)).toBe(undo+1);
 await page.evaluate(()=>window.textDrag.sync());
 const merged=await texts(page);expect(merged[1]).toBe("Zthree");expect(await texts(page,"b")).toEqual(merged);
 await page.evaluate(()=>window.textDrag.undo());await page.evaluate(()=>window.textDrag.sync());
 expect(await texts(page)).toEqual(["one","two","Zthree","four","five"]);expect(await texts(page,"b")).toEqual(await texts(page));
 await clean(page);
});

/** Hold `modifier` (or nothing) while releasing a real drag from `from` to `to`; `during` runs mid-drag. */
async function dragWith(page,from,to,{modifier,during}={}){
 await page.mouse.move(from.x,from.y);await page.mouse.down();await page.waitForTimeout(300);
 await page.mouse.move(from.x+4,from.y,{steps:3});await page.mouse.move(to.x,to.y,{steps:8});
 if(during)await during();
 if(modifier)await page.keyboard.down(modifier);
 await page.mouse.up();
 if(modifier)await page.keyboard.up(modifier);
}
const copyModifier=process.platform==="darwin"?"Alt":"Control";
const pasted=async(page,name="b")=>{const target=(await texts(page,name)).join("|");expect(target).toContain("ne");expect(target).toContain("tw");expect(target).toContain("alpha");};

test("a drag into another editor on the page moves: the target pastes, then the source removes its range",async({page})=>{
 await ready(page,"local");
 const undo={a:await depth(page,"a"),b:await depth(page,"b")};
 const from=await select(page,"a",["p1",1],["p2",2]),to=await endOf(page,"b","q2");
 await drag(page,from,to);
 await expect.poll(()=>depth(page,"b")).toBe(undo.b+1);
 await pasted(page);
 // One Undo step in each editor: the source lost exactly "ne|tw", the open ends joined as Delete joins them.
 await expect.poll(()=>texts(page,"a")).toEqual(["oo","three","four","five"]);
 expect(await depth(page,"a")).toBe(undo.a+1);
 expect(await page.evaluate(()=>document.querySelector("#b").contains(document.activeElement))).toBe(true);
 // The source's Undo restores its text and leaves the target's paste alone.
 await page.evaluate(()=>window.textDrag.undo("a"));
 expect(await texts(page,"a")).toEqual(["one","two","three","four","five"]);
 await pasted(page);
 await clean(page);
});

test("the copy modifier keeps the source; a source changed during the drag also keeps its text",async({page})=>{
 await ready(page,"local");
 const source=await page.evaluate(()=>window.textDrag.documentJson("a")),undo=await depth(page,"b");
 let from=await select(page,"a",["p1",1],["p2",2]),to=await endOf(page,"b","q2");
 await dragWith(page,from,to,{modifier:copyModifier});
 await expect.poll(()=>depth(page,"b")).toBe(undo+1);await pasted(page);
 expect(await page.evaluate(()=>window.textDrag.documentJson("a"))).toBe(source);
 // An edit lands in the source while the drag is in flight: the target still pastes, but the source refuses
 // to remove a range planned against an older document, so the drop stays a copy.
 from=await select(page,"a",["p1",1],["p2",2]);to=await endOf(page,"b","q1");
 await dragWith(page,from,to,{during:()=>page.evaluate(()=>window.textDrag.type("a","p5",4,"!"))});
 await expect.poll(()=>depth(page,"b")).toBe(undo+2);
 expect(await texts(page,"a")).toEqual(["one","two","three","four","five!"]);
 await clean(page);
});

test("a drag from a local editor into a shared editor moves; focus stays in the target",async({page})=>{
 await ready(page,"cross");
 const undo=await depth(page,"a");
 const from=await select(page,"b",["q1",1],["q2",2]),to=await endOf(page,"a","p5");
 await drag(page,from,to);
 await expect.poll(()=>depth(page,"a")).toBe(undo+1);
 const target=(await texts(page,"a")).join("|");expect(target).toContain("lpha");expect(target).toContain("be");
 await expect.poll(()=>texts(page,"b")).toEqual(["ata"]);
 expect(await page.evaluate(()=>document.querySelector("#a").contains(document.activeElement))).toBe(true);
 await clean(page);
});

test("a drag from a shared editor into a local editor moves: the shared writer removes its range",async({page})=>{
 await ready(page,"cross");
 const undo={a:await depth(page,"a"),b:await depth(page,"b")};
 const from=await select(page,"a",["p1",1],["p2",2]),to=await endOf(page,"b","q2");
 await drag(page,from,to);
 await expect.poll(()=>depth(page,"b")).toBe(undo.b+1);
 await pasted(page);
 await expect.poll(()=>texts(page,"a")).toEqual(["oo","three","four","five"]);
 await page.evaluate(()=>window.textDrag.undo("a"));
 expect(await texts(page,"a")).toEqual(["one","two","three","four","five"]);
 await clean(page);
});
